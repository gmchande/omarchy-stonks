pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "ChartSound.js" as ChartSound
import "Figures.js" as Figures
import "Format.js" as Format
import "Quote.js" as Quote
import "History.js" as History
import "Layout.js" as Layout
import "Market.js" as Market
import "Overnight.js" as Overnight
import "Settings.js" as Settings
import QtQuick.Controls as Controls

// The body shared by Panel and App. Holds a single immutable live snapshot
// from Service while closed, manages overlays through a single `overlayMode`
// enum + `popupMenu` enum, and hosts the Hero, Watchlist, Footer, and overlays.
Item {
  id: root

  property var service: null
  property var updates: null
  property var sounds: null
  property var camera: null
  property var windowHost: null
  property var barPill: null
  property bool surfaceOpen: false
  property bool onScreen: true
  property string headerWhenMissing: "No data"
  property bool switchesPanels: false
  property int margins: 0
  property int chartHeight: Style.space(172)
  property int minChartHeight: 0
  property int screenRoom: 0
  property int rowsRoom: 0

  property color foreground: Commons.Color.foreground
  property string fontFamily: Style.font.family
  property color upColor: Commons.Color.foreground
  property color downColor: Commons.Color.urgent
  property color ground: Commons.Color.background

  readonly property Look look: Look {
    retro: root.retro
    fontFamily: root.fontFamily
    foreground: root.foreground
    ground: root.ground
    upColor: root.upColor
    downColor: root.downColor
  }

  signal keysReleased()
  signal refreshRequested()

  readonly property alias watchlist: watchlist
  readonly property var search: searchLoader.item
  readonly property var manageLists: manageListsLoader.item
  readonly property var symbolLists: symbolListsLoader.item
  readonly property var helpSheet: helpSheetLoader.item
  readonly property var rowMenuView: rowMenuLoader.item
  readonly property var listMenu: listMenuLoader.item
  readonly property alias chartItem: heroBand.chartItem
  readonly property alias motion: motion

  // ---- Single frozen snapshot while closed (4 Bindings total, down from 24)

  readonly property var emptyView: ({ featured: "", range: "1D", list: "", listKey: "=", order: "manual", reversed: false,
    changeMode: "pct", rows: [], shown: [], allSymbols: [], chart: null })
  readonly property var emptyLive: ({ quotes: ({}), entries: ({}), newestTrades: ({}), nights: ({}), nightFailed: ({}),
    previewEntries: ({}), fundamentals: ({}), lists: [], listKeys: [], members: [], arriving: [], removal: null,
    changeMode: "pct", retro: false, soundsOn: false, owed: ({}), asking: ({}), refreshing: false,
    listsUnreadable: false, saveFailed: false, editsUnsaved: false, yahooPause: "", yahooPausedUntil: 0 })

  property var view: emptyView
  property var live: emptyLive
  property var nights: ({})
  property int dayClock: 0
  property int now: 0

  readonly property bool reading: surfaceOpen && !!service
  readonly property bool showing: reading && onScreen
  readonly property bool previewing: previewSymbol !== "" && !!service && service.previewSurface === root

  property bool destroying: false

  Binding on view {
    when: root.showing
    value: (root.previewing ? root.service?.previewView : root.service?.view) ?? root.emptyView
    restoreMode: Binding.RestoreNone
  }
  Binding on live {
    when: root.reading
    value: root.service?.surfaceState ?? root.emptyLive
    restoreMode: Binding.RestoreNone
  }
  Binding on dayClock { when: root.showing; value: root.service?.viewDayClock ?? 0; restoreMode: Binding.RestoreNone }
  Binding on now { when: root.reading; value: root.service?.now ?? 0; restoreMode: Binding.RestoreNone }
  onLiveChanged: if (live && nights !== live.nights) nights = live.nights

  readonly property var quotes: live.quotes
  readonly property var entries: live.entries
  readonly property var newestTrades: live.newestTrades
  readonly property var nightFailed: live.nightFailed
  readonly property var previewEntries: live.previewEntries
  readonly property var fundamentalEntries: live.fundamentals
  readonly property var lists: live.lists
  readonly property var listKeys: live.listKeys
  readonly property var members: live.members
  readonly property var arriving: live.arriving
  readonly property var removal: live.removal
  readonly property string changeMode: live.changeMode
  readonly property bool retro: live.retro
  readonly property bool soundsOn: live.soundsOn
  readonly property var owed: live.owed
  readonly property var asking: live.asking
  readonly property bool refreshing: live.refreshing
  readonly property int minuteNow: Math.floor(now / 60) * 60
  readonly property var calendars: service ? service.calendars : null

  readonly property var footerSays: Settings.footerNotice({
    unreadable: live.listsUnreadable, saveFailed: live.saveFailed, editsUnsaved: live.editsUnsaved,
    updatedTo: updates ? updates.newVersion : "", releasedTo: updates ? updates.releasedVersion : ""
  }, listsFile)
  readonly property bool saveFailed: footerSays.saveFailed

  property var stableRows: []
  function sameRows(a, b) {
    if (!a || !b || a.length !== b.length) return false
    for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
    return true
  }
  readonly property var symbols: stableRows
  readonly property string listName: view.list
  readonly property string listLabel: listName !== "" ? listName : "All"
  readonly property var shown: view.shown
  readonly property string featuredSymbol: view.featured
  readonly property string pinned: service ? service.pinned : ""
  readonly property string range: view.range
  readonly property string order: view.order
  readonly property bool reversed: view.reversed

  function entryOf(symbol) {
    if (entries && entries[symbol]) return entries[symbol]
    return previewEntries && previewEntries[symbol] ? previewEntries[symbol] : null
  }

  // ---- Service lifecycle hooks

  // Detaching mid-animation must release the old service's wait for the chart.
  property var registeredService: null
  readonly property var visibleService: showing ? service : null
  onVisibleServiceChanged: {
    if (registeredService) registeredService.surfaceShown(root, false)
    registeredService = visibleService
    if (registeredService) registeredService.surfaceShown(root, true)
  }
  onSurfaceOpenChanged: if (!surfaceOpen) {
    previewTo("")
    if (!shotRequested) shareLoader.source = ""
  }
  onOnScreenChanged: if (onScreen) searchFeed.sendWaiting()

  readonly property bool seen: surfaceOpen && onScreen && !(service && service.screensOff)
  readonly property var rowsInSight: surfaceOpen && onScreen && rowsShown ? watchlist.sightSymbols : []
  onRowsInSightChanged: if (service) service.rowsSeen(root, rowsInSight)
  readonly property bool drawingIn: surfaceOpen && onScreen && motion.drawingIn
  onDrawingInChanged: if (service) service.drawingIn(root, drawingIn)

  Component.onDestruction: {
    destroying = true
    if (sounds) sounds.stopReplay(root)
    if (registeredService) registeredService.surfaceShown(root, false)
    if (service) service.preview(root, "")
  }

  property bool pendingRestart: false
  function requestRestart() {
    if (!root.updates) return
    if (root.service) root.service.flushSave()
    if (root.service && root.service.saving) { root.pendingRestart = true; return }
    if (root.footerSays.restartable) root.updates.restart()
  }
  Connections {
    target: root.service
    ignoreUnknownSignals: true
    function onPreviewTaken(surface) { if (surface === root) root.cancelAdding() }
    function onScreensReady() { searchFeed.sendWaiting() }
    function onYahooBack() { if (root.onScreen && root.search) root.search.yahooBack() }
    function onSavingChanged() {
      if (!root.pendingRestart || !root.service || root.service.saving) return
      root.pendingRestart = false
      if (root.updates && root.footerSays.restartable) root.updates.restart()
    }
  }

  // ---- Stock on show

  property var rangeOptions: History.historyRanges()
  readonly property var chart: motion.chart
  readonly property bool chartLoading: motion.loading
  readonly property string chartSymbol: chart ? chart.symbol : ""
  readonly property string chartRange: chart ? chart.range : "1D"
  readonly property var fundamentalsEntry: chartSymbol ? fundamentalEntries[chartSymbol] || null : null
  readonly property bool historyActive: motion.historyActive
  readonly property var history: motion.history
  readonly property bool historyFailed: !!chart && chart.failed
  readonly property bool historyShown: historyActive && !!history
  readonly property var historyStats: historyShown ? History.periodStats(history) : null
  readonly property var historyBar: historyShown && scrubT ? History.historyBarAt(history, History.historyFraction(history, scrubT)) : null
  readonly property int scrubShown: motion.scrubShown
  readonly property int scrubT: motion.scrubT
  readonly property real scrubX: motion.scrubX
  readonly property bool dayScrubbed: !historyActive && scrubShown !== 0

  readonly property var featuredQuote: motion.quote
  readonly property var featuredDay: motion.day
  readonly property var featuredFreshness: Market.freshness(entryOf(chartSymbol || featuredSymbol), featuredQuote, now,
    owed[chartSymbol || featuredSymbol] || 0, !!asking[chartSymbol || featuredSymbol], featuredNewest, !!nightFailed[chartSymbol || featuredSymbol], calendars)
  readonly property var featuredGeometry: motion.geometry
  readonly property var featuredNewest: featuredQuote && featuredDay ? Overnight.newestTrade(featuredQuote, motion.latest, calendars, featuredDay) : null
  readonly property var dailyFeatured: featuredQuote
    ? Figures.rowModel(dayScrubbed ? featuredDay : featuredQuote, dayScrubbed ? scrubShown : 0, changeMode, featuredNewest) : null
  readonly property var featured: historyShown ? History.historyRowModel(history, featuredQuote, scrubShown) : dailyFeatured
  readonly property bool heroLive: (!historyActive || historyFailed) && !scrubT && featuredFreshness.live

  readonly property int featuredToday: featuredQuote ? Figures.exchangeDay(featuredQuote, now) : 0
  readonly property var shownTrades: (featuredDay ? featuredDay.trades || featuredDay.points : []).concat(featuredNewest ? [featuredNewest] : [])
  readonly property var rangeEnds: historyShown ? History.rangeEnds(history, historyStats, featuredQuote, shownTrades) : null
  readonly property string volume: historyShown ? History.rangeVolume(history) : Figures.dayVolume(featuredQuote, featuredDay)
  readonly property var yearLine: chart ? Quote.yearLine(featuredQuote, fundamentalsEntry ? fundamentalsEntry.fundamentals : null,
    historyShown && history.range === "1Y" ? rangeEnds : null, shownTrades, featuredNewest) : null
  readonly property var rangeMarks: historyShown ? History.rangeMarks(history, rangeEnds, featuredQuote,
    function(t) { return Market.tradeClock(featuredQuote, t, calendars) })
    : Figures.dayMarks(featuredDay, featuredQuote, featuredGeometry, calendars)
  readonly property string baselineText: Figures.stripLabel(historyShown ? History.baselineLegend(history, featuredQuote)
    : (!historyActive && featuredDay ? Figures.scrubLegend(featuredDay, scrubShown, featuredToday, calendars) : ""))

  readonly property string animalKind: Figures.headerAnimal(featuredQuote ? Figures.rowModel(featuredQuote, 0, "pct", featuredNewest) : null)
  readonly property string animalChart: [chartSymbol, view.listKey, retro].join(" ")
  readonly property int bellWindow: 5
  readonly property int animalSleep: {
    if (!featuredQuote) return 0
    var atNight = !!chart && chart.tradesAtNight
    var asleep = Overnight.marketAsleep(featuredQuote, atNight, now, calendars)
    var before = Overnight.marketAsleep(featuredQuote, atNight, now - bellWindow, calendars)
    return asleep ? (before ? 1 : 2) : (before ? 4 : 0)
  }
  readonly property var animal: ({ kind: animalKind, chart: animalChart, stock: chartSymbol,
    asleep: animalSleep === 1 || animalSleep === 2, bell: animalSleep === 2 || animalSleep === 4 })

  readonly property int watchlistScrubShown: historyActive ? 0 : scrubShown
  readonly property var nightStart: Figures.rowsNightStart(stableRows, newestTrades, calendars)

  // ---- Header words

  readonly property int overdueClock: Market.overdueClock(owed, now)
  readonly property int warnings: lists.length > 0 ? Market.warningCount(lists[0].symbols, entries, previewEntries, owed, overdueClock) : 0
  readonly property bool yahooDown: lists.length > 0 && Market.sourceDown(lists[0].symbols, entries, previewEntries, owed, overdueClock)
  readonly property bool previewWarns: previewing && previewSymbol !== ""
    && (lists.length === 0 || lists[0].symbols.indexOf(previewSymbol) < 0)
    && Market.warningCount([previewSymbol], entries, previewEntries, owed, overdueClock) > 0

  readonly property var marketFormsNow: featuredQuote ? Market.statusForms(featuredQuote, now, 0, calendars,
    Overnight.nightTrades(featuredQuote, !!chart && chart.tradesAtNight, now, calendars)) : []
  property var marketForms: []
  function sameStrings(a, b) {
    if (!a || !b || a.length !== b.length) return false
    for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
    return true
  }
  onMarketFormsNowChanged: if (!sameStrings(marketForms, marketFormsNow)) marketForms = marketFormsNow
  Component.onCompleted: {
    if (!sameRows(stableRows, view.rows)) stableRows = view.rows
    marketForms = marketFormsNow
  }
  readonly property var headerLine: Figures.headerLine({
    hasService: !!service, whenMissing: headerWhenMissing, refreshing: refreshing,
    pause: Market.hostPause(live.yahooPause, live.yahooPausedUntil, now),
    warnings: warnings + (previewWarns ? 1 : 0), compact: switchesPanels, yahooDown: yahooDown,
    quoted: !!featuredQuote, loading: !featuredQuote && !listingWarns && !yahooDown,
    featuredFailed: featuredFreshness.state === "failed", symbol: chartSymbol || featuredSymbol, marketForms: marketForms
  })
  readonly property bool listingWarns: !yahooDown && Market.freshnessWarns(featuredFreshness)
  readonly property string listingNote: {
    if (!featuredQuote) return !listingWarns ? "" : featuredFreshness.state === "failed" ? "! NO DATA FOR THIS SYMBOL" : "! NO DATA"
    var note = Market.freshnessText(Market.quietFreshness(featuredFreshness), featuredQuote, calendars)
    if (listingWarns) return "! " + (note || "NO DATA")
    return note || Figures.staleNightNote(featuredQuote, featuredNewest, now, calendars)
  }
  readonly property string headerText: headerLine.forms[0] || ""

  readonly property bool retrying: historyFailed && !chartLoading && service?.historyRequest === History.historyKey(chartSymbol, chartRange)
  readonly property bool offersRetry: historyFailed && !chartLoading && !retrying
  readonly property string readout: {
    if (scrubT) {
      if (historyShown && historyBar) return History.historyScrubForms(history, historyBar, featuredQuote)[1].toUpperCase()
      if (featuredDay) return Market.statusForms(featuredDay, now, scrubShown, calendars)[0].toUpperCase()
    }
    if (offersRetry || retrying) {
      var date = listingWarns || !featuredFreshness.asOf ? listingNote
        : Figures.asOfNote(featuredQuote, featuredFreshness.asOf, now, calendars).toUpperCase()
      var status = retrying ? "LOADING " + chartRange.toUpperCase() + "…" : "COULDN'T LOAD " + chartRange.toUpperCase()
      return (date ? "1D " + date + " · " : "") + status
    }
    if (!featuredQuote && (listingWarns || yahooDown)) return listingNote
    if (chartLoading && featuredSymbol) {
      var target = chartSymbol === featuredSymbol ? range : featuredSymbol + (range === "1D" ? "" : " " + range)
      return (listingNote && chartSymbol === featuredSymbol ? listingNote + " · " : "") + "LOADING " + target.toUpperCase() + "…"
    }
    return listingNote
  }

  // ---- Layout geometry

  // A window resize lays out the chart and footer together. Only a change
  // in content at the same window height eases the edge.
  property real edge: Math.min(height, fittedHeight(Infinity))
  property real laidOutHeight: 0
  Behavior on edge {
    enabled: root.minChartHeight > 0 && root.seen && root.height === root.laidOutHeight
    NumberAnimation { duration: Layout.duration(Style, 200); easing.type: Easing.OutCubic }
  }
  function rememberHeight() { laidOutHeight = height }
  readonly property bool tight: screenRoom > 0 && screenRoom < Style.space(420)
  readonly property int groupGap: tight ? 4 : Style.space(6)
  readonly property int rowHeight: tight ? 34 : Style.space(34)
  readonly property int listRowHeight: tight ? Math.max(40, Style.space(32)) : Style.space(40)
  readonly property int rowGap: tight ? 2 : Style.space(2)

  readonly property var measured: Layout.measure({
    screenRoom: screenRoom, compact: tight, margins: margins, groupGap: groupGap,
    sectionGaps: [Style.space(14), Style.space(8), 4], footerGap: tight ? 12 : Style.space(12),
    listMenuGap: Style.space(4), rowHeight: listRowHeight, rowGap: rowGap, chartHeight: chartHeight,
    minChartHeight: minChartHeight, headerTitledHeight: header.titledHeight, headerBareHeight: header.bareHeight,
    bandBlocks: heroBand.blockHeight + listHeader.height, bandGap: Style.space(12),
    footerBarHeight: footer.barHeight, named: listName !== "", symbolCount: symbols.length
  })
  function layoutHeight() { return minChartHeight > 0 ? Math.max(height, measured.smallestHeight) : height }
  function windowHeight() { return minChartHeight > 0 ? layoutHeight() : 0 }
  readonly property int sectionsHeight: heroBand.implicitHeight + measured.aboveList + listHeader.height
  readonly property var fit: Layout.place(measured, windowHeight(), sectionsHeight)
  readonly property var rowsFit: Layout.rows(Layout.place(measured, windowHeight(), sectionsHeight), layoutHeight(), rowsRoom)
  readonly property int rowPitch: fit.rowPitch
  readonly property int chromeHeight: fit.chromeHeight
  readonly property int smallestHeight: measured.smallestHeight

  function fittedHeight(maxHeight) {
    return Layout.fittedHeight(fit, {
      help: showingHelp,
      helpHeight: showingHelp && helpSheet ? helpSheet.contentHeight : 0,
      lists: listViewOpen,
      listsHeight: managingLists ? (manageLists ? manageLists.contentHeight : 0) : (listsSymbol !== "" && symbolLists ? symbolLists.contentHeight : 0),
      search: adding,
      searchHeight: adding && search ? search.desiredHeight : 0,
      listHeaderHeight: listHeader.height
    }, maxHeight)
  }

  // ---- Single overlayMode + popupMenu enums

  // "" | "search" | "lists" | "manage" | "listMenu" | "help"
  property string overlayMode: ""
  // "" | "order" | "more" | "row"
  property string popupMenu: ""
  // A menu opened from the keyboard lights its row at once (`ActionMenu.byKey`).
  property bool menuByKey: false
  property string previewSymbol: ""
  property string listsSymbol: ""
  property string heldListsSymbol: ""
  property var rowMenuData: null
  property var heldRowMenu: null
  property var loadedOverlays: ({})

  function markLoaded(key) {
    if (loadedOverlays[key]) return
    var next = Object.assign({}, loadedOverlays)
    next[key] = true
    loadedOverlays = next
  }
  onOverlayModeChanged: if (overlayMode !== "") markLoaded(overlayMode)
  onPopupMenuChanged: {
    if (popupMenu !== "") markLoaded(popupMenu === "row" ? "rowMenu" : popupMenu)
    if (popupMenu === "") Qt.callLater(function() {
      if (!root.surfaceOpen || root.popupMenu !== "") return
      if (root.adding && root.search) root.search.forceActiveFocus()
      else if (root.managingLists && root.manageLists) root.manageLists.forceActiveFocus()
      else if (root.listsSymbol !== "" && root.symbolLists) root.symbolLists.forceActiveFocus()
    })
  }
  onListsSymbolChanged: if (listsSymbol !== "") heldListsSymbol = listsSymbol
  onRowMenuDataChanged: if (rowMenuData !== null) heldRowMenu = rowMenuData

  // Derived read-only views over the single canonical enums.
  readonly property bool adding: overlayMode === "search"
  readonly property bool showingHelp: overlayMode === "help"
  readonly property bool listMenuOpen: overlayMode === "listMenu"
  readonly property bool managingLists: overlayMode === "manage"
  readonly property bool listViewOpen: overlayMode === "manage" || overlayMode === "lists"
  readonly property bool orderMenuOpen: popupMenu === "order"
  readonly property bool moreOpen: popupMenu === "more"
  readonly property var rowMenu: popupMenu === "row" ? rowMenuData : null
  readonly property bool rowsShown: overlayMode === "" || overlayMode === "listMenu"
  readonly property bool pageOver: !!(manageLists?.full || symbolLists?.full || helpSheet?.full)
  readonly property bool rowsDrawn: !pageOver && !search?.full
  readonly property bool ownsKeys: overlayMode === "search" || overlayMode === "lists" || overlayMode === "manage"
    || overlayMode === "listMenu" || popupMenu !== ""

  onOwnsKeysChanged: if (!ownsKeys) Qt.callLater(function() { if (!root.ownsKeys) root.keysReleased() })

  function closeViews() {
    previewTo("")
    overlayMode = ""
    popupMenu = ""
    listsSymbol = ""
    rowMenuData = null
  }
  function closeHelp() { if (overlayMode === "help") overlayMode = "" }
  function openMore(byKey) { menuByKey = !!byKey; popupMenu = "more" }
  function keepRename() {
    if (managingLists && manageLists && manageLists.renaming) manageLists.keepName()
    return !(managingLists && manageLists && manageLists.renaming)
  }
  function toggleHelp() {
    if (!keepRename()) return
    var was = showingHelp
    closeViews()
    if (!was) overlayMode = "help"
  }

  // ---- Search & adding

  property string landing: ""
  property bool landingJoined: false
  property bool landingShows: false
  property bool landingPointed: false
  property var unheardAdds: []
  property var fillOrder: null
  readonly property bool filling: fillOrder !== null

  onFeaturedSymbolChanged: if (featuredSymbol !== landing) landing = ""

  readonly property var searchSymbols: fillOrder || (listName !== "" && lists.length > 0 ? lists[0].symbols : members)
  readonly property var ownFound: search?.drawn ? Quote.localMatches(search.searchText, searchSymbols, quotes).map(function(symbol) {
    var quote = quotes[symbol]
    var benchmark = !quote && Quote.benchmark(search.searchText)
    if (benchmark && symbol === benchmark.symbol) return benchmark
    return { symbol: symbol, name: quote ? quote.name : "", exchange: quote ? quote.exchange : "" }
  }) : []

  readonly property var availableFound: (adding || search?.drawn) && listName !== "" && lists.length > 0 ? (function() {
    var notIn = [], inList = [], all = searchSymbols
    for (var i = 0; i < all.length; i++) {
      var symbol = all[i]
      var quote = quotes[symbol]
      var item = { symbol: symbol, name: quote ? quote.name : "", exchange: quote ? quote.exchange : "" }
      if (filling || members.indexOf(symbol) < 0) notIn.push(item)
      else inList.push(item)
    }
    return notIn.concat(inList)
  })() : []

  // Remember where the press landed. The card's lower edge can move in
  // the opposite direction while search opens.
  property real searchHome: 0
  function startAdding(newList) {
    if (!keepRename()) return
    if (!search || !search.drawn) searchHome = footer.y
    closeViews()
    fillOrder = newList ? lists[0].symbols.slice() : null
    overlayMode = "search"
  }

  function acceptSymbol(symbol, pointed) {
    if (!service) return
    var s = String(symbol || "").trim().toUpperCase()
    if (view.rows.indexOf(s) >= 0) {
      if (filling) service.feature(s)
      else showSymbol(s, pointed)
      return
    }
    if (putBack && s === putBack.symbol) { cancelAdding(); undoRemoval(pointed); return }
    var member = members.indexOf(s) >= 0
    if (!filling) overlayMode = ""
    if (!member) service.addSymbol(s)
    else service.feature(s)
    previewTo("")
    landing = s; landingShows = member; landingPointed = !!pointed
    if (!member) unheardAdds = unheardAdds.filter(function(a) { return a !== s }).concat([s])
    landingJoined = false
    land()
    if (filling && search && !member) search.addedOne(s, pointed)
  }

  function showSymbol(symbol, pointed) {
    landing = ""
    service.feature(symbol)
    cancelAdding()
    watchlist.select(symbol, pointed)
  }

  function land() {
    if (unheardAdds.length && service) {
      var joined = unheardAdds.filter(function(a) { return arriving.indexOf(a) < 0 && view.rows.indexOf(a) >= 0 })
      if (joined.length) sound("add")
      var still = unheardAdds.filter(function(a) { return joined.indexOf(a) < 0 && members.indexOf(a) >= 0 })
      if (still.length !== unheardAdds.length) unheardAdds = still
    }
    if (landing === "" || !service || arriving.indexOf(landing) >= 0) return
    var failed = !quotes[landing] && !!entries[landing] && entries[landing].status === "failed"
    if (view.rows.indexOf(landing) < 0 || (failed && !landingShows)) { landing = ""; return }
    if (!quotes[landing] && !failed) return
    if (!landingJoined) { landingJoined = true; watchlist.select(landing, landingPointed) }
    featureLanding()
  }

  function featureLanding() {
    if (landing === "" || !landingJoined || watchlist.settling || !watchlist.rowResting(landing)) return
    var symbol = landing
    landing = ""
    if (service) service.feature(symbol)
  }

  function cancelAdding() {
    if (overlayMode === "search") overlayMode = ""
    previewTo("")
  }

  function previewTo(symbol, result) {
    var s = adding && surfaceOpen ? String(symbol || "") : ""
    if (s === previewSymbol) return
    if (service) service.preview(root, s, s ? result : null)
    previewSymbol = s
  }

  // ---- List menu & list editors

  function openListMenu(byKey) {
    if (!keepRename()) return
    closeViews()
    menuByKey = !!byKey
    watchlist.forgetClicks()
    overlayMode = "listMenu"
  }
  function closeListMenu() { if (overlayMode === "listMenu") overlayMode = "" }
  function chooseList(name) { closeListMenu(); if (service && name !== listName) service.switchList(name) }
  function createList(name) {
    if (!service) return
    var problem = service.createList(name)
    if (problem !== "") {
      var editor = managingLists ? manageLists : listMenu
      if (editor) editor.problem = problem
      return
    }
    startAdding(true)
  }
  function openManageLists() { closeViews(); overlayMode = "manage" }
  function openSymbolLists(symbol) { if (!symbol) return; closeViews(); listsSymbol = symbol; overlayMode = "lists" }
  function closeListViews() { if (listViewOpen) { overlayMode = ""; listsSymbol = "" } }

  onViewChanged: {
    if (!sameRows(stableRows, view.rows)) stableRows = view.rows
    if (listsSymbol !== "" && view.allSymbols.indexOf(listsSymbol) < 0) closeListViews()
  }

  function renameList(name, newName) {
    if (!service) return
    var problem = service.renameList(name, newName)
    if (problem !== "") { if (manageLists) manageLists.problem = problem }
    else if (manageLists) manageLists.stopEditing()
  }
  function setMembership(name, member) {
    if (!service) return
    if (name === "" && !member) removeFrom(listsSymbol, true)
    else service.setMembership(listsSymbol, name, member, watchlist.displayedSymbols)
  }

  // ---- Row context/remove menu

  onWidthChanged: if (popupMenu === "row") { popupMenu = ""; rowMenuData = null }
  onHeightChanged: {
    if (minChartHeight > 0) Qt.callLater(rememberHeight)
    if (popupMenu === "row") { popupMenu = ""; rowMenuData = null }
  }
  function rowMenuGround(symbol) {
    if (view.rows.indexOf(symbol) < 0) return ""
    return JSON.stringify([view.list, pinned === symbol, lists.filter(function(list) { return list.symbols.indexOf(symbol) >= 0 }).map(function(list) { return list.name })])
  }
  readonly property string rowMenuGroundNow: rowMenu ? rowMenuGround(rowMenu.symbol) : ""
  onRowMenuGroundNowChanged: if (rowMenu && rowMenuGroundNow !== rowMenu.ground) Qt.callLater(function() {
    if (root.rowMenu && root.rowMenuGround(root.rowMenu.symbol) !== root.rowMenu.ground) { root.popupMenu = ""; root.rowMenuData = null }
  })

  function rowMenuLines(symbol) {
    var held = listsHolding(symbol)
    var everywhere = {
      label: held === 2 ? "Remove from both watchlists" : held > 2 ? "Remove from all " + held + " watchlists" : "Remove from All",
      everywhere: true
    }
    return listName !== "" ? [{ label: "Remove from " + listName, everywhere: false }, everywhere] : [everywhere]
  }
  function openRowMenu(symbol, point) {
    var row = watchlist.rowItem(symbol)
    if (!service || !row || watchlist.displayedSymbols.indexOf(symbol) < 0) return
    closeViews()
    watchlist.cursorSymbol = symbol
    var top = row.mapToItem(root, Style.space(28), 0)
    var at = point ? root.mapFromItem(null, point.x, point.y) : top
    var removals = rowMenuLines(symbol)
    var question = removals.pop()
    var lines = !point ? [question] : [{ label: pinned === symbol ? "Unpin from bar" : "Pin to bar", pin: true }, { label: "Choose watchlists…", lists: true }]
      .concat(removals, listsHolding(symbol) > 1 ? { label: "Remove everywhere…", everywhere: true } : question)
    // `asks` once it holds only its question, whose width it keeps from the start.
    rowMenuData = { symbol: symbol, lines: lines, question: question, ground: rowMenuGround(symbol), asks: !point, x: at.x,
      below: point ? at.y : top.y + row.height, above: at.y }
    menuByKey = !point
    popupMenu = "row"
  }
  function takeRowMenu(index) {
    var menu = rowMenu
    var line = menu && index >= 0 && index < menu.lines.length ? menu.lines[index] : null
    if (line && line.lists) openSymbolLists(menu.symbol)
    else if (line && line.pin) togglePin(menu.symbol)
    else if (line && line.everywhere && !menu.asks && listsHolding(menu.symbol) > 1) {
      rowMenuData = Object.assign({}, menu, {
        lines: [menu.question], asks: true,
        x: rowMenuView.x, width: rowMenuView.width, opensUp: rowMenuView.opensUp
      })
      return
    } else if (line) removeFrom(menu.symbol, line.everywhere)
    popupMenu = ""; rowMenuData = null
  }

  // ---- Keys & actions

  function pressKey(event) {
    var key = event.key
    var mods = event.modifiers & ~Qt.KeypadModifier
    var repeat = !!event.isAutoRepeat
    var t = Format.typedKey(event)
    if (mods === Qt.ControlModifier && key === Qt.Key_Z) { if (!repeat) undoRemoval() }
    else if (mods === Qt.ControlModifier && key === Qt.Key_Up) moveSelected(-1)
    else if (mods === Qt.ControlModifier && key === Qt.Key_Down) moveSelected(1)
    else if (key === Qt.Key_Up) moveCursor(-1)
    else if (key === Qt.Key_Down) moveCursor(1)
    else if (key === Qt.Key_PageUp) moveCursor(-watchlist.pageRows())
    else if (key === Qt.Key_PageDown) moveCursor(watchlist.pageRows())
    else if (key === Qt.Key_Home) moveCursorTo(0)
    else if (key === Qt.Key_End) moveCursorTo(watchlist.displayedSymbols.length - 1)
    else if (key === Qt.Key_Left) nudgeScrub(-1)
    else if (key === Qt.Key_Right) nudgeScrub(1)
    else if (key === Qt.Key_Return || key === Qt.Key_Enter) { if (!repeat) featureSymbol(watchlist.cursorRow) }
    else if (key === Qt.Key_Delete || key === Qt.Key_Backspace) { if (!repeat) removeSelected() }
    else if (t === "?") { if (!repeat) toggleHelp() }
    else if (t === "a" || t === "/") { if (!repeat) startAdding() }
    else if (t === "p") { if (!repeat) { if (showingHelp) closeHelp(); else togglePin(watchlist.cursorRow) } }
    else if (t === "r") { if (!repeat) refreshRequested() }
    else if (t === "[") stepRange(-1)
    else if (t === "]") stepRange(1)
    else if (t === "s") { if (!repeat) toggleStyle() }
    else if (t === "m") { if (!repeat) openMore(true) }
    else if (t === "o") { if (!repeat) openOrderMenu(true) }
    else if (t === "u") { if (!repeat) cycleChangeMode() }
    else if (t === "w") { if (!repeat) openListMenu(true) }
    else return false
    return true
  }

  function cycleChangeMode() { closeHelp(); if (service) service.persist({ changeMode: Settings.nextChangeMode(changeMode) }) }
  function setStyle(style) { closeHelp(); if (service) service.persist({ style: style }, true) }
  function toggleStyle() { setStyle(retro ? "smooth" : "retro") }
  function toggleSounds() {
    closeHelp()
    if (!service) return
    var on = !service.soundsOn
    service.persist({ sounds: on })
    if (on) sound("add")
  }
  function sound(name) { if (sounds) sounds.play(name) }
  function openOrderMenu(byKey) { closeViews(); watchlist.forgetClicks(); menuByKey = !!byKey; popupMenu = "order" }
  function togglePin(symbol) { if (service && symbol) service.persist({ pinned: pinned === symbol ? "" : symbol }) }
  function featureSymbol(symbol) { closeHelp(); cancelAdding(); if (service && symbol) service.feature(symbol) }
  function moveCursor(delta) { closeHelp(); watchlist.moveCursor(delta) }
  function moveCursorTo(index) { closeHelp(); watchlist.moveCursorTo(index) }
  function removeSelected() { if (showingHelp) closeHelp(); else removeRow(watchlist.cursorRow) }
  function moveSelected(delta) { closeHelp(); watchlist.moveSelected(delta) }
  function removeRow(symbol) {
    if (!service || !symbol) return
    if (listName === "" && listsHolding(symbol) > 1) openRowMenu(symbol, null)
    else removeFrom(symbol, listName === "")
  }
  function listsHolding(symbol) { return lists.filter(function(list) { return list.symbols.indexOf(symbol) >= 0 }).length }
  function removeFrom(symbol, everywhere) {
    if (!service) return
    closeHelp()
    if (everywhere && !Settings.canRemove(lists[0].symbols)) { say("Keep at least one symbol"); return }
    var rows = watchlist.displayedSymbols
    var at = rows.indexOf(symbol)
    var successor = symbol === watchlist.cursorRow && at >= 0 ? (rows[at + 1] || rows[at - 1] || "") : ""
    if (everywhere && listName !== "") service.setMembership(symbol, "", false, rows)
    else service.removeSymbol(symbol, rows)
    closeViews()
    sound("remove")
    if (removal && removal.symbol === symbol) offerUndo()
    if (successor !== "") watchlist.handTo(successor)
  }

  readonly property var putBack: {
    if (!removal || members.indexOf(removal.symbol) >= 0) return null
    var was = Settings.listChoices(removal.before).filter(function(list) { return list.name === listName })[0]
    if (!was || was.symbols.indexOf(removal.symbol) < 0) return null
    var quote = removal.quote
    return { symbol: removal.symbol, name: quote ? quote.name : removal.symbol, exchange: quote ? quote.exchange : "" }
  }
  function undoRemoval(pointed) {
    if (!service) return
    closeHelp()
    if (!removal) { say("Nothing to undo"); return }
    var symbol = removal.symbol
    service.undoRemoval(symbol)
    sound("undo")
    watchlist.select(symbol, pointed)
  }

  // ---- Timed note
  component TimedNote: Item {
    id: timerItem
    property int lasts: 2500
    property bool says: false
    property bool hovered: false
    property bool surfaceOpen: false
    property real shown: 1
    signal ended()
    onHoveredChanged: hold()
    function hold() {
      if (!surfaceOpen) { wait.stop(); return }
      fade.stop(); shown = 1
      if (says && !hovered) wait.restart()
      else wait.stop()
    }
    function freeze() { wait.stop(); fade.stop() }
    function reset() { freeze(); shown = 1 }
    Timer { id: wait; interval: timerItem.lasts - fade.duration; onTriggered: fade.start() }
    NumberAnimation { id: fade; target: timerItem; property: "shown"; from: 1; to: 0; duration: Layout.duration(Style, 600); onFinished: timerItem.ended() }
  }

  property var undoOffered: null
  onRemovalChanged: if (undoOffered !== null && removal !== undoOffered) endUndo()
  function offerUndo() { undoOffered = removal; undoTime.hold() }
  function endUndo() { undoTime.reset(); undoOffered = null }
  TimedNote { id: undoTime; lasts: 5000; says: root.undoOffered !== null; hovered: footer.undoHovered; surfaceOpen: root.surfaceOpen; onEnded: root.endUndo() }

  // ---- Range, scrub, replay, and screenshots

  function selectRange(value) { closeHelp(); motion.clearScrub(); if (service) service.setRange(value) }
  function stepRange(delta) {
    var index = rangeOptions.indexOf(range)
    var target = Math.max(0, Math.min(rangeOptions.length - 1, index + delta))
    if (target !== index) selectRange(rangeOptions[target])
  }
  function nudgeScrub(steps) {
    closeHelp()
    var before = motion.scrubT
    motion.nudgeScrub(steps)
    if (motion.scrubT !== before) chime(true)
  }
  function endScrub() { if (!motion.replayRunning && !motion.scrubT) return false; motion.clearScrub(); return true }

  readonly property bool scrubbing: seen && motion.scrubT !== 0
  onScrubbingChanged: if (sounds) sounds.scrubMoved()
  onScrubTChanged: if (sounds && scrubbing) sounds.scrubMoved()

  property int chimed: -1
  function chime(again) {
    if (!sounds || motion.replayRunning) return
    var bar = ChartSound.barAt({ retro: retro, geometry: motion.geometry, grid: retro ? heroBand.pixelGridNow() : null,
      column: retro && motion.scrubX >= 0 ? heroBand.pixelColumnAt(motion.scrubX) : -1 }, motion.scrubX)
    if (bar !== chimed || again) sounds.chime(bar)
    chimed = bar
  }
  function replay() {
    closeHelp()
    if (!sounds) return motion.replay()
    sounds.whenAwake(root, function() { if (root.surfaceOpen) motion.replay() })
  }

  property bool cameraLit: false
  property bool shotRequested: false
  readonly property bool shotBusy: !camera || camera.busy || String(shareLoader.source) !== ""
  function takeScreenshot() {
    closeHelp()
    if (shotBusy) return
    if (!featuredQuote || !featuredDay || !featured) { say("No chart to take a screenshot of"); return }
    shotRequested = false
    shareLoader.setSource("ShareCard.qml", {
      symbol: chartSymbol || featuredSymbol, quote: featuredQuote, day: featuredDay,
      history: historyShown ? history : null, marks: rangeMarks, latest: motion.latest,
      view: featured, scrubT: scrubShown, legend: scrubShown ? baselineText : "",
      changeMode: changeMode, range: historyShown ? chartRange : "1D", now: now,
      calendars: calendars, retro: retro, animalKind: Figures.headerAnimal(featured),
      asleep: !scrubT && animal.asleep, foreground: foreground, ground: ground,
      upColor: upColor, downColor: downColor, fontFamily: fontFamily
    })
  }
  function grabShareCard(card) {
    shotRequested = true
    var shown = Figures.subject(card.symbol, card.range, card.words ? card.words.said : "")
    var taken = camera.shoot(card, Figures.fileSymbol(card.symbol), function() {
      shotRequested = false; shareLoader.source = ""; root.sound("shutter")
    }, function(code) {
      shotRequested = false; shareLoader.source = ""
      if (code === 1) root.say("Screenshot not saved · the screenshots folder can't be written")
      else {
        root.cameraLit = true
        root.say(code === 0 ? "Copied a screenshot of " + shown : "Saved a screenshot of " + shown + " · copying it failed")
      }
    })
    if (!taken) { shotRequested = false; shareLoader.source = "" }
  }
  Item {
    width: 0; height: 0; clip: true
    Loader { id: shareLoader; objectName: "shareLoader" }
  }
  FrameAnimation {
    id: shareFrames
    objectName: "shareFrames"
    property int frames: 0
    running: shareLoader.status === Loader.Ready && !root.shotRequested
    onRunningChanged: if (running) frames = 0
    onTriggered: if (++frames === 2) root.grabShareCard(shareLoader.item)
  }

  // ---- Footer notes & notices

  property string note: ""
  function say(text) { note = text; noteTime.hold() }
  function clearNote() { noteTime.reset(); note = "" }
  TimedNote { id: noteTime; objectName: "noteTime"; lasts: 2500; says: root.note !== ""; hovered: footer.hovered; surfaceOpen: root.surfaceOpen; onEnded: { root.clearNote(); footer.fadeIn() } }

  readonly property string listsFile: "~/" + Settings.listsFile(service ? service.pluginId : "")
  readonly property string stillUnsaved: "Still not saved · your disk may be full"
  property bool savingAgain: false
  function saveAgain() { clearNote(); savingAgain = true; service.saveAgain() }
  Connections {
    target: root.service
    ignoreUnknownSignals: true
    function onSaveChecked(saved) {
      if (!root.savingAgain) return
      root.savingAgain = false
      if (!saved) root.say(root.stillUnsaved)
    }
  }
  onSaveFailedChanged: if (!saveFailed && note === stillUnsaved) clearNote()

  // ---- Closing & reopening

  function freeze() {
    keepTyped()
    landing = ""; unheardAdds = []
    noteTime.freeze(); undoTime.freeze(); footer.freeze()
    watchlist.takeOver(); motion.freeze(); watchlist.pauseRows(); watchlist.releaseDragInPlace()
  }

  property var draft: null
  function keepTyped() {
    if (!service) return
    var typed, problem
    if (managingLists && manageLists && manageLists.renaming) {
      typed = manageLists.typedName
      problem = typed.trim() === "" ? "" : service.renameList(manageLists.pendingName, typed)
      if (problem !== "") draft = { list: manageLists.pendingName, key: service.listKey(manageLists.pendingName), text: typed, problem: problem }
    } else if ((listMenuOpen && listMenu && listMenu.typedName.trim()) || (managingLists && manageLists && manageLists.newListName.trim())) {
      typed = managingLists ? manageLists.newListName : listMenu.typedName
      problem = service.createList(typed)
      if (problem !== "") draft = { list: "", text: typed, problem: problem }
    } else if (adding && search && search.searchText.trim() !== "") {
      draft = { search: search.searchText }
    }
  }
  function resumeTyped() {
    var kept = draft; draft = null
    if (!kept || !service) return
    if (kept.search !== undefined) {
      markLoaded("search")
      if (search) search.resumed = kept.search
      startAdding()
    } else if (kept.list !== "") {
      if (service.listKey(kept.list) !== kept.key) return
      openManageLists()
      if (manageLists) manageLists.resumeRename(kept.list, kept.text, kept.problem)
    } else {
      openListMenu()
      if (listMenu) listMenu.resumeNaming(kept.text, kept.problem)
    }
  }
  function settleViews() {
    if (search) search.settle()
    if (manageLists) manageLists.settle()
    if (symbolLists) symbolLists.settle()
    if (rowMenuView) rowMenuView.settle()
    if (orderMenuLoader.item) (orderMenuLoader.item as ActionMenu).settle()
    if (moreMenuLoader.item) (moreMenuLoader.item as ActionMenu).settle()
    if (listMenu) listMenu.settle()
    if (helpSheet) helpSheet.settle()
  }
  function resetInteraction() {
    closeViews()
    freeze()
    settleViews()
    heldRowMenu = null; heldListsSymbol = ""
    motion.reset()
    watchlist.reopen(); watchlist.snapToRow()
    header.settle(); heroBand.settle()
    clearNote(); endUndo(); cameraLit = false; footer.settle()
    resumeTyped()
  }

  // ---- Visual pieces

  Header {
    id: header
    anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top; anchors.margins: root.margins
    statusForms: !root.featuredQuote && root.listingWarns && !root.headerLine.trouble ? [] : root.headerLine.forms
    symbol: root.chartSymbol || root.featuredSymbol
    title: root.featuredQuote ? root.featuredQuote.name || "" : ""
    titled: root.fit.headerTitled; look: root.look; cameraLit: root.cameraLit; animal: root.animal
    seen: root.seen; live: root.featuredFreshness.live; trouble: root.headerLine.trouble; still: !root.surfaceOpen
    arrival: motion.arrival; crossing: motion.stockSwitch ? motion.crossing : 1; moreOpen: root.moreOpen
    onStyleRequested: function(v) { root.setStyle(v) }
    onMoreRequested: root.openMore()
    onScreenshotRequested: root.takeScreenshot()
    onReplayRequested: root.replay()
    onRang: function(woke) { if (woke) heroBand.opened() }
  }

  PanelSeparator {
    id: headerRule
    x: root.margins; y: header.y + header.height + root.measured.sectionGap; width: header.width
    foreground: root.foreground; strength: 0.12
  }

  HeroBand {
    id: heroBand
    objectName: "heroBand"
    compact: root.tight; calendars: root.calendars
    x: root.margins; y: headerRule.y + 1 + root.measured.sectionGap; width: header.width
    readout: root.readout
    bright: root.scrubT !== 0 || root.chartLoading || root.retrying || root.offersRetry || root.listingWarns
    offersRetry: root.offersRetry
    onRetryRequested: root.service.retryHistory(root.chartSymbol)
    bandGap: root.measured.bandGap; visible: !root.pageOver; enabled: !root.showingHelp && !root.listViewOpen
    freshness: root.featuredFreshness; look: root.look; changeMode: root.changeMode
    scrubbing: root.scrubT !== 0; live: root.heroLive; still: !root.surfaceOpen; seen: root.seen
    held: root.chartLoading; dimmed: motion.dimmed
    waitingText: root.yahooDown && !root.featuredQuote ? "No price for " + root.featuredSymbol + " yet · Yahoo hasn't sent one" : ""
    symbol: root.chartSymbol || root.featuredSymbol; view: root.featured; quote: root.featuredQuote
    day: root.featuredDay; latest: motion.latest; geometry: root.featuredGeometry
    scrubX: root.scrubX; reveal: motion.reveal; replayX: motion.replayX
    morphFrom: motion.morphFrom; morph: motion.morph; beat: motion.beat; arrival: motion.arrival
    chartHeight: Layout.chartHeight(root.measured, root.windowHeight()); replayRunning: motion.replayRunning
    rangeOptions: root.rangeOptions; range: root.range; volume: root.volume; rangeMarks: root.rangeMarks
    baselineText: root.baselineText; yearLine: root.yearLine; now: root.now; changeCycles: !root.historyShown
    onChangeClicked: root.cycleChangeMode()
    onScrubRequested: function(fraction) { motion.scrubTo(fraction); root.chime(false) }
    onScrubCleared: if (root.surfaceOpen) motion.clearScrub()
    onSnapToNow: motion.clearScrub()
    onRangeRequested: function(value) { root.selectRange(value) }
  }

  PanelSeparator {
    id: quoteRule
    visible: heroBand.visible
    x: root.margins; y: heroBand.y + heroBand.height + root.measured.sectionGap; width: header.width
    foreground: root.foreground; strength: 0.12
  }

  ListHeader {
    id: listHeader
    height: root.tight ? Math.max(28, Style.font.body + 10) : implicitHeight
    x: root.margins; y: quoteRule.y + 1 + root.measured.sectionGap; width: header.width
    visible: root.rowsDrawn; enabled: root.rowsShown; look: root.look; listLabel: root.listLabel
    listMenuOpen: root.listMenuOpen; orderMenuOpen: root.orderMenuOpen
    order: root.order; reversed: root.reversed; changeMode: root.changeMode; seen: root.seen
    onListClicked: root.openListMenu()
    onOrderClicked: root.openOrderMenu()
  }

  Watchlist {
    id: watchlist
    calendars: root.calendars; x: root.margins; width: root.width - root.margins * 2
    y: listHeader.y + listHeader.height + root.groupGap; height: root.rowsFit.listHeight
    sightHeight: root.rowsFit.sightHeight
    held: root.popupMenu === "row" || root.popupMenu === "order"
    visible: root.rowsDrawn; enabled: root.rowsShown; view: root.view; listKeys: root.listKeys; quotes: root.quotes
    newestTrades: root.newestTrades; nights: root.nights; dayClock: root.dayClock; entries: root.entries
    featuredSymbol: root.featuredSymbol; pinned: root.pinned; scrubShown: root.watchlistScrubShown
    changeMode: root.changeMode; now: root.now; minuteNow: root.minuteNow
    overnightList: Figures.rowsOvernight(root.nightStart, root.watchlistScrubShown)
    owed: root.owed; asking: root.asking; nightFailed: root.nightFailed
    look: root.look; rowHeight: root.listRowHeight; rowGap: root.rowGap
    surfaceOpen: root.surfaceOpen; seen: root.seen; sourceDown: root.yahooDown
    onArranged: if (!root.destroying) Qt.callLater(function() { if (!root.destroying) root.land() })
    onSettlingChanged: if (!root.destroying) Qt.callLater(function() { if (!root.destroying) root.featureLanding() })
    onRowRested: if (!root.destroying) Qt.callLater(function() { if (!root.destroying) root.featureLanding() })
    onFeatureRequested: function(symbol) { root.featureSymbol(symbol) }
    onUnpinRequested: root.togglePin(root.pinned)
    onRemoveRequested: function(symbol) { root.removeRow(symbol) }
    onMenuRequested: function(symbol, x, y) { root.openRowMenu(symbol, Qt.point(x, y)) }
    onManualOrderRequested: function(symbols) { root.cancelAdding(); if (root.service) root.service.setManualOrder(symbols) }
    onMoveRefused: root.say("Switch to manual order to move rows")
    onListsRequested: function(symbol) { root.openSymbolLists(symbol) }
    onPointerMoved: root.landingPointed = false
  }

  QtObject {
    id: searchFeed
    property var gate: root.service ? root.service.yahooGate : null
    property bool active: !!root.search && root.search.active
    property string wanted: root.search ? root.search.searchText.trim() : ""
    property bool out: false
    property var core: null
    signal asked()
    signal ended()
    signal answered(string query, var found, string why)
    function ensureCore() {
      if (core) return core
      if (!root.service || typeof root.service.createSearchFeed !== "function") return null
      core = root.service.createSearchFeed({
        mayAsk: function() { return root.onScreen && root.service && root.service.screensClear() },
        onAsked: function() { searchFeed.out = true; searchFeed.asked() },
        onEnded: function() { searchFeed.out = false; searchFeed.ended() },
        onAnswered: function(query, found, why) { searchFeed.answered(query, found, why) }
      })
      core.setActive(active); core.setWanted(wanted)
      return core
    }
    onGateChanged: { if (core) { core.destroy(); core = null }; if (active) ensureCore() }
    onActiveChanged: { var c = core || (active ? ensureCore() : null); if (c) c.setActive(active) }
    onWantedChanged: { var c = core || (wanted !== "" ? ensureCore() : null); if (c) c.setWanted(wanted) }
    function askSoon() { var c = ensureCore(); if (c) c.askSoon() }
    function ask() { var c = ensureCore(); if (c) c.ask() }
    function askAgain() { var c = ensureCore(); if (c) c.askAgain() }
    function sendWaiting() { if (core) core.sendWaiting() }
    function forget() { if (core) core.forget() }
    function drop() { if (core) core.drop() }
    Component.onDestruction: if (core) { core.destroy(); core = null }
  }

  Loader {
    id: searchLoader
    active: !!root.loadedOverlays.search || root.adding
    z: 5
    anchors.left: parent.left; anchors.right: parent.right; anchors.top: quoteRule.bottom
    anchors.leftMargin: root.margins; anchors.rightMargin: root.margins; anchors.topMargin: root.measured.sectionGap
    // The card clips the results on its way back. Keep their layout and scroll position.
    Binding on height {
      when: root.adding
      value: root.height - searchLoader.y - root.margins
      restoreMode: Binding.RestoreNone
    }
    sourceComponent: SymbolSearch {
      objectName: "symbolSearch"
      anchors.fill: parent; open: root.adding; seen: root.seen; still: !root.surfaceOpen
      opensUp: true
      // After a pick, the button can come back one row lower.
      onFullChanged: if (full) root.searchHome = -1
      readonly property real homeY: root.searchHome >= 0 ? root.searchHome
        : root.chromeHeight + root.rowsFit.listHeight - root.margins - footer.height
      rest: height - (homeY - searchLoader.y)
      feed: searchFeed; active: root.adding && root.surfaceOpen; look: root.look
      placeholder: root.listName !== "" ? "Symbol or company for " + root.listName + "…" : "Symbol or company…"
      members: root.members; available: root.availableFound; own: root.ownFound; putBack: root.putBack; filling: root.filling
      onDrawnChanged: if (!drawn) root.fillOrder = null
      onPicked: function(symbol, pointed) { root.acceptSymbol(symbol, pointed) }
      onChose: function(symbol, result) { root.previewTo(symbol, result) }
      onCancelled: root.cancelAdding()
    }
  }

  Loader {
    id: manageListsLoader
    active: !!root.loadedOverlays.manage || root.managingLists
    z: 5
    anchors.left: parent.left; anchors.right: parent.right; anchors.top: headerRule.bottom; anchors.bottom: parent.bottom
    anchors.leftMargin: root.margins; anchors.rightMargin: root.margins; anchors.topMargin: root.measured.sectionGap; anchors.bottomMargin: root.margins
    sourceComponent: ManageLists {
      objectName: "manageLists"
      topGap: root.measured.sectionGap
      anchors.fill: parent; open: root.managingLists; seen: root.seen; still: !root.surfaceOpen
      active: root.managingLists && root.surfaceOpen; choices: root.lists; look: root.look
      onCreateRequested: function(name) { root.createList(name) }
      onRenameRequested: function(name, newName) { root.renameList(name, newName) }
      onMoveRequested: function(name, delta) { if (root.service) root.service.moveList(name, delta) }
      onDeleteRequested: function(name) { if (root.service) root.service.deleteList(name) }
      onDismissed: root.closeListViews()
    }
  }

  Loader {
    id: symbolListsLoader
    active: !!root.loadedOverlays.lists || root.listsSymbol !== ""
    z: 5
    anchors.left: parent.left; anchors.right: parent.right; anchors.top: headerRule.bottom; anchors.bottom: parent.bottom
    anchors.leftMargin: root.margins; anchors.rightMargin: root.margins; anchors.topMargin: root.measured.sectionGap; anchors.bottomMargin: root.margins
    sourceComponent: SymbolLists {
      id: symbolListsItem
      objectName: "symbolLists"
      topGap: root.measured.sectionGap
      anchors.fill: parent; open: root.listsSymbol !== ""; seen: root.seen; still: !root.surfaceOpen
      active: root.listsSymbol !== "" && root.surfaceOpen
      readonly property string shownSymbol: root.listsSymbol !== "" ? root.listsSymbol : root.heldListsSymbol
      onVisibleChanged: if (!visible && root.listsSymbol === "") root.heldListsSymbol = ""
      choices: root.lists; symbol: shownSymbol
      symbolName: shownSymbol && root.quotes[shownSymbol] ? root.quotes[shownSymbol].name : ""
      note: root.note; look: root.look
      onToggled: function(name, member) { root.setMembership(name, member) }
      onCreateRequested: function(name) {
        var problem = root.service ? root.service.createList(name, root.listsSymbol) : ""
        if (problem !== "") symbolListsItem.problem = problem
        else symbolListsItem.stopNaming()
      }
      onDismissed: root.closeListViews()
    }
  }

  StonksText {
    visible: root.members.length === 0 && watchlist.displayedSymbols.length === 0 && root.rowsDrawn
    x: root.margins; y: watchlist.y; width: root.width - root.margins * 2; height: root.listRowHeight
    horizontalAlignment: Text.AlignHCenter; verticalAlignment: Text.AlignVCenter
    text: "No symbols in " + root.listLabel + " yet"
    color: root.look.dim; font.family: root.fontFamily; font.pixelSize: Style.font.bodySmall; elide: Text.ElideRight
  }

  Footer {
    id: footer
    objectName: "footer"
    anchors.left: parent.left; anchors.right: parent.right; anchors.leftMargin: root.margins; anchors.rightMargin: root.margins
    y: root.edge - root.margins - height; visible: root.rowsDrawn && !root.search?.drawn; enabled: root.rowsShown
    look: root.look; seen: root.seen; still: !root.surfaceOpen; rowHeight: root.rowHeight
    note: root.note; noteOpacity: noteTime.shown
    notice: root.footerSays.restartable && root.footerSays.updatedTo ? "Updated to " + root.footerSays.updatedTo : root.footerSays.text
    detail: root.footerSays.unreadable ? "Fix or remove " + root.listsFile : ""
    action: root.footerSays.unreadable ? "" : root.saveFailed ? "Try again" : root.footerSays.updatedTo ? "Restart shell" : ""
    label: "+  Find or add a symbol"
    undoLabel: root.undoOffered ? "Undo " + root.undoOffered.symbol : ""
    undoOpacity: undoTime.shown
    onUndoClicked: root.undoRemoval()
    updateLabel: root.footerSays.restartable && root.footerSays.updateOffer !== "" ? "Update to " + root.footerSays.updateOffer : ""
    onUpdateClicked: { if (root.service) root.service.flushSave(); root.updates.update(root.footerSays.restartable) }
    onClicked: root.startAdding()
    onNoticeClicked: root.saveFailed ? root.saveAgain() : root.requestRestart()
  }

  Loader {
    id: helpSheetLoader
    active: !!root.loadedOverlays.help || root.showingHelp
    z: 6
    anchors.left: parent.left; anchors.right: parent.right; anchors.top: headerRule.bottom; anchors.bottom: parent.bottom
    anchors.leftMargin: root.margins; anchors.rightMargin: root.margins; anchors.topMargin: root.measured.sectionGap; anchors.bottomMargin: root.margins
    sourceComponent: HelpSheet {
      objectName: "helpSheet"
      topGap: root.measured.sectionGap
      anchors.fill: parent; open: root.showingHelp; active: root.showingHelp && root.surfaceOpen
      seen: root.seen; still: !root.surfaceOpen
      pluginName: root.updates && root.updates.runningName || "Stonks"
      version: root.updates && root.updates.runningVersion || ""; look: root.look
      onCloseRequested: root.closeHelp()
    }
  }

  MouseArea {
    anchors.fill: parent; z: 20; visible: !root.surfaceOpen; acceptedButtons: Qt.AllButtons
    onWheel: function(wheel) { wheel.accepted = true }
  }

  MouseArea {
    anchors.fill: parent; z: 9; visible: root.moreOpen || root.listMenuOpen || root.orderMenuOpen
    hoverEnabled: true; acceptedButtons: Qt.AllButtons
    onClicked: {
      if (root.moreOpen || root.orderMenuOpen) root.popupMenu = ""
      else if (root.listMenu && root.listMenu.typedName.trim()) root.createList(root.listMenu.typedName)
      else root.closeListMenu()
    }
    onWheel: function(wheel) { wheel.accepted = true }
  }

  MouseArea {
    anchors.fill: parent; z: 9; visible: root.rowMenu !== null; hoverEnabled: true; acceptedButtons: Qt.AllButtons
    onClicked: function(mouse) {
      var at = mapToItem(null, mouse.x, mouse.y)
      if (watchlist.clickCounts(at.x, at.y, false)) { root.popupMenu = ""; root.rowMenuData = null }
    }
    onWheel: function(wheel) { wheel.accepted = true }
  }

  Loader {
    id: rowMenuLoader
    active: !!root.loadedOverlays.rowMenu || root.rowMenu !== null
    z: 10
    sourceComponent: ActionMenu {
      objectName: "rowMenu"
      mode: "row"
      opensUp: menu ? (menu.opensUp ?? menu.below + height > root.edge - root.margins) : false
      open: root.rowMenu !== null; seen: root.seen; still: !root.surfaceOpen; active: root.rowMenu !== null && root.surfaceOpen
      readonly property var menu: root.rowMenu || root.heldRowMenu
      onVisibleChanged: if (!visible && root.rowMenu === null) root.heldRowMenu = null
      maxWidth: root.width - root.margins * 2
      width: menu?.width ?? implicitWidth
      x: menu ? Math.max(root.margins, Math.min(menu.x, root.width - root.margins - width)) : 0
      y: !menu ? 0 : opensUp ? Math.max(root.margins, menu.above - height) : menu.below
      lines: menu ? menu.lines.map(function(line) { return line.label }) : []
      question: menu ? menu.question.label : ""
      byKey: root.menuByKey
      look: root.look
      onLineTaken: function(index) { root.takeRowMenu(index) }
      onDismissed: { root.popupMenu = ""; root.rowMenuData = null }
    }
  }

  Loader {
    id: listMenuLoader
    active: !!root.loadedOverlays.listMenu || root.listMenuOpen
    z: 10
    sourceComponent: ListMenu {
      objectName: "listMenu"
      open: root.listMenuOpen; seen: root.seen; still: !root.surfaceOpen; active: root.listMenuOpen && root.surfaceOpen
      x: root.margins
      readonly property int aboveRoom: Math.max(0, listHeader.y - root.fit.listMenuGap - heroBand.y)
      readonly property int enoughBelow: Math.min(contentHeight, leastHeight + 3 * itemHeight)
      // Choosing a shorter list mustn't flip the departing menu to the other side.
      property int belowRoom: 0
      Binding on belowRoom { when: root.listMenuOpen; value: root.rowsFit.listMenuRoom; restoreMode: Binding.RestoreNone }
      opensUp: belowRoom < enoughBelow && aboveRoom > belowRoom
      y: opensUp ? listHeader.y - root.fit.listMenuGap - height : root.fit.listMenuTop
      maxHeight: opensUp ? aboveRoom : belowRoom
      choices: root.lists; current: root.listName; look: root.look; byKey: root.menuByKey
      onChosen: function(name) { root.chooseList(name) }
      onCreateRequested: function(name) { root.createList(name) }
      onManageRequested: root.openManageLists()
      onDismissed: root.closeListMenu()
    }
  }

  Loader {
    id: orderMenuLoader
    active: !!root.loadedOverlays.order || root.orderMenuOpen
    z: 10
    sourceComponent: ActionMenu {
      objectName: "orderMenu"
      mode: "sort"; opensUp: y < listHeader.y; seen: root.seen; still: !root.surfaceOpen
      x: root.width - root.margins - width
      y: root.fit.listMenuTop + height <= root.edge - root.margins
        ? root.fit.listMenuTop : listHeader.y - height - root.fit.listMenuGap
      look: root.look; byKey: root.menuByKey; open: root.orderMenuOpen; active: root.orderMenuOpen && root.surfaceOpen
      order: root.order; reversed: root.reversed; changeMode: root.changeMode
      quote: root.featuredQuote; newest: root.featuredNewest
      onUnitChosen: function(mode) { root.popupMenu = ""; if (root.service) root.service.persist({ changeMode: mode }) }
      onOrderChosen: function(order, reversed) { root.popupMenu = ""; if (root.service) root.service.setOrder(order, reversed) }
      onDismissed: root.popupMenu = ""
    }
  }

  Loader {
    id: moreMenuLoader
    active: !!root.loadedOverlays.more || root.moreOpen
    z: 10
    sourceComponent: ActionMenu {
      objectName: "moreMenu"
      mode: "more"; seen: root.seen; still: !root.surfaceOpen
      x: root.width - root.margins - width
      y: header.y + header.height + Style.space(6)
      look: root.look; byKey: root.menuByKey; open: root.moreOpen; active: root.moreOpen && root.surfaceOpen
      windowHost: root.windowHost; barPill: root.barPill; soundsOn: root.soundsOn
      symbol: header.symbol; quote: root.featuredQuote; day: root.featuredDay
      newest: root.featuredNewest; changeMode: root.changeMode; calendars: root.calendars
      onSoundsRequested: root.toggleSounds()
      onHelpRequested: root.toggleHelp()
      onDismissed: root.popupMenu = ""
    }
  }

  ChartMotion {
    id: motion
    view: root.view
    surfaceOpen: root.surfaceOpen
    onScreen: root.seen
    retro: root.retro
    calendars: root.calendars
    onReplayStarted: function(from, to) {
      if (root.sounds) root.sounds.playReplay(root, { geometry: motion.geometry, grid: root.retro ? heroBand.pixelGridNow() : null,
        from: from, to: to, seconds: motion.replayDuration / 1000 })
    }
    onReplayCut: if (root.sounds) root.sounds.stopReplay(root)
    onScrubTChanged: if (!scrubT) root.chimed = -1
  }

  component ListHeader: Item {
    id: listHdr
    property Look look
    property bool seen: true
    property string listLabel
    property bool listMenuOpen
    property bool orderMenuOpen
    property string order
    property bool reversed
    property string changeMode: "pct"
    signal listClicked()
    signal orderClicked()

    implicitHeight: Style.space(28)
    readonly property int gap: Style.space(8)
    readonly property int pad: Style.space(10)
    readonly property int round: look.retro ? 0 : Style.cornerRadius

    FontMetrics { id: metrics; font.family: listHdr.look.fontFamily; font.pixelSize: Style.font.body }

    readonly property int chevronWidth: {
      var font = metrics.font
      return Math.ceil(metrics.advanceWidth("󰅀"))
    }
    readonly property int signRoom: {
      var font = metrics.font
      return Math.ceil(Math.max(metrics.advanceWidth("%"), metrics.advanceWidth("±")))
    }
    readonly property int unitsWidth: signRoom + pad * 2 - 1
    readonly property int orderRoom: {
      var font = metrics.font
      var widest = 0
      for (var sort of Layout.SORTS) widest = Math.max(widest, metrics.advanceWidth(sort.button))
      return Math.ceil(widest) + chevronWidth + pad * 2 + Style.space(6) + unitsWidth
    }

    Rectangle {
      id: listButton
      objectName: "listControl"
      height: listHdr.height
      readonly property int extra: listHdr.pad * 2 + listChevron.width + Style.space(4)
      implicitWidth: listWords.implicitWidth + extra
      width: Math.min(implicitWidth, Math.max(0, listHdr.width - listHdr.orderRoom - listHdr.gap))
      radius: listHdr.round
      color: listMouse.pressed ? Style.pressedFillFor(listHdr.look.foreground, Commons.Color.accent)
        : listHdr.listMenuOpen || listMouse.containsMouse ? Style.hoverFillFor(listHdr.look.foreground, Commons.Color.accent) : "transparent"
      Behavior on color { ColorAnimation { duration: Layout.duration(Style, 80) } }

      Text {
        id: listWords
        objectName: "listLabel"
        x: listHdr.pad
        width: Math.max(0, parent.width - listButton.extra)
        anchors.verticalCenter: parent.verticalCenter
        textFormat: Text.PlainText
        text: listHdr.listLabel
        font.family: listHdr.look.fontFamily
        font.pixelSize: Style.font.body
        font.bold: true
        color: listHdr.look.foreground
        elide: Text.ElideRight
      }
      Text {
        id: listChevron
        objectName: "listChevron"
        anchors.right: parent.right
        anchors.rightMargin: listHdr.pad
        anchors.verticalCenter: parent.verticalCenter
        textFormat: Text.PlainText
        text: "󰅀"
        font.family: listHdr.look.fontFamily
        font.pixelSize: Style.font.body
        color: listHdr.look.foreground
        rotation: listHdr.listMenuOpen ? 180 : 0
        Behavior on rotation {
          enabled: listHdr.seen
          NumberAnimation { duration: Layout.duration(Style, 140); easing.type: Easing.OutCubic }
        }
      }
      MouseArea {
        id: listMouse
        anchors.fill: parent
        cursorShape: Qt.PointingHandCursor
        hoverEnabled: true
        onClicked: listHdr.listClicked()
      }
    }

    BorderSurface {
      id: orderButton
      objectName: "orderControl"
      anchors.right: parent.right
      height: listHdr.height
      width: Math.ceil(orderWords.implicitWidth) + listHdr.chevronWidth + listHdr.pad * 2 + Style.space(6) + listHdr.unitsWidth
      radius: listHdr.round
      readonly property bool hot: listHdr.orderMenuOpen || orderMouse.containsMouse
      color: orderMouse.pressed ? Style.pressedFillFor(listHdr.look.foreground, Commons.Color.accent)
        : hot ? Style.hoverFillFor(listHdr.look.foreground, Commons.Color.accent)
        : Style.normalFillFor(listHdr.look.foreground, Commons.Color.accent)
      borderSpec: Border.controlSpec(hot ? "hover-cursor" : "normal", listHdr.look.foreground, Commons.Color.accent)
      Behavior on color { ColorAnimation { duration: Layout.duration(Style, 80) } }

      Text {
        id: orderWords
        objectName: "orderLabel"
        x: listHdr.pad
        anchors.verticalCenter: parent.verticalCenter
        textFormat: Text.PlainText
        text: Layout.orderLabel(listHdr.order, listHdr.reversed)
        font.family: listHdr.look.fontFamily
        font.pixelSize: Style.font.body
        color: listHdr.look.foreground
      }
      Rectangle {
        x: listHdr.pad + Math.ceil(orderWords.implicitWidth) + listHdr.pad - 1
        anchors.verticalCenter: parent.verticalCenter
        width: 1
        height: Style.space(12)
        color: listHdr.look.foreground
        opacity: 0.22
      }
      Text {
        id: unitWords
        objectName: "unitLabel"
        x: listHdr.pad + Math.ceil(orderWords.implicitWidth) + listHdr.pad * 2 - 1
        width: listHdr.signRoom
        horizontalAlignment: Text.AlignHCenter
        anchors.verticalCenter: parent.verticalCenter
        textFormat: Text.PlainText
        text: listHdr.changeMode === "abs" ? "±" : "%"
        font.family: listHdr.look.fontFamily
        font.pixelSize: Style.font.body
        color: listHdr.look.foreground
      }
      Text {
        id: orderChevron
        objectName: "orderChevron"
        anchors.right: parent.right
        anchors.rightMargin: listHdr.pad
        anchors.verticalCenter: parent.verticalCenter
        textFormat: Text.PlainText
        text: "󰅀"
        font.family: listHdr.look.fontFamily
        font.pixelSize: Style.font.body
        color: listHdr.look.dim
        rotation: listHdr.orderMenuOpen ? 180 : 0
        Behavior on rotation {
          enabled: listHdr.seen
          NumberAnimation { duration: Layout.duration(Style, 140); easing.type: Easing.OutCubic }
        }
      }
      MouseArea {
        id: orderMouse
        anchors.fill: parent
        cursorShape: Qt.PointingHandCursor
        hoverEnabled: true
        onClicked: listHdr.orderClicked()
      }
    }
  }

  component Footer: Item {
    id: footerItem

    property Look look
    property bool seen: true
    property bool still: false
    property int rowHeight: Style.space(30)
    property string note: ""
    property string notice: ""
    property string action: ""
    property string detail: ""
    property string label: "+  Find or add a symbol"
    property string undoLabel: ""
    property real undoOpacity: 1
    property bool undoHovered: false
    property string updateLabel: ""
    readonly property bool undoing: undoLabel !== ""
    readonly property string sideLabel: undoing ? undoLabel : updateLabel
    readonly property bool acts: !note && !notice
    readonly property real undoRoom: sideLabel !== "" ? Math.ceil(sideButton.implicitWidth) + Style.space(4) : 0
    property real wordsRoom: 0
    property real sideIn: 1
    property real noteIn: 1

    Component.onCompleted: settle()
    onUndoRoomChanged: {
      if (still) return
      if (!seen || !visible || Layout.duration(Style, 160) <= 0 || Math.abs(undoRoom - wordsRoom) < 0.5) {
        roomAnim.stop(); wordsRoom = undoRoom; return
      }
      roomAnim.stop(); roomAnim.to = undoRoom; roomAnim.start()
    }
    onWordsRoomChanged: if (roomAnim.running && Math.abs(wordsRoom - roomAnim.to) < 0.5) {
      roomAnim.stop(); wordsRoom = roomAnim.to
    }
    NumberAnimation { id: roomAnim; target: footerItem; property: "wordsRoom"; duration: Layout.duration(Style, 160); easing.type: Easing.OutCubic }

    onSideLabelChanged: {
      if (still) return
      if (sideLabel !== "" && seen && visible && Layout.duration(Style, 140) > 0) {
        sideInAnim.stop(); sideIn = 0; sideInAnim.start()
      } else {
        sideInAnim.stop(); sideIn = 1
      }
    }
    onSideInChanged: if (sideInAnim.running && sideIn > 0.99) { sideInAnim.stop(); sideIn = 1 }
    NumberAnimation { id: sideInAnim; target: footerItem; property: "sideIn"; to: 1; duration: Layout.duration(Style, 140); easing.type: Easing.OutCubic }

    onNoteChanged: {
      if (still) return
      if (note !== "" && noteOpacity >= 1 && seen && visible && Layout.duration(Style, 120) > 0) {
        noteInAnim.stop(); noteIn = 0; noteInAnim.start()
      } else {
        noteInAnim.stop(); noteIn = 1
      }
    }
    onNoteOpacityChanged: if (noteOpacity < 1 && noteInAnim.running) { noteInAnim.stop(); noteIn = 1 }
    onNoteInChanged: if (noteInAnim.running && noteIn > 0.99) { noteInAnim.stop(); noteIn = 1 }
    NumberAnimation { id: noteInAnim; target: footerItem; property: "noteIn"; to: 1; duration: Layout.duration(Style, 120); easing.type: Easing.OutCubic }

    readonly property bool hovered: addMouse.containsMouse || addButtonHovered
    property bool addButtonHovered: false
    property real noteOpacity: 1
    property real coveredOpacity: 1
    function fadeIn() { coveredIn.restart() }
    function freeze() {
      if (coveredIn.running) coveredIn.pause()
      if (roomAnim.running) roomAnim.pause()
      if (sideInAnim.running) sideInAnim.pause()
      if (noteInAnim.running) noteInAnim.pause()
    }
    function settle() {
      coveredIn.stop(); coveredOpacity = 1
      roomAnim.stop(); wordsRoom = undoRoom
      sideInAnim.stop(); sideIn = 1
      noteInAnim.stop(); noteIn = 1
    }
    onSeenChanged: if (!seen) Qt.callLater(function() { if (!footerItem.seen && !footerItem.still) footerItem.settle() })
    Connections {
      target: Style
      ignoreUnknownSignals: true
      function onReduceMotionChanged() { if (Style.reduceMotion) footerItem.settle() }
    }
    NumberAnimation { id: coveredIn; target: footerItem; property: "coveredOpacity"; from: 0; to: 1; duration: Layout.duration(Style, 160); easing.type: Easing.Bezier; easing.bezierCurve: Layout.curve(Style) }
    onCoveredOpacityChanged: if (coveredIn.running && coveredOpacity > 0.99) { coveredIn.stop(); coveredOpacity = 1 }

    signal clicked()
    signal noticeClicked()
    signal undoClicked()
    signal updateClicked()

    readonly property int barHeight: Math.max(rowHeight, footerWords.implicitHeight + Style.space(4))
    implicitHeight: barHeight
    height: implicitHeight

    Rectangle { anchors.fill: parent; color: footerItem.look.ground }

    // Outlined add button via qs.Ui.Button when no note or notice covers it.
    Button {
      id: addButton
      z: 1
      visible: footerItem.acts
      anchors.fill: parent
      anchors.rightMargin: footerItem.wordsRoom
      bordered: true
      leftAlign: true
      radius: footerItem.look.retro ? 0 : Style.cornerRadius
      foreground: footerItem.look.foreground
      fontFamily: footerItem.look.fontFamily
      fontSize: Style.font.body
      horizontalPadding: Style.space(10)
      verticalPadding: 0
      opacity: footerItem.coveredOpacity
      text: ""
      onHovered: function(h) { footerItem.addButtonHovered = h }
      onClicked: footerItem.clicked()
    }

    // Words shown over addButton (when acting) or directly on ground (note/notice).
    Item {
      z: 2
      anchors.fill: parent
      anchors.rightMargin: footerItem.wordsRoom

      StonksText {
        id: footerWords
        objectName: "footerText"
        anchors.left: parent.left
        anchors.leftMargin: footerItem.acts ? Style.space(10) : 0
        anchors.verticalCenter: parent.verticalCenter
        width: Math.max(0, footerItem.width - footerItem.undoRoom - (footerItem.acts ? Style.space(20) : 0)
          - (noticeButton.visible ? noticeButton.width + Style.space(10) : 0))
        elide: Text.ElideRight
        text: footerItem.note || (footerItem.notice ? footerItem.notice + (footerItem.detail ? "\n" + footerItem.detail : "") : footerItem.label)
        color: footerItem.look.foreground
        opacity: footerItem.note ? footerItem.noteOpacity * footerItem.noteIn : footerItem.coveredOpacity
        font.family: footerItem.look.fontFamily
        font.pixelSize: footerItem.detail ? Style.font.caption : Style.font.body
      }

      MouseArea {
        id: addMouse
        visible: !footerItem.acts
        anchors.fill: parent
        hoverEnabled: true
        cursorShape: Qt.ArrowCursor
        acceptedButtons: Qt.NoButton
      }

      Button {
        id: noticeButton
        objectName: "noticeAction"
        visible: !footerItem.note && footerItem.action !== ""
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        bordered: true
        radius: footerItem.look.retro ? 0 : Style.cornerRadius
        foreground: footerItem.look.foreground
        fontFamily: footerItem.look.fontFamily
        fontSize: Style.font.bodySmall
        horizontalPadding: Style.space(10)
        verticalPadding: Style.space(5)
        text: footerItem.action
        onClicked: footerItem.noticeClicked()
      }
    }

    Button {
      id: sideButton
      objectName: "footerUndo"
      z: 3
      visible: footerItem.sideLabel !== ""
      anchors.top: parent.top
      anchors.bottom: parent.bottom
      anchors.right: parent.right
      bordered: true
      radius: footerItem.look.retro ? 0 : Style.cornerRadius
      foreground: footerItem.look.foreground
      fontFamily: footerItem.look.fontFamily
      fontSize: Style.font.bodySmall
      horizontalPadding: Style.space(10)
      verticalPadding: 0
      opacity: Math.min(1, footerItem.wordsRoom / Math.max(1, footerItem.undoRoom)) * (footerItem.undoing ? footerItem.undoOpacity : 1) * footerItem.sideIn
      text: footerItem.sideLabel
      onHovered: function(h) { footerItem.undoHovered = h }
      onClicked: footerItem.undoing ? footerItem.undoClicked() : footerItem.updateClicked()
    }
  }

  component HelpSheet: PickerSheet {
    id: helpSheet
    keysTo: null
    headingTitle: "Keyboard shortcuts"
    headingAction: "Close"
    onHeadingDismissed: closeRequested()
    onOpened: scroll.contentY = 0

    property string pluginName: "Stonks"
    property string version: ""
    signal closeRequested()

    readonly property var groups: [
      { title: "Watchlist", rows: [
        { key: "↑ ↓", does: "Move the selection" },
        { key: "PgUp PgDn", does: "Move a screenful" },
        { key: "Home End", does: "First or last row" },
        { key: "Enter", does: "Show the row's chart" },
        { key: "Ctrl+↑ ↓", does: "Move a row or watchlist" },
        { key: "p", does: "Pin to bar or unpin" },
        { key: "a /", does: "Find or add a symbol" },
        { key: "Del ⌫", does: "Remove the row" },
        { key: "Ctrl+Z", does: "Undo a removal" },
        { key: "r", does: "Refresh the prices" }
      ]},
      { title: "Chart", rows: [
        { key: "← →", does: "Move along the chart" },
        { key: "[ ]", does: "Change the range" },
        { key: "s", does: "Switch chart style" }
      ]},
      { title: "Menus", rows: [
        { key: "w", does: "Open your watchlists" },
        { key: "o", does: "Open Sort" },
        { key: "u", does: "Switch % and ±" },
        { key: "m", does: "Open More" },
        { key: "Esc", does: "Close" }
      ]}
    ]
    readonly property int split: 1
    readonly property bool twoColumns: width >= Style.space(420)
    readonly property int columnWidth: twoColumns ? Math.floor((width - columns.spacing) / 2) : width
    readonly property int contentHeight: headingHeight + scroll.contentHeight
    readonly property int keyWidth: {
      var font = keyMetrics.font
      var widest = 0
      for (var g = 0; g < groups.length; g++)
        for (var r = 0; r < groups[g].rows.length; r++) widest = Math.max(widest, Math.ceil(keyMetrics.advanceWidth(groups[g].rows[r].key)))
      return widest
    }
    FontMetrics { id: keyMetrics; font.family: helpSheet.look.fontFamily; font.pixelSize: Style.font.caption; font.bold: true }


    Flickable {
      id: scroll
      y: helpSheet.headingHeight
      width: parent.width
      height: Math.max(0, helpSheet.height - helpSheet.headingHeight)
      contentWidth: width
      contentHeight: sheetColumn.implicitHeight
      clip: true
      boundsBehavior: Flickable.StopAtBounds
      interactive: contentHeight > height
      Controls.ScrollBar.vertical: Controls.ScrollBar {
        id: helpBar
        z: 10
        background: null
        contentItem: Rectangle {
          radius: helpSheet.look.retro ? 0 : Style.cornerRadius
          color: helpSheet.look.foreground
          opacity: helpBar.pressed ? 0.9 : helpBar.hovered ? 0.6 : 0.32
        }
        onParentChanged: { if (parent) { anchors.right = parent.right; anchors.top = parent.top; anchors.bottom = parent.bottom } }
        width: Style.space(8)
        padding: Style.space(2)
        hoverEnabled: true
        policy: scroll.interactive ? Controls.ScrollBar.AlwaysOn : Controls.ScrollBar.AlwaysOff
        visible: scroll.interactive
        minimumSize: Math.min(1, Style.space(24) / Math.max(1, availableHeight))
      }

      Column {
        id: sheetColumn
        width: parent.width
        spacing: Style.space(20)
        Row {
          id: columns
          spacing: Style.space(20)
          Repeater {
            model: helpSheet.twoColumns ? [helpSheet.groups.slice(0, helpSheet.split), helpSheet.groups.slice(helpSheet.split)] : [helpSheet.groups]
            Column {
              id: side
              required property var modelData
              width: helpSheet.columnWidth
              spacing: Style.space(24)
              Repeater {
                model: side.modelData
                delegate: HelpGroup { look: helpSheet.look; width: helpSheet.columnWidth; keyWidth: helpSheet.keyWidth }
              }
            }
          }
        }
        PanelSeparator { foreground: helpSheet.look.foreground }
        StonksText {
          objectName: "helpCredit"
          width: parent.width
          text: (helpSheet.version ? (helpSheet.pluginName || "Stonks") + " " + helpSheet.version + "\n" : "") + "Prices from Yahoo · Overnight from Robinhood"
          color: helpSheet.look.dim
          font.family: helpSheet.look.fontFamily
          font.pixelSize: Style.font.caption
          lineHeight: 1.5
          wrapMode: Text.WordWrap
        }
      }
    }
  }

  component HelpGroup: Column {
    id: helpGroup
    required property var modelData
    property Look look
    property int keyWidth: 0
    spacing: Style.space(12)

    PanelSectionHeader {
      text: helpGroup.modelData.title.toUpperCase()
      color: helpGroup.look.dim
      foreground: helpGroup.look.foreground
      fontFamily: helpGroup.look.fontFamily
    }

    Repeater {
      model: helpGroup.modelData.rows

      Row {
        id: helpRow
        required property var modelData
        width: helpGroup.width
        spacing: Style.space(10)

        StonksText {
          width: helpGroup.keyWidth
          text: helpRow.modelData.key
          color: helpGroup.look.foreground
          font.family: helpGroup.look.fontFamily
          font.pixelSize: Style.font.caption
          font.bold: true
        }
        StonksText {
          width: parent.width - helpGroup.keyWidth - parent.spacing - Style.space(8)
          text: helpRow.modelData.does
          color: helpGroup.look.dim
          font.family: helpGroup.look.fontFamily
          font.pixelSize: Style.font.caption
          wrapMode: Text.WordWrap
        }
      }
    }
  }
}
