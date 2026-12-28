.pragma library
// How the smooth look paints a line on a 2D canvas, for the hero's chart
// (SmoothChart) and a row's (Sparkline). Each chart keeps what is its own:
// the hero its wash, ticks and lone trades' dots, a row its draw-in and its
// dots in one ink.

// The hero's line and its wash, in `s`, the chart's sizes and inks and its
// way to make a colour (`s.rgba`, Qt's in QML). A range, or a day set apart
// (`g.aside`), keeps a flat wash under its session, up to the last regular
// trade, and none under the stretch the number beside the chart doesn't
// count. Any other day's (`even`) fades under every trade, so no hour of it
// takes an edge. A range has no extended trades. A chart turning into
// another (`Morph.frame`) is part way between the two (`g.even`, 0 to 1).
function paintInk(ctx, g, s) {
  var pad = s.pad
  var pts = g.points
  var w = s.width - pad * 2
  var h = s.height - pad * 2
  var aside = g.aside
  var even = g.day === true && !aside
  var mixed = typeof g.even === "number"
  var fadeShare = mixed ? g.even : even ? 1 : 0
  var all = function() { return true }
  var lastRegular = -1
  var minY = Infinity
  var maxY = -Infinity
  for (var n = 0; n < pts.length; n++) {
    if (!pts[n].ext) lastRegular = n
    var py = pad + pts[n].y * h
    if (py < minY) minY = py
    if (py > maxY) maxY = py
  }
  var allRuns = runs(pts, all)
  var washes = []
  if (fadeShare > 0) washes.push({ runs: allRuns, fade: true })
  if (fadeShare < 1) washes.push({ runs: lastRegular === pts.length - 1 ? allRuns : runs(pts.slice(0, lastRegular + 1), all), fade: false })
  var parts = asideParts(aside, pad, w, s.width)
  var clipped = parts.length > 1
  var by = s.hasBaseline ? pad + g.baselineY * h : null

  for (var p = 0; by !== null && p < parts.length; p++) {
    if (parts[p].aside || parts[p].to <= parts[p].from) continue
    ctx.save()
    if (clipped) clipTo(ctx, parts[p], s.height)
    for (var k = 0; k < washes.length; k++) {
      ctx.fillStyle = washes[k].fade ? fade(ctx, minY, maxY, by, s, fadeShare)
        : sides(ctx, by, s, s.aboveWash * (1 - fadeShare), s.belowWash * (1 - fadeShare), minY, maxY, 0)
      var filled = washes[k].runs
      for (var r = 0; r < filled.length; r++) {
        var run = filled[r]
        if (run.length < 2) continue
        ctx.beginPath()
        ctx.moveTo(pad + run[0].x * w, by)
        for (var i = 0; i < run.length; i++) {
          if (i > 0 && run[i].untraded) ctx.lineTo(pad + run[i].x * w, pad + run[i - 1].y * h)
          ctx.lineTo(pad + run[i].x * w, pad + run[i].y * h)
        }
        ctx.lineTo(pad + run[run.length - 1].x * w, by)
        ctx.closePath()
        ctx.fill()
      }
    }
    ctx.restore()
  }

  ctx.lineJoin = s.moving ? "bevel" : "round"
  ctx.lineCap = "round"
  ctx.lineWidth = 2 * s.weight
  // The whole series in the lighter ink, then the rest over it at full
  // (`faint`), so the hours around the session read as the quieter part of
  // one line. While moving (`s.moving`), plain joins and a single pass over
  // non-faint runs keep each frame within 120 Hz's budget; at rest, round
  // joins and the full base pass draw the exact chart. The stretch the number
  // beside the chart doesn't count keeps the sides' colours, fainter than
  // tonight's dim hours and half as thick, so it reads apart from them on a
  // dark ground, where a fainter shade alone runs into them.
  var lighter = mixed ? 0.45 + (s.hoursAlpha - 0.45) * fadeShare : even ? s.hoursAlpha : 0.45
  var strokeMargin = ctx.lineWidth + 1
  for (var q = 0; q < parts.length; q++) {
    if (parts[q].to <= parts[q].from) continue
    ctx.save()
    if (clipped) clipTo(ctx, parts[q], s.height)
    if (parts[q].aside) {
      ctx.lineWidth = s.weight
      ctx.strokeStyle = sides(ctx, by, s, s.asideAlpha, s.asideAlpha, minY, maxY, s.weight + 1)
      strokeRuns(ctx, allRuns, pad, w, h, s.dashUnit)
    } else if (s.moving) {
      var faint = faintRuns(pts)
      if (faint.length) {
        ctx.strokeStyle = sides(ctx, by, s, lighter, lighter, minY, maxY, strokeMargin)
        strokeRuns(ctx, faint, pad, w, h, s.dashUnit)
        ctx.strokeStyle = sides(ctx, by, s, 1, 1, minY, maxY, strokeMargin)
        strokeRuns(ctx, runs(pts, function(pt) { return !pt.faint }), pad, w, h, s.dashUnit)
      } else {
        ctx.strokeStyle = sides(ctx, by, s, 1, 1, minY, maxY, strokeMargin)
        strokeRuns(ctx, allRuns, pad, w, h, s.dashUnit)
      }
    } else {
      ctx.strokeStyle = sides(ctx, by, s, lighter, lighter, minY, maxY, strokeMargin)
      strokeRuns(ctx, allRuns, pad, w, h, s.dashUnit)
      ctx.strokeStyle = sides(ctx, by, s, 1, 1, minY, maxY, strokeMargin)
      strokeRuns(ctx, runs(pts, function(pt) { return !pt.faint }), pad, w, h, s.dashUnit)
    }
    ctx.restore()
  }

  // A one-trade chart's dot as it grows out of, or shrinks into, the other
  // chart's line (`Morph.frame`), to a lone trade's size.
  var lone = g.lone || []
  for (var d = 0; d < lone.length; d++) {
    var dot = lone[d].point
    var alpha = dot.faint ? lighter : 1
    ctx.fillStyle = sides(ctx, by, s, alpha, alpha)
    ctx.beginPath()
    ctx.arc(pad + dot.x * w, pad + dot.y * h, 3 * s.weight * lone[d].share, 0, Math.PI * 2)
    ctx.fill()
  }

  if (s.hasBaseline) strokeTicks(ctx, g, s, false)
}

// A point `keep` refuses, or a break (`brk`), ends a stretch.
function runs(pts, keep) {
  var out = []
  var run = []
  for (var i = 0; i < pts.length; i++) {
    if (pts[i].brk || !keep(pts[i])) {
      if (run.length) out.push(run)
      run = []
    }
    if (keep(pts[i])) run.push(pts[i])
  }
  if (run.length) out.push(run)
  return out
}

// Stretches containing faint trades, extended one trade into each adjacent
// full stretch (never across a break) so the lighter line meets the full one
// with no gap while non-faint trades stroke once.
function faintRuns(pts) {
  var out = []
  var run = []
  for (var i = 0; i < pts.length; i++) {
    if (pts[i].brk) {
      if (run.length) out.push(run)
      run = []
    }
    if (pts[i].faint) {
      if (!run.length && i > 0 && !pts[i].brk) run.push(pts[i - 1])
      run.push(pts[i])
    } else if (run.length) {
      run.push(pts[i])
      out.push(run)
      run = []
    }
  }
  if (run.length) out.push(run)
  return out
}

// One ink for both sides: stroking each line twice, clipped to each side,
// doubles the paint. When every point lies strictly on one side of `by`, a
// plain colour draws identically without a gradient shader. The dim ink is
// one share of its own colour: it reads against the full line beside it, not
// against the other side. With no line to stand against (`by` null), the
// baseline's ink.
function sides(ctx, by, s, aboveAlpha, belowAlpha, minY, maxY, margin) {
  var c = s.baselineColor
  if (by === null) return s.rgba(c.r, c.g, c.b, aboveAlpha)
  var a = s.aboveColor
  var b = s.belowColor
  var m = margin || 0
  if (maxY !== undefined && maxY + m < by) return s.rgba(a.r, a.g, a.b, aboveAlpha)
  if (minY !== undefined && minY - m > by) return s.rgba(b.r, b.g, b.b, belowAlpha)
  return splitInk(ctx, s.height, by, s.rgba(a.r, a.g, a.b, aboveAlpha), s.rgba(b.r, b.g, b.b, belowAlpha))
}

// The day's wash: strongest at its far reach on each side, clear at the
// dashed line, so it shows where the move went. Two stops at one offset
// merge, so the second sits a hair below.
function fade(ctx, minY, maxY, by, s, share) {
  var top = Math.min(by - 1, minY)
  var bottom = Math.max(by + 1, maxY)
  var stop = (by - top) / (bottom - top)
  var a = s.aboveColor
  var b = s.belowColor
  var g = ctx.createLinearGradient(0, top, 0, bottom)
  g.addColorStop(0, s.rgba(a.r, a.g, a.b, s.aboveFade * share))
  g.addColorStop(stop, s.rgba(a.r, a.g, a.b, 0))
  g.addColorStop(Math.min(1, stop + 0.0001), s.rgba(b.r, b.g, b.b, 0))
  g.addColorStop(1, s.rgba(b.r, b.g, b.b, s.belowFade * share))
  return g
}

// A lone trade, a day's only one or one beside a break, is a dot three
// times the line's width, so it reads at a glance. It never breathes: that
// is the live dot's alone.
function strokeRuns(ctx, lines, pad, w, h, dashUnit) {
  for (var r = 0; r < lines.length; r++) {
    var line = lines[r]
    if (line.length > 1) {
      strokeLine(ctx, line, pad, w, h, dashUnit)
      continue
    }
    ctx.fillStyle = ctx.strokeStyle
    ctx.beginPath()
    ctx.arc(pad + line[0].x * w, pad + line[0].y * h, ctx.lineWidth * 1.5, 0, Math.PI * 2)
    ctx.fill()
  }
}

// The dashed line and the ticks in hours still to come, which stand with it
// before the line reaches them. Drawn at `yOff` inside a strip canvas when
// given, or at full-canvas coordinates when omitted.
function paintBase(ctx, g, s, yOff) {
  var h = s.height - s.pad * 2
  var cy = s.pad + g.baselineY * h - (yOff || 0)
  strokeBaseline(ctx, s.pad, s.width - s.pad, cy, s.baselineColor,
    s.weight, [3 * s.dashUnit, 4 * s.dashUnit])
  strokeTicks(ctx, g, s, true, yOff)
}

// Ticks the line has reached draw in with it; those ahead, in hours still
// to come, are there with the baseline. A chart turning into another fades
// the old one's out and the new one's in (`g.tickAlpha`).
function strokeTicks(ctx, g, s, ahead, yOff) {
  var w = s.width - s.pad * 2
  var h = s.height - s.pad * 2
  var inkLast = g.points.length ? g.points[g.points.length - 1].x : 0
  var c = s.baselineColor
  ctx.strokeStyle = c
  ctx.lineWidth = s.weight
  var cy = s.pad + g.baselineY * h - (yOff || 0)
  for (var k = 0; k < g.ticks.length; k++) {
    if ((g.ticks[k] > inkLast) !== ahead) continue
    if (g.tickAlpha) ctx.strokeStyle = s.rgba(c.r, c.g, c.b, c.a * g.tickAlpha[k])
    var cx = s.pad + g.ticks[k] * w
    ctx.beginPath()
    ctx.moveTo(cx, cy - 4 * s.weight)
    ctx.lineTo(cx, cy + 4 * s.weight)
    ctx.stroke()
  }
}

// The chart cut across where what the number beside it doesn't count
// (`aside`, 0..1 along the axis) begins and ends, each part with whether
// it is that stretch. Without one, the chart whole.
function asideParts(aside, pad, w, width) {
  if (!aside) return [{ from: 0, to: width, aside: false }]
  var gx0 = aside.from <= 0 ? 0 : pad + aside.from * w
  var gx1 = aside.to >= 1 ? width : pad + aside.to * w
  return [{ from: 0, to: gx0, aside: false }, { from: gx0, to: gx1, aside: true }, { from: gx1, to: width, aside: false }]
}

// What follows draws only within `part`, until the context is restored.
function clipTo(ctx, part, height) {
  ctx.beginPath()
  ctx.rect(part.from, 0, part.to - part.from, height)
  ctx.clip()
}

// One ink for both sides of the dashed line at `by`: `above` over it and
// `below` under it. Two stops at one offset merge, so the second sits a
// hair below.
function splitInk(ctx, height, by, above, below) {
  var stop = Math.max(0, Math.min(1, by / height))
  var g = ctx.createLinearGradient(0, 0, 0, height)
  g.addColorStop(stop, above)
  g.addColorStop(Math.min(1, stop + 0.0001), below)
  return g
}

// The dashed line at the price the change counts from. Round ends on every
// paint: the context keeps the last paint's cap, so otherwise a first paint
// draws square dashes and repaints round.
function strokeBaseline(ctx, x0, x1, y, color, width, dash) {
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.lineCap = "round"
  ctx.setLineDash(dash)
  ctx.beginPath()
  ctx.moveTo(x0, y)
  ctx.lineTo(x1, y)
  ctx.stroke()
  ctx.setLineDash([])
}

// The line through `pts`, in the context's stroke. A break (`brk`) lifts
// the pen, and across a stretch with no trade (`untraded`) the line holds
// the trade before it, dotted, and steps to the next: dots the line's width
// across, a width apart, since the dashes count in its widths, and stretch
// by `dashUnit` in the screenshot as the baseline's do (`ShareCard`).
function strokeLine(ctx, pts, pad, w, h, dashUnit) {
  var held = []
  ctx.beginPath()
  for (var i = 0; i < pts.length; i++) {
    var x = pad + pts[i].x * w
    var y = pad + pts[i].y * h
    if (i === 0 || pts[i].brk) ctx.moveTo(x, y)
    else if (pts[i].untraded) {
      var heldY = pad + pts[i - 1].y * h
      held.push({ from: pad + pts[i - 1].x * w, to: x, y: heldY })
      ctx.moveTo(x, heldY)
      ctx.lineTo(x, y)
    } else ctx.lineTo(x, y)
  }
  ctx.stroke()
  if (!held.length) return
  ctx.setLineDash([0.01, 2 * dashUnit])
  ctx.beginPath()
  for (var d = 0; d < held.length; d++) {
    ctx.moveTo(held[d].from, held[d].y)
    ctx.lineTo(held[d].to, held[d].y)
  }
  ctx.stroke()
  ctx.setLineDash([])
}

// ---- Morph

// How a chart turns into another when the stock changes: smooth's line bends
// from one into the other (`frame`), retro's columns change one at a time
// from the left (`wave`).
//
// Smooth reads each chart along its own trades, 0 at its first and 1 at its
// last, and stands both on every place either has a trade, so the line
// between two of them is straight in both and its blend is exact: the first
// frame is the old chart and the last the new, every trade of each in
// place. What each chart sets apart (its faint hours, the stretch with no
// trade, the break at a lunch, the closed day) is a stretch along its
// trades; the old one's shrinks and the new one's grows, so a look changes
// where it is, never all at once. Every frame is a chart the smooth painter
// draws as it draws any (`SmoothPaint.paintInk`), against one dashed line.

// A morph needs a trade in each chart. A chart of one trade bends as a line
// of no length at it, the old line shrinking into its dot as the dot grows
// (`lone`), or growing out of it.
function span(g) {
  if (!g || !g.points || g.points.length < 1) return null
  var a = g.points[0].x
  var b = g.points[g.points.length - 1].x
  return b > a || g.points.length === 1 ? { a: a, b: b } : null
}

function along(s, x) {
  return s.b > s.a ? (x - s.a) / (s.b - s.a) : 0
}

function lerp(a, b, t) {
  return a + (b - a) * t
}

// One chart read along its trades: each trade's place `u`, and the stretches
// it sets apart there. A flag (`faint`, `ext`) holds before `lead`, after
// `trail`, and inside each of `inner`'s open stretches, which end at the
// unflagged trades either side, so the line between a flagged trade and the
// next is flagged too, as the painter's runs draw it. `gaps` are its breaks,
// open between the trades either side, and `holds` its stretches with no
// trade, from the trade before to the one after it.
function read(g, s) {
  var lone = g.points.length === 1
  var pts = lone ? [g.points[0], g.points[0]] : g.points
  var us = lone ? [0, 1] : pts.map(function(p) { return along(s, p.x) })
  var flags = {}
  ;["faint", "ext"].forEach(function(key) { flags[key] = stretches(pts, us, key) })
  var gaps = []
  var holds = []
  for (var i = 1; i < pts.length; i++) {
    if (pts[i].brk) gaps.push([us[i - 1], us[i]])
    else if (pts[i].untraded) holds.push([us[i - 1], us[i]])
  }
  return { g: Object.assign({}, g, { points: pts }), real: g, lone: lone, s: s, us: us, flags: flags, gaps: gaps, holds: holds }
}

function stretches(pts, us, key) {
  var first = -1
  var last = -1
  for (var i = 0; i < pts.length; i++) {
    if (pts[i][key]) continue
    if (first < 0) first = i
    last = i
  }
  // Flagged throughout: past both ends.
  if (first < 0) return { lead: 2, trail: 1, inner: [] }
  var inner = []
  for (var k = first + 1; k < last; k++) {
    if (!pts[k][key]) continue
    var from = k
    while (pts[k + 1][key]) k++
    inner.push([us[from - 1], us[k + 1]])
  }
  return { lead: first > 0 ? us[first] : 0, trail: last < pts.length - 1 ? us[last] : 1, inner: inner }
}

// Where `chart`'s line is at `u`, from its trade `k`, the first past `u`:
// held across a stretch with no trade, as the painter holds it, and straight
// across a break, so a break that closes leaves a line where it was.
function yBefore(chart, k, u) {
  var pts = chart.g.points
  if (pts[k].untraded) return pts[k - 1].y
  var f = (u - chart.us[k - 1]) / (chart.us[k] - chart.us[k - 1])
  return lerp(pts[k - 1].y, pts[k].y, f)
}

// Every place either chart has a trade, with both lines' heights there.
function places(a, b) {
  var u = [], ya = [], yb = []
  var i = 0, j = 0
  var na = a.us.length, nb = b.us.length
  while (i < na || j < nb) {
    var ua = i < na ? a.us[i] : Infinity
    var ub = j < nb ? b.us[j] : Infinity
    if (ua < ub) {
      u.push(ua); ya.push(a.g.points[i].y); yb.push(yBefore(b, j, ua)); i++
    } else if (ub < ua) {
      u.push(ub); ya.push(yBefore(a, i, ub)); yb.push(b.g.points[j].y); j++
    } else {
      u.push(ua); ya.push(a.g.points[i].y); yb.push(b.g.points[j].y); i++; j++
    }
  }
  return { u: u, ya: ya, yb: yb }
}

// The closed day set apart (`aside`) along a chart's trades. A chart without
// one has it shut where the other's touches the chart's edge.
function asideAlong(chart, aside, other) {
  var x = aside || (other.from <= 0 ? { from: other.from, to: other.from } : { from: other.to, to: other.to })
  var s = chart.s
  return { from: along(s, x.from), to: along(s, x.to), edge: x.to >= 1 }
}

function timedAside(aside, other) {
  var x = aside || (other.from <= 0 ? { from: other.from, to: other.from } : { from: other.to, to: other.to })
  return { from: x.from, to: x.to, edge: x.to >= 1 }
}

function hasTimes(g) {
  if (!g || !g.points || g.points.length < 1) return false
  for (var i = 0; i < g.points.length; i++) {
    var t = g.points[i].t
    if (typeof t !== "number" || !isFinite(t)) return false
    if (i > 0 && t < g.points[i - 1].t) return false
  }
  return true
}

function stretchesTimed(pts, us, key) {
  var n = pts.length, uMin = us[0], uMax = us[n - 1]
  var first = -1, last = -1
  for (var i = 0; i < n; i++) {
    if (pts[i][key]) continue
    if (first < 0) first = i
    last = i
  }
  if (first < 0) return { all: true, min: uMin, max: uMax, hasLead: false, lead: uMax, hasTrail: false, trail: uMin, inner: [] }
  var inner = []
  for (var k = first + 1; k < last; k++) {
    if (!pts[k][key]) continue
    var from = k
    while (pts[k + 1][key]) k++
    inner.push([us[from - 1], us[k + 1]])
  }
  return {
    all: false, min: uMin, max: uMax,
    hasLead: first > 0, lead: first > 0 ? us[first] : uMin,
    hasTrail: last < n - 1, trail: last < n - 1 ? us[last] : uMax,
    inner: inner
  }
}

function stretchesAtTimed(fa, fb, t) {
  if (fa.all && fb.all) return { lead: 2, trail: 1, inner: [] }
  if (fa.all) {
    var la = fb.hasLead ? Math.max(fa.max, fb.lead) : (fa.max < fb.min ? fb.min : 1.0001)
    var lb = fb.hasLead ? fb.lead : 0
    var tb = fb.hasTrail ? fb.trail : 1
    return { lead: lerp(la, lb, t), trail: lerp(1, tb, t), inner: shrunk(fb.inner, t) }
  }
  if (fb.all) {
    var la2 = fa.hasLead ? fa.lead : 0
    var lb2 = fa.hasLead ? Math.max(fb.max, fa.lead) : (fb.max < fa.min ? fa.min : 1.0001)
    var ta2 = fa.hasTrail ? fa.trail : 1
    return { lead: lerp(la2, lb2, t), trail: lerp(ta2, 1, t), inner: shrunk(fa.inner, 1 - t) }
  }
  var lead = !fa.hasLead && !fb.hasLead ? 0
    : fa.hasLead && fb.hasLead ? lerp(fa.lead, fb.lead, t)
    : fb.hasLead ? lerp(Math.min(fa.min, fb.lead), fb.lead, t)
    : lerp(fa.lead, Math.min(fb.min, fa.lead), t)
  var trail = !fa.hasTrail && !fb.hasTrail ? 1
    : fa.hasTrail && fb.hasTrail ? lerp(fa.trail, fb.trail, t)
    : fb.hasTrail ? lerp(Math.max(fa.max, fb.trail), fb.trail, t)
    : lerp(fa.trail, Math.max(fb.max, fa.trail), t)
  return { lead: lead, trail: trail, inner: shrunk(fa.inner, 1 - t).concat(shrunk(fb.inner, t)) }
}

function readTimed(g, uOf) {
  var pts = g.points
  var lone = pts.length === 1
  var us = pts.map(function(p) { return uOf(p.t) })
  var flags = {}
  ;["faint", "ext"].forEach(function(key) { flags[key] = stretchesTimed(pts, us, key) })
  var gaps = [], holds = []
  for (var i = 1; i < pts.length; i++) {
    if (pts[i].brk) gaps.push([us[i - 1], us[i]])
    else if (pts[i].untraded) holds.push([us[i - 1], us[i]])
  }
  return { g: g, real: g, lone: lone, us: us, min: us[0], max: us[us.length - 1], flags: flags, gaps: gaps, holds: holds }
}

function sampleAt(chart, k, u) {
  var pts = chart.g.points, n = pts.length
  if (u <= chart.us[0]) return { x: pts[0].x, y: pts[0].y }
  if (k >= n || u >= chart.us[n - 1]) return { x: pts[n - 1].x, y: pts[n - 1].y }
  if (chart.us[k] === u) return { x: pts[k].x, y: pts[k].y }
  var f = (u - chart.us[k - 1]) / (chart.us[k] - chart.us[k - 1])
  return {
    x: lerp(pts[k - 1].x, pts[k].x, f),
    y: pts[k].untraded ? pts[k - 1].y : lerp(pts[k - 1].y, pts[k].y, f)
  }
}

function placesTimed(a, b) {
  var u = [], xa = [], ya = [], xb = [], yb = []
  var i = 0, j = 0, na = a.us.length, nb = b.us.length
  var ka = 0, kb = 0
  while (i < na || j < nb) {
    var ua = i < na ? a.us[i] : Infinity
    var ub = j < nb ? b.us[j] : Infinity
    var cur = ua <= ub ? ua : ub
    while (i < na && a.us[i] === cur) i++
    while (j < nb && b.us[j] === cur) j++
    if (u.length && cur <= u[u.length - 1]) continue
    while (ka < na && a.us[ka] < cur) ka++
    while (kb < nb && b.us[kb] < cur) kb++
    var pa = sampleAt(a, ka, cur)
    var pb = sampleAt(b, kb, cur)
    u.push(cur)
    xa.push(pa.x); ya.push(pa.y)
    xb.push(pb.x); yb.push(pb.y)
  }
  return { u: u, xa: xa, ya: ya, xb: xb, yb: yb }
}

function timedSpans(list, otherMin, otherMax, share, fn) {
  var out = []
  for (var i = 0; i < list.length; i++) {
    var s = list[i]
    if (s[0] >= otherMax || s[1] <= otherMin) out.push([s[0], s[1]])
    else {
      var part = fn([s], share)
      if (part.length) out.push(part[0])
    }
  }
  return out
}

// Null when either chart can't bend; `from` and `to` are geometries the
// smooth painter draws. When `byTime` is true and both geometries carry
// timestamps, shared trades match by time so new bars unfold from the tip
// without shifting earlier trades or folding backwards.
function plan(from, to, byTime) {
  var sa = span(from)
  var sb = span(to)
  if (!sa || !sb) return null
  if (byTime && hasTimes(from) && hasTimes(to)) {
    var pa = from.points, pb = to.points
    var tMin = Math.min(pa[0].t, pb[0].t), tMax = Math.max(pa[pa.length - 1].t, pb[pb.length - 1].t)
    if (tMax > tMin) {
      var uOf = function(sec) { return (sec - tMin) / (tMax - tMin) }
      var ta = readTimed(from, uOf)
      var tb = readTimed(to, uOf)
      var tat = placesTimed(ta, tb)
      var tAside = from.aside || to.aside
        ? { a: timedAside(from.aside, to.aside), b: timedAside(to.aside, from.aside) } : null
      return { timed: true, tMin: tMin, tMax: tMax, a: ta, b: tb, u: tat.u, xa: tat.xa, xb: tat.xb, ya: tat.ya, yb: tat.yb, aside: tAside }
    }
    var sameT = plan(from, to, false)
    if (sameT) { sameT.keepTimes = true; sameT.tMin = tMin; sameT.tMax = tMax }
    return sameT
  }
  var a = read(from, sa)
  var b = read(to, sb)
  var at = places(a, b)
  var aside = from.aside || to.aside
    ? { a: asideAlong(a, from.aside, to.aside), b: asideAlong(b, to.aside, from.aside) } : null
  return { a: a, b: b, u: at.u, ya: at.ya, yb: at.yb, aside: aside }
}

// The open stretches of `list` at `share` of their width, about their
// middles, as [from, to].
function shrunk(list, share) {
  var out = []
  if (share <= 0) return out
  for (var i = 0; i < list.length; i++) {
    var mid = (list[i][0] + list[i][1]) / 2
    var half = (list[i][1] - list[i][0]) / 2 * share
    out.push([mid - half, mid + half])
  }
  return out
}

// A hold ends at the trade the line steps to, so it shrinks toward it.
function toEnd(list, share) {
  var out = []
  if (share <= 0) return out
  for (var i = 0; i < list.length; i++) out.push([list[i][1] - (list[i][1] - list[i][0]) * share, list[i][1]])
  return out
}

function joined(list) {
  list.sort(function(p, q) { return p[0] - q[0] })
  var out = []
  for (var i = 0; i < list.length; i++) {
    var last = out[out.length - 1]
    if (last && list[i][0] <= last[1]) last[1] = Math.max(last[1], list[i][1])
    else out.push(list[i].slice())
  }
  return out
}

function joinedHolds(list) {
  var live = []
  for (var i = 0; i < list.length; i++) if (list[i][1] > list[i][0]) live.push(list[i])
  return joined(live)
}

function joinedOpen(list) {
  var live = []
  for (var i = 0; i < list.length; i++) if (list[i][1] > list[i][0]) live.push(list[i])
  live.sort(function(p, q) { return p[0] - q[0] })
  var out = []
  for (var j = 0; j < live.length; j++) {
    var last = out[out.length - 1]
    if (last && live[j][0] < last[1]) last[1] = Math.max(last[1], live[j][1])
    else out.push(live[j].slice())
  }
  return out
}

// A flag's stretches `t` of the way: the old chart's leading and trailing
// ones move to the new one's, and those between shrink and grow.
function stretchesAt(fa, fb, t) {
  return { lead: lerp(fa.lead, fb.lead, t), trail: lerp(fa.trail, fb.trail, t), inner: shrunk(fa.inner, 1 - t).concat(shrunk(fb.inner, t)) }
}

function evenness(g) {
  if (typeof g.even === "number") return g.even
  return g.day && !g.aside ? 1 : 0
}

// Keeps every vertex needed so no omitted point lies more than `eps` logical
// pixels from the kept segments, preserving every endpoint, break, untraded
// step, and flag transition.
function simplifySpan(points, startA, startB, scaleX, scaleY, eps2, keep) {
  var stack = [startA, startB]
  while (stack.length > 0) {
    var b = stack.pop()
    var a = stack.pop()
    var maxD2 = 0
    var idx = -1
    var ax = points[a].x * scaleX
    var ay = points[a].y * scaleY
    var dx = points[b].x * scaleX - ax
    var dy = points[b].y * scaleY - ay
    var len2 = dx * dx + dy * dy
    for (var i = a + 1; i < b; i++) {
      var px = points[i].x * scaleX - ax
      var py = points[i].y * scaleY - ay
      var d2
      if (len2 === 0) {
        d2 = px * px + py * py
      } else {
        var f = (px * dx + py * dy) / len2
        if (f < 0) f = 0
        else if (f > 1) f = 1
        var ex = px - f * dx
        var ey = py - f * dy
        d2 = ex * ex + ey * ey
      }
      if (d2 > maxD2) {
        maxD2 = d2
        idx = i
      }
    }
    if (maxD2 > eps2 && idx >= 0) {
      keep[idx] = true
      if (b - idx > 1) { stack.push(idx); stack.push(b) }
      if (idx - a > 1) { stack.push(a); stack.push(idx) }
    }
  }
}

function simplify(points, plotW, plotH, epsPx) {
  var n = points.length
  if (!(epsPx > 0) || !(plotW > 0) || !(plotH > 0) || n <= 2) return points
  var keep = new Array(n)
  keep[0] = true
  keep[n - 1] = true
  for (var i = 1; i < n - 1; i++) {
    var prev = points[i - 1], cur = points[i], next = points[i + 1]
    if (cur.brk || cur.untraded || next.brk || next.untraded
      || cur.faint !== prev.faint || cur.faint !== next.faint
      || cur.ext !== prev.ext || cur.ext !== next.ext) {
      keep[i] = true
    }
  }
  var eps2 = epsPx * epsPx
  var start = 0
  for (var j = 1; j < n; j++) {
    if (!keep[j]) continue
    if (j - start > 1) simplifySpan(points, start, j, plotW, plotH, eps2, keep)
    start = j
  }
  var out = []
  for (var k = 0; k < n; k++) if (keep[k]) out.push(points[k])
  return out
}

// The chart `t` of the way from `plan`'s old one to its new one, a frame of
// the eased motion. When `plotW` and `plotH` are given, intermediate frames
// drop vertices that stay within a sub-pixel tolerance that tightens to zero
// at both ends, cutting morph paint work without a jump at handover.
function frame(p, t, plotW, plotH) {
  if (t <= 0) return p.a.real
  if (t >= 1) return p.b.real
  var a = p.a, b = p.b
  var gaps = p.timed
    ? joined(timedSpans(a.gaps, b.min, b.max, 1 - t, shrunk).concat(timedSpans(b.gaps, a.min, a.max, t, shrunk)))
    : joined(shrunk(a.gaps, 1 - t).concat(shrunk(b.gaps, t)))
  var holds = p.timed
    ? timedSpans(a.holds, b.min, b.max, 1 - t, toEnd).concat(timedSpans(b.holds, a.min, a.max, t, toEnd))
    : toEnd(a.holds, 1 - t).concat(toEnd(b.holds, t))
  var faint = p.timed ? stretchesAtTimed(a.flags.faint, b.flags.faint, t) : stretchesAt(a.flags.faint, b.flags.faint, t)
  var ext = p.timed ? stretchesAtTimed(a.flags.ext, b.flags.ext, t) : stretchesAt(a.flags.ext, b.flags.ext, t)
  var xLinear = p.timed ? null : function(u) { return lerp(a.s.a + u * (a.s.b - a.s.a), b.s.a + u * (b.s.b - b.s.a), t) }
  var xBetween = function(k, u) {
    if (!p.timed) return xLinear(u)
    var f = (u - p.u[k - 1]) / (p.u[k] - p.u[k - 1])
    return lerp(lerp(p.xa[k - 1], p.xa[k], f), lerp(p.xb[k - 1], p.xb[k], f), t)
  }
  var yAt = function(k, u) {
    // Between places `k - 1` and `k`.
    var f = (u - p.u[k - 1]) / (p.u[k] - p.u[k - 1])
    return lerp(lerp(p.ya[k - 1], p.ya[k], f), lerp(p.yb[k - 1], p.yb[k], f), t)
  }
  // The line's places this frame: every place either chart has a trade, and
  // each edge of a stretch, so an edge glides between trades rather than
  // stepping from one to the next.
  var cuts = []
  ;[faint, ext].forEach(function(f) {
    cuts.push(f.lead, f.trail)
    f.inner.forEach(function(s) { cuts.push(s[0], s[1]) })
  })
  holds.forEach(function(h) { cuts.push(h[0]) })
  gaps.forEach(function(s) { cuts.push(s[0], s[1]) })
  cuts = cuts.filter(function(c) { return c > 0 && c < 1 }).sort(function(x, y) { return x - y })
  var us = []
  var xs = []
  var ys = []
  var c = 0
  for (var k = 0; k < p.u.length; k++) {
    for (; c < cuts.length && cuts[c] <= p.u[k]; c++) {
      if (cuts[c] < p.u[k] && cuts[c] > us[us.length - 1]) {
        us.push(cuts[c])
        xs.push(xBetween(k, cuts[c]))
        ys.push(yAt(k, cuts[c]))
      }
    }
    us.push(p.u[k])
    xs.push(p.timed ? lerp(p.xa[k], p.xb[k], t) : xLinear(p.u[k]))
    ys.push(lerp(p.ya[k], p.yb[k], t))
  }
  // Places inside a break are left out, and the one at its far edge starts
  // the line again.
  var mergedHolds = joinedHolds(holds)
  var faintInner = joinedOpen(faint.inner)
  var extInner = joinedOpen(ext.inner)
  var stampTime = p.timed || p.keepTimes
  var points = []
  var aLonePt = null, bLonePt = null
  var g = 0, h = 0, fi = 0, ei = 0
  for (var i = 0; i < us.length; i++) {
    var u = us[i]
    while (g < gaps.length && gaps[g][1] < u) g++
    var gap = gaps[g]
    if (gap && u > gap[0] && u < gap[1]) continue
    var brk = !!gap && u === gap[1]
    while (h < mergedHolds.length && mergedHolds[h][1] < u) h++
    while (fi < faintInner.length && faintInner[fi][1] <= u) fi++
    while (ei < extInner.length && extInner[ei][1] <= u) ei++
    var pt = {
      x: xs[i],
      y: ys[i],
      brk: brk,
      untraded: !brk && h < mergedHolds.length && u > mergedHolds[h][0] && u <= mergedHolds[h][1],
      faint: u < faint.lead || u > faint.trail || (fi < faintInner.length && u > faintInner[fi][0] && u < faintInner[fi][1]),
      ext: u < ext.lead || u > ext.trail || (ei < extInner.length && u > extInner[ei][0] && u < extInner[ei][1])
    }
    if (stampTime) pt.t = p.tMin + u * (p.tMax - p.tMin)
    if (p.timed && a.lone && u === a.us[0]) aLonePt = pt
    if (p.timed && b.lone && u === b.us[0]) bLonePt = pt
    points.push(pt)
  }
  if (plotW > 0 && plotH > 0) {
    var eps = Math.min(1.0, 1.5 * Math.pow(Math.min(t, 1 - t), 1 / 3))
    points = simplify(points, plotW, plotH, eps)
  }
  var ticks = a.g.ticks.concat(b.g.ticks)
  var tickAlpha = a.g.ticks.map(function(x, i) { return (a.g.tickAlpha ? a.g.tickAlpha[i] : 1) * (1 - t) })
    .concat(b.g.ticks.map(function() { return t }))
  var aside = null
  if (p.aside) {
    var from = p.timed ? lerp(p.aside.a.from, p.aside.b.from, t) : xLinear(lerp(p.aside.a.from, p.aside.b.from, t))
    var to = p.aside.a.edge && p.aside.b.edge ? 1
      : (p.timed ? lerp(p.aside.a.to, p.aside.b.to, t) : xLinear(lerp(p.aside.a.to, p.aside.b.to, t)))
    aside = { from: from, to: to }
  }
  // A close line only while both charts have one: a chart with none stays
  // in the line's own ink until the other is on screen whole.
  var baselined = isFinite(a.g.baselineY) && a.g.baselineY !== null && isFinite(b.g.baselineY) && b.g.baselineY !== null
  // A one-trade chart's dot, the size it has come to (`share`).
  var lone = []
  if (a.lone) lone.push({ point: aLonePt || points[0], share: 1 - t })
  if (b.lone) lone.push({ point: bLonePt || points[points.length - 1], share: t })
  return {
    points: points,
    baselineY: baselined ? lerp(a.g.baselineY, b.g.baselineY, t) : null,
    aside: aside,
    even: lerp(evenness(a.g), evenness(b.g), t),
    ticks: ticks,
    tickAlpha: tickAlpha,
    lone: lone,
    lo: b.g.lo, hi: b.g.hi, start: b.g.start, end: b.g.end,
    day: b.g.day
  }
}

// Retro's grid `front` columns into the wave: the new chart's columns left
// of it and the old one's from it on (`olds`), each with its own dashed
// row, or none where its chart has no close (`based`), so every cell stands
// on the line drawn under it. The old one may be a wave itself, cut short by
// this one. During a same-chart refresh (`keepCap`), the newest cap stays lit.
function wave(from, to, front, keepCap) {
  if (front <= 0) return from
  if (front >= to.columns) return to
  var g = Object.assign({}, to, { levels: [], above: [], dim: [], faint: [], aside: [], baseRows: [], baseds: [], evens: [], olds: [] })
  for (var c = 0; c < to.columns; c++) {
    var src = c < front ? to : from
    g.levels[c] = src.levels[c]
    g.above[c] = src.above[c]
    g.dim[c] = src.dim[c]
    g.faint[c] = src.faint[c]
    g.aside[c] = src.aside ? src.aside[c] : c >= src.asideFrom && c < src.asideTo
    g.baseRows[c] = src.baseRows ? src.baseRows[c] : src.baseRow
    g.baseds[c] = src.baseds ? src.baseds[c] : src.based
    g.evens[c] = src.evens ? src.evens[c] : !!src.even
    g.olds[c] = c >= front
  }
  g.tickCols = (to.tickCols || []).filter(function(tc) { return tc.col < front })
    .concat((from.tickCols || []).filter(function(tc) { return tc.col >= front }))
  // The newest trade's cap waits for a switch wave to pass it, and stays lit
  // across a same-chart refresh wave.
  g.newest = to.newest < front ? to.newest : (keepCap && from.newest >= front ? from.newest : -1)
  return g
}
