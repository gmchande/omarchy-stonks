import QtQuick
import qs.Commons
import qs.Commons as Commons
import "Chart.js" as Chart
import "ChartPaint.js" as ChartPaint
import "Layout.js" as Layout
// The smooth chart, one rule for the day and every range: a dashed baseline at
// the price the change is measured from, and the line and its wash in the up
// colour above it and the down colour below, as the retro columns fall. The
// day draws the hours around its session lighter, and adds ticks at the bell
// and the night's edges, breaks, and the dot on the newest trade of what
// trades now. Its wash fades from the day's far reach to clear at the dashed
// line, under every trade. Once tonight has traded, what the number beside
// the chart doesn't count draws fainter and thinner, with no wash
// (`geometry.aside`), and the rest keeps a flat wash under the session.
// Three layers, so each paints only when what it draws changes: the
// baseline, the ink under a clip the draw-in widens, and the scrub. Another
// chart bends out of the one before (`morphFrom`, `morph`), every frame a
// chart drawn as any is.
Item {
  id: root

  property var geometry: null
  property string stock: ""
  property color upColor: Commons.Color.foreground
  property color downColor: Commons.Color.urgent
  property color baselineColor: Layout.dimmer(Commons.Color.foreground, Commons.Color.background)
  // How strongly what the number beside the chart doesn't count
  // (`geometry.aside`) draws: fainter than tonight's dim hours' 45%.
  readonly property real asideAlpha: 0.4
  // The hours around the session, on a day not set apart (`faint`): lighter
  // than the session, and still its green or red on a dark ground.
  readonly property real hoursAlpha: 0.6
  property color hairlineColor: Commons.Color.foreground
  property var up: true
  // 0..1 along the axis, or -1 when not scrubbing.
  property real scrubX: -1
  // The baseline is always there; the ink draws in from the first trade to
  // the newest.
  property real reveal: 1
  // The chart this one bends out of, and how far it has come, 0 to 1.
  property var morphFrom: null
  property real morph: 1
  // A replay's place, 0..1, or -1 without one: the ink draws in behind it.
  property real replayX: -1
  // The dot ripples while the market trades: three pulses when a new price
  // arrives or the surface opens, then it rests.
  property bool live: false
  property string newestPrice: ""
  property string initialPlayedFor: ""
  signal played(string price)
  property bool inkPainted: false
  property bool surfaceOpen: true
  property bool seen: true
  // Closing: the live mark stops where it is, and ripples again as the surface
  // opens.
  property bool still: false
  // The surface under the chart, which the wash is seen against.
  property color ground: Commons.Color.background
  // A multiple of every stroke, the dot and the pad: the screenshot lays its
  // chart out at 2 (`ShareCard`).
  property real weight: 1
  // Canvas multiplies the dashes by the line's width too: the picture's 2 on a
  // screen of any scale keeps them one length (`ShareCard`).
  property real dashUnit: weight

  readonly property bool directionKnown: typeof up === "boolean"
  readonly property color aboveColor: directionKnown ? upColor : baselineColor
  readonly property color belowColor: directionKnown ? downColor : baselineColor
  property real plotInset: 3 * weight
  readonly property real pad: Math.min(plotInset, height / 4)
  // Worked out once a change, then a frame of it at each step. A change that
  // comes mid-bend bends on from the frame on screen.
  property var bendFrom: null
  property var lastShown: null
  onMorphFromChanged: bendFrom = morphFrom && morph < 1 && lastShown ? lastShown : morphFrom
  readonly property var plan: bendFrom && geometry ? ChartPaint.plan(bendFrom, geometry) : null

  // A live tick on the same 1D day glides the newest point and live dot on the
  // digits' 260 ms beat, stopping within half a pixel.
  property var prevGeometry: null
  property string prevStock: ""
  property var tailFrom: null
  property real tailT: 1
  function endTail() {
    tailAnim.stop()
    tailT = 1
    tailFrom = null
  }
  function settle() {
    endTail()
    bloomAnim.stop()
    bloomed = 1
  }
  function tailGeometry(g, from, t) {
    if (!g || !from || !g.points || !g.points.length) return g
    var pts = g.points.slice()
    var last = pts[pts.length - 1]
    pts[pts.length - 1] = Object.assign({}, last, {
      x: from.x + (last.x - from.x) * t,
      y: from.y + (last.y - from.y) * t
    })
    return Object.assign({}, g, { points: pts })
  }
  NumberAnimation {
    id: tailAnim
    target: root
    property: "tailT"
    to: 1
    duration: Layout.duration(Style, Layout.SWITCH_MS)
    easing.type: Easing.OutCubic
    onFinished: root.endTail()
  }
  onTailTChanged: if (tailAnim.running && tailFrom && geometry) {
    var to = Chart.newestPoint(geometry)
    if (!to) { endTail(); return }
    var rem = 1 - tailT
    if (Math.hypot((to.x - tailFrom.x) * rem * (width - pad * 2), (to.y - tailFrom.y) * rem * (height - pad * 2)) < 0.5)
      endTail()
  }
  onMorphChanged: if (morph < 1 && tailAnim.running) endTail()
  onRevealChanged: if (reveal < 1 && tailAnim.running) endTail()
  onStillChanged: if (still && tailAnim.running) tailAnim.pause()
  onSeenChanged: if (!seen) Qt.callLater(function() { if (!root.seen && !root.still) root.endTail() })
  Connections {
    target: Style
    ignoreUnknownSignals: true
    function onReduceMotionChanged() { if (Style.reduceMotion) root.settle() }
  }

  readonly property var shown: plan && morph < 1
    ? ChartPaint.frame(plan, morph, moving ? width - pad * 2 : 0, moving ? height - pad * 2 : 0)
    : tailFrom && tailT < 1 && geometry ? tailGeometry(geometry, tailFrom, tailT)
    : geometry
  readonly property var lastPoint: Chart.newestPoint(shown)
  readonly property bool day: !!geometry && geometry.day === true
  // Against the dashed line under it, and in the line's own ink with none.
  readonly property color dotColor: !lastPoint || !hasBaseline ? baselineColor
    : lastPoint.y > shown.baselineY ? belowColor : aboveColor
  readonly property bool drawable: Chart.drawable(shown)
  readonly property bool hasBaseline: Chart.hasBaseline(shown)
  // The dot rides a line that had one; leaving 1D it shrinks and fades over
  // the first 35% of the bend, and returning to 1D it blooms over the last 35%.
  readonly property bool dotRides: !!plan && bendFrom.day === true && Chart.newestPoint(bendFrom) !== null
  readonly property real dotShare: !plan || morph >= 1 ? (day ? 1 : 0)
    : day ? (dotRides ? 1 : Math.max(0, Math.min(1, (morph - 0.65) / 0.35)))
    : (dotRides ? Math.max(0, 1 - morph / 0.35) : 0)
  // The draw-in sweeps from before the first trade's dot to past the
  // newest's: the line's width and a half, and a pixel.
  readonly property real inkFirst: drawable ? shown.points[0].x : 0
  readonly property real inkLast: drawable ? shown.points[shown.points.length - 1].x : 0
  readonly property real inkLeft: Math.max(0, pad + inkFirst * (width - pad * 2) - 3 * weight)
  readonly property real inkRight: Math.min(width, pad + inkLast * (width - pad * 2) + 4)
  // What is laid over the ink shows once the ink has drawn past it, and as a
  // chart bends into this one, over the second half (`HeroBand.RangeMarks`).
  readonly property real inkDrawn: curtain.width
  readonly property real marksShown: Math.max(0, Math.min(1, morph * 2 - 1))
  // Each side's wash adds the lightness the up colour's does at 16%
  // (`Layout.washAlpha`), so a down day's reads as strongly as an up day's.
  readonly property real aboveWash: Layout.washAlpha(aboveColor, upColor, ground, 0.16, 1)
  readonly property real belowWash: Layout.washAlpha(belowColor, upColor, ground, 0.16, 1)
  // The day's fade, at the day's far reach, by the same rule.
  readonly property real aboveFade: Layout.washAlpha(aboveColor, upColor, ground, 0.34, 1)
  readonly property real belowFade: Layout.washAlpha(belowColor, upColor, ground, 0.34, 1)

  // What `base` draws beyond its vertical position: width, colour, weight,
  // dashUnit, and any ahead-ticks (those past the last trade). Moving the
  // dashed line during a morph or live tail only translates `base.y` on the
  // GPU when this key hasn't changed.
  readonly property real basePad: Math.ceil(5 * weight + 2)
  readonly property real baselinePx: hasBaseline ? pad + shown.baselineY * (height - pad * 2) : 0
  readonly property string aheadTicksKey: {
    if (!hasBaseline || !shown || !shown.ticks || !shown.ticks.length) return ""
    var inkLast = shown.points && shown.points.length ? shown.points[shown.points.length - 1].x : 0
    var out = []
    for (var k = 0; k < shown.ticks.length; k++) {
      if (shown.ticks[k] <= inkLast) continue
      var a = shown.tickAlpha ? Math.round(shown.tickAlpha[k] * 255) : 255
      out.push(shown.ticks[k].toFixed(4) + ":" + a)
    }
    return out.join(",")
  }
  readonly property bool morphing: !!plan && morph < 1
  // Plain joins and one stroke pass during a morph keep 120 Hz frames under
  // budget; a resting, live-tail, held or replayed chart always draws exact.
  readonly property bool moving: !still && morphing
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
  readonly property string baseKey: hasBaseline
    ? [Math.round(width), Math.round(height), baselineColor, weight, dashUnit, aheadTicksKey,
       morphing ? "m" : Math.round((baselinePx - Math.floor(baselinePx - basePad)) * 16)].join("|")
    : ""
  onBaseKeyChanged: repaintBase()

  onShownChanged: repaintInk()
  onMovingChanged: repaintInk()
  onGeometryChanged: {
    var prev = prevGeometry
    var wasStock = prevStock
    prevGeometry = geometry
    prevStock = stock
    if (marks) marks.requestPaint()
    if (!geometry || !prev || !surfaceOpen || still || !seen || !visible
      || morph < 1 || reveal < 1 || replayX >= 0
      || Layout.duration(Style, Layout.SWITCH_MS) <= 0) {
      endTail()
      return
    }
    if (wasStock !== stock || !prev.day || !geometry.day || prev.start !== geometry.start
      || (!prev.aside) !== (!geometry.aside)) {
      endTail()
      return
    }
    var from = (tailAnim.running && lastShown ? Chart.newestPoint(lastShown) : null) || Chart.newestPoint(prev)
    var to = Chart.newestPoint(geometry)
    if (!from || !to) {
      endTail()
      return
    }
    var dx = (to.x - from.x) * (width - pad * 2)
    var dy = (to.y - from.y) * (height - pad * 2)
    if (Math.hypot(dx, dy) < 0.5) {
      endTail()
      return
    }
    tailAnim.stop()
    tailFrom = { x: from.x, y: from.y }
    tailT = 0
    tailAnim.start()
  }
  onBaselineColorChanged: repaintInk()
  onAboveWashChanged: repaintInk()
  onBelowWashChanged: repaintInk()
  onAboveFadeChanged: repaintInk()
  onBelowFadeChanged: repaintInk()
  onAboveColorChanged: repaintInk()
  onBelowColorChanged: repaintInk()
  onHairlineColorChanged: if (marks) marks.requestPaint()
  onScrubXChanged: if (marks) marks.requestPaint()

  function fractionAt(x) {
    return (x - pad) / (width - pad * 2)
  }

  function xAt(fraction) {
    return pad + fraction * (width - pad * 2)
  }

  // The trades between `x0` and `x1` and the nearest either side, which the
  // line joins to them, each with its half width or a lone trade's dot, and
  // the baseline. What is laid over the chart keeps clear of it (`HeroBand.RangeMarks`).
  function inkExtentIn(x0, x1, curveOnly) {
    var g = geometry
    var h = height - pad * 2
    var top = height
    var bottom = 0
    var reach = function(y, r) {
      top = Math.min(top, pad + y * h - r)
      bottom = Math.max(bottom, pad + y * h + r)
    }
    if (!curveOnly && g && typeof g.baselineY === "number" && isFinite(g.baselineY)) reach(g.baselineY, weight)
    var pts = g && g.points ? g.points : []
    for (var i = 0; i < pts.length; i++) {
      var lone = (i === 0 || pts[i].brk) && (i === pts.length - 1 || pts[i + 1].brk)
      var r = lone ? 3 * weight : weight
      var before = xAt(pts[Math.max(0, i - 1)].x) - r
      var after = xAt(pts[Math.min(pts.length - 1, i + 1)].x) + r
      if (after >= x0 && before <= x1) reach(pts[i].y, r)
    }
    return { top: top, bottom: bottom }
  }

  // The sizes and inks the painter reads.
  function paintStyle(canvas) {
    return {
      width: canvas.width, height: canvas.height, pad: pad, weight: weight, dashUnit: dashUnit,
      hasBaseline: hasBaseline, baselineColor: baselineColor, aboveColor: aboveColor, belowColor: belowColor,
      aboveWash: aboveWash, belowWash: belowWash, aboveFade: aboveFade, belowFade: belowFade,
      hoursAlpha: hoursAlpha, asideAlpha: asideAlpha, moving: moving, rgba: function(r, g, b, a) { return Qt.rgba(r, g, b, a) }
    }
  }

  // Strip canvas around the dashed baseline and its ahead-ticks, translated on
  // the GPU during a morph rather than repainting the full chart height.
  // During a morph, an odd stroke width paints at `basePad + 0.5` so the line
  // sits on one crisp pixel row instead of splitting across two.
  readonly property real baseStripOff: root.weight % 2 === 1 ? 0.5 : 0
  readonly property real baseY: root.morphing
    ? root.baselinePx - root.basePad - root.baseStripOff
    : Math.floor(root.baselinePx - root.basePad)
  Canvas {
    id: base
    property bool dirty: false
    visible: root.hasBaseline
    x: 0
    y: root.baseY
    width: root.width
    height: root.basePad * 2
    onPaint: {
      var ctx = getContext("2d")
      ctx.clearRect(0, 0, width, height)
      if (!root.hasBaseline) return
      var style = root.paintStyle(root)
      ChartPaint.paintBase(ctx, root.shown, style, root.baseY)
    }
  }

  Item {
    id: curtain
    width: root.replayX >= 0 ? root.width * Math.min(1, root.replayX)
      : root.reveal >= 1 ? root.width : root.inkLeft + (root.inkRight - root.inkLeft) * Math.max(0, root.reveal)
    height: root.height
    clip: root.replayX >= 0 || root.reveal < 1

    Canvas {
      id: ink
      objectName: "ink"
      property bool dirty: false
      width: root.width
      height: root.height
      onWidthChanged: root.repaintInk()
      onHeightChanged: root.repaintInk()
      onPaint: {
        var ctx = getContext("2d")
        ctx.clearRect(0, 0, width, height)
        if (!root.drawable) return
        var style = root.paintStyle(ink)
        ChartPaint.paintInk(ctx, root.shown, style)
        root.lastShown = root.shown
      }
      onPainted: root.inkPainted = true
    }
  }

  // What is laid over the ink but under the scrub's line and dot
  // (`HeroBand.RangeMarks`).
  readonly property Item underScrub: underScrubLayer
  Item {
    id: underScrubLayer
    anchors.fill: parent
  }

  // Scrub hairline and dot: built only while actively scrubbing, so at rest
  // there is no marks canvas allocated, while scrubbed renders match pixel for
  // pixel.
  readonly property Canvas marks: marksLoader.item as Canvas
  Loader {
    id: marksLoader
    anchors.fill: parent
    active: root.drawable && root.scrubX >= 0
    Binding { target: marksLoader.item; when: !!marksLoader.item; property: "owner"; value: root }
    sourceComponent: Canvas {
      property var owner: null
      onOwnerChanged: requestPaint()
      onWidthChanged: requestPaint()
      onHeightChanged: requestPaint()
      onPaint: {
        var o = owner
        var ctx = getContext("2d")
        ctx.clearRect(0, 0, width, height)
        if (!o || !o.drawable || o.scrubX < 0) return
        var pad = o.pad
        var w = width - pad * 2
        var h = height - pad * 2
        var sx = pad + o.scrubX * w
        ctx.strokeStyle = o.hairlineColor
        ctx.lineWidth = o.weight
        ctx.beginPath()
        ctx.moveTo(sx, 0)
        ctx.lineTo(sx, height)
        ctx.stroke()
        var sy = Chart.yAt(o.geometry.points, o.scrubX)
        if (sy !== null) {
          ctx.fillStyle = o.hairlineColor
          ctx.beginPath()
          ctx.arc(sx, pad + sy * h, 5 * o.weight, 0, Math.PI * 2)
          ctx.fill()
        }
      }
    }
  }

  // How far the dot has bloomed at the open's bell, 0 to 1 (`bloom`).
  property real bloomed: 1
  function bloom() {
    if (!surfaceOpen) return
    bloomAnim.restart()
  }
  NumberAnimation { id: bloomAnim; target: root; property: "bloomed"; from: 0; to: 1; duration: Layout.duration(Style, 320); easing.type: Easing.OutCubic }
  // It ends once the halo's edge is within half a pixel of its place.
  onBloomedChanged: if (bloomAnim.running && (1 - bloomed) * 0.6 * 7 * weight < 0.5) {
    bloomAnim.stop()
    bloomed = 1
  }

  // Outside the canvas, so it ripples without repainting the line: three
  // ripples, about 6 s, when the mark plays (`HeroBand.LiveMark`). A range has no dot:
  // its last bar need not be the headline trade. It shows as the ink reaches
  // it, and while a chart bends into this one, only if the old one had one.
  // At the open it blooms on the bell's beat (`bloom`).
  Item {
    id: dot
    visible: root.dotShare > 0 && root.lastPoint !== null && root.replayX < 0 && root.inkDrawn >= x
    scale: (0.4 + 0.6 * root.bloomed) * (0.4 + 0.6 * root.dotShare)
    opacity: (0.4 + 0.6 * root.bloomed) * root.dotShare
    x: root.lastPoint ? root.pad + root.lastPoint.x * (root.width - root.pad * 2) : 0
    y: root.lastPoint ? root.pad + root.lastPoint.y * (root.height - root.pad * 2) : 0

    Rectangle {
      id: halo
      objectName: "liveHalo"
      anchors.centerIn: parent
      width: 14 * root.weight
      height: 14 * root.weight
      radius: 7 * root.weight
      color: root.dotColor
      opacity: 0.25
    }

    Rectangle {
      anchors.centerIn: parent
      width: 6 * root.weight
      height: 6 * root.weight
      radius: 3 * root.weight
      color: root.dotColor
    }

    SequentialAnimation {
      id: ripples
      paused: running && root.still
      loops: 3
      onRunningChanged: if (!running) { halo.scale = 1; halo.opacity = 0.25 }

      ParallelAnimation {
        NumberAnimation { target: halo; property: "scale"; from: 1; to: Math.min(2.2, root.pad / halo.radius); duration: Layout.duration(Style, 1400); easing.type: Easing.Bezier; easing.bezierCurve: Layout.curve(Style) }
        NumberAnimation { target: halo; property: "opacity"; from: 0.35; to: 0; duration: Layout.duration(Style, 1400); easing.type: Easing.Bezier; easing.bezierCurve: Layout.curve(Style) }
      }
      PauseAnimation { duration: Layout.duration(Style, 600) }
    }
  }

  Look.LiveMark {
    live: root.live
    still: root.still
    seen: root.seen
    playedFor: root.initialPlayedFor
    onPlayedForChanged: root.played(playedFor)
    // The dot comes as the ink reaches it, and rides a bend; its burst comes
    // as the draw-in or the bend ends, where the new chart's trade is.
    shown: dot.visible && root.reveal >= 1 && root.morph >= 1
    drawing: function() { return root.reveal < 1 || root.morph < 1 }
    surfaceOpen: root.surfaceOpen
    price: root.newestPrice
    burst: ripples
  }

  component Sparkline: Item {
    id: sparkline

    property var geometry: null
    property color lineColor: Layout.dim(Commons.Color.foreground, Commons.Color.background)
    // What the number beside the line doesn't count, in a line of one colour.
    property color greyColor: lineColor
    // And in a split line: thinner and fainter, so it reads as context beside
    // the day the number counts.
    readonly property real asideAlpha: 0.5
    readonly property real asideWidth: 0.75
    property var up: null
    property color upColor: Commons.Color.foreground
    property color downColor: Commons.Color.urgent
    readonly property bool split: typeof up === "boolean"
    property color baselineColor: Layout.dimmer(Commons.Color.foreground, Commons.Color.background)
    property real lineWidth: 1.25
    // 0..1 along the session, or -1 for none.
    property real cursorX: -1
    readonly property real pad: 1.5
    // The baseline, where there is one, shows whole; the line shows to the
    // newest trade's dot.
    property real reveal: 1
    readonly property bool drawable: Chart.drawable(geometry)
    // Without it, no direction to split by.
    readonly property bool hasBaseline: Chart.hasBaseline(geometry)

    function repaintSpark() {
      if (sparkline.visible) { sparkInk.dirty = false; sparkInk.requestPaint() }
      else sparkInk.dirty = true
    }
    onVisibleChanged: if (visible && sparkInk.dirty) { sparkInk.dirty = false; sparkInk.requestPaint() }
    onGeometryChanged: { repaintSpark(); if (marks) marks.requestPaint() }
    onLineColorChanged: { repaintSpark(); if (marks) marks.requestPaint() }
    onGreyColorChanged: { repaintSpark(); if (marks) marks.requestPaint() }
    onSplitChanged: { repaintSpark(); if (marks) marks.requestPaint() }
    onUpColorChanged: { repaintSpark(); if (marks) marks.requestPaint() }
    onDownColorChanged: { repaintSpark(); if (marks) marks.requestPaint() }
    onBaselineColorChanged: repaintSpark()
    onLineWidthChanged: repaintSpark()
    onCursorXChanged: if (marks) marks.requestPaint()

    readonly property real inkRight: drawable
      ? pad + geometry.points[geometry.points.length - 1].x * (width - pad * 2) + lineWidth * 1.5 + 1 : width
    readonly property bool revealing: reveal < 1

    // A dot's sparkInk at `x`, `y` pixels down: the line's there.
    function inkAt(x, y) {
      var aside = Chart.asideAt(geometry, x)
      if (!split || !hasBaseline) return aside ? greyColor : lineColor
      var c = y <= pad + geometry.baselineY * (height - pad * 2) ? upColor : downColor
      return aside ? Qt.rgba(c.r, c.g, c.b, asideAlpha) : c
    }

    // While drawing in, the unrevealed right half of the baseline shows beside
    // the GPU clip sparkCurtain so the line never repaints per frame and the
    // baseline is never drawn twice under the sparkCurtain. At rest, `sparkInk` holds
    // both in one canvas.
    Item {
      visible: sparkline.revealing && sparkline.drawable && sparkline.hasBaseline
      x: sparkCurtain.width
      width: Math.max(0, sparkline.width - x)
      height: sparkline.height
      clip: true

      Loader {
        id: sparkBaseLoader
        x: -parent.x
        width: sparkline.width
        height: sparkline.height
        active: parent.visible
        Binding { target: sparkBaseLoader.item; when: !!sparkBaseLoader.item; property: "owner"; value: sparkline }
        sourceComponent: Canvas {
          property var owner: null
          onOwnerChanged: requestPaint()
          onWidthChanged: requestPaint()
          onHeightChanged: requestPaint()
          onPaint: {
            var o = owner
            var ctx = getContext("2d")
            ctx.clearRect(0, 0, width, height)
            if (!o || !o.hasBaseline) return
            var pad = o.pad
            ChartPaint.strokeBaseline(ctx, pad, width - pad, pad + o.geometry.baselineY * (height - pad * 2), o.baselineColor, 1, [2, 3])
          }
        }
      }
    }

    Item {
      id: sparkCurtain
      width: sparkline.revealing ? Math.round(sparkline.inkRight * Math.max(0, sparkline.reveal)) : sparkline.width
      height: sparkline.height
      clip: sparkline.revealing

      Canvas {
        id: sparkInk
        property bool dirty: false
        renderStrategy: Canvas.Immediate
        width: sparkline.width
        height: sparkline.height
        onAvailableChanged: if (available) sparkline.repaintSpark()
        onWidthChanged: sparkline.repaintSpark()
        onHeightChanged: sparkline.repaintSpark()
        onPaint: {
          var ctx = getContext("2d")
          ctx.clearRect(0, 0, width, height)
          if (!sparkline.drawable) return

          var pts = sparkline.geometry.points
          var pad = sparkline.pad
          var w = width - pad * 2
          var h = height - pad * 2

          // With no line under it, the line takes its own sparkInk (`by` null).
          var by = sparkline.hasBaseline ? pad + sparkline.geometry.baselineY * h : null
          var parts = ChartPaint.asideParts(sparkline.geometry.aside, pad, w, width)
          if (sparkline.hasBaseline) ChartPaint.strokeBaseline(ctx, pad, pad + w, by, sparkline.baselineColor, 1, [2, 3])

          ctx.lineWidth = sparkline.lineWidth
          ctx.lineJoin = "round"
          ctx.lineCap = "round"
          for (var s = 0; s < parts.length; s++) {
            if (parts[s].to <= parts[s].from) continue
            ctx.save()
            if (parts.length > 1) ChartPaint.clipTo(ctx, parts[s], height)
            var tinted = sparkline.split && by !== null
            var alpha = parts[s].aside ? sparkline.asideAlpha : 1
            if (parts[s].aside && !tinted) ctx.strokeStyle = sparkline.greyColor
            else if (tinted) ctx.strokeStyle = ChartPaint.splitInk(ctx, height, by,
              Qt.rgba(sparkline.upColor.r, sparkline.upColor.g, sparkline.upColor.b, alpha), Qt.rgba(sparkline.downColor.r, sparkline.downColor.g, sparkline.downColor.b, alpha))
            else ctx.strokeStyle = sparkline.lineColor
            if (parts[s].aside && tinted) ctx.lineWidth = sparkline.asideWidth
            ChartPaint.strokeLine(ctx, pts, pad, w, h, 1)
            ctx.restore()
          }
          // A lone trade is a dot three line widths across.
          for (var k = 0; k < pts.length; k++) {
            if (!(k === 0 || pts[k].brk) || !(k === pts.length - 1 || pts[k + 1].brk)) continue
            var dy = pad + pts[k].y * h
            ctx.fillStyle = sparkline.inkAt(pts[k].x, dy)
            ctx.beginPath()
            ctx.arc(pad + pts[k].x * w, dy, sparkline.lineWidth * 1.5, 0, Math.PI * 2)
            ctx.fill()
          }
        }
      }
    }

    // Scrub dot: built only while scrubbing, so at rest a row allocates no
    // marks canvas, while scrubbed rows match the canvas circle pixel for pixel.
    readonly property Canvas marks: sparkMarks.item as Canvas
    Loader {
      id: sparkMarks
      anchors.fill: parent
      active: sparkline.drawable && sparkline.cursorX >= 0
      Binding { target: sparkMarks.item; when: !!sparkMarks.item; property: "owner"; value: sparkline }
      sourceComponent: Canvas {
        property var owner: null
        onOwnerChanged: requestPaint()
        onWidthChanged: requestPaint()
        onHeightChanged: requestPaint()
        onPaint: {
          var o = owner
          var ctx = getContext("2d")
          ctx.clearRect(0, 0, width, height)
          if (!o || !o.drawable || o.cursorX < 0) return
          var pts = o.geometry.points
          var pad = o.pad
          var w = width - pad * 2
          var h = height - pad * 2
          var cy = Chart.yAt(pts, o.cursorX)
          if (cy !== null) {
            ctx.fillStyle = o.inkAt(o.cursorX, pad + cy * h)
            ctx.beginPath()
            ctx.arc(pad + o.cursorX * w, pad + cy * h, 2.5, 0, Math.PI * 2)
            ctx.fill()
          }
        }
      }
    }
  }
}
