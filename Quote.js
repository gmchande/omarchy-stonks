.pragma library
.import "Format.js" as Format
// Yahoo's chart and spark answers, and the day's prices read off them.
// Knows the listing's price units, but no calendar or Robinhood.

var CHART_URL = "https://query1.finance.yahoo.com/v8/finance/chart/"
// Spark sends `meta` and closes, no opens; 21 symbols a request get HTTP 400.
var SPARK_URL = "https://query1.finance.yahoo.com/v7/finance/spark"
var SPARK_BATCH = 20

// The close and late trades settle within this of a market's last trade.
var SETTLED = 15 * 60

// Past these, an answer is bad (`Format.fetchedList`). The largest real ones:
// ^GSPC's All, about 1,190 monthly bars, and a coin's 1M, 744 hourly bars.
var MOST_BARS = 5000
// A coin's month lists 31 days; every saved answer has one period a day.
var MOST_DAYS = 100
var MOST_PERIODS = 10
// A coin's period lasts 23:59, the longest saved; 25 hours allows a day the
// clocks go back. One spanning centuries would walk billions of five-minute
// slots on the shell's one thread (`Overnight.extendedSlots`).
var LONGEST_PERIOD = 25 * 3600
var MOST_SPARKS = 2 * SPARK_BATCH

// Yahoo's exchange codes to the names people use. A listing without one
// shows Yahoo's full exchange name; a search result, the code.
var EXCHANGE_NAMES = Object.assign(Object.create(null), {
  NMS: "NASDAQ", NGM: "NASDAQ", NCM: "NASDAQ", NAS: "NASDAQ", NYQ: "NYSE", PCX: "NYSE ARCA",
  ASE: "NYSE AMERICAN", BTS: "CBOE", TEX: "TXSE", TOR: "TSX", VAN: "TSXV", NEO: "NEO", CNQ: "CSE", LSE: "LSE",
  IOB: "LSE", TYO: "TSE", JPX: "TSE", FRA: "FRA", GER: "XETRA", PAR: "PARIS", AMS: "AMSTERDAM",
  HKG: "HKEX", ASX: "ASX", NZE: "NZX", SES: "SGX", BSE: "BSE", NSI: "NSE", CCC: "CRYPTO", CCY: "FX",
  CXI: "CBOE", CGI: "CBOE", FGI: "FTSE", NYB: "ICE", CMX: "COMEX", NYM: "NYMEX", CME: "CME", CBT: "CBOT",
  SNP: "S&P", DJI: "DOW", NIM: "NASDAQ", PNK: "OTC", OQB: "OTC", OQX: "OTC", OEM: "OTC", OID: "OTC", JNB: "JSE"
})

// The length of the bars Stonks asks for, in seconds.
var BAR = 5 * 60

// Two days once Yahoo's day has turned to the coming one, so the last
// session is still in the answer (`Asks.twoDays`).
function chartUrl(symbol, twoDays) {
  return CHART_URL + encodeURIComponent(symbol) + "?range=" + (twoDays ? "2d" : "1d") + "&interval=" + BAR / 60 + "m&includePrePost=true"
}

function sparkUrl(symbols, twoDays, bust) {
  return SPARK_URL + "?symbols=" + symbols.map(encodeURIComponent).join(",") + "&range=" + (twoDays ? "2d" : "1d") + "&interval=" + BAR / 60 + "m&includePrePost=true"
    + (bust ? "&_=" + encodeURIComponent(String(bust)) : "")
}

// Yahoo leaves out a symbol it doesn't know.
function sparkResults(json) {
  var out = Object.create(null)
  var sent = json && json.spark && json.spark.result
  var results = sent ? Format.fetchedList(sent, MOST_SPARKS) : []
  if (!results) return null
  for (var i = 0; i < results.length; i++) {
    if (!results[i] || typeof results[i] !== "object") return null
    var day = results[i].response && results[i].response[0]
    var symbol = Format.fetchedText(results[i].symbol, Format.MOST_CODE)
    if (day && day.meta && symbol) out[symbol] = day
  }
  return out
}

// Spark has no opens, so the stray filter can't judge it: the last chart
// answer's verdict stands in for its strays and its open. `unjudged` when
// spark shows what that verdict didn't see: a jump past its settled bars once
// a new bar is whole, a bar changed or filled in, or an IPO's first-day
// offer bars.
function sparkQuote(day, verdict, centExchanges, receivedAt, nightOf) {
  var quote = parseChart({ chart: { result: [day] } }, centExchanges, receivedAt, nightOf)
  if (!quote) return null
  var pts = quote.points
  var tick = answerTick(day.meta, pts.map(function(p) { return { c: p.p } }), centExchanges)
  var newBar = !verdict || (pts.length >= 2 && pts[pts.length - 2].t > verdict.newest)
  var unjudged = false
  for (var i = 1; newBar && !unjudged && i < pts.length - 1; i++)
    unjudged = pts[i].t > (verdict ? verdict.settled : 0) && !sameLevel(pts[i].p, pts[i - 1].p, tick)
  for (var j = 0, k = 0; verdict && !unjudged && j < pts.length && pts[j].t <= verdict.newest; j++) {
    while (k < verdict.times.length && verdict.times[k] < pts[j].t) k++
    unjudged = verdict.times[k] !== pts[j].t || !sameClose(pts[j].p, verdict.closes[k])
  }
  if (day.meta && day.meta.firstTradeDate === null && !quote.untraded && !verdict) unjudged = true
  if (quote.openSession !== null) {
    if (verdict && verdict.openSession === quote.openSession) quote.dayOpen = verdict.open
  }
  var dropped = verdict ? verdict.dropped : []
  quote.points = pts.filter(function(p) { return dropped.indexOf(p.t) < 0 })
  quote.droppedTimes = pts.filter(function(p) { return dropped.indexOf(p.t) >= 0 }).map(function(p) { return p.t })
  quote.verdict = verdict
  quote.closesOnly = true
  return { quote: quote, unjudged: unjudged }
}

// Spark rounds a price of 1 or more to three decimals (PLUG's 1.3786 as
// 1.379) and sends a smaller one as the chart does.
function sameClose(spark, chart) {
  return Math.abs(spark - chart) <= (Math.abs(chart) >= 1 ? 0.0005 : 0) + Math.abs(chart) * 1e-6
}

function apart(a, b) {
  var scale = Math.max(Math.abs(a), Math.abs(b))
  return scale > 0 ? Math.abs(a - b) / scale : 0
}

var STRAY_GAP = 0.005

// Under $2 one cent is more than STRAY_GAP, and PLUG's one-cent bounces
// are trades.
var STRAY_TICKS = 2

// The half tick absorbs Yahoo's float noise (1.9800000190734863 against
// 1.9700000286102295).
function sameLevel(a, b, tick) {
  return apart(a, b) <= STRAY_GAP || (tick > 0 && Math.abs(a - b) < (STRAY_TICKS + 0.5) * tick)
}

// Yahoo has sent at most two strays in a row.
var STRAY_RUN = 3

// Yahoo has mixed in at most four strays in one run.
var MIXED_RUN = 4

// Yahoo drops stray trades into intraday buckets, such as a bell bucket
// back at yesterday's close. A stray shows by the series carrying on as if it
// never happened, not by its size: one saved stray is 0.8%. A move within two
// ticks, or a bar with shares traded, is a trade: no saved stray traded any,
// and a thin listing's real trades often open back where they began.
function filterStrayCloses(bars, periods, tick) {
  var source = bars || []
  if (source.length < 3) return { bars: source.slice(), droppedTimes: [] }
  var kept = [bars[0]]
  var droppedTimes = []
  var level = 0
  var i = 1
  while (i < bars.length) {
    var run = strayRun(bars, level, i, tick, periods) || mixedRun(bars, level, i, periods, tick)
    if (run > 0) {
      for (var dropped = 0; dropped < run; dropped++) droppedTimes.push(bars[i + dropped].t)
      i += run
      continue
    }
    kept.push(bars[i])
    level = i
    i++
  }
  return { bars: kept, droppedTimes: droppedTimes }
}

// How many bars from `from` never happened: their closes leave the accepted
// price and the next bar returns to it. The newest bar is never judged,
// and neither is a run across a session break or a night. Yahoo can leave out a
// bucket between two strays, so a gap inside a session doesn't end the run.
function strayRun(bars, level, from, tick, periods) {
  var price = bars[level].c
  var step = bars[level + 1].t - bars[level].t
  var session = sessionAt(periods, bars[level].t)
  for (var length = 1; length <= STRAY_RUN; length++) {
    var end = from + length - 1
    var back = end + 1 < bars.length ? bars[end + 1] : null
    var bar = bars[end]
    if (!back || !Format.isFiniteNumber(back.o) || traded(bar) || sameLevel(bar.c, price, tick)) return 0
    var opensBack = sameLevel(back.o, price, tick) && !sameLevel(back.o, bar.c, tick)
    var inside = session && sessionAt(periods, back.t) === session
    var post = inside && session === "post" && bar.v === 0 && back.v === 0
    if (back.t - bar.t !== step) {
      // A gap before an isolated print makes step too long. Require two
      // distinct prices back at the level: thin stocks bounce on just one.
      if (post && bar.o === bar.c) {
        if (opensBack && back.o !== back.c && sameLevel(back.c, price, tick)) return length
        if (back.o === bar.c && back.c === bar.c) continue
      }
      if (opensBack && inside) continue
      return 0
    }
    if (opensBack) return length
    // SPY carried a stray low into the next open. Unlike a simple
    // reversal, that bar ranged well past it before closing back.
    if (post && bar.c === bar.l && back.o === bar.c && Format.isFiniteNumber(back.l) && back.l < bar.c
        && !sameLevel(back.l, bar.c, tick) && sameLevel(bar.o, price, tick) && sameLevel(back.c, price, tick)) return length
  }
  return 0
}

// Yahoo also mixes strays into a quiet extended session: three or four bars,
// none opening where the last closed, closing both above and below the price,
// then a bar opening back at it, whatever the gaps. A thin listing's own
// trades take that shape two bars at a time, never three in the saved answers.
function mixedRun(bars, level, from, periods, tick) {
  var price = bars[level].c
  var session = extendedSession(periods, bars[level].t)
  if (!session) return 0
  var above = false
  var below = false
  for (var end = from; end < from + MIXED_RUN && end + 1 < bars.length; end++) {
    var bar = bars[end]
    var back = bars[end + 1]
    if (traded(bar) || (end > from && sameLevel(bar.o, bars[end - 1].c, tick))) return 0
    if (extendedSession(periods, back.t) !== session) return 0
    if (!sameLevel(bar.c, price, tick)) {
      if (bar.c > price) above = true
      else below = true
    }
    if (end - from >= 2 && above && below && Format.isFiniteNumber(back.o)
        && sameLevel(back.o, price, tick) && !sameLevel(back.o, bar.c, tick)) return end - from + 1
  }
  return 0
}

// Yahoo sends no volume for a stray, nor, in the saved answers, for pre-
// and post-market bars.
function traded(bar) {
  return Format.isFiniteNumber(bar.v) && bar.v > 0
}

// Yahoo has no first trade on record for a listing on its first day
// (`firstTradeDate` null, where every other listing's is a date). Until
// shares trade, it sends the offer price as the price, as the day's and the
// 52 weeks' low and high, and in the bars at the bell, which carry no
// shares. None of these is a trade.
function untraded(meta) {
  return meta.firstTradeDate === null && !(Format.isFiniteNumber(meta.regularMarketVolume) && meta.regularMarketVolume > 0)
}

// The bars before such a listing's first shares: every bar until it trades,
// then those leading bars with no shares. A spark answer sends no shares, so
// the last chart answer's verdict names its bars (`sparkQuote`).
function offerTimes(meta, bars) {
  if (meta.firstTradeDate !== null) return []
  var none = untraded(meta)
  var out = []
  for (var i = 0; i < bars.length && (none || bars[i].v === 0); i++) out.push(bars[i].t)
  return out
}

function sessionAt(periods, t) {
  var names = ["pre", "regular", "post"]
  for (var n = 0; periods && n < names.length; n++) {
    var period = periods[names[n]]
    if (period && t >= period.start && t < period.end) return names[n]
  }
  return ""
}

function extendedSession(periods, t) {
  var session = sessionAt(periods, t)
  return session === "regular" ? "" : session
}

function exchangeOf(meta) {
  var code = Format.fetchedText(meta.exchangeName, Format.MOST_CODE)
  return EXCHANGE_NAMES[code] || (Format.fetchedText(meta.fullExchangeName, Format.MOST_NAME) || code).toUpperCase()
}

// `centExchanges`: the exchanges that trade in whole cents from $1
// (`Calendar.centExchanges`).
function inCents(meta, centExchanges) {
  return meta.instrumentType !== "INDEX" && !!centExchanges && centExchanges.indexOf(exchangeOf(meta)) >= 0
}

// Cboe quotes these yields in thousandths of a percent, even when
// Yahoo hints at two or four decimals. Their moves are in points.
function treasuryYield(quote) {
  return quote.symbol === "^IRX" || quote.symbol === "^FVX" || quote.symbol === "^TNX" || quote.symbol === "^TYX"
}

function priceHint(meta) {
  return treasuryYield(meta) ? 3 : meta.priceHint
}

function priceText(quote, value) {
  if (!Format.isFiniteNumber(value)) return "—"
  return treasuryYield(quote) ? Format.money(value, 3) + "%" : Format.money(value, quote.priceDigits)
}

function infoRange(quote, low, high, price) {
  return Format.infoRange(low, high, price, function(value) { return priceText(quote, value) })
}

// Yahoo's year bars can give a half-cent as a single-precision float
// (13.8549995 for 13.855). Round a tie as the quote does.
function yearPrice(value, digits) {
  if (!Format.isFiniteNumber(digits)) digits = Format.moneyDigits(Math.abs(value))
  var scale = Math.pow(10, digits)
  var lower = Math.floor(value * scale)
  var half = (lower + 0.5) / scale
  var tie = Math.fround(half)
  if (tie !== Math.fround(lower / scale) && Math.fround(value) === tie) value = half
  return Number(Format.fixed(value, digits))
}

function answerTick(meta, bars, centExchanges) {
  var price = knownPrice(meta.regularMarketPrice) !== null ? meta.regularMarketPrice
    : (bars.length ? bars[bars.length - 1].c : null)
  return Format.priceTick(price, priceHint(meta), inCents(meta, centExchanges))
}

// These Globex contracts trade from 18:00 to 17:00 New York time.
// Yahoo splits the bars at midnight, six hours into the session. Other
// futures, including agricultural contracts, have different hours.
function globex(quote) {
  return quote.instrumentType === "FUTURE" && ["GC=F", "SI=F", "CL=F", "BZ=F", "NG=F", "HH=F", "RB=F", "HO=F",
    "ES=F", "NQ=F", "YM=F", "M6E=F"].indexOf(quote.symbol) >= 0
}

// Yahoo's 00:00–23:59 buckets give the bars a date, not market hours.
function calendarDay(regular, offset) {
  return !!regular && (regular.end - regular.start === 86400 - 60 || clockChangeDay(regular, offset))
}

// A clock change can make midnight-to-midnight 23 or 25 hours.
// A short session ending elsewhere still has a real close.
function clockChangeDay(regular, offset) {
  var midnight = regular.end + 60
  return Math.abs(midnight - regular.start - 86400) === 3600 && isOffset(offset) && (midnight + offset) % 86400 === 0
}

function globexSession(t, offset) {
  var evening = 18 * 3600 - offset
  var start = Math.floor((t - evening) / 86400) * 86400 + evening
  return { regular: { start: start, end: start + 23 * 3600 } }
}

// Null for a malformed answer. Yahoo never sends bars out of time order,
// and one would land off the chart's grid. `receivedAt` is when it came.
// `nightOf` gives a listing's night (`Overnight.yahooNight`), whose bars
// are set aside (`answerBars`).
function parseChart(json, centExchanges, receivedAt, nightOf) {
  var result = json && json.chart && json.chart.result && json.chart.result[0]
  if (!result || !result.meta) return null
  var meta = result.meta
  var timestamps = Format.fetchedList(result.timestamp || [], MOST_BARS)
  var quote = (result.indicators && result.indicators.quote && result.indicators.quote[0]) || {}
  var closes = Format.fetchedList(quote.close || [], MOST_BARS)
  var opens = Format.fetchedList(quote.open || [], MOST_BARS)
  // Spark sends no volume, high or low.
  var volumes = quote.volume ? Format.fetchedList(quote.volume, MOST_BARS) : null
  var highs = quote.high ? Format.fetchedList(quote.high, MOST_BARS) : null
  var lows = quote.low ? Format.fetchedList(quote.low, MOST_BARS) : null
  var clocks = answerClocks(meta.tradingPeriods)
  var current = meta.currentTradingPeriod || {}
  if (!timestamps || !closes || !opens || !clocks || !currentPeriods(current)) return null
  // Yahoo's current period moves to the next session before the bars do
  // (Monday's at 00:36, the bars still Friday's), so the trading periods name
  // the bars' session. A two-day answer is read as the headline's day: earlier
  // days' bars go, and the coming day's pre-market stays as its tail. The
  // day before a headline day just begun stays too, for the chart to hold
  // (`CarriedClose.heldDay`). A coin's answer is read whole (`coinDay`).
  var quoted = Format.isMoment(meta.regularMarketTime) && meta.regularMarketTime > 0 ? meta.regularMarketTime : null
  var coin = meta.instrumentType === "CRYPTOCURRENCY"
  var days = meta.tradingPeriods ? answerDays(meta.tradingPeriods) : [current]
  // A short futures day can come wrapped in equity pre- and post-market hours.
  if (meta.instrumentType === "FUTURE") {
    current = { regular: current.regular }
    days = days.map(function(day) { return { regular: day.regular } })
  }
  var chosen = headlineDay(days, quoted, timestamps, closes)
  var periods = days[chosen]
  var evening = globex(meta) && quoted !== null && meta.exchangeTimezoneName === "America/New_York"
    && calendarDay(periods.regular, meta.gmtoffset)
  if (evening) {
    if (!isOffset(meta.gmtoffset)) return null
    // On a clock-change Sunday the bucket can name the offset at
    // midnight. The evening uses the offset Yahoo sent for the trade.
    if (clockChangeDay(periods.regular, meta.gmtoffset))
      clocks = clocks.filter(function(c) { return c.start !== periods.regular.start })
    var clock = clockAt({ clocks: clocks, gmtoffset: meta.gmtoffset }, quoted)
    var session = globexSession(quoted, clock.offset)
    if (!isPeriod(session.regular)) return null
    periods = current = session
  }
  var next = !coin && !evening && chosen + 1 < days.length ? days[chosen + 1] : null
  var before = !coin && !evening && chosen > 0
  var from = before || evening ? periodsStart(periods) : null
  // Every day Yahoo sends has its session. One without, the headline's or the
  // day before it the chart holds, is no answer: every reader of the day
  // counts from its session.
  if (!periods.regular || (before && !days[chosen - 1].regular)) return null
  var series = { o: opens, c: closes, v: volumes, h: highs, l: lows }
  var symbol = Format.fetchedText(meta.symbol, Format.MOST_CODE)
  var instrumentType = Format.fetchedText(meta.instrumentType, Format.MOST_CODE)
  var exchange = exchangeOf(meta)
  var night = nightOf ? nightOf({ symbol: symbol, exchange: exchange, instrumentType: instrumentType }) : null
  var bars = answerBars(timestamps, series, from, night)
  if (!bars) return null
  var tick = answerTick(meta, bars, centExchanges)
  var offered = offerTimes(meta, bars)
  var filtered = filterStrayCloses(bars.filter(function(b) { return offered.indexOf(b.t) < 0 }), periods, tick)
  var kept = filtered.bars
  var unpriced = untraded(meta)
  var regular = periodOf(periods.regular)
  var index = meta.instrumentType === "INDEX"
  var points = dayPoints(kept, next, regular, index)
  // Before a session, Yahoo already sends the coming day's high and low, as 0
  // in London's case: the figures are then that day's, and the bars' open
  // isn't.
  var ahead = !evening && !knownPrice(meta.regularMarketDayHigh) && !knownPrice(meta.regularMarketDayLow) && !!current.regular
  var firstRegular = regular && !ahead ? firstRegularBar(kept, regular, meta.gmtoffset) : null
  var out = {
    symbol: symbol,
    // Yahoo's short name comes in capitals for some listings, cut at 31.
    name: Format.fetchedText(meta.longName, Format.MOST_NAME) || Format.fetchedText(meta.shortName, Format.MOST_NAME) || symbol,
    // Yahoo can name no currency, as ^STOXX50E's answer did.
    currency: Format.fetchedText(meta.currency, Format.MOST_CODE),
    exchange: exchange,
    timezoneName: Format.fetchedText(meta.exchangeTimezoneName, Format.MOST_CODE),
    gmtoffset: isOffset(meta.gmtoffset) ? meta.gmtoffset : 0,
    // "EDT", "JST": the zone's short name at that offset.
    zoneName: Format.fetchedText(meta.timezone, Format.MOST_CODE),
    clocks: clocks,
    instrumentType: instrumentType,
    crypto: instrumentType === "CRYPTOCURRENCY",
    price: unpriced ? null : knownPrice(meta.regularMarketPrice),
    priceDigits: Format.priceDigits(knownPrice(meta.regularMarketPrice) !== null ? meta.regularMarketPrice
      : (points.length ? points[points.length - 1].p : null), priceHint(meta), inCents(meta, centExchanges)),
    prevClose: answerPrevClose(meta, days, chosen, quoted, regular),
    marketTime: unpriced ? null : quoted,
    dayOpen: firstRegular ? knownPrice(firstRegular.o) : null,
    // The session `dayOpen` opened.
    openSession: firstRegular ? regular.start : null,
    dayHigh: unpriced ? null : knownPrice(meta.regularMarketDayHigh),
    dayLow: unpriced ? null : knownPrice(meta.regularMarketDayLow),
    volume: Format.isFiniteNumber(meta.regularMarketVolume) && meta.regularMarketVolume >= 0 ? meta.regularMarketVolume : null,
    fiftyTwoWeekHigh: unpriced ? null : knownPrice(meta.fiftyTwoWeekHigh),
    fiftyTwoWeekLow: unpriced ? null : knownPrice(meta.fiftyTwoWeekLow),
    // A listing that hasn't traded yet: its previous close is its offer
    // price (`listingDay`).
    untraded: unpriced,
    // The session the day's open, high, low and volume belong to.
    figuresDay: ahead ? current.regular.start : sessionDate(regular, quoted),
    // Its trades are all the day will have, so the chart ends at the last
    // (`Day.tradedAxis`).
    wholeDay: !!regular && Format.isFiniteNumber(receivedAt) && receivedAt >= (periods.post || periods.regular).end,
    // It came once the day's trades had settled (`SETTLED`), so its last is
    // the day's close (`CarriedClose.sessionClose`).
    settled: !!regular && Format.isFiniteNumber(receivedAt) && receivedAt >= (periods.post || periods.regular).end + SETTLED,
    session: {
      pre: index ? null : periodOf(periods.pre),
      regular: regular,
      post: index ? null : periodOf(periods.post)
    },
    current: {
      pre: index ? null : periodOf(current.pre),
      regular: periodOf(current.regular),
      post: index ? null : periodOf(current.post)
    },
    next: next && !index ? { pre: periodOf(next.pre), regular: periodOf(next.regular), post: periodOf(next.post) } : null,
    before: before ? dayBefore(timestamps, series, days[chosen - 1], from, tick, index, night) : null,
    points: points,
    droppedTimes: filtered.droppedTimes,
    verdict: chartVerdict(bars, opens, filtered, offered, firstRegular, regular)
  }
  var rolled = coin ? coinDay(points, kept) : null
  return rolled ? Object.assign(out, rolled) : out
}

// Which of an answer's days is the headline's: the last whose session has
// begun by the quote's time, or without one, by a bar in it.
function headlineDay(days, quoted, timestamps, closes) {
  var chosen = 0
  for (var d = 1; d < days.length; d++) {
    var regular = days[d].regular
    if (!regular) continue
    var since = quoted !== null ? quoted : barIn(timestamps, closes, regular)
    if (since !== null && regular.start <= since) chosen = d
  }
  return chosen
}

// The day before the headline's in a two-day answer: its session, its
// trades and its open, read as the headline day's are.
function dayBefore(timestamps, series, periods, until, tick, index, night) {
  var bars = answerBars(timestamps, series, periodsStart(periods), night).filter(function(b) { return b.t < until })
  var kept = filterStrayCloses(bars, periods, tick).bars
  var regular = periodOf(periods.regular)
  var firstRegular = regular ? firstRegularBar(kept, regular) : null
  // Its session's low and high, from its bars' own, as a chart answer
  // sends them; a spark answer sends none.
  var session = regular ? kept.filter(function(b) { return b.t >= regular.start && b.t < regular.end }) : []
  var lows = session.map(function(b) { return knownPrice(b.l) }).filter(function(v) { return v !== null })
  var highs = session.map(function(b) { return knownPrice(b.h) }).filter(function(v) { return v !== null })
  return {
    session: { pre: index ? null : periodOf(periods.pre), regular: regular, post: index ? null : periodOf(periods.post) },
    points: dayPoints(kept, null, regular, index),
    dayOpen: firstRegular ? knownPrice(firstRegular.o) : null,
    openSession: firstRegular ? regular.start : null,
    dayLow: lows.length ? Math.min.apply(null, lows) : null,
    dayHigh: highs.length ? Math.max.apply(null, highs) : null
  }
}

// The bars from `from` on that have a close; null if a time is malformed or
// out of order. `series` holds the answer's opens, closes, volumes, highs and
// lows by the bar's own names, the last three null in a spark answer.
//
// Yahoo sends no bar in a US stock's night today, none in the saved answers,
// but the exchanges plan to trade through it from 6 December 2026, and its
// answers may then carry those trades beside Robinhood's, which are the
// night's (`Overnight.ownTrades`). The owner asked, before that date, that
// such a bar be set aside here (`night`), before the stray filter judges the
// after hours' last bar against it. If Yahoo still sends none after 6
// December 2026, this goes.
function answerBars(timestamps, series, from, night) {
  var bars = []
  for (var i = 0; i < timestamps.length; i++) {
    if (!Format.isMoment(timestamps[i]) || (i > 0 && !(timestamps[i] > timestamps[i - 1]))) return null
    if (knownPrice(series.c[i]) === null) continue
    if (from !== null && timestamps[i] < from) continue
    if (night && night(timestamps[i])) continue
    bars.push({
      t: timestamps[i],
      o: series.o[i],
      c: series.c[i],
      v: series.v ? series.v[i] : null,
      h: series.h ? series.h[i] : null,
      l: series.l ? series.l[i] : null
    })
  }
  return bars
}

// The headline day's trades, and the coming day's pre-market as its tail,
// each tail trade named by its session. Yahoo gives an index pre- and
// post-market periods and repeats its close through the evening, but an
// index is worked out only while its exchange trades.
function dayPoints(kept, next, regular, index) {
  var tailFrom = next ? periodsStart(next) : null
  var points = []
  for (var j = 0; j < kept.length; j++) {
    var bar = kept[j]
    if (tailFrom !== null && bar.t >= tailFrom) {
      if (!index) points.push({ t: bar.t, p: bar.c, s: POINT_SESSIONS[sessionAt(next, bar.t)] || "pre" })
    } else if (!index || !regular || (bar.t >= regular.start && bar.t < regular.end)) {
      points.push({ t: bar.t, p: bar.c })
    }
  }
  return points
}

// Yahoo's bars sit on the five-minute grid from the bell. Off it, at the
// quote's time, is Yahoo's echo of its price: one price, no shares. Its open
// is that price, not the day's: at Tokyo's open on 4 November, 09:00:03's
// held Monday's close, 3,051, with the day already traded 3,030 to 3,040.
// So the day's open waits for Yahoo's first bar of the day.
function firstRegularBar(kept, regular, offset) {
  if (calendarDay(regular, offset)) return null
  for (var k = 0; k < kept.length; k++) {
    var t = kept[k].t
    if (t >= regular.start && t < regular.end && (t - regular.start) % BAR === 0) return kept[k]
  }
  return null
}

// Yahoo's previous close is the close before the day it counts as current,
// its chart previous close the one before the answer's first day. Tokyo's
// two-day answer before Monday's first bar holds Friday alone, with Friday's
// own close as its previous close. A one-day answer's quote can be an older
// day's, for a listing that hasn't traded.
function answerPrevClose(meta, days, chosen, quoted, regular) {
  var oneDay = days.length === 1 && meta.range !== "2d"
  var beforeHeadline = chosen === 0 && (quoted === null || !regular || quoted < regular.start)
  if (meta.chartPreviousClose !== undefined && (oneDay || beforeHeadline)) return knownPrice(meta.chartPreviousClose)
  return knownPrice(meta.previousClose)
}

// Date a session by its trade. The open can be the evening before, or
// Yahoo can still be quoting the previous day before today's first trade.
function sessionDate(regular, quoted) {
  if (!regular) return null
  if (Format.isFiniteNumber(quoted) && quoted <= regular.end) return quoted
  return regular.start
}

// For a later spark answer (`sparkQuote`), which leaves out the bars this
// answer did: its strays and a new listing's bars before its first shares
// (`offered`). Null without opens, when the filter judged nothing. A stray
// run reaches at most MIXED_RUN bars on and never crosses a bar with shares
// traded (`traded`), so no later bar can change the verdict at or before
// either boundary. The newest bar is the live moment.
function chartVerdict(bars, opens, filtered, offered, firstRegular, regular) {
  if (!opens.length) return null
  var whole = bars.slice(0, Math.max(0, bars.length - 1))
  var floor = Math.max(0, bars.length - MIXED_RUN)
  var settledIndex = floor - 1
  for (var i = whole.length - 1; i >= floor; i--) {
    if (traded(whole[i])) { settledIndex = i; break }
  }
  return {
    newest: whole.length ? whole[whole.length - 1].t : 0,
    settled: settledIndex >= 0 ? whole[settledIndex].t : 0,
    times: whole.map(function(b) { return b.t }),
    closes: whole.map(function(b) { return b.c }),
    dropped: offered.concat(filtered.droppedTimes),
    open: firstRegular ? knownPrice(firstRegular.o) : null,
    openSession: firstRegular ? regular.start : null
  }
}

// A coin never closes, so its day is its last 24 hours, from the trade 24
// hours before the newest: the move, the chart and the figures all read them.
// Its low and high come from its bars, which a close can miss, with the bar
// each came from (`dayHighAt`, `dayLowAt`): the 24 hours cross midnight.
// Yahoo's `regularMarketVolume` already covers 24 hours for a coin. Null for
// an answer that doesn't reach back that far, whose quote stays Yahoo's UTC
// day.
function coinDay(points, bars) {
  var newest = points.length ? points[points.length - 1] : null
  var first = 0
  while (newest && first + 1 < points.length && points[first + 1].t <= newest.t - 86400) first++
  if (!newest || points[first].t > newest.t - 86400) return null
  var day = points.slice(first)
  var since = bars.filter(function(b) { return b.t > day[0].t })
  var ranged = since.length > 0 && since.every(function(b) { return knownPrice(b.h) !== null && knownPrice(b.l) !== null })
  var reach = since.concat([{ t: day[0].t, h: day[0].p, l: day[0].p }])
  var high = ranged ? reach.reduce(function(a, b) { return b.h > a.h ? b : a }) : null
  var low = ranged ? reach.reduce(function(a, b) { return b.l < a.l ? b : a }) : null
  return {
    rolling: true,
    points: day,
    prevClose: day[0].p,
    dayOpen: day[0].p,
    openSession: null,
    dayHigh: high ? high.h : null,
    dayLow: low ? low.l : null,
    dayHighAt: high ? high.t : null,
    dayLowAt: low ? low.t : null,
    figuresDay: day[0].t,
    session: { pre: null, regular: { start: day[0].t, end: newest.t }, post: null }
  }
}

// Whether `answered` carries an older market time or newest bar than
// `previous` (such as a stale edge-cache answer arriving out of order).
function olderQuote(previous, answered) {
  if (!previous || !answered) return false
  var pm = Format.isFiniteNumber(previous.marketTime) ? previous.marketTime : null
  var am = Format.isFiniteNumber(answered.marketTime) ? answered.marketTime : null
  var pp = previous.points && previous.points.length ? previous.points[previous.points.length - 1].t : null
  var ap = answered.points && answered.points.length ? answered.points[answered.points.length - 1].t : null
  if (pm !== null && am !== null) {
    if (am < pm) return true
    if (am > pm) return false
  }
  return pp !== null && ap !== null && ap < pp
}

// Compared as values, never written out as text, which for a long list's
// landing would take longer than the rest of it. Yahoo revises mid-day bars.
function sameQuote(a, b) {
  var pa = a.points || []
  var pb = b.points || []
  if (pa.length !== pb.length) return false
  for (var i = 0; i < pa.length; i++) if (pa[i].t !== pb[i].t || pa[i].p !== pb[i].p) return false
  return sameRecord(a, b, "points")
}

function sameValue(a, b) {
  if (a === b) return true
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false
  var list = Array.isArray(a)
  if (list !== Array.isArray(b)) return false
  if (!list) return sameRecord(a, b, "")
  if (a.length !== b.length) return false
  for (var i = 0; i < a.length; i++) if (a[i] !== b[i] && !sameValue(a[i], b[i])) return false
  return true
}

// A key left unset matches a missing one, as in a saved quote read back.
function sameRecord(a, b, skip) {
  var keys = Object.keys(a)
  for (var i = 0; i < keys.length; i++) if (keys[i] !== skip && !sameValue(a[keys[i]], b[keys[i]])) return false
  keys = Object.keys(b)
  for (var j = 0; j < keys.length; j++) if (keys[j] !== skip && b[keys[j]] !== undefined && !(keys[j] in a)) return false
  return true
}

function periodOf(period) {
  return period ? { start: period.start, end: period.end } : null
}

var POINT_SESSIONS = { pre: "pre", regular: "reg", post: "post" }

function periodsStart(periods) {
  return periods.pre ? periods.pre.start : periods.regular ? periods.regular.start : null
}

function barIn(timestamps, closes, period) {
  for (var i = 0; period && i < timestamps.length; i++)
    if (timestamps[i] >= period.start && timestamps[i] < period.end && knownPrice(closes[i]) !== null) return timestamps[i]
  return null
}

// Yahoo sends a non-US listing's day, and an index's at night, in a range's
// shape: one list of days, each a regular session.
function answerDays(periods) {
  var names = ["pre", "regular", "post"]
  var lists = {}
  var count = 1
  for (var i = 0; i < names.length; i++) {
    var list = Array.isArray(periods) ? (names[i] === "regular" ? periods : []) : periods[names[i]]
    lists[names[i]] = Format.fetchedList(list || [], MOST_DAYS) || []
    count = Math.max(count, lists[names[i]].length)
  }
  var out = []
  for (var d = 0; d < count; d++) {
    var day = {}
    for (var n = 0; n < names.length; n++) {
      var days = lists[names[n]]
      var listed = Format.fetchedList(days[days.length - count + d] || [], MOST_PERIODS) || []
      day[names[n]] = listed.length ? { start: listed[0].start, end: listed[listed.length - 1].end } : null
    }
    out.push(day)
  }
  return out
}

// Each period keeps its own offset until its day's midnight, so a close
// stamped after the period's end, as IAG.MC's at 17:35:26 is, reads its day.
// `meta.gmtoffset` is the clock when Yahoo sent the answer, so after a change
// of clocks an older period still says its own.
function answerClocks(periods) {
  var lists = !periods ? [] : Array.isArray(periods) ? [periods] : [periods.pre, periods.regular, periods.post]
  var out = []
  for (var i = 0; i < lists.length; i++) {
    var days = Format.fetchedList(lists[i] || [], MOST_DAYS)
    if (!days) return null
    for (var j = 0; j < days.length; j++) {
      var day = Format.fetchedList(days[j] || [], MOST_PERIODS)
      if (!day) return null
      for (var k = 0; k < day.length; k++) {
        var p = day[k]
        if (!isPeriod(p) || !isOffset(p.gmtoffset)) return null
        var midnight = (Math.floor((p.start + p.gmtoffset) / 86400) + 1) * 86400 - p.gmtoffset
        out.push({ start: p.start, until: midnight, offset: p.gmtoffset, zone: Format.fetchedText(p.timezone, Format.MOST_CODE) })
      }
      // `answerDays` reads a day from its first period's start to its last's end.
      if (day.length && !isPeriod({ start: day[0].start, end: day[day.length - 1].end })) return null
    }
  }
  return out
}

// A period whose end is {"toString": null} would throw on every comparison,
// and no row would be asked for again until Stonks restarts.
function isPeriod(p) {
  return !!p && typeof p === "object" && Format.isMoment(p.start) && Format.isMoment(p.end) && p.end - p.start <= LONGEST_PERIOD
}

// Their offsets are never read, so only the periods are checked.
function currentPeriods(current) {
  var names = ["pre", "regular", "post"]
  for (var i = 0; i < names.length; i++) if (current[names[i]] && !isPeriod(current[names[i]])) return false
  return true
}

function isCachedText(value, max) {
  return typeof value === "string" && Format.fetchedText(value, max) === value
}

function isCachedClock(clock) {
  return !!clock && Format.isMoment(clock.start) && Format.isMoment(clock.until) && clock.until > clock.start
    && isOffset(clock.offset) && isCachedText(clock.zone, Format.MOST_CODE)
}

function isCachedPoint(p) {
  return !!p && Format.isMoment(p.t) && knownPrice(p.p) !== null
    && (p.s === undefined || p.s === "pre" || p.s === "reg" || p.s === "post")
}

// An unknown figure can be null or absent, depending on the release.
function optionalPrice(v) {
  return v === undefined || v === null || knownPrice(v) !== null
}

function optionalMoment(v) {
  return v === undefined || v === null || Format.isMoment(v)
}

// The chart can hold the day before. Check both days, rejecting periods
// spanning centuries even in older quotes that lack clocks.
function isCachedDay(day) {
  var clocks = day.clocks
  return !!day.session && !!day.session.regular && currentPeriods(day.session)
    && Format.fetchedList(day.points, MOST_BARS) && day.points.every(isCachedPoint)
    && optionalPrice(day.dayOpen) && optionalPrice(day.dayHigh) && optionalPrice(day.dayLow)
    && optionalMoment(day.openSession)
    && (clocks === undefined || (Format.fetchedList(clocks, 3 * MOST_DAYS * MOST_PERIODS) && clocks.every(isCachedClock)))
}

function areCachedTimes(times) {
  return Format.fetchedList(times, MOST_BARS) && times.every(Format.isMoment)
}

// Spark compares each close with the chart's at the same index. Older
// verdicts kept those pairs and the strays without the opening price.
function isCachedVerdict(v) {
  return Format.isMoment(v.newest) && Format.isMoment(v.settled)
    && areCachedTimes(v.times) && areCachedTimes(v.dropped)
    && Array.isArray(v.closes) && v.closes.length === v.times.length && v.closes.every(knownPrice)
    && optionalPrice(v.open) && optionalMoment(v.openSession)
}

function isCachedListing(q) {
  return Format.validSymbol(q.symbol)
    && isCachedText(q.name, Format.MOST_NAME) && isCachedText(q.exchange, Format.MOST_NAME)
    && [q.currency, q.timezoneName, q.zoneName, q.instrumentType].every(function(v) { return isCachedText(v, Format.MOST_CODE) })
    && (q.listDate === undefined || isCachedText(q.listDate, Format.MOST_CODE))
    && isOffset(q.gmtoffset) && Number.isInteger(q.priceDigits) && q.priceDigits >= 0 && q.priceDigits <= 20
    && (q.volume === undefined || q.volume === null || Format.isFiniteNumber(q.volume))
    && [q.price, q.prevClose, q.fiftyTwoWeekHigh, q.fiftyTwoWeekLow, q.yearHigh, q.yearLow].every(optionalPrice)
    && [q.marketTime, q.figuresDay, q.dayHighAt, q.dayLowAt, q.firstTradeDate].every(optionalMoment)
    && [q.crypto, q.rolling, q.untraded, q.nextDayBegun, q.wholeDay, q.settled, q.closesOnly]
      .every(function(v) { return v === undefined || v === null || typeof v === "boolean" })
}

// A saved quote has to be safe to draw and to compare with the next answer.
function keptQuotes(saved) {
  var out = Object.create(null)
  for (var symbol in saved) {
    if (!Format.validSymbol(symbol)) continue
    var entry = saved[symbol]
    if (!entry || !Format.isMoment(entry.receivedAt)) continue
    var quote = entry.quote
    if (!quote || !isCachedListing(quote) || !isCachedDay(quote)) continue
    // Chart state and computed fields belong only in memory.
    if (quote.axis !== undefined || quote.litFrom !== undefined || quote.trades !== undefined || quote.tonight !== undefined
        || quote.held !== undefined || quote.calendar !== undefined || quote._yahooHole !== undefined) continue
    if (quote.before && (!isCachedDay(quote.before) || !optionalPrice(quote.before.base))) continue
    if ((quote.next && !currentPeriods(quote.next)) || (quote.current && !currentPeriods(quote.current))) continue
    if (quote.droppedTimes !== undefined && !areCachedTimes(quote.droppedTimes)) continue
    if (quote.verdict !== undefined && quote.verdict !== null && !isCachedVerdict(quote.verdict)) continue
    var seen = quote.closeSeen
    if (seen !== undefined && seen !== null && (!Format.isMoment(seen.day)
        || knownPrice(seen.close) === null || knownPrice(seen.before) === null)) continue
    out[symbol] = entry
  }
  return out
}

function isOffset(v) {
  return Format.isFiniteNumber(v) && Math.abs(v) < 86400
}

// `answer` is a quote or a history.
function clockAt(answer, t) {
  var clocks = answer.clocks || []
  for (var i = 0; i < clocks.length; i++) {
    if (t >= clocks[i].start && t < clocks[i].until) return clocks[i]
  }
  return { offset: answer.gmtoffset || 0, zone: answer.zoneName || "" }
}

// Yahoo sends 0 for a price it doesn't know yet, such as London's day high
// before its open, and can send a negative.
function knownPrice(v) {
  return Format.isFiniteNumber(v) && v > 0 && v <= 1e15 ? v : null
}

// Buckets are stamped by their start, so the one at the bell is post-market.
function regularPoints(quote) {
  var reg = quote.session.regular
  if (!reg) return quote.points
  var out = []
  for (var i = 0; i < quote.points.length; i++) {
    var pt = quote.points[i]
    if (pt.t >= reg.start && pt.t < reg.end) out.push(pt)
  }
  return out
}

// Yahoo's regular-market quote, the latest regular trade or the close, can
// be stamped after the bell or belong to the previous session. A held day's
// close is the one carried, never its last trade (`CarriedClose.heldDay`).
function headlineQuote(quote) {
  if (Format.isFiniteNumber(quote.price)) {
    return { price: quote.price, t: Format.isFiniteNumber(quote.marketTime) ? quote.marketTime : null, source: "quote" }
  }
  var pts = quote.held ? [] : regularPoints(quote)
  if (pts.length) return { price: pts[pts.length - 1].p, t: pts[pts.length - 1].t, source: "chart" }
  return null
}

function regularClose(quote) {
  var head = headlineQuote(quote)
  return head ? head.price : null
}

// Before the session opens, Yahoo's quote is still the last close and its
// previous close the one before, so the day is measured from the quote: else
// the pre-market's change would disagree with the line under the price.
function dayBase(quote) {
  var reg = quote.session.regular
  var head = headlineQuote(quote)
  return reg && head && head.source === "quote" && head.t !== null && head.t < reg.start ? head.price : quote.prevClose
}

// Every place a price shows at rest reads this, so none disagree: the newest
// trade since the close (`Overnight.newestTrade`), else the headline.
function restingRead(quote, newest) {
  if (newest)
    return { price: newest.p, t: newest.t, base: { prevClose: newest.base } }
  var head = headlineQuote(quote)
  return { price: head ? head.price : null, t: head ? head.t : null, base: quote }
}

function extendedTrade(quote, latest) {
  var pts = quote.points
  var last = latest || pts[pts.length - 1]
  if (!quote.session.regular || !last) return null
  var phase = pointSession(quote, last)
  return phase === "reg" ? null : { t: last.t, p: last.p, phase: phase }
}

// Once Yahoo's quote is the close, the session's last trade reads it at the
// bell: the S&P 500's last bar is 15:55's, not its close. Not at the quote's
// own stamp, which can come later: London's 16:30 close has come stamped
// 17:20, after its after-hours buckets. The coming day's trades after it
// (`tailStart`), or those a 1D chart joined to it (`tonight`), are no part
// of the session. `at` is where on the line the price read sits: its
// trade, or the close's bell where the line runs on past it, else the
// session's last trade, where the line ends.
function readingAt(quote, t) {
  var pts = quote.points
  if (!pts.length || t < pts[0].t) return { price: dayBase(quote), t: t, close: false, at: null }
  // Search by halves: walking from the first trade would cost every row a
  // step per trade on each scrub step.
  var k = 0
  var top = pts.length - 1
  while (k < top) {
    var mid = (k + top + 1) >> 1
    if (pts[mid].t <= t) k = mid
    else top = mid - 1
  }
  var head = headlineQuote(quote)
  var reg = quote.session.regular
  var tail = tailStart(quote) !== null ? tailStart(quote) : quote.tonight || null
  var inSession = function(p) { return pointSession(quote, p) === "reg" && (tail === null || p.t < tail) }
  if (!quote.crypto && quote.instrumentType !== "CURRENCY" && head && head.source === "quote" && reg && head.t >= reg.end
      && inSession(pts[k]) && (k + 1 === pts.length || !inSession(pts[k + 1])))
    return { price: head.price, t: reg.end, close: true, at: k + 1 === pts.length ? pts[k].t : reg.end }
  return { price: pts[k].p, t: t, close: false, at: pts[k].t }
}

// `digits`, the price's, makes the move the price shown less the close
// shown, so the two add up to the price on top. Each rounding its own
// half-cent away from zero, 348.22 and −0.50 sat under 347.73 (Yahoo's
// 347.725). A price shown with fewer digits than the move, whole from
// 10,000, can't add up, so its move is the difference itself. The percent
// is always the difference's.
function change(quote, priceNow, digits) {
  var base = quote.prevClose
  if (!Format.isFiniteNumber(priceNow) || !Format.isFiniteNumber(base)) return { abs: null, pct: null, up: true }
  var abs = priceNow - base
  var shown = Format.isFiniteNumber(digits) && digits >= 0 ? Number(Format.fixed(priceNow, digits)) - Number(Format.fixed(base, digits)) : abs
  var pct = base ? (abs / base) * 100 : 0
  return { abs: shown, pct: Format.isFiniteNumber(pct) ? pct : null, up: abs >= 0 }
}

// The bell's bucket is the session's when it holds the closing trade, and so
// is a trade at the close's price seconds later: Yahoo restating the close.
function pointSession(quote, pt) {
  if (quote.instrumentType === "FUTURE") return "reg"
  if (pt.s) return pt.s
  if (quote.crypto) return "reg"
  var reg = regularOrTrades(quote)
  if (pt.t === reg.end && closingTrade(quote, pt)) return "reg"
  if (pt.t > reg.end && pt.t < reg.end + 60 && !!quote.session.regular && closingTrade(quote, { t: reg.end, p: pt.p })) return "reg"
  return pt.t >= reg.end ? "post" : pt.t < reg.start ? "pre" : "reg"
}

// Yahoo stamps its regular price inside the bell's bucket when that bucket
// holds the close. London stamps its close an hour on (`readingAt`).
function closingTrade(quote, pt) {
  var t = quote.marketTime
  return !!quote.session.regular && Format.isFiniteNumber(quote.price) && t !== null && t >= pt.t && t < pt.t + 300
    && sameClose(pt.p, quote.price)
}

// Yahoo can send no regular session.
function regularOrTrades(quote) {
  var pts = quote.points
  return quote.session.regular || { start: pts[0] ? pts[0].t : 0, end: pts.length ? pts[pts.length - 1].t : 1 }
}

// A listing's first day, whose previous close is its offer price: before it
// trades, as Yahoo's answer shows (`untraded`), and through that day, as
// Robinhood's listing date says (`listDate`, as "2026-11-19").
function listingDay(quote) {
  if (quote.untraded) return true
  var reg = quote.listDate ? quote.session.regular : null
  return !!reg && new Date((reg.start + clockAt(quote, reg.start).offset) * 1000).toISOString().slice(0, 10) === quote.listDate
}

function lastTradeTime(quote) {
  var pts = quote.points
  return pts.length ? pts[pts.length - 1].t : null
}

function dayStart(quote) {
  var s = quote.session
  return s.pre ? s.pre.start : s.regular ? s.regular.start : 0
}

function dayEnd(quote) {
  var s = quote.session
  return s.post ? s.post.end : s.regular ? s.regular.end : 0
}

function tailStart(quote) {
  return quote.next ? periodsStart(quote.next) : null
}

function tailDay(quote) {
  var from = tailStart(quote)
  var pts = quote.points
  if (from === null || !pts.length || pts[pts.length - 1].t < from) return null
  return Object.assign({}, quote, {
    session: quote.next,
    next: null,
    points: pts.filter(function(p) { return p.t >= from }),
    prevClose: regularClose(quote),
    dayOpen: null,
    openSession: null,
    wholeDay: false
  })
}

function bucketTimes(times) {
  var out = []
  for (var i = 0; times && i < times.length; i++) out.push(new Date(times[i] * 1000).toISOString())
  return out.join(", ")
}


// ---- Fundamentals

// Market cap, P/E and sales from Yahoo's v7/finance/quote, plus the 52-week line.
// Market cap and the ratios move with the live price. Sales stay fixed.
// Knows nothing of sessions or charts.

var COOKIE_URL = "https://fc.yahoo.com"
var CRUMB_URL = "https://query1.finance.yahoo.com/v1/test/getcrumb"
var QUOTE_URL = "https://query1.finance.yahoo.com/v7/finance/quote"
var QUOTE_FIELDS = "symbol,quoteType,currency,regularMarketPrice,marketCap,epsTrailingTwelveMonths,trailingPE,revenue,financialCurrency"

// One symbol is asked; a small bound keeps a hostile response list cheap.
var MOST_FUNDAMENTALS = 8
var MOST_CRUMB_BYTES = 128

// A listing's cap, P/E and sales are kept for a day.
var FUNDAMENTALS_FRESH = 24 * 60 * 60

// After fresh auth acquisition fails, wait before trying again unless the
// reader refreshes or Yahoo answers again.
var AUTH_COOLDOWN = 5 * 60

// Yahoo sends an ETF, an index or a coin none Stonks shows.
function hasFundamentals(quote) {
  return !!quote && quote.instrumentType === "EQUITY"
}

// Printable ASCII token without whitespace, quotes, backslashes, or HTML/JSON
// delimiters, so error pages and curl config metacharacters never pass.
var SAFE_CRUMB = /^[\x21\x23-\x3b\x3d\x3f-\x5b\x5d-\x7a\x7c\x7e]{1,128}$/

function parseCrumb(body) {
  if (typeof body !== "string" || body.length > MOST_CRUMB_BYTES * 2) return ""
  var trimmed = body.trim()
  return SAFE_CRUMB.test(trimmed) ? trimmed : ""
}

function quoteUrl(symbol, crumb) {
  if (!Format.validSymbol(symbol) || !parseCrumb(crumb)) return ""
  return QUOTE_URL + "?symbols=" + encodeURIComponent(symbol)
    + "&fields=" + QUOTE_FIELDS
    + "&crumb=" + encodeURIComponent(crumb)
}

// Markets quoted in sub-units (pence, rand cents, agorot, Kuwaiti fils) report
// market cap in whole units.
function wholeCurrency(currency) {
  var code = String(currency || "")
  if (code === "GBp") return "GBP"
  if (code === "ZAc") return "ZAR"
  if (code === "ILA" || code === "ILa") return "ILS"
  if (code === "KWF") return "KWD"
  return code
}

// Returns null on any error, empty result, non-equity, wrong symbol, or
// stripped payload with neither cap nor P/E, so previously cached figures are
// never overwritten by a broken 200 OK.
function parseFundamentals(json, symbol) {
  var target = String(symbol || "").trim().toUpperCase()
  if (!target || !json || !json.quoteResponse || json.quoteResponse.error) return null
  var results = Format.fetchedList(json.quoteResponse.result, MOST_FUNDAMENTALS)
  if (!results) return null
  var item = null
  for (var i = 0; i < results.length; i++) {
    var candidate = results[i]
    if (candidate && typeof candidate.symbol === "string" && candidate.symbol.toUpperCase() === target) {
      item = candidate
      break
    }
  }
  if (!item || item.quoteType !== "EQUITY") return null
  var anchorPrice = item.regularMarketPrice
  if (!Format.isFiniteNumber(anchorPrice) || anchorPrice <= 0) return null
  var rawCurrency = Format.fetchedText(item.currency, Format.MOST_CODE)
  var whole = wholeCurrency(rawCurrency)
  var cap = Format.isFiniteNumber(item.marketCap) && item.marketCap > 0
    ? { value: item.marketCap, price: anchorPrice, currency: whole, quoteCurrency: rawCurrency }
    : null
  var epsRaw = item.epsTrailingTwelveMonths
  var loss = Format.isFiniteNumber(epsRaw) && epsRaw <= 0
  var pe = !loss && Format.isFiniteNumber(item.trailingPE) && item.trailingPE > 0
    ? { ratio: item.trailingPE, price: anchorPrice, quoteCurrency: rawCurrency }
    : null
  var finCurrency = Format.fetchedText(item.financialCurrency, Format.MOST_CODE)
  var sales = whole && finCurrency === whole && Format.isFiniteNumber(item.revenue) && item.revenue > 0
    ? { value: item.revenue, currency: finCurrency }
    : null
  if (!cap && !pe) return null
  return { cap: cap, pe: pe, sales: sales }
}

function freshFundamentals(entry, now) {
  return entry && entry.status === "ok" && now - entry.checkedAt < FUNDAMENTALS_FRESH ? entry : null
}

// A listing's cap, P/E and sales are due when missing, when the last ask failed, or
// when they are a day old.
function fundamentalsDue(entry, now) {
  return !freshFundamentals(entry, now)
}

// Both prices must use the same unit. A pound and a penny share a
// whole currency but comparing them would scale the figure by 100.
function scaledFigure(anchor, value, price, currency) {
  if (!currency || anchor.quoteCurrency !== currency) return null
  if (!Format.isFiniteNumber(value) || value <= 0
      || !Format.isFiniteNumber(anchor.price) || anchor.price <= 0
      || !Format.isFiniteNumber(price) || price <= 0) return null
  var scaled = value * price / anchor.price
  return Format.isFiniteNumber(scaled) && scaled > 0 ? scaled : null
}

function capValue(fundamentals, price, currency) {
  var cap = fundamentals ? fundamentals.cap : null
  return cap ? scaledFigure(cap, cap.value, price, currency) : null
}

function peRatio(fundamentals, price, currency) {
  var pe = fundamentals ? fundamentals.pe : null
  return pe ? scaledFigure(pe, pe.ratio, price, currency) : null
}

function psRatio(fundamentals, price, currency) {
  var sales = fundamentals ? fundamentals.sales : null
  if (!sales || !Format.isFiniteNumber(sales.value) || sales.value <= 0) return null
  var cap = capValue(fundamentals, price, currency)
  if (cap === null || !sales.currency || fundamentals.cap.currency !== sales.currency) return null
  var ratio = cap / sales.value
  return Format.isFiniteNumber(ratio) && ratio > 0 ? ratio : null
}

// One decimal under 100, as far as that decimal doesn't round up to it.
function peText(value) {
  return value < 99.95 ? value.toFixed(1) : Format.grouped(String(Math.round(value)))
}

// Two decimals under 1, then as peText, each boundary where rounding would cross it.
function psText(value) {
  return value < 0.995 ? value.toFixed(2) : peText(value)
}

// On 1Y the range is the chart's own low and high (`yearEnds`), so the line
// and the chart's marks agree: Yahoo's 52 weeks leave out the 1Y range's
// first day. Those ends take in the trades Stonks shows (`History.rangeEnds`),
// so an end the day or a trade reaches takes its tone. Elsewhere a trade
// Stonks shows past Yahoo's marks widens them, as the day does: Yahoo's 52
// weeks leave out the night and the hours around the session. A longer range
// never stands in: its ends can be older than a year. Trades, and on 1Y the
// day's high and low, compare at the listing's decimals, so float noise never
// passes a mark. The cap and P/E (or P/S) slots stay while unknown, so the line keeps
// its shape.
function yearLine(quote, fundamentals, yearEnds, trades, newest) {
  if (!quote) return null
  var q = quote
  var head = headlineQuote(q)
  var reads = function(v) { return yearPrice(v, q.priceDigits) }
  var both = Format.isFiniteNumber(q.fiftyTwoWeekLow) && Format.isFiniteNumber(q.fiftyTwoWeekHigh)
  var low = null
  var high = null
  var atHigh = false
  var atLow = false
  if (yearEnds) {
    low = reads(yearEnds.low.p)
    high = reads(yearEnds.high.p)
    var reached = [q.dayHigh, q.dayLow].concat((trades || []).map(function(trade) { return trade.p }))
      .filter(function(p) { return Format.isFiniteNumber(p) })
    atHigh = reached.some(function(p) { return reads(p) >= high })
    atLow = reached.some(function(p) { return reads(p) <= low })
  } else if (both) {
    low = reads(q.fiftyTwoWeekLow)
    high = reads(q.fiftyTwoWeekHigh)
    if (Format.isFiniteNumber(q.dayHigh) && reads(q.dayHigh) >= high) { high = reads(q.dayHigh); atHigh = true }
    if (Format.isFiniteNumber(q.dayLow) && reads(q.dayLow) <= low) { low = reads(q.dayLow); atLow = true }
    ;(head ? [{ p: head.price }] : []).concat(trades || []).forEach(function(trade) {
      if (!trade || !Format.isFiniteNumber(trade.p)) return
      var price = reads(trade.p)
      if (price > high) { high = price; atHigh = true }
      if (price < low) { low = price; atLow = true }
    })
  }
  var current = newest && Format.isFiniteNumber(newest.p) ? newest.p : (head ? head.price : null)
  var line = infoRange(q, low, high, current)
  if (atHigh) line.highTone = "up"
  if (atLow) line.lowTone = "down"
  var facts = []
  if (hasFundamentals(q)) {
    var cap = fundamentals ? fundamentals.cap : null
    var capNum = head ? capValue(fundamentals, head.price, q.currency) : null
    var pe = head ? peRatio(fundamentals, head.price, q.currency) : null
    var ps = pe === null && head ? psRatio(fundamentals, head.price, q.currency) : null
    var code = cap && cap.currency ? cap.currency + " " : ""
    facts.push({
      label: "MKT CAP",
      value: capNum !== null ? code + Format.compactNumber(capNum) : ""
    })
    var showPs = pe === null && ps !== null
    facts.push({
      label: showPs ? "P/S" : "P/E",
      value: pe !== null ? peText(pe) : showPs ? psText(ps) : ""
    })
  }
  return { title: "52W", range: line, facts: facts }
}


// ---- Search

// Yahoo's symbol search: its URL and its answer.

var SEARCH_URL = "https://query2.finance.yahoo.com/v1/finance/search"

// Yahoo's answers asked for, and the most of the list's own shown above them.
var SHOWN_RESULTS = 8

var MOST_QUERY = 200

// Half a UTF-16 pair, as a cut between an emoji's halves leaves one, can't
// go in a URL, so it is left out of the words asked, and a whole pair stays.
function searchUrl(query) {
  var carried = String(query || "").slice(0, MOST_QUERY).replace(/[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]/g, function(c) { return c.length === 2 ? c : "" })
  return SEARCH_URL + "?q=" + encodeURIComponent(carried) + "&quotesCount=" + SHOWN_RESULTS + "&newsCount=0"
}

// Why a lookup failed, from its answer (`Fetch.answers`), or none: "none"
// when nothing answered, "refused" when Yahoo wants fewer requests, and
// "missing" for the 400 Yahoo gives a question it can't search, such as an
// emoji, which asking again won't change. Any other refusal, such as a 403,
// may pass, so it is "other" and can be asked again.
function failure(answer) {
  if (!answer || answer.kind === "none" || answer.kind === "refused") return answer ? answer.kind : "none"
  return answer.status === 400 ? "missing" : "other"
}

// The answers read since search opened, kept by the words they answer, so
// words typed again answer at once and nothing is asked. A Map, since words
// a person types may be any words, "constructor" among them. Each rule
// returns a new one.
function keptAnswer(kept, words) {
  return kept.has(words) ? kept.get(words) : null
}

// Only an answer read is kept: words whose lookup failed are asked again.
// The last 64 answers are kept: a person types a few dozen words in a search.
function withAnswer(kept, words, found) {
  if (!found) return kept
  var next = new Map(kept)
  next.delete(words)
  next.set(words, found)
  while (next.size > 64) next.delete(next.keys().next().value)
  return next
}

function withoutAnswer(kept, words) {
  if (!kept.has(words)) return kept
  var next = new Map(kept)
  next.delete(words)
  return next
}

// Yahoo sends at most the 8 asked for; past this, an answer is bad.
var MOST_QUOTES = 40

var FOLLOWED = ["EQUITY", "ETF", "INDEX", "CRYPTOCURRENCY", "CURRENCY"]

// A continuous symbol follows the front contract as it changes. A dated
// contract (M6EH27.CME, for example) would stop updating at expiry.
function followed(q) {
  if (q.quoteType === "FUTURE") return /^[A-Z0-9]+=F$/.test(q.symbol)
  return !q.quoteType || FOLLOWED.indexOf(q.quoteType) >= 0
}

function parseSearch(json) {
  var quotes = Format.fetchedList((json && json.quotes) || [], MOST_QUOTES)
  if (!quotes) return null
  var results = []
  var left = []
  var topLeftOut = false
  for (var i = 0; i < quotes.length; i++) {
    var rawSymbol = quotes[i] ? quotes[i].symbol : null
    if (!Format.validSymbol(rawSymbol)) continue
    var q = {
      symbol: rawSymbol,
      quoteType: Format.fetchedText(quotes[i].quoteType, Format.MOST_CODE),
      typeDisp: Format.fetchedText(quotes[i].typeDisp, Format.MOST_NAME),
      exchange: Format.fetchedText(quotes[i].exchange, Format.MOST_CODE),
      longname: Format.fetchedText(quotes[i].longname, Format.MOST_NAME),
      shortname: Format.fetchedText(quotes[i].shortname, Format.MOST_NAME)
    }
    if (!followed(q)) {
      if (results.length === 0 && left.length === 0) topLeftOut = true
      left.push(q)
      continue
    }
    results.push({ symbol: q.symbol, name: searchName(q), exchange: EXCHANGE_NAMES[q.exchange] || q.exchange.toUpperCase(),
      instrumentType: q.quoteType })
  }
  return { results: results, note: leftOutNote(left), topLeftOut: topLeftOut }
}

// Kinds seen in Yahoo's search answers.
var KIND_NAMES = Object.assign(Object.create(null), {
  MUTUALFUND: "mutual funds",
  MONEY_MARKET: "money market funds",
  FUTURE: "dated futures",
  OPTION: "options"
})

function leftOutNote(left) {
  var names = []
  for (var i = 0; i < left.length; i++) {
    var word = String(left[i].typeDisp || left[i].quoteType).toLowerCase()
    var name = KIND_NAMES[left[i].quoteType] || (/s$/.test(word) ? word : word + "s")
    if (names.indexOf(name) < 0) names.push(name)
  }
  if (names.length === 0) return ""
  var listed = names.length < 3 ? names.join(" or ")
    : names.slice(0, -1).join(", ") + ", or " + names[names.length - 1]
  return "Stonks doesn't show " + listed
}

// Read from the end, a character at a time: a regex for "two spaces, a
// capital, the end" retries from every space. (Qt's JavaScript has no
// trimEnd.)
function searchName(q) {
  if (q.longname) return q.longname
  if (!q.shortname) return q.symbol
  var name = q.shortname
  var spaces = 0
  while (spaces < name.length - 1 && /\s/.test(name.charAt(name.length - 2 - spaces))) spaces++
  var lettered = spaces >= 2 && /[A-Z]/.test(name.charAt(name.length - 1))
  return (lettered ? name.slice(0, -1) : name).trim()
}

// Exact words only. Yahoo can return a company called GOLD and no gold
// future. Keep those results below the benchmark, with no second lookup.
var BENCHMARKS = [
  { words: ["gold"], symbol: "GC=F", name: "Gold futures", exchange: "COMEX" },
  { words: ["oil", "wti", "wti crude", "crude", "crude oil"], symbol: "CL=F", name: "WTI crude oil futures", exchange: "NYMEX" },
  { words: ["brent", "brent crude", "brent oil"], symbol: "BZ=F", name: "Brent crude oil futures", exchange: "NYMEX" },
  { words: ["natural gas", "natgas", "henry hub"], symbol: "NG=F", name: "Henry Hub natural gas futures", exchange: "NYMEX" },
  { words: ["ttf", "dutch ttf"], symbol: "TTF=F", name: "Dutch TTF natural gas futures", exchange: "NYMEX" },
  { words: ["silver"], symbol: "SI=F", name: "Silver futures", exchange: "COMEX" },
  { words: ["us 10y", "10y", "10y yield", "treasury"], symbol: "^TNX", name: "US 10-year Treasury yield", exchange: "CBOE" },
  { words: ["s&p", "s&p 500"], symbol: "^GSPC", name: "S&P 500", exchange: "S&P" },
  { words: ["nasdaq 100"], symbol: "^NDX", name: "Nasdaq 100", exchange: "NASDAQ" },
  { words: ["dxy"], symbol: "DX-Y.NYB", name: "US Dollar Index", exchange: "ICE" },
  { words: ["eur/usd", "eurusd", "euro"], symbol: "EURUSD=X", name: "EUR/USD", exchange: "FX" },
  { words: ["usd/jpy", "usdjpy", "yen"], symbol: "USDJPY=X", name: "USD/JPY", exchange: "FX" }
]

function benchmark(query) {
  var words = query.trim().toLowerCase().replace(/\s+/g, " ")
  return BENCHMARKS.find(function(b) { return b.words.indexOf(words) >= 0 })
}

// The benchmark, then the list's own matches: the exact symbol, symbols
// starting with the query, then names with a word that does.
function localMatches(query, symbols, quotes) {
  var q = String(query || "").trim().toLowerCase()
  if (q === "") return []
  var first = benchmark(q)
  var exact = first ? [first.symbol] : []
  var bySymbol = []
  var byName = []
  for (var i = 0; i < symbols.length; i++) {
    var symbol = symbols[i]
    var lower = symbol.toLowerCase()
    var quote = quotes[symbol]
    if (first && symbol === first.symbol) continue
    if (lower === q) exact.push(symbol)
    else if (lower.indexOf(q) === 0) bySymbol.push(symbol)
    else if (quote && (" " + String(quote.name || "").toLowerCase()).indexOf(" " + q) >= 0) byName.push(symbol)
  }
  return exact.concat(bySymbol, byName).slice(0, SHOWN_RESULTS)
}
