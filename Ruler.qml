pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import "Cells.js" as Cells
import "Chart.js" as Chart
import "History.js" as History
import "Layout.js" as Layout
// The chart's high and low, on a rule down its right edge at the heights they
// traded at, each joined to its moment on the line, and a tick at the price:
// the newest, or the one scrubbed. A price past either end takes the tick off
// the rule, and the end it has passed takes its colour. The rule and its tick
// travel with the line as one chart turns into another; the words come with
// the new chart, over the second half.
Item {
  id: root

  // The chart it stands beside, which places a price and a moment.
  property var chart: null
  property var geometry: null
  property var morphFrom: null
  property real morph: 1
  property real beat: 1
  property int bendRev: 0
  // The high's and the low's price, moment and tone (`Figures.endMarks`).
  property var marks: null
  // The price scrubbed, null at rest.
  property var scrubPrice: null
  property Look look

  // The chart's own look, which a change of look reaches a moment later.
  readonly property bool retro: !!chart && !!chart.grid
  // One cell of the chart's grid, for a rule that keeps to its rows.
  readonly property real cell: retro ? chart.pixel : 0
  readonly property real shown: chart ? chart.marksShown : 0
  readonly property color ink: Util.alpha(look.foreground, 0.2)

  Bend {
    id: bend
    from: root.morphFrom ? root.morphFrom.rule : null
    to: root.geometry ? root.geometry.rule : null
    progress: root.retro ? root.beat : root.morph
    rev: root.bendRev
    mix: Chart.ruleBetween
  }
  function placed(height) {
    return chart && height !== null && height !== undefined ? chart.yAt(Math.max(-0.02, Math.min(1.02, height))) : -1
  }
  readonly property real highY: placed(bend.shown ? bend.shown.high : null)
  readonly property real lowY: placed(bend.shown ? bend.shown.low : null)
  readonly property real baseY: placed(bend.shown ? bend.shown.base : null)
  readonly property real tickY: placed(scrubPrice !== null ? Chart.heightOf(geometry, scrubPrice) : bend.shown ? bend.shown.price : null)
  readonly property bool ruled: highY >= 0 && lowY >= 0

  // ---- The rule

  Item {
    id: rule
    objectName: "ruler"
    x: Style.space(6)
    width: Cells.RULE_THICKNESS
    height: root.height

    Rectangle {
      visible: !root.retro && root.ruled
      y: root.highY - width / 2
      width: parent.width
      height: Math.max(0, root.lowY - root.highY) + width
      radius: width / 2
      color: root.ink
    }
    // A cell to each of the chart's rows, so its ends and its tick are on them.
    Repeater {
      model: root.retro ? root.chart.grid.rows : 0

      Rectangle {
        required property int index
        readonly property real middle: root.chart ? root.chart.yAt(index / Math.max(1, root.chart.grid.rows - 1)) : 0
        visible: root.ruled && middle >= root.highY && middle <= root.lowY
        y: index * root.cell
        width: rule.width
        height: root.chart ? root.cell - root.chart.gap : 0
        color: root.ink
      }
    }
    // From the end the price has passed out to its tick.
    Dots {
      readonly property bool over: root.tickY < root.highY
      visible: root.ruled && root.tickY >= 0 && (over || root.tickY > root.lowY)
      down: true
      y: over ? root.tickY : root.lowY + (root.retro ? root.cell : 3)
      width: parent.width
      height: Math.max(0, over ? root.highY - root.tickY : root.tickY - y)
      ink: root.look.dimmer
    }
    // Where the dashed line meets the rule.
    Rectangle {
      visible: root.ruled && root.baseY >= root.highY && root.baseY <= root.lowY
      x: -width
      y: root.baseY - height / 2
      width: 4
      height: root.retro ? 2 : 1
      color: root.look.dimmer
    }
    Rectangle {
      objectName: "rulerTick"
      visible: root.tickY >= 0
      x: -3
      y: root.tickY - height / 2
      width: 8
      height: root.retro ? root.cell - root.chart.gap : 2
      color: root.look.foreground
    }
  }

  // ---- The two prices

  TextMetrics { id: digit; font.family: root.look.fontFamily; font.pixelSize: Style.font.caption; font.bold: true; text: "0" }
  FontMetrics { id: dateMetrics; font.family: root.look.fontFamily; font.pixelSize: Style.font.caption }
  readonly property real labelX: rule.x + rule.width + Style.space(8)
  // A chart too short for four lines of words keeps the prices.
  readonly property bool dated: height >= Style.space(64)
  readonly property real dateGap: Style.space(12)
  readonly property var baselines: Layout.rulerLabels(highY, lowY, height, Math.ceil(-digit.tightBoundingRect.y),
    dated ? 2 * dateGap + Style.space(16) : Style.space(14))

  component End: Item {
    id: end
    property var mark: null
    property real wordsAt: 0
    // The date stands inside its end: under the high, over the low.
    property int inward: 1
    x: root.labelX
    width: root.width - x
    visible: root.ruled && !!mark
    opacity: root.shown

    StonksText {
      objectName: "markPrice"
      y: Math.round(end.wordsAt - baselineOffset)
      width: parent.width
      text: end.mark ? end.mark.price : ""
      color: end.mark && end.mark.tone !== "" ? root.look.toneColor(end.mark.tone) : root.look.foreground
      font: digit.font
      fontSizeMode: Text.HorizontalFit
      minimumPixelSize: Math.round(Style.font.caption * 0.7)
    }
    StonksText {
      objectName: "markDate"
      visible: root.dated && text !== ""
      y: Math.round(end.wordsAt + end.inward * root.dateGap - baselineOffset)
      width: parent.width
      text: {
        var font = dateMetrics.font
        var date = end.mark ? end.mark.date : ""
        return dateMetrics.advanceWidth(date) <= width ? date : History.shorterDate(date)
      }
      color: root.look.dim
      font: dateMetrics.font
      elide: Text.ElideRight
    }
  }
  End { objectName: "highMark"; mark: root.marks ? root.marks.high : null; wordsAt: root.baselines.high; inward: 1 }
  End { objectName: "lowMark"; mark: root.marks ? root.marks.low : null; wordsAt: root.baselines.low; inward: -1 }

  // ---- Their moments on the line

  Item {
    parent: root.chart ? root.chart.underScrub : null
    anchors.fill: parent
    visible: root.ruled && opacity > 0
    opacity: root.shown
    Moment { objectName: "highMoment"; mark: root.marks ? root.marks.high : null; at: root.highY }
    Moment { objectName: "lowMoment"; mark: root.marks ? root.marks.low : null; at: root.lowY }
  }

  // A ring at the price it traded at, a stem to the line where the line's own
  // close fell short of it, and dots across to the rule. With no bar to say
  // when, a few dots by the rule alone.
  component Moment: Item {
    id: moment
    property var mark: null
    property real at: 0
    readonly property bool timed: !!mark && mark.x !== null
    readonly property real along: timed && root.chart ? root.chart.xAt(mark.x) : -1
    readonly property var lineAt: timed && root.geometry ? Chart.yAt(root.geometry.points, mark.x) : null
    readonly property real lineY: lineAt !== null && root.chart ? root.chart.yAt(lineAt) : at
    readonly property real reach: root.retro ? root.cell / 2 + 1 : 4
    visible: !!mark && (!timed || (!!root.chart && root.chart.inkDrawn >= along))
    anchors.fill: parent

    Rectangle {
      visible: moment.timed && !root.retro && Math.abs(moment.lineY - moment.at) > moment.reach
      x: moment.along - width / 2
      y: Math.min(moment.lineY, moment.at)
      width: 1
      height: Math.abs(moment.lineY - moment.at)
      color: Util.alpha(root.look.foreground, 0.45)
    }
    Rectangle {
      objectName: "ring"
      visible: moment.timed
      x: moment.along - width / 2
      y: moment.at - height / 2
      width: root.retro ? root.cell : 7
      height: root.retro ? root.cell - root.chart.gap : 7
      radius: root.retro ? 0 : width / 2
      color: root.retro ? root.look.foreground : root.look.ground
      border.width: root.retro ? 0 : 1
      border.color: root.look.foreground
    }
    Dots {
      x: moment.timed ? Math.round(moment.along + moment.reach + 2) : parent.width - Style.space(14)
      y: Math.round(moment.at - height / 2)
      width: Math.max(0, parent.width + rule.x - 3 - x)
      height: root.retro ? 2 : 1
      ink: root.look.dimmer
    }
  }

  // Dots a cell apart in retro, and close and fine in smooth.
  component Dots: Canvas {
    property bool down: false
    property color ink: "transparent"
    readonly property real step: !root.retro ? 4 : down ? root.cell : root.chart.grid.pitch
    onInkChanged: requestPaint()
    onStepChanged: requestPaint()
    onWidthChanged: requestPaint()
    onHeightChanged: requestPaint()
    onPaint: {
      var ctx = getContext("2d")
      ctx.clearRect(0, 0, width, height)
      ctx.fillStyle = ink
      var dot = root.retro ? 2 : 1
      for (var at = 0; at + dot <= (down ? height : width); at += step) {
        if (down) ctx.fillRect(0, at, width, dot)
        else ctx.fillRect(at, 0, dot, height)
      }
    }
  }
}
