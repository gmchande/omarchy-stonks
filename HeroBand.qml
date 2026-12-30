pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import "Chart.js" as Chart
import "Figures.js" as Figures
import "Layout.js" as Layout
import qs.Commons as Commons
// The hero, the chart, the range row, and the info block.
// Each keeps its height for every symbol, range and look, so the list below
// never moves.
Item {
  id: root

  property var freshness: null
  property Look look
  property string changeMode: "pct"
  property bool scrubbing: false
  property bool live: false
  // Closing: what moves stops where it is.
  property bool still: false
  // A screen shows the surface: out of sight, a tick, a range or the bell
  // changes what they change at once.
  property bool seen: true
  // The chart on show waits for the next: its live mark holds still with it.
  property bool held: false
  // Once the next chart is a while on its way, the held one dims under a line
  // naming what's coming (`ChartMotion.dimmed`): a veil of the ground over each
  // piece, to 0.6, as if each faded to 0.4 with no layer to flatten first.
  property real dimmed: 0
  // On the chart: while the next one is on its way, over the dimmed one,
  // what's coming; with no price at all, why none comes.
  property string waitingText: ""
  readonly property color veil: Util.alpha(look.ground, 0.6 * dimmed)
  // A new one ripples the live dot, and blinks retro's cap.
  readonly property string newestPrice: root.day && root.day.points && root.day.points.length
    ? String(root.day.points[root.day.points.length - 1].p) : ""
  property string symbol: ""
  property var view: null
  property var quote: null
  property var calendars: null
  property var day: null
  property var latest: null
  property var geometry: null
  property real scrubX: -1
  // The draw-in's share of the ink, and a replay's place (-1 without one).
  property real reveal: 1
  property real replayX: -1
  // The chart the one on show bends out of, how far on OutCubic, and how
  // far in time, which retro's wave takes (`ChartMotion`).
  property var morphFrom: null
  property real morph: 1
  property real beat: 1
  property int bendRev: 0
  property bool refreshing: false
  property real switchProgress: 1
  // While another stock arrives (`ChartMotion.arrival`), its figures roll
  // no digits (`Hero`).
  property real arrival: 1
  required property int chartHeight
  property string readout: ""
  property bool bright: false
  property bool offersRetry: false
  signal retryRequested()
  property bool replayRunning: false
  property var rangeOptions: []
  property string range: "1D"
  // The chart's high and low (`ChartMarks`), and the figures under it
  // (`InfoTable`).
  property var endMarks: null
  property var figureColumns: []
  readonly property bool roomy: infoBlock.roomy
  readonly property int plotHeight: plot.height
  readonly property int markBand: chartMarks.topBand
  property string baselineText: ""
  // The clock, by which the hero's overnight trade is old.
  property int now: 0
  // Whether the hero's change is the day's, which a click cycles.
  property bool changeCycles: true
  readonly property alias chartItem: heroChart
  readonly property var chart: chartLoader.item
  readonly property bool inked: !!chart && chart.inkPainted
  // A replay's sound and retro wipe read the grid on demand, never eagerly in
  // smooth mode on geometry changes.
  function pixelGridNow() {
    return chart && chart.grid ? chart.grid : Chart.retroGrid(root.geometry, plot.width, plot.height, 5, 1)
  }
  // The retro column a place on the chart stands in, which a scrub's chime
  // strikes.
  function pixelColumnAt(fraction) {
    return chart && chart.grid ? chart.columnAt(fraction) : Chart.retroColumn(pixelGridNow(), fraction)
  }

  // The hero's change or the rows' unit, clicked: the unit steps.
  signal changeClicked()
  signal scrubRequested(real fraction)
  signal scrubCleared()
  signal snapToNow()
  signal rangeRequested(string range)

  function settle() {
    heroItem.settle()
    rangeRow.settle()
    infoBlock.settle()
    if (chart && !chart.grid) chart.settle()
  }

  // The last price a live mark played for, so a change of look doesn't play it again.
  property string playedFor: ""

  // The market opened: the live dot blooms on the bell's beat.
  function opened() {
    if (!root.seen) return
    if (chart) chart.bloom()
  }

  // Layout fits the gaps and chart around the three fixed blocks.
  required property int bandGap
  property bool compact: false

  implicitHeight: band.implicitHeight
  // Summed from its parts, so the body can size the chart without reading it.
  readonly property int blockHeight: heroItem.height + rangeRow.height + infoBlock.height
  implicitWidth: parent ? parent.width : 0
  height: implicitHeight
  width: parent ? parent.width : implicitWidth

  Column {
    id: band
    width: parent.width
    spacing: root.bandGap

    Hero {
      id: heroItem
      priceSize: Style.font.displayLarge * (root.compact ? 1 : 2)
      readout: root.readout
      bright: root.bright
      offersRetry: root.offersRetry
      onRetryRequested: root.retryRequested()
      objectName: "hero"
      width: parent.width
      calendars: root.calendars
      symbol: root.symbol
      view: root.view
      quote: root.quote
      day: root.day
      latest: root.latest
      freshness: root.freshness
      look: root.look
      changeMode: root.changeMode
      scrubbing: root.scrubbing
      now: root.now
      baselineText: root.baselineText
      changeCycles: root.changeCycles
      still: root.still
      seen: root.seen
      arrival: root.arrival
      onChangeClicked: root.changeClicked()

      Rectangle {
        anchors.fill: parent
        anchors.topMargin: heroItem.overlineHeight
        visible: root.dimmed > 0
        color: root.veil
      }
    }

    Item {
      id: heroChart
      objectName: "heroChart"
      width: parent.width
      height: root.chartHeight

      // Full width: peak and trough callouts sit above and below the curve.
      Item {
        id: plot
        objectName: "chartPlot"
        y: chartMarks.topBand
        width: parent.width
        height: Math.max(1, parent.height - y)

        Loader {
          id: chartLoader
          anchors.fill: parent
          sourceComponent: root.look.retro ? retroChart : smoothChart
        }
        Component {
          id: smoothChart
          SmoothChart {
            objectName: "smoothChart"
            plotInset: Layout.PLOT_INSET * weight
            geometry: root.geometry
            up: root.view ? root.view.dayUp : true
            upColor: root.look.upColor
            downColor: root.look.downColor
            baselineColor: root.look.dimmer
            hairlineColor: root.look.foreground
            ground: root.look.ground
            scrubX: root.scrubX
            reveal: root.reveal
            replayX: root.replayX
            morphFrom: root.morphFrom
            morph: root.morph
            bendRev: root.bendRev
            refreshing: root.refreshing
            switchProgress: root.switchProgress
            live: root.live
            newestPrice: root.newestPrice
            initialPlayedFor: root.playedFor
            onPlayed: function(price) { root.playedFor = price }
            surfaceOpen: !root.still
            seen: root.seen
            still: root.still || root.held
          }
        }
        Component {
          id: retroChart
          RetroChart {
            objectName: "retroChart"
            geometry: root.geometry
            upColor: root.look.upColor
            downColor: root.look.downColor
            up: root.view ? root.view.dayUp : true
            baselineColor: root.look.dimmer
            glow: true
            fullSession: true
            live: root.live
            newestPrice: root.newestPrice
            initialPlayedFor: root.playedFor
            onPlayed: function(price) { root.playedFor = price }
            surfaceOpen: !root.still
            seen: root.seen
            still: root.still || root.held
            hairlineColor: root.look.foreground
            ghostColor: root.look.ghost
            ground: root.look.ground
            scrubX: root.scrubX
            reveal: root.reveal
            replayX: root.replayX
            morphFrom: root.morphFrom
            morph: root.beat
            bendRev: root.bendRev
            refreshing: root.refreshing
            switchProgress: root.switchProgress
          }
        }
        VolumeLane {
          objectName: "volumeLane"
          anchors.fill: parent
          chart: root.chart
          geometry: root.geometry
          morphFrom: root.morphFrom
          morph: root.morph
          beat: root.beat
          bendRev: root.bendRev
          scrubX: root.scrubX
          look: root.look
        }
      }

      ChartMarks {
        id: chartMarks
        objectName: "chartMarks"
        anchors.fill: parent
        chart: root.chart
        plotItem: plot
        geometry: root.geometry
        morphFrom: root.morphFrom
        morph: root.morph
        beat: root.beat
        bendRev: root.bendRev
        marks: root.endMarks
        look: root.look
      }

      // The chart that lands draws in at full ink.
      Rectangle {
        anchors.fill: parent
        visible: root.held && root.dimmed > 0
        color: root.veil
      }

      StonksText {
        anchors.centerIn: plot
        width: Math.min(implicitWidth, plot.width)
        visible: root.waitingText !== "" && (!root.held || root.dimmed > 0)
        opacity: root.held ? root.dimmed : 1
        text: root.waitingText
        color: root.look.foreground
        font.family: root.look.fontFamily
        font.pixelSize: Style.font.body
        horizontalAlignment: Text.AlignHCenter
        wrapMode: Text.Wrap
      }

      // A day with one bar or none says so on a patch of the ground, which
      // stops the dashed baseline short of it: a lone dot or an empty chart
      // reads as broken. Beside a lone trade it stands in the other half.
      Rectangle {
        objectName: "dayNote"
        readonly property string text: root.geometry && root.geometry.day ? Figures.dayNote(root.day, root.now, root.calendars) : ""
        readonly property real tradeX: root.geometry && root.geometry.points.length === 1 ? root.geometry.points[0].x : -1
        x: (tradeX < 0 ? plot.width / 2 : tradeX > 0.5 ? plot.width / 4 : plot.width * 3 / 4) - width / 2
        anchors.verticalCenter: parent.verticalCenter
        width: Math.min(plot.width / (tradeX < 0 ? 1 : 2), dayNoteText.implicitWidth + Style.space(16))
        height: dayNoteText.implicitHeight
        visible: text !== "" && !(root.held && root.dimmed > 0)
        color: root.look.ground

        StonksText {
          id: dayNoteText
          anchors.centerIn: parent
          width: Math.min(implicitWidth, parent.width)
          text: parent.text
          color: root.look.dim
          font.family: root.look.fontFamily
          font.pixelSize: Style.font.bodySmall
          elide: Text.ElideRight
        }
      }

      MouseArea {
        anchors.fill: plot
        hoverEnabled: true
        // Read where the chart is drawn, so the right edge reaches the last
        // trade.
        onPositionChanged: function(mouse) {
          if (!root.replayRunning && root.chart) root.scrubRequested(root.chart.fractionAt(mouse.x))
        }
        onExited: if (!root.replayRunning) root.scrubCleared()
        onClicked: root.snapToNow()
      }
    }

    RangeSelector {
      id: rangeRow
      objectName: "rangeRow"
      width: parent.width
      options: root.rangeOptions
      value: root.range
      still: root.still
      seen: root.seen
      look: root.look
      onSelected: function(value) { root.rangeRequested(value) }
    }

    InfoTable {
      id: infoBlock
      width: parent.width
      height: implicitHeight
      objectName: "infoTable"
      columns: root.figureColumns
      symbol: root.symbol
      scrubbing: root.scrubbing
      arrival: root.arrival
      seen: root.seen
      still: root.still
      look: root.look

      Rectangle {
        anchors.fill: parent
        visible: root.dimmed > 0
        color: root.veil
      }
    }
  }

  component RangeSelector: Item {
    id: selector

    property var options: []
    property string value: "1D"
    property Look look
    // What is left of a notch between wheel events.
    property real wheelRemainder: 0
    // Closing, the fill holds through the fade and lands at the next open
    // (`settle`); hidden while open, it lands at once; either way a new range
    // is taken at once.
    property bool still: false
    property bool seen: true
    function settle() {
      slide.stop()
      slideX = 0
      slideWidth = 0
    }
    onStillChanged: if (still && slide.running) slide.pause()
    onSeenChanged: if (!seen) Qt.callLater(function() { if (!selector.seen && !selector.still) selector.settle() })

    signal selected(string value)

    // The caption's line, as the info lines and the list's header are, so the
    // band's gaps are the gaps seen.
    readonly property font wordFont: Qt.font({ family: look.fontFamily, pixelSize: Style.font.caption, bold: true, letterSpacing: 1 })
    FontMetrics { id: metrics; font: selector.wordFont }
    implicitHeight: Math.ceil(metrics.ascent) + Math.ceil(metrics.descent)
    function step(delta) {
      var index = options.indexOf(value)
      var target = Math.max(0, Math.min(options.length - 1, index + delta))
      if (target !== index) selected(String(options[target]))
    }

    // A notch up is the shorter range, the way the list scrolls up.
    function wheel(angleDelta) {
      var notches = Util.wheelSteps(wheelRemainder, angleDelta)
      wheelRemainder = notches.remainder
      if (notches.steps !== 0) step(-notches.steps)
    }

    // Where the chosen word's fill is, and how far the fill still has to come
    // from the last one's (`slide`).
    readonly property var chosenItem: tokens.count > 0 ? tokens.itemAt(options.map(String).indexOf(value)) : null
    property real slideX: 0
    property real slideWidth: 0
    property var slidFrom: null
    onChosenItemChanged: {
      var from = slidFrom
      var to = chosenItem
      slide.stop()
      if (from && to && from !== to && !still && seen) {
        slideX = from.fillX + slideX - to.fillX
        slideWidth = from.fillWidth + slideWidth - to.fillWidth
        slide.start()
      } else {
        slideX = 0
        slideWidth = 0
      }
      slidFrom = to
    }
    ParallelAnimation {
      id: slide
      NumberAnimation { target: selector; property: "slideX"; to: 0; duration: Layout.duration(Style, Layout.SWITCH_MS); easing.type: Easing.OutCubic }
      NumberAnimation { target: selector; property: "slideWidth"; to: 0; duration: Layout.duration(Style, Layout.SWITCH_MS); easing.type: Easing.OutCubic }
    }

    Rectangle {
      objectName: "rangeHighlight"
      readonly property var on: selector.chosenItem
      // A press on the chosen word shows the press alone.
      visible: !!on && !on.pressed
      x: on ? on.fillX + selector.slideX : 0
      y: on ? on.fillY : 0
      width: on ? on.fillWidth + selector.slideWidth : 0
      height: on ? on.fillHeight : 0
      radius: selector.look.retro ? 0 : Style.cornerRadius
      color: Style.selectedFillFor(selector.look.foreground, Commons.Color.accent)
      Behavior on color { enabled: selector.seen; ColorAnimation { duration: Layout.duration(Style, 160); easing.type: Easing.Bezier; easing.bezierCurve: Layout.curve(Style) } }
    }

    Repeater {
      id: tokens
      model: selector.options

      Item {
        objectName: "rangeOption"
        required property var modelData
        required property int index
        // The outer fills meet the content edges. The others share the
        // distance between their centres, with no gaps between targets.
        readonly property real endWidth: Math.max(0, metrics.advanceWidth("ALL") + Style.space(12))
        readonly property real stepWidth: (selector.width - endWidth) / (selector.options.length - 1)
        readonly property real center: endWidth / 2 + index * stepWidth
        x: index === 0 ? 0 : center - stepWidth / 2
        width: (index === selector.options.length - 1 ? selector.width : center + stepWidth / 2) - x
        height: selector.height

        readonly property bool chosen: String(modelData) === selector.value
        readonly property bool pressed: tokenMouse.pressed
        readonly property real fillX: x + fill.x
        readonly property real fillY: y + fill.y
        readonly property real fillWidth: fill.width
        readonly property real fillHeight: fill.height

        // The chosen word's fill is the row's (`rangeHighlight`).
        Rectangle {
          id: fill
          objectName: "rangeToken"
          anchors.verticalCenter: parent.verticalCenter
          x: parent.center - parent.x - width / 2
          width: parent.endWidth
          height: parent.height + Style.space(4)
          radius: selector.look.retro ? 0 : Style.cornerRadius
          color: tokenMouse.pressed ? Style.pressedFillFor(selector.look.foreground, Commons.Color.accent)
            : parent.chosen ? "transparent"
            : (tokenMouse.containsMouse ? Style.hoverFillFor(selector.look.foreground, Commons.Color.accent) : "transparent")
          Behavior on color { enabled: selector.seen; ColorAnimation { duration: Layout.duration(Style, 160); easing.type: Easing.Bezier; easing.bezierCurve: Layout.curve(Style) } }
        }

        StonksText {
          id: token
          anchors.centerIn: fill
          text: String(parent.modelData).toUpperCase()
          color: parent.chosen ? selector.look.foreground : selector.look.dim
          font: selector.wordFont
          Behavior on color { enabled: selector.seen; ColorAnimation { duration: Layout.duration(Style, 160); easing.type: Easing.Bezier; easing.bezierCurve: Layout.curve(Style) } }
        }

        MouseArea {
          id: tokenMouse
          // 4 px into the gap over the row, short of the chart's own target, and
          // 8 into the one under it.
          anchors.fill: parent
          anchors.topMargin: -Style.space(4)
          anchors.bottomMargin: -Style.space(8)
          hoverEnabled: true
          cursorShape: Qt.PointingHandCursor
          onClicked: selector.selected(String(parent.modelData))
          onWheel: function(event) { selector.wheel(event.angleDelta.y) }
        }
      }
    }
  }
}
