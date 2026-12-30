pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import "Chart.js" as Chart
import "History.js" as History
// The chart's high and low, above the peak and under the trough, so the line
// keeps the panel's whole width: a ring at each moment on the line, a stem
// where a bar's high or low stands past its close, and a faint dotted guide
// when the baseline pushes a mark away from its band.
Item {
  id: root

  // The chart it marks, and the plot item that holds the chart inside `root`.
  property var chart: null
  property Item plotItem: null
  property var geometry: null
  property var morphFrom: null
  property real morph: 1
  property real beat: 1
  property int bendRev: 0
  // The high's and the low's price, moment and tone (`Figures.endMarks`).
  property var marks: null
  property Look look

  // The chart's own look, which a change of look reaches a moment later.
  readonly property bool retro: !!chart && !!chart.grid
  readonly property real cell: retro ? chart.pixel : 0
  readonly property real shown: chart ? chart.marksShown : 0

  FontMetrics { id: caption; font.family: root.look.fontFamily; font.pixelSize: Style.font.caption }
  FontMetrics { id: strong; font.family: root.look.fontFamily; font.pixelSize: Style.font.caption; font.bold: true }
  readonly property int labelHeight: Math.ceil(strong.ascent) + Math.ceil(strong.descent)
  // A chart too short for labels keeps the whole height for its line.
  readonly property bool roomForMarks: height >= Style.space(76)
  readonly property int topBand: roomForMarks ? labelHeight + Style.space(3) : 0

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
  readonly property real floorY: placed(bend.shown ? bend.shown.floor : null)
  readonly property bool ruled: highY >= 0 && lowY >= 0 && floorY >= 0

  readonly property real plotTop: plotItem ? plotItem.y : topBand
  readonly property real lowLabelY: Math.min(height - labelHeight, Math.round(plotTop + floorY + Style.space(4)))

  // ---- The two labels

  component Callout: Item {
    id: callout
    property var mark: null
    property string untimedPrefix: ""
    property bool maskGround: false
    readonly property bool timed: !!mark && mark.x !== null
    readonly property real along: timed && root.chart ? root.chart.xAt(mark.x) : -1
    readonly property string dateText: {
      var date = mark ? mark.date : ""
      if (!date) return ""
      return root.width >= Style.space(260) ? date : History.shorterDate(date)
    }
    readonly property int gap: Style.space(5)
    readonly property real textWidth: Math.ceil(prefixWord.visible ? prefixWord.implicitWidth + gap + priceWord.implicitWidth
      : priceWord.implicitWidth + (dateWord.visible ? gap + dateWord.implicitWidth : 0))
    width: Math.min(root.width, textWidth)
    height: root.labelHeight
    x: timed ? Math.round(Math.max(0, Math.min(root.width - width, along - width / 2)))
      : Math.round(root.width - width)
    visible: root.roomForMarks && root.ruled && !!mark && opacity > 0
    opacity: root.shown

    Rectangle {
      visible: callout.maskGround
      anchors.fill: parent
      anchors.leftMargin: -3
      anchors.rightMargin: -3
      color: root.look.ground
    }
    Row {
      anchors.fill: parent
      spacing: callout.gap

      StonksText {
        id: prefixWord
        visible: !callout.timed && callout.untimedPrefix !== ""
        y: Math.ceil(strong.ascent) - baselineOffset
        text: callout.untimedPrefix
        color: root.look.dim
        font: caption.font
      }
      StonksText {
        id: priceWord
        objectName: "markPrice"
        y: Math.ceil(strong.ascent) - baselineOffset
        text: callout.mark ? callout.mark.price : ""
        color: callout.mark && callout.mark.tone !== "" ? root.look.toneColor(callout.mark.tone) : root.look.foreground
        font: strong.font
      }
      StonksText {
        id: dateWord
        objectName: "markDate"
        visible: callout.timed && callout.dateText !== ""
        y: Math.ceil(strong.ascent) - baselineOffset
        text: callout.dateText
        color: root.look.dim
        font: caption.font
      }
    }
  }

  Callout {
    id: highMark
    objectName: "highMark"
    y: 0
    mark: root.marks ? root.marks.high : null
    untimedPrefix: "High"
  }
  Callout {
    id: lowMark
    objectName: "lowMark"
    y: root.lowLabelY
    mark: root.marks ? root.marks.low : null
    untimedPrefix: "Low"
    maskGround: root.retro
  }

  // ---- Their moments on the line

  Item {
    parent: root.chart ? root.chart.underScrub : null
    anchors.fill: parent
    visible: root.ruled && opacity > 0
    opacity: root.shown
    Moment { objectName: "highMoment"; mark: root.marks ? root.marks.high : null; at: root.highY; upper: true }
    Moment { objectName: "lowMoment"; mark: root.marks ? root.marks.low : null; at: root.lowY; upper: false }
  }

  // A ring at the price it traded at, a stem to the line where the bar's own
  // close fell short of it, and a faint vertical guide when a baseline gap
  // pushes the dot away from its label's band.
  component Moment: Item {
    id: moment
    property var mark: null
    property real at: 0
    property bool upper: true
    readonly property bool timed: !!mark && mark.x !== null
    readonly property real along: timed && root.chart ? root.chart.xAt(mark.x) : -1
    readonly property var lineAt: timed && root.geometry ? Chart.yAt(root.geometry.points, mark.x) : null
    readonly property real lineY: lineAt !== null && root.chart ? root.chart.yAt(lineAt) : at
    readonly property real reach: root.retro ? root.cell / 2 + 1 : 4
    readonly property real bandEdge: upper ? 0 : Math.max(0, root.lowLabelY - root.plotTop - Style.space(2))
    readonly property real guideSpan: upper ? (at - reach - 2 - bandEdge) : (bandEdge - (at + reach + 2))
    visible: !!mark && timed && !!root.chart && root.chart.inkDrawn >= along
    anchors.fill: parent

    Rectangle {
      visible: !root.retro && Math.abs(moment.lineY - moment.at) > moment.reach
      x: moment.along - width / 2
      y: Math.min(moment.lineY, moment.at)
      width: 1
      height: Math.abs(moment.lineY - moment.at)
      color: Util.alpha(root.look.foreground, 0.45)
    }
    Dots {
      visible: root.roomForMarks && moment.guideSpan > Style.space(12)
      x: Math.round(moment.along - width / 2)
      y: Math.round(moment.upper ? moment.bandEdge : moment.at + moment.reach + 2)
      width: root.retro ? 2 : 1
      height: Math.max(0, Math.round(moment.guideSpan))
      ink: root.look.dimmer
    }
    Rectangle {
      objectName: "ring"
      x: moment.along - width / 2
      y: moment.at - height / 2
      width: root.retro ? root.cell : 7
      height: root.retro ? root.cell - root.chart.gap : 7
      radius: root.retro ? 0 : width / 2
      color: root.retro ? root.look.foreground : root.look.ground
      border.width: root.retro ? 0 : 1
      border.color: root.look.foreground
    }
  }

  component Dots: Canvas {
    property color ink: "transparent"
    readonly property real step: root.retro ? root.cell : 4
    onInkChanged: requestPaint()
    onStepChanged: requestPaint()
    onHeightChanged: requestPaint()
    onPaint: {
      var ctx = getContext("2d")
      ctx.clearRect(0, 0, width, height)
      ctx.fillStyle = ink
      var dot = root.retro ? 2 : 1
      for (var at = 0; at + dot <= height; at += step) ctx.fillRect(0, at, width, dot)
    }
  }
}
