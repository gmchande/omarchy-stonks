import QtQuick
import Quickshell.Io
import "Asks.js" as Asks
import "Calendar.js" as Calendar
import "Chart.js" as Chart
import "Commands.js" as Commands
import "DataEngine.js" as DataEngine
import "History.js" as History
import "Layout.js" as Layout
import "Overnight.js" as Overnight
import "Settings.js" as Settings

// Shared data and scheduling service for BarWidget, Panel, and App:
// watchlists, storage, unified single-thread DataEngine, clock, and
// screen/network wake hooks.
Item {
  id: root

  property string pluginId: ""
  property bool updatable: false

  // ---- Lists & settings

  property var allSymbols: Settings.fileSettings(null).symbols
  readonly property string listName: fileSettings.list
  readonly property var symbols: Settings.listSymbols(fileSettings)
  readonly property string order: Settings.listOrder(fileSettings)
  readonly property bool reversed: Settings.listReversed(fileSettings)
  readonly property string range: fileSettings.range
  readonly property string changeMode: fileSettings.changeMode
  readonly property bool retro: fileSettings.style === "retro"
  readonly property bool soundsOn: fileSettings.sounds
  readonly property int refreshIntervalSec: fileSettings.refreshIntervalSec
  property var removals: []
  property bool inRemoval: false
  readonly property var lastRemoval: removals.length > 0 ? removals[removals.length - 1] : null
  property string listsHeld: ""
  property var lastSymbolsRef: null
  property var lastListsRef: null
  property var lists: Settings.listChoices(Settings.fileSettings(null))

  onFileSettingsChanged: {
    if (fileSettings.symbols === lastSymbolsRef && fileSettings.lists === lastListsRef) return
    lastSymbolsRef = fileSettings.symbols
    lastListsRef = fileSettings.lists
    var held = Settings.listsHeld(fileSettings)
    if (held === listsHeld) return
    listsHeld = held
    if (JSON.stringify(fileSettings.symbols) !== JSON.stringify(allSymbols)) allSymbols = fileSettings.symbols
    lists = Settings.listChoices(fileSettings)
    if (!inRemoval) removals = []
    forgetListKeys()
  }

  property var listKeys: Object.create(null)
  property int listKeyCount: 0
  function listKey(name) { return listKeys[name] || "=" + name }
  function keyList(name, key) {
    var next = Object.assign(Object.create(null), listKeys)
    next[name] = key
    listKeys = next
  }
  function forgetListKeys() {
    var names = fileSettings.lists.map(function(l) { return l.name })
    var used = names.map(listKey)
    var kept = Object.create(null)
    for (var name in listKeys) if (names.indexOf(name) >= 0 || used.indexOf("=" + name) >= 0) kept[name] = listKeys[name]
    if (Object.keys(kept).length < Object.keys(listKeys).length) listKeys = kept
  }

  property var arriving: []
  property var featuredTaken: null
  function answered(sym) { return !!quotes[sym] || !!(entries[sym] && entries[sym].status === "failed") }
  function settleArrivals() {
    var still = arriving.filter(function(s) { return allSymbols.indexOf(s) >= 0 && !answered(s) })
    if (still.length !== arriving.length) arriving = still
    var taken = featuredTaken
    if (!taken || still.indexOf(taken.symbol) >= 0) return
    featuredTaken = null
    if (view.featured === taken.symbol && !quotes[taken.symbol]) feature(taken.before)
  }

  // ---- Unified DataEngine bridge

  property var engine: null
  property var quotes: ({})
  property var entries: ({})
  property var previewEntries: ({})
  readonly property var previewQuote: previewSymbol ? quoteOf(previewSymbol) : null
  property var owed: ({})
  property var asking: ({})
  property var nights: ({})
  property var overnightEntries: ({})
  property var lastTradeEntries: ({})
  property var listDateEntries: ({})
  property var newestTrades: ({})
  property var fundamentals: ({})
  property var historyEntries: ({})
  property var overnightSymbols: []
  property var nightSymbols: []
  property var yahooHole: null
  property bool quotesInFlight: false
  property bool quotesBusy: false
  property bool userOut: false
  property bool historyBusy: false
  property bool historyWaitingBudget: false
  property var historyJob: null
  property var historyWanted: null
  property int historyAttempts: 0
  property bool fundWaitingBudget: false
  property bool overnightBusy: false
  property bool lastTradeBusy: false
  property bool listDateBusy: false
  property int overnightAskedAt: 0
  property int landingCount: 0
  property string mainVersion: ""
  property var yahooGate: ({ pause: "", paused: false, pausedUntil: 0, loneOut: false, warned: false, silences: 0, pauses: 0, budgetDueAt: 0 })
  property var robinhoodGate: ({ pause: "", paused: false, pausedUntil: 0, loneOut: false, warned: false, silences: 0, pauses: 0, budgetDueAt: 0 })
  property var githubGate: ({ pause: "", paused: false, pausedUntil: 0, loneOut: false, warned: false, silences: 0, pauses: 0, budgetDueAt: 0 })
  property int engineChartRev: 0

  signal yahooBack()

  function ensureEngine() {
    if (engine) return engine
    engine = DataEngine.createEngine({
      host: feedHost(),
      reading: function() { return Asks.readingOrder(root.openSurfaces.length ? root.view.featured : root.barSymbol, root.sights, root.view.shown, root.allSymbols) },
      mayAsk: function(probe) { return (root.pillInBar || root.openSurfaces.length > 0) && (!probe || !root.opening) && (probe ? root.screensClear() : !root.screensOff) },
      mayAskPreview: function(probe) { return root.previewShown && (probe ? root.screensClear() : !root.screensOff) },
      mayAskHistory: function(probe) { return (root.openSurfaces.length > 0 || root.warmHistoryWanted()) && (!probe || !root.opening) && (probe ? root.screensClear() : !root.screensOff) },
      mayAskFundamentals: function(probe) { return root.openSurfaces.length > 0 && (!probe || !root.opening) && (probe ? root.screensClear() : !root.screensOff) },
      mayAskRelease: function(probe) { return (root.pillInBar || root.openSurfaces.length > 0) && (probe ? root.screensClear() : !root.screensOff) },
      onChange: function(ch) {
        if (root.tearingDown || !engine) return
        var s = engine.snapshot()
        if (ch.quotes && root.quotes !== s.quotes) root.quotes = s.quotes
        if (ch.entries && root.entries !== s.entries) root.entries = s.entries
        if (ch.previewEntries && root.previewEntries !== s.previewEntries) root.previewEntries = s.previewEntries
        if (ch.owed && root.owed !== s.owed) root.owed = s.owed
        if (ch.asking && root.asking !== s.asking) root.asking = s.asking
        if (ch.nights && root.nights !== s.nights) root.nights = s.nights
        if (ch.overnight) {
          if (root.overnightEntries !== s.overnightEntries) root.overnightEntries = s.overnightEntries
          if (root.lastTradeEntries !== s.lastTradeEntries) root.lastTradeEntries = s.lastTradeEntries
          if (root.listDateEntries !== s.listDateEntries) root.listDateEntries = s.listDateEntries
        }
        if (ch.newestTrades && root.newestTrades !== s.newestTrades) root.newestTrades = s.newestTrades
        if (ch.fundamentals && root.fundamentals !== s.fundamentals) root.fundamentals = s.fundamentals
        if (ch.histories && root.historyEntries !== s.histories) root.historyEntries = s.histories
        if (ch.overnightSymbols && root.overnightSymbols !== s.overnightSymbols) root.overnightSymbols = s.overnightSymbols
        if (ch.nightSymbols && root.nightSymbols !== s.nightSymbols) root.nightSymbols = s.nightSymbols
        root.yahooHole = s.yahooHole
        if (ch.gates) {
          if (root.yahooGate !== s.gates.yahoo) root.yahooGate = s.gates.yahoo
          if (root.robinhoodGate !== s.gates.robinhood) root.robinhoodGate = s.gates.robinhood
          if (root.githubGate !== s.gates.github) root.githubGate = s.gates.github
        }
        if (ch.release && root.mainVersion !== s.releaseVersion) root.mainVersion = s.releaseVersion
        if (root.quotesInFlight !== s.quotesInFlight) root.quotesInFlight = s.quotesInFlight
        if (root.quotesBusy !== s.quotesBusy) root.quotesBusy = s.quotesBusy
        if (root.userOut !== s.userOut) root.userOut = s.userOut
        if (root.landingCount !== s.landing.length) root.landingCount = s.landing.length
        root.historyBusy = s.historyBusy
        root.historyWaitingBudget = s.historyWaitingBudget
        root.historyJob = s.historyJob
        root.historyWanted = s.historyWanted
        root.historyAttempts = s.historyAttempts
        root.fundWaitingBudget = s.fundWaitingBudget
        root.overnightBusy = s.overnightBusy
        root.lastTradeBusy = s.lastTradeBusy
        root.listDateBusy = s.listDateBusy
        root.overnightAskedAt = s.overnightAskedAt
        if (ch.quotes || ch.entries || ch.previewEntries || ch.nights || ch.histories || ch.overnight) root.engineChartRev++
        if (ch.quotes) { quotesCache.noteQuotesChanged(); root.settleArrivals(); Qt.callLater(quotesCache.flush) }
        if (ch.entries) { quotesCache.noteEntriesChanged(); root.settleArrivals(); Qt.callLater(quotesCache.flush) }
        if (ch.listedSettled || ch.fundamentals) { quotesCache.noteUnsaved(); Qt.callLater(quotesCache.flush) }
        if (ch.landing) Qt.callLater(quotesCache.flush)
        if (ch.quotes || ch.overnight || ch.nights) Qt.callLater(root.logVisibleFills)
        if (ch.busy || ch.landing || ch.gates) Qt.callLater(root.releaseOrder)
        if (ch.gates || ch.owed || ch.newestTrades || (ch.quotes && root.soundsOn)) root.armClockSoon()
        if (!root.bootQuotesLanded && root.engineReady && !s.quotesInFlight && s.landing.length === 0
            && (!root.bootFeaturedSymbol || (!!s.entries[root.bootFeaturedSymbol] && s.entries[root.bootFeaturedSymbol].status !== "saved"))) {
          root.bootQuotesLanded = true
          root.showHistory(false)
        }
      },
      onGateReopened: function(hostName) {
        if (root.tearingDown) return
        if (hostName === "Yahoo") { root.showHistory(false); root.yahooBack() }
        else if (hostName === "Robinhood") Qt.callLater(root.askOvernight)
      },
      onHistoryEntries: function() {
        if (root.tearingDown) return
        var next = Asks.nextHistory(root.historyCharts(), root.view.range, root.historyEntries, root.historyOwed)
        if (next) engine.requestHistory(next.symbol, root.view.range, next.force)
      },
      onHistoryIdle: function() { if (!root.tearingDown) root.fetchAhead() },
      onHistoryMissed: function(key) {
        if (root.tearingDown) return
        var m = Object.assign({}, root.aheadMissed); m[key] = true; root.aheadMissed = m
      },
      onQuoteLanded: function() { if (!root.tearingDown) Qt.callLater(root.answersLanded) },
      onOvernightLanded: function() { if (!root.tearingDown) Qt.callLater(root.askOvernight) }
    })
    engine.setCalendars(root.calendars, root.centExchanges)
    engine.setBarSymbol(root.barSymbol)
    engine.setSymbols(root.allSymbols)
    return engine
  }

  function createSearchFeed(cfg) {
    return DataEngine.createSearchFeed({
      host: feedHost(), gate: ensureEngine().gates.yahoo,
      mayAsk: cfg && cfg.mayAsk, onAsked: cfg && cfg.onAsked, onEnded: cfg && cfg.onEnded, onAnswered: cfg && cfg.onAnswered
    })
  }

  // ---- View snapshots & per-Listing cached charts

  function lineFor(symbol, dc) {
    var _rev = root.engineChartRev
    return engine ? engine.lineFor(symbol, dc) : null
  }
  function chartFor(symbol, r, dc) {
    var _rev = root.engineChartRev
    return engine ? engine.chartFor(symbol, r, dc) : null
  }
  function quoteOf(symbol) {
    var _rev = root.engineChartRev
    return engine ? engine.quoteOf(symbol) : null
  }

  readonly property var featuredSnapCache: ({ prev: null, key: null })
  readonly property var featuredSnap: {
    var all = fileSettings.symbols
    var named = String(fileSettings.featured || "").toUpperCase()
    var featured = all.indexOf(named) >= 0 ? named : (all[0] || "")
    var r = fileSettings.range
    var q = quotes[featured] || null
    var entry = q ? null : (entries[featured] || null)
    var hist = r === "1D" ? null : (historyEntries[History.historyKey(featured, r)] || null)
    var night = nights ? (nights[featured] || null) : null
    var lt = r !== "1D" && !night && lastTradeEntries ? (lastTradeEntries[featured] || null) : null
    var prev = featuredSnapCache.prev
    var k = featuredSnapCache.key
    if (prev && k && k.featured === featured && k.range === r && k.q === q && k.entry === entry
        && k.hist === hist && k.night === night && k.lt === lt && k.dayClock === viewDayClock && k.cals === calendars)
      return prev
    var chart = chartFor(featured, r, viewDayClock)
    var sameChart = (!prev || !prev.chart) && !chart ? (!!prev && prev.chart === chart)
      : (!!prev && !!prev.chart && !!chart && prev.chart.symbol === chart.symbol && prev.chart.range === chart.range
        && prev.chart.quote === chart.quote && prev.chart.day === chart.day && prev.chart.history === chart.history
        && prev.chart.latest === chart.latest && prev.chart.failed === chart.failed
        && prev.chart.tradesAtNight === chart.tradesAtNight)
    featuredSnapCache.key = { featured: featured, range: r, q: q, entry: entry, hist: hist, night: night, lt: lt, dayClock: viewDayClock, cals: calendars }
    if (prev && prev.symbol === featured && prev.range === r && sameChart) return prev
    var next = { symbol: featured, range: r, chart: chart }
    featuredSnapCache.prev = next
    return next
  }

  readonly property var view: {
    var all = fileSettings.symbols
    var ord = Settings.listOrder(fileSettings)
    var rev = Settings.listReversed(fileSettings)
    var rows = Settings.listSymbols(fileSettings).filter(function(s) { return arriving.indexOf(s) < 0 })
    var featured = featuredSnap.symbol
    return {
      featured: featured, barSymbol: fileSettings.pinned || featured,
      range: featuredSnap.range, list: fileSettings.list, listKey: listKey(fileSettings.list),
      order: ord, reversed: rev, changeMode: fileSettings.changeMode, rows: rows,
      shown: Layout.shownOrder(heldOrder, Layout.sortedSymbols(rows, quotes, ord, rev,
        ord === "pct" ? newestTrades : null)),
      allSymbols: all, chart: featuredSnap.chart
    }
  }
  readonly property var listKeysList: lists.map(function(l) { return listKey(l.name) })
  readonly property var surfaceState: ({
    quotes: quotes, entries: entries, newestTrades: newestTrades, nights: nights, nightFailed: nightFailed,
    previewEntries: previewEntries, fundamentals: fundamentals, lists: lists, listKeys: listKeysList,
    members: symbols, arriving: arriving, removal: lastRemoval, changeMode: changeMode, retro: retro,
    soundsOn: soundsOn, owed: owed, asking: asking, refreshing: refreshing, listsUnreadable: listsUnreadable,
    saveFailed: saveFailed, editsUnsaved: editsUnsaved, yahooPause: yahooGate.pause, yahooPausedUntil: yahooGate.pausedUntil
  })
  readonly property var previewView: {
    var sym = previewSymbol
    if (!sym) return view
    return Object.assign({}, view, { featured: sym, chart: chartFor(sym, view.range, viewDayClock) })
  }
  readonly property string featuredSymbol: view.featured
  readonly property string pinned: fileSettings.pinned
  readonly property string barSymbol: view.barSymbol
  readonly property string bellSymbol: openSurfaces.length > 0 ? featuredSymbol : barSymbol
  onBellSymbolChanged: if (soundsOn) armClockSoon()
  readonly property var shown: view.shown

  readonly property int nightStart: {
    var cal = Overnight.overnightMarket(calendars), night = cal ? Overnight.nightAt(cal, now) : null
    return night && night.open ? night.start : 0
  }
  readonly property bool nightTrading: nightStart > 0
  readonly property var nightFailed: Overnight.nightFailures(overnightEntries, lastTradeEntries, nightTrading, Overnight.overnightMarket(calendars), nightStart)

  property var heldOrder: null
  function releaseOrder() {
    if (!heldOrder) return
    var out = landingCount > 0 || overnightBusy || listDateBusy || lastTradeBusy
    var waiting = out || quotesBusy || !!overnightWanted()
    if (out || (waiting && !yahooGate.paused && !robinhoodGate.paused)) return
    heldOrder = null
  }
  onOrderChanged: heldOrder = null
  onReversedChanged: heldOrder = null
  onChangeModeChanged: heldOrder = null
  onListNameChanged: { heldOrder = null; Qt.callLater(askOvernight) }
  onListsHeldChanged: heldOrder = null

  // ---- Surfaces, preview & mutations

  property var openSurfaces: []
  property bool opening: false
  property var drawing: []
  function surfaceShown(surface, open) {
    var next = openSurfaces.filter(function(s) { return s !== surface }).concat(open ? [surface] : [])
    if (next.length === openSurfaces.length) return
    if (open) { bootChartKey = ""; bootFeaturedSymbol = "" }
    openSurfaces = next
    if (engine) engine.setOpen(openSurfaces.length > 0)
    if (!open) {
      sights = sights.filter(function(s) { return s.surface !== surface })
      if (sights.length === 0) sightsList = ""
      drawingIn(surface, false)
      if (openSurfaces.length === 0) listsFile.flush()
    }
    if (open && Settings.normalizeOrder(order) === "pct") heldOrder = view.shown
    if (open && !opening) {
      opening = true
      Qt.callLater(function() { opening = false; askDue(); if (engine) engine.sendWaiting(); askOvernight() })
    }
    syncEngineContext()
    tick(); showHistory(false)
    if (!open) { askOvernight(); askDue() }
    Qt.callLater(releaseOrder)
  }
  function drawingIn(surface, running) {
    var next = drawing.filter(function(s) { return s !== surface }).concat(running && openSurfaces.indexOf(surface) >= 0 ? [surface] : [])
    if (next.length !== drawing.length) {
      drawing = next
      if (engine) engine.setHolding(drawing.length > 0)
    }
  }

  property string previewSymbol: ""
  property var previewSurface: null
  property bool previewRests: false
  readonly property bool previewShown: previewRests && openSurfaces.indexOf(previewSurface) >= 0
  property var previewResult: null
  signal previewTaken(var surface)
  function preview(surface, symbol, result) {
    var s = String(symbol || "").trim().toUpperCase()
    if ((!s && surface !== previewSurface) || (s === previewSymbol && surface === previewSurface)) return
    var before = previewSurface
    previewRests = false; previewSurface = s ? surface : null; previewSymbol = s
    previewResult = s && result && String(result.symbol || "").toUpperCase() === s ? result : null
    if (s) previewRest.restart(); else previewRest.stop()
    if (engine) engine.setPreview(previewSymbol, false)
    showHistory(false)
    if (before && before !== previewSurface && s) previewTaken(before)
  }
  Timer { id: previewRest; interval: 250; onTriggered: { root.previewRests = true; root.syncPreviewEngine(); root.showHistory(false) } }
  function syncPreviewEngine() {
    if (!engine) return
    engine.setPreview(previewSymbol, previewRests && previewSymbol !== "" && allSymbols.indexOf(previewSymbol) < 0)
  }
  onPreviewShownChanged: if (previewShown) { syncPreviewEngine(); if (engine) engine.sendWaiting(); askOvernight() }

  function feature(symbol, settles) {
    var s = String(symbol || "").toUpperCase()
    if (allSymbols.indexOf(s) < 0) return
    featuredTaken = null; persist({ featured: s }, settles)
  }
  function featureStep(delta) {
    if (shown.length === 0) return
    var at = shown.indexOf(featuredSymbol)
    feature(at < 0 ? shown[delta > 0 ? 0 : shown.length - 1] : shown[(at + delta + shown.length) % shown.length], true)
  }
  function summon(symbol, r) {
    var values = {}, s = String(symbol || "").toUpperCase()
    if (s && allSymbols.indexOf(s) >= 0) { values.featured = s; featuredTaken = null }
    if (History.historyRanges().indexOf(r) >= 0) values.range = r
    if (Object.keys(values).length) persist(values)
  }
  function setRange(value) { if (History.historyRanges().indexOf(value) >= 0) persist({ range: value }, true) }
  // `aside`: a stock added while filling a new watchlist, which leaves the
  // one on show, and so the bar's, as it is.
  function addSymbol(symbol, aside) {
    var s = String(symbol || "").trim().toUpperCase()
    // Promote an ephemeral preview Listing in place before adding to allSymbols.
    if (s && s === previewSymbol && engine) engine.promoteSymbol(s)
    var hasKnown = s && (!!quoteOf(s) || !!(engine && engine.entryOf(s) && engine.entryOf(s).status === "failed"))
    if (s && allSymbols.indexOf(s) < 0 && arriving.indexOf(s) < 0 && !hasKnown) arriving = arriving.concat([s])
    var previewed = !aside && s !== "" && s === previewSymbol, coming = previewed && arriving.indexOf(s) >= 0
    var taken = featuredTaken
    var before = taken && taken.symbol === view.featured && !quotes[taken.symbol] ? taken.before : view.featured
    if (coming) featuredTaken = { symbol: s, before: before }
    var featureAdded = coming || (previewed && !!quoteOf(s)), list = listName
    save(function(base) {
      var next = Settings.withSymbolAdded(base, s, list)
      return featureAdded ? Settings.withValues(next, { featured: s }) : next
    })
  }
  function removeSymbol(symbol, rowsShown) {
    var list = listName, rows = (rowsShown || shown).slice()
    remove(symbol, function(base) { return Settings.withMembership(base, symbol, list, false, rows) })
  }
  function setMembership(symbol, name, member, rowsShown) {
    var rows = (rowsShown || shown).slice()
    var change = function(base) { return Settings.withMembership(base, symbol, name, member, rows) }
    if (name === "" && !member) remove(symbol, change); else save(change)
  }
  function remove(symbol, change) {
    var before = fileSettings, quote = quotes[symbol] || null, entry = entries[symbol] || null
    inRemoval = true
    try {
      save(change)
      var next = removals.concat([{ symbol: symbol, before: before, left: fileSettings.featured, quote: quote, entry: entry }])
      removals = next.length > 20 ? next.slice(next.length - 20) : next
    } finally {
      inRemoval = false
    }
  }
  function undoRemoval(symbol) {
    if (!lastRemoval || lastRemoval.symbol !== symbol) return
    var r = lastRemoval
    inRemoval = true
    try {
      removals = removals.slice(0, removals.length - 1)
      if (r.quote && engine && !quotes[symbol]) engine.restore(symbol, r.quote, r.entry)
      save(function(base) { return Settings.withRemovalUndone(base, r.before, symbol, r.left) })
    } finally {
      inRemoval = false
    }
    askDue(); if (engine) engine.askQuotes([symbol], wallSecond(), false)
  }
  function setManualOrder(rows) {
    var list = listName, dragged = rows.slice()
    save(function(base) {
      var i = Settings.listIndex(base.lists, list)
      if (list !== "" && i < 0) return base
      var members = i >= 0 ? base.lists[i].symbols : base.symbols
      var next = dragged.filter(function(s) { return members.indexOf(s) >= 0 })
      for (var j = 0; j < members.length; j++)
        if (next.indexOf(members[j]) < 0) next.splice(Math.min(j, next.length), 0, members[j])
      return Settings.withManualOrder(base, next, list)
    })
  }
  function setOrder(ord, rev) { var l = listName; save(function(base) { return Settings.withListOrder(base, ord, l, rev) }) }
  function switchList(name) { persist({ list: name }, true) }
  function createList(name, symbol) {
    var problem = Settings.listNameProblem(name, fileSettings.lists)
    if (problem === "") save(function(base) { return Settings.withListCreated(base, name, symbol) })
    return problem
  }
  function renameList(name, newName) {
    var problem = Settings.renameProblem(fileSettings, name, newName), i = Settings.listIndex(fileSettings.lists, name)
    if (problem !== "" || i < 0) return problem
    var old = fileSettings.lists[i].name, next = Settings.listName(newName)
    if (old !== next) keyList(next, listKey(old))
    save(function(base) { return Settings.withListRenamed(base, name, newName) })
    if (old !== next) keyList(old, "#" + (++listKeyCount))
    return problem
  }
  function moveList(name, delta) { save(function(base) { return Settings.withListMoved(base, name, delta) }) }
  function deleteList(name) {
    var i = Settings.listIndex(fileSettings.lists, name)
    if (i < 0) return
    var old = fileSettings.lists[i].name
    save(function(base) { return Settings.withListDeleted(base, name) })
    keyList(old, "#" + (++listKeyCount))
  }

  // ---- Storage & calendars

  Storage {
    id: listsFile
    pluginId: root.pluginId
    onStarted: {
      root.ensureEngine().setSymbols(root.allSymbols)
      quotesCache.seed()
    }
    onSaveChecked: function(saved) { root.saveChecked(saved) }
  }
  readonly property var fileSettings: listsFile.fileSettings
  readonly property bool ready: listsFile.ready
  readonly property bool engineReady: listsFile.ready && quotesCache.seeded
  readonly property bool listsUnreadable: listsFile.unreadable
  readonly property bool editsUnsaved: listsFile.editsUnsaved
  readonly property bool saveFailed: listsFile.saveFailed
  readonly property bool saving: listsFile.saving
  signal saveChecked(bool saved)
  function persist(values, settles) { listsFile.persist(values, settles) }
  function save(change) { listsFile.save(change) }
  function flushSave() { listsFile.flush() }
  function saveAgain() { listsFile.saveAgain() }

  FileView { id: calendarFile; path: Qt.resolvedUrl("calendars.json"); blockLoading: true; printErrors: false }
  readonly property var calendars: { try { return JSON.parse(calendarFile.text()) } catch (e) { return null } }
  readonly property var centExchanges: Calendar.centExchanges(calendars)
  onCalendarsChanged: if (engine) engine.setCalendars(calendars, centExchanges)

  // ---- Pooled Timer scheduler

  property bool tearingDown: false
  property var timerPool: []
  property var activeHttpProcs: []
  property var queuedHttpRuns: []
  readonly property int maxHttpProcs: 6
  Item { id: timerHost }
  Component { id: timerComp; Timer {} }
  Component {
    id: httpProcComp
    Process {
      id: httpProc
      property int urlCount: 0
      property int totalCap: 0
      property string stdinConfig: ""
      property var lineFn: null
      property var exitFn: null
      command: Commands.curlFetch(httpProc.urlCount, httpProc.totalCap)
      stdinEnabled: true
      stdout: SplitParser {
        splitMarker: "\n"
        onRead: function(line) { if (httpProc.lineFn) httpProc.lineFn(line) }
      }
      onStarted: {
        if (httpProc.stdinConfig !== "") write(httpProc.stdinConfig)
        httpProc.stdinConfig = ""
        stdinEnabled = false
      }
      onRunningChanged: {
        if (!running) {
          httpProc.stdinConfig = ""
          var done = httpProc.exitFn
          httpProc.lineFn = null
          httpProc.exitFn = null
          if (done) done()
        }
      }
    }
  }
  function drainHttpQueue() {
    while (!tearingDown && activeHttpProcs.length < maxHttpProcs && queuedHttpRuns.length > 0) {
      var job = queuedHttpRuns.shift()
      if (!job.cancelled) job.start()
    }
  }
  function runHttpBatch(spec) {
    if (tearingDown) return { stop: function() {} }
    var job = { proc: null, cancelled: false, start: null }
    job.start = function() {
      if (tearingDown || job.cancelled) { root.drainHttpQueue(); return }
      var p = httpProcComp.createObject(timerHost, {
        urlCount: spec.urlCount,
        totalCap: spec.totalCap,
        stdinConfig: spec.stdin,
        lineFn: spec.onLine
      })
      job.proc = p
      activeHttpProcs.push(p)
      p.exitFn = function() {
        var idx = activeHttpProcs.indexOf(p)
        if (idx >= 0) activeHttpProcs.splice(idx, 1)
        job.proc = null
        Qt.callLater(function() { p.destroy() })
        root.drainHttpQueue()
        if (!root.tearingDown && !job.cancelled && spec.onExit) spec.onExit()
      }
      p.running = true
    }
    if (activeHttpProcs.length < maxHttpProcs) job.start()
    else queuedHttpRuns.push(job)
    return {
      stop: function() {
        if (job.cancelled) return
        job.cancelled = true
        var qIdx = queuedHttpRuns.indexOf(job)
        if (qIdx >= 0) queuedHttpRuns.splice(qIdx, 1)
        if (job.proc) {
          var p = job.proc
          job.proc = null
          var aIdx = activeHttpProcs.indexOf(p)
          if (aIdx >= 0) activeHttpProcs.splice(aIdx, 1)
          p.lineFn = null
          p.exitFn = null
          p.stdinConfig = ""
          p.running = false
          Qt.callLater(function() { p.destroy() })
          root.drainHttpQueue()
        }
      }
    }
  }
  function scheduleAfter(ms, fn) {
    if (tearingDown) return function() {}
    var t = timerPool.length > 0 ? timerPool.pop() : timerComp.createObject(timerHost)
    var active = true, handler = null
    handler = function() {
      t.triggered.disconnect(handler)
      if (!active) return
      active = false
      if (!tearingDown && timerPool.length < 32) timerPool.push(t); else t.destroy()
      if (!tearingDown) fn()
    }
    t.interval = Math.max(0, ms); t.repeat = false; t.triggered.connect(handler); t.start()
    return function() {
      if (!active) return
      active = false; t.stop(); t.triggered.disconnect(handler)
      if (!tearingDown && timerPool.length < 32) timerPool.push(t); else t.destroy()
    }
  }
  function feedHost() {
    return { now: function() { return root.wallSecond() }, nowMs: function() { return Date.now() },
      after: root.scheduleAfter, batchTransport: root.runHttpBatch, warn: function(m) { console.warn(m) } }
  }

  // ---- Engine context sync

  // One-shot cold-boot warm for the panel's initial featured chart when a bar
  // pill is visible, paced behind initial quotes so boot starts with a single
  // Yahoo quote batch while the first click still opens with its chart drawn.
  property string bootChartKey: ""
  property string bootFeaturedSymbol: ""
  property bool bootQuotesLanded: false
  function warmHistoryWanted() {
    return engineReady && bootQuotesLanded && openSurfaces.length === 0 && pillInBar
      && bootChartKey !== "" && view.featured + "|" + view.range === bootChartKey
      && view.range !== "1D" && !historyEntries[History.historyKey(view.featured, view.range)]
  }
  function warmOvernightSymbol() {
    return engineReady && openSurfaces.length === 0 && pillInBar
      && bootFeaturedSymbol !== "" && view.featured === bootFeaturedSymbol && bootFeaturedSymbol !== barSymbol
      && !overnightEntries[bootFeaturedSymbol] ? bootFeaturedSymbol : ""
  }
  function warmFeatured() {
    return openSurfaces.length === 0 && pillInBar && bootFeaturedSymbol !== "" && view.featured === bootFeaturedSymbol
      && allSymbols.indexOf(bootFeaturedSymbol) >= 0 && (!quotes[bootFeaturedSymbol] || quotes[bootFeaturedSymbol].closesOnly)
      ? [bootFeaturedSymbol] : []
  }

  function chartedOnShow() { return openSurfaces.length > 0 ? [view.featured].concat(previewShown ? [previewSymbol] : []) : [] }
  readonly property var fundamentalsWanted: {
    if (openSurfaces.length === 0) return []
    var pqs = previewSymbol && previewQuote ? ({ [previewSymbol]: previewQuote }) : ({})
    return Asks.fundamentalsWanted(chartedOnShow(), rowsInSight().filter(function(s) { return settledRows.indexOf(s) >= 0 }), quotes, pqs)
  }
  // Once the turn is over, so an open asks for its chart and rows together.
  onFundamentalsWantedChanged: Qt.callLater(wantFundamentals)
  function wantFundamentals() { if (engine) engine.setFundamentalsWanted(fundamentalsWanted, chartedOnShow()) }

  readonly property bool releaseWanted: engineReady && fileSettings.updateCheck && updatable
  onReleaseWantedChanged: if (engine) engine.setReleaseReady(releaseWanted)

  function syncWatched() {
    if (!engine) return []
    var open = openSurfaces.length > 0, featured = pillInBar ? barSymbol : view.featured
    var w = Asks.watchedSymbols(allSymbols, pillInBar ? featured : "", open)
    if (w.join(",") !== watched.join(",")) {
      watched = w
      engine.setWatched(w)
    }
    return w
  }

  function syncVisible() {
    if (!engine) return
    engine.setVisible(withPill(chartsOnShow().concat(rowsInSight())))
  }

  function syncEngineContext() {
    if (!engine) return
    syncWatched()
    engine.setFeatured(openSurfaces.length ? view.featured : barSymbol)
    engine.setBarSymbol(barSymbol)
    engine.setCharted(withPill(chartedOnShow().concat(warmFeatured()).filter(function(s) { return allSymbols.indexOf(s) >= 0 })))
    syncVisible()
    engine.setHistoryInUse(chartsInUse)
  }

  function logVisibleFills() {
    if (!engine || (!openSurfaces.length && !pillInBar)) return
    var vis = withPill(chartsOnShow().concat(rowsInSight()))
    if (vis.length > 0) engine.sayFills(vis)
  }

  // ---- Bar pill, scheduling & refresh

  function withPill(syms) { return pillInBar && barSymbol && syms.indexOf(barSymbol) < 0 ? syms.concat([barSymbol]) : syms }
  property var pills: []
  property var pillLines: []
  function pillShown(pill, shown, wantsLine) {
    pills = pills.filter(function(p) { return p !== pill }).concat(shown ? [pill] : [])
    pillLines = pillLines.filter(function(p) { return p !== pill }).concat(shown && wantsLine ? [pill] : [])
  }
  readonly property bool pillInBar: pills.length > 0
  readonly property bool pillWantsLine: pillLines.length > 0
  readonly property var barLine: {
    if (!pillWantsLine || !barSymbol) return null
    return lineFor(barSymbol, dayClock)
  }
  onBarSymbolChanged: {
    syncEngineContext()
    if (pillInBar) { askDue(); askOvernight(); armClockSoon() }
  }
  onPillInBarChanged: { syncEngineContext(); askDue(); askOvernight(); showHistory(false); armClockSoon() }
  onSoundsOnChanged: armClockSoon()

  property var watched: []
  property int dueAt: 0
  property int askedMinute: -1
  function askDue() {
    if (!engineReady || !engine) return
    var t = wallSecond(); askedMinute = Math.floor(t / 60)
    var featured = pillInBar ? barSymbol : view.featured
    var w = syncWatched()
    var asks = Asks.quotesDue(w, entries, engine.snapshot().asked, quotes, chartedOnShow(), featured, t, refreshIntervalSec, Asks.calendarsAt(calendars, t))
    dueAt = asks.next
    if (asks.due.length > 0) engine.askQuotes(asks.due, t, false)
  }
  onPreviewRestsChanged: if (previewRests && allSymbols.indexOf(previewSymbol) >= 0) askDue()
  onRefreshIntervalSecChanged: askDue()

  property int lastTradeDueAt: 0
  property int overnightDueAt: 0
  onLastTradeDueAtChanged: armClockSoon()
  onOvernightDueAtChanged: armClockSoon()
  function robinhoodAsking() {
    var p = previewSymbol
    var pq = previewQuote || previewResult
    return {
      open: openSurfaces.length > 0, pill: pillInBar, featured: openSurfaces.length ? view.featured : barSymbol,
      warm: warmOvernightSymbol(),
      quoteEntries: entries, quotes: quotes, yahooHole: yahooHole,
      overnightSymbols: overnightSymbols, listSymbols: withPill(view.rows), allSymbols: allSymbols,
      inSight: withPill(rowsInSight()), preview: p, previewShown: previewShown, previewQuote: pq,
      listDates: listDateEntries, nights: overnightEntries, lastTrades: lastTradeEntries,
      probe: robinhoodGate.paused && !robinhoodGate.loneOut && now >= robinhoodGate.pausedUntil,
      interval: refreshIntervalSec, now: now, calendars: calendars
    }
  }
  function overnightWanted() { var a = robinhoodAsking(); return !!Asks.overnightAsks(a) || Asks.lastTradeAsks(a, []).length > 0 }
  function askOvernight() {
    if (!engineReady || !engine || opening) return
    var a = robinhoodAsking(), asks = Asks.overnightAsks(a)
    var lt = Asks.lastTradeAsks(a, asks && !overnightBusy ? asks.trades : [])
    lastTradeDueAt = Asks.lastTradeNext(a); overnightDueAt = Asks.overnightNext(a)
    if ((!asks && lt.length === 0) || !screensClear()) return
    if (openSurfaces.length === 0 && (listDateBusy || overnightBusy || lastTradeBusy)) return
    if (robinhoodGate.loneOut) return
    if (asks) {
      engine.fetchListDates(asks.listDates, now)
      if (robinhoodGate.loneOut) return
      engine.fetchOvernight(asks.trades, now)
      if (robinhoodGate.loneOut) return
    }
    engine.fetchLastTrade(lt, now)
  }
  onOvernightSymbolsChanged: askOvernight()

  property string chartOnShow: ""
  onViewChanged: {
    syncEngineContext()
    var chart = view.featured + "|" + view.range
    if (chart === chartOnShow) return
    var prev = chartOnShow !== "" ? chartOnShow.split("|") : ["", ""]
    var featuredChanged = chartOnShow === "" || prev[0] !== view.featured
    if (chartOnShow !== "" && prev[1] !== view.range) aheadMissed = ({})
    chartOnShow = chart
    if (featuredTaken && view.featured !== featuredTaken.symbol) featuredTaken = null
    showHistory(false)
    if (featuredChanged && openSurfaces.length) { askDue(); askOvernight() }
    if (featuredChanged && soundsOn) armClockSoon()
  }

  function answersLanded() {
    var before = now
    tick()
    // When `tick()` advanced `now`, `onNowChanged` already ran `askOvernight()`
    // and checked `askDue()`. Only run them here if `now` stayed on the same second.
    if (now === before) {
      askDue()
      askOvernight()
    } else if (!opening) {
      askDue()
    }
  }
  onAllSymbolsChanged: {
    if (engine) engine.setSymbols(allSymbols)
    askDue()
    settleArrivals()
    Qt.callLater(forgetLeft)
  }
  onPreviewSymbolChanged: Qt.callLater(forgetLeft)
  onLastRemovalChanged: Qt.callLater(forgetLeft)

  function forgetLeft() {
    var removed = lastRemoval ? lastRemoval.symbol : ""
    var keep = function(s) {
      return allSymbols.indexOf(s) >= 0 || s === previewSymbol || removals.some(function(r) { return r.symbol === s })
    }
    var missed = Object.keys(aheadMissed).filter(function(k) { return keep(k.split("|")[0]) })
    if (missed.length < Object.keys(aheadMissed).length) {
      var still = {}; missed.forEach(function(k) { still[k] = true }); aheadMissed = still
    }
    if (engine) engine.forgetLeft(removed, wallSecond(), refreshIntervalSec)
  }

  property bool refreshOwed: false
  function refresh() {
    if (!engineReady || !engine) return
    engine.gates.yahoo.retryNow(); engine.gates.robinhood.retryNow()
    var t = wallSecond()
    engine.askQuotes(Asks.refreshQuotes(watched, entries, t), t, true)
    engine.retryFundamentals()
    if (!screensClear()) { refreshOwed = true; return }
    refreshRest()
  }
  function refreshRest() {
    if (!engine) return
    var t = wallSecond()
    showHistory(true)
    var trades = Asks.refreshTrades(withPill(chartsOnShow()), overnightSymbols, overnightAskedAt, t, rowsInSight(), overnightEntries)
    if (trades.length > 0 && !robinhoodGate.loneOut) engine.fetchOvernight(trades, t)
    if (robinhoodGate.loneOut) return
    var lte = lastTradeEntries
    var lt = Asks.lastTradeListings(robinhoodAsking()).filter(function(s) { return !lte[s] || lte[s].status === "failed" || t - lte[s].at > Asks.REFRESH_AGAIN })
    if (lt.length > 0) engine.fetchLastTrade(lt, t)
  }

  readonly property bool refreshing: {
    var job = historyJob
    return userOut || (!!job && !job.ahead && historyAttempts > 0 && job.charts[0].key in historyOwed
      && historyEntries[job.charts[0].key] === historyOwed[job.charts[0].key])
  }
  property var historyOwed: ({})
  function showHistory(force) {
    if (!engineReady || !engine) return
    var charts = historyCharts()
    if (charts.length === 0) { historyOwed = ({}); engine.clearHistory(); return }
    var r = view.range
    if (force) historyOwed = Asks.historyOwing(charts, r, historyEntries, wallSecond())
    var next = Asks.nextHistory(charts, r, historyEntries, historyOwed) || { symbol: charts[charts.length - 1], force: false }
    engine.requestHistory(next.symbol, r, next.force)
  }
  readonly property string historyRequest: historyWanted && !historyWanted.ahead ? historyWanted.charts[0].key : ""
  function retryHistory(symbol) {
    if (!engine) return
    engine.gates.yahoo.retryNow()
    engine.requestHistory(symbol, view.range, true)
  }
  function refreshRange() {
    if (!engineReady || !engine || historyBusy) return
    var pqs = previewSymbol && previewQuote ? ({ [previewSymbol]: previewQuote }) : ({})
    var stale = Asks.staleHistory(historyCharts(), view.range, historyEntries, quotes, pqs, wallSecond(), calendars)
    if (stale !== "" && screensClear()) engine.requestHistory(stale, view.range, false)
  }
  function chartsOnShow() { return Asks.chartsOnShow(openSurfaces, view.featured, previewSymbol, previewSurface, previewShown) }
  function historyCharts() {
    var shown = Asks.historyCharts(chartsOnShow(), view.range)
    return shown.length > 0 ? shown : (warmHistoryWanted() ? [view.featured] : [])
  }

  property var sights: []
  property string sightsList: ""
  property var aheadMissed: ({})
  function rowsSeen(surface, syms) {
    var prev = null, others = []
    for (var i = 0; i < sights.length; i++) {
      if (sights[i].surface === surface) prev = sights[i].symbols; else others.push(sights[i])
    }
    var next = syms.length ? others.concat([{ surface: surface, symbols: syms }]) : others
    if (next.length === 0 && sights.length === 0) return
    var same = !!prev && prev.length === syms.length && prev.every(function(s, idx) { return s === syms[idx] })
    var switched = syms.length > 0 && sightsList !== listName
    if (same && !switched) return
    var first = sights.length === 0 && next.length > 0
    if (syms.length > 0) sightsList = listName; else if (next.length === 0) sightsList = ""
    sights = next
    if (engine) {
      syncVisible()
      engine.setHistoryInUse(chartsInUse)
    }
    if (first || switched) askOvernight()
    if (next.length > 0) aheadDebounce.restart(); else aheadDebounce.stop()
    if (first || next.length === 0) settleRows(); else rowsSettle.restart()
  }
  Timer { id: aheadDebounce; interval: 150; onTriggered: { root.askOvernight(); root.fetchAhead() } }
  // The rows in sight once a scroll stops on them, whose once-a-day figures
  // are asked for together. An open's first rows need no wait.
  property var settledRows: []
  Timer { id: rowsSettle; interval: 150; onTriggered: root.settleRows() }
  function settleRows() { rowsSettle.stop(); settledRows = rowsInSight() }
  function rowsInSight() { var out = []; sights.forEach(function(s) { out = out.concat(s.symbols) }); return out }
  function aheadRows() { return Asks.aheadRows(openSurfaces.length > 0, view.range, historyCharts(), sights, engine ? engine.historyKeep : 40) }
  readonly property var chartsInUse: {
    var base = historyCharts().concat(aheadRows())
    if (base.length === 0 && pillInBar && view.featured !== "" && view.range !== "1D") base = [view.featured]
    return base.map(function(s) { return History.historyKey(s, view.range) })
  }
  function fetchAhead() {
    aheadDebounce.stop()
    if (!engineReady || !engine || historyBusy || screensOff || !engine.gates.yahoo.spare()) return
    var charts = Asks.aheadCharts(aheadRows(), view.range, historyEntries, aheadMissed)
    if (charts.length === 0 || !screensClear()) return
    engine.requestHistoryAhead(charts, view.range)
  }

  // ---- Saved quote cache (waits for both listsFile.ready and quotesCache.seeded)

  Storage.QuotesCache {
    id: quotesCache
    pluginId: root.pluginId
    engine: root.engine
    clock: root
    listsReady: root.ready
    opening: root.opening
    answering: !root.yahooGate.paused && !root.screensOff
  }
  readonly property alias files: quotesCache
  readonly property bool seeded: quotesCache.seeded
  onEngineReadyChanged: {
    if (!engineReady) return
    ensureEngine()
    if (openSurfaces.length === 0) {
      bootFeaturedSymbol = view.featured
      bootChartKey = view.featured !== "" && view.range !== "1D" ? view.featured + "|" + view.range : ""
    } else {
      bootQuotesLanded = true
    }
    syncEngineContext()
    wantFundamentals()
    askDue()
    engine.setReady(true)
    engine.setReleaseReady(releaseWanted)
    askOvernight()
    showHistory(false)
    armClockSoon()
  }

  // ---- Screens, clock & network wake

  property var screens: null
  readonly property bool screensOff: !!screens && screens.screensOff
  property real screensAnsweredMs: 0
  function screensClear() {
    if (!screens) return true
    if (screensOff) return false
    if (Date.now() - screensAnsweredMs < 1000) return true
    return !screens.askScreens()
  }
  Connections { target: root.screens; function onScreensAnswered() { Qt.callLater(root.screensAnswered) } }
  signal screensReady()
  function screensAnswered() {
    screensAnsweredMs = Date.now()
    if (screensOff) return
    if (engine) engine.sendWaiting()
    screensReady(); askOvernight()
    if (refreshOwed) { refreshOwed = false; refreshRest() }
    refreshRange(); fetchAhead()
  }

  property var wallClock: null
  function wallSecond() { return wallClock ? wallClock() : Math.floor(Date.now() / 1000) }
  property int now: wallSecond()

  function bellWindowEndAt(t) {
    if (openSurfaces.length === 0) return 0
    var sym = view.featured, q = sym ? quotes[sym] : null
    if (!q || q.crypto) return 0
    var atNight = nightSymbols.indexOf(sym) >= 0
    return Overnight.marketAsleep(q, atNight, t, calendars) !== Overnight.marketAsleep(q, atNight, t - 5, calendars) ? t + 5 : 0
  }
  function newestStaleAt(syms, t) {
    var at = 0
    for (var i = 0; i < syms.length; i++) {
      var sym = syms[i], nt = newestTrades[sym]
      if (!nt && sym === previewSymbol && previewQuote)
        nt = Chart.newestTradeOf(sym, previewQuote, nights, calendars)
      if (!nt || nt.phase !== "overnight" || nt.t === null || nt.t === undefined) continue
      var stamp = nt.t + Overnight.OVERNIGHT_AS_OF + 1
      var due = stamp > t ? stamp : nt.t + Overnight.OVERNIGHT_STALE + 1
      if (due > t && (!at || due < at)) at = due
    }
    return at
  }
  function tick() { now = wallSecond(); armClockSoon() }
  property bool clockPending: false
  function armClockSoon() {
    if (clockPending) return
    clockPending = true
    Qt.callLater(function() { if (!root.clockPending) return; root.clockPending = false; root.armClock() })
  }
  function armClock() {
    clockPending = false
    if (!engineReady) return
    var open = openSurfaces.length > 0
    if (screensOff || (!open && !pillInBar && !soundsOn)) { clock.stop(); return }
    var visible = Array.from(new Set(withPill(chartsOnShow().concat(rowsInSight()))))
    var nowMs = wallClock ? wallSecond() * 1000 : Date.now()
    var deadlines = Asks.clockDeadlines({
      open: open, now: now, dueAt: dueAt, lastTradeDueAt: lastTradeDueAt, overnightDueAt: overnightDueAt,
      gates: [yahooGate, robinhoodGate, githubGate], owed: owed, quotes: quotes, visible: visible,
      newestStaleAt: newestStaleAt(visible, now), bellWindowEndAt: bellWindowEndAt(now),
      soundsOn: soundsOn, featured: bellSymbol, calendars: calendars
    })
    var waitMs = Asks.clockWait(open, nowMs, now, deadlines)
    if (waitMs <= 0) { clock.stop(); return }
    clock.interval = waitMs
    clock.restart()
  }
  onDueAtChanged: armClockSoon()
  onOwedChanged: armClockSoon()
  onNewestTradesChanged: armClockSoon()
  Timer { id: clock; onTriggered: { root.tick(); root.fetchAhead() } }

  property int prunedMinute: -1
  onNowChanged: {
    if (!engine) return
    engine.clearExpiredBudgets(now)
    engine.sendWaiting()
    engine.tickFundamentals()
    stepDayClock()
    askOvernight()
    if (!opening && ((dueAt > 0 && now >= dueAt) || (openSurfaces.length > 0 && Math.floor(now / 60) !== askedMinute))) askDue()
    if (Math.floor(now / 60) !== prunedMinute) { prunedMinute = Math.floor(now / 60); forgetLeft(); refreshRange() }
    if (refreshOwed && screensClear()) { refreshOwed = false; refreshRest() }
    quotesCache.flush()
  }

  function resync() {
    if (!engineReady) return
    tick(); stepDayClock(); askDue(); askOvernight(); refreshRange(); armClockSoon()
  }
  function networkOnline() {
    if (!engineReady || !engine) return
    var cleared = engine.retryOfflineGates()
    if (cleared.yahoo || cleared.robinhood || openSurfaces.length > 0 || pillInBar) {
      tick(); askDue(); engine.sendWaiting(); askOvernight()
      showHistory(false); engine.retryFundamentals(); engine.askReleaseAgain()
      if (cleared.yahoo) yahooBack()
    }
  }

  property var netProbe: null
  function attachNetworking() {
    try {
      var probe = Qt.createQmlObject(
        'import QtQuick; import Quickshell.Networking; QtObject {'
        + ' readonly property bool full: Networking.connectivity === NetworkConnectivity.Full;'
        + ' signal online(); onFullChanged: if (full) online() }', root, "netProbe")
      if (probe) { netProbe = probe; netProbe.online.connect(networkOnline) }
    } catch (e) {}
  }

  property int dayClock: 0
  property int viewDayClock: 0
  function stepDayClock() {
    if (screensOff) return
    var at = now - now % 300
    if (at !== dayClock) dayClock = at
    if ((openSurfaces.length > 0 || viewDayClock === 0) && viewDayClock !== dayClock) viewDayClock = dayClock
  }
  onScreensOffChanged: {
    stepDayClock()
    if (screensOff) {
      clock.stop()
      if (engine) engine.pauseForScreens()
    } else {
      tick()
      Qt.callLater(screensAnswered)
    }
  }
  onOpenSurfacesChanged: { stepDayClock(); armClockSoon() }
  Component.onCompleted: { ensureEngine(); stepDayClock(); attachNetworking() }
  Component.onDestruction: {
    tearingDown = true
    queuedHttpRuns = []
    var running = activeHttpProcs.slice()
    activeHttpProcs = []
    for (var i = 0; i < running.length; i++) {
      running[i].lineFn = null
      running[i].exitFn = null
      running[i].stdinConfig = ""
      running[i].running = false
    }
    if (engine) { engine.destroy(); engine = null }
  }
}
