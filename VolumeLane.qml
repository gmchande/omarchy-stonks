import QtQuick
import qs.Commons
import "Chart.js" as Chart
import "Layout.js" as Layout
// The volume, along the chart's foot (`Chart.heroGeometry` keeps the
// line clear of it): quiet bars in smooth, and in retro the chart's own cells,
// lit from its lowest row. The bars rise and fall with the line as one chart
// turns into another, and sink away for a listing with no volume.
Canvas {
  id: root

  property var chart: null
  property var geometry: null
  property var morphFrom: null
  property real morph: 1
  property real beat: 1
  property int bendRev: 0
  property real scrubX: -1
  property Look look

  // The chart's own look, which a change of look reaches a moment later.
  readonly property bool retro: !!chart && !!chart.grid
  // Four of retro's rows stand as tall as smooth's bars.
  readonly property int rows: Layout.VOLUME_ROWS
  readonly property real tall: retro ? 0 : Layout.VOLUME_BARS
  readonly property int columns: !chart ? 0 : retro ? chart.grid.columns : Math.max(1, Math.floor((width - chart.pad * 2) / 4))
  function columnOf(x) {
    return retro ? chart.columnAt(x) : Math.max(0, Math.min(columns - 1, Math.floor(x * columns)))
  }
  function columnsOf(g) {
    return g && g.volumes && chart ? Chart.volumeColumns(g.volumes, columns, columnOf) : null
  }
  Bend {
    id: bend
    from: root.columnsOf(root.morphFrom)
    to: root.columnsOf(root.geometry)
    progress: root.retro ? root.beat : root.morph
    rev: root.bendRev
    // Smooth's bars grow; retro's columns turn over from the left.
    mix: function(a, b, share) {
      if (a.length !== b.length) return b
      return b.map(function(v, i) { return root.retro ? (i < Math.floor(share * b.length) ? v : a[i]) : a[i] + (v - a[i]) * share })
    }
  }
  readonly property var shown: bend.shown
  readonly property int scrubbed: scrubX >= 0 && chart ? columnOf(scrubX) : -1

  visible: !!shown && shown.some(function(v) { return v > 0 })
  onShownChanged: requestPaint()
  onScrubbedChanged: requestPaint()
  onWidthChanged: requestPaint()
  onHeightChanged: requestPaint()
  onRetroChanged: requestPaint()
  Connections {
    target: root.look
    function onForegroundChanged() { root.requestPaint() }
  }
  onPaint: {
    var ctx = getContext("2d")
    ctx.clearRect(0, 0, width, height)
    if (!shown || !chart) return
    var plain = Util.alpha(look.foreground, retro ? 0.4 : 0.34)
    for (var i = 0; i < shown.length; i++) {
      if (!(shown[i] > 0)) continue
      ctx.fillStyle = i === scrubbed ? look.foreground : plain
      if (!retro) {
        var h = Math.max(1, shown[i] * tall)
        ctx.fillRect(chart.pad + i * 4, height - h, 3, h)
        continue
      }
      var lit = Math.max(1, Math.round(shown[i] * rows))
      for (var r = 0; r < lit; r++)
        ctx.fillRect(chart.gridX + i * chart.grid.pitch, (chart.grid.rows - 1 - r) * chart.pixel, chart.pixel, chart.pixel - chart.gap)
    }
  }
}
