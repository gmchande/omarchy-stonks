pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import "Cells.js" as Cells
import "Layout.js" as Layout
// The chart's high over its peak and its low under its dip, each a plain
// price in the chart's own look (`Chart.heroGeometry` leaves them the room).
// They come with a new chart over the second half of a switch, each once the
// line has drawn to it. Pointing at one catches it: it stays bright, the
// other dims, and the hero reads its price and its time.
Item {
  id: root

  property var chart: null
  property var geometry: null
  property bool scrubbing: false
  // "high" or "low" while a scrub stands on it (`ChartMotion.caught`).
  property string caught: ""
  property Look look
  // The digits' height in smooth, and a cell of them in retro.
  required property int capital
  required property int cell

  // The chart's own look, which a change of look reaches a moment later.
  readonly property bool retro: !!chart && !!chart.grid
  readonly property var ends: geometry ? geometry.ends || null : null

  opacity: chart ? chart.marksShown : 0
  visible: opacity > 0

  // The ground each keeps clear, which the chart's dashed line and the
  // scrub's go around, while it shows more than it doesn't.
  readonly property var gaps: ({ high: opacity > 0.5 && high.visible ? high.place.gap : null,
    low: opacity > 0.5 && low.visible ? low.place.gap : null })

  // The end under the pointer: on its price, or within `REACH` along the
  // line, the nearer in height where both are.
  readonly property int reach: 7
  function endAt(x, y) {
    var near = [high, low].filter(function(item) {
      if (!item.visible) return false
      var gap = item.place.gap
      var on = x >= gap.x && x <= gap.x + gap.width && y >= gap.y && y <= gap.y + gap.height
      return on || Math.abs(x - item.along) <= root.reach
    })
    near.sort(function(a, b) { return Math.abs(a.place.gap.y - y) - Math.abs(b.place.gap.y - y) })
    return near.length ? near[0].name : ""
  }

  Price { id: high; name: "high"; objectName: "highPrice" }
  Price { id: low; name: "low"; objectName: "lowPrice" }

  component Price: Item {
    id: price
    property string name: ""
    readonly property var end: root.ends ? root.ends[name] : null
    readonly property var cells: root.retro && end ? Cells.blockCells(end.text) : null
    readonly property real along: end ? root.chart.xAt(end.x) : -1
    // Retro's grid follows its geometry a moment later.
    readonly property var place: !end || !root.chart || (root.retro && !root.chart.grid.ends) ? null
      : root.retro ? Layout.retroPrice(name === "high", root.chart.grid.ends[name], cells.columns, root.cell, root.chart)
      : Layout.smoothPrice(name === "high", along, root.chart.yAt(end.y), end.live, words.implicitWidth, root.capital, root.width)
    readonly property color ink: root.scrubbing && root.caught !== name ? root.look.dim : root.look.foreground
    anchors.fill: parent
    visible: !!place && root.chart.inkDrawn >= along

    StonksText {
      id: words
      visible: !root.retro
      x: price.place ? Math.round(price.place.x) : 0
      y: price.place ? price.place.y + root.capital - baselineOffset : 0
      text: price.end ? price.end.text : ""
      color: price.ink
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.caption
      font.bold: true
      style: Text.Outline
      styleColor: Util.alpha(root.look.ground, 0.7)
    }
    Rectangle {
      visible: root.retro
      x: price.place ? price.place.gap.x : 0
      y: price.place ? price.place.gap.y : 0
      width: price.place ? price.place.gap.width : 0
      height: price.place ? price.place.gap.height : 0
      color: root.look.ground
      Hero.BlockDigits {
        x: price.place ? price.place.x - parent.x : 0
        y: price.place ? price.place.y - parent.y : 0
        text: root.retro && price.end ? price.end.text : ""
        cell: root.cell
        gap: 0
        color: price.ink
      }
    }
  }
}
