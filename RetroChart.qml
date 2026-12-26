pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import "Layout.js" as Layout
import "Chart.js" as Chart
import "ChartPaint.js" as ChartPaint
// The retro chart, one rule for the day and every range: columns of cells
// fill from the baseline row, in the up colour above it and the down colour
// below, each by its own price's side of the close, as smooth's line is. The
// day draws lighter hours, and adds the bell and the night's edges, and the
// lit last trade. Once tonight has traded, what the number beside the chart
// doesn't count (`geometry.aside`) draws fainter, its stems every other
// cell. The unlit cells paint when the size changes, the baseline and the
// columns when the data changes; the draw-in widens a clip a whole column at a
// time, and the ticks and the scrub are cells laid over them. Another chart
// takes over from the one before (`morphFrom`, `morph`) a column at a time
// from the left, each column with its own dashed row (`ChartPaint.wave`).
Item {
  id: root

  property var geometry: null
  property color upColor: Commons.Color.foreground
  property color downColor: Commons.Color.urgent
  property color baselineColor: Layout.dimmer(Commons.Color.foreground, Commons.Color.background)
  // What the number beside the chart doesn't count (`geometry.aside`) stands
  // on the dashed line too, at a fainter share than the dim hours', and with
  // every other cell of its stems: fainter alone, it runs into tonight's dim
  // hours on a dark ground. With `greyAside`, as on the pill, it takes
  // `greyColor`, a step stronger than the baseline's ink, its caps whole: at
  // a fainter share they'd read as the baseline's.
  property bool greyAside: false
  property color greyColor: Layout.dim(Commons.Color.foreground, ground)
  readonly property real asideShare: greyAside ? 0.45 : 0.4
  readonly property real asideInk: greyAside ? 1 : asideShare
  property var up: true
  // Lights the newest trade's cap. Off for small copies, and a range has
  // none: its last bar need not be the headline trade.
  property bool glow: false
  // The panel's and the screenshot's day keep the session full at any hour
  // and draw the hours around it lighter (`faint`); a row's lights what
  // trades now (`dim`). Once the closed day is set apart the two agree.
  property bool fullSession: false
  readonly property bool even: fullSession && day && !geometry.aside
  // The hours around the session, on a day not set apart: lighter than the
  // session, and still its green or red on a dark ground.
  readonly property real hoursInk: 0.6
  readonly property real lighterInk: even ? hoursInk : 0.45
  // The cap blinks while the market trades, white, colour, white, as a sprite
  // does: four blinks, about 6 s, as a new price arrives or the surface opens,
  // as the smooth dot ripples, then it rests.
  property bool live: false
  property string newestPrice: ""
  property string initialPlayedFor: ""
  signal played(string price)
  property bool inkPainted: false
  property bool surfaceOpen: true
  property bool seen: true
  // Closing: the live mark stops where it is, and blinks again as the surface
  // opens.
  property bool still: false
  property color hairlineColor: Commons.Color.foreground
  // The unlit cells, as an LCD shows every segment faintly.
  property color ghostColor: "transparent"
  // A cell and the seam after it, in window units, or in pixels of the
  // picture on a screen of any scale (`ShareCard`).
  property real pixel: 5
  property real gap: 1
  // 0..1 along the axis, or -1 when not scrubbing.
  property real scrubX: -1
  // The grid and the baseline are always there; the columns fill in from the
  // left to the newest trade's.
  property real reveal: 1
  // The chart this one takes over from, and how far in time it has come, 0
  // to 1: the columns come at an even pace, so every frame takes some.
  property var morphFrom: null
  property real morph: 1
  // A replay's place, 0..1, or -1 without one: the columns fill in behind it.
  property real replayX: -1
  // The surface under the chart, which the stems are seen against.
  property color ground: Commons.Color.background
  // The ticks at the bells. A row's copy leaves them out, as its smooth line
  // does: on a few rows of cells they stand as tall as its prices.
  property bool bells: true

  readonly property var grid: Chart.retroGrid(geometry, width, height, pixel, gap)
  // Where the columns start. A width that holds no whole number of them
  // leaves some over, and they stand in its middle: what's spare is split
  // either side, in whole seams, the smallest step the chart draws in.
  readonly property real gridX: {
    var step = gap > 0 ? gap : 1
    return Math.floor(Math.max(0, width - (grid.columns * grid.pitch - gap)) / 2 / step + 1e-6) * step
  }
  onGridXChanged: repaintBase()
  // The grid this one takes over from: a change that comes mid-wave goes on
  // from the columns on screen.
  property var fromGrid: null
  property var lastGrid: null
  onMorphFromChanged: fromGrid = !morphFrom ? null
    : morph < 1 && lastGrid ? lastGrid : Chart.retroGrid(morphFrom, width, height, pixel, gap)
  // The columns the new chart has taken, a whole number, so a frame that
  // takes none paints nothing.
  readonly property int front: fromGrid && morph < 1 ? Math.floor(morph * grid.columns) : grid.columns
  readonly property var shownGrid: fromGrid && front < grid.columns ? ChartPaint.wave(fromGrid, grid, front) : grid
  readonly property bool day: !!geometry && geometry.day === true
  readonly property bool directionKnown: typeof up === "boolean"
  readonly property color aboveColor: directionKnown ? upColor : baselineColor
  readonly property color belowColor: directionKnown ? downColor : baselineColor
  readonly property bool drawable: Chart.drawable(geometry)
  readonly property bool hasBaseline: Chart.hasBaseline(geometry)
  // Through the newest trade's column.
  readonly property int inkColumns: drawable && geometry && geometry.points && geometry.points.length > 0
    ? Math.min(grid.columns, Math.floor(geometry.points[geometry.points.length - 1].x * grid.columns) + 1) : 0
  // The first trade's column, where the draw-in starts.
  readonly property int firstColumn: drawable && geometry && geometry.points && geometry.points.length > 0
    ? Chart.retroColumn(grid, geometry.points[0].x) : 0
  readonly property int scrubColumn: scrubX >= 0 ? Chart.retroColumn(grid, scrubX) : -1
  // What is laid over the ink draws in with it (`HeroBand.RangeMarks`).
  readonly property real inkDrawn: replayX < 0 && reveal >= 1 ? width : gridX + curtain.width
  // What is laid over the ink shows as a chart takes over, over the second
  // half (`HeroBand.RangeMarks`).
  readonly property real marksShown: Math.max(0, Math.min(1, morph * 2 - 1))
  // The stems are retro's wash: each side adds the lightness the up colour's
  // does at 35% (`Layout.washAlpha`), less under a lighter cap. `solid` draws each
  // stem at its cap's ink, for a chart so small that faint stems leave the
  // caps a dotted line: the pill's, 13 columns at 1x.
  function stemAlpha(color, share, ink) {
    return Layout.washAlpha(color, upColor, ground, share, ink)
  }
  property bool solid: false
  readonly property real aboveStem: solid ? 1 : stemAlpha(aboveColor, 0.35, 1)
  readonly property real belowStem: solid ? 1 : stemAlpha(belowColor, 0.35, 1)
  readonly property real aboveStemDim: solid ? lighterInk : stemAlpha(aboveColor, 0.35 * lighterInk, lighterInk)
  readonly property real belowStemDim: solid ? lighterInk : stemAlpha(belowColor, 0.35 * lighterInk, lighterInk)
  readonly property real aboveStemAside: stemAlpha(greyAside ? greyColor : aboveColor, 0.35 * asideShare, asideShare)
  readonly property real belowStemAside: stemAlpha(greyAside ? greyColor : belowColor, 0.35 * asideShare, asideShare)
  // The inks with the move's direction known, for a wave's old columns when
  // the new chart knows none: the same rule in green and red.
  function knownInks() {
    var wash = function(color, share, ink) { return Layout.washAlpha(color, upColor, ground, share, ink) }
    return {
      above: upColor, below: downColor,
      aboveStem: solid ? 1 : wash(upColor, 0.35, 1), belowStem: solid ? 1 : wash(downColor, 0.35, 1),
      aboveStemDim: solid ? lighterInk : wash(upColor, 0.35 * lighterInk, lighterInk),
      belowStemDim: solid ? lighterInk : wash(downColor, 0.35 * lighterInk, lighterInk),
      aboveStemAside: wash(greyAside ? greyColor : upColor, 0.35 * asideShare, asideShare),
      belowStemAside: wash(greyAside ? greyColor : downColor, 0.35 * asideShare, asideShare)
    }
  }

  function repaintBase() {
    if (root.visible) { base.dirty = false; base.requestPaint() }
    else base.dirty = true
  }
  function repaintInk() {
    if (root.visible) { ink.dirty = false; ink.requestPaint() }
    else ink.dirty = true
  }
  onVisibleChanged: if (visible) {
    if (base.dirty) { base.dirty = false; base.requestPaint() }
    if (ink.dirty) { ink.dirty = false; ink.requestPaint() }
  }
  onShownGridChanged: { repaintBase(); repaintInk() }
  onBaselineColorChanged: repaintBase()
  // The unlit cells change only with the chart's size, so a new price
  // repaints none of them. Built only when `ghostColor` is visible.
  readonly property Canvas ghost: ghostLoader.item as Canvas
  readonly property string ghostCells: visible && ghostColor.a > 0 ? [grid.columns, grid.rows, pixel, gap, gridX].join(" ") : ""
  onGhostCellsChanged: if (ghost) ghost.requestPaint()
  onGhostColorChanged: if (ghost) ghost.requestPaint()
  onAboveColorChanged: repaintInk()
  onBelowColorChanged: repaintInk()
  onAboveStemChanged: repaintInk()
  onBelowStemChanged: repaintInk()
  onAboveStemDimChanged: repaintInk()
  onBelowStemDimChanged: repaintInk()
  onAboveStemAsideChanged: repaintInk()
  onBelowStemAsideChanged: repaintInk()
  onGreyColorChanged: repaintInk()

  // How far along the columns `x` is: they stand short of the chart's edges
  // where it holds no whole number of them (`gridX`). The start's own column
  // reads the start.
  function fractionAt(x) {
    var along = x - gridX
    return grid.ownStart && along < grid.pitch ? 0 : along / (grid.columns * grid.pitch)
  }

  // The column a point at `fraction` stands in (`Chart.retroColumn`).
  function columnAt(fraction) {
    return Chart.retroColumn(grid, fraction)
  }

  // The centre of the column `columnAt` puts it in.
  function xAt(fraction) {
    return gridX + columnAt(fraction) * grid.pitch + pixel / 2
  }

  // The lit rows of the columns between `x0` and `x1`, and the baselines'.
  // What is laid over the chart keeps clear of it (`HeroBand.RangeMarks`).
  function inkExtentIn(x0, x1, curveOnly) {
    var g = grid
    var rows = hasBaseline && !curveOnly ? [g.baseRow] : []
    var last = Math.min(g.columns - 1, Math.floor((x1 - gridX) / g.pitch))
    for (var c = Math.max(0, Math.floor((x0 - gridX) / g.pitch)); c <= last; c++) {
      if (g.levels[c] !== undefined) rows.push(g.levels[c])
    }
    if (!rows.length) return { top: height, bottom: 0 }
    return { top: Math.min.apply(null, rows) * pixel, bottom: (Math.max.apply(null, rows) + 1) * pixel }
  }

  // One fill, then the seams between the cells cleared: a fill for each
  // cell is 72,000 of them on a big window. Loaded only when visible so rows
  // and pills with transparent ghost allocate no backing texture.
  Loader {
    id: ghostLoader
    anchors.fill: parent
    active: root.visible && root.ghostColor.a > 0
    Binding { target: ghostLoader.item; when: !!ghostLoader.item; property: "owner"; value: root }
    sourceComponent: Canvas {
      property var owner: null
      onOwnerChanged: requestPaint()
      onWidthChanged: requestPaint()
      onHeightChanged: requestPaint()
      onPaint: {
        var o = owner
        var ctx = getContext("2d")
        ctx.clearRect(0, 0, width, height)
        if (!o || o.ghostColor.a <= 0) return
        var g = o.grid
        var pixel = o.pixel
        var gap = o.gap
        var x0 = o.gridX
        var w = g.columns * g.pitch - gap
        var h = g.rows * pixel - gap
        ctx.fillStyle = o.ghostColor
        ctx.fillRect(x0, 0, w, h)
        if (gap <= 0) return
        for (var c = 1; c < g.columns; c++) ctx.clearRect(x0 + c * g.pitch - gap, 0, gap, h)
        for (var r = 1; r < g.rows; r++) ctx.clearRect(x0, r * pixel - gap, w, gap)
      }
    }
  }

  Canvas {
    id: base
    property bool dirty: false
    anchors.fill: parent
    onPaint: {
      var ctx = getContext("2d")
      ctx.clearRect(0, 0, width, height)
      var g = root.shownGrid
      var pixel = root.pixel
      // Every other cell, so it lives on the bars' grid, not as a hairline
      // across them, and only under columns whose chart has a close.
      ctx.fillStyle = root.baselineColor
      for (var bc = 0; bc < g.columns; bc += 2) {
        if (!(g.baseds ? g.baseds[bc] : g.based)) continue
        ctx.fillRect(root.gridX + bc * g.pitch, (g.baseRows ? g.baseRows[bc] : g.baseRow) * pixel, pixel, pixel - root.gap)
      }
    }
  }

  // A replay that has left the start reveals the column after it, where
  // every later point stands (`Chart.retroColumn`). The draw-in starts at the
  // first trade's column.
  Item {
    id: curtain
    x: root.gridX
    width: (root.replayX >= 0 ? Math.max(Math.ceil(root.grid.columns * Math.min(1, root.replayX)), root.grid.ownStart ? Chart.retroColumn(root.grid, root.replayX) + 1 : 0)
      : root.reveal >= 1 ? root.grid.columns
      : root.firstColumn + Math.ceil((root.inkColumns - root.firstColumn) * Math.max(0, root.reveal))) * root.grid.pitch
    height: root.height
    clip: root.replayX >= 0 || root.reveal < 1

    Canvas {
      id: ink
      objectName: "ink"
      property bool dirty: false
      width: root.width
      height: root.height
      onPainted: root.inkPainted = true
      onPaint: {
        var ctx = getContext("2d")
        ctx.clearRect(0, 0, width, height)
        if (!root.drawable) return
        var g = root.shownGrid
        root.lastGrid = g
        var pixel = root.pixel
        var asideInk = root.asideInk
        // The chart on show's inks; a wave's old columns that have a close
        // keep their own green and red, whatever the new chart knows.
        var own = { above: root.aboveColor, below: root.belowColor, aboveStem: root.aboveStem, belowStem: root.belowStem,
          aboveStemDim: root.aboveStemDim, belowStemDim: root.belowStemDim, aboveStemAside: root.aboveStemAside, belowStemAside: root.belowStemAside }
        var old = g.olds && !root.directionKnown ? root.knownInks() : own
        for (var c = 0; c < g.columns; c++) {
          if (g.levels[c] === undefined) continue
          var baseRow = g.baseRows ? g.baseRows[c] : g.baseRow
          var baseY = baseRow * pixel
          var y = g.levels[c] * pixel
          var above = g.above[c]
          var aside = g.aside ? g.aside[c] : c >= g.asideFrom && c < g.asideTo
          var ink = g.olds && g.olds[c] ? old : own
          // With no line under it, a column takes the baseline's ink.
          var based = g.baseds ? g.baseds[c] : g.based
          var color = aside && root.greyAside ? root.greyColor : !based ? root.baselineColor : above ? ink.above : ink.below
          var lighter = root.fullSession ? g.faint[c] : g.dim[c]
          var dim = aside ? asideInk : lighter ? root.lighterInk : 1
          var x = c * g.pitch
          // The stem fills the rows between the baseline's and the cap's, on
          // both sides alike, so equal moves stand equally long and the
          // baseline's dots show under every column. A `solid` chart has no
          // fainter stem for the aside, so its caps stand alone there.
          var top = Math.min(y, baseY) + pixel
          var h = Math.abs(y - baseY) - pixel
          if (h > 0 && !(aside && root.solid)) {
            var stem = aside ? (above ? ink.aboveStemAside : ink.belowStemAside)
              : lighter ? (above ? ink.aboveStemDim : ink.belowStemDim) : (above ? ink.aboveStem : ink.belowStem)
            ctx.fillStyle = Qt.rgba(color.r, color.g, color.b, stem)
            if (aside) {
              // Every other cell from the one on the dashed line, so the
              // cells line up across columns.
              var step = y < baseY ? -1 : 1
              var far = Math.abs(g.levels[c] - baseRow)
              for (var k = 1; k < far; k += 2) ctx.fillRect(x, (baseRow + k * step) * pixel, pixel, pixel - root.gap)
            } else ctx.fillRect(x, top, pixel, h)
          }
          ctx.fillStyle = Qt.rgba(color.r, color.g, color.b, dim)
          ctx.fillRect(x, y, pixel, pixel)
        }
      }
    }
  }

  // The ticks, cut at the chart's edges as a canvas cuts: on the pill's six
  // rows a baseline on the top or bottom row would put a cell outside it.
  // Those the columns have reached draw in with them; those ahead, in hours
  // still to come, are there with the baseline. While a chart takes over,
  // each side of the wave has its own chart's.
  Repeater {
    model: root.bells && root.hasBaseline ? root.geometry.ticks.length : 0

    Rectangle {
      required property int index
      readonly property int column: root.geometry && root.geometry.ticks && index < root.geometry.ticks.length
        ? Math.min(root.grid.columns - 1, Math.floor(root.geometry.ticks[index] * root.grid.columns)) : 0
      readonly property int row: root.grid.baseRow
      readonly property real cellTop: Math.max(0, (row - 1) * root.pixel)
      visible: column < root.front && (column >= root.inkColumns || column * root.grid.pitch < curtain.width)
      x: root.gridX + column * root.grid.pitch
      y: cellTop
      width: root.pixel
      height: Math.min(root.height, (row + 2) * root.pixel) - cellTop
      color: root.baselineColor
    }
  }

  Repeater {
    model: root.bells && root.fromGrid && Chart.hasBaseline(root.morphFrom) && root.front < root.grid.columns ? root.morphFrom.ticks.length : 0

    Rectangle {
      required property int index
      readonly property int column: root.fromGrid && root.morphFrom && root.morphFrom.ticks && index < root.morphFrom.ticks.length
        ? Math.min(root.fromGrid.columns - 1, Math.floor(root.morphFrom.ticks[index] * root.fromGrid.columns)) : 0
      readonly property int row: root.fromGrid ? root.fromGrid.baseRow : 0
      readonly property real cellTop: Math.max(0, (row - 1) * root.pixel)
      visible: column >= root.front
      x: root.gridX + column * root.grid.pitch
      y: cellTop
      width: root.pixel
      height: Math.min(root.height, (row + 2) * root.pixel) - cellTop
      color: root.baselineColor
    }
  }

  // What is laid over the ink but under the scrub's line and dot
  // (`HeroBand.RangeMarks`).
  readonly property Item underScrub: underScrubLayer
  Item {
    id: underScrubLayer
    anchors.fill: parent
  }

  Rectangle {
    visible: root.drawable && root.scrubColumn >= 0
    x: root.gridX + root.scrubColumn * root.grid.pitch
    width: root.pixel
    height: root.height
    color: Util.alpha(root.hairlineColor, 0.3)
  }

  Rectangle {
    visible: root.drawable && root.scrubColumn >= 0 && root.grid.levels[root.scrubColumn] !== undefined
    x: root.gridX + root.scrubColumn * root.grid.pitch
    y: visible ? root.grid.levels[root.scrubColumn] * root.pixel : 0
    width: root.pixel
    height: root.pixel
    color: root.hairlineColor
  }

  // The pixel version of the smooth chart's live dot, once the columns reach
  // it: four blinks, white, colour, white, when the mark plays (`HeroBand.LiveMark`).
  Rectangle {
    id: cap
    objectName: "liveCap"
    // At the open it lights halfway through the bell's beat (`bloom`).
    visible: root.glow && root.day && root.shownGrid.newest >= 0 && root.replayX < 0 && x < curtain.x + curtain.width && root.bloomed >= 0.5
    x: root.gridX + root.shownGrid.newest * root.grid.pitch
    y: visible ? root.shownGrid.levels[root.shownGrid.newest] * root.pixel : 0
    width: root.pixel
    height: root.pixel
    color: root.hairlineColor

    SequentialAnimation {
      id: blinks
      paused: running && root.still
      loops: 4
      onRunningChanged: if (!running) cap.opacity = 1

      PropertyAction { target: cap; property: "opacity"; value: 1 }
      PauseAnimation { duration: Layout.duration(Style, 700) }
      PropertyAction { target: cap; property: "opacity"; value: 0.5 }
      PauseAnimation { duration: Layout.duration(Style, 160) }
      PropertyAction { target: cap; property: "opacity"; value: 0 }
      PauseAnimation { duration: Layout.duration(Style, 480) }
      PropertyAction { target: cap; property: "opacity"; value: 0.5 }
      PauseAnimation { duration: Layout.duration(Style, 160) }
    }
  }

  // How far the cap has come at the open's bell, 0 to 1 (`bloom`).
  property real bloomed: 1
  function bloom() {
    if (!surfaceOpen) return
    bloomAnim.restart()
  }
  NumberAnimation { id: bloomAnim; target: root; property: "bloomed"; from: 0; to: 1; duration: Layout.duration(Style, 320) }

  Look.LiveMark {
    live: root.live
    still: root.still
    seen: root.seen
    playedFor: root.initialPlayedFor
    onPlayedForChanged: root.played(playedFor)
    // The cap comes as the columns reach it; its blinks as the draw-in or
    // the wave ends.
    shown: cap.visible && root.reveal >= 1 && root.morph >= 1
    drawing: function() { return root.reveal < 1 || root.morph < 1 }
    surfaceOpen: root.surfaceOpen
    price: root.newestPrice
    burst: blinks
  }
}
