.pragma library
.import "Asks.js" as Asks
.import "Freshness.js" as Freshness
.import "Fundamentals.js" as Fundamentals
.import "Gate.js" as GateRules
.import "History.js" as History
.import "Http.js" as Http
.import "Market.js" as Market
.import "Overnight.js" as Overnight
.import "Quote.js" as Quote
.import "Release.js" as Release
.import "Search.js" as Search

// Unified pure-JS feed controllers over Http.js: host gates, Yahoo quotes,
// histories, fundamentals (using Qt's automatic QNetworkCookieJar), search,
// Robinhood overnight/last-trade/list-date batches, and GitHub release checks.
// Every controller takes a `host` ({ now, nowMs, after, warn, transport }) so
// QML supplies its Timer pool and wall clock while Bun tests run synchronously
// with a fake clock and mock XHR transport.

function defaultHost(host) {
  var h = host || {}
  return {
    now: h.now || function() { return 0 },
    nowMs: h.nowMs || function() { return 0 },
    after: h.after || Http.defaultAfter,
    warn: h.warn || function(msg) { console.warn(msg) },
    random: h.random || Math.random,
    transport: h.transport || null
  }
}

// ---- Host gate

function createGate(cfg) {
  var host = defaultHost(cfg.host)
  var name = cfg.hostName || ""
  var limits = {
    capacity: cfg.capacity !== undefined ? cfg.capacity : 80,
    perMinute: cfg.perMinute !== undefined ? cfg.perMinute : 40,
    reserve: cfg.reserve !== undefined ? cfg.reserve : 10
  }
  var state = GateRules.openGate(limits.capacity)
  var budgetDueAt = 0

  function emit(reopened) {
    if (cfg.onChange) cfg.onChange(snapshot(), !!reopened)
  }

  function snapshot() {
    return {
      gate: state,
      pause: state.pause,
      paused: state.pause !== "",
      pausedUntil: state.pausedUntil,
      loneOut: state.loneOut,
      warned: state.warned,
      silences: state.silences,
      pauses: state.pauses,
      budgetDueAt: budgetDueAt
    }
  }

  return {
    now: function() { return host.now() },
    pauses: function() { return state.pauses },
    state: snapshot,
    setState: function(nextGate) {
      if (!nextGate) return
      state = nextGate
      budgetDueAt = 0
      emit(false)
    },
    take: function(count, bulk) {
      var taken = GateRules.takenFromGate(state, limits, count, bulk, host.now())
      state = taken.gate
      budgetDueAt = taken.refillAt || 0
      if (taken.heldBack > 0) host.warn("stonks: " + name + "'s budget held back " + taken.heldBack + " requests")
      emit(false)
      return taken.granted
    },
    spare: function() {
      state = GateRules.refilledGate(state, limits, host.now())
      emit(false)
      return GateRules.gateHasSpare(state, limits)
    },
    report: function(kinds, retryAfter, sentUnder) {
      var heard = GateRules.gateAfterAnswers(state, kinds, retryAfter, sentUnder, host.now(), host.random())
      state = heard.gate
      emit(heard.reopened)
    },
    retryNow: function() {
      var next = GateRules.gateRetriedNow(state, host.now())
      if (next !== state) {
        state = next
        emit(false)
      }
    },
    // On Networking.connectivity -> Full: clear offline ("none") pauses so
    // stale listings refresh immediately without ever overriding 429/503
    // ("refused") backoffs from the remote server.
    clearOffline: function() {
      if (state.pause !== "none" || state.loneOut) return false
      state = Object.assign({}, state, { pause: "", pausedUntil: 0, silences: 0 })
      emit(true)
      return true
    },
    clearExpiredBudget: function(now) {
      if (budgetDueAt > 0 && now >= budgetDueAt) {
        budgetDueAt = 0
        emit(false)
      }
    }
  }
}

// ---- Yahoo quote feed (used for both main watchlist and search preview)

function createQuoteFeed(cfg) {
  var host = defaultHost(cfg.host)
  var gate = cfg.gate || null
  var bulk = cfg.bulk !== false
  var retryAfter = cfg.retryAfter !== undefined ? cfg.retryAfter : 2500
  var judgeRun = 4

  var state = {
    symbols: [],
    watched: [],
    featured: "",
    charted: [],
    holding: false,
    centExchanges: [],
    calendars: null,
    listDates: {},
    quotes: {},
    entries: {},
    asked: {},
    owed: {},
    asking: {},
    userAsked: {},
    firstRun: [],
    refreshRun: [],
    tries: {},
    retrying: [],
    toJudge: [],
    landing: []
  }

  var askedMs = {}
  var applying = false
  var firstBatch = null
  var refreshBatch = null
  var cancelGrace = null
  var cancelLand = null
  var cancelRetry = null

  function emit(changed) {
    if (cfg.onChange) cfg.onChange(changed || {})
  }

  function isHostPaused() {
    return !!gate && gate.state().paused
  }

  function firstAnswer(symbol) {
    return Asks.firstAnswer(state.entries[symbol])
  }

  function inRun(symbol) {
    return state.firstRun.indexOf(symbol) >= 0 || state.refreshRun.indexOf(symbol) >= 0
  }

  function queued(map) {
    var next = null
    for (var symbol in map) {
      if (symbol in state.asked) continue
      if (!next) next = Object.assign({}, map)
      delete next[symbol]
    }
    return next || map
  }

  function without(map, list) {
    var next = null
    for (var i = 0; i < list.length; i++) {
      var symbol = list[i]
      if (!(symbol in map)) continue
      if (!next) next = Object.assign({}, map)
      delete next[symbol]
    }
    return next || map
  }

  function kept(map) {
    var allow = Object.create(null)
    for (var i = 0; i < state.symbols.length; i++) allow[state.symbols[i]] = true
    var out = {}
    var same = true
    for (var key in map) {
      if (allow[key] === true) out[key] = map[key]
      else same = false
    }
    return same ? map : out
  }

  function trackAsks() {
    if (cancelGrace) { cancelGrace(); cancelGrace = null }
    var nowMs = host.nowMs()
    var since = {}
    var inGrace = {}
    var ends = 0
    for (var s in state.asked) {
      since[s] = s in askedMs ? askedMs[s] : nowMs
      var end = since[s] + Freshness.ASKED_GRACE * 1000
      if (end > nowMs) {
        inGrace[s] = true
        if (!ends || end < ends) ends = end
      }
    }
    askedMs = since
    var prevKeys = Object.keys(state.asking).join(",")
    var nextKeys = Object.keys(inGrace).join(",")
    if (prevKeys !== nextKeys) {
      state.asking = inGrace
      emit({ asking: true })
    }
    if (ends) {
      cancelGrace = host.after(Math.max(1, ends - nowMs), function() {
        cancelGrace = null
        trackAsks()
      })
    }
  }

  function setAsked(next) {
    if (next === state.asked) return
    state.asked = next
    var owing = queued(state.owed)
    var owedChanged = owing !== state.owed
    if (owedChanged) state.owed = owing
    var waiting = queued(state.userAsked)
    if (waiting !== state.userAsked) state.userAsked = waiting
    trackAsks()
    emit({ asked: true, owed: owedChanged, busy: true })
  }

  function markOwed(list) {
    var next = null
    var at = host.now()
    for (var i = 0; i < list.length; i++) {
      var symbol = list[i]
      if (symbol in state.owed) continue
      if (!next) next = Object.assign({}, state.owed)
      next[symbol] = at
    }
    if (next) {
      state.owed = next
      emit({ owed: true })
    }
  }

  function markOwedWhilePaused() {
    if (isHostPaused()) {
      markOwed(state.symbols.filter(function(symbol) { return symbol in state.asked }))
    }
  }

  function tagListDates() {
    var tagged = Overnight.withListDates(state.quotes, state.listDates, host.now())
    if (tagged !== state.quotes) {
      state.quotes = tagged
      emit({ quotes: true })
    }
  }

  function twoDays(symbol) {
    return Asks.twoDays(state.quotes[symbol] || null, host.now(), state.calendars)
  }

  function nightOf(listing) {
    return Overnight.yahooNight(listing, state.calendars)
  }

  function dropUnwatched() {
    var next = Asks.keptAsks(state.asked, state.watched, state.entries, state.firstRun.concat(state.refreshRun))
    if (next !== state.asked) setAsked(next)
  }

  function runOf(first) {
    for (var i = 0; i < state.landing.length; i++) {
      if (state.landing[i].first === first && !state.landing[i].ended) return state.landing[i]
    }
    return null
  }

  function scheduleLand() {
    if (cancelLand || state.holding) return
    cancelLand = host.after(0, function() {
      cancelLand = null
      landStep()
    })
  }

  function readAnswer(answer, request) {
    if (answer.kind !== "ok" || !request) return true
    if (!request.spark) {
      var quote = null
      try { quote = Quote.parseChart(JSON.parse(answer.body), state.centExchanges, host.now(), nightOf) } catch (e) { quote = null }
      answer.body = null
      answer.outcomes = {}
      answer.outcomes[request.symbols[0]] = quote ? { quote: quote, unjudged: false } : null
      return true
    }
    if (!answer.outcomes) {
      try { answer.days = Quote.sparkResults(JSON.parse(answer.body)) } catch (e) { answer.days = null }
      answer.body = null
      answer.outcomes = {}
      answer.done = 0
      return false
    }
    var symbol = request.symbols[answer.done++]
    var previous = state.quotes[symbol]
    var outcome = null
    try {
      outcome = !answer.days ? null : !(symbol in answer.days) ? "missing"
        : Quote.sparkQuote(answer.days[symbol], previous && previous.verdict || null, state.centExchanges, host.now(), nightOf)
    } catch (e) { outcome = null }
    answer.outcomes[symbol] = outcome
    if (answer.done < request.symbols.length) return false
    answer.days = null
    return true
  }

  function apply(job, got) {
    applying = true
    try {
      var next = Asks.quotesLanded({
        quotes: state.quotes,
        entries: state.entries,
        asked: state.asked,
        tries: state.tries,
        toJudge: state.toJudge
      }, job.requests, got, state.symbols, state.calendars, host.now())
      for (var i = 0; i < next.warnings.length; i++) host.warn("stonks: " + next.warnings[i])
      job.retry = job.retry.concat(next.retry)
      if (!job.first) {
        job.back = job.back.concat(next.back)
        state.userAsked = without(state.userAsked, next.back)
      }
      var quotesChanged = next.quotes !== state.quotes
      if (quotesChanged) {
        state.quotes = Overnight.withListDates(next.quotes, state.listDates, host.now())
      }
      state.entries = next.entries
      state.toJudge = next.toJudge
      state.tries = next.tries
      setAsked(next.asked)
      emit({ quotes: quotesChanged, entries: true, busy: true })
    } finally {
      applying = false
    }
  }

  function finishJob(job) {
    applying = true
    try {
      if (job.first) {
        state.firstRun = []
      } else {
        state.userAsked = without(state.userAsked, state.refreshRun.filter(function(s) { return job.back.indexOf(s) < 0 }))
        state.refreshRun = []
      }
      dropUnwatched()
      if (job.retry.length) {
        state.retrying = state.retrying.concat(job.retry)
        if (cancelRetry) cancelRetry()
        cancelRetry = host.after(retryAfter, function() {
          cancelRetry = null
          state.retrying = []
          sendWaiting()
        })
      }
      emit({ busy: true, landing: true })
    } finally {
      applying = false
    }
    askCharts(true)
  }

  function landStep() {
    if (state.holding) return
    var until = host.nowMs() + 8
    var more = false
    for (var i = 0; i < state.landing.length; i++) {
      var job = state.landing[i]
      var read = []
      while (job.read < job.answers.length && host.nowMs() < until) {
        var answer = job.answers[job.read]
        if (!readAnswer(answer, job.requests[answer.index])) continue
        read.push(answer)
        job.read++
      }
      if (read.length > 0) apply(job, read)
      if (job.read < job.answers.length) more = true
    }
    var doneJobs = state.landing.filter(function(job) { return job.ended && job.read >= job.answers.length })
    if (doneJobs.length > 0) {
      state.landing = state.landing.filter(function(job) { return doneJobs.indexOf(job) < 0 })
      for (var d = 0; d < doneJobs.length; d++) finishJob(doneJobs[d])
    }
    if (more) scheduleLand()
  }

  function onArrived(first, answer) {
    var job = runOf(first)
    if (!job) return
    job.answers = job.answers.concat([answer])
    scheduleLand()
  }

  function onEnded(first) {
    if (first) firstBatch = null
    else refreshBatch = null
    var job = runOf(first)
    if (!job) return
    if (!isHostPaused()) {
      var seen = Object.create(null)
      for (var i = 0; i < job.answers.length; i++) seen[job.answers[i].index] = true
      for (var j = 0; j < job.requests.length; j++) {
        if (!seen[j]) job.answers.push({ index: j, status: 0, kind: "bad", body: "", retryAfter: 0 })
      }
    }
    job.ended = true
    scheduleLand()
    emit({ busy: true })
  }

  function sendRun(first) {
    if (applying || (first ? state.firstRun : state.refreshRun).length > 0) return
    var held = state.retrying.concat(state.firstRun, state.refreshRun)
    var waiting = Asks.runWaiting(state.symbols, state.asked, state.entries, first, held)
    var judging = first ? [] : Asks.runJudging(state.toJudge, state.asked, held, state.watched)
    if ((waiting.length === 0 && judging.length === 0) || (cfg.mayAsk && !cfg.mayAsk())) return
    var order = cfg.reading ? cfg.reading() : state.symbols
    var requests = Asks.quoteRequests(waiting, state.asked, order, state.featured, state.charted, bulk, state.quotes)
    var want = Math.min(requests.length, Http.MOST_URLS)
    var granted = want > 0 && gate ? gate.take(want, bulk) : want
    var run = requests.slice(0, granted)
    for (var j = 0; requests.length === 0 && j < Math.min(judging.length, judgeRun); j++) {
      if (gate && !(gate.spare() && gate.take(1, bulk) === 1)) break
      run.push({ symbols: [judging[j]], spark: false })
    }
    if (run.length === 0) return
    var runSymbols = []
    for (var r = 0; r < run.length; r++) runSymbols = runSymbols.concat(run[r].symbols)
    if (first) state.firstRun = runSymbols
    else state.refreshRun = runSymbols
    state.landing = state.landing.concat([{ first: first, requests: run, answers: [], read: 0, ended: false, retry: [], back: [] }])
    markOwed(runSymbols.filter(function(symbol) { return symbol in state.asked }))
    var urls = run.map(function(request) {
      return request.spark
        ? Quote.sparkUrl(request.symbols, request.symbols.some(twoDays))
        : Quote.chartUrl(request.symbols[0], twoDays(request.symbols[0]))
    })
    var caps = run.map(function(request) {
      return request.spark ? Http.SPARK_CAP : Http.DAY_CAP
    })
    emit({ busy: true, landing: true })
    var handle = Http.sendBatch(urls, {
      caps: caps,
      gate: gate,
      after: host.after,
      transport: host.transport,
      streaming: true
    }, {
      onAnswer: function(answer) { onArrived(first, answer) },
      onEnded: function() { onEnded(first) }
    })
    if (handle.isOut()) {
      if (first) firstBatch = handle
      else refreshBatch = handle
    }
  }

  function sendWaiting() {
    markOwedWhilePaused()
    sendRun(true)
    sendRun(false)
  }

  function ask(list, at, user) {
    var next = null
    for (var i = 0; i < list.length; i++) {
      var symbol = list[i]
      if (state.symbols.indexOf(symbol) < 0 || symbol in state.asked) continue
      if (!next) next = Object.assign({}, state.asked)
      next[symbol] = at
    }
    if (next) setAsked(next)
    if (user && !isHostPaused()) {
      var waiting = null
      for (var j = 0; j < list.length; j++) {
        var sym = list[j]
        if (!(sym in state.asked) || sym in state.userAsked) continue
        if (!waiting) waiting = Object.assign({}, state.userAsked)
        waiting[sym] = true
      }
      if (waiting) {
        state.userAsked = waiting
        emit({ busy: true })
      }
    }
    sendWaiting()
  }

  function askCharts(afterLanding) {
    ask(Asks.sparkCharted(state.charted, state.quotes, state.entries, afterLanding), host.now())
  }

  return {
    state: state,
    busy: function() {
      return (firstBatch && firstBatch.isOut()) || (refreshBatch && refreshBatch.isOut())
        || state.landing.length > 0 || Object.keys(state.asked).length > 0
    },
    userOut: function() {
      return state.refreshRun.some(function(symbol) { return symbol in state.userAsked })
    },
    setSymbols: function(list) {
      state.symbols = list || []
      var nextQ = kept(state.quotes)
      var nextE = kept(state.entries)
      var qCh = nextQ !== state.quotes
      var eCh = nextE !== state.entries
      state.quotes = nextQ
      state.entries = nextE
      state.tries = kept(state.tries)
      state.toJudge = state.toJudge.filter(function(symbol) { return state.symbols.indexOf(symbol) >= 0 })
      var nextAsked = kept(state.asked)
      for (var i = 0; i < state.symbols.length; i++) {
        var s = state.symbols[i]
        if (firstAnswer(s) && !(s in nextAsked)) nextAsked[s] = host.now()
      }
      setAsked(nextAsked)
      if (qCh || eCh) emit({ quotes: qCh, entries: eCh })
      sendWaiting()
    },
    setWatched: function(list) {
      state.watched = list || []
      dropUnwatched()
    },
    setFeatured: function(sym) { state.featured = sym || "" },
    setCharted: function(list) {
      state.charted = list || []
      askCharts(false)
    },
    setHolding: function(v) {
      state.holding = !!v
      if (!state.holding && state.landing.length > 0) scheduleLand()
    },
    setCalendars: function(cals, cents) {
      state.calendars = cals
      state.centExchanges = cents || []
    },
    setListDates: function(dates) {
      state.listDates = dates || {}
      tagListDates()
    },
    setQuotesDirect: function(q) {
      state.quotes = q || {}
      emit({ quotes: true })
    },
    onHostPausedChanged: function() {
      markOwedWhilePaused()
      if (isHostPaused()) {
        state.userAsked = {}
        emit({ busy: true })
      }
    },
    ask: ask,
    sendWaiting: sendWaiting,
    restore: function(symbol, quote, entry) {
      if (state.quotes[symbol] && !firstAnswer(symbol)) return
      var qCh = false
      if (quote) {
        var nextQuotes = Object.assign({}, state.quotes)
        nextQuotes[symbol] = quote
        state.quotes = Overnight.withListDates(nextQuotes, state.listDates, host.now())
        qCh = true
      }
      var nextEntries = Object.assign({}, state.entries)
      nextEntries[symbol] = Object.assign({ status: "ok", receivedAt: 0, answeredAt: 0 }, entry)
      state.entries = nextEntries
      if (symbol in state.asked && !inRun(symbol)) {
        var nextAsked = Object.assign({}, state.asked)
        delete nextAsked[symbol]
        setAsked(nextAsked)
      }
      emit({ quotes: qCh, entries: true })
    },
    seed: function(saved) {
      var nextQuotes = Object.assign({}, state.quotes)
      var nextEntries = Object.assign({}, state.entries)
      var changed = false
      for (var symbol in saved) {
        if (state.symbols.indexOf(symbol) < 0 || !firstAnswer(symbol) || state.quotes[symbol]) continue
        nextQuotes[symbol] = saved[symbol].quote
        nextEntries[symbol] = { status: "saved", receivedAt: saved[symbol].receivedAt, answeredAt: 0 }
        changed = true
      }
      if (changed) {
        state.quotes = Overnight.withListDates(nextQuotes, state.listDates, host.now())
        state.entries = nextEntries
        emit({ quotes: true, entries: true })
      }
    },
    destroy: function() {
      if (firstBatch) firstBatch.stop()
      if (refreshBatch) refreshBatch.stop()
      if (cancelGrace) cancelGrace()
      if (cancelLand) cancelLand()
      if (cancelRetry) cancelRetry()
    }
  }
}

// ---- Yahoo history feed

function createHistoryFeed(cfg) {
  var host = defaultHost(cfg.host)
  var gate = cfg.gate || null
  var keep = 40
  var retryAfter = cfg.retryAfter !== undefined ? cfg.retryAfter : 2500

  var state = {
    entries: {},
    centExchanges: [],
    inUse: [],
    calendars: null,
    wanted: null,
    job: null,
    attempts: 0,
    stopped: false,
    waitingForScreen: false,
    waitingForBudget: false,
    holding: false
  }
  var lru = { seq: 0, at: {} }
  var activeBatch = null
  var landing = null
  var cancelRetry = null
  var cancelLand = null
  var cancelHeld = null

  function emit(changed) {
    if (cfg.onChange) cfg.onChange(changed || {})
  }

  function keyFor(symbol, range) {
    return History.historyKey(symbol, range)
  }

  function holds(request, key) {
    return !!request && request.charts.some(function(c) { return c.key === key })
  }

  function covers(request, next) {
    return !!request && !!next && next.ahead === request.ahead && next.range === request.range
      && next.charts.every(function(c) { return holds(request, c.key) })
  }

  function touch(key) {
    lru.at[key] = ++lru.seq
  }

  function setEntries(values) {
    for (var k in values) touch(k)
    var next = History.historiesKept(state.entries, values, state.inUse, keep, lru.at)
    for (var old in lru.at) if (!(old in next)) delete lru.at[old]
    state.entries = next
    emit({ entries: true })
  }

  function sendNext() {
    if (state.job) return
    if (!state.wanted) {
      if (cfg.onIdle) cfg.onIdle()
      return
    }
    state.job = state.wanted
    state.attempts = 0
    emit({ busy: true })
    run()
  }

  function endJob() {
    state.waitingForScreen = false
    state.waitingForBudget = false
    state.job = null
    state.attempts = 0
    state.stopped = false
    emit({ busy: true })
    sendNext()
  }

  function goodEntries(request, histories) {
    var now = host.now()
    var values = {}
    for (var i = 0; i < request.charts.length; i++) {
      var chart = request.charts[i]
      var history = histories[i]
      if (!history) continue
      var dropped = Quote.bucketTimes(history.droppedTimes)
      var previous = state.entries[chart.key]
      var previousDropped = Quote.bucketTimes(previous && previous.history ? previous.history.droppedTimes : null)
      if (dropped && dropped !== previousDropped) {
        host.warn("stonks: " + chart.symbol + " " + request.range + " dropped stray buckets " + dropped)
      }
      values[chart.key] = { status: "ok", history: history, receivedAt: now, answeredAt: now }
    }
    return values
  }

  function settle(histories) {
    var request = state.job
    if (!request) return
    state.wanted = null
    var now = host.now()
    var values = goodEntries(request, histories)
    for (var i = 0; i < request.charts.length; i++) {
      if (histories[i]) continue
      if (request.ahead) {
        if (cfg.onMissed) cfg.onMissed(request.charts[i].key)
      } else {
        values[request.charts[i].key] = { status: "failed", answeredAt: now }
      }
    }
    if (Object.keys(values).length > 0) setEntries(values)
    endJob()
  }

  function parseAnswer(answer, range) {
    if (!answer || answer.kind !== "ok") return null
    var body = answer.body
    answer.body = null
    try { return History.parseHistory(JSON.parse(body), range, state.centExchanges) } catch (e) { return null }
  }

  function land(request, answers, histories) {
    if (state.stopped || !covers(request, state.wanted)) {
      var kept = goodEntries(request, histories)
      if (state.wanted && !state.wanted.ahead && state.wanted.charts[0].key in kept) state.wanted = null
      if (Object.keys(kept).length > 0) setEntries(kept)
      endJob()
      return
    }
    var answer = answers[0]
    if (!request.ahead && !histories[0] && state.attempts < 2 && answer && (answer.kind === "bad" || answer.kind === "ok")) {
      if (cancelRetry) cancelRetry()
      cancelRetry = host.after(retryAfter, function() {
        cancelRetry = null
        run()
      })
      return
    }
    settle(histories)
  }

  function scheduleLand() {
    if (cancelLand || !landing) return
    cancelLand = host.after(0, function() {
      cancelLand = null
      landStep()
    })
  }

  function landStep() {
    if (!landing) return
    if (state.holding && landing.request.ahead) return
    var until = host.nowMs() + 8
    while (landing.histories.length < landing.answers.length && host.nowMs() < until) {
      landing.histories.push(parseAnswer(landing.answers[landing.histories.length], landing.request.range))
    }
    if (landing.histories.length < landing.answers.length) {
      scheduleLand()
      return
    }
    var done = landing
    landing = null
    land(done.request, done.answers, done.histories)
  }

  function receive(got) {
    activeBatch = null
    var request = state.job
    if (!request) return
    landing = {
      request: request,
      answers: request.charts.map(function(c, i) {
        for (var j = 0; j < got.length; j++) if (got[j].index === i) return got[j]
        return null
      }),
      histories: []
    }
    scheduleLand()
  }

  function run() {
    if (!state.job) return
    if (cfg.mayAsk && !cfg.mayAsk()) {
      state.waitingForScreen = true
      return
    }
    state.waitingForScreen = false
    state.waitingForBudget = false
    if (state.job.ahead) {
      var limit = Math.min(state.job.charts.length, Http.MOST_URLS)
      var granted = limit
      if (gate) {
        granted = 0
        while (granted < limit && gate.spare() && gate.take(1) === 1) granted++
      }
      if (granted === 0) {
        state.wanted = null
        endJob()
        return
      }
      if (granted < state.job.charts.length) {
        var cut = Object.assign({}, state.job, { charts: state.job.charts.slice(0, granted) })
        state.wanted = cut
        state.job = cut
      }
    } else if (gate && gate.take(1) === 0) {
      if (gate.state().paused) {
        if (cancelHeld) cancelHeld()
        cancelHeld = host.after(0, function() {
          cancelHeld = null
          settle([null])
        })
      } else {
        state.waitingForBudget = true
        emit({ busy: true })
      }
      return
    }
    state.attempts = state.attempts + 1
    emit({ busy: true })
    var range = state.job.range
    var urls = state.job.charts.map(function(c) { return History.historyUrl(c.symbol, range) })
    var batch = Http.sendBatch(urls, {
      cap: Http.HISTORY_CAP,
      gate: gate,
      after: host.after,
      transport: host.transport
    }, {
      onEnded: receive
    })
    if (batch.isOut()) activeBatch = batch
  }

  function want(next) {
    state.wanted = next
    emit({ busy: true })
    if (state.job && !covers(state.job, next)) {
      if (state.waitingForScreen || state.waitingForBudget || cancelRetry || cancelHeld) {
        if (cancelRetry) { cancelRetry(); cancelRetry = null }
        if (cancelHeld) { cancelHeld(); cancelHeld = null }
        endJob()
      } else if (!state.stopped && activeBatch) {
        state.stopped = true
        activeBatch.stop()
      }
      return
    }
    sendNext()
  }

  return {
    state: state,
    keep: keep,
    keyFor: keyFor,
    busy: function() { return state.job !== null || state.wanted !== null },
    setCalendars: function(cals, cents) { state.calendars = cals; state.centExchanges = cents || [] },
    setInUse: function(list) { state.inUse = list || [] },
    setHolding: function(v) {
      state.holding = !!v
      if (!state.holding && landing) scheduleLand()
    },
    request: function(symbol, range, force) {
      var sym = String(symbol || "").toUpperCase()
      if (!History.historyUrl(sym, range)) { want(null); return }
      var key = keyFor(sym, range)
      if (state.wanted && !state.wanted.ahead && state.wanted.charts[0].key === key) return
      var now = host.now()
      var quote = cfg.quoteFor ? cfg.quoteFor(sym) : null
      var trading = !!quote && (quote.crypto || Market.inRegularSession(quote, now, state.calendars))
      if (!force && History.historyFresh(state.entries[key], now, quote, range, trading)) {
        touch(key)
        if (!state.wanted || !state.wanted.ahead || state.wanted.range !== range) want(null)
        return
      }
      want({ range: range, ahead: false, charts: [{ key: key, symbol: sym }] })
    },
    requestAhead: function(symbols, range) {
      var charts = symbols.map(function(s) { return String(s || "").toUpperCase() })
        .filter(function(s) { return !!History.historyUrl(s, range) })
        .map(function(s) { return { key: keyFor(s, range), symbol: s } })
      if (charts.length > 0) want({ range: range, ahead: true, charts: charts })
    },
    clear: function() { want(null) },
    sendWaiting: function() { if (state.job && (state.waitingForScreen || state.waitingForBudget)) run() },
    onGatePausedChanged: function() {
      if (gate && gate.state().paused && state.waitingForBudget) run()
    },
    destroy: function() {
      if (activeBatch) activeBatch.stop()
      if (cancelRetry) cancelRetry()
      if (cancelLand) cancelLand()
      if (cancelHeld) cancelHeld()
    }
  }
}

// ---- Yahoo fundamentals feed (uses Qt QNetworkCookieJar automatically)

function createFundamentalsFeed(cfg) {
  var host = defaultHost(cfg.host)
  var gate = cfg.gate || null

  var state = {
    entries: {},
    wanted: [],
    crumb: "",
    authBlockedUntil: 0,
    job: null,
    waitingForScreen: false,
    waitingForBudget: false,
    failed: []
  }
  var activeBatch = null

  function emit(changed) {
    if (cfg.onChange) cfg.onChange(changed || {})
  }

  function wants(symbol) {
    return state.wanted.indexOf(symbol) >= 0
  }

  function due(symbol) {
    if (state.failed.indexOf(symbol) >= 0) return false
    var at = host.now()
    if (!state.crumb && at < state.authBlockedUntil) return false
    return Fundamentals.fundamentalsDue(state.entries[symbol], at)
  }

  function miss(symbol) {
    if (wants(symbol) && state.failed.indexOf(symbol) < 0) state.failed = state.failed.concat([symbol])
  }

  function keep(symbol, entry) {
    var next = Object.assign({}, state.entries)
    next[symbol] = entry
    state.entries = next
    emit({ entries: true })
  }

  function clearAuth(block) {
    state.crumb = ""
    if (block) state.authBlockedUntil = host.now() + Fundamentals.AUTH_COOLDOWN
  }

  function done() {
    state.waitingForScreen = false
    state.waitingForBudget = false
    state.job = null
    look()
  }

  function fail(symbol) {
    miss(symbol)
    var prev = state.entries[symbol]
    if (prev && prev.fundamentals) keep(symbol, Object.assign({}, prev, { status: "failed" }))
    else keep(symbol, { status: "failed", fundamentals: null, checkedAt: 0 })
    done()
  }

  function receive(got) {
    activeBatch = null
    if (!state.job) return
    var answer = got.length ? got[0] : null
    var step = state.job.step
    if (step === "cookie") {
      // fc.yahoo.com sets the .yahoo.com session cookie directly into Qt's
      // QNetworkCookieJar on its normal 404 ("missing") or 200 ("ok") reply.
      var cookieOk = !!answer && (answer.kind === "ok" || answer.kind === "missing")
      if (!cookieOk) {
        clearAuth(!answer || (answer.kind !== "refused" && answer.kind !== "none"))
        fail(state.job.symbol)
        return
      }
      if (!wants(state.job.symbol)) { done(); return }
      state.job = Object.assign({}, state.job, { step: "crumb" })
      run()
      return
    }
    if (step === "crumb") {
      var cr = answer && answer.kind === "ok" ? Fundamentals.parseCrumb(answer.body) : ""
      if (!cr) {
        clearAuth(!answer || (answer.kind !== "refused" && answer.kind !== "none"))
        fail(state.job.symbol)
        return
      }
      state.crumb = cr
      if (!wants(state.job.symbol)) { done(); return }
      state.job = Object.assign({}, state.job, { step: "quote" })
      run()
      return
    }
    if (answer && (answer.status === 401 || answer.status === 403)) {
      clearAuth(state.job.refreshedAuth)
      if (!state.job.refreshedAuth) {
        if (wants(state.job.symbol)) {
          state.job = { symbol: state.job.symbol, step: "cookie", refreshedAuth: true }
          run()
        } else {
          done()
        }
        return
      }
      fail(state.job.symbol)
      return
    }
    var read = null
    try {
      var json = answer && answer.kind === "ok" ? JSON.parse(answer.body) : null
      read = Fundamentals.parseFundamentals(json, state.job.symbol)
    } catch (e) {
      read = null
    }
    if (!read) {
      fail(state.job.symbol)
      return
    }
    keep(state.job.symbol, { status: "ok", fundamentals: read, checkedAt: host.now() })
    done()
  }

  function run() {
    if (!state.job) return
    if (!wants(state.job.symbol)) { done(); return }
    if (cfg.mayAsk && !cfg.mayAsk()) {
      state.waitingForScreen = true
      state.waitingForBudget = false
      return
    }
    state.waitingForScreen = false
    state.waitingForBudget = false
    if (gate && gate.take(1) === 0) {
      if (gate.state().paused) fail(state.job.symbol)
      else {
        state.waitingForBudget = true
        emit({})
      }
      return
    }
    emit({})
    var url = state.job.step === "cookie" ? Fundamentals.COOKIE_URL
      : state.job.step === "crumb" ? Fundamentals.CRUMB_URL
      : Fundamentals.quoteUrl(state.job.symbol, state.crumb)
    var batch = Http.sendBatch([url], {
      cap: Http.FUNDAMENTALS_CAP,
      gate: gate,
      after: host.after,
      transport: host.transport
    }, {
      onEnded: receive
    })
    if (batch.isOut()) activeBatch = batch
  }

  function look() {
    var still = state.failed.filter(wants)
    if (still.length !== state.failed.length) state.failed = still
    if (state.job) {
      if ((state.waitingForScreen || state.waitingForBudget) && !wants(state.job.symbol)) done()
      return
    }
    var next = state.wanted.filter(due)[0]
    if (!next) return
    var needAuth = !state.crumb
    state.job = { symbol: next, step: needAuth ? "cookie" : "quote", refreshedAuth: needAuth }
    run()
  }

  return {
    state: state,
    busy: function() { return state.job !== null || state.wanted.some(due) },
    setWanted: function(list) {
      state.wanted = list || []
      look()
    },
    setEntriesDirect: function(e) { state.entries = e || {}; emit({ entries: true }) },
    tick: look,
    retry: function() {
      if (state.failed.length) state.failed = []
      state.authBlockedUntil = 0
      look()
    },
    sendWaiting: function() { if (state.job && (state.waitingForScreen || state.waitingForBudget)) run() },
    onGatePausedChanged: function() {
      if (gate && gate.state().paused && state.waitingForBudget) {
        if (state.job && (state.waitingForScreen || state.waitingForBudget)) run()
      }
    },
    destroy: function() { if (activeBatch) activeBatch.stop() }
  }
}

// ---- Unified Robinhood batch feed (overnight, lastTrade, listDates)

function createBatchFeed(cfg) {
  var host = defaultHost(cfg.host)
  var gate = cfg.gate || null
  var mode = cfg.mode // "overnight" | "lastTrade" | "listDates"
  var retryAfter = cfg.retryAfter !== undefined ? cfg.retryAfter : 2500

  var state = {
    entries: {},
    askedAt: 0,
    batches: [],
    retrying: [],
    retried: false,
    holding: false
  }
  var activeBatch = null
  var landing = null
  var cancelRetry = null
  var cancelLand = null
  var cancelHeld = null

  function emit(changed) {
    if (cfg.onChange) cfg.onChange(changed || {})
  }

  function isBusy() {
    return state.batches.length > 0 || state.retrying.length > 0
  }

  function batchHeld(batch, answer) {
    if (!state.holding) return false
    if (batch.symbols.length > 10) return true
    return !!answer && !!answer.body && answer.body.length > 750000
  }

  function buildBatches(symbols, at) {
    if (mode === "overnight") return Overnight.overnightBatches(symbols, state.entries, at)
    var step = mode === "lastTrade" ? Overnight.LAST_TRADE_BATCH : Overnight.LIST_DATE_BATCH
    var out = []
    for (var i = 0; i < symbols.length; i += step) out.push(symbols.slice(i, i + step))
    return out
  }

  function urlsAndCap(batches) {
    if (mode === "overnight") {
      return {
        urls: batches.map(function(b) { return Overnight.overnightUrl(b.symbols, b.span) }),
        caps: batches.map(function(b) { return Http.overnightCap(b.symbols.length, b.span) })
      }
    }
    if (mode === "lastTrade") {
      return {
        urls: batches.map(Overnight.lastTradeUrl),
        caps: batches.map(function(b) { return Overnight.lastTradeCap(b.length) })
      }
    }
    return {
      urls: batches.map(Overnight.listDateUrl),
      caps: batches.map(function(b) { return Http.instrumentsCap(b.length) })
    }
  }

  function landOvernight(job) {
    var next = Object.assign({}, state.entries)
    var g = gate ? gate.state() : null
    var blip = !!g && g.paused && g.pause === "none" && g.silences < 2
    var retrySymbols = []
    var changed = false
    for (var b = 0; b < state.batches.length; b++) {
      var batch = state.batches[b]
      for (var i = 0; i < batch.symbols.length; i++) {
        var symbol = batch.symbols[i]
        var had = state.entries[symbol]
        var got = job.listings[symbol]
        if (!got && !had && batch.span === "hour") continue
        if (got) {
          next[symbol] = { status: "ok", bars: got.bars, through: got.through, at: state.askedAt }
          changed = true
        } else if (blip) {
          continue
        } else if (!state.retried && (!g || !g.paused)) {
          retrySymbols.push(symbol)
        } else {
          next[symbol] = { status: "failed", bars: had ? had.bars : [], through: had ? had.through : null, at: state.askedAt }
          changed = true
        }
      }
    }
    landing = null
    state.batches = []
    if (retrySymbols.length > 0) {
      state.retrying = retrySymbols
      if (cancelRetry) cancelRetry()
      cancelRetry = host.after(retryAfter, function() {
        cancelRetry = null
        var syms = state.retrying
        state.retrying = []
        sendBatches(syms, state.askedAt, true)
      })
    }
    if (changed) state.entries = next
    emit({ entries: changed, busy: true })
  }

  function scheduleLandOvernight() {
    if (cancelLand || !landing) return
    cancelLand = host.after(0, function() {
      cancelLand = null
      landStepOvernight()
    })
  }

  function landStepOvernight() {
    if (!landing) return
    var job = landing
    var until = host.nowMs() + 8
    while (job.batch < state.batches.length && host.nowMs() < until) {
      var batch = state.batches[job.batch].symbols
      if (!job.results) {
        var answer = job.answers[job.batch]
        if (batchHeld(state.batches[job.batch], answer)) return
        try { job.results = answer && answer.kind === "ok" ? Overnight.overnightResults(JSON.parse(answer.body)) : null } catch (e) { job.results = null }
        job.answers[job.batch] = null
        job.read = 0
        if (!job.results) job.batch++
      } else {
        var symbol = batch[job.read]
        var parsed = null
        var unreadable = false
        try { parsed = Overnight.overnightAnswer(job.results, batch, job.read) } catch (e) { unreadable = true }
        var had = state.entries[symbol]
        var kept = Overnight.keptTrades(had, parsed, state.batches[job.batch].span)
        if (kept) job.listings[symbol] = { bars: had && Overnight.sameBars(had.bars, kept.bars) ? had.bars : kept.bars, through: kept.through }
        else if (unreadable) for (var k = 0; k < batch.length; k++) delete job.listings[batch[k]]
        if (unreadable || ++job.read >= batch.length) {
          job.results = null
          job.batch++
        }
      }
    }
    if (job.batch < state.batches.length) scheduleLandOvernight()
    else landOvernight(job)
  }

  function landLastTrade(got) {
    var next = Object.assign({}, state.entries)
    var g = gate ? gate.state() : null
    var blip = !!g && g.paused && g.pause === "none" && g.silences < 2
    var retrySymbols = []
    var changed = false
    for (var b = 0; b < state.batches.length; b++) {
      var symbols = state.batches[b]
      var answer = null
      for (var j = 0; j < got.length; j++) if (got[j].index === b) { answer = got[j]; break }
      var trades = null
      try { trades = answer && answer.kind === "ok" ? Overnight.lastTrades(JSON.parse(answer.body), symbols) : null } catch (e) { trades = null }
      if (trades) {
        for (var i = 0; i < symbols.length; i++) {
          var symbol = symbols[i]
          var had = state.entries[symbol]
          var trade = trades[symbol]
          if (had && had.trade && trade && had.trade.t === trade.t && had.trade.p === trade.p) trade = had.trade
          next[symbol] = { status: "ok", trade: trade, at: state.askedAt }
          changed = true
        }
      } else if (blip) {
        continue
      } else if (!state.retried && (!g || !g.paused)) {
        retrySymbols = retrySymbols.concat(symbols)
      } else {
        for (var f = 0; f < symbols.length; f++) {
          var fs = symbols[f]
          var prev = state.entries[fs]
          next[fs] = { status: "failed", trade: prev ? prev.trade : null, at: state.askedAt }
          changed = true
        }
      }
    }
    landing = null
    state.batches = []
    if (retrySymbols.length > 0) {
      state.retrying = retrySymbols
      if (cancelRetry) cancelRetry()
      cancelRetry = host.after(retryAfter, function() {
        cancelRetry = null
        var syms = state.retrying
        state.retrying = []
        sendBatches(syms, state.askedAt, true)
      })
    }
    if (changed) state.entries = next
    emit({ entries: changed, busy: true })
  }

  function landListDates(got) {
    var next = Object.assign({}, state.entries)
    for (var b = 0; b < state.batches.length; b++) {
      var batch = state.batches[b]
      var answer = null
      for (var j = 0; j < got.length; j++) if (got[j].index === b) { answer = got[j]; break }
      var dates = null
      try {
        var json = answer && answer.kind === "ok" ? JSON.parse(answer.body) : null
        dates = json ? Overnight.listDates(json, batch) : null
      } catch (e) { dates = null }
      for (var i = 0; i < batch.length; i++) {
        var sym = batch[i]
        next[sym] = Overnight.listDateEntry(dates, sym, state.entries[sym], state.askedAt)
      }
    }
    state.batches = []
    state.entries = next
    emit({ entries: true, busy: true })
  }

  function receive(got) {
    activeBatch = null
    if (mode === "overnight") {
      landing = {
        answers: state.batches.map(function(batch, b) {
          for (var j = 0; j < got.length; j++) if (got[j].index === b) return got[j]
          return null
        }),
        batch: 0, results: null, read: 0, listings: {}
      }
      scheduleLandOvernight()
    } else if (mode === "lastTrade") {
      landing = got
      if (!state.holding) landLastTrade(got)
    } else {
      landListDates(got)
    }
  }

  function sendBatches(symbols, at, isRetry) {
    if (!symbols || !symbols.length) return
    var batches = buildBatches(symbols, at)
    var maxUrls = mode === "overnight" ? Http.MOST_OVERNIGHT_URLS : Http.MOST_URLS
    var want = Math.min(batches.length, maxUrls)
    var granted = gate ? gate.take(want) : want
    if (granted === 0) {
      var g = gate ? gate.state() : null
      var shouldFail = mode === "listDates"
        ? (!!g && g.paused)
        : (!!g && g.paused && (g.pause === "refused" || g.silences >= 2))
      if (shouldFail) {
        state.batches = batches
        state.askedAt = at
        state.retried = true
        emit({ busy: true })
        if (cancelHeld) cancelHeld()
        cancelHeld = host.after(0, function() {
          cancelHeld = null
          receive([])
        })
      }
      return
    }
    state.batches = batches.slice(0, granted)
    state.askedAt = at
    state.retried = isRetry
    emit({ busy: true })
    var req = urlsAndCap(state.batches)
    var batch = Http.sendBatch(req.urls, {
      caps: req.caps,
      gate: gate,
      after: host.after,
      transport: host.transport
    }, {
      onEnded: receive
    })
    if (batch.isOut()) activeBatch = batch
  }

  return {
    state: state,
    busy: isBusy,
    fetch: function(symbols, at) {
      if (isBusy() || !symbols || !symbols.length) return
      sendBatches(symbols, at, false)
    },
    retryFailed: function() {
      if (mode === "listDates") return
      var next = null
      for (var symbol in state.entries) {
        if (state.entries[symbol].status === "failed" && !state.entries[symbol].retry) {
          if (!next) next = Object.assign({}, state.entries)
          next[symbol] = Object.assign({}, state.entries[symbol], { retry: true })
        }
      }
      if (next) {
        state.entries = next
        emit({ entries: true })
      }
    },
    setHolding: function(v) {
      state.holding = !!v
      if (!state.holding && landing) {
        if (mode === "overnight") scheduleLandOvernight()
        else if (mode === "lastTrade") landLastTrade(landing)
      }
    },
    setEntriesDirect: function(e) {
      state.entries = e || {}
      emit({ entries: true })
    },
    destroy: function() {
      if (activeBatch) activeBatch.stop()
      if (cancelRetry) cancelRetry()
      if (cancelLand) cancelLand()
      if (cancelHeld) cancelHeld()
    }
  }
}

// ---- Yahoo search feed

function createSearchFeed(cfg) {
  var host = defaultHost(cfg.host)
  var gate = cfg.gate || null
  var debounceMs = cfg.debounceMs !== undefined ? cfg.debounceMs : 250

  var state = {
    active: false,
    wanted: "",
    activeQuery: "",
    requestedQuery: "",
    kept: new Map()
  }
  var activeBatch = null
  var cancelDebounce = null

  function isOut() {
    return !!activeBatch && activeBatch.isOut()
  }

  function land(found, why) {
    if (cfg.onEnded) cfg.onEnded()
    if (state.activeQuery !== "") state.kept = Search.withAnswer(state.kept, state.activeQuery, found)
    if (state.active && state.activeQuery !== "" && state.activeQuery === state.wanted) {
      if (cfg.onAnswered) cfg.onAnswered(state.activeQuery, found, why)
    }
    if (state.requestedQuery !== "") {
      state.requestedQuery = ""
      if (!cancelDebounce) ask()
    }
  }

  function ask() {
    var q = state.wanted
    if (q.length < 1) return
    if (isOut()) {
      if (state.activeQuery === q) return
      state.requestedQuery = q
      state.activeQuery = ""
      activeBatch.stop()
      return
    }
    var held = Search.keptAnswer(state.kept, q)
    if (held) {
      state.requestedQuery = ""
      state.activeQuery = q
      land(held, "")
      return
    }
    if (cfg.mayAsk && !cfg.mayAsk()) {
      state.requestedQuery = q
      return
    }
    state.requestedQuery = ""
    state.activeQuery = q
    if (gate && gate.take(1) === 0) {
      var pause = gate.state().pause
      land(null, pause === "refused" || pause === "none" ? pause : "other")
      return
    }
    if (cfg.onAsked) cfg.onAsked()
    var batch = Http.sendBatch([Search.searchUrl(q)], {
      cap: Http.SEARCH_CAP,
      gate: gate,
      after: host.after,
      transport: host.transport
    }, {
      onEnded: function(got) {
        activeBatch = null
        var answer = got.length ? got[0] : null
        var found = null
        try { if (answer && answer.kind === "ok") found = Search.parseSearch(JSON.parse(answer.body)) } catch (e) {}
        land(found, Search.failure(answer))
      }
    })
    if (batch.isOut()) activeBatch = batch
  }

  function forget() {
    if (cancelDebounce) { cancelDebounce(); cancelDebounce = null }
    state.requestedQuery = ""
    state.activeQuery = ""
  }

  return {
    state: state,
    out: isOut,
    setActive: function(v) {
      state.active = !!v
      if (!state.active) state.kept = new Map()
    },
    setWanted: function(q) { state.wanted = String(q || "") },
    askSoon: function() {
      if (Search.keptAnswer(state.kept, state.wanted)) {
        if (cancelDebounce) { cancelDebounce(); cancelDebounce = null }
        ask()
      } else {
        if (cancelDebounce) cancelDebounce()
        cancelDebounce = host.after(debounceMs, function() {
          cancelDebounce = null
          ask()
        })
      }
    },
    ask: ask,
    askAgain: function() {
      if (cancelDebounce) { cancelDebounce(); cancelDebounce = null }
      state.kept = Search.withoutAnswer(state.kept, state.wanted)
      if (isOut() && state.activeQuery === state.wanted) {
        state.requestedQuery = ""
        if (cfg.onAsked) cfg.onAsked()
      } else {
        if (gate) gate.retryNow()
        ask()
      }
    },
    sendWaiting: function() {
      if (state.active && state.requestedQuery !== "" && !isOut()) ask()
    },
    forget: forget,
    drop: function() {
      forget()
      if (isOut()) activeBatch.stop()
    },
    destroy: function() {
      forget()
      if (activeBatch) activeBatch.stop()
    }
  }
}

// ---- GitHub release feed (deferred until first panel/window open)

function createReleaseFeed(cfg) {
  var host = defaultHost(cfg.host)
  var gate = cfg.gate || null
  var interval = 24 * 60 * 60

  var state = {
    version: "",
    ready: false,
    askedAt: 0,
    unanswered: false,
    againOwed: false
  }
  var activeBatch = null

  function emit() {
    if (cfg.onChange) cfg.onChange(state.version)
  }

  function sendWaiting() {
    if (!state.ready || (activeBatch && activeBatch.isOut())) return
    var now = host.now()
    if (state.askedAt > 0 && now - state.askedAt < interval) return
    if (cfg.mayAsk && !cfg.mayAsk()) return
    if (gate && gate.take(1) === 0) return
    state.askedAt = now
    var batch = Http.sendBatch([Release.MANIFEST_URL], {
      cap: Http.MANIFEST_CAP,
      gate: gate,
      after: host.after,
      transport: host.transport
    }, {
      onEnded: function(got) {
        activeBatch = null
        state.unanswered = got.length > 0 && got.every(function(a) { return a.kind === "none" })
        var named = got.length && got[0].kind === "ok" ? Release.manifestVersion(got[0].body) : ""
        if (named !== "" && named !== state.version) {
          state.version = named
          emit()
        }
        if (state.againOwed) {
          state.againOwed = false
          askAgain()
        }
      }
    })
    if (batch.isOut()) activeBatch = batch
  }

  function askAgain() {
    if (activeBatch && activeBatch.isOut()) {
      state.againOwed = true
      return
    }
    if (!state.unanswered) return
    state.askedAt = 0
    sendWaiting()
  }

  return {
    state: state,
    setReady: function(v) {
      state.ready = !!v
      sendWaiting()
    },
    sendWaiting: sendWaiting,
    askAgain: askAgain,
    destroy: function() { if (activeBatch) activeBatch.stop() }
  }
}
