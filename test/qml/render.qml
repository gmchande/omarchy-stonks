import QtQuick
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "plugin/Calendar.js" as Calendar
import "plugin/Chart.js" as Chart
import "plugin/Layout.js" as Layout
import "plugin/Overnight.js" as Overnight
import "plugin/Quote.js" as Quote
import "plugin/Search.js" as Search
import "plugin"

// Offscreen visual renderer for core states (theme-<look>-<theme>,
// popup-lists-menu-*, popup-lists-symbol-*, share-of-sweep-*,
// popup-order-menu-*, popup-more-*, popup-search-*,
// popup-lists-manage-*, popup-nest-1d-*).
Harness {
  id: root
  walk: false
  marker: "RENDER DONE"

  readonly property string asked: Quickshell.env("STONKS_VISUAL_STATE") || "theme-smooth-tokyo-night"
  readonly property bool shareOf: asked.indexOf("share-of-") === 0
  readonly property string stateName: shareOf ? "popup-" + asked.slice("share-of-".length) : asked
  readonly property string outPath: Quickshell.env("STONKS_VISUAL_OUT")
  readonly property string fixtureDir: Quickshell.env("STONKS_FIXTURES")
  readonly property string calendarPath: Quickshell.env("STONKS_VISUAL_CALENDARS")

  readonly property bool themeState: /^theme-(smooth|retro)-/.test(stateName)
  readonly property bool retroLook: themeState ? stateName.indexOf("theme-retro-") === 0 : stateName.indexOf("-smooth") < 0
  readonly property var sweepMatch: /^popup-sweep-(\d{4}-\d\d-\d\d-\d{4})-([a-z0-9.-]+)-(smooth|retro)$/.exec(stateName)
  readonly property bool nestDayState: stateName.indexOf("popup-nest-1d-") === 0
  readonly property bool bigList: !themeState && !sweepMatch && !nestDayState

  property Look.TrendColors trendColors: Look.TrendColors {}
  readonly property color groundColor: Qt.rgba(Commons.Color.popups.background.r, Commons.Color.popups.background.g, Commons.Color.popups.background.b, 1)
  readonly property color barGround: Qt.rgba(Commons.Color.bar.background.r, Commons.Color.bar.background.g, Commons.Color.bar.background.b, 1)
  property int now: 1789156800
  property var pillQuote: null
  readonly property var pillUpQuote: pillQuote ? Object.assign({}, pillQuote, { prevClose: pillQuote.price * 0.97 }) : null
  property var savedFigures: ({})

  function readJson(path) {
    var v = Qt.createQmlObject('import Quickshell.Io; FileView { blockLoading: true; printErrors: false }', root)
    v.path = path
    var txt = String(v.text() || "")
    v.destroy()
    return txt ? JSON.parse(txt) : null
  }
  function readChart(json, cents, at) {
    return Quote.parseChart(json, cents, at, function(l) { return Overnight.yahooNight(l, stub.calendars) })
  }
  function robinhoodAnswers(answer, syms) {
    var results = Overnight.overnightResults(answer)
    if (!results) return null
    var out = {}
    syms.forEach(function(s, i) { out[s] = Overnight.overnightAnswer(results, syms, i) })
    return out
  }

  QtObject {
    id: stub
    readonly property string pluginId: "grvc.stonks"
    property var symbols: ["AAPL", "SHOP.TO"]
    property var shown: ["AAPL", "SHOP.TO"]
    property var allSymbols: symbols
    property string listName: ""
    property var lists: [{ name: "", label: "All", count: symbols.length, symbols: symbols }]
    property var quotes: ({})
    property var entries: ({})
    property var calendars: null
    property string featuredSymbol: "AAPL"
    property string pinned: ""
    readonly property string barSymbol: pinned || featuredSymbol
    property string order: "manual"
    property bool reversed: false
    property string changeMode: "pct"
    property int now: root.now
    property string range: "1D"
    property var nights: null
    property var nightFailed: ({})
    property var arriving: []
    property var lastRemoval: null
    property bool retro: root.retroLook
    property color foreground: Commons.Color.popups.text
    property color upColor: root.trendColors.upOn(root.groundColor)
    property color downColor: root.trendColors.downOn(root.groundColor)
    property string fontFamily: Style.font.family
    readonly property var newestTrades: {
      var out = {}
      symbols.forEach(function(s) { var n = Chart.newestTradeOf(s, quotes[s], nights, calendars); if (n) out[s] = n })
      return out
    }
    readonly property var view: ({ featured: featuredSymbol, range: range, list: listName, listKey: "=" + listName,
      order: order, reversed: reversed, changeMode: changeMode, rows: symbols, shown: shown, allSymbols: allSymbols,
      chart: Chart.viewChart(featuredSymbol, range, quotes, entries, ({}), nights, root.sweepMatch ? calendars : null) })
    readonly property var surfaceState: ({
      quotes: quotes, entries: entries, newestTrades: newestTrades, nights: nights, nightFailed: nightFailed,
      previewEntries: ({}), fundamentals: root.savedFigures[featuredSymbol] ? ({ [featuredSymbol]: { status: "ok", fundamentals: root.savedFigures[featuredSymbol] } }) : ({}),
      lists: lists, listKeys: lists.map(function(l) { return "=" + l.name }), members: symbols, arriving: arriving,
      removal: lastRemoval, changeMode: changeMode, retro: retro, soundsOn: true, owed: ({}), asking: ({}),
      refreshing: false, listsUnreadable: false, saveFailed: false, editsUnsaved: false, yahooPause: "", yahooPausedUntil: 0
    })
    property string previewSymbol: ""
    readonly property var previewView: view
    property var previewSurface: null
    function preview(s, sym) { previewSurface = sym ? s : null; previewSymbol = sym }
    function pillShown(p, s) {}
    function persist(v) {}
    function setRange(v) {}
    function screensClear() { return true }
    function surfaceShown(s, o) {}
    function rowsSeen(s, syms) {}
    function drawingIn(s, r) {}
    function feature(s) { featuredSymbol = s }
    function removeSymbol(s) {}
    function setManualOrder(s) {}
    function addSymbol(s) {}
    function setOrder(v) { order = v }
    function switchList(n) {}
    function createList(n) { return "" }
  }

  QtObject { id: updates; property string newVersion: ""; property string releasedVersion: ""; property string runningVersion: "1.5.0" }

  function load() {
    stub.calendars = readJson(calendarPath)
    var aapl = readChart(readJson(fixtureDir + "/aapl.json"))
    var nestDay = readChart(readJson(fixtureDir + "/nest-2026-09-11-day-prepost.json"))
    var spyDay = readChart(readJson(fixtureDir + "/spy-2026-09-11-day-prepost.json"))
    var shop = readChart(readJson(fixtureDir + "/shop-to.json"))
    var figs = {}
    ;[["aapl", "AAPL"], ["nbis-ps", "NBIS"], ["shop-to", "SHOP.TO"]].forEach(function(p) {
      var j = readJson(fixtureDir + "/fundamentals/quote-" + p[0] + ".json")
      if (j) figs[p[1] === "NBIS" ? "NEST" : p[1]] = Quote.parseFundamentals(j, p[1])
    })
    root.savedFigures = figs

    if (themeState) {
      var aaplDown = readChart(readJson(fixtureDir + "/aapl-2026-09-04-day-prepost.json"))
      root.now = nestDay.marketTime + 120
      stub.symbols = ["SPY", "AAPL", "NEST"]; stub.shown = stub.symbols.slice()
      stub.quotes = { SPY: spyDay, AAPL: aaplDown, NEST: nestDay }
      stub.entries = { SPY: { status: "ok", receivedAt: root.now }, AAPL: { status: "ok", receivedAt: root.now }, NEST: { status: "ok", receivedAt: root.now } }
      stub.featuredSymbol = "NEST"; root.pillQuote = nestDay
      return
    }
    if (nestDayState) {
      root.now = nestDay.marketTime + 120
      stub.symbols = ["NEST", "AAPL"]; stub.shown = ["NEST", "AAPL"]
      stub.quotes = { NEST: nestDay, AAPL: aapl }
      stub.entries = { NEST: { status: "ok", receivedAt: root.now }, AAPL: { status: "ok", receivedAt: root.now } }
      stub.featuredSymbol = "NEST"
      return
    }
    if (sweepMatch) {
      var mom = sweepMatch[1], symKey = sweepMatch[2]
      var featured = symKey === "gspc" ? "^GSPC" : symKey.toUpperCase()
      var folder = fixtureDir + "/moments/listings-" + mom
      var dm = /^(.{10})-(\d\d)(\d\d)$/.exec(mom)
      root.now = Calendar.epochAt(Overnight.overnightMarket(stub.calendars), dm[1], dm[2] + ":" + dm[3])
      var listed = ["NEST", "KILN", "SPY", "BOLT", "^GSPC", "BTC-USD", "SHEL.L", "7203.T"]
      var quotes = {}, entries = {}, nights = {}
      var cents = Calendar.centExchanges(stub.calendars)
      listed.forEach(function(s) {
        var f = s.toLowerCase().replace(/^\^/, "")
        var j = readJson(folder + "/" + f + ".json")
        if (j) { quotes[s] = Chart.carryClose(null, readChart(j, cents, root.now), stub.calendars, root.now); entries[s] = { status: "ok", receivedAt: root.now } }
      })
      var rh = readJson(folder + "/robinhood-day.json")
      var us = ["NEST", "KILN", "SPY", "BOLT"]
      var ans = rh ? robinhoodAnswers(rh, us) : null
      if (ans) us.forEach(function(s) { nights[s] = Object.assign({ status: "ok", bars: [], from: null, through: null }, ans[s]) })
      stub.symbols = listed; stub.shown = listed.slice(); stub.quotes = quotes; stub.entries = entries; stub.nights = nights; stub.featuredSymbol = featured
      return
    }
    // 22-symbol watchlist for popup overlays (lists menu/symbol/manage, order menu, more menu, search).
    var fixture = readJson(fixtureDir + "/list-22.json")
    var names = [], loaded = {}, fresh = {}
    for (var i = 0; i < fixture.quotes.length; i++) {
      var e = fixture.quotes[i], q = e.response ? readChart(e.response) : null, name = q ? q.symbol : e.symbol
      names.push(name); if (q) loaded[name] = q
    }
    loaded.AAPL = aapl; loaded.SPY = spyDay; loaded["SHOP.TO"] = shop
    root.now = loaded.MZ.marketTime + 120
    names.forEach(function(n) { fresh[n] = { status: "ok", receivedAt: root.now } })
    stub.symbols = names; stub.shown = names.slice(); stub.quotes = loaded; stub.entries = fresh; stub.featuredSymbol = "MZ"
    var ch = function(name, syms) { return { name: name, label: name || "All", count: syms.length, symbols: syms } }
    stub.lists = [ch("", names), ch("My Watchlist", names.slice(0, 8)), ch("Watching", names.slice(3, 8)),
      ch("Growth", []), ch("Wins", names.slice(10, 14)), ch("Losses", names.slice(14, 17))]
  }

  Component.onCompleted: {
    load()
    if (stateName.indexOf("popup-search-") === 0) {
      body.overlayMode = "search"
      var s = Search.parseSearch(readJson(fixtureDir + "/search.json")).results
      body.search.results = s; body.search.searchText = "SHOP"; body.search.resultsQuery = "SHOP"; body.search.answer = "results"
      var sf = find(body.search, "searchField"); if (sf) sf.text = "SHOP"
      body.search.suspend()
    } else if (stateName.indexOf("popup-order-menu-") === 0) {
      body.openOrderMenu()
    } else if (stateName.indexOf("popup-more-") === 0) {
      body.windowHost = stub
      body.barPill = { barStyles: ["icon", "arrow", "sparkline", "text", "full"], barStyle: "sparkline" }
      body.openMore()
    } else if (stateName.indexOf("popup-lists-menu-") === 0) {
      Qt.callLater(function() { body.watchlist.cursorSymbol = stub.shown[2] })
      body.openListMenu()
    } else if (stateName.indexOf("popup-lists-symbol-") === 0) {
      var at = body.watchlist.rowItem(body.watchlist.cursorRow)
      body.openRowMenu(at.symbol, at.mapToItem(null, 80, at.height / 2), "lists")
    } else if (stateName.indexOf("popup-lists-manage-") === 0) {
      body.openManageLists()
    }
  }

  QtObject {
    id: shareCamera
    property bool busy: false
    function shoot(item, symbol, taken, done) {
      return item.grabToImage(function(result) {
        taken(); result.saveToFile(root.outPath); done(0); root.finish()
      }, Qt.size(item.width, item.height))
    }
  }

  FloatingWindow {
    id: renderWindow
    visible: true
    color: root.groundColor
    implicitWidth: root.themeState ? 480 + 410 : 480
    implicitHeight: root.themeState
      ? Math.max(body.fittedHeight(body.chromeHeight + 3 * body.rowPitch - body.rowGap) + 32, pillColumn.implicitHeight + 40)
      : body.fittedHeight(body.chromeHeight + 6 * body.rowPitch - body.rowGap) + 32

    Rectangle {
      id: frame
      anchors.fill: parent
      color: root.groundColor
      Item {
        x: 16; y: 16
        width: (root.themeState ? 480 : parent.width) - 32
        height: parent.height - 32
        StonksBody {
          id: body
          anchors.fill: parent
          service: stub; updates: updates; foreground: stub.foreground; upColor: stub.upColor; downColor: stub.downColor
          fontFamily: stub.fontFamily; surfaceOpen: true; switchesPanels: true; margins: 0; chartHeight: Style.space(172); ground: root.groundColor
          Component.onCompleted: {
            var a = root.find(body, "animal"); if (a) a.seen = false
            var sc = root.find(body, "smoothChart"); if (sc) sc.still = true
            var rc = root.find(body, "retroChart"); if (rc) rc.still = true
            var yr = root.find(body, "yearRule"); if (yr) yr.seen = false
          }
        }
      }
      Column {
        id: pillColumn
        visible: root.themeState
        x: 488; y: 20; spacing: 8
        Repeater {
          model: root.themeState ? ["sparkline", "arrow", "text", "icon"].map(function(s) { return { style: s, day: "down" } })
            .concat([{ style: "text", day: "up" }, { style: "icon", day: "up" }]) : []
          Row {
            id: pillRow
            required property var modelData
            spacing: 16
            StonksText {
              width: 80; anchors.verticalCenter: parent.verticalCenter
              text: pillRow.modelData.style.toUpperCase() + (pillRow.modelData.day === "up" ? " · UP" : "")
              color: Commons.Color.muted; font.family: Style.font.family; font.pixelSize: 10; font.bold: true
            }
            Rectangle {
              width: Math.max(230, Style.space(205)); height: Style.bar.sizeHorizontal; color: root.barGround
              QtObject {
                id: pSvc
                readonly property var quote: pillRow.modelData.day === "up" ? root.pillUpQuote : root.pillQuote
                readonly property string barSymbol: quote ? quote.symbol : ""
                readonly property string pinned: ""
                readonly property bool ready: true
                readonly property bool retro: root.retroLook
                readonly property string changeMode: "pct"
                readonly property var quotes: quote ? ({ [quote.symbol]: quote }) : ({})
                readonly property var entries: quote ? ({ [quote.symbol]: { status: "ok", receivedAt: root.now } }) : ({})
                readonly property var owed: ({})
                readonly property var asking: ({})
                readonly property var newestTrades: ({})
                readonly property var nights: null
                readonly property var nightFailed: ({})
                readonly property int dayClock: 0
                readonly property int now: root.now
                readonly property var calendars: stub.calendars
                readonly property var yahooGate: ({ pause: "", pausedUntil: 0 })
                readonly property var barLine: quote ? { day: quote, geometry: Chart.chartGeometry(quote, stub.calendars) } : null
                function pillShown() {}
              }
              QtObject { id: pShell; function serviceFor() { return { service: pSvc, trendColors: root.trendColors } } }
              PluginBarApi { id: pApi; pluginId: "grvc.stonks"; moduleName: "grvc.stonks"; shell: pShell; foreground: Commons.Color.bar.text; barForeground: Commons.Color.bar.text; fontFamily: Style.font.family; barSize: Style.bar.sizeHorizontal }
              BarWidget { width: implicitWidth; height: parent.height; bar: pApi; moduleName: "grvc.stonks"; settings: ({ id: "grvc.stonks", barStyle: pillRow.modelData.style }) }
            }
          }
        }
      }
    }

    Timer {
      interval: 300
      running: renderWindow.visible
      onTriggered: {
        if (body.motion.drawingIn) { interval = 20; restart(); return }
        if (root.shareOf) { body.camera = shareCamera; body.takeScreenshot(); return }
        body.settleViews()
        frame.grabToImage(function(res) { res.saveToFile(root.outPath); root.finish() })
      }
    }
  }
}
