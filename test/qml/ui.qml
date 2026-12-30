import QtQuick
import QtQuick.Controls
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "plugin" as Stonks
import "plugin/Cells.js" as Cells
import "plugin/Market.js" as Market
import "plugin/Quote.js" as Quote
import "plugin/Settings.js" as Settings

// Unified real-UI integration walk driving Plugin, Panel (CardWindow), App,
// BarWidget, Service, Storage, Camera, and Sounds end-to-end with real Qt
// keyboard and pointer events.
Harness {
  id: harness
  marker: "UI DONE"

  readonly property bool scaleOnly: Quickshell.env("STONKS_UI_SCALE2") === "1"
  readonly property string fakeState: Quickshell.env("STONKS_FAKE_STATE")
  readonly property string shotsDir: Quickshell.env("OMASNAP_SCREENSHOT_DIR")
  readonly property string configDir: Quickshell.env("HOME") + "/.config/omarchy"
  readonly property string listsPath: configDir + "/grvc.stonks.json"

  property int time: 1791399600
  property int entrySaves: 0

  QtObject { id: workspaceHere }
  QtObject {
    id: hyprlandStandIn
    property var monitors: ({ values: [] })
    property var toplevels: ({ values: [] })
    property var focusedWorkspace: workspaceHere
    function monitorFor(screen) { return null }
    function refreshMonitors() {}
    function dispatch(request) {}
    signal rawEvent(var event)
  }

  QtObject {
    id: shellApi
    property bool sessionLocked: false
    function serviceFor(id) { return plugin }
    function isPluginOpen(id) { return panel.opened }
    function hide(id) { panel.close() }
    function updateEntryInline(id, settings) { harness.entrySaves++; return true }
  }
  QtObject { id: offMonitor; property var lastIpcObject: ({ dpmsStatus: false }) }

  // Made by its address, as the shell makes an installed plugin's
  // (`install_plugin`).
  readonly property var plugin: {
    var entry = Qt.createComponent("plugin/Plugin.qml")
    if (entry.status !== Component.Ready) console.log("FAIL the plugin loads — " + entry.errorString())
    return entry.createObject(null, { hyprland: hyprlandStandIn, shell: shellApi, manifest: harness.pluginManifest(),
      wallClock: function() { return harness.time } })
  }
  readonly property var service: plugin.service
  readonly property var app: plugin.windowHost.app

  PluginBarApi {
    id: barApi
    pluginId: "grvc.stonks"
    moduleName: "grvc.stonks"
    shell: shellApi
    foreground: Commons.Color.foreground
    fontFamily: Style.font.family
  }
  Stonks.Panel { id: panel; bar: barApi; hostWidget: pill; settings: ({ id: "grvc.stonks", barStyle: "sparkline" }) }

  FloatingWindow {
    id: pillWindow
    visible: true
    implicitWidth: 320
    implicitHeight: 52
    Stonks.BarWidget {
      id: pill
      y: 10
      width: implicitWidth
      height: 32
      bar: barApi
      moduleName: "grvc.stonks"
      settings: ({ id: "grvc.stonks", barStyle: "sparkline" })
    }
  }

  Component { id: restartService; Stonks.Service { pluginId: "grvc.stonks" } }
  Component { id: serviceProbe; Stonks.Service {} }
  Component { id: bodyProbe; Stonks.StonksBody {} }
  Component { id: fieldProbe; Stonks.Field {} }
  Item { id: restartHost }
  Stonks.Camera { id: failedShot; pluginId: "grvc.stonks" }
  Component { id: linkedStorage; Stonks.Storage {} }
  Component { id: cacheProbe; Stonks.Storage.QuotesCache {} }
  FileView { id: otherWriter; preload: false; atomicWrites: true; blockWrites: true; printErrors: false }

  Process {
    id: shProc
    property bool done: false
    stdout: StdioCollector { id: shOut; waitForEnd: true }
    onExited: done = true
  }

  function readBytes(path) {
    if (!path) return null
    var v = Qt.createQmlObject('import Quickshell.Io; FileView { blockLoading: true; printErrors: false }', harness)
    v.path = path
    var b = v.data()
    v.destroy()
    return b
  }
  function sameBytes(a, b) {
    if (!a || !b || a.byteLength === 0 || a.byteLength !== b.byteLength) return false
    var x = new Uint8Array(a), y = new Uint8Array(b)
    for (var i = 0; i < x.length; i++) if (x[i] !== y[i]) return false
    return true
  }
  function lines(name) {
    return readFile(fakeState + "/" + name).split("\n").filter(function(l) { return l !== "" })
  }
  function pictureSize(path) {
    if (!path) return "missing"
    var img = Qt.createQmlObject('import QtQuick; Image { asynchronous: false; cache: false }', harness)
    img.source = "file://" + path
    var sz = img.status === Image.Ready ? img.implicitWidth + "x" + img.implicitHeight : "err(" + img.status + ")"
    img.destroy()
    return sz
  }
  function texts(item, into) {
    into = into || []
    if (!item || item.visible === false) return into
    if (typeof item.text === "string" && item.text !== "") into.push(item.text)
    for (var i = 0; i < item.children.length; i++) texts(item.children[i], into)
    return into
  }

  Steps {
    name: "UI"
    when: service.engineReady && pillWindow.visible

    function sh(script, arg) {
      shProc.done = false
      shProc.command = ["bash", "-c", script, "bash", harness.listsPath, harness.configDir, arg || ""]
      shProc.running = true
      tryVerify(function() { return shProc.done }, 5000)
      return String(shOut.text).trim()
    }
    function quiet() {
      tryVerify(function() {
        return service.engineReady && service.arriving.length === 0 && !service.quotesInFlight && !service.quotesBusy
          && !service.historyBusy && !service.overnightBusy && !service.listDateBusy && !service.lastTradeBusy
          && (!service.fundamentalsWanted.length || service.fundamentalsWanted.every(function(s) { return !!service.fundamentals[s] }))
      }, 10000)
    }
    function landed() {
      return within(5000, function() {
        try { return Settings.settingsEqual(JSON.parse(harness.readFile(harness.listsPath)), service.fileSettings) }
        catch (e) { return false }
      })
    }
    function click(scope, target, button) {
      var item = typeof target === "string" ? harness.find(scope, target) : target
      verify(!!item && item.visible && item.width > 0, "clickable " + target)
      mouseMove(item, item.width / 2, item.height / 2)
      mouseClick(item, item.width / 2, item.height / 2, button || Qt.LeftButton)
    }
    function rest(body) {
      var list = body.watchlist
      within(2500, function() {
        return list.reorder.lifted === "" && !list.settling
          && list.displayedSymbols.every(function(s) { return list.rowResting(s) })
      })
    }
    function keyInPanel(key, mods) {
      panel.refocusKeys()
      tryVerify(function() { return harness.find(panel.keyboardPanel.card, "bodyKeys").activeFocus }, 2000)
      keyClick(key, mods || Qt.NoModifier)
    }

    function keyInWindow(key, mods) {
      app.refocusKeys()
      tryVerify(function() { return harness.find(app.floatingWindow.contentItem, "bodyKeys").activeFocus }, 2000)
      keyClick(key, mods || Qt.NoModifier)
    }

    function test_ui() {
      quiet()
      harness.check("the walk's prices come from the saved answers, never a real host", harness.mockHttp.requests.length > 0)

      // 1. Cold boot laziness: App, Sounds & Camera stay unallocated when unused, Updates defers .git/config, and zero audio spawns occur.
      var bootAppLazy = plugin.windowHost.app === null
      var bootSoundsOff = !service.soundsOn && plugin.sounds === null
      var bootUpdatesDeferred = !plugin.updates.updatable
      var bootNoAudio = harness.lines("played").length === 0
      harness.check("cold boot leaves App and Sounds unallocated, Updates deferred, and spawns zero idle audio",
        bootAppLazy && bootSoundsOff && bootUpdatesDeferred && bootNoAudio,
        [bootAppLazy, bootSoundsOff, bootUpdatesDeferred, bootNoAudio].join(" "))

      if (!harness.scaleOnly) {
        // Cold-boot hidden-bar (no pill, closed panel) issues 0 HTTP requests, and sessionLocked / dpmsOff suppress fetches.
        var reqBeforeHidden = harness.mockHttp.requests.length
        var hiddenSvc = restartService.createObject(restartHost)
        var hiddenReady = within(4000, function() { return hiddenSvc.ready && hiddenSvc.seeded })
        waitForRendering(pillWindow.contentItem)
        var hiddenReqs = harness.mockHttp.requests.length - reqBeforeHidden
        hiddenSvc.destroy()

        var reqBeforeLock = harness.mockHttp.requests.length
        shellApi.sessionLocked = true
        var lockedOff = within(1000, function() { return service.screensOff })
        harness.time += 120
        service.tick()
        service.askDue()
        waitForRendering(pillWindow.contentItem)
        var lockReqs = harness.mockHttp.requests.length - reqBeforeLock
        shellApi.sessionLocked = false
        hyprlandStandIn.monitors = { values: [offMonitor] }
        var dpmsOffOk = within(1000, function() { return service.screensOff })
        harness.time += 120
        service.tick()
        service.askDue()
        waitForRendering(pillWindow.contentItem)
        var dpmsReqs = harness.mockHttp.requests.length - reqBeforeLock - lockReqs
        hyprlandStandIn.monitors = { values: [] }
        harness.time = 1791399600
        within(1000, function() { return !service.screensOff })
        harness.check("cold-boot hidden bar, sessionLocked, and dpmsOff suppress all fetches",
          hiddenReady && hiddenReqs === 0 && lockedOff && lockReqs === 0 && dpmsOffOk && dpmsReqs === 0,
          JSON.stringify({ hiddenReady: hiddenReady, hiddenReqs: hiddenReqs, lockedOff: lockedOff, lockReqs: lockReqs, dpmsOffOk: dpmsOffOk, dpmsReqs: dpmsReqs }))

        // With a bar pill visible while closed on a non-1D range (and crypto pinned), cold boot warms the panel's
        // saved chart and Robinhood nights once so the first click opens with no empty chart box, and asks for no
        // once-a-day figures until a surface opens;
        // and if opened mid-fetch before history lands, Hero shows the headline price, currency, 52W, and volume
        // right away without faking 1Y's move from 1D.
        sh('printf \'{"version":1,"featured":"NVDA","pinned":"BTC-USD","range":"1Y","symbols":["NVDA","BTC-USD"],"lists":[]}\\n\' > "$2/test.warm1y.json"')
        var figuresBefore = harness.mockHttp.counts.FUNDAMENTALS || 0
        var warmSvc = serviceProbe.createObject(restartHost, { pluginId: "test.warm1y", wallClock: function() { return harness.time } })
        warmSvc.pillShown("bar", true, false)
        var warmChartReady = within(5000, function() {
          return warmSvc.ready && warmSvc.seeded && warmSvc.openSurfaces.length === 0
            && !!warmSvc.view.chart && warmSvc.view.chart.symbol === "NVDA" && warmSvc.view.chart.range === "1Y"
            && !!warmSvc.view.chart.history && !!warmSvc.overnightEntries.NVDA
        })
        var warmFigures = (harness.mockHttp.counts.FUNDAMENTALS || 0) - figuresBefore
        var reqAfterWarm = harness.mockHttp.requests.length
        warmSvc.feature("BTC-USD")
        waitForRendering(pillWindow.contentItem)
        var postWarmReqs = harness.mockHttp.requests.slice(reqAfterWarm)
        var wheelHistoryReqs = postWarmReqs.filter(function(r) { return r.indexOf("history ") === 0 }).length

        var fakeMidSvc = Qt.createQmlObject(
          'import QtQuick; QtObject {'
          + ' property var view: ({ featured: "NVDA", range: "1Y", list: "", listKey: "=", order: "manual", reversed: false, changeMode: "pct", rows: ["NVDA"], shown: ["NVDA"], allSymbols: ["NVDA"], chart: null });'
          + ' property var surfaceState: ({});'
          + ' property string pinned: ""; property string barSymbol: "NVDA"; property string pluginId: "test.mid";'
          + ' property int viewDayClock: 0; property int now: 1791399600; property bool screensOff: false;'
          + ' property var calendars: null; property string historyRequest: "NVDA|1Y";'
          + ' function surfaceShown(s, o) {} function rowsSeen(s, r) {} function drawingIn(s, d) {} function preview(s, p, r) {}'
          + ' }', restartHost)
        fakeMidSvc.calendars = service.calendars
        fakeMidSvc.surfaceState = Object.assign({}, service.surfaceState, { quotes: ({ NVDA: warmSvc.quotes.NVDA }), entries: ({ NVDA: warmSvc.entries.NVDA }), fundamentals: ({}) })
        var midBody = bodyProbe.createObject(pillWindow.contentItem, { width: 448, height: 620, service: fakeMidSvc, surfaceOpen: true, onScreen: true })
        waitForRendering(pillWindow.contentItem)
        var midHero = harness.find(midBody, "hero")
        var midMeta = harness.find(midBody, "listingMeta")
        var midNote = harness.find(midBody, "listingNote")
        var midChange = harness.find(midBody, "changeText")
        var midMetaText = midMeta ? midMeta.text : ""
        var midNoteText = midNote ? midNote.text : ""
        var midChangeText = midChange ? midChange.text : ""
        var midPriceOk = !!midHero && midHero.priceText !== "…" && midHero.priceText !== "—" && midHero.priceText !== ""
        var midMetaOk = midMetaText.indexOf("USD") >= 0
        var midNoteOk = midNoteText === "LOADING 1Y…"
        var midNoFakeMove = midChangeText === ""
        var midFiguresOk = midBody.figureColumns.length > 0 && harness.find(midBody, "figureColumn").visible
        // The figures on their way hold their places, and take them as they come.
        var figuresSaid = function() {
          return harness.findAll(harness.find(midBody, "infoTable"), "figureColumn").filter(function(c) { return c.visible })
            .map(function(c) { return [c.x, c.width].concat(harness.texts(c)) })
        }
        var midWaiting = figuresSaid()
        var nvda = Quote.parseFundamentals({ quoteResponse: { result: [{ symbol: "NVDA", quoteType: "EQUITY", currency: "USD", regularMarketPrice: 180,
          marketCap: 4.4e12, trailingPE: 50, averageDailyVolume3Month: 2e8 }] } }, ["NVDA"]).NVDA
        fakeMidSvc.surfaceState = Object.assign({}, fakeMidSvc.surfaceState, { fundamentals: ({ NVDA: { status: "ok", fundamentals: nvda, checkedAt: 1 } }) })
        waitForRendering(pillWindow.contentItem)
        var midCame = figuresSaid()
        var held = function(columns) { return JSON.stringify(columns.map(function(c) { return [c[0], c[1], c[2], c[4]] })) }
        var ellipses = function(columns) { return JSON.stringify(columns).split("\u2026").length - 1 }
        var midPlacesOk = ellipses(midWaiting) === 3 && ellipses(midCame) === 0 && held(midWaiting) === held(midCame)
        var warmDiag = { range: warmSvc.view.range, hasChart: !!warmSvc.view.chart, hasOver: !!warmSvc.overnightEntries.NVDA,
          warmFigures: warmFigures, midWaiting: midWaiting, midCame: midCame }
        midBody.destroy()
        fakeMidSvc.destroy()
        warmSvc.destroy()
        sh('rm -f "$2/test.warm1y.json"')
        harness.check("cold boot warms the active panel chart once while closed, and mid-fetch open shows true headline price and figures without a blank hero",
          warmChartReady && warmFigures === 0 && midPlacesOk && wheelHistoryReqs === 0 && midPriceOk && midMetaOk && midNoteOk && midNoFakeMove && midFiguresOk,
          JSON.stringify({ warmChartReady: warmChartReady, warmDiag: warmDiag, postWarmReqs: postWarmReqs,
            wheelHistoryReqs: wheelHistoryReqs, midPriceOk: midPriceOk,
            midMeta: midMetaText, midNote: midNoteText,
            midChange: midChangeText, midFiguresOk: midFiguresOk }))

        // An open surface asks for its rows' once-a-day figures in one request, and a restart within the day reads them
        // from the cache and asks for none.
        sh('printf \'{"version":1,"featured":"NVDA","range":"1D","symbols":["AAPL","NVDA","SPY"],"lists":[]}\\n\' > "$2/test.figures.json"')
        var figuresTime = harness.time
        var figuresService = function() {
          var svc = serviceProbe.createObject(restartHost, { pluginId: "test.figures", wallClock: function() { return figuresTime } })
          within(3000, function() { return svc.engineReady && svc.seeded })
          svc.surfaceShown(restartHost, true)
          svc.rowsSeen(restartHost, ["AAPL", "NVDA", "SPY"])
          // The screens say they are on before the rows settle.
          svc.screensAnswered()
          var all = within(5000, function() {
            return svc.seeded && ["AAPL", "NVDA", "SPY"].every(function(s) { return !!svc.quotes[s] && !!svc.fundamentals[s] && svc.fundamentals[s].status === "ok" })
          })
          return { svc: svc, all: all }
        }
        var askedFrom = harness.mockHttp.counts.FUNDAMENTALS || 0
        var firstRun = figuresService()
        var askedFirst = (harness.mockHttp.counts.FUNDAMENTALS || 0) - askedFrom
        // A day on, an open asks for its chart and rows in one request, and for no row a closed surface showed.
        firstRun.svc.surfaceShown(restartHost, false)
        figuresTime += 25 * 3600
        firstRun.svc.tick()
        wait(200)
        askedFrom = harness.mockHttp.counts.FUNDAMENTALS || 0
        firstRun.svc.surfaceShown(restartHost, true)
        var wantedAtOpen = firstRun.svc.fundamentalsWanted.slice()
        firstRun.svc.rowsSeen(restartHost, ["AAPL", "NVDA"])
        var reopened = within(5000, function() {
          return ["AAPL", "NVDA"].every(function(s) { var f = firstRun.svc.fundamentals[s]; return f.status === "ok" && f.checkedAt >= figuresTime })
        })
        wait(300)
        var askedReopened = (harness.mockHttp.counts.FUNDAMENTALS || 0) - askedFrom
        var closedRowKept = firstRun.svc.fundamentals.SPY.checkedAt < figuresTime
        firstRun.svc.rowsSeen(restartHost, ["AAPL", "NVDA", "SPY"])
        within(3000, function() { return firstRun.svc.fundamentals.SPY.checkedAt >= figuresTime })
        figuresTime += 11 * 60
        firstRun.svc.tick()
        var figuresSaved = within(3000, function() {
          try { return !!JSON.parse(harness.readFile(firstRun.svc.files.path)).quotes.SPY.fundamentals } catch (e) { return false }
        })
        var capBefore = JSON.stringify(firstRun.svc.fundamentals)
        firstRun.svc.surfaceShown(restartHost, false)
        firstRun.svc.destroy()
        askedFrom = harness.mockHttp.counts.FUNDAMENTALS || 0
        var secondRun = figuresService()
        wait(300)
        var askedAgain = (harness.mockHttp.counts.FUNDAMENTALS || 0) - askedFrom
        var sameFigures = JSON.stringify(secondRun.svc.fundamentals) === capBefore
        secondRun.svc.surfaceShown(restartHost, false)
        secondRun.svc.destroy()
        sh('rm -f "$2/test.figures.json"')
        harness.check("an open surface asks for its rows' once-a-day figures together, on a later open too, and a restart within the day reads them from the cache",
          firstRun.all && askedFirst === 1 && reopened && askedReopened === 1 && closedRowKept && JSON.stringify(wantedAtOpen) === '["NVDA"]' && figuresSaved && secondRun.all && askedAgain === 0 && sameFigures,
          JSON.stringify({ first: firstRun.all, askedFirst: askedFirst, reopened: reopened, askedReopened: askedReopened, wantedAtOpen: wantedAtOpen, closedRowKept: closedRowKept, saved: figuresSaved, second: secondRun.all, askedAgain: askedAgain, same: sameFigures }))

        // Hero chart motion: post-close 16:00 -> 20:00 refresh bends smoothly by trade time without folding or restarting
        // the header animal/range marks, mid-switch refresh re-anchors from lastShown without snapping, and sub-pixel
        // rounding refreshes start no animation.
        var baseQuote = service.quotes.AAPL
        if (baseQuote && baseQuote.session && baseQuote.session.regular) {
          var reg0 = baseQuote.session.regular.start
          var reg1 = baseQuote.session.regular.end
          var post1 = (baseQuote.session.post || baseQuote.session.regular).end
          var mkPts = function(count, startT, baseP, slope) {
            var arr = []
            for (var mi = 0; mi < count; mi++) arr.push({ t: startT + mi * 300, p: baseP + Math.sin(mi * 0.35) * 1.5 + mi * slope, v: 1000 + (mi * 37 % 11) * 900 })
            return arr
          }
          var tslaPts = mkPts(80, reg0, 250, -0.05)
          var nvdaPrePts = mkPts(79, reg0, 140, 0.04)
          var nvdaPostPts = nvdaPrePts.concat([{ t: reg1 + 300, p: 144.2 }, { t: reg1 + 600, p: 144.8 }, { t: reg1 + 900, p: 145.1 }])
          var mkDayQuote = function(sym, pts, axisEnd) {
            var inSession = pts.filter(function(pt) { return pt.t <= reg1 })
            var peak = inSession.reduce(function(a, b) { return b.p > a.p ? b : a })
            var trough = inSession.reduce(function(a, b) { return b.p < a.p ? b : a })
            return Object.assign({}, baseQuote, {
              dayHigh: peak.p + 0.4, highBar: { p: peak.p + 0.4, t: peak.t }, dayLow: trough.p - 0.4, lowBar: { p: trough.p - 0.4, t: trough.t }, figuresDay: reg0,
              symbol: sym, name: sym + " Corp", prevClose: pts[0].p, price: pts[pts.length - 1].p,
              marketTime: pts[pts.length - 1].t, points: pts,
              axis: { start: reg0, end: axisEnd, ticks: [reg0, reg1] }
            })
          }
          var qTsla = mkDayQuote("TSLA", tslaPts, post1)
          var qNvdaPre = mkDayQuote("NVDA", nvdaPrePts, reg1)
          var qNvdaPost = mkDayQuote("NVDA", nvdaPostPts, post1)
          var mkChartObj = function(sym, q) {
            return { symbol: sym, range: "1D", quote: q, day: q, latest: null, history: null, failed: false, tradesAtNight: false }
          }
          var motionSvc = Qt.createQmlObject(
            'import QtQuick; QtObject {'
            + ' property var view: null; property var surfaceState: ({});'
            + ' property string pinned: ""; property string barSymbol: "TSLA"; property string pluginId: "test.motion";'
            + ' property int viewDayClock: 0; property int now: 1791399600; property bool screensOff: false;'
            + ' property var calendars: null; property string historyRequest: "";'
            + ' function surfaceShown(s, o) {} function rowsSeen(s, r) {} function drawingIn(s, d) {} function preview(s, p, r) {}'
            + ' }', restartHost)
          motionSvc.calendars = service.calendars
          var mkView = function(sym, cObj) {
            return { featured: sym, range: "1D", list: "", listKey: "=", order: "manual", reversed: false,
              changeMode: "pct", rows: ["TSLA", "NVDA"], shown: ["TSLA", "NVDA"], allSymbols: ["TSLA", "NVDA"], chart: cObj }
          }
          motionSvc.surfaceState = Object.assign({}, service.surfaceState, { quotes: ({ TSLA: qTsla, NVDA: qNvdaPre }), entries: ({}) })
          motionSvc.view = mkView("TSLA", mkChartObj("TSLA", qTsla))
          var motionBody = bodyProbe.createObject(pillWindow.contentItem, { width: 448, height: 620, service: motionSvc, surfaceOpen: true, onScreen: true })
          waitForRendering(pillWindow.contentItem)
          var sChart = harness.find(motionBody, "smoothChart")

          // Stepped Smooth & Retro motion invariants: stepping ChartMotion.freeze() at N=16 vs N=32
          // must roughly halve max frame-to-frame polyline/baseline/endpoint distance with zero start snap,
          // and Retro waves must advance evenly column-by-column without snapping all columns at beat=0.
          var settleMotion = function(m) { if (typeof m.endBend === "function") m.endBend(); else m.finish() }
          var segDistSq = function(px, py, ax, ay, bx, by) {
            var dx = bx - ax, dy = by - ay
            var lenSq = dx * dx + dy * dy
            var t = lenSq > 1e-12 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0
            var cx = ax + t * dx - px, cy = ay + t * dy - py
            return cx * cx + cy * cy
          }
          var dirCurveDist = function(fromPts, toPts, w, h) {
            if (!fromPts.length || !toPts.length) return 0
            var samples = []
            for (var fi = 0; fi < fromPts.length; fi++) {
              var fx = fromPts[fi].x * w, fy = fromPts[fi].y * h
              samples.push([fx, fy])
              if (fi > 0 && !fromPts[fi].brk) {
                var px0 = fromPts[fi - 1].x * w, py0 = fromPts[fi - 1].y * h
                for (var s = 1; s <= 3; s++) samples.push([px0 + (fx - px0) * s / 4, py0 + (fy - py0) * s / 4])
              }
            }
            var worstSq = 0
            for (var si = 0; si < samples.length; si++) {
              var sx = samples[si][0], sy = samples[si][1], bestSq = Infinity
              for (var ti = 0; ti < toPts.length; ti++) {
                var tx = toPts[ti].x * w, ty = toPts[ti].y * h
                var dSq = (ti > 0 && !toPts[ti].brk)
                  ? segDistSq(sx, sy, toPts[ti - 1].x * w, toPts[ti - 1].y * h, tx, ty)
                  : (sx - tx) * (sx - tx) + (sy - ty) * (sy - ty)
                if (dSq < bestSq) bestSq = dSq
              }
              if (bestSq > worstSq) worstSq = bestSq
            }
            return Math.sqrt(worstSq)
          }
          var frameDistPx = function(a, b, w, h) {
            if (!a || !b || !a.points || !b.points || !a.points.length || !b.points.length) return Infinity
            var a0 = a.points[0], b0 = b.points[0]
            var aN = a.points[a.points.length - 1], bN = b.points[b.points.length - 1]
            var ends = Math.max(
              Math.hypot((a0.x - b0.x) * w, (a0.y - b0.y) * h),
              Math.hypot((aN.x - bN.x) * w, (aN.y - bN.y) * h))
            var base = typeof a.baselineY === "number" && typeof b.baselineY === "number"
              ? Math.abs(a.baselineY - b.baselineY) * h : 0
            return Math.max(dirCurveDist(a.points, b.points, w, h), dirCurveDist(b.points, a.points, w, h), ends, base)
          }
          // A bend starts from the last frame painted, which a busy machine paints late.
          var painted = function(chart) { return within(2000, function() { return chart.lastShown === chart.shown }) }
          var measureSmoothSteps = function(body, chart, steps, setupFn, triggerFn) {
            settleMotion(body.motion)
            setupFn()
            if (body.motion.beat >= 1) settleMotion(body.motion)
            painted(chart)
            var plotW = Math.max(1, chart.width - chart.pad * 2)
            var plotH = Math.max(1, chart.height - chart.pad * 2)
            var prev = chart.shown
            triggerFn()
            var hasSwitch = body.motion.switchBeat !== undefined && body.motion.switchBeat < 1
            body.motion.freeze()
            body.motion.beat = 0
            if (hasSwitch) body.motion.switchBeat = 0
            var startSnap = frameDistPx(prev, chart.shown, plotW, plotH)
            prev = chart.shown
            var maxStep = 0, monotonic = true
            for (var k = 1; k <= steps; k++) {
              body.motion.beat = k / steps
              if (hasSwitch) body.motion.switchBeat = k / steps
              var cur = chart.shown
              for (var pi = 1; pi < cur.points.length; pi++) {
                if (cur.points[pi].x < cur.points[pi - 1].x - 1e-9) monotonic = false
              }
              var stepD = frameDistPx(prev, cur, plotW, plotH)
              if (stepD > maxStep) maxStep = stepD
              prev = cur
            }
            settleMotion(body.motion)
            return { startSnap: startSnap, maxStep: maxStep, monotonic: monotonic, endX: prev.points[prev.points.length - 1].x }
          }
          var verifySmoothHalving = function(body, chart, setupFn, triggerFn) {
            var r16 = measureSmoothSteps(body, chart, 16, setupFn, triggerFn)
            var r32 = measureSmoothSteps(body, chart, 32, setupFn, triggerFn)
            var halves = r16.maxStep <= 2.0 || r32.maxStep <= r16.maxStep * 0.62
            return { ok: r16.startSnap <= 2.0 && r32.startSnap <= 2.0 && r16.monotonic && r32.monotonic && halves && r16.maxStep > 2.0,
              startSnap: Math.round(r16.startSnap * 100) / 100, step16: Math.round(r16.maxStep * 100) / 100,
              step32: Math.round(r32.maxStep * 100) / 100, monotonic: r16.monotonic && r32.monotonic, endX: r16.endX }
          }

          // 1) Stock switch (TSLA -> NVDA) stepped at 1/16 vs 1/32 halves frame-to-frame pixel distance with zero start snap.
          var switchHalving = verifySmoothHalving(motionBody, sChart,
            function() {
              motionSvc.surfaceState = Object.assign({}, service.surfaceState, { quotes: ({ TSLA: qTsla, NVDA: qNvdaPre }), entries: ({}), retro: false })
              motionSvc.view = mkView("TSLA", mkChartObj("TSLA", qTsla))
            },
            function() {
              motionSvc.view = mkView("NVDA", mkChartObj("NVDA", qNvdaPre))
            })

          // 2) Same-chart 16:00 -> 20:00 + lo..hi breakout refresh halves step distance, folds zero points, and keeps switch clock idle.
          var refreshKeepsSwitchIdle = false
          var refreshHalving = verifySmoothHalving(motionBody, sChart,
            function() {
              motionSvc.surfaceState = Object.assign({}, service.surfaceState, { quotes: ({ TSLA: qTsla, NVDA: qNvdaPre }), entries: ({}), retro: false })
              motionSvc.view = mkView("NVDA", mkChartObj("NVDA", qNvdaPre))
            },
            function() {
              motionSvc.surfaceState = Object.assign({}, service.surfaceState, { quotes: ({ TSLA: qTsla, NVDA: qNvdaPost }), entries: ({}), retro: false })
              motionSvc.view = mkView("NVDA", mkChartObj("NVDA", qNvdaPost))
              refreshKeepsSwitchIdle = !!motionBody.motion.refreshBend && !motionBody.motion.drawingIn
                && motionBody.motion.arrival === 1 && motionBody.motion.crossing === 1 && sChart.marksShown === 1
            })

          // 3) No-op / 3-decimal rounding refresh starts zero animation frames.
          var qNvdaRounded = mkDayQuote("NVDA", nvdaPostPts.map(function(pt) {
            return Object.assign({}, pt, { p: Math.round(pt.p * 1000) / 1000 })
          }), post1)
          motionSvc.view = mkView("NVDA", mkChartObj("NVDA", qNvdaRounded))
          var noopStaysStill = motionBody.motion.beat === 1 && motionBody.motion.morph === 1

          // 4) Mid-switch refresh re-anchors bendFrom to lastShown without sending crossing backward or snapping.
          var setupMidSwitch = function() {
            motionSvc.surfaceState = Object.assign({}, service.surfaceState, { quotes: ({ TSLA: qTsla, NVDA: qNvdaPre }), entries: ({}), retro: false })
            motionSvc.view = mkView("TSLA", mkChartObj("TSLA", qTsla))
            settleMotion(motionBody.motion)
            motionSvc.view = mkView("NVDA", mkChartObj("NVDA", qNvdaPre))
            motionBody.motion.freeze()
            motionBody.motion.beat = 0.35
            if (motionBody.motion.switchBeat !== undefined) motionBody.motion.switchBeat = 0.35
            painted(sChart)
          }
          var reanchoredToLastShown = false
          var midSwitchHalving = verifySmoothHalving(motionBody, sChart, setupMidSwitch, function() {
            var anchorSnap = sChart.lastShown
            var crossingMid = motionBody.motion.crossing
            motionSvc.surfaceState = Object.assign({}, service.surfaceState, { quotes: ({ TSLA: qTsla, NVDA: qNvdaPost }), entries: ({}), retro: false })
            motionSvc.view = mkView("NVDA", mkChartObj("NVDA", qNvdaPost))
            reanchoredToLastShown = !!anchorSnap && sChart.bendFrom === anchorSnap && motionBody.motion.crossing >= crossingMid
          })
          motionBody.destroy()

          // 5) RetroChart stepped wave: both stock switches and 16:00 -> 20:00 refreshes advance evenly column-by-column without snapping all columns at beat=0.
          var gridDiffCols = function(g1, g2) {
            if (!g1 || !g2 || g1.columns !== g2.columns) return Infinity
            var diff = 0
            for (var ci = 0; ci < g1.columns; ci++) {
              var b1 = g1.baseRows ? g1.baseRows[ci] : g1.baseRow
              var b2 = g2.baseRows ? g2.baseRows[ci] : g2.baseRow
              if (g1.levels[ci] !== g2.levels[ci] || g1.above[ci] !== g2.above[ci] || b1 !== b2) diff++
            }
            return diff
          }
          var checkRetroStepped = function(body, rChart, setupFn, triggerFn) {
            setupFn()
            settleMotion(body.motion)
            waitForRendering(pillWindow.contentItem)
            var beforeG = rChart.shownGrid
            triggerFn()
            body.motion.freeze()
            body.motion.beat = 0
            var snap0 = gridDiffCols(beforeG, rChart.shownGrid)
            var prevG = rChart.shownGrid, maxColsStep = 0, totalAdvance = 0
            var limitPerStep = Math.ceil(beforeG.columns / 16) + 2
            for (var rk = 1; rk <= 16; rk++) {
              body.motion.beat = rk / 16
              var curG = rChart.shownGrid
              var dc = gridDiffCols(prevG, curG)
              if (dc > maxColsStep) maxColsStep = dc
              totalAdvance += dc
              prevG = curG
            }
            var endDiff = gridDiffCols(rChart.shownGrid, rChart.grid)
            settleMotion(body.motion)
            return { ok: snap0 === 0 && maxColsStep > 0 && maxColsStep <= limitPerStep && totalAdvance >= 10 && endDiff === 0,
              snap0: snap0, maxColsStep: maxColsStep, limitPerStep: limitPerStep, totalAdvance: totalAdvance, endDiff: endDiff }
          }
          motionSvc.surfaceState = Object.assign({}, service.surfaceState, { quotes: ({ TSLA: qTsla, NVDA: qNvdaPre }), entries: ({}), retro: true })
          motionSvc.view = mkView("TSLA", mkChartObj("TSLA", qTsla))
          var retroBody = bodyProbe.createObject(pillWindow.contentItem, { width: 448, height: 620, service: motionSvc, surfaceOpen: true, onScreen: true })
          waitForRendering(pillWindow.contentItem)
          var rChart = harness.find(retroBody, "retroChart")
          var retroSwitch = checkRetroStepped(retroBody, rChart,
            function() {
              motionSvc.surfaceState = Object.assign({}, service.surfaceState, { quotes: ({ TSLA: qTsla, NVDA: qNvdaPre }), entries: ({}), retro: true })
              motionSvc.view = mkView("TSLA", mkChartObj("TSLA", qTsla))
            },
            function() { motionSvc.view = mkView("NVDA", mkChartObj("NVDA", qNvdaPre)) })
          var retroRefresh = checkRetroStepped(retroBody, rChart,
            function() {
              motionSvc.surfaceState = Object.assign({}, service.surfaceState, { quotes: ({ TSLA: qTsla, NVDA: qNvdaPre }), entries: ({}), retro: true })
              motionSvc.view = mkView("NVDA", mkChartObj("NVDA", qNvdaPre))
            },
            function() {
              motionSvc.surfaceState = Object.assign({}, service.surfaceState, { quotes: ({ TSLA: qTsla, NVDA: qNvdaPost }), entries: ({}), retro: true })
              motionSvc.view = mkView("NVDA", mkChartObj("NVDA", qNvdaPost))
            })
          retroBody.destroy()

          // 6) The volume travels with the line: no jump as a switch
          // or a refresh starts, and twice the frames halve each step. A stock with no volume drops the bars
          // and gives the line their room without moving the list below.
          var farthest = function(a, b, scale) {
            if (!a || !b || a.length !== b.length) return Infinity
            return a.reduce(function(most, v, i) { return Math.max(most, Math.abs(v - b[i]) * scale) }, 0)
          }
          var measureBars = function(body, steps, from, to) {
            motionSvc.view = mkView(from.symbol, mkChartObj(from.symbol, from))
            settleMotion(body.motion)
            waitForRendering(pillWindow.contentItem)
            var lane = harness.find(body, "volumeLane")
            var tall = lane.retro ? 1 : lane.tall
            var bars = lane.shown
            motionSvc.view = mkView(to.symbol, mkChartObj(to.symbol, to))
            var switches = body.motion.switchBeat < 1
            body.motion.freeze()
            var out = { snap: 0, step: 0 }
            for (var k = 0; k <= steps; k++) {
              body.motion.beat = k / steps
              if (switches) body.motion.switchBeat = k / steps
              var turned = lane.retro ? lane.shown.filter(function(v, i) { return v !== bars[i] }).length / lane.columns : farthest(bars, lane.shown, tall)
              if (k === 0) out.snap = turned
              else out.step = Math.max(out.step, turned)
              bars = lane.shown
            }
            settleMotion(body.motion)
            return out
          }
          var qQuiet = mkDayQuote("TSLA", tslaPts.map(function(pt) { return { t: pt.t, p: pt.p } }), post1)
          var windowLook = function(retro) {
            motionSvc.surfaceState = Object.assign({}, service.surfaceState, { quotes: ({ TSLA: qTsla, NVDA: qNvdaPre }), entries: ({}), retro: retro })
            motionSvc.view = mkView("TSLA", mkChartObj("TSLA", qTsla))
            var body = bodyProbe.createObject(pillWindow.contentItem, { width: 448, height: 620, minChartHeight: 136, service: motionSvc, surfaceOpen: true, onScreen: true })
            waitForRendering(pillWindow.contentItem)
            var evenly = [[qTsla, qNvdaPre], [qNvdaPre, qNvdaPost]].every(function(pair) {
              var few = measureBars(body, 16, pair[0], pair[1]), many = measureBars(body, 32, pair[0], pair[1])
              var ok = few.snap < 0.5 && many.snap < 0.5 && few.step > 0 && few.step <= (retro ? 0.1 : 5) && many.step <= Math.max(few.step * 0.62, retro ? 0.05 : 0)
              if (!ok) console.log("bar steps", retro, pair[1].symbol, JSON.stringify([few, many]))
              return ok
            })
            var show = function(q) { motionSvc.view = mkView(q.symbol, mkChartObj(q.symbol, q)); settleMotion(body.motion); waitForRendering(pillWindow.contentItem) }
            var band = harness.find(body, "heroBand"), lane = harness.find(body, "volumeLane"), lowPrice = harness.find(body, "lowPrice")
            show(qTsla)
            var withBars = { height: band.height, lane: lane.visible, low: lowPrice.place.y }
            show(qQuiet)
            var without = { height: band.height, lane: lane.visible, low: lowPrice.place.y }
            body.destroy()
            return { ok: evenly && withBars.lane && !without.lane && withBars.height === without.height && without.low > withBars.low + 10,
              evenly: evenly, withBars: withBars, without: without }
          }
          var barsSmooth = windowLook(false), barsRetro = windowLook(true)

          // 7) The chart's high stands over its peak and its low under its dip. The pointer catches either: the hero
          // reads that price and the moment it traded.
          var caughtBy = function(retro) {
            motionSvc.surfaceState = Object.assign({}, service.surfaceState, { quotes: ({ TSLA: qTsla, NVDA: qNvdaPre }), entries: ({}), retro: retro })
            motionSvc.view = mkView("TSLA", mkChartObj("TSLA", qTsla))
            var body = bodyProbe.createObject(pillWindow.contentItem, { width: 448, height: 620, service: motionSvc, surfaceOpen: true, onScreen: true })
            settleMotion(body.motion)
            body.motion.finish()
            waitForRendering(pillWindow.contentItem)
            var chart = harness.find(body, "heroChart"), prices = harness.find(body, "endPrices")
            var high = harness.find(body, "highPrice"), low = harness.find(body, "lowPrice")
            var inside = function(price) {
              var gap = price.place.gap
              return price.visible && gap.x >= -4 && gap.y >= -4 && gap.x + gap.width <= chart.width + 4 && gap.y + gap.height <= chart.height + 4
            }
            var out = { shown: prices.visible && inside(high) && inside(low), words: [high.end.text, low.end.text], read: [] }
            ;[high, low].forEach(function(price) {
              mouseMove(chart, price.along, price.place.y + 2)
              waitForRendering(pillWindow.contentItem)
              out.read.push([body.motion.caught, body.featured.priceText, body.motion.scrubT, harness.find(body, "listingNote").text])
            })
            mouseMove(chart, chart.width * 0.5, chart.height / 2)
            out.between = body.motion.caught
            // Caught, then stepped or let go, the pointer's end is forgotten: a step onto the low reads it.
            var steps = [function() {}, function() { body.motion.clearScrub() }].map(function(leave) {
              body.motion.scrubTo(0, "high")
              leave()
              for (var stepped = 0; stepped < 200 && body.motion.scrubT !== qTsla.lowBar.t; stepped++)
                body.motion.nudgeScrub(!body.motion.scrubT || body.motion.scrubT > qTsla.lowBar.t ? -1 : 1)
              return [body.motion.scrubT === qTsla.lowBar.t, body.motion.caught, body.featured.priceText]
            })
            out.stepped = steps
            body.motion.clearScrub()
            motionSvc.view = mkView("TSLA", mkChartObj("TSLA", Object.assign({}, qTsla, { highBar: { p: 812855.25, t: reg0 }, dayHigh: 812855.25 })))
            settleMotion(body.motion)
            body.motion.finish()
            waitForRendering(pillWindow.contentItem)
            out.long = inside(high) && high.end.text === "812,855.25"
            body.destroy()
            return out
          }
          var caughtSmooth = caughtBy(false), caughtRetro = caughtBy(true)
          var reads = [["high", Quote.priceText(qTsla, qTsla.dayHigh), qTsla.highBar.t], ["low", Quote.priceText(qTsla, qTsla.dayLow), qTsla.lowBar.t]]
          var caughtWell = function(out) {
            return out.shown && out.long && out.between === "" && out.stepped.every(function(s) { return s[0] && s[1] === "low" && s[2] === reads[1][1] }) && out.read.every(function(read, i) {
              return read[0] === reads[i][0] && read[1] === reads[i][1] && read[2] === reads[i][2] && out.words[i] === read[1] && read[3].indexOf(Market.tradeTime(qTsla, read[2], service.calendars)) >= 0
            })
          }
          harness.check("the chart says its high over its peak and its low under its dip, and the pointer on either reads that price and its own time",
            caughtWell(caughtSmooth) && caughtWell(caughtRetro), JSON.stringify([caughtSmooth, caughtRetro, reads]))
          // The popup draws the bars too, until a short screen squeezes its chart.
          motionSvc.view = mkView("TSLA", mkChartObj("TSLA", qTsla))
          var popupBody = bodyProbe.createObject(pillWindow.contentItem, { width: 448, height: 620, service: motionSvc, surfaceOpen: true, onScreen: true })
          var popupBars = [0, 500].map(function(room) {
            popupBody.screenRoom = room
            settleMotion(popupBody.motion)
            waitForRendering(pillWindow.contentItem)
            return { chart: harness.find(popupBody, "heroBand").chartHeight, lane: harness.find(popupBody, "volumeLane").visible, bars: popupBody.motion.geometry.volumes.length }
          })
          popupBody.destroy()
          harness.check("the popup shows volume bars, and a short screen's chart keeps its height for the line",
            popupBars[0].lane && popupBars[0].bars > 0 && !popupBars[1].lane && popupBars[1].bars === 0 && popupBars[1].chart < popupBars[0].chart,
            JSON.stringify(popupBars))
          motionSvc.destroy()
          harness.check("the volume travels with the line in both looks, and a listing with no volume keeps the band's height",
            barsSmooth.ok && barsRetro.ok, JSON.stringify({ smooth: barsSmooth, retro: barsRetro }))

          harness.check("stepped Smooth and Retro chart transitions halve frame deltas without start snaps, keep switch clock idle on refreshes, and re-anchor mid-switch",
            switchHalving.ok && refreshHalving.ok && refreshHalving.endX < 0.8 && refreshKeepsSwitchIdle
              && noopStaysStill && midSwitchHalving.ok && reanchoredToLastShown && retroSwitch.ok && retroRefresh.ok,
            JSON.stringify({ switchHalving: switchHalving, refreshHalving: refreshHalving,
              refreshKeepsSwitchIdle: refreshKeepsSwitchIdle, noopStaysStill: noopStaysStill,
              midSwitchHalving: midSwitchHalving, reanchoredToLastShown: reanchoredToLastShown,
              retroSwitch: retroSwitch, retroRefresh: retroRefresh }))
        }

        // Cold boot does not spawn chmodProc on grvc.stonks.json before any edit,
        // and tightens the cache dir + quotes.json on first quote flush.
        var bootListsMode = sh('stat -c %a "$1"')
        var cacheModes = ""
        within(3000, function() {
          cacheModes = sh('stat -c %a "$3" "$3/quotes.json"', service.files.folder)
          return cacheModes === "700\n600"
        })
        harness.check("cold boot leaves lists file untouched until first edit and secures cache on first write",
          bootListsMode === "644" && cacheModes === "700\n600", bootListsMode + " / " + cacheModes)

        for (var first of ["quotes", "sound", "retry"]) {
          var cache = cacheProbe.createObject(restartHost, { pluginId: "test." + first })
          if (first === "sound") {
            var heard = false
            cache.writeAsync(cache.folder + "/v1-silence.wav", new ArrayBuffer(4), function(ok) { heard = ok })
            tryVerify(function() { return heard })
            tryVerify(function() { return sh('stat -c %a "$3"', cache.folder) === "700" })
          }
          if (first === "retry") {
            var written = false
            cache.writeAsync(cache.path, "{}", function(ok) { written = ok })
            tryVerify(function() { return written })
            sh('mv "$3" "$3.old"', cache.folder)
          }
          var saved = false
          cache.writeAsync(cache.path, '{"version":1,"quotes":{}}', function(ok) { saved = ok })
          within(3000, function() { return saved })
          var routineOk = true
          if (first === "quotes") {
            var secondSaved = false
            cache.writeAsync(cache.path, '{"version":1,"quotes":{"NVDA":{}}}', function(ok) { secondSaved = ok })
            within(3000, function() { return secondSaved })
            routineOk = secondSaved && sh('cat "$3/quotes.json"', cache.folder).indexOf('"NVDA"') >= 0
          }
          var modes = sh('stat -c %a "$3" "$3/quotes.json"', cache.folder)
          harness.check("private cache (" + first + ")", saved && routineOk && modes === "700\n600", modes)
          cache.destroy()
        }

        var linked = cacheProbe.createObject(restartHost, { pluginId: "test.link" })
        var linkedCacheDone = false, linkedCacheOk = true
        linked.writeAsync(linked.path, '{"version":1,"quotes":{}}', function(ok) { linkedCacheOk = ok; linkedCacheDone = true })
        tryVerify(function() { return linkedCacheDone }, 3000)
        // The cache follows no link. A lists file linked from a dotfiles folder, as stow leaves it, is the
        // reader's own file: it saves through the link, which stays a link, and its target is tightened.
        var linkedLists = linkedStorage.createObject(restartHost, { pluginId: "test.link" })
        tryVerify(function() { return linkedLists.ready })
        linkedLists.persist({ range: "5Y" })
        var linkSaved = within(3000, function() {
          return !linkedLists.saving && !linkedLists.saveFailed && sh('cat "$2/target.json"').indexOf('"range": "5Y"') >= 0
        })
        var linkModes = sh('stat -c %a "$2/target.json" "$3/target.json" "$3"; test -L "$2/test.link.json" && echo link', linked.folder)
        harness.check("the cache follows no symlink, and a lists file linked from a dotfiles folder saves through its link at 0600",
          !linkedCacheOk && linkSaved && linkModes === "600\n644\n700\nlink",
          linkedCacheOk + " " + linkSaved + " " + linkedLists.saveFailed + " " + linkModes)
        linkedLists.destroy()
        linked.destroy()

        // Every other link fails closed, and nothing it points at is touched or made: a dangling one, one to
        // a device, and one to the reader's own file in a folder that isn't theirs.
        var sharedTmp = sh('[ "$(stat -c %u /tmp)" != "$(id -u)" ] && echo shared') === "shared"
        var sharedFile = "/tmp/stonks-ui-" + Date.now() + ".json"
        sh('ln -s "$2/gone.json" "$2/test.dangling.json"; ln -s /dev/null "$2/test.device.json"')
        if (sharedTmp) sh('cp "$2/target.json" "$3" && chmod 644 "$3" && ln -s "$3" "$2/test.shared.json"', sharedFile)
        var refusedKinds = sharedTmp ? ["dangling", "device", "shared"] : ["dangling", "device"]
        var refusedAll = true
        var refusedSaid = []
        for (var rk = 0; rk < refusedKinds.length; rk++) {
          var refusedStore = linkedStorage.createObject(restartHost, { pluginId: "test." + refusedKinds[rk] })
          tryVerify(function() { return refusedStore.ready })
          // A device reads as no file Stonks can read, so its change is held unsaved; the others fail to save.
          refusedStore.persist({ range: "1Y" })
          var failedClosed = within(3000, function() { return refusedStore.saveFailed || (refusedStore.unreadable && refusedStore.editsUnsaved) })
          var stillLink = sh('test -L "$2/test.$3.json" && echo link', refusedKinds[rk]) === "link"
          refusedSaid.push(refusedKinds[rk] + ":" + failedClosed + ":" + stillLink)
          if (!failedClosed || !stillLink) refusedAll = false
          refusedStore.destroy()
        }
        var untouched = sh('[ ! -e "$2/gone.json" ] && [ -c /dev/null ] && echo ok') === "ok"
          && (!sharedTmp || sh('stat -c %a "$3"; grep -c \'"range": "1Y"\' "$3"', sharedFile) === "644\n0")
        if (sharedTmp) sh('rm -f "$3"', sharedFile)
        harness.check("a dangling link, a link to a device, and a link into a folder that isn't the reader's all fail closed",
          refusedAll && untouched, refusedSaid.join(" ") + " " + untouched)

        // First real edit tightens existing grvc.stonks.json from 0644 to 0600.
        service.persist({ changeMode: "abs" })
        tryVerify(function() { return !service.saving }, 3000)
        var afterEditMode = sh('stat -c %a "$1"')
        service.persist({ changeMode: "pct" })
        tryVerify(function() { return !service.saving }, 3000)
        harness.check("first edit tightens existing lists file to 0600", afterEditMode === "600", afterEditMode)

        // Explicitly read-only watchlists (0444) fail closed without clobbering mode or bytes; once made writable
        // again, Try again saves at 0600, and external edits are heard and preserved.
        sh('chmod 444 "$1"')
        service.persist({ changeMode: "abs" })
        var roRefused = within(3000, function() { return service.saveFailed })
          && sh('stat -c %a "$1"; grep -c \'"changeMode": "pct"\' "$1"') === "444\n1"
        sh('chmod 644 "$1"')
        service.saveAgain()
        var recoveredOk = within(3000, function() { return !service.saving && !service.saveFailed })
          && sh('stat -c %a "$1"; grep -c \'"changeMode": "abs"\' "$1"') === "600\n1"
        sh('sed -i "s/\\"changeMode\\": \\"abs\\"/\\"changeMode\\": \\"pct\\"/" "$1"')
        var heardEdit = within(3000, function() { return service.changeMode === "pct" })
        service.persist({ changeMode: "abs" })
        tryVerify(function() { return !service.saving }, 3000)
        var recheckedMode = sh('stat -c %a "$1"')
        service.persist({ changeMode: "pct" })
        tryVerify(function() { return !service.saving }, 3000)

        // Off-thread bounded Wayland paste on Field accepts <=4096-byte pastes (collapsing newlines), supports
        // middle-click primary paste, and refuses >4096-byte oversized clipboard payloads.
        var pasteField = fieldProbe.createObject(pillWindow.contentItem, { width: 200, height: 32, visible: true })
        pasteField.forceActiveFocus()
        sh('printf "NVDA\\nMSFT" > "$3/wl-paste.text" && printf "SPY" > "$3/wl-paste.primary"', harness.fakeState)
        keyClick(Qt.Key_V, Qt.ControlModifier)
        var ctrlVPasted = within(2000, function() { return pasteField.text === "NVDA MSFT" })
        pasteField.text = ""
        mouseClick(pasteField, pasteField.width / 2, pasteField.height / 2, Qt.MiddleButton)
        var midPasted = within(2000, function() { return pasteField.text === "SPY" })
        sh('head -c 5000 /dev/zero | tr "\\0" "A" > "$3/wl-paste.text"', harness.fakeState)
        var pasteCallsBefore = harness.lines("wl-paste.calls").length
        keyClick(Qt.Key_V, Qt.ControlModifier)
        var bigPasteRan = within(2000, function() {
          return harness.lines("wl-paste.calls").length > pasteCallsBefore && !pasteField.pasteBusy
        })
        var bigPasteRefused = bigPasteRan && pasteField.text === "SPY"
        pasteField.destroy()

        harness.check("read-only watchlists fail closed without mode override, external edits re-tighten to 0600, and Field paste runs bounded off-thread",
          roRefused && recoveredOk && heardEdit && recheckedMode === "600" && ctrlVPasted && midPasted && bigPasteRefused,
          [roRefused, recoveredOk, heardEdit, recheckedMode, ctrlVPasted, midPasted, bigPasteRefused].join(" "))
      }

      // 2. Camera 2400x1350 widescreen screenshot (works at scale 1 and scale 2).
      panel.open()
      var pBody = panel.body
      tryVerify(function() { return !!pBody && pBody.surfaceOpen && !pBody.chartLoading && !!pBody.featuredQuote }, 5000)
      var notesBefore = harness.lines("notifications.log").length
      var copiesBefore = harness.lines("wl-copy.calls").length
      var cardSeen = null
      var loader = harness.find(pBody, "shareLoader")
      var watchCard = function() {
        if (!loader || loader.status !== Loader.Ready || !loader.item) return
        var mark = harness.find(loader.item, "brandMark")
        cardSeen = {
          symbol: loader.item.symbol,
          range: loader.item.range,
          texts: harness.texts(loader.item),
          bullMark: !!mark && mark.visible && String(mark.color) === String(loader.item.look.dim)
            && JSON.stringify(mark.pixels) === JSON.stringify(Cells.spriteFor(true, 0))
        }
      }
      if (loader) loader.statusChanged.connect(watchCard)
      click(pBody, "cameraButton")
      var shotDone = within(8000, function() {
        return harness.lines("notifications.log").length > notesBefore && !pBody.shotBusy && String(loader.source) === ""
      })
      if (loader) loader.statusChanged.disconnect(watchCard)
      var noteParts = (harness.lines("notifications.log")[notesBefore] || "").split("\t").slice(0, -1)
      var shotFile = noteParts[3] || ""
      var shotSize = harness.pictureSize(shotFile)
      var copiedOk = (harness.lines("wl-copy.calls")[copiesBefore] || "") === "--type image/png"
        && harness.sameBytes(harness.readBytes(harness.fakeState + "/wl-copy." + (copiesBefore + 1)), harness.readBytes(shotFile))
      var otherRows = service.allSymbols.filter(function(s) { return s !== pBody.featuredSymbol })
      var leaked = cardSeen ? cardSeen.texts.filter(function(t) { return otherRows.indexOf(t) >= 0 }) : ["no-card"]
      var repeated = cardSeen ? cardSeen.texts.filter(function(t, i, all) { return all.indexOf(t) !== i }) : ["no-card"]
      harness.check("camera saves a 2400x1350 widescreen screenshot, copies PNG, notifies, says each thing once and leaks no list rows",
        shotDone && shotSize === "2400x1350" && sh('stat -c %a "$3"', shotFile) === "600" && copiedOk && leaked.length === 0
          && repeated.length === 0 && !!cardSeen && cardSeen.bullMark,
        JSON.stringify({ shotDone: shotDone, shotSize: shotSize, copiedOk: copiedOk, leaked: leaked, repeated: repeated,
          bullMark: cardSeen ? cardSeen.bullMark : false, shotFile: shotFile }))

      if (harness.scaleOnly) {
        panel.close()
        harness.finish()
        return
      }

      for (var failGrab of [true, false]) {
        var reserved = ""
        var code = -1
        var target = { grabToImage: function(callback) {
          reserved = failedShot.shotStage
          if (failGrab) return false
          callback({ saveToFile: function() { return false } })
          return true
        } }
        failedShot.shoot(target, "FAIL", null, function(result) { code = result })
        within(3000, function() { return code !== -1 })
        harness.check("a failed " + (failGrab ? "grab" : "save") + " frees its reservation",
          code === 1 && reserved !== "" && sh('[ ! -e "$3" ] && echo gone', reserved) === "gone", reserved)
      }

      pBody.camera = { busy: false, shoot: function() { return false } }
      click(pBody, "cameraButton")
      var refusedSaid = within(3000, function() { return pBody.note === "Screenshot not taken · try again" })
      harness.check("A screenshot that can't start says so and frees the camera", refusedSaid && !pBody.shotBusy, pBody.note)
      pBody.camera = Qt.binding(function() { return panel.camera })

      // 3. Everyday keys, ? sheet, scrub + Esc order, pin to bar, delete + Ctrl+Z, range & look.
      var syms = service.shown.slice()
      verify(syms.length >= 3, "starter watchlist has >=3 symbols")
      var startSym = service.featuredSymbol
      keyInPanel(Qt.Key_Down)
      var movedDown = within(1000, function() { return pBody.watchlist.cursorRow !== startSym })
      var cursorAfterDown = pBody.watchlist.cursorRow
      // A row chosen by key holds the order, as a resting pointer does.
      var keyHolds = pBody.watchlist.keyChosen && pBody.watchlist.sortHeld
      keyInPanel(Qt.Key_Return)
      var featuredByEnter = within(1000, function() { return service.featuredSymbol === cursorAfterDown })
      keyInPanel(Qt.Key_BracketRight)
      var rangeMoved = within(1000, function() { return service.range === "1W" })
      keyInPanel(Qt.Key_BracketLeft)
      var rangeBack = within(1000, function() { return service.range === "1D" })
      keyInPanel(Qt.Key_Left)
      var scrubbed = within(1000, function() { return pBody.scrubT !== 0 })
      keyInPanel(Qt.Key_Escape)
      var escClearedScrub = within(1000, function() { return pBody.scrubT === 0 && pBody.surfaceOpen })
      var pHero = harness.find(pBody, "heroBand")
      // One picture of the old look goes over the whole panel, uncovered by one edge, and is gone after.
      var sweep = harness.find(pBody.parent, "lookSweep")
      var chartIs = function(name) { return !!harness.find(pHero, name) }
      var sweeps = !Style.reduceMotion
      var covered = []
      var noteCover = function() { covered.push(sweep.active && sweep.pictured) }
      pBody.look.retroChanged.connect(noteCover)
      keyInPanel(Qt.Key_S)
      var crossed = !sweeps || within(1000, function() { return sweep.active && pBody.look.retro && sweep.edge > 0 })
      var styleToggled = within(1000, function() { return service.retro && !sweep.active && pBody.look.retro && chartIs("retroChart") && !chartIs("smoothChart") })
      pBody.look.retroChanged.disconnect(noteCover)
      var coveredFirst = covered.length === 1 && covered[0] === sweeps
      // Pressed twice, it turns round and lands on the look asked for last.
      keyInPanel(Qt.Key_S)
      within(1000, function() { return !sweeps || sweep.edge > 0 && sweep.edge < 1 })
      keyInPanel(Qt.Key_S)
      var turnedRound = within(1500, function() { return service.retro && !sweep.active && pBody.look.retro && chartIs("retroChart") })
      keyInPanel(Qt.Key_S)
      within(1500, function() { return !service.retro && !sweep.active && !pBody.look.retro && chartIs("smoothChart") })
      harness.check("a change of look crosses the whole panel on one edge, turns round when asked back, and leaves no picture behind",
        coveredFirst && crossed && styleToggled && turnedRound && !sweep.active,
        JSON.stringify({ coveredFirst: coveredFirst, crossed: crossed, styleToggled: styleToggled, turnedRound: turnedRound, left: sweep.active }))
      keyInPanel(Qt.Key_U)
      var unitToggled = within(1000, function() { return service.changeMode === "abs" })
      keyInPanel(Qt.Key_U)
      within(1000, function() { return service.changeMode === "pct" })
      keyInPanel(Qt.Key_P)
      var pinnedOk = within(1000, function() { return service.pinned === cursorAfterDown && service.barSymbol === cursorAfterDown })
      keyInPanel(Qt.Key_P)
      within(1000, function() { return service.pinned === "" })
      // The ⋯ menu's bar looks draw the bar's stock: a pinned one, though another is on the chart.
      service.persist({ pinned: startSym })
      pBody.openMore()
      var moreMenu = null
      var previewsPinned = within(3000, function() {
        moreMenu = harness.find(pBody, "moreMenu")
        return service.featuredSymbol === cursorAfterDown && cursorAfterDown !== startSym && pBody.barSymbol === startSym
          && !!moreMenu && moreMenu.visible && moreMenu.symbol === startSym
          && !!moreMenu.quote && moreMenu.quote.symbol === startSym && !!moreMenu.day && moreMenu.day.symbol === startSym
      })
      service.persist({ pinned: "" })
      var previewsFollow = within(1500, function() {
        return pBody.barSymbol === cursorAfterDown && !!moreMenu && moreMenu.symbol === cursorAfterDown && moreMenu.quote === pBody.featuredQuote
      })
      pBody.popupMenu = ""
      within(1500, function() { return !pBody.moreOpen })
      keyInPanel(Qt.Key_Question, Qt.ShiftModifier)
      var helpOpened = within(1500, function() {
        var h = harness.find(pBody, "helpSheet")
        var credit = harness.find(pBody, "helpCredit")
        if (!pBody.showingHelp || !h || !h.visible || !credit || credit.text.indexOf(harness.pluginManifest().version) < 0) return false
        var keys = []
        for (var gi = 0; gi < h.groups.length; gi++)
          for (var ri = 0; ri < h.groups[gi].rows.length; ri++) keys.push(h.groups[gi].rows[ri].key)
        return keys.indexOf("m") >= 0 && keys.indexOf("Ctrl+↑ ↓") >= 0 && keys.indexOf("Esc") >= 0
          && keys.indexOf("↑ ↓ j k") >= 0 && keys.indexOf("Del ⌫ x") >= 0
      })
      keyInPanel(Qt.Key_Escape)
      var helpClosed = within(1000, function() { return !pBody.showingHelp && pBody.surfaceOpen })
      var delSym = pBody.watchlist.cursorRow
      keyInPanel(Qt.Key_Delete)
      var deleted = within(1000, function() { return service.allSymbols.indexOf(delSym) < 0 })
      keyInPanel(Qt.Key_Z, Qt.ControlModifier)
      var undone = within(1500, function() { return service.allSymbols.indexOf(delSym) >= 0 })
      var beforeMove = service.shown.slice()
      keyInPanel(Qt.Key_Up, Qt.ControlModifier)
      var reorderedByKey = within(1000, function() { return service.shown.join(",") !== beforeMove.join(",") })
      service.setManualOrder(beforeMove)
      panel.close()
      within(1500, function() { return !pBody.surfaceOpen })
      var holdEnds = !pBody.watchlist.keyChosen
      harness.check("a row chosen by key holds the sort until the panel closes, and the ⋯ menu's bar looks draw the pinned stock",
        keyHolds && holdEnds && previewsPinned && previewsFollow, [keyHolds, holdEnds, previewsPinned, previewsFollow].join(" "))
      harness.check("panel keys navigate, feature, scrub/Esc, toggle style/unit/pin, show ? sheet with version, delete/undo, and Ctrl-move",
        movedDown && featuredByEnter && rangeMoved && rangeBack && scrubbed && escClearedScrub && styleToggled
          && unitToggled && pinnedOk && helpOpened && helpClosed && deleted && undone && reorderedByKey,
        JSON.stringify({ movedDown: movedDown, featuredByEnter: featuredByEnter, rangeMoved: rangeMoved, rangeBack: rangeBack,
          scrubbed: scrubbed, escClearedScrub: escClearedScrub, styleToggled: styleToggled,
          unitToggled: unitToggled, pinnedOk: pinnedOk, helpOpened: helpOpened, helpClosed: helpClosed, deleted: deleted, undone: undone, reorderedByKey: reorderedByKey }))

      // 4. Bar pill right-click style cycle (immediately fitting each chosen look without ghost padding) & wheel walk, plus the bar's looks at the top of the panel's ⋯ menu.
      var beforeWheel = service.barSymbol
      mouseMove(pill, pill.width / 2, pill.height / 2)
      mouseWheel(pill, pill.width / 2, pill.height / 2, 0, -120)
      var pillWheeled = within(1500, function() { return service.barSymbol !== beforeWheel })
      // The old stock makes way at once, and only for a scroll you made: a pinned pill nudges, and nothing else moves.
      var rolls = !Style.reduceMotion
      var rolled = rolls ? !!pill.leaving && pill.leaving.symbol === beforeWheel && pill.onShow.symbol === service.barSymbol : pill.leaving === null
      mouseWheel(pill, pill.width / 2, pill.height / 2, 0, -120)
      mouseWheel(pill, pill.width / 2, pill.height / 2, 0, -120)
      var latestAtOnce = pill.onShow.symbol === service.barSymbol
      var settledAfterRoll = within(1000, function() { return pill.leaving === null && pill.arrived === 1 })
      service.featureStep(1)
      var stillWhenNotScrolled = pill.leaving === null && pill.arrived === 1
      var held = service.barSymbol
      service.persist({ pinned: held })
      within(1000, function() { return pill.pinned })
      mouseWheel(pill, pill.width / 2, pill.height / 2, 0, -120)
      var nudged = !rolls || within(500, function() { return pill.nudged > 0 })
      nudged = nudged && within(1000, function() { return pill.nudged === 0 }) && service.barSymbol === held && pill.leaving === null
      service.persist({ pinned: "" })
      within(1000, function() { return !pill.pinned })
      harness.check("the bar's stock rolls over as you scroll, straight to the latest, and a pinned one nudges and stays",
        rolled && latestAtOnce && settledAfterRoll && stillWhenNotScrolled && nudged,
        JSON.stringify({ rolled: rolled, latestAtOnce: latestAtOnce, settledAfterRoll: settledAfterRoll, stillWhenNotScrolled: stillWhenNotScrolled, nudged: nudged }))
      var savesBefore = harness.entrySaves
      for (var rc = 0; rc < 5; rc++) mouseClick(pill, pill.width / 2, pill.height / 2, Qt.RightButton)
      var pillStyleSaved = within(1500, function() { return harness.entrySaves >= savesBefore + 5 && pill.barStyle === "sparkline" })
      for (rc = 0; rc < 3; rc++) mouseClick(pill, pill.width / 2, pill.height / 2, Qt.RightButton)
      var iconTightWhileHovered = within(1000, function() { return pill.barStyle === "icon" && pill.width === Style.bar.iconSlot && pill.wheelHeldWidth === 0 })
      mouseMove(pBody, 2, 2)
      mouseClick(pill, pill.width / 2, pill.height / 2, Qt.RightButton)
      mouseClick(pill, pill.width / 2, pill.height / 2, Qt.RightButton)
      within(1000, function() { return pill.barStyle === "sparkline" })
      panel.open()
      tryVerify(function() { return pBody.surfaceOpen }, 3000)
      click(pBody, "moreButton")
      var pMore = null
      var pMoreOpened = within(1500, function() { pMore = harness.find(pBody, "moreMenu"); return !!pMore && pMore.visible && pMore.full })
      var looks = ["bar-icon", "bar-arrow", "bar-sparkline", "bar-text", "bar-full"]
        .map(function(name) { return harness.find(pMore, name) })
      var leastToMost = looks.every(function(look, i) { return look && look.visible && (i === 0 || look.y > looks[i - 1].y) })
      var unlitByMouse = !pMore.cursorActive
      keyClick(Qt.Key_Down)
      var litByKey = pMore.cursorActive && pMore.items[pMore.cursor].objectName === "bar-sparkline"
      mouseMove(looks[3], 30, 10)
      mouseMove(looks[3], 40, 14)
      var litByPointer = pMore.items[pMore.cursor].objectName === "bar-text"
      var savesMoreBefore = harness.entrySaves
      click(pMore, "bar-text")
      var barMoreSaved = within(1500, function() { return harness.entrySaves > savesMoreBefore && pill.barStyle === "text" && pMore.visible })
      keyClick(Qt.Key_M)
      var closedByKey = within(1500, function() { return !pMore.visible })
      keyInPanel(Qt.Key_M)
      var litWhenOpenedByKey = within(1500, function() { return pMore.active && pMore.cursorActive })
      panel.close()
      within(1500, function() { return !pBody.surfaceOpen })
      harness.check("The pill's wheel and right-click work, and the ⋯ menu offers its looks and lights a row only for the pointer or a key",
        pillWheeled && pillStyleSaved && iconTightWhileHovered && pMoreOpened && leastToMost
          && unlitByMouse && litByKey && litByPointer && barMoreSaved && closedByKey && litWhenOpenedByKey,
        JSON.stringify({ pillWheeled: pillWheeled, pillStyleSaved: pillStyleSaved, iconTightWhileHovered: iconTightWhileHovered,
          pMoreOpened: pMoreOpened, leastToMost: leastToMost, unlitByMouse: unlitByMouse,
          litByKey: litByKey, litByPointer: litByPointer, barMoreSaved: barMoreSaved, closedByKey: closedByKey, litWhenOpenedByKey: litWhenOpenedByKey }))

      // Vertical (stacked) and right-section (icon) BarWidget modes render cleanly with zero warnings.
      var barModesHost = Qt.createQmlObject('import QtQuick; Item { width: 320; height: 220 }', pillWindow.contentItem)
      var rightApi = Qt.createQmlObject('import qs.Ui; import qs.Commons; PluginBarApi { pluginId: "grvc.stonks"; moduleName: "grvc.stonks"; property var layoutConfig: ({ right: ["grvc.stonks"] }) }', barModesHost)
      rightApi.shell = shellApi
      rightApi.foreground = Commons.Color.foreground
      rightApi.fontFamily = Style.font.family
      var pillComp = Qt.createComponent("plugin/BarWidget.qml")
      var vPill = pillComp.createObject(barModesHost, { bar: barApi, moduleName: "grvc.stonks", vertical: true, width: 44, height: 120, settings: ({ id: "grvc.stonks", barStyleVertical: "sparkline" }) })
      var rPill = pillComp.createObject(barModesHost, { bar: rightApi, moduleName: "grvc.stonks", width: 44, height: 32, settings: ({ id: "grvc.stonks" }) })
      waitForRendering(barModesHost)
      var barModesOk = !!vPill && vPill.vertical && vPill.barStyle === "sparkline" && vPill.implicitHeight > 0
        && !!rPill && rPill.onRight && rPill.barStyle === "icon" && rPill.implicitWidth === Style.bar.iconSlot
      vPill.bar = null; rPill.bar = null
      vPill.destroy(); rPill.destroy()
      barModesHost.destroy()
      harness.check("vertical stacked and right-section icon BarWidget modes render cleanly", barModesOk,
        String(barModesOk))

      // 5. Open App window: keyboard parity (j/k/h/l/Space/x + letterbox backdrop save), combined [ Sort | % ] menu + Sounds lazy activation.
      plugin.windowHost.open("{}")
      var body = app.body
      tryVerify(function() { return !!body && body.surfaceOpen }, 3000)
      quiet()
      rest(body)

      // App.qml PanelKeyCatcher parity: j/k/h/l, Space, x (+ Ctrl+Z undo), and letterbox backdrop saves typed list name.
      var appWin = body.Window.window
      appWin.requestActivate()
      app.refocusKeys()
      tryVerify(function() { return harness.find(appWin.contentItem, "bodyKeys").activeFocus }, 2000)
      var appStartRow = body.watchlist.cursorRow
      keyClick(Qt.Key_J)
      var appJ = within(1000, function() { return body.watchlist.cursorRow !== appStartRow })
      var appRowAfterJ = body.watchlist.cursorRow
      keyClick(Qt.Key_Space)
      var appSpace = within(1000, function() { return service.featuredSymbol === appRowAfterJ })
      keyClick(Qt.Key_K)
      var appK = within(1000, function() { return body.watchlist.cursorRow === appStartRow })
      keyClick(Qt.Key_H)
      var appH = within(1000, function() { return body.scrubT !== 0 })
      var scrubAfterH = body.scrubT
      keyClick(Qt.Key_L)
      var appL = within(1000, function() { return body.scrubT !== scrubAfterH || body.scrubT === 0 })
      keyClick(Qt.Key_Escape)
      within(1000, function() { return body.scrubT === 0 })
      var appDelSym = body.watchlist.cursorRow
      keyClick(Qt.Key_X)
      var appX = within(1000, function() { return service.allSymbols.indexOf(appDelSym) < 0 })
      keyClick(Qt.Key_Z, Qt.ControlModifier)
      var appUndo = within(1500, function() { return service.allSymbols.indexOf(appDelSym) >= 0 })
      // A row's day line takes the width a window gives it, and never runs into the name.
      var rowLineAt = function(wide) {
        appWin.width = Style.space(wide)
        within(1500, function() { return appWin.width === Style.space(wide) && body.width === Math.min(appWin.width, Style.space(720)) })
        waitForRendering(body)
        return harness.findAll(body.watchlist, "watchlistRow").filter(function(r) { return r.symbol !== "" && r.visible && r === body.watchlist.rowItem(r.symbol) })
          .map(function(r) {
            var line = harness.find(r, "rowLine"), name = harness.find(r, "rowDetail")
            return { width: line.width, clear: name.width > 0 && name.x + name.width < line.x }
          })
      }
      var appWideWas = appWin.width
      var rowLines = { narrow: rowLineAt(560), wide: rowLineAt(720) }
      appWin.width = appWideWas
      harness.check("a window's rows draw a longer day line, clear of the names",
        rowLines.narrow.length > 0 && rowLines.wide.length > 0
          && rowLines.narrow.every(function(r) { return r.clear && r.width === Style.space(112) })
          && rowLines.wide.every(function(r) { return r.clear && r.width === Style.space(192) }), JSON.stringify(rowLines))
      // Widen window to expose letterbox backdrop, open ListMenu -> New watchlist, type name, click letterbox backdrop to save.
      var savedAppW = appWin.width
      appWin.width = Style.space(820)
      tryVerify(function() { return appWin.width === Style.space(820) && body.mapToItem(appWin.contentItem, 0, 0).x > 16 }, 1500)
      body.openListMenu()
      var appLm = null
      within(1500, function() { appLm = harness.find(body, "listMenu"); return !!appLm && appLm.full })
      click(appLm, "newListLine")
      var appNameField = null
      within(1000, function() { appNameField = harness.find(appLm, "listNameField"); return !!appNameField && appNameField.activeFocus })
      appNameField.text = "LetterboxList"
      mouseClick(appWin.contentItem, 6, 40, Qt.LeftButton)
      var letterboxSaved = within(1500, function() { return !body.listMenuOpen && service.lists.some(function(l) { return l.name === "LetterboxList" }) })
      service.deleteList("LetterboxList")
      body.cancelAdding()
      service.switchList("")
      appWin.width = savedAppW
      within(1500, function() { return appWin.width === savedAppW && !body.adding && service.listName === "" })
      harness.check("App window supports j/k/h/l/Space/x keys and letterbox backdrop saves typed list names",
        appJ && appSpace && appK && appH && appL && appX && appUndo && letterboxSaved,
        JSON.stringify({ appJ: appJ, appSpace: appSpace, appK: appK, appH: appH, appL: appL, appX: appX, appUndo: appUndo, letterboxSaved: letterboxSaved }))

      // The % leader isn't the amount leader, so the order shows which one ranks.
      var qMap = Object.assign({}, service.quotes)
      var sA = service.allSymbols[0], sB = service.allSymbols[1]
      if (qMap[sA] && qMap[sB]) {
        qMap[sA] = Object.assign({}, qMap[sA], { price: 110, prevClose: 100 })   // +10% (+10)
        qMap[sB] = Object.assign({}, qMap[sB], { price: 1050, prevClose: 1000 }) // +5%  (+50)
        service.quotes = qMap
      }
      click(body, "orderControl")
      var sortMenu = null
      var sortOpened = within(1500, function() { sortMenu = harness.find(body, "orderMenu"); return !!sortMenu && sortMenu.visible && sortMenu.full })
      click(sortMenu, "order-pct")
      var pctRanksAFirst = within(1500, function() {
        return service.order === "pct" && !service.reversed
          && service.shown.indexOf(sA) < service.shown.indexOf(sB)
      })
      click(body, "orderControl")
      within(1500, function() { sortMenu = harness.find(body, "orderMenu"); return !!sortMenu && sortMenu.visible && sortMenu.full })
      click(sortMenu, "unit-abs")
      var absRanksAFirst = within(1500, function() { return service.changeMode === "abs" })
        && service.shown.indexOf(sA) < service.shown.indexOf(sB)
        && harness.texts(harness.find(body, "orderControl")).indexOf("↓ % change") >= 0
      service.quotes = service.engine.snapshot().quotes
      service.persist({ changeMode: "pct" })
      service.setOrder("manual", false)
      rest(body)
      harness.check("combined Sort/Unit menu ranks % change by %, whichever unit the rows show",
        sortOpened && pctRanksAFirst && absRanksAFirst,
        JSON.stringify({ sortOpened: sortOpened, pctRanksAFirst: pctRanksAFirst, absRanksAFirst: absRanksAFirst,
          order: service.order, mode: service.changeMode }))

      // More menu Sounds toggle activating lazy Sounds + PipeWire mic probe + bell clock initialization before closing bell.
      service.feature("AAPL")
      within(1500, function() { return service.featuredSymbol === "AAPL" })
      harness.time = 1791403140 // 15:59 New York, 7 Oct 2026 (one minute before closing bell)
      service.tick()
      var playedBefore = harness.lines("played").length
      click(body, "moreButton")
      var moreMenu = null
      var moreOpened = within(1500, function() { moreMenu = harness.find(body, "moreMenu"); return !!moreMenu && moreMenu.visible && moreMenu.full })
      click(moreMenu, "soundToggle")
      var soundsActivated = within(1500, function() {
        return service.soundsOn && plugin.sounds !== null && typeof plugin.sounds.micRecording() === "boolean"
          && plugin.sounds.bellHeardAt === 1791403140
      })
      // Deterministic idle microphone for bell check, plus simulated active-mic suppression check.
      var micSuppressed = false
      if (plugin.sounds) {
        plugin.sounds.pipewireNodes = []
        var lastChime = plugin.sounds.lastChime
        plugin.sounds.chime(NaN)
        harness.check("an invalid chart position makes no sound", plugin.sounds.lastChime === lastChime)
        micSuppressed = plugin.sounds.micRecording([{ isStream: true, isSink: false, audio: { muted: false },
          properties: { "media.class": "Stream/Input/Audio", "node.name": "obs" } }]) === true
      }
      harness.time = 1791403200 // 16:00 New York closing bell
      service.tick()
      var bellPlayed = within(3000, function() {
        return harness.lines("played").slice(playedBefore).some(function(p) { return p.indexOf("bell.wav") >= 0 })
      })
      // Closed shell with a pinned stock rings the pinned bar stock's bell even when a bell-less listing was last viewed.
      var quotesBeforeBell = service.quotes
      var qPinnedBell = Object.assign({}, quotesBeforeBell)
      qPinnedBell.MSFT = Object.assign({}, qPinnedBell.MSFT, { crypto: true, instrumentType: "CRYPTOCURRENCY" })
      service.quotes = qPinnedBell
      harness.time = 1791466140 // 09:29 New York, 8 Oct 2026 (one minute before opening bell)
      service.tick()
      service.persist({ pinned: "AAPL", featured: "MSFT" })
      var openOnFeatured = within(1500, function() {
        return service.barSymbol === "AAPL" && service.featuredSymbol === "MSFT" && service.bellSymbol === "MSFT"
      })
      app.close()
      var closedOnPinned = within(1500, function() { return service.openSurfaces.length === 0 && service.bellSymbol === "AAPL" })
      var playedPinnedBefore = harness.lines("played").length
      harness.time = 1791466200 // 09:30 New York opening bell
      service.tick()
      var pinnedBellPlayed = within(3000, function() {
        return harness.lines("played").slice(playedPinnedBefore).some(function(p) { return p.indexOf("bell.wav") >= 0 })
      })
      service.quotes = quotesBeforeBell
      plugin.windowHost.open("{}")
      within(1500, function() { return body.surfaceOpen })
      service.persist({ pinned: "", featured: "AAPL" })
      within(1500, function() { return service.pinned === "" && service.featuredSymbol === "AAPL" })
      harness.time = 1791399600
      service.tick()
      service.persist({ sounds: false })
      within(1500, function() { return !service.soundsOn && plugin.sounds === null })
      body.closeViews()
      harness.check("More menu toggles lazy Sounds with PipeWire mic suppression and rings closing bell when enabled just before close",
        moreOpened && soundsActivated && micSuppressed && bellPlayed && openOnFeatured && closedOnPinned && pinnedBellPlayed,
        JSON.stringify({ moreOpened: moreOpened, soundsActivated: soundsActivated, micSuppressed: micSuppressed, bellPlayed: bellPlayed,
          openOnFeatured: openOnFeatured, closedOnPinned: closedOnPinned, pinnedBellPlayed: pinnedBellPlayed,
          played: harness.lines("played").slice(playedBefore) }))

      // 1Y featuredSnap identity: updating another stock's quote does not rebuild AAPL's 1Y snapshot.
      service.setRange("1Y")
      var y1Ready = within(3000, function() { return body.historyShown && body.chartRange === "1Y" && body.featuredSymbol === "AAPL" })
      var snapBeforeTick = service.featuredSnap
      var qTick = Object.assign({}, service.quotes)
      if (qTick.MSFT) qTick.MSFT = Object.assign({}, qTick.MSFT, { price: qTick.MSFT.price + 1 })
      service.quotes = qTick
      waitForRendering(body)
      var snapStableOn1Y = y1Ready && service.featuredSnap === snapBeforeTick
      service.quotes = service.engine.snapshot().quotes
      service.setRange("1D")
      within(1500, function() { return service.range === "1D" })
      harness.check("1Y featuredSnap stays identical when another stock updates in the background",
        snapStableOn1Y, [y1Ready, service.featuredSnap === snapBeforeTick].join(" "))

      // 6. SymbolSearch: named-list All prefill, row click preview, quote-tick preservation, query + commit.
      var longEdge = body.edge
      service.createList("Tech")
      var allList = service.allSymbols.slice()
      service.setMembership(allList[0], "Tech", true)
      service.switchList("Tech")
      within(1500, function() { return service.listName === "Tech" })
      var footer = harness.find(body, "footer")
      var shortEdge = body.fittedHeight(Infinity)
      var easing = within(500, function() { return body.edge < longEdge && body.edge > shortEdge })
      tryVerify(function() { return body.edge === shortEdge })
      var win = body.Window.window, originalHeight = win.height
      win.height += 8
      tryVerify(function() { return body.height === originalHeight + 8 })
      var resized = [originalHeight, win.height, body.height, body.edge, body.fittedHeight(Infinity)]
      var follows = body.edge === body.fittedHeight(Infinity)
      win.height = originalHeight
      tryVerify(function() { return body.height === originalHeight })
      harness.check("The window footer eases to a shorter list and follows a resize immediately", easing && follows,
        [longEdge, shortEdge, easing, follows, resized].join(" "))
      var homeY = footer.y
      // From All, search opens on examples with none open and nothing asked;
      // the first Down opens the first.
      service.switchList("")
      rest(body)
      quiet()
      var asked = harness.mockHttp.requests.length
      body.startAdding()
      tryVerify(function() { return body.search.full })
      var examples = body.search.shown.map(function(r) { return r.symbol })
      wait(60)
      var asksNothing = body.previewSymbol === "" && body.search.resultIndex === -1 && harness.mockHttp.requests.length === asked
        && service.previewSymbol === ""
      body.search.handleKey({ key: Qt.Key_Down, isAutoRepeat: false, accepted: false })
      harness.check("Search from All opens on four examples not in it, asking for nothing until one is chosen",
        examples.length === 4 && examples.every(function(s) { return service.allSymbols.indexOf(s) < 0 }) && asksNothing
          && body.previewSymbol === examples[0], [examples, asksNothing, body.previewSymbol].join(" "))
      body.cancelAdding()
      tryVerify(function() { return footer.visible })
      service.switchList("Tech")
      rest(body)
      homeY = footer.y
      body.startAdding()
      var field = harness.find(body.search, "searchField")
      function fieldY() { return field.mapToItem(body, 0, 0).y }
      var startsAtButton = field.visible && body.watchlist.visible && body.search.shown.length === allList.length && Math.abs(fieldY() - homeY) <= 1
      var rising = within(500, function() { return fieldY() < homeY && body.watchlist.visible })
      var turnY = fieldY()
      body.cancelAdding()
      var reversed = field.visible && fieldY() === turnY && within(500, function() {
        return field.visible && fieldY() > turnY && fieldY() < homeY && body.search.shown.length === allList.length
      })
      harness.check("Search rises from the button over the rows and can turn back in flight",
        startsAtButton && rising && reversed, [homeY, turnY, fieldY(), startsAtButton, rising, reversed].join(" "))
      tryVerify(function() { return footer.visible })
      click(body, "footerAdd")
      var searchPrefilled = within(1500, function() {
        return body.adding && !!body.search && body.search.full && body.search.shown.length === allList.length
          && body.search.shown[0].symbol !== allList[0]
          && body.search.shown[body.search.shown.length - 1].symbol === allList[0]
      })
      var resRows = harness.findAll(body.search, "searchResult")
      var clickSym = body.search.shown.length > 1 ? body.search.shown[1].symbol : ""
      if (resRows.length > 1) click(body.search, resRows[1])
      var previewPinned = within(1500, function() { return body.adding && body.previewSymbol === clickSym })
      service.quotes = Object.assign({}, service.quotes)
      waitForRendering(body)
      var previewSurvivedTick = body.search.chosenSymbol === clickSym
      // Commit previewed stock via its Add button.
      var actions = harness.findAll(body.search, "searchAction")
      if (actions.length > 1) click(body.search, actions[1])
      var committed = within(2000, function() { return !body.adding && footer.visible && service.symbols.indexOf(clickSym) >= 0 })
      // Search live remote-only query ("SHOP", not in All) via MockHttp, preview SHOP.TO (verifying reactive
      // preview fundamentals + 1Y preview history surviving forgetLeft), and cancel with Esc.
      click(body, "footerAdd")
      within(1500, function() { return body.adding && !!harness.find(body, "searchField") })
      var sf = harness.find(body, "searchField")
      sf.forceActiveFocus()
      sf.text = "SHOP"
      var queryLanded = within(3000, function() {
        return body.search.resultsQuery === "SHOP" && body.search.shown.some(function(r) { return r.symbol === "SHOP.TO" })
      })
      var shopIdx = body.search.shown.map(function(r) { return r.symbol }).indexOf("SHOP.TO")
      if (shopIdx >= 0) body.search.showResult(shopIdx)
      var previewFundOk = within(3000, function() {
        return body.previewSymbol === "SHOP.TO" && !!service.previewQuote
          && !!service.fundamentals["SHOP.TO"] && service.fundamentals["SHOP.TO"].status === "ok"
      })
      service.setRange("1Y")
      var shopHistBefore = harness.mockHttp.counts["SHOP.TO.history"] || 0
      var preview1yFirst = within(3000, function() {
        return !!service.previewView.chart && !!service.previewView.chart.history && body.historyShown
      })
      var shopHistLoaded = harness.mockHttp.counts["SHOP.TO.history"] || 0
      body.cancelAdding()
      within(1500, function() { return !body.adding && footer.visible && body.previewSymbol === "" })
      service.forgetLeft()
      click(body, "footerAdd")
      within(1500, function() { return body.adding && !!harness.find(body, "searchField") })
      sf = harness.find(body, "searchField")
      sf.forceActiveFocus()
      sf.text = "SHOP"
      within(3000, function() {
        return body.search.resultsQuery === "SHOP" && body.search.shown.some(function(r) { return r.symbol === "SHOP.TO" })
      })
      var shopIdx2 = body.search.shown.map(function(r) { return r.symbol }).indexOf("SHOP.TO")
      if (shopIdx2 >= 0) body.search.showResult(shopIdx2)
      var preview1yAgain = within(3000, function() {
        return body.previewSymbol === "SHOP.TO" && !!service.previewView.chart && !!service.previewView.chart.history && body.historyShown
      }) && (harness.mockHttp.counts["SHOP.TO.history"] || 0) === shopHistLoaded && shopHistLoaded >= Math.max(1, shopHistBefore)
      service.setRange("1D")
      within(1500, function() { return service.range === "1D" })
      sf.forceActiveFocus()
      keyClick(Qt.Key_Escape)
      var searchClosed = within(1500, function() { return !body.adding && footer.visible && harness.find(body, "listControl").visible })
      // A company's name in two words finds it: Qt reports the answer's address with the space decoded.
      click(body, "footerAdd")
      within(1500, function() { return body.adding && !!harness.find(body, "searchField") })
      sf = harness.find(body, "searchField")
      sf.forceActiveFocus()
      var searchesBefore = harness.mockHttp.counts["SEARCH.asked"] || 0
      sf.text = "apple inc"
      var twoWordsFound = within(3000, function() {
        return body.search.resultsQuery === "apple inc" && body.search.answer === "results"
          && body.search.shown.some(function(r) { return r.symbol === "SHOP.TO" })
      }) && (harness.mockHttp.counts["SEARCH.asked"] || 0) > searchesBefore
      harness.check("A search in two words finds its results", twoWordsFound,
        [body.search.resultsQuery, body.search.answer, body.search.failure].join(" "))
      // The very symbol typed leads a longer one of your own and takes the light: with SHOP.TO in the list,
      // "SHOP" lights SHOP, and Enter adds it.
      body.cancelAdding()
      within(1500, function() { return !body.adding && footer.visible && body.previewSymbol === "" })
      service.addSymbol("SHOP.TO")
      within(1500, function() { return service.allSymbols.indexOf("SHOP.TO") >= 0 })
      tryVerify(function() { return footer.visible })
      click(body, "footerAdd")
      within(1500, function() { return body.adding && !!harness.find(body, "searchField") })
      sf = harness.find(body, "searchField")
      sf.forceActiveFocus()
      sf.text = "SHOP"
      var ownLitFirst = body.search.shown.length > 0 && body.search.shown[0].symbol === "SHOP.TO" && body.search.resultIndex === 0
      var exactLeads = within(3000, function() {
        return body.search.resultsQuery === "SHOP" && body.search.shown.length > 1 && body.search.shown[0].symbol === "SHOP"
          && body.search.shown[1].symbol === "SHOP.TO" && body.search.resultIndex === 0 && body.search.chosenSymbol === "SHOP"
      })
      keyClick(Qt.Key_Return)
      var exactAdded = within(2000, function() { return service.allSymbols.indexOf("SHOP") >= 0 })
      body.cancelAdding()
      within(1500, function() { return !body.adding && footer.visible && body.previewSymbol === "" })
      service.removeSymbol("SHOP")
      service.removeSymbol("SHOP.TO")
      within(1500, function() { return service.allSymbols.indexOf("SHOP") < 0 && service.allSymbols.indexOf("SHOP.TO") < 0 })
      harness.check("The very symbol typed leads a longer one already in the list, is lit, and Enter adds it",
        ownLitFirst && exactLeads && exactAdded, [ownLitFirst, exactLeads, exactAdded, body.search ? body.search.resultIndex : ""].join(" "))
      // Show action on an already-in-list symbol features it and closes search.
      click(body, "footerAdd")
      within(1500, function() { return body.adding && !!body.search && body.search.full && body.search.shown.length >= 2 })
      var alreadyIdx = body.search.shown.map(function(r) { return r.symbol }).indexOf(allList[0])
      var alreadyActs = harness.findAll(body.search, "searchAction")
      if (alreadyIdx >= 0 && alreadyIdx < alreadyActs.length) click(body.search, alreadyActs[alreadyIdx])
      var showedExisting = within(1500, function() { return !body.adding && service.featuredSymbol === allList[0] })
      harness.check("SymbolSearch prefills named lists with All, loads remote search + preview fundamentals + 1Y preview return, commits Add and Show, and closes on Esc",
        searchPrefilled && previewPinned && previewSurvivedTick && committed && queryLanded && previewFundOk && preview1yFirst && preview1yAgain && searchClosed && showedExisting,
        [searchPrefilled, previewPinned, previewSurvivedTick, committed, queryLanded, previewFundOk, preview1yFirst, preview1yAgain, searchClosed, showedExisting].join(" "))

      // Security regression: HTML-like list name in SymbolSearch placeholder stays strictly PlainText and strips control/BIDI chars.
      var htmlListName = '<img src="http://127.0.0.1:1/x">'
      service.createList(htmlListName)
      service.createList("Safe\u202e\x07Name")
      var bidiStripped = service.lists.some(function(l) { return l.name === "SafeName" })
      service.switchList(htmlListName)
      within(1500, function() { return service.listName === htmlListName })
      body.startAdding()
      var htmlField = null
      within(1500, function() { htmlField = harness.find(body.search, "searchField"); return body.adding && !!htmlField && htmlField.visible })
      function allPlainText(item) {
        if (!item) return true
        if (item.textFormat !== undefined && item.textFormat !== Text.PlainText) return false
        for (var ci = 0; ci < item.children.length; ci++) if (!allPlainText(item.children[ci])) return false
        return true
      }
      var placeholderPlain = allPlainText(htmlField) && htmlField.placeholderText.indexOf(htmlListName) >= 0
      body.cancelAdding()
      within(1500, function() { return !body.adding })
      service.deleteList(htmlListName)
      service.deleteList("SafeName")
      service.switchList("Tech")
      within(1500, function() { return service.listName === "Tech" })
      harness.check("HTML-like list name renders strictly PlainText in Field placeholder and strips control/BIDI characters",
        bidiStripped && placeholderPlain, JSON.stringify({ bidiStripped: bidiStripped, placeholderPlain: placeholderPlain }))

      // 7. ListMenu upward flip on short list + ManageLists create/rename/drag/delete + a stock's own watchlists.
      // Tech has 2 rows: in Panel (short fitted card), ListMenu flips upward above listHeader without crossing heroBand.y.
      service.switchList("Tech")
      panel.open()
      tryVerify(function() { return pBody.surfaceOpen && pBody.listName === "Tech" }, 3000)
      click(pBody, "listControl")
      var lm = null
      var lmOpen = within(1500, function() { lm = harness.find(pBody, "listMenu"); return pBody.listMenuOpen && !!lm && lm.visible && lm.full })
      var lmAllFirst = lmOpen && harness.texts(lm).indexOf("All") >= 0
        && harness.texts(lm).indexOf("New watchlist") >= 0 && harness.texts(lm).indexOf("Manage") >= 0
      var pListCtl = harness.find(pBody, "listControl")
      var pHero = harness.find(pBody, "heroBand")
      var lmFlippedUp = lmOpen && !!pHero && lm.y + lm.height <= pListCtl.mapToItem(pBody, 0, 0).y + 1 && lm.y >= pHero.y - 1
      pBody.closeListMenu()
      panel.close()
      within(1500, function() { return !pBody.surfaceOpen })

      // ManageLists: create "Growth", rename to "Core", real mouse-drag above "Tech" (All stays 0), delete with confirmation.
      // The panel owned the keyboard. Hand it back to the app window.
      body.Window.window.requestActivate()
      body.openManageLists()
      var ml = null
      var mlOpen = within(1500, function() { ml = harness.find(body, "manageLists"); return body.managingLists && !!ml && ml.active && ml.full })
      click(ml, "manageNewList")
      var newField = null
      within(1500, function() { newField = harness.find(ml, "manageListNameField"); return !!newField && newField.visible })
      mouseClick(newField, newField.width / 2, newField.height / 2)
      tryVerify(function() { return newField.activeFocus })
      newField.text = "Growth"
      keyClick(Qt.Key_Return)
      var createdGrowth = within(2000, function() { return service.lists.some(function(l) { return l.name === "Growth" }) })
      var fill = body.search
      tryVerify(function() { return fill.filling && fill.full })
      var barBefore = service.barSymbol
      var first = fill.shown[1].symbol
      click(fill, harness.findAll(fill, "searchAction")[1])
      function topped(symbol) {
        return fill.shown[0].symbol === symbol && fill.resultIndex === 0 && fill.actionFor(symbol) === "Added" && body.previewSymbol === symbol
      }
      var addedTops = topped(first)
      sf.forceActiveFocus()
      keyClick(Qt.Key_Return)
      var againLeaves = topped(first) && service.symbols.length === 1
      keyClick(Qt.Key_Down)
      var second = fill.shown[1].symbol
      keyClick(Qt.Key_Return)
      var secondTops = topped(second) && fill.shown[1].symbol === first
      var third = fill.shown[2].symbol
      sf.text = third
      tryVerify(function() { return fill.searchText === third && fill.shown[0].symbol === third })
      keyClick(Qt.Key_Return)
      harness.check("Adding to a new list tops it with the newest, lit with its chart up, clears a typed query and leaves the bar's stock",
        addedTops && againLeaves && secondTops && sf.text === "" && topped(third) && fill.shown[2].symbol === first
          && service.barSymbol === barBefore,
        [addedTops, againLeaves, secondTops, first, second, third, sf.text, fill.resultIndex, barBefore, service.barSymbol].join(" "))
      // A company's name lists its stock without opening it, and nothing found
      // brings back the one that was open.
      var named = harness.service.allSymbols.filter(function(s) {
        var q = service.quotes[s]
        return q && String(q.name).slice(0, 3).toLowerCase() !== s.slice(0, 3).toLowerCase() && fill.available.some(function(r) { return r.symbol === s })
      })[0]
      sf.text = named
      var symbolOpens = within(1000, function() { return body.previewSymbol === named })
      sf.text = service.quotes[named].name
      var nameLists = within(1000, function() { return fill.own.length > 0 && fill.own[0].symbol === named }) && body.previewSymbol === "" && fill.resultIndex === 0
      sf.text = named
      within(1000, function() { return body.previewSymbol === named })
      sf.text = named + "ZZQ"
      var nothingRestores = within(1000, function() { return body.previewSymbol === "" })
      sf.text = ""
      harness.check("Typing opens a listed stock by its symbol only, and finding nothing brings back the one that was open",
        symbolOpens && nameLists && nothingRestores, [named, symbolOpens, nameLists, nothingRestores].join(" "))
      body.openManageLists()
      within(1500, function() { return body.managingLists && ml.active && ml.full })
      var gIdx = ml.names.indexOf("Growth")
      var beforeRename = ml.listView.itemAtIndex(gIdx).height
      ml.startRenaming(gIdx)
      var samePitch = ml.listView.itemAtIndex(gIdx).height === beforeRename
      harness.find(ml, "renameField").text = "Tech"
      ml.saveName()
      var roomForError = within(500, function() { return ml.listView.itemAtIndex(gIdx).height > beforeRename })
      harness.check("Rename opens space only for a problem", samePitch && roomForError, [samePitch, roomForError].join(" "))
      var renField = null
      within(1500, function() { renField = harness.find(ml, "renameField"); return !!renField && renField.visible })
      mouseClick(renField, renField.width / 2, renField.height / 2)
      renField.text = "Core"
      ml.saveName()
      var renamedCore = within(1500, function() { return service.lists.some(function(l) { return l.name === "Core" }) })
      // Drag Core above Tech via real mouse drag; All stays index 0.
      var coreIdx = ml.names.indexOf("Core")
      var mlList = ml.listView
      var startY = (coreIdx + 0.5) * ml.itemHeight
      var endY = (coreIdx - 0.5) * ml.itemHeight
      mouseMove(mlList, 40, startY)
      mousePress(mlList, 40, startY)
      mouseMove(mlList, 40, startY - 12)
      mouseMove(mlList, 40, endY)
      within(1000, function() { return ml.reorder.lifted === "Core" })
      mouseRelease(mlList, 40, endY)
      var draggedCore = within(1500, function() { return ml.reorder.lifted === "" && service.lists[0].name === "" && service.lists[1].name === "Core" })
      // Omarchy's panel keys work in the sheet as in the rows: j and k move, x asks to delete, Space takes it.
      var typed = function(key, text) { return { key: key, text: text, modifiers: Qt.NoModifier, isAutoRepeat: false, accepted: false } }
      ml.cursor = 0
      ml.pressKey(typed(Qt.Key_J, "j"))
      var jMoves = ml.cursor === 1
      ml.pressKey(typed(Qt.Key_K, "k"))
      var kMoves = ml.cursor === 0
      ml.cursor = ml.names.indexOf("Core")
      ml.pressKey(typed(Qt.Key_X, "x"))
      var xAsks = ml.confirming && ml.pendingName === "Core"
      wait(Application.styleHints.mouseDoubleClickInterval + 50)
      ml.pressKey(typed(Qt.Key_Space, " "))
      var deletedCore = within(1500, function() { return !service.lists.some(function(l) { return l.name === "Core" }) })
      body.closeManageLists()

      // A stock's watchlists open where its row's menu was, tick at once, and stay
      // open; unticking All removes it everywhere.
      var multiSym = allList[0]
      service.switchList("")
      rest(body)
      tryVerify(function() { return !ml.visible })
      body.watchlist.setScrollY(0)
      var listsRow = body.watchlist.rowItem(multiSym)
      mouseClick(listsRow, 150, listsRow.height / 2, Qt.RightButton)
      tryVerify(function() { return !!body.rowMenu && body.rowMenuView.full })
      var menuAt = [body.rowMenuView.x, body.rowMenuView.y].join()
      click(body.rowMenuView, harness.findAll(body.rowMenuView, "rowMenuLine")[1])
      var sl = null
      var takesPlace = within(1500, function() { sl = harness.find(body, "symbolLists"); return !!sl && sl.active && sl.full })
        && [sl.x, sl.y].join() === menuAt && sl.width > 0 && sl.width < Style.space(272)
        && harness.find(sl, "newListLine").width === sl.width - sl.inset * 2
        && harness.find(body, "heroBand").visible
      wait(Application.styleHints.mouseDoubleClickInterval + 50)
      sl.light(0)
      sl.pressKey(typed(Qt.Key_J, "j"))
      var slMoves = sl.cursor === 1
      var inList = function(i) { return service.lists[i].symbols.indexOf(multiSym) >= 0 }
      var wasMember = inList(1)
      sl.pressKey(typed(Qt.Key_Space, " "))
      var spaceTicks = within(1500, function() { return inList(1) !== wasMember })
      sl.pressKey(typed(Qt.Key_Space, " "))
      var spaceUnticks = within(1500, function() { return inList(1) === wasMember })
      sl.pressKey(typed(Qt.Key_K, "k"))
      slMoves = slMoves && sl.cursor === 0
      click(sl, "newListLine")
      var slField = null
      within(1500, function() { slField = harness.find(sl, "listNameField"); return !!slField && slField.activeFocus })
      slField.text = "Kept"
      keyClick(Qt.Key_Return)
      var namesHere = within(1500, function() {
        var last = service.lists.length - 1
        return service.lists[last].name === "Kept" && inList(last) && !sl.naming && sl.cursor === last && body.listsOpen
      })
      var heldIn = service.lists.filter(function(l) { return l.symbols.indexOf(multiSym) >= 0 }).map(function(l) { return l.name }).join()
      click(sl, harness.findAll(sl, "listChoice").filter(function(r) { return r.choiceIndex === 0 })[0])
      var removedAll = within(1500, function() { return service.allSymbols.indexOf(multiSym) < 0 && !body.listsOpen })
      var undoWords = harness.find(body, "footerUndo").text
      click(body, "footerUndo")
      var undoneAll = within(1500, function() {
        return service.lists.filter(function(l) { return l.symbols.indexOf(multiSym) >= 0 }).map(function(l) { return l.name }).join() === heldIn
      })
      harness.check("A stock's watchlists open in place of its row's menu, tick at once and name a new one there",
        takesPlace && namesHere, [takesPlace, namesHere, menuAt, sl.x, sl.y].join(" "))
      harness.check("Unticking All removes a stock everywhere at once, and Undo says how many lists and puts it back in each",
        removedAll && undoneAll && undoWords === "Undo " + multiSym + " in " + heldIn.split(",").length + " lists", [removedAll, undoneAll, undoWords, heldIn].join(" "))
      service.deleteList("Kept")
      within(1500, function() { return service.allSymbols.indexOf(multiSym) >= 0 })
      service.switchList("")
      within(1500, function() { return service.listName === "" })
      harness.check("ListMenu flips upward on short lists, and ManageLists create/rename/move/delete work",
        lmOpen && lmAllFirst && lmFlippedUp && mlOpen && createdGrowth && renamedCore && draggedCore && deletedCore,
        JSON.stringify({ lmOpen: lmOpen, lmAllFirst: lmAllFirst, lmFlippedUp: lmFlippedUp, createdGrowth: createdGrowth,
          renamedCore: renamedCore, draggedCore: draggedCore, deletedCore: deletedCore }))
      harness.check("j, k, x and Space work in Manage and in a stock's watchlists",
        jMoves && kMoves && xAsks && deletedCore && slMoves && spaceTicks && spaceUnticks,
        [jMoves, kMoves, xAsks, deletedCore, slMoves, spaceTicks, spaceUnticks].join(" "))

      // 8. Watchlist ListView: delete fold, wheel-drag uncullable overlay, offscreen-removal, and 16px right-edge scrollbar.
      for (var n = 1; n <= 12; n++) service.addSymbol("LONG" + n)
      quiet()
      rest(body)
      var list = body.watchlist
      list.setScrollY(0)
      rest(body)
      var multiRow = list.rowItem(multiSym)
      mouseClick(multiRow, 150, multiRow.height / 2, Qt.RightButton)
      tryVerify(function() { return !!body.rowMenu && body.rowMenuView.full })
      var menu = body.rowMenuView, menuX = menu.x
      var menuHeightBefore = menu.height
      // Its first close slides shut whole, as every later one does.
      keyClick(Qt.Key_Escape)
      wait(60)
      var shutsWhole = !body.rowMenu && menu.visible && !menu.full && menu.height === menuHeightBefore && menu.x === menuX
        && harness.findAll(menu, "rowMenuLine").length > 0
      tryVerify(function() { return !menu.visible })
      harness.check("A row menu's first close slides shut with its lines", shutsWhole, [menu.height, menuHeightBefore].join(" "))
      mouseClick(multiRow, 150, multiRow.height / 2, Qt.RightButton)
      tryVerify(function() { return !!body.rowMenu && menu.full })
      var lines = harness.findAll(menu, "rowMenuLine")
      click(menu, lines[lines.length - 1])
      var goesAtOnce = service.allSymbols.indexOf(multiSym) < 0 && !body.rowMenu && !!body.undoOffered
      service.undoRemoval(multiSym)
      rest(body)
      var secondSym = service.allSymbols.filter(function(s) { return s !== multiSym })[0]
      service.setMembership(secondSym, service.lists[1].name, true)
      var secondHeldIn = service.lists.filter(function(l) { return l.symbols.indexOf(secondSym) >= 0 }).map(function(l) { return l.name }).join()
      body.watchlist.select(multiSym)
      keyInWindow(Qt.Key_Delete)
      var keyToo = service.allSymbols.indexOf(multiSym) < 0
      body.watchlist.select(secondSym)
      keyInWindow(Qt.Key_Delete)
      var bothGone = service.allSymbols.indexOf(multiSym) < 0 && service.allSymbols.indexOf(secondSym) < 0
      keyInWindow(Qt.Key_Z, Qt.ControlModifier)
      var secondBack = service.lists.filter(function(l) { return l.symbols.indexOf(secondSym) >= 0 }).map(function(l) { return l.name }).join() === secondHeldIn
      var offersFirst = !!body.undoOffered && body.undoOffered.symbol === multiSym
      keyInWindow(Qt.Key_Z, Qt.ControlModifier)
      var firstBack = service.allSymbols.indexOf(multiSym) >= 0
      service.setMembership(secondSym, service.lists[1].name, false)
      harness.check("Remove everywhere and Delete act at once, and Ctrl+Z takes back multiple removals in order",
        goesAtOnce && keyToo && bothGone && secondBack && offersFirst && firstBack,
        [goesAtOnce, keyToo, bothGone, secondBack, offersFirst, firstBack].join(" "))
      // RTL locales mirror KeyboardPanel; Stonks opts out so text never overlaps and h/l keep chart direction.
      var bodyHost = body.parent
      bodyHost.LayoutMirroring.enabled = true
      bodyHost.LayoutMirroring.childrenInherit = true
      var rtlSafe = !body.LayoutMirroring.enabled && !harness.find(body, "changeText").LayoutMirroring.enabled
        && !pill.LayoutMirroring.enabled
      bodyHost.LayoutMirroring.enabled = false
      bodyHost.LayoutMirroring.childrenInherit = false
      harness.check("Stonks opts out of RTL LayoutMirroring on body and bar widget", rtlSafe)

      var extras = ["Income", "Growth", "Value"]
      extras.forEach(function(name) { service.createList(name) })
      service.switchList("")
      panel.open()
      tryVerify(function() { return pBody.surfaceOpen && pBody.watchlist.height >= 6 * pBody.rowPitch - pBody.rowGap })
      pBody.openListMenu()
      tryVerify(function() { return lm.full })
      var menuY = lm.y, menuHeight = lm.height
      var lmUnlit = !lm.cursorActive
      click(lm, "newListLine")
      var inPlace = lm.naming && lm.height === menuHeight && lm.y === menuY
      var nameField = null
      within(500, function() { nameField = harness.find(lm, "listNameField"); return !!nameField && nameField.activeFocus })
      nameField.text = "Income"
      keyClick(Qt.Key_Return)
      var saysTaken = within(1000, function() { return harness.texts(lm).indexOf("Income already exists") >= 0 && lm.height > menuHeight })
      click(lm, "namingCancel")
      var tookBack = within(1000, function() { return !lm.naming && lm.height === menuHeight && pBody.listMenuOpen })
      harness.check("The menu opens unlit, its bar turns into the name in place, a taken name says so below, and ✕ takes it back",
        lmUnlit && inPlace && saysTaken && tookBack, [lmUnlit, inPlace, saysTaken, tookBack, menuY, lm.y, menuHeight, lm.height].join(" "))
      pBody.closeListMenu()
      panel.close()
      extras.forEach(function(name) { service.deleteList(name) })
      rest(body)
      var foldDel = list.displayedSymbols[0]
      var belowSym = list.displayedSymbols[3]
      var incomingIdx = Math.ceil(Math.max(list.sightHeight, list.height) / list.rowPitch)
      var incomingSym = incomingIdx < list.displayedSymbols.length ? list.displayedSymbols[incomingIdx] : ""
      var belowStart = list.rowItem(belowSym) ? list.rowItem(belowSym).mapToItem(list, 0, 0).y : -1
      service.removeSymbol(foldDel)
      wait(40)
      var foldGhost = list.foldingRows[foldDel] || null
      var foldKeptData = !!foldGhost && !!foldGhost.quote && foldGhost.detail !== "Loading…" && !!foldGhost.geometry
      var belowMid = list.rowItem(belowSym) ? list.rowItem(belowSym).mapToItem(list, 0, 0).y : -1
      var glidedDuringFold = belowMid < belowStart - 2 && belowMid > belowStart - list.rowPitch + 1
      var incRow = incomingSym !== "" ? list.rowItem(incomingSym) : null
      var incomingGlided = !!incRow && incRow.shift > 1
      rest(body)
      service.undoRemoval(foldDel)
      within(1500, function() { return list.displayedSymbols.indexOf(foldDel) >= 0 })
      var pushed = list.rowItem(incomingSym)
      harness.check("Undo slides the last visible row out", !!pushed && pushed.shift < 0, incomingSym)
      rest(body)

      // Wheel-drag row 1 past viewport: lifted overlay stays drawn & parented outside delegate culling.
      var dragSym = list.displayedSymbols[1]
      mouseMove(list, 140, 1.5 * list.rowPitch)
      mousePress(list, 140, 1.5 * list.rowPitch)
      mouseMove(list, 140, 1.5 * list.rowPitch + 14)
      mouseMove(list, 140, 2.5 * list.rowPitch)
      within(1000, function() { return list.reorder.lifted === dragSym })
      for (var wn = 0; wn < 6; wn++) mouseWheel(list, 140, 2.5 * list.rowPitch, 0, -120)
      waitForRendering(body)
      var liftedItem = list.rowItem(dragSym)
      var liftedY = -999
      var pickedUp = !!liftedItem && within(500, function() { return liftedItem.parent.rise === 1 })
        && (list.look.retro ? liftedItem.y < 0 : liftedItem.parent.scale > 1)
      liftedY = liftedItem ? liftedItem.parent.mapToItem(list, 0, 0).y : -999
      var liftedStayedDrawn = pickedUp && liftedItem.overlay
        && liftedItem.visible && liftedItem.opacity === 1 && liftedY >= 0 && liftedY < list.height
      mouseRelease(list, 140, 2.5 * list.rowPitch)
      within(1500, function() { return list.reorder.lifted === "" && !list.settling })
      list.setScrollY(0)
      rest(body)

      // Offscreen removal: while scrolled down, removing row 0 keeps pointer + Delete aligned with the painted row, and Home flush at top.
      list.setScrollY(4 * list.rowPitch)
      rest(body)
      var offDel = list.displayedSymbols[0]
      service.removeSymbol(offDel)
      rest(body)
      mouseMove(list, 130, 0.5 * list.rowPitch)
      mouseMove(list, 150, 0.5 * list.rowPitch)
      var paintedTop = ""
      var liveAfter = list.rowItems()
      for (var k in liveAfter) {
        var r = liveAfter[k]
        if (!r || r.folding || !r.visible || r.parent === null) continue
        var ry = r.mapToItem(list, 0, 0).y
        if (0.5 * list.rowPitch >= ry && 0.5 * list.rowPitch < ry + list.rowPitch) { paintedTop = k; break }
      }
      var offscreenPtrOk = paintedTop !== "" && list.cursorRow === paintedTop
      // Press Delete targeting the painted row, then undo and press Home verifying flush top alignment.
      body.removeSelected()
      var deletedPainted = within(1500, function() { return service.allSymbols.indexOf(paintedTop) < 0 })
      service.undoRemoval(paintedTop)
      within(1500, function() { return service.allSymbols.indexOf(paintedTop) >= 0 })
      body.moveCursorTo(0)
      var homeFlush = within(1500, function() { return list.scrollY < 0.5 && list.cursorRow === list.displayedSymbols[0] })
      service.addSymbol(offDel)
      quiet()
      rest(body)

      // Drag survival when an earlier row disappears mid-drag: stays lifted and saves into the dropped slot.
      list.setScrollY(4 * list.rowPitch)
      rest(body)
      var dragSurvSym = list.displayedSymbols[6]
      var dragEarlySym = list.displayedSymbols[0]
      var dsItem = list.rowItem(dragSurvSym)
      var dsPos = dsItem ? dsItem.mapToItem(list, 140, dsItem.height / 2) : Qt.point(140, 2.5 * list.rowPitch)
      mouseMove(list, dsPos.x, dsPos.y)
      mousePress(list, dsPos.x, dsPos.y)
      mouseMove(list, dsPos.x, dsPos.y + 14)
      var dropY = Math.min(list.height - list.rowPitch, dsPos.y + list.rowPitch)
      mouseMove(list, dsPos.x, dropY)
      var dragLifted = within(1000, function() { return list.reorder.lifted === dragSurvSym })
      service.removeSymbol(dragEarlySym)
      wait(40)
      var stillLiftedBeforeDrop = dragLifted && list.reorder.lifted === dragSurvSym
      var dropSlot = list.reorder.slot
      mouseRelease(list, dsPos.x, dropY)
      var dragSurvivedRemoval = stillLiftedBeforeDrop && dropSlot > 5
        && within(1500, function() { return list.reorder.lifted === "" && !list.settling && service.symbols[dropSlot] === dragSurvSym })
      service.addSymbol(dragEarlySym)
      quiet()
      rest(body)

      // Scrolled sort glides rows and cancels cleanly on list switch.
      list.setScrollY(2 * list.rowPitch)
      rest(body)
      var featuredBefore = service.view.featured
      service.setOrder("symbol", false)
      // The first frame of a new order still shows the old one's rows, over
      // the top of the new.
      var leaving = Object.keys(list.foldingRows).map(function(s) { return list.foldingRows[s] })
      var oldStand = leaving.length > 0 && leaving.every(function(r) {
        var y = r.mapToItem(list, 0, 0).y
        return r.opacity === 1 && y > -list.rowPitch && y < list.height
      })
      var sortsToTop = list.scrollY === 0 && list.wholeInSight(0, 0)
      wait(30)
      var sortGliding = Object.keys(list.rowItems()).some(function(s) { var r = list.rowItem(s); return !!r && Math.abs(r.shift) > 0.5 })
      service.switchList("Tech")
      var switchFlat = within(1000, function() {
        return service.listName === "Tech"
          && Object.keys(list.rowItems()).every(function(s) { var r = list.rowItem(s); return !r || Math.abs(r.shift) < 0.5 })
      })
      service.switchList("")
      rest(body)
      // The prices that come after a sort leave the list where you scrolled it.
      list.setScrollY(4 * list.rowPitch)
      harness.time += 120
      service.refresh()
      quiet()
      rest(body)
      var refreshStays = list.scrollY === 4 * list.rowPitch
      harness.check("A new order is read from its first row, its old rows still there on the first frame, and later prices leave the scroll alone",
        oldStand && sortsToTop && refreshStays && service.view.featured === featuredBefore,
        [leaving.length, oldStand, sortsToTop, refreshStays, list.scrollY].join(" "))
      service.setOrder("manual", false)
      list.setScrollY(0)
      rest(body)

      // A notch of the wheel glides three rows, a second adds three to where
      // the list is headed, and a touchpad's rows keep to the fingers.
      mouseMove(list, 140, 1.5 * list.rowPitch)
      mouseWheel(list, 140, 1.5 * list.rowPitch, 0, -120)
      var onTheWay = list.scrollY < 3 * list.rowPitch && list.headedY === 3 * list.rowPitch
      mouseWheel(list, 140, 1.5 * list.rowPitch, 0, -120)
      var addsUp = list.headedY === Math.min(6 * list.rowPitch, list.maxScroll)
      var arrives = within(1000, function() { return !list.settling && list.scrollY === Math.min(6 * list.rowPitch, list.maxScroll) })
      list.setScrollY(0)
      list.wheelEvent(Qt.ScrollUpdate, -7, -20)
      harness.check("The wheel glides three rows a notch and adds up, and a touchpad moves the rows at once",
        onTheWay && addsUp && arrives && list.scrollY === 7 * list.touchpadFactor,
        [onTheWay, addsUp, arrives, list.scrollY].join(" "))
      list.setScrollY(0)
      rest(body)

      // The pointer's row goes out as it leaves, a key's stays, and with the
      // stock on show out of sight a key lights a row before it acts on one.
      mouseMove(list, 130, 2.5 * list.rowPitch)
      mouseMove(list, 150, 2.5 * list.rowPitch)
      var pointerLights = list.litRow === list.displayedSymbols[2]
      mouseMove(body, body.width / 2, list.y - Style.space(60))
      var letsGo = within(500, function() { return list.cursorSymbol === "" && !list.rowItem(list.displayedSymbols[2]).cursor })
      body.moveCursorTo(3)
      mouseMove(body, body.width / 2 + 9, list.y - Style.space(60))
      wait(30)
      var keyStays = list.litRow === list.displayedSymbols[3]
      service.feature(list.displayedSymbols[0])
      list.setScrollY(5 * list.rowPitch)
      var noneLit = within(500, function() { return list.litRow === "" })
      var held = service.allSymbols.length
      body.removeSelected()
      var lightsFirst = list.litRow === list.displayedSymbols[5] && service.allSymbols.length === held
      harness.check("Hover lets go as the pointer leaves, a key's row stays lit, and a key never removes a row that isn't lit",
        pointerLights && letsGo && keyStays && noneLit && lightsFirst,
        [pointerLights, letsGo, keyStays, noneLit, lightsFirst, list.litRow].join(" "))
      list.setScrollY(0)
      rest(body)

      // The count beside the list's name is the menu's, and a long name gives way to it.
      var countWords = harness.find(body, "listCount"), nameWords = harness.find(body, "listLabel")
      var countsAll = countWords.text === String(service.symbols.length)
      var longName = "A watchlist with a name far too long to stand whole on one line beside the order it is sorted in"
      service.renameList("Tech", longName)
      service.switchList(longName)
      var longFits = within(1000, function() { return nameWords.truncated && countWords.text === String(service.symbols.length) })
        && !countWords.truncated && countWords.x >= nameWords.x + nameWords.width
        && countWords.mapToItem(body, countWords.width, 0).x < harness.find(body, "listChevron").mapToItem(body, 0, 0).x
      harness.check("The list's count stands beside its name, and a long name gives way before it", countsAll && longFits,
        [countWords.text, service.symbols.length, nameWords.truncated].join(" "))
      service.renameList(longName, "Tech")
      service.switchList("")
      rest(body)

      // Scrollbar (`watchScroll`) MUST exist and stay flush right at 16px text size.
      var bar = harness.find(list, "watchScroll")
      var barRightOk = !!bar && bar.visible && Math.abs(bar.x - (list.width - bar.width)) < 0.5
      if (barRightOk && Style.fontBaseSize !== undefined) {
        var savedBase = Style.fontBaseSize
        Style.fontBaseSize = 16
        barRightOk = within(1500, function() { return bar.visible && Math.abs(bar.x - (list.width - bar.width)) < 0.5 })
        Style.fontBaseSize = savedBase
        within(1500, function() { return Style.fontBaseSize === savedBase })
      }
      harness.check("Watchlist ListView glides on delete/sort, cancels on switch, survives drag+offscreen removal/Delete/Home, and anchors 16px watchScroll flush right",
        foldKeptData && glidedDuringFold && incomingGlided && liftedStayedDrawn && offscreenPtrOk && deletedPainted && homeFlush
          && dragSurvivedRemoval && sortGliding && switchFlat && barRightOk,
        JSON.stringify({ foldKeptData: foldKeptData, belowStart: belowStart, belowMid: belowMid, glidedDuringFold: glidedDuringFold,
          incomingGlided: incomingGlided, liftedStayedDrawn: liftedStayedDrawn, offscreenPtrOk: offscreenPtrOk, deletedPainted: deletedPainted,
          homeFlush: homeFlush, dragSurvivedRemoval: dragSurvivedRemoval, sortGliding: sortGliding,
          switchFlat: switchFlat, barFound: !!bar, barRightOk: barRightOk }))

      // 9. Storage data safety: 0600 mode, unreadable JSON refusal, unheard external edit + broken JSON before flush, historical 1.0.0 & 1.4.6 files.
      service.setRange("1Y")
      var savedOk = landed()
      var mode = ""
      within(3000, function() { mode = sh('stat -c %a "$1"'); return mode === "600" })
      var cachePath = (Quickshell.env("XDG_CACHE_HOME") || Quickshell.env("HOME") + "/.cache") + "/grvc.stonks/quotes.json"
      var cacheMode = ""
      within(3000, function() { cacheMode = sh('stat -c %a "$3"', cachePath); return cacheMode === "600" })
      var goodText = harness.readFile(harness.listsPath)
      var brokenText = '{"symbols": ["AAPL",\n'
      sh('printf %s "$3" > "$1"', brokenText)
      var noticedBad = within(3000, function() { return service.listsUnreadable })
      service.setRange("1W")
      wait(600)
      var keptBroken = harness.readFile(harness.listsPath) === brokenText
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', goodText)
      var mended = within(3000, function() { return !service.listsUnreadable && service.range === "1Y" })

      // Unheard external valid edit right before flushSave preserves unknown keys + added symbol.
      within(3000, function() { return !service.saving })
      var baseText = harness.readFile(harness.listsPath)
      var ext = JSON.parse(baseText)
      ext.note = "external-key"
      ext.symbols = ext.symbols.concat(["GOOG"])
      service.persist({ range: "5Y" }, true)
      otherWriter.path = ""; otherWriter.path = harness.listsPath
      otherWriter.setText(JSON.stringify(ext, null, 2) + "\n")
      service.flushSave()
      var flushOk = within(5000, function() {
        if (service.saving) return false
        try { return JSON.parse(harness.readFile(harness.listsPath)).range === "5Y" } catch (e) { return false }
      }) && landed() && sh('stat -c %a "$1"') === "600"
      var afterFlush = JSON.parse(harness.readFile(harness.listsPath))
      // Unheard external broken JSON right before flushSave never gets overwritten.
      service.persist({ range: "1Y" }, true)
      otherWriter.path = ""; otherWriter.path = harness.listsPath
      otherWriter.setText("{broken")
      service.flushSave()
      var flushBrokenRefused = within(4000, function() { return service.listsUnreadable })
        && harness.readFile(harness.listsPath) === "{broken"
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', baseText)
      within(3000, function() { return !service.listsUnreadable && !service.saving })

      // Routine second cache write succeeds at 0600 without re-running privateCache.
      var cacheWrite2 = null
      service.files.writeAsync(cachePath, '{"version":1,"quotes":{}}\n', function(ok) { cacheWrite2 = ok })
      var cacheSecondOk = within(3000, function() { return cacheWrite2 === true }) && sh('stat -c %a "$3"', cachePath) === "600"

      // 0-byte quotes.json and 0-byte grvc.stonks.json boot cleanly (never throwing on empty ArrayBuffer) and persist edits at 0600.
      sh(': > "$1" && : > "$3"', cachePath)
      var emptySvc = restartService.createObject(restartHost)
      var emptyBootOk = within(4000, function() { return emptySvc.ready && emptySvc.seeded && !emptySvc.listsUnreadable && emptySvc.allSymbols.length > 0 })
      emptySvc.persist({ range: "5Y" }, false)
      var emptySaveOk = emptyBootOk && within(4000, function() {
        if (emptySvc.saving || emptySvc.saveFailed) return false
        try { return JSON.parse(harness.readFile(harness.listsPath)).range === "5Y" } catch (e) { return false }
      }) && sh('stat -c %a "$1"') === "600"
      emptySvc.destroy()
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', baseText)
      within(3000, function() { return !service.listsUnreadable && !service.saving })

      // A lists file kept as a dotfiles link saves through the link, mid-session on the live service and from a
      // fresh one: its target takes each change and is tightened to 0600, and the link stays a link.
      var siblingLists = harness.listsPath + ".target"
      sh('cp "$1" "$1.target" && chmod 644 "$1.target" && rm -f "$1" && ln -s "$1.target" "$1"', "")
      waitForRendering(body)
      var linkedRange = function() { try { return JSON.parse(harness.readFile(siblingLists)).range } catch (e) { return "" } }
      service.persist({ range: "1W" }, false)
      var liveLinkSaved = within(3000, function() { return !service.saving && !service.saveFailed && linkedRange() === "1W" })
        && sh('stat -c %a "$3"; test -L "$1" && echo link', siblingLists) === "600\nlink"
      var symSvc = restartService.createObject(restartHost)
      var symReady = within(4000, function() { return symSvc.ready && symSvc.range === "1W" })
      symSvc.persist({ range: "5Y" }, false)
      var listsLinkSaved = liveLinkSaved && symReady
        && within(3000, function() { return !symSvc.saving && !symSvc.saveFailed && linkedRange() === "5Y" })
        && within(3000, function() { return service.range === "5Y" && !service.saving })
        && sh('stat -c %a "$3"; test -L "$1" && echo link', siblingLists) === "600\nlink"
      symSvc.destroy()
      sh('rm -f "$1" && mv "$1.target" "$1"', "")
      within(3000, function() { return !service.listsUnreadable && !service.saving })
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', baseText)
      within(3000, function() { return !service.listsUnreadable && !service.saving })

      // Historical data files (1.0.0.json & 1.4.6.json) read whole through a fresh Service.
      var histFiles = harness.env("STONKS_DATA_FILES").trim().split(/\s+/).filter(Boolean)
      var histOk = histFiles.length >= 2
      for (var hf = 0; hf < histFiles.length; hf++) {
        var raw = harness.readFile(histFiles[hf])
        sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', raw)
        var fresh = restartService.createObject(restartHost)
        var readFresh = within(4000, function() { return fresh.ready && !fresh.listsUnreadable && fresh.allSymbols.length > 0 })
        if (!readFresh) histOk = false
        fresh.destroy()
      }
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', baseText)
      within(3000, function() { return !service.listsUnreadable && !service.saving })
      harness.check("Storage enforces 0600, handles 0-byte files, refuses unreadable JSON, saves through a dotfiles link, preserves unheard valid/broken edits on flush, and reads 1.0.0 & 1.4.6 files",
        savedOk && mode === "600" && cacheMode === "600" && cacheSecondOk && emptyBootOk && emptySaveOk
          && listsLinkSaved && noticedBad && keptBroken && mended && flushOk
          && afterFlush.note === "external-key" && afterFlush.symbols.indexOf("GOOG") >= 0
          && flushBrokenRefused && histOk,
        JSON.stringify({ savedOk: savedOk, mode: mode, cacheMode: cacheMode, cacheSecondOk: cacheSecondOk,
          emptyBootOk: emptyBootOk, emptySaveOk: emptySaveOk,
          liveLinkSaved: liveLinkSaved, listsLinkSaved: listsLinkSaved,
          noticedBad: noticedBad, keptBroken: keptBroken, mended: mended,
          flushOk: flushOk, note: afterFlush.note || "", flushBrokenRefused: flushBrokenRefused, histOk: histOk }))

      // 11. 480 px warning row, header, and bar tooltip + live unload teardown safety.
      var unloadHost = Qt.createQmlObject('import QtQuick; Item { width: 480; height: 800 }', pillWindow.contentItem)
      var unloadPillComp = Qt.createComponent("plugin/BarWidget.qml")
      var unloadBodyComp = Qt.createComponent("plugin/StonksBody.qml")
      var uPill = unloadPillComp.createObject(unloadHost, { bar: barApi, moduleName: "grvc.stonks" })
      var uBody = unloadBodyComp.createObject(unloadHost, { width: 480, height: 790, service: service, switchesPanels: true, surfaceOpen: true, onScreen: true })
      wait(50)
      var warnSym = service.featuredSymbol
      var origOwed = service.owed
      var origQuotes = service.quotes
      var origQuote = origQuotes[warnSym]
      if (warnSym && origQuote) {
        var longQuotes = Object.assign({}, origQuotes)
        longQuotes[warnSym] = Object.assign({}, origQuote, {
          name: "NVIDIA Corporation Common Shares",
          marketTime: service.now - 300
        })
        service.quotes = longQuotes
        var nextOwed = Object.assign({}, origOwed)
        nextOwed[warnSym] = service.now - 120
        service.owed = nextOwed
        waitForRendering(uBody)
        var warnRow = uBody.watchlist ? uBody.watchlist.rowItem(warnSym) : null
        var warnDetail = warnRow ? harness.find(warnRow, "rowDetail") : null
        var warnDetailText = warnDetail ? String(warnDetail.text) : ""
        var pillBtn = harness.find(pill, "pillButton")
        var pillTip = pillBtn ? String(pillBtn.tooltipText) : ""
        var rowKeepsTime = warnDetailText.indexOf("! ") === 0
          && warnDetailText.indexOf(" · ") > 2
          && !/(?:\u2026|\.\.\.)$/.test(warnDetailText)
        var headerExplainsLate = uBody.headerLine.trouble === true
          && uBody.headerLine.forms[0] === "Prices late · Retrying"
        var pillExplainsRetry = pillTip.indexOf("Retrying now.") >= 0
        harness.check("At 480 px an overdue row keeps its timestamp whole after '! Name… · ', the header says 'Prices late · Retrying', and the bar hover ends with 'Retrying now.'",
          rowKeepsTime && headerExplainsLate && pillExplainsRetry,
          JSON.stringify({ detail: warnDetailText, header: uBody.headerLine.forms, tooltip: pillTip }))
        service.quotes = origQuotes
        service.owed = origOwed
      }
      uBody.service = null
      var released = service.openSurfaces.indexOf(uBody) < 0 && service.drawing.indexOf(uBody) < 0
      uPill.bar = null
      uBody.destroy()
      uPill.destroy()
      wait(50)
      unloadHost.destroy()
      harness.check("Unloading the plugin releases the chart and pending quotes", released)

      // 10. 154-stock real priced list: all 154 quotes land, ListView virtualizes delegates across scroll, and refresh stays batched.
      var reqBefore154 = harness.mockHttp.requests.length
      var big = []
      for (var b = 1; b <= 154; b++) big.push("TALL" + b)
      service.save(function(cur) { return Settings.withValues(cur, { symbols: big, lists: [], list: "", featured: "TALL1" }) })
      var all154Priced = within(15000, function() {
        return service.allSymbols.length === 154 && list.displayedSymbols.length === 154
          && big.every(function(s) { return !!service.quotes[s] })
      })
      quiet()
      rest(body)
      var delegatesInitial = Object.keys(list.rowItems()).length
      var reqsFor154 = harness.mockHttp.requests.slice(reqBefore154)
      var sparkReqs = reqsFor154.filter(function(r) { return r.indexOf("spark ") === 0 }).length
      var chartReqs = reqsFor154.filter(function(r) { return r.indexOf("chart ") === 0 }).length
      // Reopened, the window shows the row of the stock on its chart, and a drag
      // that ends part-way along the list settles on whole rows.
      service.feature("TALL120")
      app.close()
      within(1000, function() { return !body.surfaceOpen })
      list.setScrollY(0)
      plugin.windowHost.open("{}")
      var reopenedAt = within(3000, function() { return body.surfaceOpen && list.wholeInSight(119, list.headedY) && list.cursorRow === "TALL120" })
      list.setScrollY(100 * list.rowPitch + 15)
      list.reorder.settled("TALL103", 102)
      var aligned = within(1500, function() { return !list.settling && Math.abs(list.scrollY % list.rowPitch) < 0.5 }) && list.wholeInSight(102, list.scrollY)
      harness.check("The window reopens on its stock's row, and rows settle whole after a drag", reopenedAt && aligned,
        [reopenedAt, list.cursorRow, list.scrollY / list.rowPitch, aligned].join(" "))
      // Scroll halfway through the 154-stock list and verify delegate count stays bounded.
      list.setScrollY(60 * list.rowPitch)
      waitForRendering(body)
      var delegatesScrolled = Object.keys(list.rowItems()).length
      // Advance clock and trigger a refresh: stays batched in <=16 spark requests, never 154 single charts.
      var reqBeforeRefresh = harness.mockHttp.requests.length
      harness.time += 120
      service.tick()
      service.refresh()
      quiet()
      var refreshReqs = harness.mockHttp.requests.slice(reqBeforeRefresh)
      var refreshSparks = refreshReqs.filter(function(r) { return r.indexOf("spark ") === 0 }).length
      var refreshCharts = refreshReqs.filter(function(r) { return r.indexOf("chart ") === 0 }).length
      harness.check("154-stock priced list loads all 154 quotes, virtualizes delegates across scroll (<=28), and batches initial + refresh requests",
        all154Priced && delegatesInitial > 0 && delegatesInitial <= 28 && delegatesScrolled <= 28
          && sparkReqs >= 1 && sparkReqs <= 16 && chartReqs <= 4 && refreshSparks >= 1 && refreshSparks <= 16 && refreshCharts < 40,
        JSON.stringify({ all154Priced: all154Priced, pricedCount: Object.keys(service.quotes).length,
          delegatesInitial: delegatesInitial, delegatesScrolled: delegatesScrolled,
          sparkReqs: sparkReqs, chartReqs: chartReqs, refreshSparks: refreshSparks, refreshCharts: refreshCharts }))

      plugin.windowHost.app.close()
      harness.finish()
    }
  }
}
