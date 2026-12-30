pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import "Chart.js" as Chart
// The chart's high and low, each ringed at its moment and the height it
// traded at, which come with a new chart over the second half of a switch.
// The hero says their prices (`Hero`). One no bar can time has no place along
// the chart, so no ring.
Item {
  id: root

  // The chart they stand on, which places a price and a moment.
  property var chart: null
  property var geometry: null
  // The high's and the low's moments (`Figures.endMarks`).
  property var marks: null
  property Look look

  // The chart's own look, which a change of look reaches a moment later.
  readonly property bool retro: !!chart && !!chart.grid
  // One cell of the chart's grid, for a ring that keeps to its rows.
  readonly property real cell: retro ? chart.pixel : 0

  readonly property var ends: geometry ? geometry.ends : null
  function placed(end) {
    var height = end ? Chart.heightOf(geometry, end.p) : null
    return chart && height !== null ? chart.yAt(height) : -1
  }
  readonly property real highY: placed(ends ? ends.high : null)
  readonly property real lowY: placed(ends ? ends.low : null)

  opacity: chart ? chart.marksShown : 0
  visible: opacity > 0

  Moment { objectName: "highMoment"; mark: root.marks ? root.marks.high : null; at: root.highY }
  Moment { objectName: "lowMoment"; mark: root.marks ? root.marks.low : null; at: root.lowY }

  // A ring at the price it traded at, and a stem to the line where the
  // line's own close fell short of it.
  component Moment: Item {
    id: moment
    property var mark: null
    property real at: -1
    readonly property bool timed: !!mark && mark.x !== null && at >= 0
    readonly property real along: timed ? root.chart.xAt(mark.x) : -1
    readonly property var lineAt: timed && root.geometry ? Chart.yAt(root.geometry.points, mark.x) : null
    readonly property real lineY: lineAt !== null ? root.chart.yAt(lineAt) : at
    visible: timed && root.chart.inkDrawn >= along
    anchors.fill: parent

    Rectangle {
      visible: !root.retro && Math.abs(moment.lineY - moment.at) > 4
      x: moment.along - width / 2
      y: Math.min(moment.lineY, moment.at)
      width: 1
      height: Math.abs(moment.lineY - moment.at)
      color: Util.alpha(root.look.foreground, 0.45)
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
}
