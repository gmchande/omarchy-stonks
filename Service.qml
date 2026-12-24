import QtQuick
import Quickshell.Io
import "Asks.js" as Asks
import "Calendar.js" as Calendar
import "Chart.js" as Chart
import "Feeds.js" as Feeds
import "Freshness.js" as Freshness
import "History.js" as History
import "Overnight.js" as Overnight
import "Settings.js" as Settings
import "Rows.js" as Rows
// What every surface reads and acts through: what you follow and look at,
// the lists file that keeps it (~/.config/omarchy/<id>.json, which only this
// service reads and writes), the feeds and what is asked of them, the saved
// prices, the screens and the clock. Each job sits under its own banner.
Item {
  id: root

  // The plugin's id, the manifest's (`Plugin`): "" until the shell hands
  // it over, and meanwhile the lists file and the cache are left alone.
  property string pluginId: ""
  // Whether `omarchy plugin update` can update this copy (`Updates`):
  // where it can't, GitHub is never asked for main's version.
  property bool updatable: false

  // ---- What you follow and look at

  // All: every symbol, fetched once whatever lists hold it.
  property var allSymbols: Settings.fileSettings(null).symbols
  // "" is All.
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
  // The same arrays until what they hold changes, so a save of a range,
  // a list or the featured stock leaves the feeds and each surface's list
  // views as they are.
  property var lists: Settings.listChoices(Settings.fileSettings(null))
  onFileSettingsChanged: {
    if (root.fileSettings.symbols === root.lastSymbolsRef && root.fileSettings.lists === root.lastListsRef) return
    root.lastSymbolsRef = root.fileSettings.symbols
    root.lastListsRef = root.fileSettings.lists
    var held = Settings.listsHeld(root.fileSettings)
    if (held === root.listsHeld) return
    root.listsHeld = held
    if (JSON.stringify(root.fileSettings.symbols) !== JSON.stringify(root.allSymbols)) {
      root.holdLeaving(root.allSymbols, root.fileSettings.symbols)
      root.allSymbols = root.fileSettings.symbols
    }
    root.lists = Settings.listChoices(root.fileSettings)
    root.lastRemoval = null
    root.forgetListKeys()
  }

  // Each list's identity for the session, for what is kept by list and not
  // saved: a rename keeps it; a name a rename or delete freed is another
  // list, and so is one renamed in the file.
  property var listKeys: Object.create(null)
  property int listKeyCount: 0
  function listKey(name) { return root.listKeys[name] || "=" + name }
  function keyList(name, key) {
    var next = Object.assign(Object.create(null), root.listKeys)
    next[name] = key
    root.listKeys = next
  }
  // A freed name's key is kept only while a list still holds the key that
  // name would get without it, so the two can't meet.
  function forgetListKeys() {
    var names = root.fileSettings.lists.map(function(list) { return list.name })
    var used = names.map(root.listKey)
    var kept = Object.create(null)
    for (var name in root.listKeys) if (names.indexOf(name) >= 0 || used.indexOf("=" + name) >= 0) kept[name] = root.listKeys[name]
    if (Object.keys(kept).length < Object.keys(root.listKeys).length) root.listKeys = kept
  }
  // Added symbols with no first answer yet, quote or failure: saved and
  // fetched, but no list shows them until it comes.
  property var arriving: []
  // { symbol, before }: the stock an add from search made featured before
  // its first answer, and the one featured before it.
  property var featuredTaken: null

  function answered(symbol) {
    return !!feed.quotes[symbol] || !!(feed.entries[symbol] && feed.entries[symbol].status === "failed")
  }

  // One that was made featured and failed hands the place back.
  function settleArrivals() {
    var still = root.arriving.filter(function(s) { return root.allSymbols.indexOf(s) >= 0 && !root.answered(s) })
    if (still.length !== root.arriving.length) root.arriving = still
    var taken = root.featuredTaken
    if (!taken || still.indexOf(taken.symbol) >= 0) return
    root.featuredTaken = null
    if (root.view.featured === taken.symbol && !feed.quotes[taken.symbol]) root.feature(taken.before)
  }

  // ---- What the surfaces show

  // Keeps the featured stock's chart referentially stable across background
  // ticks on the other 153 rows so HeroBand and ChartMotion never rebind
  // when the featured stock itself did not change.
  readonly property var featuredSnapCache: ({ prev: null })
  readonly property var featuredSnap: {
    var all = fileSettings.symbols
    var named = String(fileSettings.featured || "").toUpperCase()
    var featured = all.indexOf(named) >= 0 ? named : (all[0] || "")
    var range = fileSettings.range
    var chart = root.chartOf(featured, range, feed)
    var prev = featuredSnapCache.prev
    var sameChart = (!prev || !prev.chart) && !chart ? (!!prev && prev.chart === chart)
      : (!!prev && !!prev.chart && !!chart && prev.chart.symbol === chart.symbol && prev.chart.range === chart.range
        && prev.chart.quote === chart.quote && prev.chart.day === chart.day && prev.chart.history === chart.history
        && prev.chart.latest === chart.latest && prev.chart.failed === chart.failed
        && prev.chart.tradesAtNight === chart.tradesAtNight)
    if (prev && prev.symbol === featured && prev.range === range && sameChart) return prev
    var next = { symbol: featured, range: range, chart: chart }
    featuredSnapCache.prev = next
    return next
  }

  // What the surfaces show, as one value, so each change of it is whole.
  readonly property var view: {
    var all = fileSettings.symbols
    var order = Settings.listOrder(fileSettings)
    var reversed = Settings.listReversed(fileSettings)
    var rows = Settings.listSymbols(fileSettings).filter(function(s) { return arriving.indexOf(s) < 0 })
    var featured = featuredSnap.symbol
    var range = featuredSnap.range
    return {
      featured: featured,
      barSymbol: fileSettings.pinned || featured,
      range: range,
      list: fileSettings.list,
      listKey: root.listKey(fileSettings.list),
      order: order,
      reversed: reversed,
      changeMode: fileSettings.changeMode,
      rows: rows,
      shown: Rows.shownOrder(root.heldOrder, Rows.sortedSymbols(rows, feed.quotes, order, reversed,
        order === "pct" ? root.newestTrades : null, fileSettings.changeMode)),
      allSymbols: all,
      chart: featuredSnap.chart
    }
  }
  readonly property var listKeysList: lists.map(function(list) { return root.listKey(list.name) })
  // Single non-clock snapshot frozen as one Binding while a surface is closed.
  readonly property var surfaceState: ({
    quotes: quotes,
    entries: entries,
    newestTrades: newestTrades,
    nights: nights,
    nightFailed: nightFailed,
    previewEntries: previewEntries,
    fundamentals: fundamentals,
    lists: lists,
    listKeys: listKeysList,
    members: symbols,
    arriving: arriving,
    removal: lastRemoval,
    changeMode: changeMode,
    retro: retro,
    soundsOn: soundsOn,
    owed: owed,
    asking: asking,
    refreshing: refreshing,
    listsUnreadable: listsUnreadable,
    saveFailed: saveFailed,
    editsUnsaved: editsUnsaved,
    yahooPause: yahooGateObj.pause,
    yahooPausedUntil: yahooGateObj.pausedUntil
  })
  readonly property var previewView: {
    var symbol = root.previewSymbol
    if (!symbol) return view
    var own = !!previewFeed.quotes[symbol] || !!previewFeed.entries[symbol]
    return Object.assign({}, view, { featured: symbol, chart: root.chartOf(symbol, view.range, own ? previewFeed : feed) })
  }
  // A symbol's chart over a range, from what a quote feed holds. It reads the
  // feed's receipts only for a symbol without a quote, and the histories only
  // off 1D, so a receipt for a quoted symbol on the day recomputes nothing.
  function chartOf(symbol, range, quoteFeed) {
    var quotes = quoteFeed.quotes
    var lastTrades = range !== "1D" && (!root.nights || !root.nights[symbol]) ? lastTradeFeed.entries : null
    return root.keptDay(symbol, Chart.viewChart(symbol, range, quotes, quotes[symbol] ? ({}) : quoteFeed.entries,
      range === "1D" ? ({}) : historyFeed.entries, root.nights, calendars, root.viewDayClock, lastTrades), root.nights, lastTrades)
  }
  readonly property string featuredSymbol: view.featured
  readonly property string pinned: fileSettings.pinned
  readonly property string barSymbol: view.barSymbol
  readonly property var shown: view.shown
  // The chart to show: `chart`, with the day built for it before while that
  // was built from the same objects, its quote and, where it trades at
  // night, its trades and reach, and while its axis and lit span haven't
  // moved. So an answer for another symbol repaints nothing, nor does a clock
  // that moves no edge, and a preview's Yahoo day never stands in once it is
  // added. `builtDays` is kept from each chart the views show (`keepDay`); it
  // doesn't notify.
  readonly property var builtDays: ({})
  function keptDay(symbol, chart, nights, lastTrades) {
    if (!chart || !chart.quote || chart.day === chart.quote) return chart
    var made = root.dayMadeFrom(symbol, chart, nights, lastTrades)
    var built = builtDays[symbol]
    if (built && built.quote === made.quote && built.bars === made.bars && built.through === made.through
        && built.lastTrade === made.lastTrade && built.start === made.start && built.end === made.end
        && built.tonight === made.tonight && built.litFrom === made.litFrom)
      return Object.assign({}, chart, { day: built.day, latest: built.latest })
    return chart
  }
  function keepDay(symbol, chart) {
    if (!chart || !chart.quote || chart.day === chart.quote) return
    if (builtDays[symbol] && builtDays[symbol].day === chart.day) return
    var keys = Object.keys(builtDays)
    if (keys.length >= 24 && !(symbol in builtDays)) delete builtDays[keys[0]]
    builtDays[symbol] = Object.assign(root.dayMadeFrom(symbol, chart, root.nights, lastTradeFeed.entries), { day: chart.day, latest: chart.latest })
  }
  function dayMadeFrom(symbol, chart, nights, lastTrades) {
    var night = chart.tradesAtNight ? nights[symbol] : null
    var lastTrade = !night && chart.tradesAtNight && lastTrades && lastTrades[symbol] ? lastTrades[symbol].trade : null
    return { quote: chart.quote, bars: night ? night.bars : null, through: night ? night.through : null, lastTrade: lastTrade,
      start: chart.day.axis ? chart.day.axis.start : null, end: chart.day.axis ? chart.day.axis.end : null,
      tonight: chart.day.tonight !== undefined ? chart.day.tonight : null,
      litFrom: chart.day.litFrom !== undefined ? chart.day.litFrom : null }
  }
  onPreviewViewChanged: keepDay(previewView.featured, previewView.chart)

  // The price on top on the pill, the rows, and the hero. A stock's is worked
  // out again only when what it is read from changes (`Chart.newestTradeOf`):
  // each builds the stock's whole day, and a price that lands changes one
  // stock's, not every stock's. The same object while no stock's changes, so
  // no row works out its figures again.
  property var newestTrades: ({})
  // Each stock's newest price, with what it was worked out from.
  property var newestFrom: ({})
  function newestEntry(symbol, quote, nights, lastTrades) {
    var night = nights[symbol]
    var bars = night ? night.bars : null
    var through = night ? night.through : null
    var trade = !night && lastTrades[symbol] ? lastTrades[symbol].trade : null
    var had = root.newestFrom[symbol]
    return had && had.quote === quote && had.bars === bars && had.through === through && had.trade === trade ? had
      : { quote: quote, bars: bars, through: through, trade: trade, newest: Chart.newestTradeOf(symbol, quote, nights, root.calendars, lastTrades) }
  }
  function workOutNewest() {
    var nights = root.nights
    var lastTrades = lastTradeFeed.entries
    var from = {}
    var out = {}
    var count = 0
    var same = true
    root.allSymbols.forEach(function(symbol) {
      var quote = feed.quotes[symbol]
      if (!quote) return
      from[symbol] = root.newestEntry(symbol, quote, nights, lastTrades)
      if (!from[symbol].newest) return
      out[symbol] = from[symbol].newest
      count++
      same = same && root.newestTrades[symbol] === out[symbol]
    })
    for (var leavingSym in root.leaving) {
      var leftNewest = root.leaving[leavingSym].newest
      if (!leftNewest || leavingSym in out) continue
      out[leavingSym] = leftNewest
      count++
      same = same && root.newestTrades[leavingSym] === out[leavingSym]
    }
    root.newestFrom = from
    if (!same || count !== Object.keys(root.newestTrades).length) root.newestTrades = out
  }
  // Computes only the bar stock's newest trade during closed-surface cache
  // seeding so shell boot paints the pill without scanning off-pill symbols.
  function workOutNewestBar() {
    var sym = root.barSymbol
    var quote = sym ? feed.quotes[sym] : null
    if (!quote) return
    var entry = root.newestEntry(sym, quote, root.nights, lastTradeFeed.entries)
    root.newestFrom[sym] = entry
    if (entry.newest && root.newestTrades[sym] !== entry.newest) {
      var out = Object.assign({}, root.newestTrades)
      out[sym] = entry.newest
      root.newestTrades = out
    } else if (!entry.newest && sym in root.newestTrades) {
      var pruned = Object.assign({}, root.newestTrades)
      delete pruned[sym]
      root.newestTrades = pruned
    }
  }
  property bool seedPending: false
  property int seedIndex: 0
  Timer {
    id: seedSliceTimer
    interval: 16
    repeat: true
    onTriggered: root.stepDeferredSeed()
  }
  function stepDeferredSeed() {
    if (!root.seedPending) { seedSliceTimer.stop(); return }
    var until = Date.now() + 3
    var nights = root.nights
    var lastTrades = lastTradeFeed.entries
    var symbols = root.allSymbols
    while (root.seedIndex < symbols.length && Date.now() < until) {
      var sym = symbols[root.seedIndex++]
      var quote = feed.quotes[sym]
      if (quote) root.newestFrom[sym] = root.newestEntry(sym, quote, nights, lastTrades)
    }
    if (root.seedIndex >= symbols.length) {
      root.seedPending = false
      seedSliceTimer.stop()
      root.updateOvernightSets()
      root.workOutNewest()
    }
  }
  function finishDeferredSeed() {
    if (!root.seedPending) return
    root.seedPending = false
    seedSliceTimer.stop()
    root.updateOvernightSets()
    root.workOutNewest()
  }
  onNightsChanged: {
    if (root.seedPending && root.openSurfaces.length === 0) {
      workOutNewestBar()
      root.seedIndex = 0
    } else {
      workOutNewest()
    }
  }

  // Held until every price the open asked for is in, or a site's pause
  // holds the rest once every run out is read, so the rows move once. A
  // gate hears a run before its feed reads it (`FetchRun`).
  property var heldOrder: null
  function releaseOrder() {
    if (!root.heldOrder) return
    var out = feed.landing.length > 0 || overnightFeed.busy || listDateFeed.busy || lastTradeFeed.busy
    var waiting = out || feed.busy || !!root.overnightWanted()
    if (out || (waiting && !yahooGateObj.paused && !robinhoodGateObj.paused)) return
    root.heldOrder = null
  }
  onOrderChanged: root.heldOrder = null
  onReversedChanged: root.heldOrder = null
  onChangeModeChanged: root.heldOrder = null
  onListNameChanged: {
    root.heldOrder = null
    Qt.callLater(root.askOvernight)
  }
  onListsHeldChanged: root.heldOrder = null

  // ---- Open surfaces and the search's preview

  // Surfaces open where a screen shows them (`StonksBody.onScreen`).
  property var openSurfaces: []

  // The clock catches up at once and moves on at the pace that now holds.
  function surfaceShown(surface, open) {
    var others = root.openSurfaces.filter(function(s) { return s !== surface })
    var next = open ? others.concat([surface]) : others
    if (next.length === root.openSurfaces.length) return
    if (open) root.finishDeferredSeed()
    root.openSurfaces = next
    if (!open) {
      root.sights = root.sights.filter(function(s) { return s.surface !== surface })
      if (root.sights.length === 0) root.sightsList = ""
      root.drawingIn(surface, false)
      root.foldingIn(surface, [])
      if (root.openSurfaces.length === 0) listsFile.flush()
    }
    if (open && Settings.normalizeOrder(root.order) === "pct") root.heldOrder = root.view.shown
    // The open's quote and overnight runs go a turn later, once the surface
    // has painted its first frame and said which rows are in sight (`rowsSeen`),
    // so both ask for the visible rows together in one pass instead of splitting
    // them or scanning every symbol before the first frame.
    if (open && !root.opening) {
      root.opening = true
      Qt.callLater(function() {
        root.opening = false
        root.askDue()
        feed.sendWaiting()
        root.askOvernight()
      })
    }
    root.tick()
    root.showHistory(false)
    if (!open) {
      root.askOvernight()
      root.askDue()
    }
    Qt.callLater(root.releaseOrder)
  }
  property bool opening: false

  // While a chart draws in, the quote and night feeds read no answer, so
  // reading never stutters it. Only an open surface counts: one taken down
  // mid-draw-in, as a rebuilt bar takes its panel, can start its draw-in
  // again as it goes.
  property var drawing: []
  function drawingIn(surface, running) {
    var others = root.drawing.filter(function(s) { return s !== surface })
    var next = running && root.openSurfaces.indexOf(surface) >= 0 ? others.concat([surface]) : others
    if (next.length !== root.drawing.length) root.drawing = next
  }
  // Stocks leaving All keep their last quote, entry and newest trade while any
  // open surface's row folds away, so single or overlapping removals never
  // blank a row mid-fold while QuoteFeed stays strictly on `allSymbols`.
  property var foldings: []
  property var leaving: Object.create(null)
  function holdLeaving(before, after) {
    if (root.openSurfaces.length === 0) return
    var keep = Object.create(null)
    for (var i = 0; i < after.length; i++) keep[after[i]] = true
    var next = Object.assign(Object.create(null), root.leaving)
    var changed = false
    for (var k in next) if (keep[k]) { delete next[k]; changed = true }
    for (var j = 0; j < before.length; j++) {
      var sym = before[j]
      if (keep[sym]) continue
      var q = feed.quotes[sym] || null
      var e = feed.entries[sym] || null
      var n = root.newestTrades[sym] || null
      if (q || e || n) {
        next[sym] = { quote: q, entry: e, newest: n }
        changed = true
      }
    }
    if (!changed) return
    root.leaving = next
    Qt.callLater(root.pruneLeaving)
  }
  function foldingIn(surface, symbols) {
    var others = root.foldings.filter(function(f) { return f.surface !== surface })
    var next = symbols.length && root.openSurfaces.indexOf(surface) >= 0 ? others.concat([{ surface: surface, symbols: symbols }]) : others
    if (next.length === 0 && root.foldings.length === 0) return
    root.foldings = next
    root.pruneLeaving()
  }
  function pruneLeaving() {
    if (Object.keys(root.leaving).length === 0) return
    var wanted = Object.create(null)
    for (var i = 0; i < root.foldings.length; i++) {
      var list = root.foldings[i].symbols
      for (var j = 0; j < list.length; j++) wanted[list[j]] = true
    }
    var next = Object.create(null)
    var changed = false
    var droppedNewest = false
    for (var k in root.leaving) {
      if (wanted[k]) next[k] = root.leaving[k]
      else {
        changed = true
        if (root.leaving[k].newest) droppedNewest = true
      }
    }
    if (!changed) return
    root.leaving = next
    if (droppedNewest) root.workOutNewest()
  }
  function withLeaving(base, field) {
    var out = null
    for (var k in root.leaving) {
      var v = root.leaving[k][field]
      if (!v || k in base) continue
      if (!out) out = Object.assign({}, base)
      out[k] = v
    }
    return out || base
  }

  // The search result a surface's hero shows unadded. Never saved.
  property string previewSymbol: ""
  // One search previews at a time: another that starts choosing takes it.
  property var previewSurface: null
  // Nothing is asked for a preview until the choice rests on it.
  property bool previewRests: false
  readonly property bool previewShown: previewRests && openSurfaces.indexOf(previewSurface) >= 0
  // { symbol, exchange, instrumentType } or null.
  property var previewResult: null

  // "" ends a preview, and only the search previewing can say it. Nothing
  // is asked until the choice rests, so arrowing past a result asks nothing.
  // `result` says what kind of listing it is before its quote does.
  function preview(surface, symbol, result) {
    var s = String(symbol || "").trim().toUpperCase()
    if (!s && surface !== root.previewSurface) return
    if (s === root.previewSymbol && surface === root.previewSurface) return
    var before = root.previewSurface
    // A choice that moves on has not rested on the next one.
    root.previewRests = false
    root.previewSurface = s ? surface : null
    root.previewSymbol = s
    root.previewResult = s && result && String(result.symbol || "").toUpperCase() === s ? result : null
    if (s) previewRest.restart()
    else previewRest.stop()
    root.showHistory(false)
    if (before && before !== root.previewSurface && s) root.previewTaken(before)
  }

  signal previewTaken(var surface)

  Timer {
    id: previewRest
    interval: 250
    onTriggered: {
      root.previewRests = true
      root.showHistory(false)
    }
  }
  // What a preview held back while out of sight goes once a screen shows it.
  onPreviewShownChanged: if (previewShown) {
    previewFeed.sendWaiting()
    askOvernight()
  }

  // ---- Changes to the lists

  // A stock chosen ends an add's hold on the place (`featuredTaken`).
  function feature(symbol, settles) {
    var s = String(symbol || "").toUpperCase()
    if (root.allSymbols.indexOf(s) < 0) return
    root.featuredTaken = null
    root.persist({ featured: s }, settles)
  }

  // From outside the list, its first or last row.
  function featureStep(delta) {
    var shown = root.view.shown
    if (shown.length === 0) return
    var at = shown.indexOf(root.view.featured)
    root.feature(at < 0 ? shown[delta > 0 ? 0 : shown.length - 1]
      : shown[(at + delta + shown.length) % shown.length], true)
  }

  function summon(symbol, range) {
    var values = {}
    var s = String(symbol || "").toUpperCase()
    if (s && root.allSymbols.indexOf(s) >= 0) {
      values.featured = s
      root.featuredTaken = null
    }
    if (History.historyRanges().indexOf(range) >= 0) values.range = range
    if (Object.keys(values).length) root.persist(values)
  }

  function setRange(value) {
    if (History.historyRanges().indexOf(value) >= 0) root.persist({ range: value }, true)
  }

  function addSymbol(symbol) {
    var s = String(symbol || "").trim().toUpperCase()
    if (s && s === root.previewSymbol && previewFeed.entries[s])
      feed.restore(s, previewFeed.quotes[s] || null, previewFeed.entries[s])
    // A symbol already in All is a row at once.
    if (s && root.allSymbols.indexOf(s) < 0 && root.arriving.indexOf(s) < 0 && !root.answered(s))
      root.arriving = root.arriving.concat([s])
    var previewed = s !== "" && s === root.previewSymbol
    var coming = previewed && root.arriving.indexOf(s) >= 0
    // From an add still on its way, hand back the stock featured before it.
    var taken = root.featuredTaken
    var before = taken && taken.symbol === root.view.featured && !feed.quotes[taken.symbol] ? taken.before : root.view.featured
    if (coming) root.featuredTaken = { symbol: s, before: before }
    var featureAdded = coming || (previewed && !!feed.quotes[s])
    var list = root.listName
    root.save(function(base) {
      var next = Settings.withSymbolAdded(base, s, list)
      return featureAdded ? Settings.withValues(next, { featured: s }) : next
    })
  }

  // `shown`: the rows as the surface shows them, whose neighbour is featured
  // next.
  function removeSymbol(symbol, shown) {
    var list = root.listName
    var rows = (shown || root.shown).slice()
    root.remove(symbol, function(base) { return Settings.withMembership(base, symbol, list, false, rows) })
  }

  // "" is All: unticking it is a removal, which can be undone.
  function setMembership(symbol, name, member, shown) {
    var rows = (shown || root.shown).slice()
    var change = function(base) { return Settings.withMembership(base, symbol, name, member, rows) }
    if (name === "" && !member) root.remove(symbol, change)
    else root.save(change)
  }

  function remove(symbol, change) {
    var before = root.fileSettings
    var quote = feed.quotes[symbol] || null
    var entry = feed.entries[symbol] || null
    root.save(change)
    root.lastRemoval = { symbol: symbol, before: before, left: root.fileSettings.featured, quote: quote, entry: entry }
  }

  // Watched again first (`askDue`), so a run landing before the restore's
  // own look at the schedule can't drop the ask as unwatched.
  function undoRemoval(symbol) {
    if (!root.lastRemoval || root.lastRemoval.symbol !== symbol) return
    var removal = root.lastRemoval
    // Only once.
    root.lastRemoval = null
    if (removal.quote) feed.restore(symbol, removal.quote, removal.entry)
    root.save(function(base) { return Settings.withRemovalUndone(base, removal.before, symbol, removal.left) })
    root.askDue()
    feed.ask([symbol], root.wallSecond())
  }

  // Members still arriving keep their places, so the saved order holds
  // every member.
  function setManualOrder(rows) {
    var list = root.listName
    var dragged = rows.slice()
    root.save(function(base) {
      var i = Settings.listIndex(base.lists, list)
      if (list !== "" && i < 0) return base
      var members = i >= 0 ? base.lists[i].symbols : base.symbols
      var next = dragged.filter(function(s) { return members.indexOf(s) >= 0 })
      for (var j = 0; j < members.length; j++)
        if (next.indexOf(members[j]) < 0) next.splice(Math.min(j, next.length), 0, members[j])
      return Settings.withManualOrder(base, next, list)
    })
  }

  function setOrder(order, reversed) {
    var list = root.listName
    root.save(function(base) { return Settings.withListOrder(base, order, list, reversed) })
  }

  function switchList(name) {
    root.persist({ list: name }, true)
  }

  // Returns why not, or "". With a symbol, from its lists: the list holds it.
  function createList(name, symbol) {
    var problem = Settings.listNameProblem(name, root.fileSettings.lists)
    if (problem === "") root.save(function(base) { return Settings.withListCreated(base, name, symbol) })
    return problem
  }

  // The new name takes the list's key before the save, so no view shows the
  // list under another key; the freed old name takes a new one after.
  function renameList(name, newName) {
    var problem = Settings.renameProblem(root.fileSettings, name, newName)
    var i = Settings.listIndex(root.fileSettings.lists, name)
    if (problem !== "" || i < 0) return problem
    var old = root.fileSettings.lists[i].name
    var now = Settings.listName(newName)
    if (old !== now) root.keyList(now, root.listKey(old))
    root.save(function(base) { return Settings.withListRenamed(base, name, newName) })
    if (old !== now) root.keyList(old, "#" + (++root.listKeyCount))
    return problem
  }

  function moveList(name, delta) {
    root.save(function(base) { return Settings.withListMoved(base, name, delta) })
  }

  function deleteList(name) {
    var i = Settings.listIndex(root.fileSettings.lists, name)
    if (i < 0) return
    var old = root.fileSettings.lists[i].name
    root.save(function(base) { return Settings.withListDeleted(base, name) })
    root.keyList(old, "#" + (++root.listKeyCount))
  }

  // ---- The lists file

  // Its reading and CAS publishing are `ListsFile`'s. The service keeps what
  // the file holds and the ways to change it.
  ListsFile {
    id: listsFile
    pluginId: root.pluginId
    onStarted: quotesCache.seed()
    onSaveChecked: function(saved) { root.saveChecked(saved) }
  }
  // Bindings, not aliases: an alias reads nothing until the file's own
  // bindings have run, and the view is worked out before that.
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

  // ---- The feeds

  // Pooled single-shot Timer scheduler shared by every pure-JS feed controller.
  property bool tearingDown: false
  property var timerPool: []
  Item { id: timerHost }
  Component { id: timerComp; Timer {} }
  function scheduleAfter(ms, fn) {
    if (root.tearingDown) return function() {}
    var t = root.timerPool.length > 0 ? root.timerPool.pop() : timerComp.createObject(timerHost)
    var active = true
    var handler = null
    handler = function() {
      t.triggered.disconnect(handler)
      if (!active) return
      active = false
      if (!root.tearingDown && root.timerPool.length < 32) root.timerPool.push(t)
      else t.destroy()
      if (!root.tearingDown) fn()
    }
    t.interval = Math.max(0, ms)
    t.repeat = false
    t.triggered.connect(handler)
    t.start()
    return function() {
      if (!active) return
      active = false
      t.stop()
      t.triggered.disconnect(handler)
      if (!root.tearingDown && root.timerPool.length < 32) root.timerPool.push(t)
      else t.destroy()
    }
  }
  function feedHost() {
    return {
      now: function() { return root.wallSecond() },
      nowMs: function() { return Date.now() },
      after: root.scheduleAfter,
      warn: function(msg) { console.warn(msg) }
    }
  }
  function createSearchFeed(cfg) {
    return Feeds.createSearchFeed({
      host: root.feedHost(),
      gate: yahooGateObj.ensureCore(),
      mayAsk: cfg && cfg.mayAsk,
      onAsked: cfg && cfg.onAsked,
      onEnded: cfg && cfg.onEnded,
      onAnswered: cfg && cfg.onAnswered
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
        g.gate = snap.gate
        g.pause = snap.pause
        g.paused = snap.paused
        g.pausedUntil = snap.pausedUntil
        g.loneOut = snap.loneOut
        g.warned = snap.warned
        g.silences = snap.silences
        g.pauses = snap.pauses
        g.budgetDueAt = snap.budgetDueAt
      } finally {
        g.syncing = false
      }
      if (didReopen) g.reopened()
    }
    function ensureCore() {
      if (core) return core
      core = Feeds.createGate({
        hostName: g.host,
        capacity: g.capacity,
        perMinute: g.perMinute,
        reserve: g.reserve,
        host: g.owner.feedHost(),
        onChange: g.sync
      })
      g.syncing = true
      g.gate = core.state().gate
      g.syncing = false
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
        host: qf.owner.feedHost(),
        gate: qf.gate ? qf.gate.ensureCore() : null,
        bulk: qf.bulk,
        reading: qf.reading,
        mayAsk: qf.mayAsk,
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
            qf.firstRun = s.firstRun
            qf.refreshRun = s.refreshRun
            qf.landing = s.landing
            qf.toJudge = s.toJudge
            qf.userOut = core.userOut()
            qf.busy = core.busy()
          } finally {
            qf.syncing = false
          }
        }
      })
      core.setCalendars(qf.calendars, qf.centExchanges)
      core.setListDates(qf.listDates)
      core.setFeatured(qf.featured)
      core.setWatched(qf.watched)
      core.setHolding(qf.holding)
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
        mode: bf.mode,
        host: bf.owner.feedHost(),
        gate: bf.gate ? bf.gate.ensureCore() : null,
        onChange: function(ch) {
          if (bf.owner.tearingDown) return
          bf.syncing = true
          try {
            var s = core.state
            bf.askedAt = s.askedAt
            if (ch.entries && bf.entries !== s.entries) bf.entries = s.entries
            bf.busy = core.busy()
          } finally {
            bf.syncing = false
          }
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

  FileView {
    id: calendarFile
    path: Qt.resolvedUrl("calendars.json")
    blockLoading: true
    printErrors: false
  }

  readonly property var calendars: {
    try { return JSON.parse(calendarFile.text()) } catch (e) { return null }
  }
  readonly property var centExchanges: Calendar.centExchanges(calendars)

  GateAdapter {
    id: yahooGateObj
    owner: root
    host: "Yahoo"
    onPausedChanged: {
      feed.onHostPaused()
      previewFeed.onHostPaused()
      historyFeed.onGatePaused()
      fundamentalsFeed.onGatePaused()
      root.releaseOrder()
    }
    onPausedUntilChanged: root.armClock()
    onBudgetDueAtChanged: root.armClock()
    // Yahoo answering again says the network is back.
    onReopened: {
      root.showHistory(false)
      fundamentalsFeed.retry()
      releaseFeed.askAgain()
      root.yahooBack()
    }
  }
  signal yahooBack()
  readonly property alias yahooGate: yahooGateObj
  // Stonks asks a few times a minute: the budget only stops a runaway.
  GateAdapter {
    id: robinhoodGateObj
    owner: root
    host: "Robinhood"
    capacity: 40
    perMinute: 20
    onPausedChanged: root.releaseOrder()
    onPausedUntilChanged: root.armClock()
    onBudgetDueAtChanged: root.armClock()
    onReopened: {
      overnightFeed.retryFailed()
      lastTradeFeed.retryFailed()
      Qt.callLater(root.askOvernight)
    }
  }
  GateAdapter {
    id: githubGateObj
    owner: root
    host: "GitHub"
    onPausedUntilChanged: root.armClock()
    onBudgetDueAtChanged: root.armClock()
  }

  QuoteFeedAdapter {
    id: feed
    owner: root
    symbols: root.ready ? root.allSymbols : []
    watched: root.watched
    featured: root.openSurfaces.length ? root.view.featured : root.barSymbol
    charted: root.withPill(root.chartedOnShow().filter(function(s) { return root.allSymbols.indexOf(s) >= 0 }))
    reading: function() { return Asks.readingOrder(feed.featured, root.sights, root.view.shown, root.allSymbols) }
    holding: root.drawing.length > 0
    onBusyChanged: Qt.callLater(root.releaseOrder)
    onLandingChanged: Qt.callLater(root.releaseOrder)
    mayAsk: function() { return !root.opening && root.screensClear() }
    gate: yahooGateObj
    centExchanges: root.centExchanges
    calendars: root.calendars
    listDates: listDateFeed.entries
  }
  readonly property var quotes: withLeaving(feed.quotes, "quote")
  readonly property var entries: withLeaving(feed.entries, "entry")
  readonly property var asked: feed.asked
  function mergedMaps(base, extra) {
    return Object.keys(extra).length === 0 ? base : Object.assign({}, base, extra)
  }
  // Those waiting on Yahoo, from when: freshness's overdue counts from it.
  readonly property var owed: mergedMaps(feed.owed, previewFeed.owed)
  // Those asked under `Freshness.ASKED_GRACE` ago.
  readonly property var asking: mergedMaps(feed.asking, previewFeed.asking)

  QtObject {
    id: historyFeed
    property var entries: ({})
    property var wanted: null
    property var job: null
    property int attempts: 0
    property bool waitingForBudget: false
    property bool busy: false
    readonly property int keep: 40
    property var inUse: root.chartsInUse
    property bool holding: root.drawing.length > 0
    property var core: null

    function ensureCore() {
      if (core) return core
      core = Feeds.createHistoryFeed({
        host: root.feedHost(),
        gate: yahooGateObj.ensureCore(),
        mayAsk: function() { return root.screensClear() },
        quoteFor: function(s) { return feed.quotes[s] || previewFeed.quotes[s] || null },
        onChange: function(ch) {
          if (root.tearingDown) return
          var s = core.state
          historyFeed.wanted = s.wanted
          historyFeed.job = s.job
          historyFeed.attempts = s.attempts
          historyFeed.waitingForBudget = s.waitingForBudget
          historyFeed.busy = core.busy()
          if (ch.entries && historyFeed.entries !== s.entries) historyFeed.entries = s.entries
        },
        onIdle: function() { if (!root.tearingDown) root.fetchAhead() },
        onMissed: function(key) {
          if (root.tearingDown) return
          var missed = Object.assign({}, root.aheadMissed)
          missed[key] = true
          root.aheadMissed = missed
        }
      })
      core.setCalendars(root.calendars, root.centExchanges)
      core.setInUse(historyFeed.inUse)
      core.setHolding(historyFeed.holding)
      return core
    }
    onInUseChanged: if (core) core.setInUse(inUse)
    onHoldingChanged: if (core) core.setHolding(holding)
    onEntriesChanged: {
      var next = Asks.nextHistory(root.historyCharts(), root.view.range, historyFeed.entries, root.historyOwed)
      if (next) historyFeed.request(next.symbol, root.view.range, next.force)
    }
    function keyFor(symbol, range) { return History.historyKey(symbol, range) }
    function request(symbol, range, force) { ensureCore().request(symbol, range, force) }
    function requestAhead(symbols, range) { ensureCore().requestAhead(symbols, range) }
    function clear() { if (core) core.clear() }
    function sendWaiting() { if (core) core.sendWaiting() }
    function onGatePaused() { if (core) core.onGatePausedChanged() }
    function syncCalendars() { if (core) core.setCalendars(root.calendars, root.centExchanges) }
    function destroyCore() { if (core) { core.destroy(); core = null } }
  }
  readonly property var histories: historyFeed.entries
  readonly property var fundamentals: fundamentalsFeed.entries

  QuoteFeedAdapter {
    id: previewFeed
    owner: root
    symbols: root.previewRests && root.previewSymbol !== "" && root.allSymbols.indexOf(root.previewSymbol) < 0
      ? [root.previewSymbol] : []
    mayAsk: function() { return root.previewShown && root.screensClear() }
    gate: yahooGateObj
    centExchanges: root.centExchanges
    calendars: root.calendars
    listDates: listDateFeed.entries
    bulk: false
    onQuotesChanged: root.askOvernight()
  }
  readonly property var previewEntries: previewFeed.entries

  function chartedOnShow() {
    return root.openSurfaces.length > 0 ? [root.view.featured].concat(root.previewShown ? [root.previewSymbol] : []) : []
  }
  // With nothing open it reads no quote, so the pill's prices don't work it
  // out again.
  readonly property var fundamentalsWanted: {
    var charted = root.chartedOnShow()
    return charted.length > 0 ? Asks.fundamentalsWanted(charted, feed.quotes, previewFeed.quotes) : []
  }
  QtObject {
    id: fundamentalsFeed
    property var entries: ({})
    property var wanted: root.fundamentalsWanted
    property bool waitingForBudget: false
    property bool syncing: false
    property var core: null

    function ensureCore() {
      if (core) return core
      core = Feeds.createFundamentalsFeed({
        host: root.feedHost(),
        gate: yahooGateObj.ensureCore(),
        mayAsk: function() { return root.screensClear() },
        onChange: function(ch) {
          if (root.tearingDown) return
          fundamentalsFeed.syncing = true
          try {
            var s = core.state
            fundamentalsFeed.waitingForBudget = s.waitingForBudget
            if (ch.entries && fundamentalsFeed.entries !== s.entries) fundamentalsFeed.entries = s.entries
          } finally {
            fundamentalsFeed.syncing = false
          }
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

  BatchFeedAdapter {
    id: listDateFeed
    owner: root
    mode: "listDates"
    gate: robinhoodGateObj
    onEntriesChanged: Qt.callLater(root.askOvernight)
    onBusyChanged: Qt.callLater(root.releaseOrder)
  }
  BatchFeedAdapter {
    id: overnightFeed
    owner: root
    mode: "overnight"
    gate: robinhoodGateObj
    holding: root.drawing.length > 0
    onEntriesChanged: {
      if (root.seedPending && root.openSurfaces.length === 0)
        root.updateOvernightSets([root.barSymbol])
      else
        root.updateOvernightSets()
      root.joinNights()
      Qt.callLater(root.askOvernight)
    }
    onBusyChanged: Qt.callLater(root.releaseOrder)
  }
  BatchFeedAdapter {
    id: lastTradeFeed
    owner: root
    mode: "lastTrade"
    gate: robinhoodGateObj
    holding: root.drawing.length > 0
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
  // Robinhood's trades with each listing's last trade from its quote
  // (`Overnight.joinedNights`), set only when one changes.
  property var nights: ({})
  property var joins: ({})
  function joinNights() {
    var joined = Overnight.joinedNights(overnightFeed.entries, lastTradeFeed.entries, Overnight.overnightMarket(root.calendars),
      { nights: root.nights, joins: root.joins })
    root.joins = joined.joins
    if (joined.nights !== root.nights) root.nights = joined.nights
  }
  onCalendarsChanged: {
    historyFeed.syncCalendars()
    if (root.seedPending && root.openSurfaces.length === 0) {
      updateOvernightSets([root.barSymbol])
      root.seedIndex = 0
    } else {
      updateOvernightSets()
    }
    joinNights()
  }
  // Whether the night trades now, and the listings whose newest price may
  // be a trade Robinhood failed to send meanwhile: their "!".
  readonly property int nightStart: {
    var cal = Overnight.overnightMarket(calendars)
    var night = cal ? Overnight.nightAt(cal, now) : null
    return night && night.open ? night.start : 0
  }
  readonly property bool nightTrading: nightStart > 0
  readonly property var nightFailed: Overnight.nightFailures(overnightFeed.entries, lastTradeFeed.entries, nightTrading,
    Overnight.overnightMarket(calendars), nightStart)
  // The feeds themselves, for whoever waits until no run is out.
  readonly property var feeds: ({ quotes: feed, preview: previewFeed, overnight: overnightFeed, lastTrade: lastTradeFeed, listDates: listDateFeed })
  // By Yahoo's quote, never Robinhood's answer: Robinhood is asked each
  // one's trades, which say whether it trades at night. Kept as the same
  // arrays while membership is unchanged so a quote batch never wakes
  // askOvernight() or sayFills() without a real change.
  property var overnightSymbols: []
  property var nightSymbols: []
  // Newest Yahoo pre-market hole across `overnightSymbols`, cached per quote
  // batch so clock ticks never scan all 152 quotes in `askOvernight`.
  property var rawYahooHole: null
  function updateOvernightSets(subset) {
    var quotes = feed.quotes
    var cals = root.calendars
    var list = subset || root.allSymbols
    var nextOver = []
    var newestHole = null
    for (var i = 0; i < list.length; i++) {
      var s = list[i]
      var q = quotes[s]
      if (q && Overnight.hasOvernight(q, cals)) {
        nextOver.push(s)
        var h = Overnight.yahooHole(q)
        if (h !== null && (newestHole === null || h > newestHole)) newestHole = h
      }
    }
    root.rawYahooHole = newestHole
    if (nextOver.length !== root.overnightSymbols.length
        || nextOver.some(function(s, idx) { return s !== root.overnightSymbols[idx] }))
      root.overnightSymbols = nextOver
    var cal = Overnight.overnightMarket(cals)
    var entries = overnightFeed.entries
    var nextNight = []
    for (var j = 0; j < root.overnightSymbols.length; j++) {
      var ns = root.overnightSymbols[j]
      if (Overnight.tradesAtNight(entries[ns], cal)) nextNight.push(ns)
    }
    if (nextNight.length !== root.nightSymbols.length
        || nextNight.some(function(s, idx) { return s !== root.nightSymbols[idx] }))
      root.nightSymbols = nextNight
  }
  // Where Robinhood's trades fill stretches Yahoo left empty, each logged
  // once. Worked out again for a stock only when its quote or trades change:
  // 150 stocks take about 28 ms of the shell's thread. Neither notifies.
  readonly property var fills: ({})
  readonly property var saidFills: ({})
  readonly property var fillsFrom: [nightSymbols, feed.quotes, overnightFeed.entries, previewFeed.quotes, previewSymbol]
  onFillsFromChanged: Qt.callLater(root.sayFills)
  function sayFills() {
    var previewed = root.previewSymbol
    var atNight = !!previewed && Overnight.tradesAtNight(overnightFeed.entries[previewed], Overnight.overnightMarket(root.calendars))
    var preview = atNight && root.allSymbols.indexOf(previewed) < 0 ? previewFeed.quotes[previewed] : null
    var symbols = preview ? root.nightSymbols.concat([previewed]) : root.nightSymbols
    symbols.forEach(function(symbol) {
      var quote = symbol === previewed && preview ? preview : feed.quotes[symbol]
      var night = overnightFeed.entries[symbol]
      var had = root.fills[symbol]
      if (!quote || !night || (had && had.quote === quote && had.bars === night.bars)) return
      var stretches = Overnight.filledStretches(quote, night.bars)
      root.fills[symbol] = { quote: quote, bars: night.bars, stretches: stretches }
      stretches.forEach(function(stretch) {
        var key = symbol + " " + stretch.from + " " + stretch.to
        if (root.saidFills[key]) return
        root.saidFills[key] = true
        var sessions = []
        stretch.bars.forEach(function(b) {
          var name = b.s === "pre" ? "pre-market" : "after-hours"
          if (sessions.indexOf(name) < 0) sessions.push(name)
        })
        console.warn("stonks: " + symbol + " filled from Robinhood's " + stretch.bars.length + " " + sessions.join(" and ") + " trades between "
          + new Date(stretch.from * 1000).toISOString() + " and " + new Date(stretch.to * 1000).toISOString() + ", where Yahoo sent no bar")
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
      core = Feeds.createReleaseFeed({
        host: root.feedHost(),
        gate: githubGateObj.ensureCore(),
        mayAsk: function() { return root.screensClear() },
        onChange: function(v) { if (!root.tearingDown) releaseFeed.version = v }
      })
      return core
    }
    onReadyChanged: if (ready || core) ensureCore().setReady(ready)
    function sendWaiting() { if (core) core.sendWaiting() }
    function askAgain() { if (core) core.askAgain() }
    function destroyCore() { if (core) { core.destroy(); core = null } }
  }
  // "" until GitHub names one.
  readonly property alias mainVersion: releaseFeed.version

  // ---- What is asked, and when

  // A pin can be outside the list on show. Count the pill on any number
  // of screens once, and never as a reason to ask for history or fundamentals.
  function withPill(symbols) {
    return root.pillInBar && symbols.indexOf(root.barSymbol) < 0 ? symbols.concat([root.barSymbol]) : symbols
  }
  property var pills: []
  property var pillLines: []
  function pillShown(pill, shown, wantsLine) {
    var others = root.pills.filter(function(p) { return p !== pill })
    root.pills = shown ? others.concat([pill]) : others
    var otherLines = root.pillLines.filter(function(p) { return p !== pill })
    root.pillLines = shown && wantsLine ? otherLines.concat([pill]) : otherLines
  }
  readonly property bool pillInBar: pills.length > 0
  readonly property bool pillWantsLine: pillLines.length > 0
  // Precomputed once across all monitor pills when at least one shows a line.
  readonly property var barLineCache: ({ symbol: "", quote: null, bars: null, through: null, start: null, end: null, tonight: null, litFrom: null, day: null, geometry: null, out: null })
  readonly property var barLine: {
    if (!pillWantsLine || !barSymbol) return null
    var q = quotes[barSymbol] || null
    if (!q) return null
    var next = Chart.lineDay(barSymbol, q, nights, calendars, dayClock)
    if (!next) return null
    var night = nights ? nights[barSymbol] : null
    var bars = night ? night.bars : null
    var through = night ? night.through : null
    var start = next.axis ? next.axis.start : null
    var end = next.axis ? next.axis.end : null
    var tonight = next.tonight !== undefined ? next.tonight : null
    var litFrom = next.litFrom !== undefined ? next.litFrom : null
    var c = barLineCache
    if (c.out && c.symbol === barSymbol && c.quote === q && c.bars === bars
        && c.through === through && c.start === start && c.end === end
        && c.tonight === tonight && c.litFrom === litFrom)
      return c.out
    var geom = next.points.length ? Chart.chartGeometry(next, calendars) : null
    c.symbol = barSymbol; c.quote = q; c.bars = bars; c.through = through
    c.start = start; c.end = end; c.tonight = tonight; c.litFrom = litFrom
    c.day = next; c.geometry = geom; c.out = { day: next, geometry: geom }
    return c.out
  }
  onBarSymbolChanged: {
    if (root.seedPending && root.openSurfaces.length === 0) {
      updateOvernightSets([barSymbol])
      workOutNewestBar()
    }
    if (pillInBar) {
      askDue()
      askOvernight()
      armClockSoon()
    }
  }
  onPillInBarChanged: {
    askDue()
    askOvernight()
  }

  property var watched: []

  // `askDue` reads the wall clock, which `now` trails between ticks while
  // nothing is open.
  property int dueAt: 0
  property int askedMinute: -1
  function askDue() {
    if (!root.ready) return
    var now = root.wallSecond()
    root.askedMinute = Math.floor(now / 60)
    var open = root.openSurfaces.length > 0
    var featured = root.pillInBar ? root.barSymbol : root.view.featured
    var calNow = Asks.calendarsAt(root.calendars, now)
    var watched = Asks.watchedSymbols(root.allSymbols, root.pillInBar ? featured : "", open)
    if (watched.join(",") !== root.watched.join(",")) root.watched = watched
    var asks = Asks.quotesDue(watched, feed.entries, feed.asked, feed.quotes, root.chartedOnShow(), featured, now, root.refreshIntervalSec, calNow)
    root.dueAt = asks.next
    if (asks.due.length > 0) feed.ask(asks.due, now)
  }
  onPreviewRestsChanged: if (previewRests && allSymbols.indexOf(previewSymbol) >= 0) askDue()
  onRefreshIntervalSecChanged: askDue()
  // Robinhood's questions go side by side, so a 1D chart waits for one
  // answer, never two in a row.
  function askOvernight() {
    if (!root.ready || root.opening) return
    var open = root.openSurfaces.length > 0
    var asking = root.robinhoodAsking()
    var asks = Asks.overnightAsks(asking)
    var lastTrades = Asks.lastTradeAsks(asking, asks && !overnightFeed.busy ? asks.trades : [])
    root.lastTradeDueAt = Asks.lastTradeNext(asking)
    root.overnightDueAt = Asks.overnightNext(asking)
    if ((!asks && lastTrades.length === 0) || !root.screensClear()) return
    // The pill's own ask waits for a request already out.
    if (!open && (listDateFeed.busy || overnightFeed.busy || lastTradeFeed.busy)) return
    // After a pause one request goes alone. While it is out, the other asks
    // wait for its answer rather than fail unasked and wait five minutes.
    if (robinhoodGateObj.loneOut) return
    if (asks) {
      listDateFeed.fetch(asks.listDates, root.now)
      if (robinhoodGateObj.loneOut) return
      overnightFeed.fetch(asks.trades, root.now)
      if (robinhoodGateObj.loneOut) return
    }
    lastTradeFeed.fetch(lastTrades, root.now)
  }
  // When the next Robinhood quote or overnight refresh falls due, so the
  // clock wakes at its exact second.
  property int lastTradeDueAt: 0
  property int overnightDueAt: 0
  onLastTradeDueAtChanged: armClock()
  onOvernightDueAtChanged: armClock()
  function overnightWanted() {
    var asking = root.robinhoodAsking()
    return !!Asks.overnightAsks(asking) || Asks.lastTradeAsks(asking, []).length > 0
  }
  function robinhoodAsking() {
    var previewed = root.previewSymbol
    return {
      open: root.openSurfaces.length > 0,
      pill: root.pillInBar,
      featured: root.openSurfaces.length ? root.view.featured : root.barSymbol,
      quoteEntries: feed.entries,
      quotes: feed.quotes,
      yahooHole: root.rawYahooHole,
      rawYahooHole: root.rawYahooHole,
      overnightSymbols: root.overnightSymbols,
      listSymbols: root.withPill(root.view.rows),
      allSymbols: root.allSymbols,
      inSight: root.withPill(root.rowsInSight()),
      preview: previewed,
      previewShown: root.previewShown,
      // By search's result before its quote, so Robinhood is asked as Yahoo is.
      previewQuote: previewFeed.quotes[previewed] || feed.quotes[previewed] || root.previewResult,
      listDates: listDateFeed.entries,
      nights: overnightFeed.entries,
      lastTrades: lastTradeFeed.entries,
      probe: robinhoodGateObj.paused && !robinhoodGateObj.loneOut && root.now >= robinhoodGateObj.pausedUntil,
      interval: root.refreshIntervalSec,
      now: root.now,
      calendars: root.calendars
    }
  }
  onOvernightSymbolsChanged: askOvernight()

  // One request per change of symbol or range, read from the view, so both
  // together never ask for a mixed pair.
  property string chartOnShow: ""
  onViewChanged: {
    keepDay(view.featured, view.chart)
    var chart = view.featured + "|" + view.range
    if (chart === chartOnShow) return
    var prev = chartOnShow !== "" ? chartOnShow.split("|") : ["", ""]
    var featuredChanged = chartOnShow === "" || prev[0] !== view.featured
    var rangeLeft = chartOnShow !== "" && prev[1] !== view.range
    chartOnShow = chart
    if (root.featuredTaken && view.featured !== root.featuredTaken.symbol) root.featuredTaken = null
    // Their keys name the range, so missed charts on the last are tried
    // again on a return; charts fetched ahead stay, for the cache to let go.
    if (rangeLeft) root.aheadMissed = ({})
    showHistory(false)
    if (featuredChanged && root.openSurfaces.length) {
      askDue()
      askOvernight()
    }
  }

  // Written once the turn is over: an undo restores the quote before All
  // takes the symbol back, and a write between them left it out.
  onQuotesChanged: {
    if (root.openSurfaces.length === 0 && !root.seeded && root.allSymbols.length > 1) {
      updateOvernightSets([root.barSymbol])
      workOutNewestBar()
      root.seedPending = true
      root.seedIndex = 0
      seedSliceTimer.restart()
    } else if (root.seedPending && root.openSurfaces.length === 0) {
      updateOvernightSets([root.barSymbol])
      workOutNewestBar()
      root.seedIndex = 0
    } else {
      updateOvernightSets()
      workOutNewest()
    }
    settleArrivals()
    Qt.callLater(quotesCache.flush)
  }
  // Every run's answers land here, a quote changed or not. Once the run has
  // left the feed's asks, the clock catches up and the next ask falls due.
  onEntriesChanged: {
    settleArrivals()
    Qt.callLater(quotesCache.flush)
    Qt.callLater(answersLanded)
  }
  function answersLanded() {
    root.tick()
    root.askDue()
    // The pill's first live answer asks Robinhood for it at once.
    root.askOvernight()
  }
  onAllSymbolsChanged: {
    if (root.seedPending && root.openSurfaces.length === 0) {
      updateOvernightSets([root.barSymbol])
      workOutNewestBar()
      root.seedIndex = 0
    } else {
      updateOvernightSets()
      workOutNewest()
    }
    settleArrivals()
    Qt.callLater(forgetLeft)
  }
  onPreviewSymbolChanged: Qt.callLater(forgetLeft)
  onLastRemovalChanged: Qt.callLater(forgetLeft)

  // Robinhood's answers outlive a symbol until they'd be asked again anyway,
  // so one added back meanwhile asks Robinhood nothing.
  function forgetLeft() {
    var now = root.wallSecond()
    var removed = root.lastRemoval ? root.lastRemoval.symbol : ""
    var keep = function(s) { return root.allSymbols.indexOf(s) >= 0 || s === root.previewSymbol || s === removed || (s in root.leaving) }
    var keepDay = function(s) { return s === root.view.featured || s === root.previewSymbol || s === removed || root.rowsInSight().indexOf(s) >= 0 }
    for (var symbol in root.builtDays) if (!keepDay(symbol)) delete root.builtDays[symbol]
    for (var gone in root.fills) if (!keep(gone)) delete root.fills[gone]
    // A fill is said once while it's on a chart.
    for (var said in root.saidFills) {
      var part = said.split(" ")
      var filled = root.fills[part[0]]
      if (!filled || !filled.stretches.some(function(s) { return String(s.from) === part[1] && String(s.to) === part[2] })) delete root.saidFills[said]
    }
    var missed = Object.keys(root.aheadMissed).filter(function(key) { return keep(key.split("|")[0]) })
    if (missed.length < Object.keys(root.aheadMissed).length) {
      var still = {}
      missed.forEach(function(key) { still[key] = true })
      root.aheadMissed = still
    }
    var prune = function(cache, fresh) {
      var next = {}
      var dropped = false
      for (var s in cache.entries) {
        if (keep(s) || fresh(cache.entries[s])) next[s] = cache.entries[s]
        else dropped = true
      }
      if (dropped) cache.entries = next
    }
    prune(fundamentalsFeed, function() { return false })
    prune(listDateFeed, function(entry) { return !!entry.at && now - entry.at < Overnight.LIST_DATE_INTERVAL })
    prune(overnightFeed, function(entry) { return !!entry.at && now - entry.at < Overnight.OVERNIGHT_INTERVAL })
    prune(lastTradeFeed, function(entry) { return now - entry.at < root.refreshIntervalSec })
  }

  // A user's refresh. A host paused for no answer is tried at once. While
  // every screen is off, the history and trades are owed until one is on.
  property bool refreshOwed: false
  function refresh() {
    if (!root.ready) return
    yahooGateObj.retryNow()
    robinhoodGateObj.retryNow()
    var now = root.wallSecond()
    feed.ask(Asks.refreshQuotes(root.watched, feed.entries, now), now, true)
    fundamentalsFeed.retry()
    if (!root.screensClear()) {
      root.refreshOwed = true
      return
    }
    root.refreshRest()
  }
  // Only the charts on show: the rows' trades come on their own five-minute
  // asks, and for 150 rows they are two answers of 4 MB each. While a night
  // trades, the last trades of what Robinhood's quote is asked about, the
  // same second as those trades: one asked over 10 s ago, or failed.
  function refreshRest() {
    var now = root.wallSecond()
    root.showHistory(true)
    var trades = Asks.refreshTrades(root.withPill(root.chartsOnShow()), root.overnightSymbols, overnightFeed.askedAt, now,
      root.rowsInSight(), overnightFeed.entries)
    if (trades.length > 0 && !robinhoodGateObj.loneOut) overnightFeed.fetch(trades, now)
    if (robinhoodGateObj.loneOut) return
    var entries = lastTradeFeed.entries
    var lastTrades = Asks.lastTradeListings(root.robinhoodAsking()).filter(function(s) {
      return !entries[s] || entries[s].status === "failed" || now - entries[s].at > Asks.REFRESH_AGAIN
    })
    if (lastTrades.length > 0) lastTradeFeed.fetch(lastTrades, now)
  }

  // "Refreshing" while a request a user's refresh made is out, whatever its
  // answer says. One Yahoo's pause or the screens hold is not out.
  readonly property bool refreshing: {
    var job = historyFeed.job
    return feed.userOut || (!!job && !job.ahead && historyFeed.attempts > 0 && job.charts[0].key in root.historyOwed
      && historyFeed.entries[job.charts[0].key] === root.historyOwed[job.charts[0].key])
  }

  property var historyOwed: ({})

  // The day needs no history, nor does the pill, which always shows the
  // day. With nothing named next, the last chart, the preview's, goes.
  function showHistory(force) {
    if (!root.ready) return
    var charts = root.historyCharts()
    if (charts.length === 0) {
      root.historyOwed = ({})
      historyFeed.clear()
      return
    }
    var range = root.view.range
    if (force) root.historyOwed = Asks.historyOwing(charts, range, historyFeed.entries, root.wallSecond())
    var next = Asks.nextHistory(charts, range, historyFeed.entries, root.historyOwed)
      || { symbol: charts[charts.length - 1], force: false }
    historyFeed.request(next.symbol, range, next.force)
  }

  // The quote stays live while the reader retries just the missing range.
  readonly property string historyRequest: historyFeed.wanted && !historyFeed.wanted.ahead
    ? historyFeed.wanted.charts[0].key : ""
  function retryHistory(symbol) {
    yahooGateObj.retryNow()
    historyFeed.request(symbol, view.range, true)
  }

  // A range on show is asked again as its market moves it, so its line and
  // its low and high keep up: one chart's at a time, when the feed is idle.
  function refreshRange() {
    if (!root.ready || historyFeed.busy) return
    var range = root.view.range
    var stale = Asks.staleHistory(root.historyCharts(), range, historyFeed.entries, feed.quotes, previewFeed.quotes,
      root.wallSecond(), root.calendars)
    if (stale !== "" && root.screensClear()) historyFeed.request(stale, range, false)
  }

  // The featured symbol is already an add from search on its way
  // (`addSymbol`), so its preview's fetch goes on as the featured stock's.
  function chartsOnShow() {
    return Asks.chartsOnShow(root.openSurfaces, root.view.featured, root.previewSymbol, root.previewSurface, root.previewShown)
  }

  function historyCharts() {
    return Asks.historyCharts(root.chartsOnShow(), root.view.range)
  }

  // Each open surface's rows in sight, top first: an open asks for their
  // quotes first, Robinhood's trades only for them, and on a range their
  // charts are fetched ahead of a click.
  property var sights: []
  property string sightsList: ""
  // Charts with no good answer, not asked ahead again on this range.
  property var aheadMissed: ({})
  function rowsSeen(surface, symbols) {
    var prev = null
    var others = []
    for (var i = 0; i < root.sights.length; i++) {
      if (root.sights[i].surface === surface) prev = root.sights[i].symbols
      else others.push(root.sights[i])
    }
    var next = symbols.length ? others.concat([{ surface: surface, symbols: symbols }]) : others
    if (next.length === 0 && root.sights.length === 0) return
    var same = !!prev && prev.length === symbols.length && prev.every(function(s, idx) { return s === symbols[idx] })
    var switched = symbols.length > 0 && root.sightsList !== root.listName
    if (same && !switched) return
    var first = root.sights.length === 0 && next.length > 0
    if (symbols.length > 0) root.sightsList = root.listName
    else if (next.length === 0) root.sightsList = ""
    root.sights = next
    if (first || switched) root.askOvernight()
    if (next.length > 0) aheadDebounce.restart()
    else aheadDebounce.stop()
  }
  Timer {
    id: aheadDebounce
    interval: 150
    onTriggered: {
      root.askOvernight()
      root.fetchAhead()
    }
  }
  function rowsInSight() {
    var rows = []
    root.sights.forEach(function(sight) { rows = rows.concat(sight.symbols) })
    return rows
  }

  function aheadRows() {
    return Asks.aheadRows(root.openSurfaces.length > 0, root.view.range, root.historyCharts(), root.sights, historyFeed.keep)
  }

  // The cache never lets these go for another.
  readonly property var chartsInUse: root.historyCharts().concat(root.aheadRows()).map(function(s) {
    return historyFeed.keyFor(s, root.view.range)
  })

  // What a run leaves goes when the feed is idle again, or on the clock.
  function fetchAhead() {
    aheadDebounce.stop()
    if (!root.ready || historyFeed.busy || root.screensOff || !yahooGateObj.spare()) return
    var range = root.view.range
    var charts = Asks.aheadCharts(root.aheadRows(), range, historyFeed.entries, root.aheadMissed)
    if (charts.length === 0 || !root.screensClear()) return
    historyFeed.requestAhead(charts, range)
  }

  // ---- The saved prices

  // Their reading, their handing to the feed and their async writing live in
  // `QuotesCache` (which also serves as the cache writer for `Sounds`).
  QuotesCache {
    id: quotesCache
    pluginId: root.pluginId
    quoteFeed: feed
    clock: root
    listsReady: root.ready
    opening: root.opening
    answering: !yahooGateObj.paused && !root.screensOff
  }
  readonly property alias files: quotesCache
  // The feed holds the saved prices, so what of them is due is asked.
  readonly property bool seeded: quotesCache.seeded
  onSeededChanged: if (seeded) askDue()

  // ---- The screens

  // The window's host, which asks Hyprland whether every screen is off. A
  // scheduled request goes only on an answer under a second old; an older
  // one is asked again, and its answer lets what waits go.
  property var screens: null
  readonly property bool screensOff: !!root.screens && root.screens.screensOff
  property real screensAnsweredMs: 0
  function screensClear() {
    if (!root.screens) return true
    if (Date.now() - root.screensAnsweredMs < 1000) return !root.screensOff
    return !root.screens.askScreens()
  }
  Connections {
    target: root.screens
    function onScreensAnswered() { Qt.callLater(root.screensAnswered) }
  }
  function screensAnswered() {
    root.screensAnsweredMs = Date.now()
    if (root.screensOff) return
    feed.sendWaiting()
    previewFeed.sendWaiting()
    historyFeed.sendWaiting()
    fundamentalsFeed.sendWaiting()
    root.screensReady()
    root.askOvernight()
    if (root.refreshOwed) {
      root.refreshOwed = false
      root.refreshRest()
    }
    root.refreshRange()
    root.fetchAhead()
    releaseFeed.sendWaiting()
  }
  signal screensReady()

  // ---- The clock

  // The wall clock in seconds, read only in `wallSecond`: the desktop's,
  // unless a walk hands in its own.
  property var wallClock: null
  function wallSecond() { return wallClock ? wallClock() : Math.floor(Date.now() / 1000) }
  property int now: wallSecond()

  // Each minute boundary, and sooner at exact deadlines (next quote due,
  // Robinhood overnight/last-trade due, pause or budget end, overdue "!",
  // stale "As of" transition, or 5 s bell window end). Paused while every
  // screen is off.
  readonly property int clockInterval: clock.running ? clock.interval : 0
  function bellWindowEndAt(now) {
    if (root.openSurfaces.length === 0) return 0
    var sym = root.view.featured
    var q = sym ? feed.quotes[sym] : null
    if (!q || q.crypto) return 0
    var atNight = root.nightSymbols.indexOf(sym) >= 0
    return Overnight.marketAsleep(q, atNight, now, root.calendars) !== Overnight.marketAsleep(q, atNight, now - 5, root.calendars) ? now + 5 : 0
  }
  function newestStaleAt(symbols, now) {
    var trades = root.newestTrades
    var at = 0
    for (var i = 0; i < symbols.length; i++) {
      var sym = symbols[i]
      var nt = trades[sym]
      if (!nt && sym === root.previewSymbol) {
        var pq = previewFeed.quotes[sym]
        if (pq) nt = Chart.newestTradeOf(sym, pq, root.nights, root.calendars)
      }
      if (!nt || nt.phase !== "overnight" || nt.t === null || nt.t === undefined) continue
      var stamp = nt.t + Overnight.OVERNIGHT_AS_OF + 1
      var due = stamp > now ? stamp : nt.t + Overnight.OVERNIGHT_STALE + 1
      if (due > now && (!at || due < at)) at = due
    }
    return at
  }
  function tick() {
    root.now = root.wallSecond()
    root.armClock()
  }
  property bool clockPending: false
  function armClockSoon() {
    if (clockPending) return
    clockPending = true
    Qt.callLater(function() {
      if (!root.clockPending) return
      root.clockPending = false
      root.armClock()
    })
  }
  function armClock() {
    clockPending = false
    if (!root.ready) return
    if (root.screensOff) {
      clock.stop()
      return
    }
    // A chart and its row (or the same stock in both surfaces) share one deadline.
    var visible = Array.from(new Set(root.withPill(root.chartsOnShow().concat(root.rowsInSight()))))
    var nowMs = root.wallClock ? root.wallSecond() * 1000 : Date.now()
    clock.interval = Asks.clockWait(root.openSurfaces.length > 0, nowMs, root.now,
      [root.dueAt, root.lastTradeDueAt, root.overnightDueAt,
        yahooGateObj.pausedUntil, robinhoodGateObj.pausedUntil, githubGateObj.pausedUntil,
        yahooGateObj.budgetDueAt, robinhoodGateObj.budgetDueAt, githubGateObj.budgetDueAt,
        Freshness.overdueAt(root.owed, root.now),
        Freshness.staleAt(feed.quotes, visible, root.now, calendars),
        root.newestStaleAt(visible, root.now),
        root.bellWindowEndAt(root.now)])
    clock.restart()
  }
  onDueAtChanged: armClockSoon()
  onOwedChanged: armClockSoon()
  onNewestTradesChanged: armClockSoon()
  onReadyChanged: armClock()
  // Each step also tries the next chart ahead, which may have waited on
  // Yahoo's budget.
  Timer {
    id: clock
    onTriggered: {
      root.tick()
      root.fetchAhead()
    }
  }
  onNowChanged: {
    yahooGateObj.clearExpiredBudget(root.now)
    feed.sendWaiting()
    previewFeed.sendWaiting()
    if (historyFeed.waitingForBudget) historyFeed.sendWaiting()
    fundamentalsFeed.tick()
    if (fundamentalsFeed.waitingForBudget) fundamentalsFeed.sendWaiting()
    robinhoodGateObj.clearExpiredBudget(root.now)
    githubGateObj.clearExpiredBudget(root.now)
    releaseFeed.sendWaiting()
    stepDayClock()
    askOvernight()
    if (!root.opening && ((root.dueAt > 0 && root.now >= root.dueAt) || Math.floor(root.now / 60) !== root.askedMinute)) askDue()
    if (Math.floor(root.now / 60) !== root.prunedMinute) {
      root.prunedMinute = Math.floor(root.now / 60)
      forgetLeft()
      refreshRange()
    }
    if (root.refreshOwed && root.screensClear()) {
      root.refreshOwed = false
      root.refreshRest()
    }
    quotesCache.flush()
  }

  // Post-suspend or timezone resync (called via IPC `resync`).
  function resync() {
    if (!root.ready) return
    root.tick()
    root.stepDayClock()
    root.askDue()
    root.askOvernight()
    root.refreshRange()
    root.armClock()
  }

  // Instant post-wake recovery when Quickshell.Networking reaches Full:
  // clears offline ("none") pauses without touching server 429/503 refusals.
  function networkOnline() {
    if (!root.ready) return
    var yCleared = yahooGateObj.clearOffline()
    var rCleared = robinhoodGateObj.clearOffline()
    githubGateObj.clearOffline()
    if (yCleared || rCleared || root.openSurfaces.length > 0 || root.pillInBar) {
      root.tick()
      root.askDue()
      feed.sendWaiting()
      previewFeed.sendWaiting()
      root.askOvernight()
      root.showHistory(false)
      fundamentalsFeed.retry()
      releaseFeed.askAgain()
      if (yCleared) root.yahooBack()
    }
  }

  // Feature-probe Quickshell.Networking at runtime so Omarchy 4.0.6 compiles
  // cleanly without a hard top-level import.
  property var netProbe: null
  function attachNetworking() {
    try {
      var probe = Qt.createQmlObject(
        'import QtQuick; import Quickshell.Networking; QtObject {'
        + ' readonly property bool full: Networking.connectivity === NetworkConnectivity.Full;'
        + ' signal online();'
        + ' onFullChanged: if (full) online()'
        + ' }', root, "netProbe")
      if (probe) {
        root.netProbe = probe
        root.netProbe.online.connect(root.networkOnline)
      }
    } catch (e) {}
  }

  property int prunedMinute: -1
  // The clock five minutes at a time, which turns 1D's day at the open and
  // carries the hours after its close on to now (`Day.dayChart`,
  // `Day.sessionDay`): the pill's line follows it while a screen is on, and
  // the panel's and window's chart and rows (`viewDayClock`) only while one
  // is open, so nothing rebuilds for a surface no screen shows.
  property int dayClock: 0
  property int viewDayClock: 0
  function stepDayClock() {
    if (root.screensOff) return
    var at = root.now - root.now % 300
    if (at !== root.dayClock) root.dayClock = at
    if (root.openSurfaces.length > 0 && root.viewDayClock !== root.dayClock) root.viewDayClock = root.dayClock
  }
  onScreensOffChanged: {
    stepDayClock()
    if (root.screensOff) clock.stop()
    else root.tick()
  }
  onOpenSurfacesChanged: {
    stepDayClock()
    armClock()
  }
  Component.onCompleted: {
    stepDayClock()
    attachNetworking()
  }
  Component.onDestruction: {
    root.tearingDown = true
    feed.destroyCore()
    previewFeed.destroyCore()
    historyFeed.destroyCore()
    fundamentalsFeed.destroyCore()
    overnightFeed.destroyCore()
    lastTradeFeed.destroyCore()
    listDateFeed.destroyCore()
    releaseFeed.destroyCore()
  }
}
