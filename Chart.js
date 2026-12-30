.pragma library
.import "Calendar.js" as Calendar
.import "Format.js" as Format
.import "History.js" as History
.import "Market.js" as Market
.import "Overnight.js" as Overnight
.import "Quote.js" as Quote
// Which chart a view shows (the day, or a range), and how it is laid out and
// scrubbed. Knows nothing of parsing, settings, or colour.

// The chart a view shows, `symbol` on `range`, or null while it is on its way.
// The day waits for its quote and, for a US stock or ETF, for Robinhood's
// trades (`dayDrawn`); a range for its history and the quote, since the
// headline is never the last bar. A range ends on the day's newest price
// since the close, and never waits for it. `histories` holds answers only, so
// what is drawn stays while a refetch is out and after one fails. A failed
// first fetch is an answer: a quote's shows the symbol alone, and a range's
// has the day stand in (`failed`). `latest` is the newest trade of all, or
// null where the quote's own last trade is it.
function viewChart(symbol, range, quotes, entries, histories, nights, calendars, dayClock, lastTrades) {
  if (!symbol) return null
  var quote = quotes[symbol] || null
  var quoteFailed = !quote && !!entries[symbol] && entries[symbol].status === "failed"
  if (!quote && !quoteFailed) return null
  var chart = { symbol: symbol, range: range, quote: quote, day: null, latest: null, history: null, failed: false, tradesAtNight: false }
  if (quote) {
    var drawn = dayDrawn(symbol, quote, nights, calendars, dayClock)
    if (drawn.waiting && range === "1D") return null
    if (drawn.waiting && lastTrades) {
      var quoted = Overnight.quotedNight(lastTrades[symbol], Overnight.overnightMarket(calendars))
      if (quoted) {
        var built = dayChart(heldDay(quote, null, true) || quote, quoted, calendars, dayClock)
        drawn = { day: built.day, latest: built.latest, tradesAtNight: true, waiting: false }
      }
    }
    chart.day = drawn.day
    chart.latest = drawn.latest
    chart.tradesAtNight = drawn.tradesAtNight
  }
  if (range === "1D" || !quote) return chart
  var entry = histories[History.historyKey(symbol, range)]
  if (!entry) return null
  if (entry.history) {
    var trade = Overnight.newestTrade(quote, chart.latest, calendars, chart.day)
    // On a listing's first day, Yahoo counts every range from its offer price.
    var offered = Quote.listingDay(quote) && Quote.sameClose(entry.history.baseline, quote.prevClose)
    var history = offered ? Object.assign({}, entry.history, { offered: true }) : entry.history
    chart.history = History.withNewest(history, trade, trade ? Market.tradeClock(quote, trade.t, calendars) : null)
  } else chart.failed = true
  return chart
}

// The chart, row and pill draw the same day. US stocks and ETFs wait
// for Robinhood's answer to tell whether they trade at night. Without
// `nights`, as in a harness, they use Yahoo's day alone. Joined hours
// run to `dayClock`, the shell's clock in five-minute steps (js).
// Other listings take the new day at its first trade (`Quote.tailDay`).
// All can hold the previous day through the first bars (`heldDay`).
function dayDrawn(symbol, quote, nights, calendars, dayClock) {
  var us = Overnight.hasOvernight(quote, calendars)
  var night = us && nights ? nights[symbol] : null
  var cal = us ? Calendar.calendarFor(calendars, quote) : null
  var atNight = !!night && Overnight.tradesAtNight(night, cal)
  var held = heldDay(quote, atNight ? night.bars : null, us)
  var out = { day: Quote.tailDay(quote) || held || quote, latest: null, tradesAtNight: atNight, waiting: false }
  if (!us) return out
  if (atNight) {
    var built = dayChart(held || quote, night, calendars, dayClock)
    out.day = built.day
    out.latest = built.latest
  } else if (night || !nights) out.day = sessionDay(held || quote, dayClock, cal)
  else out.waiting = true
  return out
}

// Null while the day waits on Robinhood, as the chart does, so a line draws
// once, in the shape it keeps until a new price changes it.
function lineDay(symbol, quote, nights, calendars, dayClock) {
  var drawn = dayDrawn(symbol, quote, nights, calendars, dayClock)
  return drawn.waiting ? null : drawn.day
}

// A listing's newest trade, measured from the dashed line of the day its
// chart draws. While a listing out of sight waits on Robinhood's fuller
// trades, its quote's night trade (`lastTrades`) stands in if tonight
// traded, else Yahoo's own trades. It reads the listing's quote, its
// night's trades and reach, and its last trade, and nothing else.
function newestTradeOf(symbol, quote, nights, calendars, lastTrades) {
  if (!quote || !Overnight.hasOvernight(quote, calendars)) return null
  var drawn = dayDrawn(symbol, quote, nights, calendars)
  if (drawn.waiting) {
    var quoted = lastTrades ? Overnight.quotedNight(lastTrades[symbol], Overnight.overnightMarket(calendars)) : null
    drawn = dayChart(quote, quoted || NO_ANSWER, calendars)
  }
  return Overnight.newestTrade(quote, drawn.latest, calendars, drawn.day)
}

// Robinhood's answer before it comes (`Overnight.overnightAnswer`'s shape).
var NO_ANSWER = { bars: [], from: null, through: null }

// x runs by the clock from the first trade or the open, whichever is
// earlier, through at least the regular close. For a US stock or ETF the
// first trade after the close makes room for the rest of the evening
// until it ends (`tradedAxis`). `ext` marks trades
// outside the regular session. `dim` marks those that don't trade now: the
// extended hours, or on a day lit where it trades now (`litFrom`),
// every trade before that, and a row's columns light what it leaves. The
// dot sits on the newest trade, lit or not, the one the price on top shows.
// `faint` marks what the panel's chart draws lighter: the extended hours,
// so the session stays full at any hour, or once the closed day is set
// apart (`aside`), as `dim`.
// `brk` lifts the line across hours of the exchange's day that take room,
// such as Tokyo's lunch, which Yahoo sends inside one 09:00 to 15:30
// session. Hours that take no room (`axis.skip`), such as a weekend, are no
// break: the line runs across them. Neither is a stretch with no trade, as a
// thin night or pre-market leaves: more than half an hour of room between two
// trades, which `Overnight.fillsBetween` calls a stretch too. The line holds
// the trade before it there and steps to the one after (`untraded`), where a
// slope would draw trading that never happened. The scale holds every trade
// and the close, so the baseline stays in view.
//
// Once tonight has traded (`nightBell`), the day holds two closes, and
// the one dashed line is the close just gone, which the number beside the
// chart counts from, so the day before the bell is set aside (`aside`).
// The scale holds both closes, so nothing moves when one look turns into
// the other. Given the day's `ends`, it holds them too, past the closes the
// line joins, with only a hair to spare (`viewEnds`).
function chartGeometry(quote, calendars, ends) {
  var pts = quote.points
  var axis = chartSpan(quote)
  var reg = quote.session.regular
  var breaks = reg ? Calendar.sessionBreaks(Calendar.calendarFor(calendars, quote), reg.start) : []
  var across = function(a, b) {
    return breaks.some(function(gap) { return a <= gap.start && b >= gap.end })
  }
  // An unknown close has no place on the scale: as zero it would flatten the
  // day against a baseline.
  var dayBase = Quote.dayBase(quote)
  var bell = nightBell(quote)
  // Known apart from the day's: Yahoo can send the close without the one before.
  var gone = bell !== null ? Quote.regularClose(quote) : null
  var stepped = Format.isFiniteNumber(gone)
  var base = stepped ? gone : dayBase
  var known = Format.isFiniteNumber(base)
  var lo = known ? base : (pts.length ? pts[0].p : 0)
  var hi = lo
  if (stepped) { lo = Math.min(lo, gone); hi = Math.max(hi, gone) }
  if (Format.isFiniteNumber(dayBase)) { lo = Math.min(lo, dayBase); hi = Math.max(hi, dayBase) }
  for (var j = 0; j < pts.length; j++) {
    if (pts[j].p < lo) lo = pts[j].p
    if (pts[j].p > hi) hi = pts[j].p
  }
  if (ends) { lo = Math.min(lo, ends.low.p); hi = Math.max(hi, ends.high.p) }
  var pad = (hi - lo) * (ends ? 0.02 : 0.08) || 0.5
  lo -= pad; hi += pad
  var lit = quote.litFrom !== undefined && quote.litFrom !== null
  var out = []
  for (var k = 0; k < pts.length; k++) {
    var session = Quote.pointSession(quote, pts[k])
    var dim = lit ? pts[k].t < quote.litFrom : session !== "reg"
    var prev = k > 0 ? pts[k - 1] : null
    var brk = !!prev && across(prev.t, pts[k].t)
    out.push({
      x: axisFraction(axis, pts[k].t),
      y: 1 - (pts[k].p - lo) / (hi - lo),
      t: pts[k].t,
      ext: session !== "reg",
      dim: dim,
      faint: stepped ? dim : session !== "reg",
      brk: brk,
      untraded: !!prev && !brk && clockRoom(axis, pts[k].t) - clockRoom(axis, prev.t) > Overnight.HOLE_SLOTS * Overnight.SLOT
    })
  }
  var ticks = []
  for (var n = 0; n < axis.ticks.length; n++) {
    var x = axisFraction(axis, axis.ticks[n])
    if (x > 0 && x < 1) ticks.push(x)
  }
  var bellX = stepped ? axisFraction(axis, bell) : 0
  return {
    points: out,
    baselineY: known ? 1 - (base - lo) / (hi - lo) : null,
    aside: stepped ? { from: 0, to: bellX } : null,
    ticks: ticks,
    lo: lo, hi: hi, start: axis.start, end: axis.end,
    day: true
  }
}

// The high and low of the line on show, each its price, when it traded, the
// exchange's clock then, and what the chart says beside it (`text`). Null
// where either isn't known yet, or one price is both. A range's are
// `History.rangeEnds`; its year reads as the 52 weeks beside it do.
function viewEnds(chart, calendars) {
  if (!chart || !chart.quote || !chart.day) return null
  var quote = chart.quote
  var year = chart.range === "1Y" && !!chart.history
  var ends = chart.range !== "1D" && chart.history
    ? History.rangeEnds(chart.history, null, quote, shownTrades(chart, calendars)) : dayEnds(chart.day)
  var reads = function(end) { return Quote.yearPrice(end.p, quote.priceDigits) }
  if (!ends || !(reads(ends.high) > reads(ends.low))) return null
  var said = function(end) {
    var p = year ? reads(end) : end.p
    return { p: p, t: end.t, clock: Market.tradeClock(quote, end.t, calendars), text: Quote.priceText(quote, p) }
  }
  return { high: said(ends.high), low: said(ends.low) }
}

// Every trade the day has, the newest of all among them.
function shownTrades(chart, calendars) {
  var newest = Overnight.newestTrade(chart.quote, chart.latest, calendars, chart.day)
  return (chart.day.trades || chart.day.points).concat(newest ? [newest] : [])
}

// The day's: the furthest its session's bars went (`Quote.reached`), or a
// trade drawn that went further. Around the session only the trades drawn
// count, as its bars carry stray highs and lows no one traded. Null before a
// second trade, and while a price-only answer (`closesOnly`) can't say how
// far the day's bars went past its closes.
function dayEnds(day) {
  var pts = day.points
  if (pts.length < 2) return null
  var reads = function(p) { return Quote.yearPrice(p, day.priceDigits) }
  var reg = day.session.regular
  var own = !!reg && day.figuresDay >= reg.start && day.figuresDay <= reg.end
  var furthest = function(way, bar, price) {
    var end = pts.reduce(function(a, b) { return way * (b.p - a.p) > 0 ? b : a })
    if (own && bar && way * (reads(bar.p) - reads(end.p)) >= 0) return { p: bar.p, t: bar.t }
    return own && !bar && Format.isFiniteNumber(price) && way * (reads(price) - reads(end.p)) > 0 ? null : { p: end.p, t: end.t }
  }
  var high = furthest(1, Quote.reached(day, true), day.dayHigh)
  var low = furthest(-1, Quote.reached(day, false), day.dayLow)
  return high && low ? { high: high, low: low } : null
}

// The chart on show laid out for the panel, its line drawn through its high
// and low (`g.ends`). `room` (`Layout.chartRoom`) is the share of its height
// kept clear at the top and the foot for their prices, and for the volume
// under them (`g.volumes`), where the listing has any. None for a picture,
// which names neither.
function heroGeometry(chart, calendars, room) {
  if (!chart) return null
  var history = chart.range !== "1D" ? chart.history : null
  if (!history && !chart.day) return null
  var ends = viewEnds(chart, calendars)
  var g = history ? History.historyGeometry(history, ends) : chartGeometry(chart.day, calendars, ends)
  g.ends = throughEnds(g, ends)
  g.volumes = room && room.lane > 0 ? volumeBars(chart, history) : []
  if (!room) return g
  // The live dot's halo takes a little more.
  var beside = function(end) { return end && end.live ? room.live : 0 }
  var top = room.top + beside(g.ends && g.ends.high)
  var foot = room.foot + beside(g.ends && g.ends.low) + (g.volumes.length ? room.lane : 0)
  var into = function(y) { return top + y * (1 - top - foot) }
  g.points.forEach(function(p) { p.y = into(p.y) })
  if (g.ends) [g.ends.high, g.ends.low].forEach(function(end) { end.y = into(end.y) })
  if (g.baselineY !== null) g.baselineY = into(g.baselineY)
  return g
}

// Takes the line through its high and low, and says where each stands on it
// (`x`, `y`). An end takes its own bar's place (`taken`): the bar traded there
// too. A close that must stay keeps its point, with the end's beside it:
// the newest price, a bar that holds both ends, and the next bar where the
// end is a trade between two of a range's. That point stands a hundredth of
// the way back to the bar before, or on from the first bar, so a bend can
// tell the two apart. Only a bend reads its `t`: a scrub reads the end's own.
// An end beside the day's newest price is `live`: it shares the place with
// the dot.
function throughEnds(g, ends) {
  var bars = g.points
  var last = bars.length - 1
  if (!ends || last < 1) return null
  var barOf = function(t) {
    var k = bars.findIndex(function(p) { return p.t >= t })
    return k < 0 ? last : k
  }
  var at = { high: barOf(ends.high.t), low: barOf(ends.low.t) }
  var placed = {}
  var beside = bars.map(function() { return [] })
  ;["high", "low"].forEach(function(key) {
    var k = at[key]
    var bar = bars[k]
    var y = heightOf(g, ends[key].p)
    var taken = bar.t === ends[key].t && (Math.abs(y - bar.y) < 1e-9 || (k !== last && at.high !== at.low))
    placed[key] = Object.assign({}, ends[key], { x: bar.x, y: y, taken: taken, live: g.day && bar.x > bars[last].x - 0.03 })
    if (taken) bar.y = y
    else beside[k].push(Object.assign({}, bar, { y: y }))
  })
  g.points = []
  bars.forEach(function(bar, k) {
    var from = bars[k > 0 ? k - 1 : 0]
    var to = bars[k > 0 ? k : 1]
    beside[k].forEach(function(end, i) {
      var step = 0.01 * (k > 0 ? i - beside[k].length : i + 1)
      end.x += (to.x - from.x) * step
      end.t += (to.t - from.t) * step
    })
    // A break or a stretch with no trade ends at the first of them.
    ;(k > 0 ? beside[k].concat([bar]) : [bar].concat(beside[k])).forEach(function(p, i) {
      if (i > 0) p.brk = p.untraded = false
      g.points.push(p)
    })
  })
  return placed
}

// Where a price stands on a chart's own scale, 0 at its top.
function heightOf(g, price) {
  var scale = g.log ? Math.log : function(p) { return p }
  var lo = scale(g.lo)
  return 1 - (scale(price) - lo) / (scale(g.hi) - lo)
}

// Each bar's shares and its place along the chart. An empty list where Yahoo
// counts none, as for an index, a yield, a currency, or a coin within a day.
function volumeBars(chart, history) {
  if (chart.quote && !Quote.countsVolume(chart.quote)) return []
  var bars = history ? history.bars : chart.day.points
  return bars.map(function(bar, i) {
    return history ? { x: i / Math.max(1, bars.length - 1), v: History.barVolume(history, bar) }
      : { x: fractionAtTime(chart.day, bar.t), v: bar.v > 0 ? bar.v : null }
  }).filter(function(bar) { return bar.v !== null && bar.x >= 0 })
}

// Those bars gathered into `columns`, each the share of the fullest, 0 to 1.
// `columnOf` places one along the chart.
function volumeColumns(volumes, columns, columnOf) {
  var out = []
  for (var c = 0; c < columns; c++) out.push(0)
  ;(volumes || []).forEach(function(bar) { out[columnOf(bar.x)] += bar.v })
  var most = Math.max.apply(null, out)
  return most > 0 ? out.map(function(v) { return v / most }) : out
}

// One trade draws: the first after midnight is a dot on its day, or a cell.
function drawable(geometry) {
  return !!geometry && !!geometry.points && geometry.points.length >= 1
}

// The dashed baseline draws with no trade too, as on a day nobody traded.
// It is unknown for a quote without a previous close, and for a range on a
// log scale whose close before it is below zero, as oil's was in 2020.
function hasBaseline(geometry) {
  return !!geometry && typeof geometry.baselineY === "number" && isFinite(geometry.baselineY)
}

// Whether `x` is in the stretch the number beside the chart doesn't count
// (`chartGeometry`'s `aside`).
function asideAt(geometry, x) {
  var aside = geometry.aside
  return !!aside && x >= aside.from && (x < aside.to || aside.to >= 1)
}

function sameAside(a, b) {
  return (!a) === (!b) && (!a || (a.from === b.from && a.to === b.to))
}

// Whether two geometries share the same axis, vertical range, baseline, and
// aside bounds, so retro cells can update in place without sweeping a wave.
function sameScale(a, b) {
  return !!a && !!b && a.day === b.day && a.start === b.start && a.end === b.end
    && a.lo === b.lo && a.hi === b.hi && a.baselineY === b.baselineY && sameAside(a.aside, b.aside)
}

// Whether two geometries draw identically (within optional `eps`), so a quiet
// refresh or three-decimal spark rounding starts no bend.
function sameGeometry(a, b, eps) {
  if (a === b) return true
  if (!a || !b || a.day !== b.day || !sameAside(a.aside, b.aside)) return false
  var tol = eps > 0 ? eps : 0
  if (a.baselineY !== b.baselineY) {
    if (!(tol > 0 && hasBaseline(a) && hasBaseline(b) && Math.abs(a.baselineY - b.baselineY) <= tol)) return false
  }
  var ta = a.ticks || [], tb = b.ticks || []
  if (ta.length !== tb.length) return false
  for (var t = 0; t < ta.length; t++) if (Math.abs(ta[t] - tb[t]) > tol) return false
  var pa = a.points || [], pb = b.points || []
  if (pa.length !== pb.length) return false
  for (var i = 0; i < pa.length; i++) {
    var x = pa[i], y = pb[i]
    if (Math.abs(x.x - y.x) > tol || Math.abs(x.y - y.y) > tol
        || !!x.ext !== !!y.ext || !!x.dim !== !!y.dim || !!x.faint !== !!y.faint
        || !!x.brk !== !!y.brk || !!x.untraded !== !!y.untraded) return false
  }
  return true
}

// Without the drawing: a scrub step asks it of every row. A quote with the
// coming day's pre-market after its day runs on to its newest trade, the hours
// between taking no room (`skip`).
function chartSpan(quote) {
  if (quote.axis) return quote.axis
  var reg = Quote.regularOrTrades(quote)
  var pts = quote.points
  var start = Math.min(pts.length ? pts[0].t : reg.start, reg.start)
  var end = Math.max(reg.end, pts.length ? pts[pts.length - 1].t : reg.end)
  var tail = Quote.tailStart(quote)
  if (tail === null) return { start: start, end: end, ticks: [reg.end] }
  return { start: start, end: end, ticks: [reg.end, tail], skip: end >= tail ? { from: Quote.dayEnd(quote), to: tail } : null }
}

function axisFraction(axis, t) {
  return clockRoom(axis, t) / Math.max(1, clockRoom(axis, axis.end))
}

// The hours `axis.skip` covers take no room.
function clockRoom(axis, t) {
  var skipped = axis.skip ? Math.max(0, Format.clamp(t, axis.skip.from, axis.skip.to) - axis.skip.from) : 0
  return t - axis.start - skipped
}

// `clockRoom`'s inverse: the moment `room` along the axis. Where the skipped
// hours join, the later side's, where trading resumes.
function clockAt(axis, room) {
  var t = axis.start + room
  return axis.skip && t >= axis.skip.from ? t + Math.max(0, axis.skip.to - axis.skip.from) : t
}

function timeAtFraction(quote, fraction) {
  var axis = chartSpan(quote)
  return Math.round(clockAt(axis, Format.clamp(fraction, 0, 1) * clockRoom(axis, axis.end)))
}

// -1 off the day.
function fractionAtTime(quote, t) {
  var axis = chartSpan(quote)
  if (t < axis.start || t > axis.end) return -1
  return axisFraction(axis, t)
}

// Where a row's dot sits while scrubbed at `t`: on the line where the price
// its figures read sits (`Quote.readingAt`), its trade or the close's bell,
// never between two trades, where the line's slope is no price anyone
// paid. -1 before the first trade (`Figures.listRow`).
function tradeFraction(quote, t) {
  var at = Quote.readingAt(quote, t).at
  return at === null ? -1 : fractionAtTime(quote, at)
}

// Five minutes of room a step, so one crosses the hours that take none, kept
// on the day and no later than `last`, the last trade.
function stepTime(quote, t, steps, last) {
  var axis = chartSpan(quote)
  return Format.clamp(clockAt(axis, clockRoom(axis, t) + steps * 300), axis.start, last || axis.end)
}

// Retro's cells for a chart `width` by `height`, of `pixel` cells `gap`
// apart: each column's level, whether it is dim, which side of the close
// it is on (`above`), the newest trade's column (`newest`), the baseline's
// row, and the columns from `asideFrom` to before `asideTo`, which draw
// aside (`chartGeometry`'s `aside`). The last trade in a column wins: the
// price at the end of that stretch. A column between two trades the line
// joins holds the one before it; a break (`brk`) and a stretch with no trade
// (`untraded`) leave columns dark. With no previous close known (`based`
// false), the columns stand on the floor. A column's side is its own
// price's against the close, unrounded, as smooth's line is: a price a hair
// under the close, on the close's row, is below; one at the close is above,
// as smooth's line there is up. The chart's high and low each light the row
// they reached (`g.ends`, as `{ col, row }`), whatever its column's last trade
// was, but never over the newest trade's column or each other's: an end that
// finds its column taken stands in the one before.
function retroGrid(geometry, width, height, pixel, gap) {
  var pitch = pixel + gap
  var columns = Math.max(1, Math.floor(width / pitch))
  var g = { pitch: pitch, columns: columns, rows: Math.max(1, Math.floor(height / pixel)), baseRow: 0, asideFrom: columns, asideTo: columns, levels: [], above: [], dim: [], faint: [], newest: -1, based: false, even: false, tickCols: [] }
  if (!geometry || !geometry.points) return g
  g.based = hasBaseline(geometry)
  g.baseRow = g.based ? Math.round(geometry.baselineY * (g.rows - 1)) : g.rows - 1
  g.even = geometry.day === true && !geometry.aside
  var aside = geometry.aside
  if (aside) {
    g.asideFrom = Math.floor(aside.from * columns)
    g.asideTo = aside.to >= 1 ? columns : Math.floor(aside.to * columns)
  }
  if (g.based && geometry.ticks) {
    for (var ti = 0; ti < geometry.ticks.length; ti++)
      g.tickCols.push({ col: Math.min(columns - 1, Math.floor(geometry.ticks[ti] * columns)), row: g.baseRow })
  }
  var pts = geometry.points
  var last = -1
  for (var i = 0; i < pts.length; i++) {
    var col = retroColumn(g, pts[i].x)
    for (var held = last + 1; i > 0 && !pts[i].brk && !pts[i].untraded && held < col; held++) {
      g.levels[held] = g.levels[last]
      g.above[held] = g.above[last]
      g.dim[held] = g.dim[last]
      g.faint[held] = g.faint[last]
    }
    g.levels[col] = Math.round(pts[i].y * (g.rows - 1))
    g.above[col] = pts[i].y <= (hasBaseline(geometry) ? geometry.baselineY : 1)
    g.dim[col] = pts[i].dim
    g.faint[col] = pts[i].faint
    last = col
  }
  g.newest = last
  var ends = geometry.ends
  if (ends) {
    g.ends = {}
    var full = [last]
    ;["high", "low"].forEach(function(key) {
      var end = ends[key]
      var col = retroColumn(g, end.x)
      while (full.indexOf(col) >= 0 && col > 0) col--
      while (full.indexOf(col) >= 0 && col < last) col++
      var row = Math.round(end.y * (g.rows - 1))
      g.ends[key] = { col: col, row: row }
      if (full.indexOf(col) >= 0) return
      full.push(col)
      if (g.levels[col] === undefined) {
        g.dim[col] = g.dim[last]
        g.faint[col] = g.faint[last]
      }
      g.levels[col] = row
      g.above[col] = end.y <= (g.based ? geometry.baselineY : 1)
    })
  }
  return g
}

// The column a place `x` along the chart stands in: a point's, a scrub's or
// a replay's.
function retroColumn(g, x) {
  return Math.max(0, Math.min(g.columns - 1, Math.floor(x * g.columns)))
}

// Where the dot sits: the newest trade, the one the price on top shows,
// whether it trades now or not.
function newestPoint(geometry) {
  if (!geometry || !geometry.points || !geometry.points.length) return null
  return geometry.points[geometry.points.length - 1]
}

// Null past the line and across a break, where the line lifts. Across a
// stretch with no trade, the trade before it, as the line holds it.
function yAt(points, x) {
  if (!points || !points.length) return null
  if (x < points[0].x || x > points[points.length - 1].x) return null
  if (points.length === 1) return points[0].y
  var lo = 1, hi = points.length - 1
  while (lo < hi) {
    var mid = (lo + hi) >> 1
    if (points[mid].x < x) lo = mid + 1
    else hi = mid
  }
  var a = points[lo - 1], b = points[lo]
  if (b.brk && x > a.x && x < b.x) return null
  if (b.untraded && x < b.x) return a.y
  var f = b.x === a.x ? 0 : (x - a.x) / (b.x - a.x)
  return a.y + (b.y - a.y) * f
}


// ---- Carried close

// For minutes after an open, Yahoo's answers can still count the day from
// the close before last. Each quote carries the last close Stonks saw
// (`closeSeen`, saved with it) for the next session to count from. Such an
// answer can also still hold the last close as its price, at the new day's
// time: Yahoo restating the last session, or a trade at its close, which
// its answers can't tell apart (a spark answer has no volume). The move is
// left out until Yahoo's base moves on, and so is the day's open, the same
// restatement, until a chart answer has the day's own. A split or a
// dividend moves Yahoo's base, and Yahoo's stands. A Stonks that holds no
// close from the session before leaves the move out until Yahoo has caught
// up (`CATCH_UP`): no field of Yahoo's answers names that close at every
// open. Without a calendar, a close held from before a weekday with no
// session seen may be a holiday's eve, a missed day's, or, where the week
// starts on Sunday, Thursday's: the move is left out only while Yahoo still
// counts from the close before the one held. A stock that doesn't trade
// again can't show Yahoo catching up, so the clock ends the wait too
// (`BEHIND`). A US stock's day turns at 04:00, hours before its first
// trade: a calendar with a pre-market keeps Yahoo's, and so does a listing
// with no calendar and no close held, which may be one.
function carryClose(previous, quote, calendars, now) {
  if (!quote || quote.crypto || quote.instrumentType === "INDEX" || !quote.session.regular) return quote
  quote = settledFuture(previous, quote)
  if (quote.before) quote = Object.assign({}, quote, { before: Object.assign({}, quote.before, { base: heldBase(previous, quote.before) }) })
  var cal = Calendar.calendarFor(calendars, quote)
  if (cal && cal.pre) return quote
  // The next quote reads the close from this one, so an unchanged answer
  // after the bell stays unchanged.
  var seen = previous && !sessionClose(quote, cal) ? sessionClose(previous, cal) || previous.closeSeen || null : null
  var reg = quote.session.regular
  var head = Quote.headlineQuote(quote)
  var traded = !!head && head.source === "quote" && head.t !== null && head.t >= reg.start
  var held = !!seen && nextSession(quote, seen.day, reg.start, cal)
  var behind = traded && !!seen && quote.prevClose === seen.before && seen.before !== seen.close
  var stale = behind && held
  var restated = stale && head.price === seen.close
  var first = traded ? firstTrade(quote, head) : null
  var unknown = traded && !held && (!!cal || behind) && head.t < first + CATCH_UP && now < first + CATCH_UP + BEHIND
  if (!seen && !unknown) return quote
  var carried = seen ? Object.assign({}, quote, { closeSeen: seen }) : quote
  // Yahoo restating the last close: no move, and no open, until it moves on.
  if (restated) {
    var verdict = quote.verdict && Object.assign({}, quote.verdict, { open: null, openSession: null })
    return Object.assign({}, carried, { prevClose: null, dayOpen: null, openSession: null, verdict: verdict })
  }
  // No close held from the session before: no move until Yahoo catches up.
  if (unknown) return Object.assign({}, carried, { prevClose: null })
  // Yahoo still counting from the close before last: the move counts from
  // the close seen.
  if (stale) return Object.assign({}, carried, { prevClose: seen.close })
  return carried
}

// A future's day that is over names no close to count from once Yahoo's has
// moved on to the day's own settle (`Quote.closeMovedOn`). It keeps the one
// Stonks held for that day while it traded, and none where Stonks held none:
// "—" says the move isn't known, where 0.00% would say the day was flat. A
// quote held from before this was known, whose close is its own price on a
// day that is over, holds Yahoo's moved-on close and counts as none.
function settledFuture(previous, quote) {
  if (quote.instrumentType !== "FUTURE" || quote.prevClose !== null || !quote.wholeDay) return quote
  var same = !!previous && !!previous.session && !!previous.session.regular
    && previous.session.regular.start === quote.session.regular.start
  var held = same && Format.isFiniteNumber(previous.prevClose) && !(previous.wholeDay && previous.prevClose === previous.price)
  return held ? Object.assign({}, quote, { prevClose: previous.prevClose }) : quote
}

// A trade at the end of Yahoo's day is the session's close, and so is one in
// the closing auction its calendar names (`closingAuction`, minutes before
// the close), where only that auction trades: Sydney's last trade comes at
// 16:10, two minutes before Yahoo's day ends. A market with no closing
// auction, as Börse Frankfurt, whose last trade comes minutes before its
// 22:00, closes on the last trade in an answer that came once the day's
// trades had settled (`closesOnLastTrade`, `Quote.SETTLED`), as Yahoo's
// delay for it is no longer. Any trade before may not be the last, as
// Yahoo's answers from Tokyo and London run 15 minutes late.
function sessionClose(quote, cal) {
  var reg = quote.session && quote.session.regular
  var head = Quote.headlineQuote(quote)
  return reg && head && head.source === "quote" && head.t !== null && Format.isFiniteNumber(quote.prevClose)
    && (head.t >= closeFrom(reg, cal) || (!!cal && !!cal.closesOnLastTrade && !!quote.settled))
    ? { day: reg.start, close: head.price, before: quote.prevClose } : null
}

function closeFrom(reg, cal) {
  if (!cal || !cal.closingAuction) return reg.end
  var segs = Calendar.segmentsOn(cal, Calendar.dateStringOf(Calendar.localDate(reg.start, cal)))
  return segs.length ? Math.min(reg.end, segs[segs.length - 1].end - cal.closingAuction * 60) : reg.end
}

// Whether the session `to` starts is the next after the one `from` starts:
// by the listing's calendar where it covers the day, so Tuesday's follows
// Friday's over a Monday holiday, else by weekdays.
function nextSession(quote, from, to, cal) {
  var date = function(t) { return Calendar.dateStringOf(Calendar.localDate(t, cal)) }
  if (cal && Calendar.covers(cal, date(from)) && Calendar.covers(cal, date(to))) {
    var open = Calendar.nextOpen(cal, Calendar.epochAt(cal, Calendar.nextDateString(date(from)), "00:00"))
    return !!open && open.dateString === date(to)
  }
  var day = function(t) { return Math.floor((t + Quote.clockAt(quote, t).offset) / 86400) }
  var weekday = new Date(day(from) * 86400000).getUTCDay()
  return day(to) - day(from) === (weekday === 5 ? 3 : weekday === 6 ? 2 : 1)
}

// Toyota's answers at Tokyo's open on Monday 2 November counted from
// Thursday's close until its trades reached 09:05, five minutes after the
// first; Shell's at London's on Tuesday 3 November were right by 08:05.
// Twice that, from the first trade Yahoo sent: its bar, else the quote.
var CATCH_UP = 10 * 60

// Yahoo's answers from Tokyo and London ran 15 minutes behind the clock,
// Toronto's not at all, so by then Yahoo's trades have caught up, whether
// or not the stock traded again.
var BEHIND = 15 * 60

function firstTrade(quote, head) {
  var pts = Quote.regularPoints(quote)
  return pts.length ? pts[0].t : head.t
}

// One or two trades of a day just begun, scaled to the chart's height, draw
// a line from top to bottom, or a crash from the close. So until the day has
// `FIRST_BARS`, the 1D chart holds the day just closed, abroad or in New
// York, asked for in two days meanwhile (`Asks.twoDays`), as it was drawn
// before the open, with the new day's trades joined after it as a
// pre-market joins a day (`Quote.tailDay`); a US stock's then draws from the
// held day's open, with its night and pre-market (`dayChart`,
// `sessionDay`). The close before it is the one Stonks drew before the
// open (`heldBase`). The new day's trades count from its close, the
// panel's dashed line, as for tonight's trades (`nightBell`).
// Yahoo gives volume only for the new day.
// Each is left out where unknown (`held`). Robinhood's trades of the new
// session (`bars`, where the stock trades at night) count toward its
// first bars too, so a chart that has them doesn't hold the day again once
// Yahoo's two-day answer comes. A US stock's (`pre`) count from its
// pre-market, so a day whose pre-market traded holds nothing at the open.
// A trade an hour past the open ends the hold however few came before
// (`HOLD_LIMIT`), as `heldWindow` judges by its reach: a two-day answer
// comes later too, as a listing's first, or in a batch with one that wants
// two.
function heldDay(quote, bars, pre) {
  if (!quote.before || reachedHoldLimit(quote, bars) || !firstMinutes(quote, bars, pre)) return null
  var close = quote.prevClose
  var known = Format.isFiniteNumber(close)
  return Object.assign({}, quote, {
    session: quote.before.session,
    next: quote.session,
    before: null,
    held: true,
    tonight: known ? Quote.periodsStart(quote.session) : null,
    points: quote.before.points.concat(quote.points.map(function(p) { return Object.assign({}, p, { s: Quote.pointSession(quote, p) }) })),
    prevClose: Format.isFiniteNumber(quote.before.base) ? quote.before.base : null,
    price: close,
    marketTime: known ? quote.before.session.regular.end : null,
    dayOpen: quote.before.dayOpen,
    openSession: quote.before.openSession,
    figuresDay: quote.before.session.regular ? quote.before.session.regular.start : null,
    dayLow: Format.isFiniteNumber(quote.before.dayLow) ? quote.before.dayLow : null,
    dayHigh: Format.isFiniteNumber(quote.before.dayHigh) ? quote.before.dayHigh : null,
    lowBar: Quote.reached(quote.before, false),
    highBar: Quote.reached(quote.before, true),
    volume: null
  })
}

// Three of Yahoo's five-minute bars, ten minutes of the day, by when its move
// shows (`CATCH_UP`). Yahoo's echo of its quote, off the grid, is no bar.
var FIRST_BARS = 3

// Whether the new day is still in its first minutes: its session's, or
// for a US stock (`pre`) its day's from 04:00, Yahoo's trades with
// Robinhood's of the session (`bars`). Robinhood's pre-market bars don't
// count, since the chart draws them only where Yahoo has none for a while
// (`Overnight.allTrades`), and abroad nor do Yahoo's, as London's echo of
// its close at 07:20 is no trade.
function firstMinutes(quote, bars, pre) {
  var start = pre ? Quote.periodsStart(quote.session) : quote.session.regular.start
  var end = Quote.dayEnd(quote)
  return firstBars(sessionTrades(quote.points, bars, start, end), start)
}

// Yahoo's `points` from `start` and Robinhood's session `bars`, before `end`.
function sessionTrades(points, bars, start, end) {
  var regular = (bars || []).filter(function(b) { return b.s === "reg" })
  return points.concat(regular).filter(function(p) { return p.t >= start && p.t < end })
}

// Whether `trades` of a session opening at `open` are still its first
// minutes' (`FIRST_BARS`), Yahoo's and Robinhood's together, a bar each
// slot: a 1D chart that has the new session's first trades from Robinhood
// before Yahoo's two-day answer comes holds the day before as `heldDay`
// will (`dayChart`).
function firstBars(trades, open) {
  var slots = {}
  var count = 0
  for (var i = 0; i < trades.length; i++) {
    var t = trades[i].t
    if (t >= open && (t - open) % Quote.BAR === 0 && !slots[t]) {
      slots[t] = true
      count++
    }
  }
  return count < FIRST_BARS
}

// Yahoo's first bars came up to half an hour after the open in the saved
// answers, Sydney's three only after it. A listing with fewer an hour after
// its open trades too seldom to wait for, and is drawn as it trades.
var HOLD_LIMIT = 60 * 60

// Whether the new day's trades, Yahoo's or Robinhood's, reach an hour past
// its open.
function reachedHoldLimit(quote, bars) {
  var reg = quote.session.regular
  var newest = function(list) { return list && list.length ? list[list.length - 1].t : -Infinity }
  return !!reg && Math.max(newest(quote.points), newest(bars)) >= reg.start + HOLD_LIMIT
}

// The dashed line of the day before `quote`'s, as the quote Stonks held drew
// it: no field of Yahoo's answers names it at every open, as Tokyo's two-day
// answer gave that day's own close as the close before it.
function heldBase(previous, before) {
  var day = before.session.regular.start
  if (!previous || !previous.session.regular) return null
  if (previous.session.regular.start === day) return Quote.dayBase(previous)
  return previous.before && previous.before.session.regular.start === day ? previous.before.base : null
}


// ---- 1D chart day
// open, with what has traded since joined at its end. For a stock that
// trades at night, dayChart combines Yahoo's day with Robinhood's trades.
// Otherwise sessionDay uses Yahoo's alone.

// Where the trades joined to the day that closed, tonight's or the coming
// day's pre-market, start counting from its close: its bell, so its after
// hours read against that close too. So do a day abroad's first trades
// joined to the day before it, where that close is known
// (`heldDay`). Null before the first trade joined, and on any
// other day.
function nightBell(day) {
  var pts = day && day.points ? day.points : []
  var last = pts.length ? pts[pts.length - 1] : null
  if (!last || !day.tonight || !day.session.regular || last.t < day.tonight) return null
  return day.session.regular.end
}

// From the pre-market to the next night's open, or with no night after it,
// to the post-market's close; `open` is its bell. Null on a day the market
// is shut, or past the calendar.
function dayWindow(cal, date) {
  var next = Calendar.nextDateString(date)
  var nextKind = Calendar.dayKind(cal, next).kind
  if (Calendar.dayKind(cal, date).kind !== "open" || nextKind === "unknown") return null
  return {
    date: date,
    start: Calendar.epochAt(cal, date, cal.pre.open),
    open: Calendar.segmentsOn(cal, date)[0].start,
    end: nextKind === "open" ? Calendar.epochAt(cal, date, cal.overnight.open) : Calendar.postClose(cal, date)
  }
}

// The day drawn: the last whose open has come (`edge`), so a day takes the
// chart at its open, a quiet stock's too, and stays through the weekend or
// holiday after it. Null past the calendar.
function drawnWindow(cal, edge) {
  var date = Overnight.marketDayAt(cal, edge).date
  for (var i = 0; i < 10; i++, date = Calendar.previousDateString(date)) {
    var kind = Calendar.dayKind(cal, date).kind
    if (kind === "unknown") return null
    if (kind !== "open") continue
    var win = dayWindow(cal, date)
    if (!win || edge >= win.open) return win
  }
  return null
}

// A day later than Yahoo's own still in its first minutes, as Robinhood's
// trades give them before Yahoo's answer has turned, holds the day before,
// as `heldDay` will once that answer comes, counting the same
// bars from 04:00, so the chart never turns to one trade and back.
function heldWindow(cal, quote, bars, reach, win) {
  if (!win || win.open <= quote.session.regular.start || reach >= win.open + HOLD_LIMIT) return win
  var day = sessionTrades(quote.points, bars, win.start, win.end)
  return firstBars(day, win.start) ? drawnWindow(cal, win.start - 1) : win
}

// Once the market trades again after the day's end, tonight and then the
// coming day's pre-market join it until that day's open, from where it
// trades again (`from`): the shut hours between, such as a weekend's, take
// no room (`skip`). Null while the day runs, and while the market is shut
// after it.
function joinedHours(cal, win, edge) {
  var next = edge >= win.end ? Calendar.nextOpen(cal, win.end) : null
  var from = next ? Math.max(win.end, Overnight.marketDay(cal, next.dateString).start) : null
  if (from === null || edge < from) return null
  return { from: from, opens: next.t, date: next.dateString, skip: from > win.end ? { from: win.end, to: from } : null }
}

function windowSession(cal, quote, win) {
  var on = function(s) { return !!s && !!s.regular && Calendar.dateStringOf(Calendar.localDate(s.regular.start, cal)) === win.date }
  if (on(quote.session)) return quote.session
  if (on(quote.next)) return Market.clampedSession(quote.next, cal)
  var segs = Calendar.segmentsOn(cal, win.date)
  var open = segs[0].start
  var close = segs[segs.length - 1].end
  return { pre: { start: Calendar.epochAt(cal, win.date, cal.pre.open), end: open }, regular: { start: open, end: close },
    post: { start: close, end: Calendar.postClose(cal, win.date) } }
}

// Keep the whole regular session, even on a day with no trades. The first
// pre-market trade sets the left edge. A trade past the bell opens up the
// evening until the day ends, when the last trade sets the right edge.
function tradedAxis(points, reg, dayEnd, over) {
  var first = points.length ? points[0].t : reg.start
  var last = points.length ? points[points.length - 1].t : reg.end
  return {
    start: Math.min(first, reg.start),
    end: last > reg.end && !over ? Math.max(dayEnd, last) : Math.max(reg.end, last),
    ticks: [reg.start, reg.end]
  }
}

var LIT_SESSIONS = ["pre", "post", "overnight"]

// Read from the trades, never the clock, so a night with no trade yet
// stays dim: on a day that closed (`tonight`), only joined trades light,
// the coming session's too while the chart holds the day
// (`heldDay`).
function litFrom(points, tonight, over) {
  var last = points.length ? points[points.length - 1] : null
  if (!last || over || (tonight !== null ? last.t < tonight : LIT_SESSIONS.indexOf(last.s) < 0)) return null
  var i = points.length - 1
  while (i > 0 && points[i - 1].s === last.s) i--
  return points[i].t
}

// How far the day reaches: `now`, the shell's clock, while it is no later
// than the end of the trading day after the newest answer's (`reach`), so
// joined hours run on to now; past that the answers are stale, and their
// own day stays, as it does without a clock.
function dayEdge(cal, reach, now) {
  var win = now > reach ? drawnWindow(cal, reach) : null
  var next = win ? Calendar.nextOpen(cal, win.open) : null
  var after = next ? dayWindow(cal, next.dateString) : null
  return after && now < after.end ? now : reach
}

// `day` is shaped as a quote, so the chart and a scrub read it as they
// read Yahoo's; the day's figures stay the quote's. `now`, the shell's
// clock five minutes at a time, carries joined hours on to now
// (`dayEdge`); without it, as where only the newest
// price is wanted (`Chart.newestTradeOf`) or a harness gives no clock, the
// newest answer stands in for it. The day turns once the answers reach the
// next open, never before Yahoo's own day has (`quote.next`, the coming
// day held as a tail until its first trade), and a day held through the
// next one's first minutes (`heldDay`) stays, with that day's
// first trades joined at its end, as it does when Robinhood has those
// trades before Yahoo's answer has any (`heldWindow`).
function dayChart(quote, answer, calendars, now) {
  var cal = Calendar.calendarFor(calendars, quote)
  if (!cal || !cal.overnight || !quote.session.regular) return { day: quote, latest: null }
  // allTrades labels each trade with its session, so it needs the early bell too.
  var yahoo = Market.clampedSession(quote.session, cal)
  if (yahoo !== quote.session) quote = Object.assign({}, quote, { session: yahoo })
  var all = Overnight.allTrades(quote, answer.bars, cal)
  var latest = all.length ? all[all.length - 1] : null
  var reach = latest ? Math.max(latest.t, answer.through !== null ? answer.through : latest.t) : quote.session.regular.start
  var edge = dayEdge(cal, reach, now)
  var coming = quote.next && quote.next.regular ? quote.next.regular.start : Infinity
  var win = quote.held ? dayWindow(cal, Calendar.dateStringOf(Calendar.localDate(quote.session.regular.start, cal)))
    : heldWindow(cal, quote, answer.bars, reach, drawnWindow(cal, Math.min(reach, coming - 1)))
  if (!win) return { day: quote, latest: latest }
  var joined = joinedHours(cal, win, edge)
  var session = windowSession(cal, quote, win)
  var own = session === quote.session
  // Yahoo's quote, still the day's close after Yahoo's day has turned, says
  // the close before that day too.
  var head = Quote.headlineQuote(quote)
  var closedOn = !!head && head.t !== null && head.t >= win.start && head.t < (joined ? joined.opens : win.end)
  var points = all.filter(function(p) { return p.t >= win.start })
  var opened = Overnight.marketDay(cal, win.date).start
  // Over once Robinhood's bars reach the day's end or Yahoo's day is whole.
  var reachedEnd = answer.through !== null && answer.through + Overnight.SLOT >= win.end
  var over = !joined && (reachedEnd || (own && !!quote.wholeDay))
  var reg = session.regular
  if (reg.start !== win.open) {
    var segs = Calendar.segmentsOn(cal, win.date)
    reg = { start: segs[0].start, end: segs[segs.length - 1].end }
  }
  var axis = tradedAxis(points, reg, win.end, over)
  // A quiet chart can end before the day's last hour does (`Figures.dayNote`).
  axis.closes = joined ? joined.opens : win.end
  if (joined) {
    axis.end = edge
    axis.ticks.push(joined.from, Calendar.epochAt(cal, joined.date, "00:00"), Calendar.epochAt(cal, joined.date, cal.overnight.close), joined.opens)
    if (joined.skip) axis.skip = joined.skip
  }
  var tonight = joined ? joined.from : null
  return {
    day: Object.assign({}, quote, {
      session: session,
      next: null,
      points: points,
      // The low and high include the night before the chart starts.
      trades: all.filter(function(p) { return p.t >= opened }),
      prevClose: own || closedOn ? quote.prevClose : Quote.regularClose(quote),
      dayOpen: own ? quote.dayOpen : null,
      openSession: own ? quote.openSession : null,
      axis: axis,
      litFrom: litFrom(points, tonight, over),
      tonight: tonight,
      calendar: cal
    }),
    latest: latest
  }
}

// A stock with no night trades joins the next pre-market (`Quote.tailDay`)
// or the first minutes of a held day (`heldDay`), skipping
// the night between. Joined hours run to the shell's clock (`now`) in
// five-minute steps. Without a clock or with a stale answer they stop at
// the latest trade. A stray trade past 20:00 doesn't start a night.
function sessionDay(quote, now, cal) {
  var session = Market.clampedSession(quote.session, cal)
  var reg = session.regular
  if (!reg) return quote
  var tail = Quote.tailDay(quote)
  var all = quote.points
  var start = Quote.periodsStart(quote.session)
  var points = all.filter(function(p) { return p.t >= start })
  var tonight = tail ? Quote.tailStart(quote) : null
  var dayEnd = (session.post || reg).end
  var axis = tradedAxis(points, reg, dayEnd, quote.wholeDay)
  if (tonight !== null) {
    var last = points[points.length - 1].t
    axis.end = now > last && now < Quote.dayEnd(tail) ? now : last
    axis.ticks.push(tonight)
    if (dayEnd < tonight) axis.skip = { from: dayEnd, to: tonight }
  }
  return Object.assign({}, quote, {
    session: session,
    next: null,
    points: points,
    // The low and high include trades before the chart starts.
    trades: all,
    axis: axis,
    tonight: tonight
  })
}
