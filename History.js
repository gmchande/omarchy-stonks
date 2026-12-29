.pragma library
.import "Format.js" as Format
.import "Quote.js" as Quote

// Yahoo's range answers: their bars, stats, dates and words. No calendars:
// a bar's clock is its own day's, from the answer.

var HISTORY_RANGES = Object.assign(Object.create(null), {
  "1W": { range: "5d", interval: "15m" },
  "1M": { range: "1mo", interval: "1h" },
  "3M": { range: "3mo", interval: "1d" },
  "6M": { range: "6mo", interval: "1d" },
  "YTD": { range: "ytd", interval: "1d" },
  "1Y": { range: "1y", interval: "1d" },
  "5Y": { range: "5y", interval: "1wk", scale: "log" },
  "All": { range: "max", interval: "1mo", scale: "log" }
})

// A range answered within this is fresh: only a reader's refresh asks for
// it again sooner.
var HISTORY_FRESH = 15 * 60

function historyUrl(symbol, range) {
  var spec = HISTORY_RANGES[range]
  if (!spec || !Format.validSymbol(symbol)) return null
  return Quote.CHART_URL + encodeURIComponent(symbol) + "?range=" + spec.range + "&interval=" + spec.interval
}

function historyRanges() {
  return ["1D"].concat(Object.keys(HISTORY_RANGES))
}

function historyKey(symbol, range) {
  return String(symbol || "").toUpperCase() + "|" + String(range || "")
}

// A range holds regular hours only. Fresh within HISTORY_FRESH, or outside a
// regular session once answered at least HISTORY_FRESH after the last regular
// close (so Yahoo's official closing print has settled).
function historyFresh(entry, now, quote, range, trading) {
  if (!entry || entry.status !== "ok" || !entry.receivedAt) return false
  if (now - entry.receivedAt < HISTORY_FRESH) return true
  if (!quote || !range || !HISTORY_RANGES[range] || trading) return false
  var regular = quote.session && quote.session.regular
  return !!regular && entry.receivedAt >= regular.end + HISTORY_FRESH && now >= regular.end + HISTORY_FRESH
}

// The charts held once `values` land, by key: at most `keep`, the least
// recently used (when `usedAt` is given) or oldest going first, never one in
// use (on show, or a row's fetched ahead): pushed out, it would be asked for
// again at once, and push out the next.
function historiesKept(entries, values, inUse, keep, usedAt) {
  var keys = Object.keys(values)
  var next = {}
  var others = Object.keys(entries).filter(function(k) { return keys.indexOf(k) < 0 })
  var over = others.length - (keep - keys.length)
  var drop = null
  if (over > 0 && usedAt) {
    var evictable = others.filter(function(k) { return inUse.indexOf(k) < 0 })
    evictable.sort(function(a, b) { return (usedAt[a] || 0) - (usedAt[b] || 0) })
    drop = {}
    for (var i = 0; i < Math.min(over, evictable.length); i++) drop[evictable[i]] = true
  }
  others.forEach(function(k) {
    if (drop) {
      if (!drop[k]) next[k] = entries[k]
    } else if (over > 0 && inUse.indexOf(k) < 0) {
      over--
    } else {
      next[k] = entries[k]
    }
  })
  keys.forEach(function(k) { next[k] = Object.assign({ history: null, receivedAt: 0 }, entries[k], values[k]) })
  return next
}

// A history holds regular hours only. No wait is shorter than the feed
// keeps an answer fresh (`HISTORY_FRESH`).
function historyDue(range, entry, quote, now, trading) {
  var spec = HISTORY_RANGES[range]
  if (!spec || !entry || !quote) return false
  var intraday = historyIntervalSeconds(spec.interval) < 24 * 60 * 60
  if (now - entry.answeredAt < (intraday ? HISTORY_FRESH : 60 * 60)) return false
  if (trading) return true
  var regular = quote.session && quote.session.regular
  return !!regular && regular.end <= now && entry.receivedAt < regular.end
}

// Tokyo's daily answer leaves the day's close out after its close; that
// bar's high, low and shares still count, in `unclosed`.
function parseHistory(json, range, centExchanges) {
  var result = json && json.chart && json.chart.result && json.chart.result[0]
  if (!result || !result.meta) return null
  var meta = result.meta
  var spec = HISTORY_RANGES[range]
  var quote = (result.indicators && result.indicators.quote && result.indicators.quote[0]) || {}
  var list = function(value) { return Format.fetchedList(value || [], Quote.MOST_BARS) }
  var timestamps = list(result.timestamp)
  var opens = list(quote.open)
  var highs = list(quote.high)
  var lows = list(quote.low)
  var closes = list(quote.close)
  var volumes = quote.volume ? list(quote.volume) : null
  var clocks = Quote.answerClocks(meta.tradingPeriods)
  if (!timestamps || !opens || !highs || !lows || !closes || !clocks) return null
  var bars = []
  var unclosed = []
  for (var i = 0; i < timestamps.length; i++) {
    if (!Format.isMoment(timestamps[i])) return null
    var bar = { t: timestamps[i], o: Quote.knownPrice(opens[i]), h: Quote.knownPrice(highs[i]), l: Quote.knownPrice(lows[i]),
      c: closes[i], v: volumes ? volumes[i] : null }
    keepToScale(bar)
    if (Quote.knownPrice(closes[i]) !== null) bars.push(bar)
    else if (bar.h !== null || bar.l !== null || (Format.isFiniteNumber(bar.v) && bar.v > 0)) unclosed.push(Object.assign(bar, { c: null }))
  }
  bars.sort(function (a, b) { return a.t - b.t })
  if (bars.length >= 2 && bars[bars.length - 1].t === bars[bars.length - 2].t) bars.splice(bars.length - 2, 1)
  // Yahoo opens a new listing's history with its offer price: one price, no
  // shares, in a bar or two of its first day, hours before its first trade.
  // That day it has no first trade on record, and repeats the price at its
  // live moment too until shares trade (`Quote.offerTimes`); from the next,
  // its first trade on record is that day's bell.
  var firstTrade = Format.isMoment(meta.firstTradeDate) ? meta.firstTradeDate : null
  var offered = Quote.offerTimes(meta, bars)
  var offeredSet = null
  if (offered.length) {
    offeredSet = Object.create(null)
    for (var oi = 0; oi < offered.length; oi++) offeredSet[offered[oi]] = true
  }
  var firstShares = bars.findIndex(Quote.traded)
  var sharesAt = firstShares < 0 ? Infinity : bars[firstShares].t
  bars = bars.filter(function(b) {
    return !(offeredSet && offeredSet[b.t] === true) && !(firstTrade !== null && b.t >= firstTrade && b.t < Math.min(sharesAt, firstTrade + 24 * 60 * 60)
      && b.v === 0 && b.o === b.c && b.h === b.c && b.l === b.c)
  })
  var interval = Format.fetchedText(meta.dataGranularity, Format.MOST_CODE) || (spec && spec.interval)
  var intervalSeconds = historyIntervalSeconds(interval)
  // A daily bar never carries a stray close.
  var droppedTimes = []
  if (intervalSeconds > 0 && intervalSeconds < 24 * 60 * 60) {
    var filtered = Quote.filterStrayCloses(bars, null, Quote.answerTick(meta, bars, centExchanges))
    bars = filtered.bars
    droppedTimes = filtered.droppedTimes
  }
  // On All the previous close can predate the returned bars by decades.
  var truncated = range === "All" && firstTrade !== null && bars.length && bars[0].t > firstTrade + intervalSeconds
  var baseline = truncated ? bars[0].c : Quote.knownPrice(meta.chartPreviousClose) || (bars.length ? bars[0].c : null)
  var rawSymbol = Format.fetchedText(meta.symbol, Format.MOST_CODE)
  return {
    symbol: Format.validSymbol(rawSymbol) ? rawSymbol : "",
    range: range,
    interval: interval,
    crypto: meta.instrumentType === "CRYPTOCURRENCY",
    gmtoffset: Quote.isOffset(meta.gmtoffset) ? meta.gmtoffset : 0,
    zoneName: Format.fetchedText(meta.timezone, Format.MOST_CODE),
    // Each intraday day's clock, and the live moment Yahoo appends at the
    // price's own second.
    clocks: clocks,
    liveAt: Format.isMoment(meta.regularMarketTime) ? meta.regularMarketTime : null,
    bars: bars,
    unclosed: unclosed,
    baseline: baseline,
    firstTradeDate: firstTrade,
    droppedTimes: droppedTimes
  }
}

// Yahoo has sent a low in pounds among a share's bars in pence, Shell's 3.045
// in November 2019. A low fifty times under its own bar's open and close, or a
// high fifty times over them, is another unit, a hundredth or a hundred times
// the price, and isn't known. Any smaller spike stays: it may have traded.
var OTHER_UNIT = 50

function keepToScale(bar) {
  var body = [bar.o, Quote.knownPrice(bar.c)].filter(function(p) { return p !== null })
  if (!body.length) return
  var low = Math.min.apply(null, body)
  var high = Math.max.apply(null, body)
  if (bar.l !== null && bar.l * OTHER_UNIT < low) bar.l = null
  if (bar.h !== null && bar.h > high * OTHER_UNIT) bar.h = null
}

// The shares a bar counts, null where Yahoo counts none, as for a yield, whose
// few volumes on record from 2005 aren't its own. A bar not yet over counts
// short, as Yahoo keeps today's shares out of the week's, except a day's,
// which counts the day so far. A coin's today is its last 24 hours instead,
// and its bars within a day count in steps (`Quote.dayPoints`).
function barVolume(history, bar) {
  if (!bar || !Quote.traded(bar) || Quote.treasuryYield(history)) return null
  var span = historyIntervalSeconds(history.interval)
  var daily = history.interval === "1d"
  if (history.crypto && span < 24 * 60 * 60) return null
  var over = bar.t < history.bars[ownLast(history)].t || bar.t + span <= history.liveAt
  return over || (daily && !history.crypto) ? bar.v : null
}

function historyIntervalSeconds(interval) {
  if (interval === "5m") return 5 * 60
  if (interval === "15m") return 15 * 60
  if (interval === "30m") return 30 * 60
  if (interval === "1h") return 60 * 60
  if (interval === "1d") return 24 * 60 * 60
  if (interval === "1wk") return 7 * 24 * 60 * 60
  if (interval === "1mo") return 31 * 24 * 60 * 60
  if (interval === "3mo") return 93 * 24 * 60 * 60
  return 0
}

function isShortCoverage(history) {
  var bars = history && history.bars ? history.bars : []
  var first = bars.length ? bars[0] : null
  var interval = historyIntervalSeconds(history ? history.interval : "")
  var firstTradeDate = history ? history.firstTradeDate : null
  // A young listing's first trade can come hours after its first day's bell.
  return !!(first && Format.isFiniteNumber(first.t) && Format.isFiniteNumber(firstTradeDate) && interval > 0
    && first.t <= firstTradeDate + Math.max(interval, 24 * 60 * 60) && first.t + interval >= firstTradeDate)
}

function periodStats(history) {
  var bars = history && history.bars ? history.bars : []
  var lastBar = bars.length ? bars[bars.length - 1] : null
  var last = lastBar && Format.isFiniteNumber(lastBar.c) ? lastBar.c : null
  var chg = Quote.change({ prevClose: history ? history.baseline : null, points: [] }, last)
  var high = null
  var low = null
  var counted = bars.length ? bars.concat(history.unclosed || []) : []
  for (var i = 0; i < counted.length; i++) {
    var bar = counted[i]
    if (Format.isFiniteNumber(bar.h) && (!high || bar.h > high.p)) high = { p: bar.h, t: bar.t }
    if (Format.isFiniteNumber(bar.l) && (!low || bar.l < low.p)) low = { p: bar.l, t: bar.t }
  }
  var first = bars.length ? bars[0] : null
  var short = isShortCoverage(history)
  return {
    last: last,
    change: chg,
    high: high,
    low: low,
    belowHigh: high && Format.isFiniteNumber(last) && high.p !== 0 ? (high.p - last) / high.p * 100 : null,
    coverage: {
      from: first && Format.isFiniteNumber(first.t) ? first.t : null,
      to: lastBar && Format.isFiniteNumber(lastBar.t) ? lastBar.t : null,
      bars: bars.length,
      short: short
    }
  }
}

// The line starts at the range's start, where `withStart` adds it, so the
// move reads from its left end to its right. The log scale (5Y up) shows a
// decade's growth as a slope, not a flat line and a wall; every price is
// above zero. Given the range's `ends`, the scale runs to them, past the
// closes the line joins, with only a hair to spare (`Chart.viewEnds`).
function historyGeometry(history, ends) {
  var bars = drawnBars(history)
  var usable = []
  for (var i = 0; i < bars.length; i++) {
    if (Format.isFiniteNumber(bars[i].t) && Format.isFiniteNumber(bars[i].c)) usable.push(bars[i])
  }
  if (!usable.length) {
    return { points: [], baselineY: null, ticks: [], lo: null, hi: null, start: null, end: null, day: false }
  }
  var spec = HISTORY_RANGES[history.range]
  var baseline = Format.isFiniteNumber(history.baseline) ? history.baseline : usable[0].c
  var log = !!spec && spec.scale === "log"
  var scale = log ? Math.log : function(p) { return p }
  var lo = scale(baseline)
  var hi = lo
  for (var j = 0; j < usable.length; j++) {
    var v = scale(usable[j].c)
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  if (ends) {
    lo = Math.min(lo, scale(ends.low.p))
    hi = Math.max(hi, scale(ends.high.p))
  }
  var pad = (hi - lo) * (ends ? 0.02 : 0.08) || 0.5
  lo -= pad
  hi += pad
  var denominator = Math.max(1, usable.length - 1)
  // The start is marked: retro keeps a column for it alone (`Chart.retroGrid`).
  var points = []
  for (var k = 0; k < usable.length; k++) {
    var point = {
      x: k / denominator,
      y: 1 - (scale(usable[k].c) - lo) / (hi - lo),
      t: usable[k].t,
      p: usable[k].c,
      ext: false
    }
    if (usable[k] === history.start) point.rangeStart = true
    points.push(point)
  }
  return {
    points: points,
    baselineY: 1 - (scale(baseline) - lo) / (hi - lo),
    ticks: [],
    lo: log ? Math.exp(lo) : lo,
    hi: log ? Math.exp(hi) : hi,
    log: log,
    start: usable[0].t,
    end: usable[usable.length - 1].t,
    day: false
  }
}

function historyBarAt(history, fraction) {
  var bars = drawnBars(history)
  if (!bars.length || !Format.isFiniteNumber(fraction)) return null
  var index = Math.round(Format.clamp(fraction, 0, 1) * (bars.length - 1))
  return bars[index]
}

function historyFraction(history, t) {
  var bars = drawnBars(history)
  if (!bars.length || !Format.isFiniteNumber(t) || !Format.isFiniteNumber(bars[0].t) || !Format.isFiniteNumber(bars[bars.length - 1].t)) return -1
  if (t < bars[0].t || t > bars[bars.length - 1].t) return -1
  if (bars.length === 1) return 0
  var nearest = 0
  var distance = Math.abs(bars[0].t - t)
  for (var i = 1; i < bars.length; i++) {
    var nextDistance = Math.abs(bars[i].t - t)
    if (nextDistance < distance) {
      nearest = i
      distance = nextDistance
    }
  }
  return nearest / (bars.length - 1)
}

// Intraday bars take Yahoo's periods. Longer bars have none: Yahoo stamps a
// week or month at its first day's midnight by that day's offset, an hour
// off the answer's across a change of clocks. Any other stamp, the live
// moment too (a coin's at 23:00 UTC), keeps the answer's offset. The newest
// price is a trade, not a period, so it keeps the clock it traded by.
function barOffset(history, t) {
  var newest = newestBar(history)
  if (newest && newest.t === t) return newest.clock.offset
  if (history.start && history.start.clock && history.start.t === t) return history.start.clock.offset
  if (history.clocks && history.clocks.length) return Quote.clockAt(history, t).offset
  var offset = history.gmtoffset || 0
  if (t === history.liveAt) return offset
  var shifts = [0, -3600, 3600]
  for (var i = 0; i < shifts.length; i++) {
    if ((t + offset + shifts[i]) % 86400 === 0) return offset + shifts[i]
  }
  return offset
}

// `clock` is a trade's own, where it isn't one of the history's bars: a
// history held from before a change of clocks reads the old offset.
function historyDateParts(history, t, clock) {
  if (!Format.isFiniteNumber(t)) return null
  var d = new Date((t + (clock ? clock.offset : barOffset(history, t))) * 1000)
  return { day: d.getUTCDate(), month: d.getUTCMonth(), year: d.getUTCFullYear() }
}

function historySpansYears(history) {
  var bars = drawnBars(history)
  if (!bars.length) return false
  var first = historyDateParts(history, bars[0].t)
  var last = historyDateParts(history, bars[bars.length - 1].t)
  return !!(first && last && first.year !== last.year)
}

// A quarter of Yahoo's own names its three months, as SEP–NOV 2025, and a
// week whose trading days cross into a new month, given `weekDays`, both, as
// NOV–DEC 2025: one month alone would date its high or its close to the
// wrong one. The live moment Yahoo appends to them, the newest price, the
// quote's day and a trade (with its `clock`) are moments, each its own month.
function historyDateText(history, t, withYear, interval, clock, weekDays) {
  var date = historyDateParts(history, t, clock)
  if (!date) return "—"
  var year = function(d) { return withYear ? " " + d.year : "" }
  if (interval !== "1mo" && interval !== "3mo") return date.day + " " + Format.MONTHS[date.month] + year(date)
  var last = clock ? null : spanEnd(history, t, date, weekDays)
  if (!last || (last.month === date.month && last.year === date.year)) return Format.MONTHS[date.month] + year(date)
  return Format.MONTHS[date.month] + (last.year !== date.year ? year(date) : "") + "–" + Format.MONTHS[last.month] + year(last)
}

// Such a date where the whole of it has no room: a day's month, SEP 2025, or
// a quarter's years, 2025 or 1984–85.
function shorterDate(date) {
  if (/^\d+ .* \d{4}$/.test(date)) return date.replace(/^\d+ /, "")
  var years = date.match(/\d{4}/g) || []
  return years.length > 1 ? years[0] + "–" + years[1].slice(2) : years[0] || date
}

// The last trading day of a bar of Yahoo's own stamped `t`, which begins on
// `first`: a quarter's third month, or the `weekDays`th day from its week's
// Monday (a new listing's first week can start later). Null for any other
// moment.
function spanEnd(history, t, first, weekDays) {
  var week = history.interval === "1wk" && !!weekDays
  if ((history.interval !== "3mo" && !week) || t === history.liveAt) return null
  if (!history.bars.concat(history.unclosed || []).some(function(bar) { return bar.t === t && !bar.newest })) return null
  var sinceMonday = (new Date(Date.UTC(first.year, first.month, first.day)).getUTCDay() + 6) % 7
  var end = week ? new Date(Date.UTC(first.year, first.month, first.day - sinceMonday + weekDays - 1))
    : new Date(Date.UTC(first.year, first.month + 2, 1))
  return { month: end.getUTCMonth(), year: end.getUTCFullYear() }
}

function historyStatsDateText(history, t, withYear, interval, clock, weekDays) {
  var coarse = interval === "1wk" || interval === "1mo" || interval === "3mo"
  return historyDateText(history, t, coarse || withYear, coarse ? "1mo" : "1d", clock, weekDays)
}

// Yahoo appends the live moment to weekly, monthly and quarterly bars as a
// bar of its own; the bar before it already holds that day's prices.
function liveBarAppended(history) {
  var bars = history && history.bars ? history.bars : []
  var coarse = history && (history.interval === "1wk" || history.interval === "1mo" || history.interval === "3mo")
  return !!coarse && bars.length > 1 && bars[bars.length - 1].t === history.liveAt
}

// Robinhood's ranges end on the newest price too. It replaces the live
// moment, which also stands for the price now. `clock` is the exchange's at
// that trade (`Market.tradeClock`): the history's may be from before a change
// of clocks.
function withNewest(history, trade, clock) {
  var bars = history.bars
  if (!trade || !bars.length || trade.t <= bars[bars.length - 1].t) return history
  var own = liveBarAppended(history) ? bars.slice(0, -1) : bars
  return Object.assign({}, history, {
    bars: own.concat([{ t: trade.t, o: trade.p, h: trade.p, l: trade.p, c: trade.p, v: null, newest: trade.phase, closed: !!trade.closed, clock: clock }])
  })
}

// The range's line starts at its start, the price its move counts from
// (`baseline`), where Yahoo's first bar doesn't already close on it. That is
// the close before the range, at `closeAt` with the exchange's `clock` where
// its calendar names that day, as 1D names its close; or, for a listing that
// began inside the range, Yahoo's first price for it, which on its first day
// is its offer price (`offered`, `Chart.viewChart`). Yahoo sends the start
// rounded and the bar's close as a float, so they match to a millionth.
function withStart(history, closeAt, clock) {
  var first = history.bars[0]
  if (!first || !Format.isFiniteNumber(history.baseline) || Math.abs(history.baseline - first.c) <= first.c * 1e-6) return history
  var listed = isShortCoverage(history) || !!history.offered
  var named = !listed && closeAt !== null
  return Object.assign({}, history, {
    start: { t: named ? closeAt : first.t - 1, c: history.baseline, clock: named ? clock : null, listed: listed }
  })
}

// The bars the line draws: the start, then Yahoo's.
function drawnBars(history) {
  var bars = history && history.bars ? history.bars : []
  return history && history.start ? [history.start].concat(bars) : bars
}

function barClock(history, bar) {
  return bar.newest ? bar.clock : Quote.clockAt(history, bar.t)
}

function newestBar(history) {
  var bars = history && history.bars ? history.bars : []
  return bars.length && bars[bars.length - 1].newest ? bars[bars.length - 1] : null
}

function ownLast(history) {
  return history.bars.length - (liveBarAppended(history) || newestBar(history) ? 2 : 1)
}

// The range's low and high: its bars', the quote's day's, and the trades
// Stonks shows (`trades`: the 1D chart's, tonight's too, and the newest), as
// the 52 weeks take them in (`Figures.yearRange`), so no range reads
// under the day. The range is fetched hourly and the quote each minute, so
// the day can pass every bar: it is dated by its day, and drawn at its last
// bar on 15-minute and hourly bars, or at the day's own bar that reached it
// (`dayHighAt`, `dayLowAt`). A trade is a moment of its own (`moment`), dated when it traded
// (`rangeMarks`). Nothing before the range's first bar counts, as a quote
// kept from an older day. Each compares at the listing's decimals, so float
// noise never moves a mark.
function rangeEnds(history, stats, quote, trades) {
  stats = stats || periodStats(history)
  if (!stats.high || !stats.low) return null
  var high = stats.high
  var low = stats.low
  var from = history.bars[0].t
  var digits = quote ? quote.priceDigits : undefined
  var reads = function(v) {
    return history.range === "1Y" ? Quote.yearPrice(v, digits)
      : Number(Format.fixed(v, Format.isFiniteNumber(digits) ? digits : Format.moneyDigits(Math.abs(v))))
  }
  var highRead = reads(high.p)
  var lowRead = reads(low.p)
  var take = function(p, t) {
    if (!Format.isFiniteNumber(p) || t < from) return
    var read = reads(p)
    if (read > highRead) { high = { p: p, t: t, moment: true }; highRead = read }
    if (read < lowRead) { low = { p: p, t: t, moment: true }; lowRead = read }
  }
  if (quote && Format.isFiniteNumber(quote.figuresDay)) {
    var at = quote.figuresDay
    var last = history.bars[ownLast(history)]
    var day = historyDateParts(history, at)
    var lastDay = historyDateParts(history, last.t)
    if (last.t > at && lastDay.day === day.day && lastDay.month === day.month && lastDay.year === day.year) at = last.t
    take(quote.dayHigh, Format.isFiniteNumber(quote.dayHighAt) ? quote.dayHighAt : at)
    take(quote.dayLow, Format.isFiniteNumber(quote.dayLowAt) ? quote.dayLowAt : at)
  }
  ;(trades || []).forEach(function(trade) { take(trade.p, trade.t) })
  return { high: high, low: low }
}

// What a scrubbed range's move counts from, said under the price by the
// panel and the screenshot: the range's start, or on a listing's first day
// its IPO price (`offered`).
function baselineLegend(history, quote) {
  var price = Quote.priceText(quote || history, history.baseline)
  return "┄ " + (history.offered ? "IPO PRICE " : String(history.range || "").toUpperCase() + " START ") + price
}

// A moment that isn't one of the range's bars (`rangeEnds`) is dated by
// `clockAt(t)`, the exchange's clock then (`Market.tradeClock`), as the
// newest price is: a range or a quote held from before a change of clocks
// would read the old one. A week's bar trades Monday to Friday, or to Sunday
// for a coin, which never closes. Only the long ranges name the year: a year
// or less holds each date once.
function rangeMarks(history, ends, quote, clockAt) {
  if (!ends) return null
  var years = HISTORY_RANGES[history.range].scale === "log" && historySpansYears(history)
  var drawnTo = history.bars[history.bars.length - 1].t
  var weekDays = quote ? (quote.crypto ? 7 : 5) : null
  var mark = function(point) {
    return {
      x: point.t > drawnTo ? 1 : historyFraction(history, point.t),
      p: point.p,
      price: Quote.priceText(quote || history, history.range === "1Y" ? Quote.yearPrice(point.p, (quote || history).priceDigits) : point.p),
      date: historyStatsDateText(history, point.t, years, history.interval, point.moment && clockAt ? clockAt(point.t) : null, weekDays)
    }
  }
  return { high: mark(ends.high), low: mark(ends.low) }
}

// A range bar's day as its scrub and its screenshot name it, with the clock
// of a bar that has a time: `{ date, clock }`, `clock` null for a day's bar.
// The start is the close before the range, by its own day where the
// calendar names it, or as the close before the first bar; or a listing's
// first day, or on that day its offer price.
function barDay(history, bar, fullDate) {
  var years = fullDate || historySpansYears(history)
  var timed = !!bar.newest || history.interval === "15m" || history.interval === "30m" || history.interval === "1h"
  if (bar === history.start) {
    if (bar.clock) return { date: historyDateText(history, bar.t, years, "1d"), clock: timed ? bar.clock : null }
    if (bar.listed) return { date: history.offered ? "IPO PRICE" : historyDateText(history, history.firstTradeDate, years, "1d"), clock: null }
    return { date: "CLOSE BEFORE " + historyDateText(history, history.bars[0].t, years, "1d"), clock: null }
  }
  var date = historyDateText(history, bar.t, years, bar.newest ? "1d" : history.interval)
  if (history.interval === "1wk" && !bar.newest) date = "WEEK OF " + date
  return { date: date, clock: timed ? barClock(history, bar) : null }
}

// The date alone is for a header with no room: the hero shows the price.
function historyScrubForms(history, bar, quote) {
  if (!history || !bar) return [""]
  var day = barDay(history, bar)
  var date = day.clock ? day.date + " " + Format.zonedHhmm(bar.t, day.clock.offset, day.clock.zone) : day.date
  return [date + " · " + Quote.priceText(quote || history, bar.c), date]
}

function historyRowModel(history, quote, scrubT) {
  if (!history) return null
  var stats = periodStats(history)
  var bar = scrubT ? historyBarAt(history, historyFraction(history, scrubT)) : null
  var tail = bar ? null : newestBar(history)
  var head = !bar && !tail && quote ? Quote.headlineQuote(quote) : null
  var price = bar && Format.isFiniteNumber(bar.c) ? bar.c
    : tail ? tail.c : (head ? head.price : stats.last)
  // A listing yet to trade shows its IPO price, named under it as on 1D
  // (`Figures.heroLines`), with no move.
  var untraded = !!quote && !!quote.untraded
  var chg = Quote.change({ prevClose: untraded ? null : history.baseline, points: [] }, price, quote ? quote.priceDigits : undefined)
  return {
    symbol: history.symbol || (quote ? quote.symbol : ""),
    name: quote ? quote.name : (history.symbol || ""),
    price: price,
    priceText: Quote.priceText(quote || history, untraded ? quote.prevClose : price),
    close: untraded ? quote.prevClose : null,
    asOf: bar ? bar.t : tail ? tail.t : (head ? head.t : stats.coverage.to),
    pct: chg.pct,
    abs: chg.abs,
    unit: "pct",
    tone: Format.changeTone(chg, "pct"),
    dayUp: chg.pct === null ? null : chg.up,
    dayTone: Format.changeTone(chg, "pct"),
    changeText: Format.pct(chg.pct),
    changeLine: Format.pct(chg.pct),
    // Said under the change, as the day's move names its day
    // (`Figures.heroLines`).
    periodLabel: untraded ? "" : history.offered ? "SINCE IPO"
      : stats.coverage.short && history.range !== "All" ? "SINCE " + historyStatsDateText(history, history.firstTradeDate, true, "1d")
      : String(history.range || "").toUpperCase(),
    newest: tail ? { t: tail.t, p: tail.c, phase: tail.newest, closed: tail.closed } : null
  }
}
