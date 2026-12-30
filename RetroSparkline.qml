pragma ComponentBehavior: Bound

import QtQuick
import Quickshell
import qs.Commons
import qs.Commons as Commons
import "Chart.js" as Chart
import "Layout.js" as Layout

// Lightweight 1-Canvas retro sparkline for WatchlistRow and PillFace: no ghost
// canvas, no LiveMark / Style connections, no bell Repeaters, no morph grids,
// and static theme ground so hovering rows repaints zero Canvases.
Item {
  id: spark

  property var geometry: null
  property color upColor: Commons.Color.foreground
  property color downColor: Commons.Color.urgent
  property color baselineColor: Layout.dimmer(Commons.Color.foreground, Commons.Color.background)
  property color hairlineColor: Commons.Color.foreground
  property bool greyAside: false
  property color greyColor: Layout.dim(Commons.Color.foreground, ground)
  property var up: true
  property color ground: Commons.Color.background
  property real pixel: 2
  property real gap: 1
  property bool solid: false
  property real scrubX: -1
  property real reveal: 1

  readonly property var grid: Chart.retroGrid(geometry, width, height, pixel, gap)
  readonly property bool directionKnown: typeof up === "boolean"
  readonly property color aboveColor: directionKnown ? upColor : baselineColor
  readonly property color belowColor: directionKnown ? downColor : baselineColor
  readonly property bool drawable: Chart.drawable(geometry)
  readonly property int inkColumns: drawable && geometry && geometry.points && geometry.points.length > 0
    ? Math.min(grid.columns, Math.floor(geometry.points[geometry.points.length - 1].x * grid.columns) + 1) : 0
  readonly property int firstColumn: drawable && geometry && geometry.points && geometry.points.length > 0
    ? Chart.retroColumn(grid, geometry.points[0].x) : 0
  readonly property int scrubColumn: scrubX >= 0 ? Chart.retroColumn(grid, scrubX) : -1
  readonly property real lighterInk: 0.45
  readonly property real asideShare: greyAside ? 0.45 : 0.4
  readonly property real asideInk: greyAside ? 1 : asideShare
  function stemAlpha(color, share, ink) {
    return Layout.washAlpha(color, upColor, ground, share, ink)
  }
  readonly property real aboveStem: solid ? 1 : stemAlpha(aboveColor, 0.35, 1)
  readonly property real belowStem: solid ? 1 : stemAlpha(belowColor, 0.35, 1)
  readonly property real aboveStemDim: solid ? lighterInk : stemAlpha(aboveColor, 0.35 * lighterInk, lighterInk)
  readonly property real belowStemDim: solid ? lighterInk : stemAlpha(belowColor, 0.35 * lighterInk, lighterInk)
  readonly property real aboveStemAside: stemAlpha(greyAside ? greyColor : aboveColor, 0.35 * asideShare, asideShare)
  readonly property real belowStemAside: stemAlpha(greyAside ? greyColor : belowColor, 0.35 * asideShare, asideShare)

  function repaint() {
    if (spark.visible) { sparkInk.dirty = false; sparkInk.requestPaint() }
    else sparkInk.dirty = true
  }
  onVisibleChanged: if (visible && sparkInk.dirty) { sparkInk.dirty = false; sparkInk.requestPaint() }
  onGridChanged: repaint()
  onBaselineColorChanged: repaint()
  onAboveColorChanged: repaint()
  onBelowColorChanged: repaint()
  onAboveStemChanged: repaint()
  onBelowStemChanged: repaint()
  onAboveStemDimChanged: repaint()
  onBelowStemDimChanged: repaint()
  onAboveStemAsideChanged: repaint()
  onBelowStemAsideChanged: repaint()
  onGreyColorChanged: repaint()

  // While drawing in (`reveal < 1`), show the unrevealed baseline right of
  // the clip curtain so the columns sweep cleanly across a complete baseline.
  Item {
    visible: spark.reveal < 1 && spark.drawable && spark.grid.based
    x: sparkCurtain.width
    width: Math.max(0, spark.width - x)
    height: spark.height
    clip: true
    Loader {
      active: parent.visible
      x: -parent.x
      width: spark.width
      height: spark.height
      sourceComponent: Canvas {
        onWidthChanged: requestPaint()
        onHeightChanged: requestPaint()
        onPaint: {
          var ctx = getContext("2d")
          ctx.clearRect(0, 0, width, height)
          var g = spark.grid
          if (!g.based) return
          ctx.fillStyle = spark.baselineColor
          for (var bc = 0; bc < g.columns; bc += 2)
            ctx.fillRect(bc * g.pitch, g.baseRow * spark.pixel, spark.pixel, spark.pixel - spark.gap)
        }
      }
    }
  }

  Item {
    id: sparkCurtain
    width: spark.reveal >= 1 ? spark.width
      : (spark.firstColumn + Math.ceil((spark.inkColumns - spark.firstColumn) * Math.max(0, spark.reveal))) * spark.grid.pitch
    height: spark.height
    clip: spark.reveal < 1

    Canvas {
      id: sparkInk
      property bool dirty: false
      readonly property var hostWindow: QsWindow.window
      readonly property real screenDpr: hostWindow ? hostWindow.devicePixelRatio : Screen.devicePixelRatio
      smooth: false
      renderStrategy: Canvas.Immediate
      width: spark.width
      height: spark.height
      onAvailableChanged: if (available) spark.repaint()
      onScreenDprChanged: spark.repaint()
      onWidthChanged: spark.repaint()
      onHeightChanged: spark.repaint()
      onPaint: {
        var ctx = getContext("2d")
        ctx.clearRect(0, 0, width, height)
        var g = spark.grid
        var pixel = spark.pixel
        if (g.based) {
          ctx.fillStyle = spark.baselineColor
          for (var bc = 0; bc < g.columns; bc += 2)
            ctx.fillRect(bc * g.pitch, g.baseRow * pixel, pixel, pixel - spark.gap)
        }
        if (!spark.drawable) return
        var baseY = g.baseRow * pixel
        for (var c = 0; c < g.columns; c++) {
          if (g.levels[c] === undefined) continue
          var y = g.levels[c] * pixel
          var above = g.above[c]
          var aside = c >= g.asideFrom && c < g.asideTo
          var color = aside && spark.greyAside ? spark.greyColor : !g.based ? spark.baselineColor : above ? spark.aboveColor : spark.belowColor
          var lighter = g.dim[c]
          var dim = aside ? spark.asideInk : lighter ? spark.lighterInk : 1
          var x = c * g.pitch
          var top = Math.min(y, baseY) + pixel
          var h = Math.abs(y - baseY) - pixel
          if (h > 0 && !(aside && spark.solid)) {
            var stem = aside ? (above ? spark.aboveStemAside : spark.belowStemAside)
              : lighter ? (above ? spark.aboveStemDim : spark.belowStemDim) : (above ? spark.aboveStem : spark.belowStem)
            ctx.fillStyle = Qt.rgba(color.r, color.g, color.b, stem)
            if (aside) {
              var step = y < baseY ? -1 : 1
              var far = Math.abs(g.levels[c] - g.baseRow)
              for (var k = 1; k < far; k += 2) ctx.fillRect(x, (g.baseRow + k * step) * pixel, pixel, pixel - spark.gap)
            } else ctx.fillRect(x, top, pixel, h)
          }
          ctx.fillStyle = Qt.rgba(color.r, color.g, color.b, dim)
          ctx.fillRect(x, y, pixel, pixel)
        }
      }
    }
  }

  Rectangle {
    visible: spark.drawable && spark.scrubColumn >= 0
    x: spark.scrubColumn * spark.grid.pitch
    width: spark.pixel
    height: spark.height
    color: Util.alpha(spark.hairlineColor, 0.3)
  }

  Rectangle {
    visible: spark.drawable && spark.scrubColumn >= 0 && spark.grid.levels[spark.scrubColumn] !== undefined
    x: spark.scrubColumn * spark.grid.pitch
    y: visible ? spark.grid.levels[spark.scrubColumn] * spark.pixel : 0
    width: spark.pixel
    height: spark.pixel
    color: spark.hairlineColor
  }
}
