import QtQuick
import Quickshell.Io
import "Asks.js" as Asks
import "Calendar.js" as Calendar
import "Chart.js" as Chart
import "Feeds.js" as Feeds
import "History.js" as History
import "Layout.js" as Layout
import "Market.js" as Market
import "Overnight.js" as Overnight
import "Settings.js" as Settings

// Shared data and scheduling service for BarWidget, Panel, and App:
// watchlists, storage, Yahoo/Robinhood/GitHub feeds, overnight join, clock,
// and screen/network wake hooks.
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
  property var lastRemoval: null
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
    lastRemoval = null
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
  function answered(sym) { return !!feed.quotes[sym] || !!(feed.entries[sym] && feed.entries[sym].status === "failed") }
  function settleArrivals() {
    var still = arriving.filter(function(s) { return allSymbols.indexOf(s) >= 0 && !answered(s) })
    if (still.length !== arriving.length) arriving = still
    var taken = featuredTaken
    if (!taken || still.indexOf(taken.symbol) >= 0) return
    featuredTaken = null
    if (view.featured === taken.symbol && !feed.quotes[taken.symbol]) feature(taken.before)
  }

  // ---- View snapshots & chart caching

  readonly property var featuredSnapCache: ({ prev: null, key: null })
  readonly property var featuredSnap: {
    var all = fileSettings.symbols
    var named = String(fileSettings.featured || "").toUpperCase()
    var featured = all.indexOf(named) >= 0 ? named : (all[0] || "")
    var r = fileSettings.range
    var q = feed.quotes[featured] || null
    var entry = q ? null : (feed.entries[featured] || null)
    var hist = r === "1D" ? null : (historyFeed.entries[History.historyKey(featured, r)] || null)
    var night = nights ? (nights[featured] || null) : null
    var lt = r !== "1D" && !night && lastTradeFeed.entries ? (lastTradeFeed.entries[featured] || null) : null
    var prev = featuredSnapCache.prev
    var k = featuredSnapCache.key
    if (prev && k && k.featured === featured && k.range === r && k.q === q && k.entry === entry
        && k.hist === hist && k.night === night && k.lt === lt && k.dayClock === viewDayClock && k.cals === calendars)
      return prev
    var chart = chartOf(featured, r, feed)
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
      shown: Layout.shownOrder(heldOrder, Layout.sortedSymbols(rows, feed.quotes, ord, rev,
        ord === "pct" ? newestTrades : null, fileSettings.changeMode)),
      allSymbols: all, chart: featuredSnap.chart
    }
  }
  readonly property var listKeysList: lists.map(function(l) { return listKey(l.name) })
  readonly property var surfaceState: ({
    quotes: quotes, entries: entries, newestTrades: newestTrades, nights: nights, nightFailed: nightFailed,
    previewEntries: previewEntries, fundamentals: fundamentals, lists: lists, listKeys: listKeysList,
    members: symbols, arriving: arriving, removal: lastRemoval, changeMode: changeMode, retro: retro,
    soundsOn: soundsOn, owed: owed, asking: asking, refreshing: refreshing, listsUnreadable: listsUnreadable,
    saveFailed: saveFailed, editsUnsaved: editsUnsaved, yahooPause: yahooGateObj.pause, yahooPausedUntil: yahooGateObj.pausedUntil
  })
  readonly property var previewView: {
    var sym = previewSymbol
    if (!sym) return view
    var own = !!previewFeed.quotes[sym] || !!previewFeed.entries[sym]
    return Object.assign({}, view, { featured: sym, chart: chartOf(sym, view.range, own ? previewFeed : feed) })
  }
  readonly property string featuredSymbol: view.featured
  readonly property string pinned: fileSettings.pinned
  readonly property string barSymbol: view.barSymbol
  readonly property var shown: view.shown

  function chartOf(symbol, r, qf) {
    var qs = qf.quotes
    var lt = r !== "1D" && (!nights || !nights[symbol]) ? lastTradeFeed.entries : null
    return keptDay(symbol, Chart.viewChart(symbol, r, qs, qs[symbol] ? ({}) : qf.entries,
      r === "1D" ? ({}) : historyFeed.entries, nights, calendars, viewDayClock, lt), nights, lt)
  }

  readonly property var builtDays: ({})
  function dayKey(sym, chart, ns, lts) {
    var night = chart.tradesAtNight ? ns[sym] : null
    var lt = !night && chart.tradesAtNight && lts && lts[sym] ? lts[sym].trade : null
    return { quote: chart.quote, bars: night ? night.bars : null, through: night ? night.through : null, lastTrade: lt,
      start: chart.day.axis ? chart.day.axis.start : null, end: chart.day.axis ? chart.day.axis.end : null,
      tonight: chart.day.tonight !== undefined ? chart.day.tonight : null,
      litFrom: chart.day.litFrom !== undefined ? chart.day.litFrom : null }
  }
  function keptDay(sym, chart, ns, lts) {
    if (!chart || !chart.quote || chart.day === chart.quote) return chart
    var made = dayKey(sym, chart, ns, lts), built = builtDays[sym]
    if (built && built.quote === made.quote && built.bars === made.bars && built.through === made.through
        && built.lastTrade === made.lastTrade && built.start === made.start && built.end === made.end
        && built.tonight === made.tonight && built.litFrom === made.litFrom)
      return Object.assign({}, chart, { day: built.day, latest: built.latest })
    return chart
  }
  function keepDay(sym, chart) {
    if (!chart || !chart.quote || chart.day === chart.quote) return
    if (builtDays[sym] && builtDays[sym].day === chart.day) return
    var keys = Object.keys(builtDays)
    if (keys.length >= 24 && !(sym in builtDays)) delete builtDays[keys[0]]
    builtDays[sym] = Object.assign(dayKey(sym, chart, nights, lastTradeFeed.entries), { day: chart.day, latest: chart.latest })
  }
  onPreviewViewChanged: keepDay(previewView.featured, previewView.chart)

  // ---- Newest trade & deferred boot seed

  property var newestTrades: ({})
  property var newestFrom: ({})
  function newestEntry(sym, quote, ns, lts) {
    var night = ns[sym], bars = night ? night.bars : null, through = night ? night.through : null
    var trade = !night && lts[sym] ? lts[sym].trade : null, had = newestFrom[sym]
    return had && had.quote === quote && had.bars === bars && had.through === through && had.trade === trade ? had
      : { quote: quote, bars: bars, through: through, trade: trade, newest: Chart.newestTradeOf(sym, quote, ns, calendars, lts) }
  }
  function workOutNewest() {
    var ns = nights, lts = lastTradeFeed.entries, from = {}, out = {}, count = 0, same = true
    for (var i = 0; i < allSymbols.length; i++) {
      var sym = allSymbols[i], q = feed.quotes[sym]
      if (!q) continue
      from[sym] = newestEntry(sym, q, ns, lts)
      if (!from[sym].newest) continue
      out[sym] = from[sym].newest; count++
      same = same && newestTrades[sym] === out[sym]
    }
    newestFrom = from
    if (!same || count !== Object.keys(newestTrades).length) newestTrades = out
  }
  function workOutNewestBar() {
    var sym = barSymbol, q = sym ? feed.quotes[sym] : null
    if (!q) return
    var entry = newestEntry(sym, q, nights, lastTradeFeed.entries)
    newestFrom[sym] = entry
    if (entry.newest && newestTrades[sym] !== entry.newest) {
      var out = Object.assign({}, newestTrades); out[sym] = entry.newest; newestTrades = out
    } else if (!entry.newest && sym in newestTrades) {
      var pruned = Object.assign({}, newestTrades); delete pruned[sym]; newestTrades = pruned
    }
  }

  property bool seedPending: false
  property int seedIndex: 0
  Timer { id: seedSliceTimer; interval: 16; repeat: true; onTriggered: root.stepDeferredSeed() }
  function stepDeferredSeed() {
    if (!seedPending) { seedSliceTimer.stop(); return }
    var until = Date.now() + 3
    while (seedIndex < allSymbols.length && Date.now() < until) {
      var sym = allSymbols[seedIndex++], q = feed.quotes[sym]
      if (q) newestFrom[sym] = newestEntry(sym, q, nights, lastTradeFeed.entries)
    }
    if (seedIndex >= allSymbols.length) finishDeferredSeed()
  }
  function finishDeferredSeed() {
    if (!seedPending) return
    seedPending = false; seedSliceTimer.stop()
    updateOvernightSets(); workOutNewest()
  }
  function syncQuotes(resetIndex) {
    if (seedPending && openSurfaces.length === 0) {
      updateOvernightSets([barSymbol]); workOutNewestBar()
      if (resetIndex) seedIndex = 0
    } else {
      updateOvernightSets(); workOutNewest()
    }
  }
  onNightsChanged: {
    if (seedPending && openSurfaces.length === 0) { workOutNewestBar(); seedIndex = 0 }
    else workOutNewest()
  }

  property var heldOrder: null
  function releaseOrder() {
    if (!heldOrder) return
    var out = feed.landing.length > 0 || overnightFeed.busy || listDateFeed.busy || lastTradeFeed.busy
    var waiting = out || feed.busy || !!overnightWanted()
    if (out || (waiting && !yahooGateObj.paused && !robinhoodGateObj.paused)) return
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
    if (open) finishDeferredSeed()
    openSurfaces = next
    if (!open) {
      sights = sights.filter(function(s) { return s.surface !== surface })
      if (sights.length === 0) sightsList = ""
      drawingIn(surface, false)
      if (openSurfaces.length === 0) listsFile.flush()
    }
    if (open && Settings.normalizeOrder(order) === "pct") heldOrder = view.shown
    if (open && !opening) {
      opening = true
      Qt.callLater(function() { opening = false; askDue(); feed.sendWaiting(); askOvernight() })
    }
    tick(); showHistory(false)
    if (!open) { askOvernight(); askDue() }
    Qt.callLater(releaseOrder)
  }
  function drawingIn(surface, running) {
    var next = drawing.filter(function(s) { return s !== surface }).concat(running && openSurfaces.indexOf(surface) >= 0 ? [surface] : [])
    if (next.length !== drawing.length) drawing = next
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
    showHistory(false)
    if (before && before !== previewSurface && s) previewTaken(before)
  }
  Timer { id: previewRest; interval: 250; onTriggered: { root.previewRests = true; root.showHistory(false) } }
  onPreviewShownChanged: if (previewShown) { previewFeed.sendWaiting(); askOvernight() }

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
  function addSymbol(symbol) {
    var s = String(symbol || "").trim().toUpperCase()
    if (s && s === previewSymbol && previewFeed.entries[s]) feed.restore(s, previewFeed.quotes[s] || null, previewFeed.entries[s])
    if (s && allSymbols.indexOf(s) < 0 && arriving.indexOf(s) < 0 && !answered(s)) arriving = arriving.concat([s])
    var previewed = s !== "" && s === previewSymbol, coming = previewed && arriving.indexOf(s) >= 0
    var taken = featuredTaken
    var before = taken && taken.symbol === view.featured && !feed.quotes[taken.symbol] ? taken.before : view.featured
    if (coming) featuredTaken = { symbol: s, before: before }
    var featureAdded = coming || (previewed && !!feed.quotes[s]), list = listName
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
    var before = fileSettings, quote = feed.quotes[symbol] || null, entry = feed.entries[symbol] || null
    save(change)
    lastRemoval = { symbol: symbol, before: before, left: fileSettings.featured, quote: quote, entry: entry }
  }
  function undoRemoval(symbol) {
    if (!lastRemoval || lastRemoval.symbol !== symbol) return
    var r = lastRemoval; lastRemoval = null
    if (r.quote) feed.restore(symbol, r.quote, r.entry)
    save(function(base) { return Settings.withRemovalUndone(base, r.before, symbol, r.left) })
    askDue(); feed.ask([symbol], wallSecond())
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
    onStarted: quotesCache.seed()
    onSaveChecked: function(saved) { root.saveChecked(saved) }
  }
  readonly property var fileSettings: listsFile.fileSettings
  readonly property bool ready: listsFile.ready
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

  // ---- Pooled Timer scheduler & feeds

  property bool tearingDown: false
  property var timerPool: []
  Item { id: timerHost }
  Component { id: timerComp; Timer {} }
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
      after: root.scheduleAfter, warn: function(m) { console.warn(m) } }
  }
  function createSearchFeed(cfg) {
    return Feeds.createSearchFeed({
      host: feedHost(), gate: yahooGateObj.ensureCore(),
      mayAsk: cfg && cfg.mayAsk, onAsked: cfg && cfg.onAsked, onEnded: cfg && cfg.onEnded, onAnswered: cfg && cfg.onAnswered
    })
  }

  component GateAdapter: QtObject {
    id: g
    required property var owner
    property string host: ""
    property int capacity: 80
    property real perMinute: 40
    property int reserve: 10
    property var gate: ({})
    onGateChanged: if (!syncing && core && gate) core.setState(gate)
    Component.onCompleted: ensureCore()
    property bool syncing: false
    property string pause: ""
    property bool paused: false
    property int pausedUntil: 0
    property bool loneOut: false
    property bool warned: false
    property int silences: 0
    property int pauses: 0
    property int budgetDueAt: 0
    property var core: null
    signal reopened()

    function sync(snap, didReopen) {
      if (g.owner.tearingDown) return
      g.syncing = true
      try {
        g.gate = snap.gate; g.pause = snap.pause; g.paused = snap.paused; g.pausedUntil = snap.pausedUntil
        g.loneOut = snap.loneOut; g.warned = snap.warned; g.silences = snap.silences
        g.pauses = snap.pauses; g.budgetDueAt = snap.budgetDueAt
      } finally { g.syncing = false }
      if (didReopen) g.reopened()
    }
    function ensureCore() {
      if (core) return core
      core = Feeds.createGate({ hostName: g.host, capacity: g.capacity, perMinute: g.perMinute, reserve: g.reserve, host: g.owner.feedHost(), onChange: g.sync })
      g.syncing = true; g.gate = core.state().gate; g.syncing = false
      return core
    }
    function now() { return g.owner.wallSecond() }
    function take(count, bulk) { return ensureCore().take(count, bulk) }
    function spare() { return ensureCore().spare() }
    function report(kinds, retryAfter, sentUnder) { ensureCore().report(kinds, retryAfter, sentUnder) }
    function retryNow() { ensureCore().retryNow() }
    function clearOffline() { return ensureCore().clearOffline() }
    function clearExpiredBudget(t) { if (core) core.clearExpiredBudget(t) }
  }

  component QuoteFeedAdapter: QtObject {
    id: qf
    required property var owner
    property var symbols: []
    property var watched: []
    property string featured: ""
    property var charted: []
    property var reading: null
    property bool holding: false
    property var mayAsk: null
    property var gate: null
    property bool bulk: true
    property var centExchanges: []
    property var calendars: null
    property var listDates: ({})
    property var quotes: ({})
    property var entries: ({})
    property var asked: ({})
    property var owed: ({})
    property var asking: ({})
    property bool userOut: false
    property bool busy: false
    property var firstRun: []
    property var refreshRun: []
    property var landing: []
    property var toJudge: []
    property bool syncing: false
    property var core: null

    function ensureCore() {
      if (core) return core
      core = Feeds.createQuoteFeed({
        host: qf.owner.feedHost(), gate: qf.gate ? qf.gate.ensureCore() : null,
        bulk: qf.bulk, reading: qf.reading, mayAsk: qf.mayAsk,
        onChange: function(ch) {
          if (qf.owner.tearingDown) return
          qf.syncing = true
          try {
            var s = core.state
            if (ch.quotes && qf.quotes !== s.quotes) qf.quotes = s.quotes
            if (ch.entries && qf.entries !== s.entries) qf.entries = s.entries
            if (ch.asked && qf.asked !== s.asked) qf.asked = s.asked
            if (ch.owed && qf.owed !== s.owed) qf.owed = s.owed
            if (ch.asking && qf.asking !== s.asking) qf.asking = s.asking
            qf.firstRun = s.firstRun; qf.refreshRun = s.refreshRun; qf.landing = s.landing; qf.toJudge = s.toJudge
            qf.userOut = core.userOut(); qf.busy = core.busy()
          } finally { qf.syncing = false }
        }
      })
      core.setCalendars(qf.calendars, qf.centExchanges); core.setListDates(qf.listDates)
      core.setFeatured(qf.featured); core.setWatched(qf.watched); core.setHolding(qf.holding)
      if (qf.symbols.length > 0) core.setSymbols(qf.symbols)
      if (qf.charted.length > 0) core.setCharted(qf.charted)
      return core
    }
    Component.onCompleted: ensureCore()
    onSymbolsChanged: if (core) core.setSymbols(symbols)
    onWatchedChanged: if (core) core.setWatched(watched)
    onFeaturedChanged: if (core) core.setFeatured(featured)
    onChartedChanged: if (core) core.setCharted(charted)
    onHoldingChanged: if (core) core.setHolding(holding)
    onCalendarsChanged: if (core) core.setCalendars(calendars, centExchanges)
    onCentExchangesChanged: if (core) core.setCalendars(calendars, centExchanges)
    onListDatesChanged: if (core) core.setListDates(listDates)
    onQuotesChanged: if (!syncing && core && quotes !== core.state.quotes) core.setQuotesDirect(quotes)
    function ask(list, at, user) { ensureCore().ask(list, at, user) }
    function sendWaiting() { ensureCore().sendWaiting() }
    function restore(symbol, quote, entry) { ensureCore().restore(symbol, quote, entry) }
    function seed(saved) { ensureCore().seed(saved) }
    function onHostPaused() { if (core) core.onHostPausedChanged() }
    function destroyCore() { if (core) { core.destroy(); core = null } }
  }

  component BatchFeedAdapter: QtObject {
    id: bf
    required property var owner
    property string mode: "overnight"
    property var gate: null
    property bool holding: false
    property var entries: ({})
    property bool busy: false
    property int askedAt: 0
    property bool syncing: false
    property var core: null

    function ensureCore() {
      if (core) return core
      core = Feeds.createBatchFeed({
        mode: bf.mode, host: bf.owner.feedHost(), gate: bf.gate ? bf.gate.ensureCore() : null,
        onChange: function(ch) {
          if (bf.owner.tearingDown) return
          bf.syncing = true
          try {
            bf.askedAt = core.state.askedAt
            if (ch.entries && bf.entries !== core.state.entries) bf.entries = core.state.entries
            bf.busy = core.busy()
          } finally { bf.syncing = false }
        }
      })
      core.setHolding(bf.holding)
      return core
    }
    onHoldingChanged: if (core) core.setHolding(holding)
    onEntriesChanged: if (!syncing && core && entries !== core.state.entries) core.setEntriesDirect(entries)
    function fetch(symbols, at) { ensureCore().fetch(symbols, at) }
    function retryFailed() { if (core) core.retryFailed() }
    function destroyCore() { if (core) { core.destroy(); core = null } }
  }

  signal yahooBack()
  readonly property alias yahooGate: yahooGateObj
  GateAdapter {
    id: yahooGateObj; owner: root; host: "Yahoo"
    onPausedChanged: { feed.onHostPaused(); previewFeed.onHostPaused(); historyFeed.onGatePaused(); fundamentalsFeed.onGatePaused(); root.releaseOrder() }
    onPausedUntilChanged: root.armClock()
    onBudgetDueAtChanged: root.armClock()
    onReopened: { root.showHistory(false); fundamentalsFeed.retry(); releaseFeed.askAgain(); root.yahooBack() }
  }
  GateAdapter {
    id: robinhoodGateObj; owner: root; host: "Robinhood"; capacity: 40; perMinute: 20
    onPausedChanged: root.releaseOrder()
    onPausedUntilChanged: root.armClock()
    onBudgetDueAtChanged: root.armClock()
    onReopened: { overnightFeed.retryFailed(); lastTradeFeed.retryFailed(); Qt.callLater(root.askOvernight) }
  }
  GateAdapter {
    id: githubGateObj; owner: root; host: "GitHub"
    onPausedUntilChanged: root.armClock()
    onBudgetDueAtChanged: root.armClock()
  }

  QuoteFeedAdapter {
    id: feed; owner: root; gate: yahooGateObj
    symbols: root.ready ? root.allSymbols : []
    watched: root.watched
    featured: root.openSurfaces.length ? root.view.featured : root.barSymbol
    charted: root.withPill(root.chartedOnShow().filter(function(s) { return root.allSymbols.indexOf(s) >= 0 }))
    reading: function() { return Asks.readingOrder(feed.featured, root.sights, root.view.shown, root.allSymbols) }
    holding: root.drawing.length > 0
    mayAsk: function() { return !root.opening && root.screensClear() }
    centExchanges: root.centExchanges; calendars: root.calendars; listDates: listDateFeed.entries
    onBusyChanged: Qt.callLater(root.releaseOrder)
    onLandingChanged: Qt.callLater(root.releaseOrder)
  }
  readonly property var quotes: feed.quotes
  readonly property var entries: feed.entries
  readonly property var asked: feed.asked
  function mergedMaps(base, extra) { return Object.keys(extra).length === 0 ? base : Object.assign({}, base, extra) }
  readonly property var owed: mergedMaps(feed.owed, previewFeed.owed)
  readonly property var asking: mergedMaps(feed.asking, previewFeed.asking)

  QuoteFeedAdapter {
    id: previewFeed; owner: root; gate: yahooGateObj; bulk: false
    symbols: root.previewRests && root.previewSymbol !== "" && root.allSymbols.indexOf(root.previewSymbol) < 0 ? [root.previewSymbol] : []
    mayAsk: function() { return root.previewShown && root.screensClear() }
    centExchanges: root.centExchanges; calendars: root.calendars; listDates: listDateFeed.entries
    onQuotesChanged: root.askOvernight()
  }
  readonly property var previewEntries: previewFeed.entries

  QtObject {
    id: historyFeed
    property var entries: ({}); property var wanted: null; property var job: null
    property int attempts: 0; property bool waitingForBudget: false; property bool busy: false
    readonly property int keep: 40
    property var inUse: root.chartsInUse
    property bool holding: root.drawing.length > 0
    property var core: null
    function ensureCore() {
      if (core) return core
      core = Feeds.createHistoryFeed({
        host: root.feedHost(), gate: yahooGateObj.ensureCore(),
        mayAsk: function() { return root.screensClear() },
        quoteFor: function(s) { return feed.quotes[s] || previewFeed.quotes[s] || null },
        onChange: function(ch) {
          if (root.tearingDown) return
          var s = core.state
          historyFeed.wanted = s.wanted; historyFeed.job = s.job; historyFeed.attempts = s.attempts
          historyFeed.waitingForBudget = s.waitingForBudget; historyFeed.busy = core.busy()
          if (ch.entries && historyFeed.entries !== s.entries) historyFeed.entries = s.entries
        },
        onIdle: function() { if (!root.tearingDown) root.fetchAhead() },
        onMissed: function(key) { if (!root.tearingDown) { var m = Object.assign({}, root.aheadMissed); m[key] = true; root.aheadMissed = m } }
      })
      core.setCalendars(root.calendars, root.centExchanges); core.setInUse(inUse); core.setHolding(holding)
      return core
    }
    onInUseChanged: if (core) core.setInUse(inUse)
    onHoldingChanged: if (core) core.setHolding(holding)
    onEntriesChanged: {
      var next = Asks.nextHistory(root.historyCharts(), root.view.range, entries, root.historyOwed)
      if (next) request(next.symbol, root.view.range, next.force)
    }
    function keyFor(symbol, r) { return History.historyKey(symbol, r) }
    function request(symbol, r, force) { ensureCore().request(symbol, r, force) }
    function requestAhead(syms, r) { ensureCore().requestAhead(syms, r) }
    function clear() { if (core) core.clear() }
    function sendWaiting() { if (core) core.sendWaiting() }
    function onGatePaused() { if (core) core.onGatePausedChanged() }
    function syncCalendars() { if (core) core.setCalendars(root.calendars, root.centExchanges) }
    function destroyCore() { if (core) { core.destroy(); core = null } }
  }
  readonly property var histories: historyFeed.entries

  function chartedOnShow() { return openSurfaces.length > 0 ? [view.featured].concat(previewShown ? [previewSymbol] : []) : [] }
  readonly property var fundamentalsWanted: { var c = chartedOnShow(); return c.length > 0 ? Asks.fundamentalsWanted(c, feed.quotes, previewFeed.quotes) : [] }
  QtObject {
    id: fundamentalsFeed
    property var entries: ({}); property var wanted: root.fundamentalsWanted
    property bool waitingForBudget: false; property bool syncing: false; property var core: null
    function ensureCore() {
      if (core) return core
      core = Feeds.createFundamentalsFeed({
        host: root.feedHost(), gate: yahooGateObj.ensureCore(), mayAsk: function() { return root.screensClear() },
        onChange: function(ch) {
          if (root.tearingDown) return
          fundamentalsFeed.syncing = true
          try {
            fundamentalsFeed.waitingForBudget = core.state.waitingForBudget
            if (ch.entries && fundamentalsFeed.entries !== core.state.entries) fundamentalsFeed.entries = core.state.entries
          } finally { fundamentalsFeed.syncing = false }
        }
      })
      return core
    }
    onWantedChanged: if (wanted.length > 0 || core) ensureCore().setWanted(wanted)
    onEntriesChanged: if (!syncing && core && entries !== core.state.entries) core.setEntriesDirect(entries)
    function tick() { if (core) core.tick() }
    function retry() { if (core) core.retry() }
    function sendWaiting() { if (core) core.sendWaiting() }
    function onGatePaused() { if (core) core.onGatePausedChanged() }
    function destroyCore() { if (core) { core.destroy(); core = null } }
  }
  readonly property var fundamentals: fundamentalsFeed.entries

  BatchFeedAdapter {
    id: listDateFeed; owner: root; mode: "listDates"; gate: robinhoodGateObj
    onEntriesChanged: Qt.callLater(root.askOvernight)
    onBusyChanged: Qt.callLater(root.releaseOrder)
  }
  BatchFeedAdapter {
    id: overnightFeed; owner: root; mode: "overnight"; gate: robinhoodGateObj; holding: root.drawing.length > 0
    onEntriesChanged: {
      if (root.seedPending && root.openSurfaces.length === 0) root.updateOvernightSets([root.barSymbol])
      else root.updateOvernightSets()
      root.joinNights(); Qt.callLater(root.askOvernight)
    }
    onBusyChanged: Qt.callLater(root.releaseOrder)
  }
  BatchFeedAdapter {
    id: lastTradeFeed; owner: root; mode: "lastTrade"; gate: robinhoodGateObj; holding: root.drawing.length > 0
    onEntriesChanged: {
      var before = root.nights
      root.joinNights()
      if (root.nights === before) {
        if (root.seedPending && root.openSurfaces.length === 0) root.workOutNewestBar()
        else root.workOutNewest()
      }
      Qt.callLater(root.askOvernight)
    }
    onBusyChanged: Qt.callLater(root.releaseOrder)
  }

  property var nights: ({})
  property var joins: ({})
  function joinNights() {
    var joined = Overnight.joinedNights(overnightFeed.entries, lastTradeFeed.entries, Overnight.overnightMarket(calendars), { nights: nights, joins: joins })
    joins = joined.joins
    if (joined.nights !== nights) nights = joined.nights
  }
  onCalendarsChanged: { historyFeed.syncCalendars(); syncQuotes(true); joinNights() }

  readonly property int nightStart: {
    var cal = Overnight.overnightMarket(calendars), night = cal ? Overnight.nightAt(cal, now) : null
    return night && night.open ? night.start : 0
  }
  readonly property bool nightTrading: nightStart > 0
  readonly property var nightFailed: Overnight.nightFailures(overnightFeed.entries, lastTradeFeed.entries, nightTrading, Overnight.overnightMarket(calendars), nightStart)
  readonly property var feeds: ({ quotes: feed, preview: previewFeed, overnight: overnightFeed, lastTrade: lastTradeFeed, listDates: listDateFeed })

  property var overnightSymbols: []
  property var nightSymbols: []
  property var rawYahooHole: null
  function updateOvernightSets(subset) {
    var qs = feed.quotes, cals = calendars, list = subset || allSymbols, nextOver = [], newestHole = null
    for (var i = 0; i < list.length; i++) {
      var q = qs[list[i]]
      if (q && Overnight.hasOvernight(q, cals)) {
        nextOver.push(list[i])
        var h = Overnight.yahooHole(q)
        if (h !== null && (newestHole === null || h > newestHole)) newestHole = h
      }
    }
    rawYahooHole = newestHole
    if (nextOver.length !== overnightSymbols.length || nextOver.some(function(s, idx) { return s !== overnightSymbols[idx] }))
      overnightSymbols = nextOver
    var cal = Overnight.overnightMarket(cals), oe = overnightFeed.entries, nextNight = []
    for (var j = 0; j < overnightSymbols.length; j++)
      if (Overnight.tradesAtNight(oe[overnightSymbols[j]], cal)) nextNight.push(overnightSymbols[j])
    if (nextNight.length !== nightSymbols.length || nextNight.some(function(s, idx) { return s !== nightSymbols[idx] }))
      nightSymbols = nextNight
  }

  readonly property var fills: ({})
  readonly property var saidFills: ({})
  readonly property var fillsFrom: [nightSymbols, feed.quotes, overnightFeed.entries, previewFeed.quotes, previewSymbol]
  onFillsFromChanged: Qt.callLater(sayFills)
  function sayFills() {
    var previewed = previewSymbol
    var atNight = !!previewed && Overnight.tradesAtNight(overnightFeed.entries[previewed], Overnight.overnightMarket(calendars))
    var preview = atNight && allSymbols.indexOf(previewed) < 0 ? previewFeed.quotes[previewed] : null
    var syms = preview ? nightSymbols.concat([previewed]) : nightSymbols
    syms.forEach(function(sym) {
      var q = sym === previewed && preview ? preview : feed.quotes[sym], night = overnightFeed.entries[sym], had = fills[sym]
      if (!q || !night || (had && had.quote === q && had.bars === night.bars)) return
      var stretches = Overnight.filledStretches(q, night.bars)
      fills[sym] = { quote: q, bars: night.bars, stretches: stretches }
      stretches.forEach(function(st) {
        var key = sym + " " + st.from + " " + st.to
        if (saidFills[key]) return
        saidFills[key] = true
        var sessions = []
        st.bars.forEach(function(b) { var n = b.s === "pre" ? "pre-market" : "after-hours"; if (sessions.indexOf(n) < 0) sessions.push(n) })
        console.warn("stonks: " + sym + " filled from Robinhood's " + st.bars.length + " " + sessions.join(" and ") + " trades between "
          + new Date(st.from * 1000).toISOString() + " and " + new Date(st.to * 1000).toISOString() + ", where Yahoo sent no bar")
      })
    })
  }

  QtObject {
    id: releaseFeed
    property string version: ""
    property bool ready: root.ready && root.fileSettings.updateCheck && root.updatable
    property var core: null
    function ensureCore() {
      if (core) return core
      core = Feeds.createReleaseFeed({ host: root.feedHost(), gate: githubGateObj.ensureCore(),
        mayAsk: function() { return root.screensClear() }, onChange: function(v) { if (!root.tearingDown) releaseFeed.version = v } })
      return core
    }
    onReadyChanged: if (ready || core) ensureCore().setReady(ready)
    function sendWaiting() { if (core) core.sendWaiting() }
    function askAgain() { if (core) core.askAgain() }
    function destroyCore() { if (core) { core.destroy(); core = null } }
  }
  readonly property alias mainVersion: releaseFeed.version

  // ---- Bar pill, scheduling & refresh

  function withPill(syms) { return pillInBar && syms.indexOf(barSymbol) < 0 ? syms.concat([barSymbol]) : syms }
  property var pills: []
  property var pillLines: []
  function pillShown(pill, shown, wantsLine) {
    pills = pills.filter(function(p) { return p !== pill }).concat(shown ? [pill] : [])
    pillLines = pillLines.filter(function(p) { return p !== pill }).concat(shown && wantsLine ? [pill] : [])
  }
  readonly property bool pillInBar: pills.length > 0
  readonly property bool pillWantsLine: pillLines.length > 0
  readonly property var barLineCache: ({ symbol: "", quote: null, bars: null, through: null, start: null, end: null, tonight: null, litFrom: null, out: null })
  readonly property var barLine: {
    if (!pillWantsLine || !barSymbol) return null
    var q = quotes[barSymbol] || null
    if (!q) return null
    var next = Chart.lineDay(barSymbol, q, nights, calendars, dayClock)
    if (!next) return null
    var night = nights ? nights[barSymbol] : null, c = barLineCache
    var bars = night ? night.bars : null, through = night ? night.through : null
    var start = next.axis ? next.axis.start : null, end = next.axis ? next.axis.end : null
    var tonight = next.tonight !== undefined ? next.tonight : null, litFrom = next.litFrom !== undefined ? next.litFrom : null
    if (c.out && c.symbol === barSymbol && c.quote === q && c.bars === bars && c.through === through
        && c.start === start && c.end === end && c.tonight === tonight && c.litFrom === litFrom) return c.out
    var geom = next.points.length ? Chart.chartGeometry(next, calendars) : null
    c.symbol = barSymbol; c.quote = q; c.bars = bars; c.through = through
    c.start = start; c.end = end; c.tonight = tonight; c.litFrom = litFrom
    c.out = { day: next, geometry: geom }
    return c.out
  }
  onBarSymbolChanged: {
    if (seedPending && openSurfaces.length === 0) { updateOvernightSets([barSymbol]); workOutNewestBar() }
    if (pillInBar) { askDue(); askOvernight(); armClockSoon() }
  }
  onPillInBarChanged: { askDue(); askOvernight() }

  property var watched: []
  property int dueAt: 0
  property int askedMinute: -1
  function askDue() {
    if (!ready) return
    var t = wallSecond(); askedMinute = Math.floor(t / 60)
    var open = openSurfaces.length > 0, featured = pillInBar ? barSymbol : view.featured
    var w = Asks.watchedSymbols(allSymbols, pillInBar ? featured : "", open)
    if (w.join(",") !== watched.join(",")) watched = w
    var asks = Asks.quotesDue(w, feed.entries, feed.asked, feed.quotes, chartedOnShow(), featured, t, refreshIntervalSec, Asks.calendarsAt(calendars, t))
    dueAt = asks.next
    if (asks.due.length > 0) feed.ask(asks.due, t)
  }
  onPreviewRestsChanged: if (previewRests && allSymbols.indexOf(previewSymbol) >= 0) askDue()
  onRefreshIntervalSecChanged: askDue()

  property int lastTradeDueAt: 0
  property int overnightDueAt: 0
  onLastTradeDueAtChanged: armClock()
  onOvernightDueAtChanged: armClock()
  function robinhoodAsking() {
    var p = previewSymbol
    return {
      open: openSurfaces.length > 0, pill: pillInBar, featured: openSurfaces.length ? view.featured : barSymbol,
      quoteEntries: feed.entries, quotes: feed.quotes, yahooHole: rawYahooHole, rawYahooHole: rawYahooHole,
      overnightSymbols: overnightSymbols, listSymbols: withPill(view.rows), allSymbols: allSymbols,
      inSight: withPill(rowsInSight()), preview: p, previewShown: previewShown,
      previewQuote: previewFeed.quotes[p] || feed.quotes[p] || previewResult,
      listDates: listDateFeed.entries, nights: overnightFeed.entries, lastTrades: lastTradeFeed.entries,
      probe: robinhoodGateObj.paused && !robinhoodGateObj.loneOut && now >= robinhoodGateObj.pausedUntil,
      interval: refreshIntervalSec, now: now, calendars: calendars
    }
  }
  function overnightWanted() { var a = robinhoodAsking(); return !!Asks.overnightAsks(a) || Asks.lastTradeAsks(a, []).length > 0 }
  function askOvernight() {
    if (!ready || opening) return
    var a = robinhoodAsking(), asks = Asks.overnightAsks(a)
    var lt = Asks.lastTradeAsks(a, asks && !overnightFeed.busy ? asks.trades : [])
    lastTradeDueAt = Asks.lastTradeNext(a); overnightDueAt = Asks.overnightNext(a)
    if ((!asks && lt.length === 0) || !screensClear()) return
    if (openSurfaces.length === 0 && (listDateFeed.busy || overnightFeed.busy || lastTradeFeed.busy)) return
    if (robinhoodGateObj.loneOut) return
    if (asks) {
      listDateFeed.fetch(asks.listDates, now)
      if (robinhoodGateObj.loneOut) return
      overnightFeed.fetch(asks.trades, now)
      if (robinhoodGateObj.loneOut) return
    }
    lastTradeFeed.fetch(lt, now)
  }
  onOvernightSymbolsChanged: askOvernight()

  property string chartOnShow: ""
  onViewChanged: {
    keepDay(view.featured, view.chart)
    var chart = view.featured + "|" + view.range
    if (chart === chartOnShow) return
    var prev = chartOnShow !== "" ? chartOnShow.split("|") : ["", ""]
    var featuredChanged = chartOnShow === "" || prev[0] !== view.featured
    if (chartOnShow !== "" && prev[1] !== view.range) aheadMissed = ({})
    chartOnShow = chart
    if (featuredTaken && view.featured !== featuredTaken.symbol) featuredTaken = null
    showHistory(false)
    if (featuredChanged && openSurfaces.length) { askDue(); askOvernight() }
  }

  onQuotesChanged: {
    if (openSurfaces.length === 0 && !seeded && allSymbols.length > 1) {
      updateOvernightSets([barSymbol]); workOutNewestBar()
      seedPending = true; seedIndex = 0; seedSliceTimer.restart()
    } else syncQuotes(true)
    settleArrivals(); Qt.callLater(quotesCache.flush)
  }
  onEntriesChanged: { settleArrivals(); Qt.callLater(quotesCache.flush); Qt.callLater(answersLanded) }
  function answersLanded() { tick(); askDue(); askOvernight() }
  onAllSymbolsChanged: { syncQuotes(true); settleArrivals(); Qt.callLater(forgetLeft) }
  onPreviewSymbolChanged: Qt.callLater(forgetLeft)
  onLastRemovalChanged: Qt.callLater(forgetLeft)

  function forgetLeft() {
    var t = wallSecond(), removed = lastRemoval ? lastRemoval.symbol : ""
    var keep = function(s) { return allSymbols.indexOf(s) >= 0 || s === previewSymbol || s === removed }
    var keepDay = function(s) { return s === view.featured || s === previewSymbol || s === removed || rowsInSight().indexOf(s) >= 0 }
    for (var s in builtDays) if (!keepDay(s)) delete builtDays[s]
    for (var g in fills) if (!keep(g)) delete fills[g]
    for (var said in saidFills) {
      var part = said.split(" "), f = fills[part[0]]
      if (!f || !f.stretches.some(function(st) { return String(st.from) === part[1] && String(st.to) === part[2] })) delete saidFills[said]
    }
    var missed = Object.keys(aheadMissed).filter(function(k) { return keep(k.split("|")[0]) })
    if (missed.length < Object.keys(aheadMissed).length) {
      var still = {}; missed.forEach(function(k) { still[k] = true }); aheadMissed = still
    }
    var prune = function(cache, fresh) {
      var next = {}, dropped = false
      for (var k in cache.entries) { if (keep(k) || fresh(cache.entries[k])) next[k] = cache.entries[k]; else dropped = true }
      if (dropped) cache.entries = next
    }
    prune(fundamentalsFeed, function() { return false })
    prune(listDateFeed, function(e) { return !!e.at && t - e.at < Overnight.LIST_DATE_INTERVAL })
    prune(overnightFeed, function(e) { return !!e.at && t - e.at < Overnight.OVERNIGHT_INTERVAL })
    prune(lastTradeFeed, function(e) { return t - e.at < refreshIntervalSec })
  }

  property bool refreshOwed: false
  function refresh() {
    if (!ready) return
    yahooGateObj.retryNow(); robinhoodGateObj.retryNow()
    var t = wallSecond()
    feed.ask(Asks.refreshQuotes(watched, feed.entries, t), t, true)
    fundamentalsFeed.retry()
    if (!screensClear()) { refreshOwed = true; return }
    refreshRest()
  }
  function refreshRest() {
    var t = wallSecond()
    showHistory(true)
    var trades = Asks.refreshTrades(withPill(chartsOnShow()), overnightSymbols, overnightFeed.askedAt, t, rowsInSight(), overnightFeed.entries)
    if (trades.length > 0 && !robinhoodGateObj.loneOut) overnightFeed.fetch(trades, t)
    if (robinhoodGateObj.loneOut) return
    var lte = lastTradeFeed.entries
    var lt = Asks.lastTradeListings(robinhoodAsking()).filter(function(s) { return !lte[s] || lte[s].status === "failed" || t - lte[s].at > Asks.REFRESH_AGAIN })
    if (lt.length > 0) lastTradeFeed.fetch(lt, t)
  }

  readonly property bool refreshing: {
    var job = historyFeed.job
    return feed.userOut || (!!job && !job.ahead && historyFeed.attempts > 0 && job.charts[0].key in historyOwed
      && historyFeed.entries[job.charts[0].key] === historyOwed[job.charts[0].key])
  }
  property var historyOwed: ({})
  function showHistory(force) {
    if (!ready) return
    var charts = historyCharts()
    if (charts.length === 0) { historyOwed = ({}); historyFeed.clear(); return }
    var r = view.range
    if (force) historyOwed = Asks.historyOwing(charts, r, historyFeed.entries, wallSecond())
    var next = Asks.nextHistory(charts, r, historyFeed.entries, historyOwed) || { symbol: charts[charts.length - 1], force: false }
    historyFeed.request(next.symbol, r, next.force)
  }
  readonly property string historyRequest: historyFeed.wanted && !historyFeed.wanted.ahead ? historyFeed.wanted.charts[0].key : ""
  function retryHistory(symbol) { yahooGateObj.retryNow(); historyFeed.request(symbol, view.range, true) }
  function refreshRange() {
    if (!ready || historyFeed.busy) return
    var stale = Asks.staleHistory(historyCharts(), view.range, historyFeed.entries, feed.quotes, previewFeed.quotes, wallSecond(), calendars)
    if (stale !== "" && screensClear()) historyFeed.request(stale, view.range, false)
  }
  function chartsOnShow() { return Asks.chartsOnShow(openSurfaces, view.featured, previewSymbol, previewSurface, previewShown) }
  function historyCharts() { return Asks.historyCharts(chartsOnShow(), view.range) }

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
    if (first || switched) askOvernight()
    if (next.length > 0) aheadDebounce.restart(); else aheadDebounce.stop()
  }
  Timer { id: aheadDebounce; interval: 150; onTriggered: { root.askOvernight(); root.fetchAhead() } }
  function rowsInSight() { var out = []; sights.forEach(function(s) { out = out.concat(s.symbols) }); return out }
  function aheadRows() { return Asks.aheadRows(openSurfaces.length > 0, view.range, historyCharts(), sights, historyFeed.keep) }
  readonly property var chartsInUse: historyCharts().concat(aheadRows()).map(function(s) { return historyFeed.keyFor(s, view.range) })
  function fetchAhead() {
    aheadDebounce.stop()
    if (!ready || historyFeed.busy || screensOff || !yahooGateObj.spare()) return
    var charts = Asks.aheadCharts(aheadRows(), view.range, historyFeed.entries, aheadMissed)
    if (charts.length === 0 || !screensClear()) return
    historyFeed.requestAhead(charts, view.range)
  }

  // ---- Saved quote cache

  Storage.QuotesCache {
    id: quotesCache
    pluginId: root.pluginId; quoteFeed: feed; clock: root
    listsReady: root.ready; opening: root.opening; answering: !yahooGateObj.paused && !root.screensOff
  }
  readonly property alias files: quotesCache
  readonly property bool seeded: quotesCache.seeded
  onSeededChanged: if (seeded) askDue()

  // ---- Screens, clock & network wake

  property var screens: null
  readonly property bool screensOff: !!screens && screens.screensOff
  property real screensAnsweredMs: 0
  function screensClear() {
    if (!screens) return true
    if (Date.now() - screensAnsweredMs < 1000) return !screensOff
    return !screens.askScreens()
  }
  Connections { target: root.screens; function onScreensAnswered() { Qt.callLater(root.screensAnswered) } }
  signal screensReady()
  function screensAnswered() {
    screensAnsweredMs = Date.now()
    if (screensOff) return
    feed.sendWaiting(); previewFeed.sendWaiting(); historyFeed.sendWaiting(); fundamentalsFeed.sendWaiting()
    screensReady(); askOvernight()
    if (refreshOwed) { refreshOwed = false; refreshRest() }
    refreshRange(); fetchAhead(); releaseFeed.sendWaiting()
  }

  property var wallClock: null
  function wallSecond() { return wallClock ? wallClock() : Math.floor(Date.now() / 1000) }
  property int now: wallSecond()
  readonly property int clockInterval: clock.running ? clock.interval : 0

  function bellWindowEndAt(t) {
    if (openSurfaces.length === 0) return 0
    var sym = view.featured, q = sym ? feed.quotes[sym] : null
    if (!q || q.crypto) return 0
    var atNight = nightSymbols.indexOf(sym) >= 0
    return Overnight.marketAsleep(q, atNight, t, calendars) !== Overnight.marketAsleep(q, atNight, t - 5, calendars) ? t + 5 : 0
  }
  function newestStaleAt(syms, t) {
    var at = 0
    for (var i = 0; i < syms.length; i++) {
      var sym = syms[i], nt = newestTrades[sym]
      if (!nt && sym === previewSymbol && previewFeed.quotes[sym])
        nt = Chart.newestTradeOf(sym, previewFeed.quotes[sym], nights, calendars)
      if (!nt || nt.phase !== "overnight" || nt.t === null || nt.t === undefined) continue
      var stamp = nt.t + Overnight.OVERNIGHT_AS_OF + 1
      var due = stamp > t ? stamp : nt.t + Overnight.OVERNIGHT_STALE + 1
      if (due > t && (!at || due < at)) at = due
    }
    return at
  }
  function tick() { now = wallSecond(); armClock() }
  property bool clockPending: false
  function armClockSoon() {
    if (clockPending) return
    clockPending = true
    Qt.callLater(function() { if (!root.clockPending) return; root.clockPending = false; root.armClock() })
  }
  function armClock() {
    clockPending = false
    if (!ready) return
    if (screensOff) { clock.stop(); return }
    var visible = Array.from(new Set(withPill(chartsOnShow().concat(rowsInSight()))))
    var nowMs = wallClock ? wallSecond() * 1000 : Date.now()
    clock.interval = Asks.clockWait(openSurfaces.length > 0, nowMs, now,
      [dueAt, lastTradeDueAt, overnightDueAt, yahooGateObj.pausedUntil, robinhoodGateObj.pausedUntil, githubGateObj.pausedUntil,
        yahooGateObj.budgetDueAt, robinhoodGateObj.budgetDueAt, githubGateObj.budgetDueAt,
        Market.overdueAt(owed, now), Market.staleAt(feed.quotes, visible, now, calendars),
        newestStaleAt(visible, now), bellWindowEndAt(now)])
    clock.restart()
  }
  onDueAtChanged: armClockSoon()
  onOwedChanged: armClockSoon()
  onNewestTradesChanged: armClockSoon()
  onReadyChanged: armClock()
  Timer { id: clock; onTriggered: { root.tick(); root.fetchAhead() } }

  property int prunedMinute: -1
  onNowChanged: {
    yahooGateObj.clearExpiredBudget(now); feed.sendWaiting(); previewFeed.sendWaiting()
    if (historyFeed.waitingForBudget) historyFeed.sendWaiting()
    fundamentalsFeed.tick()
    if (fundamentalsFeed.waitingForBudget) fundamentalsFeed.sendWaiting()
    robinhoodGateObj.clearExpiredBudget(now); githubGateObj.clearExpiredBudget(now); releaseFeed.sendWaiting()
    stepDayClock(); askOvernight()
    if (!opening && ((dueAt > 0 && now >= dueAt) || Math.floor(now / 60) !== askedMinute)) askDue()
    if (Math.floor(now / 60) !== prunedMinute) { prunedMinute = Math.floor(now / 60); forgetLeft(); refreshRange() }
    if (refreshOwed && screensClear()) { refreshOwed = false; refreshRest() }
    quotesCache.flush()
  }

  function resync() {
    if (!ready) return
    tick(); stepDayClock(); askDue(); askOvernight(); refreshRange(); armClock()
  }
  function networkOnline() {
    if (!ready) return
    var y = yahooGateObj.clearOffline(), r = robinhoodGateObj.clearOffline()
    githubGateObj.clearOffline()
    if (y || r || openSurfaces.length > 0 || pillInBar) {
      tick(); askDue(); feed.sendWaiting(); previewFeed.sendWaiting(); askOvernight()
      showHistory(false); fundamentalsFeed.retry(); releaseFeed.askAgain()
      if (y) yahooBack()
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
    if (openSurfaces.length > 0 && viewDayClock !== dayClock) viewDayClock = dayClock
  }
  onScreensOffChanged: { stepDayClock(); if (screensOff) clock.stop(); else tick() }
  onOpenSurfacesChanged: { stepDayClock(); armClock() }
  Component.onCompleted: { stepDayClock(); attachNetworking() }
  Component.onDestruction: {
    tearingDown = true
    feed.destroyCore(); previewFeed.destroyCore(); historyFeed.destroyCore(); fundamentalsFeed.destroyCore()
    overnightFeed.destroyCore(); lastTradeFeed.destroyCore(); listDateFeed.destroyCore(); releaseFeed.destroyCore()
  }
}
