.pragma library
.import "Asks.js" as Asks
.import "History.js" as History
.import "Http.js" as Http
.import "Market.js" as Market
.import "Overnight.js" as Overnight
.import "Quote.js" as Quote
.import "Search.js" as Search
.import "Settings.js" as Settings

// Pure-JS feed controllers over Http.js: host gates, Yahoo quotes/histories/
// fundamentals/search, Robinhood overnight/last-trade/list-date batches, and
// GitHub release checks. Each takes a `host` ({ now, nowMs, after, warn,
// transport }) so QML supplies its Timer pool while Bun runs with fake clocks.

// Monotonic positive-integer query buster for Yahoo's edge-cached spark endpoint.
var lastSparkBust = 0
function nextSparkBust(host) {
  var nowMs = host && host.nowMs ? host.nowMs() : 0
  lastSparkBust = Math.max(nowMs, lastSparkBust + 1)
  return lastSparkBust
}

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

function answerAt(got, idx) {
  for (var i = 0; i < got.length; i++) if (got[i].index === idx) return got[i]
  return null
}

function parseJson(answer, read) {
  if (!answer || answer.kind !== "ok" || !answer.body) return null
  try {
    var json = JSON.parse(answer.body)
    return read ? read(json) : json
  } catch (e) { return null }
}

function makeTimers(host) {
  var cancels = Object.create(null)
  return {
    set: function(name, ms, fn) {
      if (cancels[name]) cancels[name]()
      cancels[name] = host.after(ms, function() { delete cancels[name]; fn() })
    },
    has: function(name) { return !!cancels[name] },
    clear: function(name) { if (cancels[name]) { cancels[name](); delete cancels[name] } },
    clearAll: function() { for (var k in cancels) { cancels[k](); delete cancels[k] } }
  }
}

function sendHttp(urls, host, gate, opts, callbacks) {
  var o = Object.assign({ gate: gate, after: host.after, transport: host.transport }, opts)
  var batch = Http.sendBatch(urls, o, callbacks)
  return batch.isOut() ? batch : null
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
  var state = Http.openGate(limits.capacity)
  var budgetDueAt = 0

  function snapshot() {
    return {
      gate: state, pause: state.pause, paused: state.pause !== "",
      pausedUntil: state.pausedUntil, loneOut: state.loneOut, warned: state.warned,
      silences: state.silences, pauses: state.pauses, budgetDueAt: budgetDueAt
    }
  }
  function emit(reopened) { if (cfg.onChange) cfg.onChange(snapshot(), !!reopened) }

  return {
    now: function() { return host.now() },
    pauses: function() { return state.pauses },
    state: snapshot,
    setState: function(nextGate) {
      if (!nextGate) return
      state = nextGate; budgetDueAt = 0; emit(false)
    },
    take: function(count, bulk) {
      var taken = Http.takenFromGate(state, limits, count, bulk, host.now())
      state = taken.gate; budgetDueAt = taken.refillAt || 0
      if (taken.heldBack > 0) host.warn("stonks: " + name + "'s budget held back " + taken.heldBack + " requests")
      emit(false)
      return taken.granted
    },
    spare: function() {
      state = Http.refilledGate(state, limits, host.now())
      emit(false)
      return Http.gateHasSpare(state, limits)
    },
    report: function(kinds, retryAfter, sentUnder) {
      var heard = Http.gateAfterAnswers(state, kinds, retryAfter, sentUnder, host.now(), host.random())
      state = heard.gate; emit(heard.reopened)
    },
    retryNow: function() {
      var next = Http.gateRetriedNow(state, host.now())
      if (next !== state) { state = next; emit(false) }
    },
    clearOffline: function() {
      if (state.pause !== "none" || state.loneOut) return false
      state = Object.assign({}, state, { pause: "", pausedUntil: 0, silences: 0 })
      emit(true)
      return true
    },
    clearExpiredBudget: function(now) {
      if (budgetDueAt > 0 && now >= budgetDueAt) { budgetDueAt = 0; emit(false) }
    }
  }
}

// ---- Yahoo quote feed (watchlist and search preview)

function createQuoteFeed(cfg) {
  var host = defaultHost(cfg.host)
  var gate = cfg.gate || null
  var bulk = cfg.bulk !== false
  var retryAfter = cfg.retryAfter !== undefined ? cfg.retryAfter : 2500
  var timers = makeTimers(host)

  var state = {
    symbols: [], watched: [], featured: "", charted: [], holding: false,
    centExchanges: [], calendars: null, listDates: {},
    quotes: {}, entries: {}, asked: {}, owed: {}, asking: {}, userAsked: {},
    firstRun: [], refreshRun: [], tries: {}, retrying: [], toJudge: [], landing: []
  }
  var askedMs = {}, applying = false, firstBatch = null, refreshBatch = null

  function emit(ch) { if (cfg.onChange) cfg.onChange(ch || {}) }
  function isHostPaused() { return !!gate && gate.state().paused }
  function firstAnswer(sym) { return Asks.firstAnswer(state.entries[sym]) }
  function inRun(sym) { return state.firstRun.indexOf(sym) >= 0 || state.refreshRun.indexOf(sym) >= 0 }
  function nightOf(listing) { return Overnight.yahooNight(listing, state.calendars) }
  function twoDays(sym) { return Asks.twoDays(state.quotes[sym] || null, host.now(), state.calendars) }

  function pruneMap(map, keepFn) {
    var next = null
    for (var k in map) {
      if (keepFn(k)) continue
      if (!next) next = Object.assign({}, map)
      delete next[k]
    }
    return next || map
  }

  function kept(map) {
    var allow = Object.create(null)
    for (var i = 0; i < state.symbols.length; i++) allow[state.symbols[i]] = true
    return pruneMap(map, function(k) { return allow[k] === true })
  }

  function trackAsks() {
    timers.clear("grace")
    var nowMs = host.nowMs(), since = {}, inGrace = {}, ends = 0
    for (var s in state.asked) {
      since[s] = s in askedMs ? askedMs[s] : nowMs
      var end = since[s] + Market.ASKED_GRACE * 1000
      if (end > nowMs) { inGrace[s] = true; if (!ends || end < ends) ends = end }
    }
    askedMs = since
    if (Object.keys(state.asking).join(",") !== Object.keys(inGrace).join(",")) {
      state.asking = inGrace; emit({ asking: true })
    }
    if (ends) timers.set("grace", Math.max(1, ends - nowMs), trackAsks)
  }

  function setAsked(next) {
    if (next === state.asked) return
    state.asked = next
    var owing = pruneMap(state.owed, function(s) { return s in state.asked })
    var owedChanged = owing !== state.owed
    if (owedChanged) state.owed = owing
    state.userAsked = pruneMap(state.userAsked, function(s) { return s in state.asked })
    trackAsks()
    emit({ asked: true, owed: owedChanged, busy: true })
  }

  function markOwed(list) {
    var next = null, at = host.now()
    for (var i = 0; i < list.length; i++) {
      if (list[i] in state.owed) continue
      if (!next) next = Object.assign({}, state.owed)
      next[list[i]] = at
    }
    if (next) { state.owed = next; emit({ owed: true }) }
  }

  function markOwedWhilePaused() {
    if (isHostPaused()) markOwed(state.symbols.filter(function(s) { return s in state.asked }))
  }

  function tagListDates() {
    var tagged = Overnight.withListDates(state.quotes, state.listDates, host.now())
    if (tagged !== state.quotes) { state.quotes = tagged; emit({ quotes: true }) }
  }

  function dropUnwatched() {
    var next = Asks.keptAsks(state.asked, state.watched, state.entries, state.firstRun.concat(state.refreshRun))
    if (next !== state.asked) setAsked(next)
  }

  function runOf(first) {
    for (var i = 0; i < state.landing.length; i++)
      if (state.landing[i].first === first && !state.landing[i].ended) return state.landing[i]
    return null
  }

  function scheduleLand() {
    if (!timers.has("land") && !state.holding) timers.set("land", 0, landStep)
  }

  function readAnswer(answer, request) {
    if (answer.kind !== "ok" || !request) return true
    if (!request.spark) {
      var quote = parseJson(answer, function(j) { return Quote.parseChart(j, state.centExchanges, host.now(), nightOf, request.symbols[0]) })
      answer.body = null
      answer.outcomes = {}
      answer.outcomes[request.symbols[0]] = quote ? { quote: quote, unjudged: false } : null
      return true
    }
    if (!answer.outcomes) {
      answer.days = parseJson(answer, Quote.sparkResults)
      answer.body = null; answer.outcomes = {}; answer.done = 0
      return false
    }
    var sym = request.symbols[answer.done++]
    var prev = state.quotes[sym], outcome = null
    try {
      outcome = !answer.days ? null : !(sym in answer.days) ? "missing"
        : Quote.sparkQuote(answer.days[sym], prev && prev.verdict || null, state.centExchanges, host.now(), nightOf, sym)
    } catch (e) { outcome = null }
    answer.outcomes[sym] = outcome
    if (answer.done < request.symbols.length) return false
    answer.days = null
    return true
  }

  function apply(job, got) {
    applying = true
    try {
      var next = Asks.quotesLanded({
        quotes: state.quotes, entries: state.entries, asked: state.asked, tries: state.tries, toJudge: state.toJudge
      }, job.requests, got, state.symbols, state.calendars, host.now())
      for (var i = 0; i < next.warnings.length; i++) host.warn("stonks: " + next.warnings[i])
      job.retry = job.retry.concat(next.retry)
      if (!job.first) {
        job.back = job.back.concat(next.back)
        state.userAsked = pruneMap(state.userAsked, function(s) { return next.back.indexOf(s) < 0 })
      }
      var quotesChanged = next.quotes !== state.quotes
      if (quotesChanged) state.quotes = Overnight.withListDates(next.quotes, state.listDates, host.now())
      state.entries = next.entries; state.toJudge = next.toJudge; state.tries = next.tries
      setAsked(next.asked)
      emit({ quotes: quotesChanged, entries: true, busy: true })
    } finally { applying = false }
  }

  function finishJob(job) {
    applying = true
    try {
      if (job.first) state.firstRun = []
      else {
        var missed = state.refreshRun.filter(function(s) { return job.back.indexOf(s) < 0 })
        state.userAsked = pruneMap(state.userAsked, function(s) { return missed.indexOf(s) < 0 })
        state.refreshRun = []
      }
      dropUnwatched()
      if (job.retry.length) {
        state.retrying = state.retrying.concat(job.retry)
        timers.set("retry", retryAfter, function() { state.retrying = []; sendWaiting() })
      }
      emit({ busy: true, landing: true })
    } finally { applying = false }
    askCharts(true)
  }

  function landStep() {
    if (state.holding) return
    var until = host.nowMs() + 8, more = false
    for (var i = 0; i < state.landing.length; i++) {
      var job = state.landing[i], read = []
      while (job.read < job.answers.length && host.nowMs() < until) {
        var answer = job.answers[job.read]
        if (!readAnswer(answer, job.requests[answer.index])) continue
        read.push(answer); job.read++
      }
      if (read.length > 0) apply(job, read)
      if (job.read < job.answers.length) more = true
    }
    var doneJobs = state.landing.filter(function(j) { return j.ended && j.read >= j.answers.length })
    if (doneJobs.length > 0) {
      state.landing = state.landing.filter(function(j) { return doneJobs.indexOf(j) < 0 })
      for (var d = 0; d < doneJobs.length; d++) finishJob(doneJobs[d])
    }
    if (more) scheduleLand()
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
    for (var j = 0; requests.length === 0 && j < Math.min(judging.length, 4); j++) {
      if (gate && !(gate.spare() && gate.take(1, bulk) === 1)) break
      run.push({ symbols: [judging[j]], spark: false })
    }
    if (run.length === 0) return
    var runSymbols = []
    for (var r = 0; r < run.length; r++) runSymbols = runSymbols.concat(run[r].symbols)
    if (first) state.firstRun = runSymbols; else state.refreshRun = runSymbols
    state.landing = state.landing.concat([{ first: first, requests: run, answers: [], read: 0, ended: false, retry: [], back: [] }])
    markOwed(runSymbols.filter(function(s) { return s in state.asked }))
    var urls = run.map(function(req) {
      return req.spark ? Quote.sparkUrl(req.symbols, req.symbols.some(twoDays), nextSparkBust(host))
        : Quote.chartUrl(req.symbols[0], twoDays(req.symbols[0]))
    })
    var caps = run.map(function(req) { return req.spark ? Http.SPARK_CAP : Http.DAY_CAP })
    emit({ busy: true, landing: true })
    var handle = sendHttp(urls, host, gate, { caps: caps, streaming: true }, {
      onAnswer: function(answer) {
        var job = runOf(first)
        if (!job) return
        job.answers = job.answers.concat([answer]); scheduleLand()
      },
      onEnded: function() {
        if (first) firstBatch = null; else refreshBatch = null
        var job = runOf(first)
        if (!job) return
        if (!isHostPaused()) {
          var seen = Object.create(null)
          for (var a = 0; a < job.answers.length; a++) seen[job.answers[a].index] = true
          for (var b = 0; b < job.requests.length; b++)
            if (!seen[b]) job.answers.push({ index: b, status: 0, kind: "bad", body: "", retryAfter: 0 })
        }
        job.ended = true; scheduleLand(); emit({ busy: true })
      }
    })
    if (handle) { if (first) firstBatch = handle; else refreshBatch = handle }
  }

  function sendWaiting() { markOwedWhilePaused(); sendRun(true); sendRun(false) }

  function ask(list, at, user) {
    var next = null
    for (var i = 0; i < list.length; i++) {
      var s = list[i]
      if (state.symbols.indexOf(s) < 0 || s in state.asked) continue
      if (!next) next = Object.assign({}, state.asked)
      next[s] = at
    }
    if (next) setAsked(next)
    if (user && !isHostPaused()) {
      var waiting = null
      for (var j = 0; j < list.length; j++) {
        if (!(list[j] in state.asked) || list[j] in state.userAsked) continue
        if (!waiting) waiting = Object.assign({}, state.userAsked)
        waiting[list[j]] = true
      }
      if (waiting) { state.userAsked = waiting; emit({ busy: true }) }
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
    userOut: function() { return state.refreshRun.some(function(s) { return s in state.userAsked }) },
    setSymbols: function(list) {
      state.symbols = list || []
      var nextQ = kept(state.quotes), nextE = kept(state.entries)
      var qCh = nextQ !== state.quotes, eCh = nextE !== state.entries
      state.quotes = nextQ; state.entries = nextE; state.tries = kept(state.tries)
      state.toJudge = state.toJudge.filter(function(s) { return state.symbols.indexOf(s) >= 0 })
      var nextAsked = kept(state.asked)
      for (var i = 0; i < state.symbols.length; i++) {
        var s = state.symbols[i]
        if (firstAnswer(s) && !(s in nextAsked)) nextAsked[s] = host.now()
      }
      setAsked(nextAsked)
      if (qCh || eCh) emit({ quotes: qCh, entries: eCh })
      sendWaiting()
    },
    setWatched: function(list) { state.watched = list || []; dropUnwatched() },
    setFeatured: function(sym) { state.featured = sym || "" },
    setCharted: function(list) { state.charted = list || []; askCharts(false) },
    setHolding: function(v) { state.holding = !!v; if (!state.holding && state.landing.length > 0) scheduleLand() },
    setCalendars: function(cals, cents) { state.calendars = cals; state.centExchanges = cents || [] },
    setListDates: function(dates) { state.listDates = dates || {}; tagListDates() },
    setQuotesDirect: function(q) { state.quotes = q || {}; emit({ quotes: true }) },
    onHostPausedChanged: function() {
      markOwedWhilePaused()
      if (isHostPaused()) { state.userAsked = {}; emit({ busy: true }) }
    },
    ask: ask,
    sendWaiting: sendWaiting,
    restore: function(symbol, quote, entry) {
      if (state.quotes[symbol] && !firstAnswer(symbol)) return
      var qCh = false
      if (quote) {
        var nq = Object.assign({}, state.quotes); nq[symbol] = quote
        state.quotes = Overnight.withListDates(nq, state.listDates, host.now()); qCh = true
      }
      var ne = Object.assign({}, state.entries)
      ne[symbol] = Object.assign({ status: "ok", receivedAt: 0, answeredAt: 0 }, entry)
      state.entries = ne
      if (symbol in state.asked && !inRun(symbol))
        setAsked(pruneMap(state.asked, function(s) { return s !== symbol }))
      emit({ quotes: qCh, entries: true })
    },
    seed: function(saved) {
      var nq = Object.assign({}, state.quotes), ne = Object.assign({}, state.entries), changed = false
      for (var sym in saved) {
        if (state.symbols.indexOf(sym) < 0 || !firstAnswer(sym) || state.quotes[sym]) continue
        nq[sym] = saved[sym].quote; ne[sym] = { status: "saved", receivedAt: saved[sym].receivedAt, answeredAt: 0 }
        changed = true
      }
      if (changed) {
        state.quotes = Overnight.withListDates(nq, state.listDates, host.now())
        state.entries = ne; emit({ quotes: true, entries: true })
      }
    },
    destroy: function() {
      if (firstBatch) firstBatch.stop()
      if (refreshBatch) refreshBatch.stop()
      timers.clearAll()
    }
  }
}

// ---- Yahoo history feed

function createHistoryFeed(cfg) {
  var host = defaultHost(cfg.host)
  var gate = cfg.gate || null
  var keep = 40
  var retryAfter = cfg.retryAfter !== undefined ? cfg.retryAfter : 2500
  var timers = makeTimers(host)

  var state = {
    entries: {}, centExchanges: [], inUse: [], calendars: null,
    wanted: null, job: null, attempts: 0, stopped: false,
    waitingForScreen: false, waitingForBudget: false, holding: false
  }
  var lru = { seq: 0, at: {} }, activeBatch = null, landing = null

  function emit(ch) { if (cfg.onChange) cfg.onChange(ch || {}) }
  function keyFor(symbol, range) { return History.historyKey(symbol, range) }
  function covers(req, next) {
    return !!req && !!next && next.ahead === req.ahead && next.range === req.range
      && next.charts.every(function(c) { return req.charts.some(function(r) { return r.key === c.key }) })
  }

  function setEntries(values) {
    for (var k in values) lru.at[k] = ++lru.seq
    var next = History.historiesKept(state.entries, values, state.inUse, keep, lru.at)
    for (var old in lru.at) if (!(old in next)) delete lru.at[old]
    state.entries = next; emit({ entries: true })
  }

  function sendNext() {
    if (state.job) return
    if (!state.wanted) { if (cfg.onIdle) cfg.onIdle(); return }
    state.job = state.wanted; state.attempts = 0; emit({ busy: true }); run()
  }

  function endJob() {
    state.waitingForScreen = false; state.waitingForBudget = false
    state.job = null; state.attempts = 0; state.stopped = false
    emit({ busy: true }); sendNext()
  }

  function goodEntries(request, histories) {
    var now = host.now(), values = {}
    for (var i = 0; i < request.charts.length; i++) {
      var chart = request.charts[i], h = histories[i]
      if (!h) continue
      var dropped = Quote.bucketTimes(h.droppedTimes)
      var prev = state.entries[chart.key]
      if (dropped && dropped !== Quote.bucketTimes(prev && prev.history ? prev.history.droppedTimes : null))
        host.warn("stonks: " + chart.symbol + " " + request.range + " dropped stray buckets " + dropped)
      values[chart.key] = { status: "ok", history: h, receivedAt: now, answeredAt: now }
    }
    return values
  }

  function settle(histories) {
    var request = state.job
    if (!request) return
    state.wanted = null
    var now = host.now(), values = goodEntries(request, histories)
    for (var i = 0; i < request.charts.length; i++) {
      if (histories[i]) continue
      if (request.ahead) { if (cfg.onMissed) cfg.onMissed(request.charts[i].key) }
      else values[request.charts[i].key] = { status: "failed", answeredAt: now }
    }
    if (Object.keys(values).length > 0) setEntries(values)
    endJob()
  }

  function landStep() {
    if (!landing || (state.holding && landing.request.ahead)) return
    var until = host.nowMs() + 8
    while (landing.histories.length < landing.answers.length && host.nowMs() < until) {
      var ans = landing.answers[landing.histories.length]
      var hist = parseJson(ans, function(j) { return History.parseHistory(j, landing.request.range, state.centExchanges) })
      if (ans) ans.body = null
      landing.histories.push(hist)
    }
    if (landing.histories.length < landing.answers.length) {
      if (!timers.has("land")) timers.set("land", 0, landStep)
      return
    }
    var done = landing; landing = null
    if (state.stopped || !covers(done.request, state.wanted)) {
      var kept = goodEntries(done.request, done.histories)
      if (state.wanted && !state.wanted.ahead && state.wanted.charts[0].key in kept) state.wanted = null
      if (Object.keys(kept).length > 0) setEntries(kept)
      endJob()
      return
    }
    var first = done.answers[0]
    if (!done.request.ahead && !done.histories[0] && state.attempts < 2 && first && (first.kind === "bad" || first.kind === "ok")) {
      timers.set("retry", retryAfter, run)
      return
    }
    settle(done.histories)
  }

  function run() {
    if (!state.job) return
    if (cfg.mayAsk && !cfg.mayAsk()) { state.waitingForScreen = true; return }
    state.waitingForScreen = false; state.waitingForBudget = false
    if (state.job.ahead) {
      var limit = Math.min(state.job.charts.length, Http.MOST_URLS), granted = limit
      if (gate) { granted = 0; while (granted < limit && gate.spare() && gate.take(1) === 1) granted++ }
      if (granted === 0) { state.wanted = null; endJob(); return }
      if (granted < state.job.charts.length) {
        var cut = Object.assign({}, state.job, { charts: state.job.charts.slice(0, granted) })
        state.wanted = cut; state.job = cut
      }
    } else if (gate && gate.take(1) === 0) {
      if (gate.state().paused) timers.set("held", 0, function() { settle([null]) })
      else { state.waitingForBudget = true; emit({ busy: true }) }
      return
    }
    state.attempts++
    emit({ busy: true })
    var range = state.job.range
    var urls = state.job.charts.map(function(c) { return History.historyUrl(c.symbol, range) })
    activeBatch = sendHttp(urls, host, gate, { cap: Http.HISTORY_CAP }, {
      onEnded: function(got) {
        activeBatch = null
        if (!state.job) return
        landing = { request: state.job, answers: state.job.charts.map(function(c, i) { return answerAt(got, i) }), histories: [] }
        if (!timers.has("land")) timers.set("land", 0, landStep)
      }
    })
  }

  function want(next) {
    state.wanted = next; emit({ busy: true })
    if (state.job && !covers(state.job, next)) {
      if (state.waitingForScreen || state.waitingForBudget || timers.has("retry") || timers.has("held")) {
        timers.clear("retry"); timers.clear("held"); endJob()
      } else if (!state.stopped && activeBatch) {
        state.stopped = true; activeBatch.stop()
      }
      return
    }
    sendNext()
  }

  return {
    state: state, keep: keep, keyFor: keyFor,
    busy: function() { return state.job !== null || state.wanted !== null },
    setCalendars: function(cals, cents) { state.calendars = cals; state.centExchanges = cents || [] },
    setInUse: function(list) { state.inUse = list || [] },
    setHolding: function(v) { state.holding = !!v; if (!state.holding && landing && !timers.has("land")) timers.set("land", 0, landStep) },
    request: function(symbol, range, force) {
      var sym = String(symbol || "").toUpperCase()
      if (!History.historyUrl(sym, range)) { want(null); return }
      var key = keyFor(sym, range)
      if (state.wanted && !state.wanted.ahead && state.wanted.charts[0].key === key) return
      var now = host.now(), quote = cfg.quoteFor ? cfg.quoteFor(sym) : null
      var trading = !!quote && (quote.crypto || Market.inRegularSession(quote, now, state.calendars))
      if (!force && History.historyFresh(state.entries[key], now, quote, range, trading)) {
        lru.at[key] = ++lru.seq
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
    onGatePausedChanged: function() { if (gate && gate.state().paused && state.waitingForBudget) run() },
    destroy: function() { if (activeBatch) activeBatch.stop(); timers.clearAll() }
  }
}

// ---- Yahoo fundamentals feed (uses Qt QNetworkCookieJar automatically)

function createFundamentalsFeed(cfg) {
  var host = defaultHost(cfg.host)
  var gate = cfg.gate || null
  var state = { entries: {}, wanted: [], crumb: "", authBlockedUntil: 0, job: null, waitingForScreen: false, waitingForBudget: false, failed: [] }
  var activeBatch = null

  function emit(ch) { if (cfg.onChange) cfg.onChange(ch || {}) }
  function wants(sym) { return state.wanted.indexOf(sym) >= 0 }
  function due(sym) {
    if (state.failed.indexOf(sym) >= 0) return false
    var at = host.now()
    return (!!state.crumb || at >= state.authBlockedUntil) && Quote.fundamentalsDue(state.entries[sym], at)
  }
  function keep(sym, entry) {
    var next = Object.assign({}, state.entries); next[sym] = entry
    state.entries = next; emit({ entries: true })
  }
  function clearAuth(block) { state.crumb = ""; if (block) state.authBlockedUntil = host.now() + Quote.AUTH_COOLDOWN }
  function done() { state.waitingForScreen = false; state.waitingForBudget = false; state.job = null; look() }
  function fail(sym) {
    if (wants(sym) && state.failed.indexOf(sym) < 0) state.failed = state.failed.concat([sym])
    var prev = state.entries[sym]
    keep(sym, prev && prev.fundamentals ? Object.assign({}, prev, { status: "failed" }) : { status: "failed", fundamentals: null, checkedAt: 0 })
    done()
  }

  function receive(got) {
    activeBatch = null
    if (!state.job) return
    var answer = got.length ? got[0] : null, step = state.job.step, sym = state.job.symbol
    if (step === "cookie" || step === "crumb") {
      var ok = step === "cookie" ? (!!answer && (answer.kind === "ok" || answer.kind === "missing"))
        : (!!answer && answer.kind === "ok" && !!Quote.parseCrumb(answer.body))
      if (!ok) { clearAuth(!answer || (answer.kind !== "refused" && answer.kind !== "none")); fail(sym); return }
      if (step === "crumb") state.crumb = Quote.parseCrumb(answer.body)
      if (!wants(sym)) { done(); return }
      state.job = Object.assign({}, state.job, { step: step === "cookie" ? "crumb" : "quote" })
      run()
      return
    }
    if (answer && (answer.status === 401 || answer.status === 403)) {
      clearAuth(state.job.refreshedAuth)
      if (!state.job.refreshedAuth && wants(sym)) { state.job = { symbol: sym, step: "cookie", refreshedAuth: true }; run(); return }
      if (state.job.refreshedAuth) fail(sym); else done()
      return
    }
    var read = parseJson(answer, function(j) { return Quote.parseFundamentals(j, sym) })
    if (!read) { fail(sym); return }
    keep(sym, { status: "ok", fundamentals: read, checkedAt: host.now() })
    done()
  }

  function run() {
    if (!state.job) return
    if (!wants(state.job.symbol)) { done(); return }
    if (cfg.mayAsk && !cfg.mayAsk()) { state.waitingForScreen = true; state.waitingForBudget = false; return }
    state.waitingForScreen = false; state.waitingForBudget = false
    if (gate && gate.take(1) === 0) {
      if (gate.state().paused) fail(state.job.symbol)
      else { state.waitingForBudget = true; emit({}) }
      return
    }
    emit({})
    var url = state.job.step === "cookie" ? Quote.COOKIE_URL
      : state.job.step === "crumb" ? Quote.CRUMB_URL
      : Quote.quoteUrl(state.job.symbol, state.crumb)
    activeBatch = sendHttp([url], host, gate, { cap: Http.FUNDAMENTALS_CAP }, { onEnded: receive })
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
    setWanted: function(list) { state.wanted = list || []; look() },
    setEntriesDirect: function(e) { state.entries = e || {}; emit({ entries: true }) },
    tick: look,
    retry: function() { if (state.failed.length) state.failed = []; state.authBlockedUntil = 0; look() },
    sendWaiting: function() { if (state.job && (state.waitingForScreen || state.waitingForBudget)) run() },
    onGatePausedChanged: function() { if (gate && gate.state().paused && state.waitingForBudget && state.job) run() },
    destroy: function() { if (activeBatch) activeBatch.stop() }
  }
}

// ---- Unified Robinhood batch feed (overnight, lastTrade, listDates)

function createBatchFeed(cfg) {
  var host = defaultHost(cfg.host)
  var gate = cfg.gate || null
  var mode = cfg.mode
  var retryAfter = cfg.retryAfter !== undefined ? cfg.retryAfter : 2500
  var timers = makeTimers(host)

  var state = { entries: {}, askedAt: 0, batches: [], retrying: [], retried: false, holding: false }
  var activeBatch = null, landing = null

  function emit(ch) { if (cfg.onChange) cfg.onChange(ch || {}) }
  function isBusy() { return state.batches.length > 0 || state.retrying.length > 0 }
  function isBlip() { var g = gate ? gate.state() : null; return !!g && g.paused && g.pause === "none" && g.silences < 2 }

  function finishBatch(next, changed, retrySymbols) {
    landing = null; state.batches = []
    if (retrySymbols.length > 0) {
      state.retrying = retrySymbols
      timers.set("retry", retryAfter, function() {
        var syms = state.retrying; state.retrying = []
        sendBatches(syms, state.askedAt, true)
      })
    }
    if (changed) state.entries = next
    emit({ entries: changed, busy: true })
  }

  function buildBatches(symbols, at) {
    if (mode === "overnight") return Overnight.overnightBatches(symbols, state.entries, at)
    var step = mode === "lastTrade" ? Overnight.LAST_TRADE_BATCH : Overnight.LIST_DATE_BATCH, out = []
    for (var i = 0; i < symbols.length; i += step) out.push(symbols.slice(i, i + step))
    return out
  }

  function landStepOvernight() {
    if (!landing) return
    var job = landing, until = host.nowMs() + 8
    while (job.batch < state.batches.length && host.nowMs() < until) {
      var bObj = state.batches[job.batch], batch = bObj.symbols
      if (!job.results) {
        var ans = job.answers[job.batch]
        if (state.holding && (batch.length > 10 || (ans && ans.body && ans.body.length > 750000))) return
        job.results = parseJson(ans, Overnight.overnightResults)
        job.answers[job.batch] = null; job.read = 0
        if (!job.results) job.batch++
      } else {
        var sym = batch[job.read], parsed = null, unreadable = false
        try { parsed = Overnight.overnightAnswer(job.results, batch, job.read) } catch (e) { unreadable = true }
        var had = state.entries[sym], kept = Overnight.keptTrades(had, parsed, bObj.span)
        if (kept) job.listings[sym] = { bars: had && Overnight.sameBars(had.bars, kept.bars) ? had.bars : kept.bars, through: kept.through }
        else if (unreadable) for (var k = 0; k < batch.length; k++) delete job.listings[batch[k]]
        if (unreadable || ++job.read >= batch.length) { job.results = null; job.batch++ }
      }
    }
    if (job.batch < state.batches.length) { if (!timers.has("land")) timers.set("land", 0, landStepOvernight); return }
    var next = Object.assign({}, state.entries), g = gate ? gate.state() : null, blip = isBlip(), retrySymbols = [], changed = false
    for (var b = 0; b < state.batches.length; b++) {
      var cur = state.batches[b]
      for (var i = 0; i < cur.symbols.length; i++) {
        var s = cur.symbols[i], prev = state.entries[s], got = job.listings[s]
        if (!got && !prev && cur.span === "hour") continue
        if (got) { next[s] = { status: "ok", bars: got.bars, through: got.through, at: state.askedAt }; changed = true }
        else if (blip) continue
        else if (!state.retried && (!g || !g.paused)) retrySymbols.push(s)
        else { next[s] = { status: "failed", bars: prev ? prev.bars : [], through: prev ? prev.through : null, at: state.askedAt }; changed = true }
      }
    }
    finishBatch(next, changed, retrySymbols)
  }

  function landLastTrade(got) {
    var next = Object.assign({}, state.entries), g = gate ? gate.state() : null, blip = isBlip(), retrySymbols = [], changed = false
    for (var b = 0; b < state.batches.length; b++) {
      var syms = state.batches[b]
      var trades = parseJson(answerAt(got, b), function(j) { return Overnight.lastTrades(j, syms) })
      if (trades) {
        for (var i = 0; i < syms.length; i++) {
          var s = syms[i], had = state.entries[s], tr = trades[s]
          if (had && had.trade && tr && had.trade.t === tr.t && had.trade.p === tr.p) tr = had.trade
          next[s] = { status: "ok", trade: tr, at: state.askedAt }; changed = true
        }
      } else if (blip) continue
      else if (!state.retried && (!g || !g.paused)) retrySymbols = retrySymbols.concat(syms)
      else for (var f = 0; f < syms.length; f++) {
        var fs = syms[f], prev = state.entries[fs]
        next[fs] = { status: "failed", trade: prev ? prev.trade : null, at: state.askedAt }; changed = true
      }
    }
    finishBatch(next, changed, retrySymbols)
  }

  function receive(got) {
    activeBatch = null
    if (mode === "overnight") {
      landing = { answers: state.batches.map(function(b, i) { return answerAt(got, i) }), batch: 0, results: null, read: 0, listings: {} }
      if (!timers.has("land")) timers.set("land", 0, landStepOvernight)
    } else if (mode === "lastTrade") {
      landing = got
      if (!state.holding) landLastTrade(got)
    } else {
      var next = Object.assign({}, state.entries)
      for (var b = 0; b < state.batches.length; b++) {
        var batch = state.batches[b]
        var dates = parseJson(answerAt(got, b), function(j) { return Overnight.listDates(j, batch) })
        for (var i = 0; i < batch.length; i++) next[batch[i]] = Overnight.listDateEntry(dates, batch[i], state.entries[batch[i]], state.askedAt)
      }
      finishBatch(next, true, [])
    }
  }

  function sendBatches(symbols, at, isRetry) {
    if (!symbols || !symbols.length) return
    var batches = buildBatches(symbols, at)
    var want = Math.min(batches.length, mode === "overnight" ? Http.MOST_OVERNIGHT_URLS : Http.MOST_URLS)
    var granted = gate ? gate.take(want) : want
    if (granted === 0) {
      var g = gate ? gate.state() : null
      var shouldFail = mode === "listDates" ? (!!g && g.paused) : (!!g && g.paused && (g.pause === "refused" || g.silences >= 2))
      if (shouldFail) {
        state.batches = batches; state.askedAt = at; state.retried = true; emit({ busy: true })
        timers.set("held", 0, function() { receive([]) })
      }
      return
    }
    state.batches = batches.slice(0, granted); state.askedAt = at; state.retried = isRetry; emit({ busy: true })
    var urls = mode === "overnight" ? state.batches.map(function(b) { return Overnight.overnightUrl(b.symbols, b.span) })
      : state.batches.map(mode === "lastTrade" ? Overnight.lastTradeUrl : Overnight.listDateUrl)
    var caps = mode === "overnight" ? state.batches.map(function(b) { return Http.overnightCap(b.symbols.length, b.span) })
      : state.batches.map(function(b) { return mode === "lastTrade" ? Overnight.lastTradeCap(b.length) : Http.instrumentsCap(b.length) })
    activeBatch = sendHttp(urls, host, gate, { caps: caps }, { onEnded: receive })
  }

  return {
    state: state,
    busy: isBusy,
    fetch: function(symbols, at) { if (!isBusy() && symbols && symbols.length) sendBatches(symbols, at, false) },
    retryFailed: function() {
      if (mode === "listDates") return
      var next = null
      for (var s in state.entries) {
        if (state.entries[s].status === "failed" && !state.entries[s].retry) {
          if (!next) next = Object.assign({}, state.entries)
          next[s] = Object.assign({}, state.entries[s], { retry: true })
        }
      }
      if (next) { state.entries = next; emit({ entries: true }) }
    },
    setHolding: function(v) {
      state.holding = !!v
      if (!state.holding && landing) {
        if (mode === "overnight") { if (!timers.has("land")) timers.set("land", 0, landStepOvernight) }
        else if (mode === "lastTrade") landLastTrade(landing)
      }
    },
    setEntriesDirect: function(e) { state.entries = e || {}; emit({ entries: true }) },
    destroy: function() { if (activeBatch) activeBatch.stop(); timers.clearAll() }
  }
}

// ---- Yahoo search feed

function createSearchFeed(cfg) {
  var host = defaultHost(cfg.host)
  var gate = cfg.gate || null
  var debounceMs = cfg.debounceMs !== undefined ? cfg.debounceMs : 250
  var timers = makeTimers(host)
  var state = { active: false, wanted: "", activeQuery: "", requestedQuery: "", kept: new Map() }
  var activeBatch = null

  function isOut() { return !!activeBatch && activeBatch.isOut() }

  function land(found, why) {
    if (cfg.onEnded) cfg.onEnded()
    if (state.activeQuery !== "") state.kept = Search.withAnswer(state.kept, state.activeQuery, found)
    if (state.active && state.activeQuery !== "" && state.activeQuery === state.wanted && cfg.onAnswered)
      cfg.onAnswered(state.activeQuery, found, why)
    if (state.requestedQuery !== "") {
      state.requestedQuery = ""
      if (!timers.has("debounce")) ask()
    }
  }

  function ask() {
    var q = state.wanted
    if (q.length < 1) return
    if (isOut()) {
      if (state.activeQuery === q) return
      state.requestedQuery = q; state.activeQuery = ""; activeBatch.stop(); return
    }
    var held = Search.keptAnswer(state.kept, q)
    if (held) { state.requestedQuery = ""; state.activeQuery = q; land(held, ""); return }
    if (cfg.mayAsk && !cfg.mayAsk()) { state.requestedQuery = q; return }
    state.requestedQuery = ""; state.activeQuery = q
    if (gate && gate.take(1) === 0) {
      var pause = gate.state().pause
      land(null, pause === "refused" || pause === "none" ? pause : "other")
      return
    }
    if (cfg.onAsked) cfg.onAsked()
    activeBatch = sendHttp([Search.searchUrl(q)], host, gate, { cap: Http.SEARCH_CAP }, {
      onEnded: function(got) {
        activeBatch = null
        var answer = got.length ? got[0] : null
        land(parseJson(answer, Search.parseSearch), Search.failure(answer))
      }
    })
  }

  function forget() { timers.clear("debounce"); state.requestedQuery = ""; state.activeQuery = "" }

  return {
    state: state,
    out: isOut,
    setActive: function(v) { state.active = !!v; if (!state.active) state.kept = new Map() },
    setWanted: function(q) { state.wanted = String(q || "") },
    askSoon: function() {
      if (Search.keptAnswer(state.kept, state.wanted)) { timers.clear("debounce"); ask() }
      else timers.set("debounce", debounceMs, ask)
    },
    ask: ask,
    askAgain: function() {
      timers.clear("debounce")
      state.kept = Search.withoutAnswer(state.kept, state.wanted)
      if (isOut() && state.activeQuery === state.wanted) { state.requestedQuery = ""; if (cfg.onAsked) cfg.onAsked() }
      else { if (gate) gate.retryNow(); ask() }
    },
    sendWaiting: function() { if (state.active && state.requestedQuery !== "" && !isOut()) ask() },
    forget: forget,
    drop: function() { forget(); if (isOut()) activeBatch.stop() },
    destroy: function() { forget(); if (activeBatch) activeBatch.stop() }
  }
}

// ---- GitHub release feed (deferred until first panel/window open)

function createReleaseFeed(cfg) {
  var host = defaultHost(cfg.host)
  var gate = cfg.gate || null
  var state = { version: "", ready: false, askedAt: 0, unanswered: false, againOwed: false }
  var activeBatch = null

  function sendWaiting() {
    if (!state.ready || (activeBatch && activeBatch.isOut())) return
    var now = host.now()
    if ((state.askedAt > 0 && now - state.askedAt < 24 * 60 * 60) || (cfg.mayAsk && !cfg.mayAsk())) return
    if (gate && gate.take(1) === 0) return
    state.askedAt = now
    activeBatch = sendHttp([Settings.MANIFEST_URL], host, gate, { cap: Http.MANIFEST_CAP }, {
      onEnded: function(got) {
        activeBatch = null
        state.unanswered = got.length > 0 && got.every(function(a) { return a.kind === "none" })
        var named = got.length && got[0].kind === "ok" ? Settings.manifestVersion(got[0].body) : ""
        if (named !== "" && named !== state.version) {
          state.version = named
          if (cfg.onChange) cfg.onChange(state.version)
        }
        if (state.againOwed) { state.againOwed = false; askAgain() }
      }
    })
  }

  function askAgain() {
    if (activeBatch && activeBatch.isOut()) { state.againOwed = true; return }
    if (!state.unanswered) return
    state.askedAt = 0; sendWaiting()
  }

  return {
    state: state,
    setReady: function(v) { state.ready = !!v; sendWaiting() },
    sendWaiting: sendWaiting,
    askAgain: askAgain,
    destroy: function() { if (activeBatch) activeBatch.stop() }
  }
}
