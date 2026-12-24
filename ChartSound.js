.pragma library

// The chart heard, in each look's voice: the chimes and the replay. The chimes
// are the chart as a row of bars under a hand: the pentatonic's eleven notes
// from its floor to its ceiling, so no note is sad and a down day sounds as
// kind as an up one. A replay's place runs from `from` to `to` (0..1 along the
// chart) over `seconds` on Qt's InOutSine, as ChartMotion's replay scrubs.
// The shell's engine interprets a loop that runs once, so the work per sample
// is a table read and a few sums: the place, pitch and envelope move once a
// millisecond (`STEP`), and each voice reads one cycle from a table.

var RATE = 24000
var STEP = 24
var TABLE = 1024

// Qt's Easing.InOutSine.
function inOutSine(u) {
  return -(Math.cos(Math.PI * u) - 1) / 2
}

function placeAt(t, from, to, seconds) {
  return from + (to - from) * inOutSine(Math.min(1, t / seconds))
}

// With a guard point for reading between entries.
function cycle(shape) {
  var table = new Float32Array(TABLE + 1)
  for (var i = 0; i <= TABLE; i++) table[i] = shape(i / TABLE)
  return table
}

// An RBJ low- or high-pass biquad's coefficients.
function biquad(type, f, q) {
  var w = 2 * Math.PI * f / RATE, c = Math.cos(w), s = Math.sin(w), a = s / (2 * q)
  var a0 = 1 + a
  var b0 = (type === "lp" ? (1 - c) / 2 : (1 + c) / 2) / a0
  return { b0: b0, b1: (type === "lp" ? 1 - c : -(1 + c)) / a0, b2: b0, a1: -2 * c / a0, a2: (1 - a) / a0 }
}

// The low-pass reads the high-pass's last two outputs (`hy1`, `hy2`) before
// they move on.
function band(x, low, high) {
  var h = biquad("hp", low, 0.707), l = biquad("lp", high, 0.707)
  var hx1 = 0, hx2 = 0, hy1 = 0, hy2 = 0, ly1 = 0, ly2 = 0
  for (var i = 0; i < x.length; i++) {
    var hy = h.b0 * x[i] + h.b1 * hx1 + h.b2 * hx2 - h.a1 * hy1 - h.a2 * hy2
    hx2 = hx1; hx1 = x[i]
    var ly = l.b0 * hy + l.b1 * hy1 + l.b2 * hy2 - l.a1 * ly1 - l.a2 * ly2
    hy2 = hy1; hy1 = hy; ly2 = ly1; ly1 = ly
    x[i] = ly
  }
  return x
}

// Raised-cosine edges, so neither end clicks.
function fadeEdges(x, inMs, outMs) {
  var a = Math.round(inMs / 1000 * RATE), b = Math.round(outMs / 1000 * RATE)
  for (var i = 0; i < a && i < x.length; i++) x[i] *= 0.5 - 0.5 * Math.cos(Math.PI * i / a)
  for (var j = 0; j < b && j < x.length; j++) x[x.length - 1 - j] *= 0.5 - 0.5 * Math.cos(Math.PI * j / b)
  return x
}

// `wav` applies the gain. `| 0` keeps the window whole in the engine: read as
// a fraction, it made a retro replay's levelling take 16 ms instead of 2.
function levelled(x, db) {
  var win = Math.round(0.05 * RATE) | 0, best = 0, acc = 0
  for (var i = 0; i < x.length; i++) {
    acc += x[i] * x[i]
    if (i >= win) acc -= x[i - win] * x[i - win]
    if (acc > best) best = acc
  }
  return { samples: x, gain: best > 0 ? Math.pow(10, db / 20) / Math.sqrt(best / win) : 0 }
}

// Smooth strikes the chimes as the place moves onto each bar, as a sweeping
// pointer does (`Sounds.chime`): at least 45 ms apart, none where the line
// breaks, each ringing out over what follows. A lone trade, as a thin night's
// trade, is struck as the place passes it, though no step lands on its point.
// No tick where the line crosses its baseline: a tone there, at A6, the top
// bar's pitch, reads as one more bar.
function smooth(geometry, from, to, seconds) {
  var bars = lineBars(geometry)
  var passed = loneTrades(geometry)
  var x = new Float32Array(Math.round((seconds + 0.6) * RATE))
  var gap = Math.round(0.045 * RATE), end = Math.round(seconds * RATE)
  var heard = -1, last = -gap, waiting = -1, waitingAlone = false, before = from
  var strike = function(bar, at) {
    var note = smoothBarSamples(bar), n = Math.min(note.length, x.length - at)
    // `| 0` keeps the index whole: read as a fraction, the mix runs eight
    // times as slow.
    for (var j = 0, k = at | 0; j < n; j++, k++) x[k] += note[j]
    last = at
    waiting = -1
    waitingAlone = false
  }
  // The last step lands on the replay's end, so a lone trade there is passed.
  for (var i = 0; i < end + STEP; i += STEP) {
    var place = placeAt(i / RATE, from, to, seconds)
    var bar = bars(place)
    var alone = false
    if (bar < 0) {
      bar = passed(before, place)
      alone = bar >= 0
    }
    before = place
    // Where the line lifts, a bar waiting is dropped: nothing starts there.
    // A lone trade passed waits on: the gap after it is its own.
    if (bar < 0 && !waitingAlone) waiting = -1
    if (waiting >= 0 && i >= last + gap) strike(waiting, last + gap)
    if (bar === heard) continue
    heard = bar
    if (bar < 0) continue
    if (i >= last + gap) strike(bar, i)
    else {
      waiting = bar
      waitingAlone = alone
    }
  }
  if (waiting >= 0) strike(waiting, last + gap)
  return { samples: x, gain: 1 }
}

// The bar of a lone trade (`brk` on both sides: a thin night's trade, or a
// day's only trade) passed after `a` and up to `b`, or -1. It walks on from
// where it was last asked, as a replay's place only moves on.
function loneTrades(geometry) {
  var pts = geometry ? geometry.points : [], lone = []
  for (var i = 0; i < pts.length; i++) {
    if ((i === 0 || pts[i].brk) && (i === pts.length - 1 || pts[i + 1].brk)) lone.push(pts[i])
  }
  var k = 0
  return function(a, b) {
    while (k < lone.length && lone[k].x <= a) k++
    return k < lone.length && lone[k].x <= b ? barOf(1 - lone[k].y) : -1
  }
}

// Made once: a replay strikes dozens, and the chimes are written from them.
var smoothBars = []
function smoothBarSamples(bar) {
  if (!smoothBars[bar]) {
    var sound = smoothBar(PENTATONIC[bar])
    var note = new Float32Array(sound.samples.length)
    for (var i = 0; i < note.length; i++) note[i] = sound.samples[i] * sound.gain
    smoothBars[bar] = note
  }
  return smoothBars[bar]
}

// A, B, C♯, E, F♯ over two octaves, from A4.
var PENTATONIC = [440, 493.88, 554.37, 659.25, 739.99, 880, 987.77, 1108.73, 1318.51, 1479.98, 1760]

// The NES's pulse pitches come from an 11-bit period: f = 1.789773 MHz /
// (16 (t + 1)). Snapping to it gives retro the console's slightly-off tuning.
function nesPitch(f) {
  return 1789773 / (16 * Math.round(1789773 / (16 * f)))
}

// Band-limited to 7 kHz, so nothing folds back.
function pulseTable(f) {
  var duty = 0.25, top = Math.max(1, Math.floor(7000 / f))
  return cycle(function(phase) {
    var v = 0
    for (var k = 1; k <= top; k++) v += (2 / (k * Math.PI)) * Math.sin(k * Math.PI * duty) * Math.cos(2 * Math.PI * k * (phase - duty / 2))
    return v
  })
}

// Made once: made on every replay, the tables were most of a retro replay's
// synthesis.
var pulseBars = []
function pulseBar(bar) {
  if (!pulseBars[bar]) pulseBars[bar] = pulseTable(nesPitch(PENTATONIC[bar]))
  return pulseBars[bar]
}

// Volume in the console's 16 steps, falling one step every `stepMs`.
function nesVolume(t, start, stepMs, floor) {
  return Math.max(floor, start - Math.floor(t * 1000 / stepMs)) / 15
}

// Retro plays each column the replay reaches as its lit row's note (`grid` is
// RetroChart's), silent over dark ones. A repeated note is held, its volume
// falling in the console's steps, and struck again after silence. Where a lit
// column lands across the baseline under it from the last, the noise channel
// ticks.
function retro(grid, from, to, seconds) {
  var x = new Float32Array(Math.round((seconds + 0.1) * RATE))
  var slewK = 1 - Math.exp(-1 / (0.0012 * RATE)), slew = 0
  var ph = 0, note = -1, since = 0, lastCol = -1, lastSide = 0, step = 0, wave = null, lit = false
  var ticks = []
  for (var i = 0; i < x.length; i += STEP) {
    var t = i / RATE
    var place = placeAt(t, from, to, seconds)
    // A range's start keeps the first column to itself until the scrub,
    // which reads the nearest point, leaves it; the columns then run from
    // the second (`Chart.retroColumn`).
    var col = Math.max(0, Math.min(grid.columns - 1, Math.floor(place * grid.columns)))
    if (grid.ownStart) col = place < grid.startReach ? 0 : Math.max(1, col)
    if (col !== lastCol) {
      lastCol = col
      var row = grid.levels[col]
      var wasLit = lit
      lit = row !== undefined
      if (!lit) lastSide = 0
      if (lit) {
        var next = rowBar(grid, row)
        if (next !== note || !wasLit) since = t
        if (next !== note) {
          note = next
          var f = nesPitch(PENTATONIC[note])
          wave = pulseBar(note)
          step = f / RATE * TABLE
        }
        var side = Math.sign(grid.baseRow - row)
        if (side && lastSide && side !== lastSide) ticks.push(i)
        if (side) lastSide = side
      }
    }
    var volume = !lit || t > seconds ? 0 : nesVolume(t - since, 11, 25, 6)
    var end = Math.min(x.length, i + STEP)
    if (!wave) continue
    for (var j = i; j < end; j++) {
      slew += (volume - slew) * slewK
      ph += step
      if (ph >= TABLE) ph -= TABLE
      var a = ph | 0
      x[j] = slew * (wave[a] + (wave[a + 1] - wave[a]) * (ph - a))
    }
  }
  // The noise channel: a 15-bit shift register clocked at 9 kHz.
  var noise = new Float32Array(Math.round(0.03 * RATE))
  var reg = 7, clock = 0
  for (var c = 0; c < noise.length; c++) {
    clock += 9000 / RATE
    while (clock >= 1) {
      clock -= 1
      reg = (reg >> 1) | (((reg & 1) ^ ((reg >> 1) & 1)) << 14)
    }
    noise[c] = (reg & 1) ? -1 : 1
  }
  for (var n = 0; n < ticks.length; n++) {
    for (var m = 0; m < noise.length && ticks[n] + m < x.length; m++) x[ticks[n] + m] += 0.5 * nesVolume(m / RATE, 10, 4, 0) * noise[m]
  }
  return levelled(fadeEdges(band(x, 90, 6500), 1, 4), -28)
}

// `height` 0 is the chart's floor, 1 its ceiling.
function barOf(height) {
  return Math.round(Math.max(0, Math.min(1, height)) * (PENTATONIC.length - 1))
}

// `row` 0 is the grid's top.
function rowBar(grid, row) {
  return barOf((grid.rows - 1 - row) / Math.max(1, grid.rows - 1))
}

// -1 where the chart draws nothing. Smooth reads the line's height, where the
// scrub's dot sits; retro the lit row of the scrub's `column`.
function barAt(chart, x) {
  if (x < 0) return -1
  if (chart.retro) {
    var grid = chart.grid
    if (!grid || !grid.levels) return -1
    var row = grid.levels[chart.column]
    return row === undefined ? -1 : rowBar(grid, row)
  }
  return lineBars(chart.geometry)(x)
}

// As `Chart.yAt` reads the line: -1 outside its trades and across a break
// (`brk`), where it lifts, and the trade before a stretch with no trade
// (`untraded`) across it. It walks on from where it was last asked, so a
// replay reads the line once.
function lineBars(geometry) {
  var pts = geometry ? geometry.points : [], k = 0
  return function(x) {
    if (!pts.length || x < pts[0].x || x > pts[pts.length - 1].x) return -1
    if (pts.length === 1) return barOf(1 - pts[0].y)
    if (x < pts[k].x) k = 0
    while (k < pts.length - 2 && pts[k + 1].x < x) k++
    var a = pts[k], b = pts[k + 1]
    if (b.brk && x > a.x && x < b.x) return -1
    if (b.untraded && x < b.x) return barOf(1 - a.y)
    return barOf(1 - (a.y + (b.y - a.y) * (b.x === a.x ? 0 : (x - a.x) / (b.x - a.x))))
  }
}

// Smooth's is a soft metal bar struck with felt, about half a second: a free
// bar's modes (1, 2.756, 5.404), the upper ones dying first and higher bars
// ringing shorter, as real ones do. Retro's is a pulse blip falling in the
// console's volume steps, a tenth of a second. Each sits 8 dB under the add
// sound, so a sweep's overlapping bars come to about 3 dB under it.
function chime(retro, bar) {
  return retro ? retroBar(bar) : { samples: smoothBarSamples(bar), gain: 1 }
}

function smoothBar(f) {
  var ring = 0.55
  var x = new Float32Array(Math.round(ring * RATE))
  var tau = ring / 4.6 * 1.2 * Math.sqrt(440 / f)
  var modes = [[1, 1, 1], [2.756, 0.28, 0.35], [5.404, 0.08, 0.15]]
  for (var m = 0; m < modes.length; m++) {
    // A decaying sine by its recurrence, two products a sample.
    var w = 2 * Math.PI * f * modes[m][0] / RATE
    var r = Math.exp(-1 / (tau * modes[m][2] * RATE))
    var c = 2 * r * Math.cos(w), rr = r * r
    var before = 0, last = modes[m][1] * r * Math.sin(w)
    x[1] += last
    for (var i = 2; i < x.length; i++) {
      var next = c * last - rr * before
      x[i] += next
      before = last
      last = next
    }
  }
  // The felt: a 3 ms rise; and the tail faded to nothing.
  return levelled(fadeEdges(x, 3, 50), -28)
}

function retroBar(bar) {
  var f = nesPitch(PENTATONIC[bar])
  var x = new Float32Array(Math.round(0.113 * RATE))
  var wave = pulseBar(bar), step = f / RATE * TABLE
  var slewK = 1 - Math.exp(-1 / (0.0012 * RATE)), slew = 0, ph = 0
  for (var i = 0; i < x.length; i++) {
    slew += (nesVolume(i / RATE, 9, 12, 0) - slew) * slewK
    ph += step
    if (ph >= TABLE) ph -= TABLE
    var a = ph | 0
    x[i] = slew * (wave[a] + (wave[a + 1] - wave[a]) * (ph - a))
  }
  return levelled(fadeEdges(band(x, 90, 6500), 0.5, 3), -29)
}

// 16-bit mono with a one-bit TPDF dither, in the machine's byte order, which
// on every machine Omarchy runs on is little-endian, as WAV's is.
function wav(sound) {
  var samples = sound.samples, gain = sound.gain * 32767
  var bytes = new ArrayBuffer(44 + samples.length * 2)
  var d = new DataView(bytes)
  var text = function(at, s) { for (var c = 0; c < s.length; c++) d.setUint8(at + c, s.charCodeAt(c)) }
  text(0, "RIFF"); d.setUint32(4, 36 + samples.length * 2, true); text(8, "WAVE")
  text(12, "fmt "); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true)
  d.setUint32(24, RATE, true); d.setUint32(28, RATE * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true)
  text(36, "data"); d.setUint32(40, samples.length * 2, true)
  var out = new Int16Array(bytes, 44)
  var seed = 77
  for (var i = 0; i < samples.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0
    var dither = seed / 4294967296
    seed = (seed * 1664525 + 1013904223) >>> 0
    var v = Math.round(samples[i] * gain + dither - seed / 4294967296)
    out[i] = v > 32767 ? 32767 : v < -32768 ? -32768 : v
  }
  return bytes
}

// A sound that may wake the output opens with `LEAD_IN` ms of silence while
// waking, or 0 ms once awake.
var LEAD_IN = 150

function outputAwake(now, output) {
  if (now >= output.asleepAfter) return false
  return output.awakeAt >= 0 ? now >= output.awakeAt + LEAD_IN : !output.silenceRunning && now - output.wokeAt >= 1000
}

function leadInAt(now, output) {
  return outputAwake(now, output) ? 0 : LEAD_IN
}

// A WAV with the plain 44-byte header opening with `ms` of silence.
function withLeadIn(bytes, ms) {
  var zeros = Math.round(new DataView(bytes).getUint32(24, true) * ms / 1000) * 2
  var out = new ArrayBuffer(bytes.byteLength + zeros)
  new Uint8Array(out).set(new Uint8Array(bytes, 0, 44))
  new Uint8Array(out, 44 + zeros).set(new Uint8Array(bytes, 44))
  var d = new DataView(out)
  d.setUint32(4, out.byteLength - 8, true)
  d.setUint32(40, out.byteLength - 44, true)
  return out
}

// Plain 16-bit mono silent WAV used to hold PipeWire awake during scrubbing.
function silenceWav(seconds) {
  var n = Math.max(1, Math.round(RATE * seconds))
  var bytes = new ArrayBuffer(44 + n * 2)
  var d = new DataView(bytes)
  var text = function(at, s) { for (var c = 0; c < s.length; c++) d.setUint8(at + c, s.charCodeAt(c)) }
  text(0, "RIFF"); d.setUint32(4, 36 + n * 2, true); text(8, "WAVE")
  text(12, "fmt "); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true)
  d.setUint32(24, RATE, true); d.setUint32(28, RATE * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true)
  text(36, "data"); d.setUint32(40, n * 2, true)
  return bytes
}
