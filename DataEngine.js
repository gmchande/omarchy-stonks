.pragma library
.import "Asks.js" as Asks
.import "Calendar.js" as Calendar
.import "Chart.js" as Chart
.import "History.js" as History
.import "Http.js" as Http
.import "Market.js" as Market
.import "Overnight.js" as Overnight
.import "Quote.js" as Quote
.import "Search.js" as Search
.import "Settings.js" as Settings

// Unified single-thread data engine over Http.js: owns all three host gates
// (Yahoo, Robinhood, GitHub), one canonical per-symbol Listing store
// (including ephemeral search previews promoted in place on add), quote/
// history/fundamentals/overnight/last-trade/list-date/release runners, and
// per-Listing lazy 1D day/geometry caches. Strictly data-clocked: 1-second
// `now` and `scrubT` never mutate listings.

var lastSparkBust = 0
function nextSparkBust(host) {
  var nowMs = host && host.nowMs ? host.nowMs() : 0
  lastSparkBust = Math.max(nowMs, lastSparkBust + 1)
  return lastSparkBust
}

var EMPTY_MAP = Object.create(null)

function defaultHost(host) {
  var h = host || {}
  return {
    now: h.now || function() { return 0 },
    nowMs: h.nowMs || function() { return 0 },
    after: h.after || Http.defaultAfter,
    warn: h.warn || function(msg) { console.warn(msg) },
    random: h.random || Math.random,
    batchTransport: h.batchTransport || null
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
  var o = Object.assign({ gate: gate, after: host.after, batchTransport: host.batchTransport }, opts)
  var batch = Http.sendBatch(urls, o, callbacks)
  return batch.isOut() ? batch : null
}

function toSet(list) {
  var set = Object.create(null)
  if (!list) return set
  for (var i = 0; i < list.length; i++) set[list[i]] = true
  return set
}

function singleMap(key, value) {
  var m = Object.create(null)
  m[key] = value
  return m
}

function sameList(a, b) {
  if (a.length !== b.length) return false
  for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function sameDayLayout(a, b) {
  if (!a || !b) return a === b
  var aa = a.axis, ba = b.axis
  return (aa ? aa.start : null) === (ba ? ba.start : null)
    && (aa ? aa.end : null) === (ba ? ba.end : null)
    && (a.tonight !== undefined ? a.tonight : null) === (b.tonight !== undefined ? b.tonight : null)
    && (a.litFrom !== undefined ? a.litFrom : null) === (b.litFrom !== undefined ? b.litFrom : null)
    && (a.points ? a.points.length : 0) === (b.points ? b.points.length : 0)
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

  function buildSnap() {
    return {
      pause: state.pause, paused: state.pause !== "",
      pausedUntil: state.pausedUntil, loneOut: state.loneOut, warned: state.warned,
      silences: state.silences, pauses: state.pauses, budgetDueAt: budgetDueAt
    }
  }
  function sameSnap(a, b) {
    return a.pause === b.pause && a.paused === b.paused && a.pausedUntil === b.pausedUntil
      && a.loneOut === b.loneOut && a.warned === b.warned && a.silences === b.silences
      && a.pauses === b.pauses && a.budgetDueAt === b.budgetDueAt
  }
  var lastSnap = buildSnap()
  function snapshot() { return lastSnap }
  function emit(reopened) {
    var next = buildSnap()
    if (!reopened && sameSnap(lastSnap, next)) return
    lastSnap = next
    if (cfg.onChange) cfg.onChange(lastSnap, !!reopened)
  }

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
      var prevPauses = state.pauses
      var now = host.now()
      var heard = Http.gateAfterAnswers(state, kinds, retryAfter, sentUnder, now, host.random())
      state = heard.gate
      if (name && state.pause !== "" && state.pauses !== prevPauses) {
        var wait = Math.max(1, state.pausedUntil - now)
        host.warn("stonks: " + name + (state.pause === "refused" ? " refused requests" : " did not answer")
          + ", retrying in " + wait + "s")
      }
      emit(heard.reopened)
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

// ---- Yahoo search feed (per-surface, used by SymbolSearch)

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
    if (cfg.mayAsk && !cfg.mayAsk(true)) { state.requestedQuery = q; return }
    state.requestedQuery = ""; state.activeQuery = q
    if (gate && gate.take(1) === 0) {
      var pause = gate.state().pause
      land(null, pause === "refused" || pause === "none" ? pause : "other")
      return
    }
    if (cfg.onAsked) cfg.onAsked()
    activeBatch = sendHttp([Search.searchUrl(q)], host, gate, { cap: Http.SEARCH_CAP, mayAsk: function() { return !cfg.mayAsk || cfg.mayAsk(false) } }, {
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

// ---- Unified DataEngine

function createEngine(cfg) {
  var host = defaultHost(cfg.host)
  var retryAfter = cfg.retryAfter !== undefined ? cfg.retryAfter : 2500
  var timers = makeTimers(host)
  var destroyed = false

  // Single canonical Listing store keyed by symbol (watchlist + ephemeral preview).
  var listings = Object.create(null)

  function ensureListing(sym, ephemeral) {
    var l = listings[sym]
    if (l) {
      if (!ephemeral && l.ephemeral) l.ephemeral = false
      return l
    }
    l = {
      symbol: sym,
      ephemeral: !!ephemeral,
      quote: null,
      quoteEntry: null,
      listDate: null,
      overnight: null,
      lastTrade: null,
      fundamentals: null,
      nightJoined: null,
      _joinNight: null,
      _joinTrade: null,
      _derivedQuote: undefined,
      _derivedNight: undefined,
      _derivedTrade: undefined,
      _derivedCalendars: undefined,
      hasOvernight: false,
      tradesAtNight: false,
      newest: null,
      yahooHole: null,
      dayCache: null,
      chartCache: null
    }
    listings[sym] = l
    return l
  }

  // Mutable engine control state (never baked into Listing records).
  var state = {
    ready: false,
    symbols: [],
    symbolSet: Object.create(null),
    watched: [],
    watchedSet: Object.create(null),
    featured: "",
    barSymbol: "",
    charted: [],
    previewSymbol: "",
    previewActive: false,
    open: false,
    holding: false,
    calendars: null,
    centExchanges: [],
    // Quote queue & runs
    asked: {},
    owed: {},
    asking: {},
    userAsked: {},
    tries: {},
    retrying: [],
    toJudge: [],
    firstRun: [],
    refreshRun: [],
    previewRun: [],
    landing: [],
    // Derived projections (immutable references, replaced only on change)
    quotes: {},
    entries: {},
    previewEntries: {},
    nights: {},
    overnightEntries: {},
    lastTradeEntries: {},
    listDateEntries: {},
    newestTrades: {},
    fundamentals: {},
    histories: {},
    overnightSymbols: [],
    nightSymbols: [],
    yahooHole: null,
    // Sub-runner state
    historyInUse: [],
    historyWanted: null,
    historyJob: null,
    historyAttempts: 0,
    historyStopped: false,
    historyWaitingScreen: false,
    historyWaitingBudget: false,
    fundWanted: [],
    fundShown: [],
    fundCookie: "",
    fundCrumb: "",
    fundAuthBlockedUntil: 0,
    fundJob: null,
    fundWaitingScreen: false,
    fundWaitingBudget: false,
    fundFailed: [],
    overnightAskedAt: 0,
    overnightBatches: [],
    overnightRetrying: [],
    overnightRetried: false,
    lastTradeAskedAt: 0,
    lastTradeBatches: [],
    lastTradeRetrying: [],
    lastTradeRetried: false,
    listDateAskedAt: 0,
    listDateBatches: [],
    listDateRetrying: [],
    listDateRetried: false,
    releaseVersion: "",
    releaseReady: false,
    releaseWaiting: false,
    visible: null
  }

  var askedMs = Object.create(null)
  var applying = false
  var firstBatch = null, refreshBatch = null, previewBatch = null
  var historyLru = { seq: 0, at: Object.create(null) }
  var historyKeep = 40
  var historyBatch = null, historyLanding = null
  var fundBatch = null
  var overnightBatch = null, overnightLanding = null
  var lastTradeBatch = null, lastTradeLanding = null
  var listDateBatch = null
  var releaseBatch = null
  var fills = Object.create(null)
  var saidFills = Object.create(null)

  function emit(ch) {
    if (!destroyed && cfg.onChange) cfg.onChange(ch || {})
  }

  // ---- Host gates

  var gates = {
    yahoo: createGate({
      hostName: "Yahoo", host: host,
      capacity: cfg.yahooCapacity, perMinute: cfg.yahooPerMinute, reserve: cfg.yahooReserve,
      onChange: function(snap, reopened) {
        if (destroyed) return
        if (snap.paused) {
          markOwedWhilePaused()
          if (Object.keys(state.userAsked).length > 0) { state.userAsked = {}; emit({ busy: true }) }
          if (state.historyWaitingBudget) runHistory()
          if (state.fundWaitingBudget && state.fundJob) runFundamentals()
        }
        emit({ gates: true, busy: true })
        if (cfg.onGateChanged) cfg.onGateChanged("Yahoo", snap)
        if (reopened) {
          retryFundamentals()
          askReleaseAgain()
          if (cfg.onGateReopened) cfg.onGateReopened("Yahoo")
        }
      }
    }),
    robinhood: createGate({
      hostName: "Robinhood", host: host,
      capacity: cfg.robinhoodCapacity !== undefined ? cfg.robinhoodCapacity : 40,
      perMinute: cfg.robinhoodPerMinute !== undefined ? cfg.robinhoodPerMinute : 20,
      reserve: cfg.robinhoodReserve,
      onChange: function(snap, reopened) {
        if (destroyed) return
        emit({ gates: true, busy: true })
        if (cfg.onGateChanged) cfg.onGateChanged("Robinhood", snap)
        if (reopened) {
          retryFailedRobinhood("overnight")
          retryFailedRobinhood("lastTrade")
          if (cfg.onGateReopened) cfg.onGateReopened("Robinhood")
        }
      }
    }),
    github: createGate({
      hostName: "GitHub", host: host,
      capacity: cfg.githubCapacity, perMinute: cfg.githubPerMinute, reserve: cfg.githubReserve,
      onChange: function(snap, reopened) {
        if (destroyed) return
        emit({ gates: true })
        if (cfg.onGateChanged) cfg.onGateChanged("GitHub", snap)
        if (reopened && cfg.onGateReopened) cfg.onGateReopened("GitHub")
      }
    })
  }

  function isYahooPaused() { return gates.yahoo.state().paused }
  function isRobinhoodBlip() {
    var g = gates.robinhood.state()
    return g.paused && g.pause === "none" && g.silences < 2
  }
  function nightOf(listing) { return Overnight.yahooNight(listing, state.calendars) }
  function twoDays(sym) {
    var l = listings[sym]
    return Asks.twoDays(l ? l.quote : null, host.now(), state.calendars)
  }

  function pruneMap(map, keepFn) {
    var next = null
    for (var k in map) {
      if (keepFn(k)) continue
      if (!next) next = Object.assign({}, map)
      delete next[k]
    }
    return next || map
  }

  // ---- Per-Listing derivations (strictly data-clocked)

  function applyListDateToQuote(listing, now) {
    var q = listing.quote
    var ld = listing.listDate && listing.listDate.listDate ? listing.listDate.listDate : null
    if (!q || !ld) return false
    var since = new Date((now - 7 * 86400) * 1000).toISOString().slice(0, 10)
    if (ld < since || q.listDate === ld) return false
    listing.quote = Object.assign({}, q, { listDate: ld })
    return true
  }

  function updateListingDerived(listing) {
    var q = listing.quote
    var night = listing.overnight
    var lt = listing.lastTrade
    var cals = state.calendars
    if (listing._derivedQuote === q && listing._derivedNight === night
        && listing._derivedTrade === lt && listing._derivedCalendars === cals) return
    listing._derivedQuote = q
    listing._derivedNight = night
    listing._derivedTrade = lt
    listing._derivedCalendars = cals
    var cal = Overnight.overnightMarket(cals)
    var joinedTrade = night ? Overnight.joinedTrade(night, lt, cal) : null
    if (joinedTrade) {
      if (listing._joinNight !== night || listing._joinTrade !== joinedTrade || !listing.nightJoined) {
        listing._joinNight = night
        listing._joinTrade = joinedTrade
        listing.nightJoined = Object.assign({}, night, { bars: night.bars.concat([joinedTrade]) })
      }
    } else {
      listing._joinNight = null
      listing._joinTrade = null
      listing.nightJoined = night
    }
    listing.tradesAtNight = !!night && Overnight.tradesAtNight(night, cal)
    var hasOver = !!q && Overnight.hasOvernight(q, cals)
    listing.hasOvernight = hasOver
    listing.yahooHole = hasOver ? Overnight.yahooHole(q) : null
    if (hasOver) {
      var ns = listing.nightJoined ? singleMap(listing.symbol, listing.nightJoined) : EMPTY_MAP
      var lts = !listing.nightJoined && lt ? singleMap(listing.symbol, lt) : null
      listing.newest = Chart.newestTradeOf(listing.symbol, q, ns, cals, lts)
    } else {
      listing.newest = null
    }
  }

  // Projects one per-Listing field (`overnight`, `lastTrade`, `listDate`,
  // `fundamentals`) into its immutable snapshot map from the single owner
  // (`listings`), replacing the reference only when an entry changed.
  function syncListingMap(field, stateKey) {
    var cur = state[stateKey]
    var next = {}, count = 0, same = true
    for (var sym in listings) {
      var val = listings[sym][field]
      if (!val) continue
      next[sym] = val
      count++
      if (cur[sym] !== val) same = false
    }
    if (count !== Object.keys(cur).length) same = false
    if (!same) state[stateKey] = next
    return !same
  }

  // Syncs derived overnight sets and `newestTrades`. When closed (`!state.open`),
  // stays on the O(1) bar-only fast path; when open, scans `state.symbols`
  // while `updateListingDerived` skips unchanged listings in O(1).
  function syncDerived(scanAll) {
    var full = state.open || scanAll
    var closedList = []
    if (!full) {
      if (state.barSymbol) closedList.push(state.barSymbol)
      for (var c = 0; c < state.charted.length; c++)
        if (closedList.indexOf(state.charted[c]) < 0) closedList.push(state.charted[c])
    }
    var list = full ? state.symbols : closedList
    var nextOver = [], nextNight = [], newestHole = null
    var nextNights = {}, nightsCount = 0, nightsSame = true
    var nextNewest = full ? {} : Object.assign({}, state.newestTrades)
    var newestChanged = false

    for (var i = 0; i < list.length; i++) {
      var sym = list[i], l = listings[sym]
      if (!l) continue
      updateListingDerived(l)
      if (l.hasOvernight) {
        nextOver.push(sym)
        if (l.yahooHole !== null && (newestHole === null || l.yahooHole > newestHole)) newestHole = l.yahooHole
        if (l.tradesAtNight) nextNight.push(sym)
      }
      if (full) {
        if (l.newest) {
          nextNewest[sym] = l.newest
          if (state.newestTrades[sym] !== l.newest) newestChanged = true
        } else if (sym in state.newestTrades) {
          newestChanged = true
        }
      } else {
        if (l.newest) {
          if (nextNewest[sym] !== l.newest) { nextNewest[sym] = l.newest; newestChanged = true }
        } else if (sym in nextNewest) {
          delete nextNewest[sym]; newestChanged = true
        }
      }
    }
    if (full) {
      if (Object.keys(nextNewest).length !== Object.keys(state.newestTrades).length) newestChanged = true
    }

    // Build `nights` across every listing that has overnight data (including preview).
    for (var ns in listings) {
      var ln = listings[ns]
      if (!ln.nightJoined) continue
      nextNights[ns] = ln.nightJoined
      nightsCount++
      if (state.nights[ns] !== ln.nightJoined) nightsSame = false
    }
    if (nightsCount !== Object.keys(state.nights).length) nightsSame = false

    var ch = {}
    state.yahooHole = newestHole
    if (!sameList(nextOver, state.overnightSymbols)) { state.overnightSymbols = nextOver; ch.overnightSymbols = true }
    if (!sameList(nextNight, state.nightSymbols)) { state.nightSymbols = nextNight; ch.nightSymbols = true }
    if (!nightsSame) { state.nights = nextNights; ch.nights = true }
    if (newestChanged) { state.newestTrades = nextNewest; ch.newestTrades = true }
    return ch
  }

  function rebuildWatchlistProjections() {
    var nextQ = {}, nextE = {}, nextPE = {}
    var qSame = true, eSame = true, peSame = true
    var qCount = 0, eCount = 0, peCount = 0
    for (var sym in listings) {
      var l = listings[sym]
      if (!l.ephemeral && state.symbolSet[sym] === true) {
        if (l.quote) {
          nextQ[sym] = l.quote; qCount++
          if (state.quotes[sym] !== l.quote) qSame = false
        }
        if (l.quoteEntry) {
          nextE[sym] = l.quoteEntry; eCount++
          if (state.entries[sym] !== l.quoteEntry) eSame = false
        }
      } else if (l.ephemeral && sym === state.previewSymbol) {
        if (l.quoteEntry) {
          nextPE[sym] = l.quoteEntry; peCount++
          if (state.previewEntries[sym] !== l.quoteEntry) peSame = false
        }
      }
    }
    if (qCount !== Object.keys(state.quotes).length) qSame = false
    if (eCount !== Object.keys(state.entries).length) eSame = false
    if (peCount !== Object.keys(state.previewEntries).length) peSame = false
    var ch = {}
    if (!qSame) { state.quotes = nextQ; ch.quotes = true }
    if (!eSame) { state.entries = nextE; ch.entries = true }
    if (!peSame) { state.previewEntries = nextPE; ch.previewEntries = true }
    return ch
  }

  // ---- Per-Listing cached 1D day/geometry & view chart (checked BEFORE computing)

  function lineFor(symbol, dayClock) {
    if (!symbol) return null
    var l = listings[symbol]
    if (!l || !l.quote) return null
    var q = l.quote, night = l.nightJoined, cals = state.calendars
    var c = l.dayCache
    if (c && c.quote === q && c.night === night && c.dayClock === dayClock && c.calendars === cals) return c.line
    var ns = night ? singleMap(symbol, night) : EMPTY_MAP
    var day = Chart.lineDay(symbol, q, ns, cals, dayClock)
    if (!day) {
      l.dayCache = { quote: q, night: night, dayClock: dayClock, calendars: cals, day: null, line: null }
      return null
    }
    if (c && c.quote === q && c.night === night && c.calendars === cals && c.day && sameDayLayout(c.day, day)) {
      c.dayClock = dayClock
      return c.line
    }
    var geom = day.points.length ? Chart.chartGeometry(day, cals) : null
    var line = { day: day, geometry: geom }
    l.dayCache = { quote: q, night: night, dayClock: dayClock, calendars: cals, day: day, line: line }
    return line
  }

  function chartFor(symbol, range, dayClock) {
    if (!symbol) return null
    var l = listings[symbol] || null
    var q = l ? l.quote : null
    var qe = q ? null : (l ? l.quoteEntry : null)
    var night = l ? l.nightJoined : null
    var lt = range !== "1D" && !night && l ? l.lastTrade : null
    var histEntry = range === "1D" ? null : (state.histories[History.historyKey(symbol, range)] || null)
    var cals = state.calendars
    var c = l ? l.chartCache : null
    if (c && c.range === range && c.quote === q && c.quoteEntry === qe && c.night === night
        && c.lastTrade === lt && c.histEntry === histEntry && c.dayClock === dayClock && c.calendars === cals)
      return c.chart
    var qs = q ? singleMap(symbol, q) : EMPTY_MAP
    var es = qe ? singleMap(symbol, qe) : EMPTY_MAP
    var hs = histEntry ? singleMap(History.historyKey(symbol, range), histEntry) : EMPTY_MAP
    var ns = night ? singleMap(symbol, night) : EMPTY_MAP
    var lts = lt ? singleMap(symbol, lt) : null
    var built = Chart.viewChart(symbol, range, qs, es, hs, ns, cals, dayClock, lts)
    if (l) {
      if (built && built.quote && built.day && c && c.quote === q && c.night === night && c.lastTrade === lt
          && c.calendars === cals && c.chart && c.chart.day && sameDayLayout(c.chart.day, built.day)) {
        built = Object.assign({}, built, { day: c.chart.day, latest: c.chart.latest })
        if (c.range === range && c.histEntry === histEntry && c.chart.history === built.history
            && c.chart.failed === built.failed && c.chart.tradesAtNight === built.tradesAtNight) {
          c.dayClock = dayClock
          return c.chart
        }
      }
      l.chartCache = { range: range, quote: q, quoteEntry: qe, night: night, lastTrade: lt,
        histEntry: histEntry, dayClock: dayClock, calendars: cals, chart: built }
    }
    return built
  }

  // ---- Quote ask tracking, owed, grace, and landing

  function isActivePreview(sym) { return state.previewActive && sym === state.previewSymbol && !state.symbolSet[sym] }
  function inRun(sym) {
    return state.firstRun.indexOf(sym) >= 0 || state.refreshRun.indexOf(sym) >= 0 || state.previewRun.indexOf(sym) >= 0
  }

  function trackAsks() {
    timers.clear("grace")
    var nowMs = host.nowMs(), since = Object.create(null), inGrace = {}, ends = 0
    for (var s in state.asked) {
      since[s] = s in askedMs ? askedMs[s] : nowMs
      var end = since[s] + Market.ASKED_GRACE * 1000
      if (end > nowMs) { inGrace[s] = true; if (!ends || end < ends) ends = end }
    }
    askedMs = since
    if (Object.keys(state.asking).join(",") !== Object.keys(inGrace).join(",")) {
      state.asking = inGrace
      emit({ asking: true })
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

  function quoteSettled(sym, now, dayOf) {
    var l = listings[sym]
    if (!l || !l.quote || !l.quoteEntry || !l.quoteEntry.receivedAt) return false
    var cal = Calendar.calendarNow(Calendar.calendarFor(state.calendars, l.quote), now, state.calendars)
    return Asks.quietUntil(l.quote, l.quoteEntry.receivedAt, now, cal, dayOf) > 0
  }

  function markOwed(list) {
    if (!list.length) return
    var next = null, at = host.now(), dayOf = null
    for (var i = 0; i < list.length; i++) {
      var sym = list[i]
      if (sym in state.owed) continue
      if (!dayOf) dayOf = Calendar.tradingDays()
      if (quoteSettled(sym, at, dayOf)) continue
      if (!next) next = Object.assign({}, state.owed)
      next[sym] = at
    }
    if (next) { state.owed = next; emit({ owed: true }) }
  }

  function markOwedWhilePaused() {
    if (!isYahooPaused()) return
    var list = []
    for (var s in state.asked) list.push(s)
    if (list.length) markOwed(list)
  }

  function dropUnwatched() {
    var empty = true
    for (var k in state.asked) { empty = false; break }
    if (empty) return
    var allowed = state.previewActive && state.previewSymbol ? state.watched.concat([state.previewSymbol]) : state.watched
    var running = state.firstRun.concat(state.refreshRun, state.previewRun)
    var next = Asks.keptAsks(state.asked, allowed, state.entries, running, state.symbols)
    if (next !== state.asked) setAsked(next)
  }

  function runOf(kind) {
    for (var i = 0; i < state.landing.length; i++)
      if (state.landing[i].kind === kind && !state.landing[i].ended) return state.landing[i]
    return null
  }

  function scheduleQuoteLand() {
    if (!timers.has("quoteLand") && !state.holding) timers.set("quoteLand", 0, landQuotesStep)
  }

  function readQuoteAnswer(answer, request) {
    if (answer.kind !== "ok" || !request) return true
    if (!request.spark) {
      var sym0 = request.symbols[0]
      var quote = parseJson(answer, function(j) { return Quote.parseChart(j, state.centExchanges, host.now(), nightOf, sym0) })
      answer.body = null
      answer.outcomes = Object.create(null)
      answer.outcomes[sym0] = quote ? { quote: quote, unjudged: false } : null
      return true
    }
    if (!answer.outcomes) {
      answer.days = parseJson(answer, Quote.sparkResults)
      answer.body = null; answer.outcomes = Object.create(null); answer.done = 0
      return false
    }
    var sym = request.symbols[answer.done++]
    var l = listings[sym]
    var prev = l ? l.quote : null
    var outcome = null
    try {
      outcome = !answer.days ? null : !(sym in answer.days) ? "missing"
        : Quote.sparkQuote(answer.days[sym], prev && prev.verdict || null, state.centExchanges, host.now(), nightOf, sym)
    } catch (e) { outcome = null }
    answer.outcomes[sym] = outcome
    if (answer.done < request.symbols.length) return false
    answer.days = null
    return true
  }

  function applyQuoteBatch(job, got) {
    applying = true
    try {
      var activeSymbols = state.previewActive && state.previewSymbol && !state.symbolSet[state.previewSymbol]
        ? state.symbols.concat([state.previewSymbol]) : state.symbols
      var heldQuotes = Object.create(null), heldEntries = Object.create(null)
      for (var h = 0; h < activeSymbols.length; h++) {
        var hs = activeSymbols[h], hl = listings[hs]
        if (!hl) continue
        if (hl.quote) heldQuotes[hs] = hl.quote
        if (hl.quoteEntry) heldEntries[hs] = hl.quoteEntry
      }
      var now = host.now()
      var next = Asks.quotesLanded({
        quotes: heldQuotes, entries: heldEntries, asked: state.asked, tries: state.tries, toJudge: state.toJudge
      }, job.requests, got, activeSymbols, state.calendars, now)
      for (var w = 0; w < next.warnings.length; w++) host.warn("stonks: " + next.warnings[w])
      job.retry = job.retry.concat(next.retry)
      if (job.kind === "refresh") {
        job.back = job.back.concat(next.back)
        var backSet = toSet(next.back)
        state.userAsked = pruneMap(state.userAsked, function(s) { return backSet[s] !== true })
      }
      var anyQuoteChanged = false
      for (var b = 0; b < next.back.length; b++) {
        var sym = next.back[b]
        if (activeSymbols.indexOf(sym) < 0) continue
        var listing = ensureListing(sym, isActivePreview(sym))
        if (next.entries[sym]) listing.quoteEntry = next.entries[sym]
        if (next.quotes[sym] && next.quotes[sym] !== listing.quote) {
          listing.quote = next.quotes[sym]
          applyListDateToQuote(listing, now)
          if (state.open || sym === state.barSymbol || sym === state.featured || listing.ephemeral) updateListingDerived(listing)
          anyQuoteChanged = true
        }
      }
      state.toJudge = next.toJudge
      state.tries = next.tries
      setAsked(next.asked)
      var projCh = rebuildWatchlistProjections()
      var derivCh = anyQuoteChanged ? syncDerived(false) : {}
      emit(Object.assign({ entries: true, busy: true }, projCh, derivCh))
      if (cfg.onQuoteLanded) cfg.onQuoteLanded()
    } finally { applying = false }
  }

  function finishQuoteJob(job) {
    applying = true
    try {
      if (job.kind === "first") state.firstRun = []
      else if (job.kind === "preview") state.previewRun = []
      else {
        var backSet = toSet(job.back)
        var missedSet = Object.create(null)
        for (var i = 0; i < state.refreshRun.length; i++) {
          if (backSet[state.refreshRun[i]] !== true) missedSet[state.refreshRun[i]] = true
        }
        state.userAsked = pruneMap(state.userAsked, function(s) { return missedSet[s] !== true })
        state.refreshRun = []
      }
      dropUnwatched()
      if (job.retry.length) {
        state.retrying = state.retrying.concat(job.retry)
        timers.set("quoteRetry", retryAfter, function() { state.retrying = []; sendWaiting() })
      }
      emit({ busy: true, landing: true })
    } finally { applying = false }
    askChartedSparks(true)
    sendWaiting()
  }

  function landQuotesStep() {
    if (state.holding) return
    var until = host.nowMs() + 8, more = false
    for (var i = 0; i < state.landing.length; i++) {
      var job = state.landing[i], read = []
      while (job.read < job.answers.length && host.nowMs() < until) {
        var answer = job.answers[job.read]
        if (!readQuoteAnswer(answer, job.requests[answer.index])) continue
        read.push(answer); job.read++
      }
      if (read.length > 0) applyQuoteBatch(job, read)
      if (job.read < job.answers.length) more = true
    }
    var doneJobs = state.landing.filter(function(j) { return j.ended && j.read >= j.answers.length })
    if (doneJobs.length > 0) {
      state.landing = state.landing.filter(function(j) { return doneJobs.indexOf(j) < 0 })
      for (var d = 0; d < doneJobs.length; d++) finishQuoteJob(doneJobs[d])
    }
    if (more) scheduleQuoteLand()
  }

  function launchQuoteBatch(kind, run, bulk) {
    var runSymbols = []
    for (var r = 0; r < run.length; r++) runSymbols = runSymbols.concat(run[r].symbols)
    if (kind === "first") state.firstRun = runSymbols
    else if (kind === "preview") state.previewRun = runSymbols
    else state.refreshRun = runSymbols
    state.landing = state.landing.concat([{ kind: kind, requests: run, answers: [], read: 0, ended: false, retry: [], back: [] }])
    markOwed(runSymbols.filter(function(s) { return s in state.asked }))
    var urls = run.map(function(req) {
      return req.spark ? Quote.sparkUrl(req.symbols, req.symbols.some(twoDays), nextSparkBust(host))
        : Quote.chartUrl(req.symbols[0], twoDays(req.symbols[0]))
    })
    var caps = run.map(function(req) { return req.spark ? Http.SPARK_CAP : Http.DAY_CAP })
    var batchMayContinue = kind === "preview"
      ? function() { return state.previewActive && (!cfg.mayAskPreview ? (!cfg.mayAsk || cfg.mayAsk(false)) : cfg.mayAskPreview(false)) }
      : function() { return state.watched.length > 0 && (!cfg.mayAsk || cfg.mayAsk(false)) }
    emit({ busy: true, landing: true })
    var handle = sendHttp(urls, host, gates.yahoo, { caps: caps, streaming: true, mayAsk: batchMayContinue }, {
      onAnswer: function(answer) {
        var job = runOf(kind)
        if (!job) return
        job.answers = job.answers.concat([answer])
        scheduleQuoteLand()
      },
      onEnded: function(got, halted) {
        if (kind === "first") firstBatch = null
        else if (kind === "preview") previewBatch = null
        else refreshBatch = null
        var job = runOf(kind)
        if (!job) return
        var seen = Object.create(null)
        for (var a = 0; a < job.answers.length; a++) seen[job.answers[a].index] = true
        if (!isYahooPaused()) {
          if (!halted) {
            for (var b = 0; b < job.requests.length; b++)
              if (!seen[b]) job.answers.push({ index: b, status: 0, kind: "bad", body: "", retryAfter: 0 })
          } else {
            var clear = Object.create(null), anyClear = false
            for (var c = 0; c < job.requests.length; c++) {
              if (seen[c]) continue
              var syms = job.requests[c].symbols
              for (var s = 0; s < syms.length; s++) { clear[syms[s]] = true; anyClear = true }
            }
            if (anyClear) {
              var owing = pruneMap(state.owed, function(sym) { return clear[sym] !== true })
              if (owing !== state.owed) { state.owed = owing; emit({ owed: true }) }
            }
          }
        }
        job.ended = true
        scheduleQuoteLand()
        emit({ busy: true })
      }
    })
    if (handle) {
      if (kind === "first") firstBatch = handle
      else if (kind === "preview") previewBatch = handle
      else refreshBatch = handle
    }
  }

  function sendQuoteRun(first) {
    if (applying || !state.ready || (first ? state.firstRun : state.refreshRun).length > 0) return
    if (state.watched.length === 0) return
    var held = state.retrying.concat(state.firstRun, state.refreshRun, state.previewRun)
    var waiting = Asks.runWaiting(state.symbols, state.asked, state.entries, first, held)
    if (!first) waiting = waiting.filter(function(s) { return state.watchedSet[s] === true })
    var judgePool = state.visible !== null ? state.visible : state.watched
    var judging = first ? [] : Asks.runJudging(state.toJudge, state.asked, held, judgePool)
    if ((waiting.length === 0 && judging.length === 0) || (cfg.mayAsk && !cfg.mayAsk(true))) return
    var order = cfg.reading ? cfg.reading() : state.symbols
    var requests = Asks.quoteRequests(waiting, state.asked, order, state.featured, state.charted, true, state.quotes)
    var want = Math.min(requests.length, Http.MOST_URLS)
    var granted = want > 0 ? gates.yahoo.take(want, true) : 0
    var run = requests.slice(0, granted)
    for (var j = 0; requests.length === 0 && j < Math.min(judging.length, 4); j++) {
      if (!(gates.yahoo.spare() && gates.yahoo.take(1, true) === 1)) break
      run.push({ symbols: [judging[j]], spark: false })
    }
    if (run.length === 0) return
    launchQuoteBatch(first ? "first" : "refresh", run, true)
  }

  function sendPreviewRun() {
    if (applying || !state.previewActive || !state.previewSymbol || state.symbolSet[state.previewSymbol] === true) return
    if (state.previewRun.length > 0) return
    var sym = state.previewSymbol
    if (!(sym in state.asked) || state.retrying.indexOf(sym) >= 0) return
    if (cfg.mayAskPreview ? !cfg.mayAskPreview(true) : (cfg.mayAsk && !cfg.mayAsk(true))) return
    if (gates.yahoo.take(1, false) === 0) return
    launchQuoteBatch("preview", [{ symbols: [sym], spark: false }], false)
  }

  function sendWaiting() {
    markOwedWhilePaused()
    sendQuoteRun(true)
    sendQuoteRun(false)
    sendPreviewRun()
    if (state.historyJob && (state.historyWaitingScreen || state.historyWaitingBudget)) runHistory()
    if (state.fundJob && (state.fundWaitingScreen || state.fundWaitingBudget)) runFundamentals()
    if (state.releaseReady && state.releaseWaiting && !releaseBatch) runRelease()
  }

  function askQuotes(list, at, user) {
    var next = null
    for (var i = 0; i < list.length; i++) {
      var s = list[i]
      if (state.symbolSet[s] !== true || s in state.asked) continue
      if (!next) next = Object.assign({}, state.asked)
      next[s] = at
    }
    if (next) setAsked(next)
    if (user && !isYahooPaused()) {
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

  function askChartedSparks(afterLanding) {
    if (!state.ready) return
    var list = Asks.sparkCharted(state.charted, state.quotes, state.entries, afterLanding)
    if (list.length > 0) askQuotes(list, host.now(), false)
  }

  function enqueueFirstAnswers() {
    if (!state.ready || state.watched.length === 0) return
    var next = null, now = host.now()
    for (var i = 0; i < state.symbols.length; i++) {
      var s = state.symbols[i]
      if (s in state.asked) continue
      var l = listings[s]
      if (Asks.firstAnswer(l ? l.quoteEntry : null)) {
        if (!next) next = Object.assign({}, state.asked)
        next[s] = now
      }
    }
    if (next) setAsked(next)
  }

  // ---- History runner (single canonical 40-entry LRU in state.histories)

  function coversHistory(req, next) {
    return !!req && !!next && next.ahead === req.ahead && next.range === req.range
      && next.charts.every(function(c) { return req.charts.some(function(r) { return r.key === c.key }) })
  }

  function setHistoryEntries(values) {
    for (var k in values) historyLru.at[k] = ++historyLru.seq
    var prev = state.histories
    var next = History.historiesKept(prev, values, state.historyInUse, historyKeep, historyLru.at)
    for (var old in prev) {
      if (!(old in next)) delete historyLru.at[old]
    }
    state.histories = next
    emit({ histories: true })
    if (cfg.onHistoryEntries) cfg.onHistoryEntries()
  }

  function sendNextHistory() {
    if (state.historyJob) return
    if (!state.historyWanted) { if (cfg.onHistoryIdle) cfg.onHistoryIdle(); return }
    state.historyJob = state.historyWanted
    state.historyAttempts = 0
    emit({ busy: true })
    runHistory()
  }

  function endHistoryJob() {
    state.historyWaitingScreen = false; state.historyWaitingBudget = false
    state.historyJob = null; state.historyAttempts = 0; state.historyStopped = false
    emit({ busy: true })
    sendNextHistory()
  }

  function goodHistoryEntries(request, histories) {
    var now = host.now(), values = {}
    for (var i = 0; i < request.charts.length; i++) {
      var chart = request.charts[i], h = histories[i]
      if (!h) continue
      var dropped = Quote.bucketTimes(h.droppedTimes)
      var prev = state.histories[chart.key]
      if (dropped && dropped !== Quote.bucketTimes(prev && prev.history ? prev.history.droppedTimes : null))
        host.warn("stonks: " + chart.symbol + " " + request.range + " dropped stray buckets " + dropped)
      values[chart.key] = { status: "ok", history: h, receivedAt: now, answeredAt: now }
    }
    return values
  }

  function settleHistory(histories) {
    var request = state.historyJob
    if (!request) return
    state.historyWanted = null
    var now = host.now(), values = goodHistoryEntries(request, histories)
    for (var i = 0; i < request.charts.length; i++) {
      if (histories[i]) continue
      if (request.ahead) { if (cfg.onHistoryMissed) cfg.onHistoryMissed(request.charts[i].key) }
      else values[request.charts[i].key] = { status: "failed", answeredAt: now }
    }
    if (Object.keys(values).length > 0) setHistoryEntries(values)
    endHistoryJob()
  }

  function landHistoryStep() {
    if (!historyLanding || (state.holding && historyLanding.request.ahead)) return
    var until = host.nowMs() + 8
    while (historyLanding.histories.length < historyLanding.answers.length && host.nowMs() < until) {
      var ans = historyLanding.answers[historyLanding.histories.length]
      var hist = parseJson(ans, function(j) { return History.parseHistory(j, historyLanding.request.range, state.centExchanges) })
      if (ans) ans.body = null
      historyLanding.histories.push(hist)
    }
    if (historyLanding.histories.length < historyLanding.answers.length) {
      if (!timers.has("historyLand")) timers.set("historyLand", 0, landHistoryStep)
      return
    }
    var done = historyLanding; historyLanding = null
    if (state.historyStopped || !coversHistory(done.request, state.historyWanted)) {
      var kept = goodHistoryEntries(done.request, done.histories)
      if (state.historyWanted && !state.historyWanted.ahead && state.historyWanted.charts[0].key in kept) state.historyWanted = null
      if (Object.keys(kept).length > 0) setHistoryEntries(kept)
      endHistoryJob()
      return
    }
    var first = done.answers[0]
    if (!done.request.ahead && !done.histories[0] && state.historyAttempts < 2 && first && (first.kind === "bad" || first.kind === "ok")) {
      timers.set("historyRetry", retryAfter, runHistory)
      return
    }
    settleHistory(done.histories)
  }

  function historyMayAsk(probe) {
    return cfg.mayAskHistory ? cfg.mayAskHistory(!!probe) : (!cfg.mayAsk || cfg.mayAsk(!!probe))
  }

  function runHistory() {
    if (!state.historyJob) return
    if (!historyMayAsk(true)) { state.historyWaitingScreen = true; return }
    state.historyWaitingScreen = false; state.historyWaitingBudget = false
    if (state.historyJob.ahead) {
      var limit = Math.min(state.historyJob.charts.length, Http.MOST_URLS), granted = 0
      while (granted < limit && gates.yahoo.spare() && gates.yahoo.take(1) === 1) granted++
      if (granted === 0) { state.historyWanted = null; endHistoryJob(); return }
      if (granted < state.historyJob.charts.length) {
        var cut = Object.assign({}, state.historyJob, { charts: state.historyJob.charts.slice(0, granted) })
        state.historyWanted = cut; state.historyJob = cut
      }
    } else if (gates.yahoo.take(1) === 0) {
      if (isYahooPaused()) timers.set("historyHeld", 0, function() { settleHistory([null]) })
      else { state.historyWaitingBudget = true; emit({ busy: true }) }
      return
    }
    state.historyAttempts++
    emit({ busy: true })
    var range = state.historyJob.range
    var urls = state.historyJob.charts.map(function(c) { return History.historyUrl(c.symbol, range) })
    historyBatch = sendHttp(urls, host, gates.yahoo, { cap: Http.HISTORY_CAP, mayAsk: function() { return historyMayAsk(false) } }, {
      onEnded: function(got, halted) {
        historyBatch = null
        if (!state.historyJob) return
        if (halted && !historyMayAsk(false)) {
          if (state.historyJob.ahead) { state.historyWanted = null; endHistoryJob() }
          else { state.historyWaitingScreen = true; emit({ busy: true }) }
          return
        }
        historyLanding = { request: state.historyJob, answers: state.historyJob.charts.map(function(c, i) { return answerAt(got, i) }), histories: [] }
        if (!timers.has("historyLand")) timers.set("historyLand", 0, landHistoryStep)
      }
    })
  }

  function wantHistory(next) {
    state.historyWanted = next; emit({ busy: true })
    if (state.historyJob && !coversHistory(state.historyJob, next)) {
      if (state.historyWaitingScreen || state.historyWaitingBudget || timers.has("historyRetry") || timers.has("historyHeld")) {
        timers.clear("historyRetry"); timers.clear("historyHeld"); endHistoryJob()
      } else if (!state.historyStopped && historyBatch) {
        state.historyStopped = true; historyBatch.stop()
      }
      return
    }
    sendNextHistory()
  }

  // ---- Fundamentals runner

  // The listings a request would ask for now, the ones on show first.
  function dueFunds() {
    var at = host.now(), hasAuth = !!state.fundCrumb && !!state.fundCookie
    if (!hasAuth && at < state.fundAuthBlockedUntil) return []
    return state.fundWanted.filter(function(sym) {
      return state.fundFailed.indexOf(sym) < 0 && Quote.fundamentalsDue(listings[sym] ? listings[sym].fundamentals : null, at)
    }).slice(0, Quote.MOST_FUNDAMENTALS)
  }
  function syncFunds() {
    if (syncListingMap("fundamentals", "fundamentals")) emit({ fundamentals: true })
  }
  function clearFundAuth(block) {
    state.fundCookie = ""
    state.fundCrumb = ""
    if (block) state.fundAuthBlockedUntil = host.now() + Quote.AUTH_COOLDOWN
  }
  function doneFund() {
    state.fundWaitingScreen = false; state.fundWaitingBudget = false; state.fundJob = null; lookFundamentals()
  }
  // A listing whose ask failed keeps the figures it had, and isn't asked for
  // again until it leaves the wanted, goes on show, or the reader refreshes.
  function noteFundFailed(sym) {
    if (state.fundWanted.indexOf(sym) >= 0 && state.fundFailed.indexOf(sym) < 0) state.fundFailed = state.fundFailed.concat([sym])
    var l = ensureListing(sym, !state.symbolSet[sym]), prev = l.fundamentals
    l.fundamentals = prev && prev.fundamentals ? Object.assign({}, prev, { status: "failed" }) : { status: "failed", fundamentals: null, checkedAt: 0 }
  }
  function failFunds(symbols) {
    symbols.forEach(noteFundFailed)
    syncFunds()
    doneFund()
  }
  // One that failed with no figures is waited for again.
  function forgetFundFailed(symbols) {
    symbols.forEach(function(sym) {
      var l = listings[sym]
      if (l && l.fundamentals && l.fundamentals.status === "failed" && !l.fundamentals.fundamentals) l.fundamentals = null
    })
    state.fundFailed = state.fundFailed.filter(function(sym) { return symbols.indexOf(sym) < 0 })
    syncFunds()
  }
  function fundMayAsk(probe) {
    return cfg.mayAskFundamentals ? cfg.mayAskFundamentals(!!probe) : (!cfg.mayAsk || cfg.mayAsk(!!probe))
  }
  function receiveFundamentals(got, halted) {
    fundBatch = null
    if (!state.fundJob) return
    if (halted && !fundMayAsk(false)) {
      state.fundWaitingScreen = true
      emit({ busy: true })
      return
    }
    var answer = got.length ? got[0] : null, step = state.fundJob.step
    if (step === "cookie" || step === "crumb") {
      var parsedCookie = step === "cookie" && answer ? Quote.parseCookie(answer.body) : ""
      var ok = step === "cookie" ? (!!answer && (answer.kind === "ok" || answer.kind === "missing") && parsedCookie !== "")
        : (!!answer && answer.kind === "ok" && !!Quote.parseCrumb(answer.body))
      if (!ok) {
        var due = dueFunds()
        clearFundAuth(!answer || (answer.kind !== "refused" && answer.kind !== "none"))
        failFunds(due)
        return
      }
      if (step === "cookie") state.fundCookie = parsedCookie
      else state.fundCrumb = Quote.parseCrumb(answer.body)
      state.fundJob = Object.assign({}, state.fundJob, { step: step === "cookie" ? "crumb" : "quote" })
      runFundamentals()
      return
    }
    var asked = state.fundJob.symbols
    if (answer && (answer.status === 401 || answer.status === 403)) {
      clearFundAuth(state.fundJob.refreshedAuth)
      if (state.fundJob.refreshedAuth) { failFunds(asked); return }
      state.fundJob = { symbols: [], step: "cookie", refreshedAuth: true }
      runFundamentals()
      return
    }
    var read = parseJson(answer, function(j) { return Quote.parseFundamentals(j, asked) })
    if (!read) { failFunds(asked); return }
    asked.forEach(function(sym) {
      var had = listings[sym] && listings[sym].fundamentals
      // An answer with none for a listing that has some isn't taken at its word.
      if (read[sym] === undefined || (read[sym] === null && had && had.fundamentals)) noteFundFailed(sym)
      else ensureListing(sym, !state.symbolSet[sym]).fundamentals = { status: "ok", fundamentals: read[sym], checkedAt: host.now() }
    })
    syncFunds()
    doneFund()
  }
  function runFundamentals() {
    if (!state.fundJob) return
    // Asked for as the request goes, so rows seen while signing in join it.
    var due = dueFunds()
    if (!due.length) { doneFund(); return }
    if (!fundMayAsk(true)) { state.fundWaitingScreen = true; state.fundWaitingBudget = false; return }
    state.fundWaitingScreen = false; state.fundWaitingBudget = false
    if (gates.yahoo.take(1) === 0) {
      if (isYahooPaused()) failFunds(due)
      else { state.fundWaitingBudget = true; emit({ busy: true }) }
      return
    }
    state.fundJob = Object.assign({}, state.fundJob, { symbols: due })
    emit({ busy: true })
    var step = state.fundJob.step
    var url = step === "cookie" ? Quote.COOKIE_URL
      : step === "crumb" ? Quote.CRUMB_URL
      : Quote.quoteUrl(due, state.fundCrumb)
    var reqOpts = {
      cap: Http.FUNDAMENTALS_CAP,
      includeHeaders: step === "cookie",
      headers: step !== "cookie" && state.fundCookie ? ["Cookie: " + state.fundCookie] : undefined,
      mayAsk: function() { return fundMayAsk(false) }
    }
    fundBatch = sendHttp([url], host, gates.yahoo, reqOpts, { onEnded: receiveFundamentals })
  }
  function lookFundamentals() {
    var still = state.fundFailed.filter(function(sym) { return state.fundWanted.indexOf(sym) >= 0 })
    if (still.length !== state.fundFailed.length) state.fundFailed = still
    var due = dueFunds()
    if (state.fundJob) {
      if ((state.fundWaitingScreen || state.fundWaitingBudget) && !due.length) doneFund()
      return
    }
    if (!due.length) return
    var needAuth = !state.fundCrumb || !state.fundCookie
    state.fundJob = { symbols: [], step: needAuth ? "cookie" : "quote", refreshedAuth: needAuth }
    runFundamentals()
  }
  // `shown`: the ones on show. One newly there is asked for again if its last
  // ask, in a batch of rows, failed.
  function wantFundamentals(wanted, shown) {
    var fresh = shown.filter(function(sym) { return state.fundShown.indexOf(sym) < 0 })
    state.fundWanted = wanted
    state.fundShown = shown
    if (fresh.length) forgetFundFailed(fresh)
    lookFundamentals()
  }
  function retryFundamentals() {
    forgetFundFailed(state.fundFailed)
    state.fundAuthBlockedUntil = 0
    lookFundamentals()
  }

  // ---- Robinhood runners (overnight, lastTrade, listDates)

  function robinhoodBusy(mode) {
    if (mode === "overnight") return state.overnightBatches.length > 0 || state.overnightRetrying.length > 0
    if (mode === "lastTrade") return state.lastTradeBatches.length > 0 || state.lastTradeRetrying.length > 0
    return state.listDateBatches.length > 0 || state.listDateRetrying.length > 0
  }

  function robinhoodMayAsk(probe) {
    return (state.open || state.watched.length > 0 || state.previewActive) && (!cfg.mayAsk || cfg.mayAsk(!!probe))
  }

  function retryFailedRobinhood(mode) {
    var field = mode === "overnight" ? "overnight" : "lastTrade"
    var stateKey = mode === "overnight" ? "overnightEntries" : "lastTradeEntries"
    var any = false
    for (var s in listings) {
      var cur = listings[s][field]
      if (cur && cur.status === "failed" && !cur.retry) {
        listings[s][field] = Object.assign({}, cur, { retry: true })
        any = true
      }
    }
    if (any && syncListingMap(field, stateKey)) emit({ overnight: true })
  }

  function finishRobinhood(mode, changed, retrySymbols, listedSettled) {
    if (mode === "overnight") {
      overnightLanding = null; state.overnightBatches = []
      if (retrySymbols.length > 0 && robinhoodMayAsk(false)) {
        state.overnightRetrying = retrySymbols
        timers.set("overnightRetry", retryAfter, function() {
          var syms = state.overnightRetrying; state.overnightRetrying = []
          sendRobinhood("overnight", syms, state.overnightAskedAt, true)
        })
      }
    } else if (mode === "lastTrade") {
      lastTradeLanding = null; state.lastTradeBatches = []
      if (retrySymbols.length > 0 && robinhoodMayAsk(false)) {
        state.lastTradeRetrying = retrySymbols
        timers.set("lastTradeRetry", retryAfter, function() {
          var syms = state.lastTradeRetrying; state.lastTradeRetrying = []
          sendRobinhood("lastTrade", syms, state.lastTradeAskedAt, true)
        })
      }
    } else {
      state.listDateBatches = []
    }
    var derivCh = changed ? syncDerived(false) : {}
    var projCh = mode === "listDates" && changed ? rebuildWatchlistProjections() : {}
    emit(Object.assign({ overnight: changed, busy: true, listedSettled: !!listedSettled }, derivCh, projCh))
    if (cfg.onOvernightLanded) cfg.onOvernightLanded()
  }

  function landOvernightStep() {
    if (!overnightLanding) return
    var job = overnightLanding, until = host.nowMs() + 8
    var cal = Overnight.overnightMarket(state.calendars)
    while (job.batch < state.overnightBatches.length && host.nowMs() < until) {
      var bObj = state.overnightBatches[job.batch], batch = bObj.symbols
      if (!job.results) {
        var ans = job.answers[job.batch]
        if (state.holding && (batch.length > 10 || (ans && ans.body && ans.body.length > 750000))) return
        job.results = parseJson(ans, Overnight.overnightResults)
        job.answers[job.batch] = null; job.read = 0
        if (!job.results) job.batch++
      } else {
        var sym = batch[job.read], parsed = null, unreadable = false
        try { parsed = Overnight.overnightAnswer(job.results, batch, job.read) } catch (e) { unreadable = true }
        var had = listings[sym] ? listings[sym].overnight : null
        var kept = Overnight.keptTrades(had, parsed, bObj.span, cal)
        if (kept) job.listings[sym] = { bars: had && Overnight.sameBars(had.bars, kept.bars) ? had.bars : kept.bars, through: kept.through }
        else if (unreadable) for (var k = 0; k < batch.length; k++) delete job.listings[batch[k]]
        if (unreadable || ++job.read >= batch.length) { job.results = null; job.batch++ }
      }
    }
    if (job.batch < state.overnightBatches.length) {
      if (!timers.has("overnightLand")) timers.set("overnightLand", 0, landOvernightStep)
      return
    }
    var g = gates.robinhood.state(), blip = isRobinhoodBlip(), retrySymbols = [], changed = false
    for (var b = 0; b < state.overnightBatches.length; b++) {
      var cur = state.overnightBatches[b]
      var skipped = job.halted && !job.hadAnswer[b]
      for (var i = 0; i < cur.symbols.length; i++) {
        var s = cur.symbols[i], prev = listings[s] ? listings[s].overnight : null, got = job.listings[s]
        if (skipped && !got) continue
        if (!got && !prev && cur.span === "hour") continue
        var entry = null
        if (got) entry = { status: "ok", bars: got.bars, through: got.through, at: state.overnightAskedAt }
        else if (blip) continue
        else if (!state.overnightRetried && !g.paused) { retrySymbols.push(s); continue }
        else entry = { status: "failed", bars: prev ? prev.bars : [], through: prev ? prev.through : null, at: state.overnightAskedAt }
        changed = true
        var l = ensureListing(s, !state.symbolSet[s])
        l.overnight = entry
        updateListingDerived(l)
      }
    }
    if (changed) syncListingMap("overnight", "overnightEntries")
    finishRobinhood("overnight", changed, retrySymbols)
  }

  function landLastTrade(got, halted) {
    var g = gates.robinhood.state(), blip = isRobinhoodBlip(), retrySymbols = [], changed = false
    for (var b = 0; b < state.lastTradeBatches.length; b++) {
      var syms = state.lastTradeBatches[b]
      var ans = answerAt(got, b)
      if (halted && !ans) continue
      var trades = parseJson(ans, function(j) { return Overnight.lastTrades(j, syms) })
      if (trades) {
        for (var i = 0; i < syms.length; i++) {
          var s = syms[i], had = listings[s] ? listings[s].lastTrade : null, tr = trades[s]
          if (had && had.trade && tr && had.trade.t === tr.t && had.trade.p === tr.p) tr = had.trade
          var entry = { status: "ok", trade: tr, at: state.lastTradeAskedAt }
          changed = true
          var l = ensureListing(s, !state.symbolSet[s])
          l.lastTrade = entry
          updateListingDerived(l)
        }
      } else if (blip) continue
      else if (!state.lastTradeRetried && !g.paused) retrySymbols = retrySymbols.concat(syms)
      else for (var f = 0; f < syms.length; f++) {
        var fs = syms[f], prev = listings[fs] ? listings[fs].lastTrade : null
        var fEntry = { status: "failed", trade: prev ? prev.trade : null, at: state.lastTradeAskedAt }
        changed = true
        var fl = ensureListing(fs, !state.symbolSet[fs])
        fl.lastTrade = fEntry
        updateListingDerived(fl)
      }
    }
    if (changed) syncListingMap("lastTrade", "lastTradeEntries")
    finishRobinhood("lastTrade", changed, retrySymbols)
  }

  function landListDates(got, halted) {
    var now = host.now(), changed = false, newlySettled = false
    for (var b = 0; b < state.listDateBatches.length; b++) {
      var batch = state.listDateBatches[b]
      var ans = answerAt(got, b)
      if (halted && !ans) continue
      var dates = parseJson(ans, function(j) { return Overnight.listDates(j, batch) })
      for (var i = 0; i < batch.length; i++) {
        var sym = batch[i]
        var prev = listings[sym] ? listings[sym].listDate : null
        var entry = Overnight.listDateEntry(dates, sym, prev, state.listDateAskedAt)
        if (Overnight.listDateSettled(entry, now)) {
          entry = Object.assign({}, entry, { settled: true })
          if (!prev || !prev.settled) newlySettled = true
        }
        changed = true
        var l = ensureListing(sym, !state.symbolSet[sym])
        l.listDate = entry
        applyListDateToQuote(l, now)
      }
    }
    if (changed) syncListingMap("listDate", "listDateEntries")
    finishRobinhood("listDates", changed, [], newlySettled)
  }

  function receiveRobinhood(mode, got, halted) {
    var screenHalted = !!halted && !robinhoodMayAsk(false)
    if (mode === "overnight") {
      overnightBatch = null
      if (screenHalted && (!got || got.length === 0)) { finishRobinhood("overnight", false, []); return }
      var answers = state.overnightBatches.map(function(b, i) { return answerAt(got, i) })
      overnightLanding = { answers: answers, hadAnswer: answers.map(function(a) { return !!a }), halted: screenHalted, batch: 0, results: null, read: 0, listings: {} }
      if (!timers.has("overnightLand")) timers.set("overnightLand", 0, landOvernightStep)
    } else if (mode === "lastTrade") {
      lastTradeBatch = null
      lastTradeLanding = { got: got, halted: screenHalted }
      if (!state.holding) landLastTrade(got, screenHalted)
    } else {
      listDateBatch = null
      landListDates(got, screenHalted)
    }
  }

  function sendRobinhood(mode, symbols, at, isRetry) {
    if (!symbols || !symbols.length) return
    if (!robinhoodMayAsk(true)) return
    var batches
    if (mode === "overnight") {
      batches = Overnight.overnightBatches(symbols, state.overnightEntries, at)
    } else {
      var step = mode === "lastTrade" ? Overnight.LAST_TRADE_BATCH : Overnight.LIST_DATE_BATCH
      batches = []
      for (var i = 0; i < symbols.length; i += step) batches.push(symbols.slice(i, i + step))
    }
    var want = Math.min(batches.length, mode === "overnight" ? Http.MOST_OVERNIGHT_URLS : Http.MOST_URLS)
    var granted = gates.robinhood.take(want)
    if (granted === 0) {
      var g = gates.robinhood.state()
      var shouldFail = mode === "listDates" ? g.paused : (g.paused && (g.pause === "refused" || g.silences >= 2))
      if (shouldFail) {
        if (mode === "overnight") { state.overnightBatches = batches; state.overnightAskedAt = at; state.overnightRetried = true }
        else if (mode === "lastTrade") { state.lastTradeBatches = batches; state.lastTradeAskedAt = at; state.lastTradeRetried = true }
        else { state.listDateBatches = batches; state.listDateAskedAt = at; state.listDateRetried = true }
        emit({ busy: true })
        timers.set(mode + "Held", 0, function() { receiveRobinhood(mode, [], false) })
      }
      return
    }
    var cut = batches.slice(0, granted)
    if (mode === "overnight") { state.overnightBatches = cut; state.overnightAskedAt = at; state.overnightRetried = isRetry }
    else if (mode === "lastTrade") { state.lastTradeBatches = cut; state.lastTradeAskedAt = at; state.lastTradeRetried = isRetry }
    else { state.listDateBatches = cut; state.listDateAskedAt = at; state.listDateRetried = isRetry }
    emit({ busy: true })
    var urls = mode === "overnight" ? cut.map(function(b) { return Overnight.overnightUrl(b.symbols, b.span) })
      : cut.map(mode === "lastTrade" ? Overnight.lastTradeUrl : Overnight.listDateUrl)
    var caps = mode === "overnight" ? cut.map(function(b) { return Http.overnightCap(b.symbols.length, b.span) })
      : cut.map(function(b) { return mode === "lastTrade" ? Overnight.lastTradeCap(b.length) : Http.instrumentsCap(b.length) })
    var handle = sendHttp(urls, host, gates.robinhood, { caps: caps, mayAsk: function() { return robinhoodMayAsk(false) } }, { onEnded: function(got, halted) { receiveRobinhood(mode, got, halted) } })
    if (mode === "overnight") overnightBatch = handle
    else if (mode === "lastTrade") lastTradeBatch = handle
    else listDateBatch = handle
  }

  // ---- GitHub release check runner

  function releaseMayAsk(probe) {
    return cfg.mayAskRelease ? cfg.mayAskRelease(!!probe) : (!cfg.mayAsk || cfg.mayAsk(!!probe))
  }
  function runRelease() {
    if (!state.releaseReady || releaseBatch || state.releaseVersion !== "") return
    if (!releaseMayAsk(true)) { state.releaseWaiting = true; return }
    state.releaseWaiting = false
    if (gates.github.take(1) === 0) return
    releaseBatch = sendHttp([Settings.MANIFEST_URL], host, gates.github, { cap: Http.MANIFEST_CAP, mayAsk: function() { return releaseMayAsk(false) } }, {
      onEnded: function(got, halted) {
        releaseBatch = null
        if (halted && !releaseMayAsk(false)) { state.releaseWaiting = true; return }
        var answer = got.length ? got[0] : null
        var ver = answer && answer.kind === "ok" ? Settings.manifestVersion(answer.body) : ""
        if (ver !== "") {
          state.releaseVersion = ver
          emit({ release: true })
          if (cfg.onReleaseChanged) cfg.onReleaseChanged(ver)
          timers.set("release", 24 * 60 * 60 * 1000, function() { state.releaseVersion = ""; runRelease() })
        }
      }
    })
  }
  function askReleaseAgain() {
    if (state.releaseReady && state.releaseVersion === "" && !releaseBatch) runRelease()
  }

  // ---- Visible-only filled-stretch logging (never scans hidden symbols)

  function sayFills(visibleSymbols) {
    if (!visibleSymbols || !visibleSymbols.length) return
    var cal = Overnight.overnightMarket(state.calendars)
    for (var i = 0; i < visibleSymbols.length; i++) {
      var sym = visibleSymbols[i], l = listings[sym]
      if (!l || !l.tradesAtNight || !l.quote || !l.overnight) continue
      var had = fills[sym]
      if (had && had.quote === l.quote && had.bars === l.overnight.bars) continue
      var stretches = Overnight.filledStretches(l.quote, l.overnight.bars, cal)
      fills[sym] = { quote: l.quote, bars: l.overnight.bars, stretches: stretches }
      for (var s = 0; s < stretches.length; s++) {
        var st = stretches[s]
        var key = sym + " " + st.from + " " + st.to
        if (saidFills[key]) continue
        saidFills[key] = true
        var sessions = []
        for (var b = 0; b < st.bars.length; b++) {
          var n = st.bars[b].s === "pre" ? "pre-market" : "after-hours"
          if (sessions.indexOf(n) < 0) sessions.push(n)
        }
        host.warn("stonks: " + sym + " filled from Robinhood's " + st.bars.length + " " + sessions.join(" and ") + " trades between "
          + new Date(st.from * 1000).toISOString() + " and " + new Date(st.to * 1000).toISOString() + ", where Yahoo sent no bar")
      }
    }
  }

  // ---- Public Engine API

  function quotesBusy() {
    return (!!firstBatch && firstBatch.isOut()) || (!!refreshBatch && refreshBatch.isOut())
      || (!!previewBatch && previewBatch.isOut())
      || state.landing.length > 0 || Object.keys(state.asked).length > 0
  }

  function snapshot() {
    return {
      ready: state.ready,
      symbols: state.symbols,
      quotes: state.quotes,
      entries: state.entries,
      previewEntries: state.previewEntries,
      asked: state.asked,
      owed: state.owed,
      asking: state.asking,
      nights: state.nights,
      overnightEntries: state.overnightEntries,
      lastTradeEntries: state.lastTradeEntries,
      listDateEntries: state.listDateEntries,
      newestTrades: state.newestTrades,
      fundamentals: state.fundamentals,
      histories: state.histories,
      overnightSymbols: state.overnightSymbols,
      nightSymbols: state.nightSymbols,
      yahooHole: state.yahooHole,
      holding: state.holding,
      landing: state.landing,
      quotesInFlight: state.firstRun.length + state.refreshRun.length > 0,
      quotesBusy: quotesBusy(),
      userOut: state.refreshRun.some(function(s) { return s in state.userAsked }),
      historyWanted: state.historyWanted,
      historyJob: state.historyJob,
      historyAttempts: state.historyAttempts,
      historyWaitingBudget: state.historyWaitingBudget,
      historyBusy: state.historyJob !== null || state.historyWanted !== null,
      fundWaitingBudget: state.fundWaitingBudget,
      overnightAskedAt: state.overnightAskedAt,
      overnightBusy: robinhoodBusy("overnight"),
      lastTradeBusy: robinhoodBusy("lastTrade"),
      listDateBusy: robinhoodBusy("listDates"),
      releaseVersion: state.releaseVersion,
      gates: {
        yahoo: gates.yahoo.state(),
        robinhood: gates.robinhood.state(),
        github: gates.github.state()
      }
    }
  }

  return {
    gates: gates,
    listings: listings,
    historyKeep: historyKeep,
    snapshot: snapshot,
    lineFor: lineFor,
    chartFor: chartFor,
    quoteOf: function(sym) { var l = listings[sym]; return l ? l.quote : null },
    entryOf: function(sym) { var l = listings[sym]; return l ? l.quoteEntry : null },

    setReady: function(v) {
      var next = !!v
      if (state.ready === next) return
      state.ready = next
      if (state.ready) {
        enqueueFirstAnswers()
        sendWaiting()
      }
      emit({ ready: true })
    },

    setSymbols: function(list) {
      state.symbols = list ? list.slice() : []
      state.symbolSet = toSet(state.symbols)
      for (var i = 0; i < state.symbols.length; i++) ensureListing(state.symbols[i], false)
      // Mark removed symbols ephemeral if still previewed, otherwise drop their quote projections.
      for (var sym in listings) {
        if (state.symbolSet[sym] !== true) listings[sym].ephemeral = true
      }
      state.tries = pruneMap(state.tries, function(s) { return state.symbolSet[s] === true || isActivePreview(s) })
      state.toJudge = state.toJudge.filter(function(s) { return state.symbolSet[s] === true })
      var allowedAsk = pruneMap(state.asked, function(s) { return state.symbolSet[s] === true || isActivePreview(s) })
      setAsked(allowedAsk)
      var projCh = rebuildWatchlistProjections()
      var derivCh = syncDerived(false)
      enqueueFirstAnswers()
      emit(Object.assign({}, projCh, derivCh))
      sendWaiting()
    },

    setWatched: function(list) {
      state.watched = list ? list.slice() : []
      state.watchedSet = toSet(state.watched)
      if (state.watched.length === 0) {
        if (firstBatch) firstBatch.stop()
        if (refreshBatch) refreshBatch.stop()
        if (!state.open && !state.previewActive) {
          if (overnightBatch) overnightBatch.stop()
          if (lastTradeBatch) lastTradeBatch.stop()
          if (listDateBatch) listDateBatch.stop()
          timers.clear("overnightRetry"); state.overnightRetrying = []
          timers.clear("lastTradeRetry"); state.lastTradeRetrying = []
        }
      }
      dropUnwatched()
      enqueueFirstAnswers()
      sendWaiting()
    },

    setVisible: function(list) {
      var next = list ? list.slice() : null
      if (next && state.visible && sameList(next, state.visible)) return
      state.visible = next
      sendWaiting()
    },

    setFeatured: function(sym) { state.featured = sym || "" },

    setBarSymbol: function(sym) {
      var next = sym || ""
      if (state.barSymbol === next) return
      state.barSymbol = next
      if (!state.open && next) {
        var derivCh = syncDerived(false)
        if (Object.keys(derivCh).length) emit(derivCh)
      }
    },

    setCharted: function(list) {
      var next = list ? list.slice() : []
      var changed = !sameList(next, state.charted)
      state.charted = next
      if (changed && !state.open) {
        var derivCh = syncDerived(false)
        if (Object.keys(derivCh).length) emit(derivCh)
      }
      askChartedSparks(false)
    },

    setOpen: function(open) {
      var next = !!open
      if (state.open === next) return
      state.open = next
      if (next) {
        var derivCh = syncDerived(true)
        if (Object.keys(derivCh).length) emit(derivCh)
      } else if (state.watched.length === 0 && !state.previewActive) {
        if (overnightBatch) overnightBatch.stop()
        if (lastTradeBatch) lastTradeBatch.stop()
        if (listDateBatch) listDateBatch.stop()
        timers.clear("overnightRetry"); state.overnightRetrying = []
        timers.clear("lastTradeRetry"); state.lastTradeRetrying = []
      }
    },

    setPreview: function(sym, active) {
      var s = String(sym || "").trim().toUpperCase()
      var act = !!active && s !== "" && state.symbolSet[s] !== true
      if (state.previewSymbol === s && state.previewActive === act) return
      var prev = state.previewSymbol
      state.previewSymbol = s
      state.previewActive = act
      if (prev && (!act || prev !== s) && !state.symbolSet[prev]) {
        if (previewBatch && state.previewRun.indexOf(prev) >= 0) previewBatch.stop()
        dropUnwatched()
      }
      if (act) {
        var l = ensureListing(s, true)
        if (Asks.firstAnswer(l.quoteEntry) && !(s in state.asked)) {
          var nextAsked = Object.assign({}, state.asked)
          nextAsked[s] = host.now()
          setAsked(nextAsked)
        }
      }
      var projCh = rebuildWatchlistProjections()
      if (Object.keys(projCh).length) emit(projCh)
      if (act) sendPreviewRun()
    },

    promoteSymbol: function(sym) {
      var s = String(sym || "").trim().toUpperCase()
      var l = listings[s]
      if (!l) return
      l.ephemeral = false
    },

    restore: function(symbol, quote, entry) {
      var l = ensureListing(symbol, false)
      if (l.quote && !Asks.firstAnswer(l.quoteEntry)) return
      var now = host.now()
      if (quote) {
        l.quote = quote
        applyListDateToQuote(l, now)
        updateListingDerived(l)
      }
      l.quoteEntry = Object.assign({ status: "ok", receivedAt: 0, answeredAt: 0 }, entry)
      if (symbol in state.asked && !inRun(symbol))
        setAsked(pruneMap(state.asked, function(s) { return s !== symbol }))
      var projCh = rebuildWatchlistProjections()
      var derivCh = syncDerived(false)
      emit(Object.assign({ entries: true }, projCh, derivCh))
    },

    seed: function(saved) {
      var changed = false, ldChanged = false
      for (var sym in saved) {
        if (state.symbolSet[sym] !== true) continue
        var l = ensureListing(sym, false)
        if (!l.fundamentals) l.fundamentals = Quote.freshFundamentals(saved[sym].fundamentals, host.now())
        if (!Asks.firstAnswer(l.quoteEntry) || l.quote) continue
        l.quote = saved[sym].quote
        l.quoteEntry = { status: "saved", receivedAt: saved[sym].receivedAt, answeredAt: 0 }
        if (saved[sym].listed === true && !l.listDate) {
          l.listDate = { status: "ok", listDate: null, settled: true, at: 0 }
          ldChanged = true
        }
        changed = true
      }
      syncFunds()
      if (ldChanged) syncListingMap("listDate", "listDateEntries")
      if (changed) {
        var projCh = rebuildWatchlistProjections()
        var derivCh = syncDerived(false)
        emit(Object.assign({ seeded: true, overnight: ldChanged }, projCh, derivCh))
      }
    },

    setHolding: function(v) {
      state.holding = !!v
      if (!state.holding) {
        if (state.landing.length > 0) scheduleQuoteLand()
        if (historyLanding && !timers.has("historyLand")) timers.set("historyLand", 0, landHistoryStep)
        if (overnightLanding && !timers.has("overnightLand")) timers.set("overnightLand", 0, landOvernightStep)
        if (lastTradeLanding) landLastTrade(lastTradeLanding.got, lastTradeLanding.halted)
      }
    },

    setCalendars: function(cals, cents) {
      state.calendars = cals
      state.centExchanges = cents || []
      for (var sym in listings) {
        listings[sym].dayCache = null
        listings[sym].chartCache = null
      }
      var derivCh = syncDerived(state.open)
      if (Object.keys(derivCh).length) emit(derivCh)
    },

    askQuotes: askQuotes,
    sendWaiting: sendWaiting,

    // History API
    setHistoryInUse: function(list) { state.historyInUse = list || [] },
    requestHistory: function(symbol, range, force) {
      var sym = String(symbol || "").toUpperCase()
      if (!History.historyUrl(sym, range)) { wantHistory(null); return }
      var key = History.historyKey(sym, range)
      if (state.historyWanted && !state.historyWanted.ahead && state.historyWanted.charts[0].key === key) return
      var now = host.now(), l = listings[sym], quote = l ? l.quote : null
      var trading = !!quote && (quote.crypto || Market.inRegularSession(quote, now, state.calendars))
      if (!force && History.historyFresh(state.histories[key], now, quote, range, trading)) {
        historyLru.at[key] = ++historyLru.seq
        if (!state.historyWanted || !state.historyWanted.ahead || state.historyWanted.range !== range) wantHistory(null)
        return
      }
      wantHistory({ range: range, ahead: false, charts: [{ key: key, symbol: sym }] })
    },
    requestHistoryAhead: function(symbols, range) {
      var charts = symbols.map(function(s) { return String(s || "").toUpperCase() })
        .filter(function(s) { return !!History.historyUrl(s, range) })
        .map(function(s) { return { key: History.historyKey(s, range), symbol: s } })
      if (charts.length > 0) wantHistory({ range: range, ahead: true, charts: charts })
    },
    clearHistory: function() { wantHistory(null) },

    // Fundamentals API
    setFundamentalsWanted: wantFundamentals,
    tickFundamentals: lookFundamentals,
    retryFundamentals: retryFundamentals,

    // Robinhood API
    fetchOvernight: function(symbols, at) { if (!robinhoodBusy("overnight") && symbols && symbols.length) sendRobinhood("overnight", symbols, at, false) },
    fetchLastTrade: function(symbols, at) { if (!robinhoodBusy("lastTrade") && symbols && symbols.length) sendRobinhood("lastTrade", symbols, at, false) },
    fetchListDates: function(symbols, at) { if (!robinhoodBusy("listDates") && symbols && symbols.length) sendRobinhood("listDates", symbols, at, false) },

    // Release API
    setReleaseReady: function(v) { state.releaseReady = !!v; if (state.releaseReady) runRelease() },
    askReleaseAgain: askReleaseAgain,

    // Maintenance
    sayFills: sayFills,

    forgetLeft: function(removedSymbol, now, refreshIntervalSec) {
      var removed = removedSymbol || ""
      var keep = function(s) { return state.symbolSet[s] === true || s === state.previewSymbol || s === removed }
      for (var sym in listings) {
        if (keep(sym)) continue
        var l = listings[sym]
        var keepLD = !!l.listDate && !!l.listDate.at && now - l.listDate.at < Overnight.LIST_DATE_INTERVAL
        var keepOver = !!l.overnight && !!l.overnight.at && now - l.overnight.at < Overnight.OVERNIGHT_INTERVAL
        var keepLT = !!l.lastTrade && !!l.lastTrade.at && now - l.lastTrade.at < refreshIntervalSec
        if (l.fundamentals) l.fundamentals = null
        if (l.listDate && !keepLD) l.listDate = null
        if (l.overnight && !keepOver) { l.overnight = null; l.nightJoined = null }
        if (l.lastTrade && !keepLT) l.lastTrade = null
        if (!keepLD && !keepOver && !keepLT) {
          delete listings[sym]
        } else {
          l.quote = null; l.quoteEntry = null; l.dayCache = null; l.chartCache = null; l.newest = null
        }
        delete fills[sym]
      }
      for (var said in saidFills) {
        var part = said.split(" "), f = fills[part[0]]
        if (!f || !f.stretches.some(function(st) { return String(st.from) === part[1] && String(st.to) === part[2] })) delete saidFills[said]
      }
      var changedFund = syncListingMap("fundamentals", "fundamentals")
      var changedLD = syncListingMap("listDate", "listDateEntries")
      var changedOver = syncListingMap("overnight", "overnightEntries")
      var changedLT = syncListingMap("lastTrade", "lastTradeEntries")
      if (changedLD || changedOver || changedLT || changedFund) {
        var derivCh = syncDerived(false)
        emit(Object.assign({ fundamentals: changedFund, overnight: changedOver || changedLT || changedLD }, derivCh))
      }
      dropUnwatched()
    },

    pauseForScreens: function() {
      if (firstBatch) firstBatch.stop()
      if (refreshBatch) refreshBatch.stop()
      if (previewBatch) previewBatch.stop()
      if (historyBatch) historyBatch.stop()
      if (fundBatch) fundBatch.stop()
      if (overnightBatch) overnightBatch.stop()
      if (lastTradeBatch) lastTradeBatch.stop()
      if (listDateBatch) listDateBatch.stop()
      if (releaseBatch) releaseBatch.stop()
    },

    clearExpiredBudgets: function(now) {
      gates.yahoo.clearExpiredBudget(now)
      gates.robinhood.clearExpiredBudget(now)
      gates.github.clearExpiredBudget(now)
    },

    retryOfflineGates: function() {
      var y = gates.yahoo.clearOffline()
      var r = gates.robinhood.clearOffline()
      gates.github.clearOffline()
      return { yahoo: y, robinhood: r }
    },

    destroy: function() {
      destroyed = true
      if (firstBatch) firstBatch.stop()
      if (refreshBatch) refreshBatch.stop()
      if (previewBatch) previewBatch.stop()
      if (historyBatch) historyBatch.stop()
      if (fundBatch) fundBatch.stop()
      if (overnightBatch) overnightBatch.stop()
      if (lastTradeBatch) lastTradeBatch.stop()
      if (listDateBatch) listDateBatch.stop()
      if (releaseBatch) releaseBatch.stop()
      timers.clearAll()
    }
  }
}
