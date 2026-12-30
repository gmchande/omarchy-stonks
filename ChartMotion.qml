import QtQuick
import qs.Commons
import "Chart.js" as Chart
import "History.js" as History
import "Quote.js" as Quote
import "ChartPaint.js" as ChartPaint
import "Layout.js" as Layout
// The chart a surface shows, the moment it shows (the scrub, and the replay
// that drives it), and how a change of chart moves: another stock's or
// another range's bends out of the one before (`morph`), and what else
// changes with a stock arrives on the same beat (`arrival`); any other change
// draws in from the first trade. It decides once per change of the view the
// surface holds, whoever made it, and draws nothing itself.
Item {
  id: root

  property var view: null
  property bool surfaceOpen: false
  // Retro snaps the day's moment to five minutes.
  property bool retro: false
  property var calendars: null

  // The view's chart once it can be drawn, until then the one already on
  // screen. A binding, so no reader sees it out of step with the view. `held`
  // changes only with a view that brings a chart, and is read only while the
  // view has none, so the order the handler and this binding run in can't
  // matter.
  readonly property var chart: view && view.chart ? view.chart : held
  property var held: null
  readonly property bool loading: !chart || !view || chart.symbol !== view.featured || chart.range !== view.range
  // The held chart dims once the next is a quarter of a second on its way, so
  // one that comes sooner changes nothing, and lifts as it lands. Another chart
  // asked for while the dim lifts goes back to it at once.
  property real dimmed: 0
  onLoadingChanged: {
    if (!loading) {
      slowTimer.stop()
      dimTo(0)
    } else if (dimmed > 0) dimTo(1)
    else if (surfaceOpen) slowTimer.restart()
  }
  function dimTo(target) {
    dimAnim.stop()
    if (dimmed === target) return
    dimAnim.from = dimmed
    dimAnim.to = target
    dimAnim.start()
  }
  Timer {
    id: slowTimer
    interval: 250
    onTriggered: if (root.loading) root.dimTo(1)
  }
  NumberAnimation {
    id: dimAnim
    target: root
    property: "dimmed"
    duration: Layout.duration(Style, 160)
    easing.type: Easing.Bezier
    easing.bezierCurve: Layout.curve(Style)
  }

  readonly property bool historyActive: !!chart && chart.range !== "1D"
  readonly property var history: chart ? chart.history : null
  readonly property bool historyShown: historyActive && !!history
  readonly property var quote: chart ? chart.quote : null
  readonly property var day: chart ? chart.day : null
  // Where the day has a newer trade than the quote's own, for the line under
  // the price.
  readonly property var latest: chart ? chart.latest : null
  // A range whose first fetch failed shows the day.
  readonly property var geometry: geometryOf(chart)
  function geometryOf(c) {
    return Chart.heroGeometry(c, calendars, room)
  }
  // The shares of the chart's height kept clear of its line
  // (`Layout.chartRoom`).
  property var room: null
  // Scrubbing and replay keep from the first trade to the last: while the day
  // runs, its axis runs past them, through hours with no price to read.
  readonly property int scrubStart: day && day.points.length ? day.points[0].t : 0
  readonly property int scrubEnd: day && Quote.lastTradeTime(day) !== null ? Quote.lastTradeTime(day) : 0

  // 0 for now.
  property int scrubT: 0
  // The chart's high or low while a scrub stands on it ("high", "low"): by the
  // pointer, or as a step reaches a bar whose place it takes.
  property string pointed: ""
  readonly property string caught: {
    var ends = scrubT && geometry && geometry.ends || null
    if (!ends) return ""
    var on = function(end) { return ends[end].t === scrubT && (end === pointed || (!pointed && ends[end].taken)) }
    return on("high") ? "high" : on("low") ? "low" : ""
  }
  readonly property var caughtEnd: caught ? geometry.ends[caught] : null
  // Retro's day moves in five minutes, but a scrub held at either end reads
  // that trade, so a lone trade or the newest isn't swapped for the one before.
  readonly property int scrubShown: historyActive || !retro || !scrubT || caught || scrubT === scrubStart || scrubT === scrubEnd ? scrubT
    : Math.max(scrubStart, Math.min(scrubEnd, Math.round(scrubT / 300) * 300))
  readonly property real scrubX: caughtEnd ? caughtEnd.x : historyShown && scrubShown ? History.historyFraction(history, scrubShown)
    : (!historyActive && day && scrubShown ? Chart.fractionAtTime(day, scrubShown) : -1)
  // The painters sweep the draw-in from the first trade to the newest, so a
  // day partly gone takes its whole time too.
  property real reveal: 1
  // Two clocks, both even in time (0 to 1): the shape clock (`beat` / `morph`)
  // bends the line or sweeps retro's wave on switches and same-chart refreshes
  // alike; the switch clock (`switchBeat` / `switchMorph`) drives only what
  // crosses when the stock or range changes (`arrival`, `crossing`, range
  // marks, and `drawingIn`'s landing hold), so a refresh never sends the
  // animal back or blinks the marks.
  property var morphFrom: null
  property int bendRev: 0
  property bool refreshBend: false
  property real beat: 1
  readonly property real morph: 1 - Math.pow(1 - beat, 3)
  property real switchBeat: 1
  readonly property real switchMorph: 1 - Math.pow(1 - switchBeat, 3)
  property bool stockSwitch: false
  readonly property real arrival: stockSwitch ? switchMorph : 1
  // Smooth eases on OutCubic, retro steps evenly in time: drives the header
  // animal across both stock switches and range switches.
  readonly property real crossing: switchBeat < 1 ? (retro ? switchBeat : switchMorph) : 1
  readonly property real switchProgress: switchMorph
  property real replayPosition: 0
  readonly property bool replayRunning: replayAnim.running
  // What plays alongside keeps to it, and to its InOutSine. The reader asks
  // for a replay, as they would press play, so it plays its 2 s even with the
  // shell's animations off.
  readonly property int replayDuration: 2000
  // Said before its first frame, so what plays alongside starts with it.
  signal replayStarted(real from, real to)
  // Stopped, or held by a closing surface; one that runs to its end says
  // nothing.
  signal replayCut()
  // The painters draw in behind it in the plot's terms, retro's whole columns
  // included.
  readonly property real replayX: replayRunning && scrubX >= 0 ? scrubX : -1

  // Each change of the view is compared with this once: another stock's
  // chart, or another range's, bends out of the one on screen by fraction;
  // new data for the same chart bends by trade time from what is on screen;
  // one asked for and not ready keeps the chart on screen whole and still.
  property var seen: null
  onViewChanged: {
    var before = seen
    seen = view
    var last = held
    var next = view && view.chart ? view.chart : held
    held = next
    if (!before) return
    var moved = chartKeyOf(next) !== chartKeyOf(last)
    var refreshed = !moved && next !== last
    var asked = view.featured !== before.featured || view.range !== before.range
    // A replay and a scrub belong to the chart they started on, and to data
    // that still holds their moment.
    if (moved || asked || (refreshed && scrubT && !covers(next, scrubT))) clearScrub()
    var stock = moved && !!last && !!next && last.symbol !== next.symbol
    if (moved && !!last && !!next && (stock || last.range !== next.range || last.failed !== next.failed)) {
      if (shows) startSwitch(geometryOf(last), geometryOf(next), stock)
      else finish()
    } else if (moved) {
      if (shows) drawIn()
      else finish()
    } else if (refreshed && !!last && !!next) {
      if (shows && !scrubT && !replayRunning) startRefresh(geometryOf(last), geometryOf(next))
      else if (!shows) finish()
    } else if (asked) {
      if (!morphAnim.running) {
        drawInAnim.stop()
        reveal = 1
      }
      if (loading && dimmed === 0 && surfaceOpen) slowTimer.restart()
    }
  }

  // With the day standing in for a failed range, a retry that lands is a
  // change.
  function chartKeyOf(chart) {
    return chart ? chart.symbol + "|" + chart.range + (chart.failed ? "|failed" : "") : ""
  }

  // A refresh that brings a range's new history, or the day's next session,
  // may not hold `t`.
  function covers(chart, t) {
    if (chart.history) return History.historyFraction(chart.history, t) >= 0
    return !!chart.day && Chart.fractionAtTime(chart.day, t) >= 0
  }

  // A chart held while the next loads takes no scrub and no replay; a closing
  // surface takes no scrub. `end` is the high or low the pointer is on.
  function scrubTo(fraction, end) {
    if (loading || !surfaceOpen) return
    // A scrub reads the chart it lands on.
    if (morphAnim.running || switchAnim.running) endBend()
    pointed = end && geometry && geometry.ends ? end : ""
    if (pointed) {
      scrubT = geometry.ends[pointed].t
      return
    }
    if (historyActive) {
      if (!historyShown) return
      var bar = History.historyBarAt(history, fraction)
      scrubT = bar ? bar.t : 0
      return
    }
    if (!day || !scrubEnd) return
    var t = Chart.timeAtFraction(day, fraction)
    scrubT = Math.max(scrubStart, Math.min(t, scrubEnd))
  }

  // A step on a range is one bar.
  function nudgeScrub(steps) {
    if (loading) return
    // A scrub reads the chart it lands on.
    if (morphAnim.running || switchAnim.running) endBend()
    if (historyActive) {
      var drawn = historyShown ? history.bars.length : 0
      if (drawn < 2) return
      var fraction = scrubT ? History.historyFraction(history, scrubT) : 1
      scrubTo(fraction + steps / (drawn - 1))
      return
    }
    if (!day || !scrubEnd) return
    pointed = ""
    scrubT = Math.max(scrubStart, Chart.stepTime(day, scrubT || scrubEnd, steps, scrubEnd))
  }

  function clearScrub() {
    stopReplay()
    pointed = ""
    scrubT = 0
  }

  readonly property bool drawingIn: drawInAnim.running || switchAnim.running
  function drawIn() {
    endBend()
    drawInAnim.restart()
  }

  // `stock`: another stock, whose figures arrive with it; another range
  // keeps the price still. Smooth bends only between charts with a trade
  // each: else the new one draws in from its first trade, on the same beat.
  function startSwitch(from, to, stock) {
    drawInAnim.stop()
    reveal = 1
    morphAnim.stop()
    switchAnim.stop()
    if (Layout.duration(Style, Layout.SWITCH_MS) <= 0) {
      endBend()
      return
    }
    stockSwitch = stock
    refreshBend = false
    var bends = retro || (!!ChartPaint.span(from) && !!ChartPaint.span(to))
    morphFrom = bends ? from : null
    bendRev++
    switchBeat = 0
    beat = bends ? 0 : 1
    switchAnim.start()
    if (bends) morphAnim.start()
    else drawInAnim.start()
  }

  // New data for the chart on screen: bends by trade time on the shape clock
  // alone, re-anchoring from the frame on screen if another bend is running.
  function startRefresh(from, to) {
    if (Layout.duration(Style, Layout.SWITCH_MS) <= 0) {
      endShape()
      return
    }
    if (Chart.sameGeometry(from, to, 5e-4)) return
    if (retro && !morphAnim.running && Chart.sameScale(from, to)) return
    var bends = retro || (!!ChartPaint.span(from) && !!ChartPaint.span(to))
    if (!bends) {
      endShape()
      if (!!ChartPaint.span(to) && !ChartPaint.span(from)) drawInAnim.restart()
      return
    }
    drawInAnim.stop()
    reveal = 1
    morphAnim.stop()
    refreshBend = true
    morphFrom = from
    bendRev++
    beat = 0
    morphAnim.start()
  }

  // What moves is shown at its end at once: for a surface no screen shows,
  // and as the shell's animations are turned off.
  property bool onScreen: true
  readonly property bool shows: surfaceOpen && onScreen
  function finish() {
    if (morphAnim.running || switchAnim.running) endBend()
    if (drawInAnim.running) {
      drawInAnim.stop()
      reveal = 1
    }
  }
  // Judged a turn later, once a close has said so too.
  onOnScreenChanged: if (!onScreen) Qt.callLater(function() { if (!root.onScreen && root.surfaceOpen) root.finish() })
  Connections {
    target: Style
    ignoreUnknownSignals: true
    function onReduceMotionChanged() { if (Style.reduceMotion) root.finish() }
  }

  function endShape() {
    morphAnim.stop()
    beat = 1
    morphFrom = null
    refreshBend = false
  }

  function endSwitch() {
    switchAnim.stop()
    switchBeat = 1
    stockSwitch = false
  }

  function endBend() {
    endShape()
    endSwitch()
  }

  // While the chart asked for is on its way, the one on screen stays whole and
  // the new one draws in when it lands; the open is what the dim counts from.
  function revealChart() {
    drawInAnim.stop()
    reveal = 1
    if (!loading) drawIn()
    else slowTimer.restart()
  }

  // A scrub that drives itself, the chart drawing in behind it, so the header,
  // the price and the animal follow it: by time on the day, and by bar on a
  // range.
  function replay() {
    if (loading) return
    stopReplay()
    drawInAnim.stop()
    endBend()
    reveal = 1
    if (historyActive ? !historyShown || history.bars.length < 2 : !geometry || !scrubEnd) return
    replayAnim.from = historyActive ? 0 : Chart.fractionAtTime(day, scrubStart)
    replayAnim.to = historyActive ? 1 : Chart.fractionAtTime(day, scrubEnd)
    // Its first moment at once, before the animation's first step.
    scrubTo(replayAnim.from)
    replayStarted(replayAnim.from, replayAnim.to)
    replayAnim.start()
  }

  function stopReplay() {
    if (!replayAnim.running) return
    replayAnim.stop()
    replayCut()
  }

  // A closing surface stops what moves where it is: a replay keeps what it had
  // drawn, a draw-in what it had revealed, a bend where it was, the dim where
  // it was.
  function freeze() {
    if (replayAnim.running) {
      replayAnim.pause()
      replayCut()
    }
    drawInAnim.stop()
    morphAnim.stop()
    switchAnim.stop()
    slowTimer.stop()
    dimAnim.stop()
  }

  // Before an open's first frame.
  function reset() {
    stopReplay()
    endBend()
    reveal = 1
    scrubT = 0
    dimmed = 0
  }

  // A draw-in travels: OutCubic, as Omarchy's own travel does, so the last
  // frames still move and the live dot comes as the line ends. Ends once the
  // sweep is within half a pixel of the far edge, avoiding identical tail frames.
  NumberAnimation {
    id: drawInAnim
    target: root
    property: "reveal"
    from: 0
    to: 1
    duration: Layout.duration(Style, 320)
    easing.type: Easing.OutCubic
  }
  onRevealChanged: if (drawInAnim.running && 1 - reveal < 0.001) {
    drawInAnim.stop()
    reveal = 1
  }

  NumberAnimation {
    id: morphAnim
    target: root
    property: "beat"
    to: 1
    duration: Layout.duration(Style, Layout.SWITCH_MS)
    onFinished: root.endShape()
  }

  NumberAnimation {
    id: switchAnim
    target: root
    property: "switchBeat"
    to: 1
    duration: Layout.duration(Style, Layout.SWITCH_MS)
    onFinished: root.endSwitch()
  }

  NumberAnimation {
    id: replayAnim
    target: root
    property: "replayPosition"
    duration: root.replayDuration
    easing.type: Easing.InOutSine
    onFinished: root.scrubT = 0
  }
  onReplayPositionChanged: if (replayAnim.running) scrubTo(replayPosition)
}
