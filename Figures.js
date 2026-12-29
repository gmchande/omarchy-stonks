.pragma library
.import "Calendar.js" as Calendar
.import "Chart.js" as Chart
.import "Format.js" as Format
.import "History.js" as History
.import "Market.js" as Market
.import "Overnight.js" as Overnight
.import "Quote.js" as Quote
// What a quote shows on screen, in rows, the hero, the info lines and the
// pill. Knows nothing of how the quote was parsed or when markets open.

// The bar's arrow lies level only beside 0.00%. Any other move tilts it at
// least 25°, enough to see its way, and 3% or more the full 45°.
function arrowAngle(pctChange) {
  if (Format.changeTone({ pct: pctChange }, "pct") === "flat") return 0
  return Math.sign(pctChange) * Math.min(45, 25 + Math.abs(pctChange) * 20 / 3)
}

// The exchange and unit share their own line, even if the name above is cut.
function listingMeta(quote) {
  return quote.instrumentType === "INDEX" || !quote.currency ? quote.exchange
    : quote.exchange + " · " + currencyLabel(quote.currency)
}

function currencyLabel(code) {
  return code === "GBp" ? "PENCE" : code
}

// An exchange with no extended session echoes its close as a pre- or
// post-market price, so one that reads as the close is left out; an
// overnight one is a trade, and stays.
function extendedStack(quote, latest, now, day, changeMode, calendars) {
  var ext = Quote.extendedTrade(quote, latest)
  var close = Quote.regularClose(quote)
  var overnight = !!ext && ext.phase === "overnight"
  var digits = quote.priceDigits
  if (!ext || !Format.isFiniteNumber(close) || (!overnight && Quote.priceText(quote, ext.p) === Quote.priceText(quote, close))) return null
  var unit = changeMode === "abs" ? "abs" : "pct"
  var chg = Quote.change({ prevClose: close }, ext.p, digits)
  return {
    price: Quote.priceText(quote, ext.p),
    changeText: moveText(quote, chg, unit),
    tone: Format.changeTone(chg, unit, digits),
    label: overnight ? "OVERNIGHT" : ext.phase === "post" ? "AFTER HOURS" : "PRE-MARKET",
    time: overnight ? Market.tradeTime(day || quote, ext.t, calendars) : "",
    stale: overnight && now - ext.t > Overnight.OVERNIGHT_STALE
  }
}

// A bar is five minutes of trades, so the words speak of the chart. One bar
// is the only one once its day is over (`axis.closes` where a night follows);
// before that it may be the first of many. They count every trade of the
// day (`day.trades`), as its low and high do, though the chart starts at
// the open, and name the day of one that isn't today's. An empty
// day says nothing before its bell, as an index has no trade before it, nor
// beside a quote that is a trade of its session. Yahoo stamps its live
// moment at the price's own second, apart from the bars at their five-minute
// starts.
function dayNote(day, now, calendars) {
  if (!day) return ""
  var pts = day.trades || day.points
  var over = now >= (day.axis && day.axis.closes ? day.axis.closes : Quote.dayEnd(day))
  if (pts.length === 1) return pts[0].t % (5 * 60) === 0 && over
    ? "Traded only at " + Market.tradeDay(day, pts[0].t, now, calendars) + Market.tradeTime(day, pts[0].t, calendars) : ""
  if (pts.length > 1) return ""
  var regular = day.session.regular
  if (!regular) return "No trades today"
  if (day.untraded) return "Not traded yet"
  var head = Quote.headlineQuote(day)
  var tradedToday = !!head && head.t !== null && head.t >= regular.start
  if (now < regular.start || tradedToday) return ""
  return exchangeDay(day, regular.start, calendars) === exchangeDay(day, now, calendars) ? "No trades today"
    : "No trades on " + Format.WEEKDAYS[Format.localClock(regular.start, Market.tradeClock(day, regular.start, calendars).offset).weekday]
}

function exchangeDay(quote, t, calendars) {
  return quote && Format.isFiniteNumber(t) ? Math.floor((t + Market.tradeClock(quote, t, calendars).offset) / 86400) : null
}

// The chart's high and low as the Ruler names them (`Chart.viewEnds`): each
// one's price, when it was, how far along the chart (`x`, null where no bar
// says when), and its tone once `price`, the newest, has reached it.
function endMarks(quote, day, history, ends, price, calendars) {
  if (!ends || !quote || !day) return null
  var marks = history ? History.rangeMarks(history, ends, quote, function(t) { return Market.tradeClock(quote, t, calendars) })
    : dayMarks(day, quote, ends, calendars)
  var reads = function(v) { return Quote.yearPrice(v, quote.priceDigits) }
  var known = Format.isFiniteNumber(price)
  marks.high.tone = known && reads(price) >= reads(ends.high.p) ? "up" : ""
  marks.low.tone = known && reads(price) <= reads(ends.low.p) ? "down" : ""
  return marks
}

function dayMarks(day, quote, ends, calendars) {
  var mark = function(end) {
    var x = Format.isFiniteNumber(end.t) ? Chart.fractionAtTime(day, end.t) : -1
    return { x: x < 0 ? null : x, p: end.p, price: Quote.priceText(quote, end.p), date: x < 0 ? "" : Market.tradeTime(day, end.t, calendars) }
  }
  return { high: mark(ends.high), low: mark(ends.low) }
}

function pastDayName(quote, t, today, calendars) {
  var day = exchangeDay(quote, t, calendars)
  return day !== null && today - day > 0 ? dayName(quote, t, today, calendars) : ""
}

// No calendar closes longer than five days (Tokyo's Golden Week), so a
// weekday names one of the six days before today. A week old or more says
// its date, 4 SEP: a weekday would read as this week's, a month alone as
// the month.
function dayName(quote, t, today, calendars) {
  var day = exchangeDay(quote, t, calendars)
  var d = new Date(day * 86400000)
  return today - day < 7 ? Format.WEEKDAYS[d.getUTCDay()].toUpperCase() : d.getUTCDate() + " " + Format.MONTHS[d.getUTCMonth()]
}

// Keep the range, IPO and the exchange's clock intact in a sentence.
function stripLabel(text) {
  if (text.indexOf("┄ ") === 0) return "┄ " + stripLabel(text.slice(2))
  var range = /^(24H|[0-9]+[DWMY]|YTD|ALL|IPO)\b/.exec(text)
  if (range) return range[0] + text.slice(range[0].length).toLowerCase()
  return Format.sentenceCase(text).replace("Since ipo", "Since IPO")
}

// Keep the session boundary separate from the scrub clock. A scrub must
// never rescan the list to decide which rows need their day named.
function rowsNightStart(symbols, trades, calendars) {
  var first = null
  for (var i = 0; i < symbols.length; i++) {
    var trade = trades[symbols[i]]
    if (trade && trade.joined && trade.closed && (first === null || trade.t < first)) first = trade.t
  }
  if (first === null) return null
  var cal = Overnight.overnightMarket(calendars)
  var night = cal && Overnight.nightAt(cal, first)
  return night ? night.start : first
}

function rowsOvernight(start, scrubT) {
  return start !== null && (!scrubT || scrubT >= start)
}

// What the header says, by what wins: trouble, then a chart loading, a
// refresh asked for, a range that failed, a scrub of a range, and the
// market's words. `forms` are its words, each shorter than the last;
// `trouble`, whether they are trouble; `offersRetry`, whether they offer to
// try the range again. `s`:
// - `hasService`, else `whenMissing` says so.
// - `scrubbed`: a scrub or replay shows a moment. `refreshing`: a refresh
//   the reader asked for is out. `rangeFailed`: the range on show failed,
//   and `chartRange` is it.
// - `pause`: Yahoo's (`Market.hostPause`), said where a stock warns
//   (`warnings`), and short in the panel (`compact`). `yahooDown`: every
//   stock warns. `quoted`: the stock on show has a quote, whose refresh
//   failed (`featuredFailed`); `symbol` is it.
// - `loading`: a chart is on its way, said as `loadingText` where one is on
//   show (`hasChart`), and nothing before any.
// - `scrubForms`: a range's scrub, null without. `marketForms`: the
//   market's.
// A refetch the service makes itself says nothing, out or failed.
function headerLine(s) {
  var said = function(forms) { return { forms: forms, trouble: false, offersRetry: false } }
  if (!s.hasService) return said([s.whenMissing])
  if (!s.scrubbed && !s.refreshing && !s.rangeFailed) {
    var trouble = s.pause && s.warnings > 0 ? (s.compact ? s.pause.forms.slice(1) : s.pause.forms)
      : s.yahooDown ? ["Can't get prices · Stonks keeps trying", "Can't get prices"]
      : s.quoted && s.featuredFailed ? ["Refresh failed for " + s.symbol + " · Retrying", "Refresh failed · Retrying", "Refresh failed"]
      : s.warnings > 0 ? ["Prices late · Retrying", "Prices late"]
      : null
    if (trouble) return { forms: trouble, trouble: true, offersRetry: false }
  }
  if (s.loading) return said([s.hasChart ? s.loadingText : ""])
  if (s.refreshing && !s.scrubbed) return said(["Refreshing"])
  if (s.rangeFailed) return { forms: [s.chartRange.toUpperCase() + " unavailable"], trouble: false, offersRetry: true }
  if (s.scrubForms) return said(s.scrubForms)
  if (s.quoted) return said(s.marketForms)
  return said([s.whenMissing])
}

// A row, matching what the panel shows on 1D: at rest its newest trade,
// overnight included; scrubbed at `scrubT`, its own line (`Chart.lineDay`),
// never a later price before that line begins.
function listRow(quote, mode, newest, line, scrubT) {
  if (!scrubT || !line || !line.points.length) return rowModel(quote, 0, mode, newest)
  if (scrubT < line.points[0].t) {
    // The whole line still shows its colours. Only the figures go blank.
    var rest = Quote.restingRead(quote, newest)
    var direction = Quote.change(rest.base, rest.price)
    return { symbol: quote.symbol, name: quote.name, price: null, priceText: "—", changeLine: "", tone: "flat",
      dayUp: direction.pct === null ? null : direction.up, beforeFirst: true }
  }
  return rowModel(line, scrubT, mode, newest)
}

// A row's note after its name: while any row trades overnight
// (`overnightList`), rows trading tonight say only their name and a row still
// on its day names that day ("Today", "Mon", "8 Sep", or "24h" for a coin).
// Nothing at other hours.
function rowNote(quote, view, overnightList, now, calendars) {
  if (!overnightList || !quote || !view) return ""
  if (view.newest && view.newest.joined) return ""
  if (quote.untraded) return ""
  if (quote.rolling) return "24h"
  var t = view.newest ? view.newest.dayStart : view.asOf
  if (!Format.isFiniteNumber(t) || !Format.isFiniteNumber(now) || now <= 0) return ""
  var today = exchangeDay(quote, now, calendars)
  return today === null ? "" : Format.sentenceCase(moveDay(quote, t, today, calendars))
}

function reading(quote, scrubT, newest) {
  if (!scrubT) return Quote.restingRead(quote, newest)
  var read = Quote.readingAt(quote, scrubT)
  return { price: read.price, t: read.t, base: scrubbedBase(quote, scrubT, newest) }
}

function moveText(quote, change, mode) {
  var text = Format.changeText(change, mode, quote.priceDigits)
  return mode === "abs" && change.pct !== null && Quote.treasuryYield(quote) ? text + " PTS" : text
}

// Every price on screen comes from here. It carries no drawing and reads no
// clock, so a row isn't derived again every second; `scrubT` comes snapped.
// `dayUp` counts from the close whatever the mode, so the chart's fill
// doesn't flip with it. A listing yet to trade shows its IPO price, named
// as such (`heroLines`), with no move: `price` stays null, as no trade is.
function rowModel(quote, scrubT, mode, newest) {
  var since = !scrubT && newest ? newest : null
  var read = reading(quote, scrubT, newest || null)
  var chg = Quote.change(read.base, read.price, quote.priceDigits)
  var move = moveText(quote, chg, mode)
  return {
    symbol: quote.symbol,
    name: quote.name,
    price: read.price,
    priceText: Quote.priceText(quote, quote.untraded ? quote.prevClose : read.price),
    asOf: read.t,
    // The close the day's change counts from, the dashed line's for a scrub.
    close: read.base.prevClose,
    pct: chg.pct,
    abs: chg.abs,
    tone: Format.changeTone(chg, mode, quote.priceDigits),
    dayUp: chg.pct === null ? null : chg.up,
    dayTone: Format.changeTone(chg, "pct", quote.priceDigits),
    changeText: move,
    // The unit `changeText` says the move in.
    unit: mode === "abs" ? "abs" : "pct",
    changeLine: move,
    periodLabel: !since && quote.rolling ? "24H" : "",
    newest: since
  }
}

// A scrub after the bell counts from the close just gone when the chart
// joins the following session to the day that closed.
function scrubbedBase(quote, t, newest) {
  var bell = Chart.nightBell(quote)
  if (bell === null && newest && newest.stepped && quote.session.regular) bell = quote.session.regular.end
  var tail = Quote.tailStart(quote)
  if ((bell !== null && t >= bell) || (tail !== null && t >= tail && Quote.lastTradeTime(quote) >= tail))
    return { prevClose: Quote.regularClose(quote) }
  return { prevClose: Quote.dayBase(quote) }
}

// The chart's dashed line in words: the close before the day on the chart,
// named by its day (`closeName`). A coin never closes: its day starts at its
// price 24 hours ago.
function dayBaselineText(day, today, calendars) {
  var base = Quote.priceText(day, Quote.dayBase(day))
  if (day.rolling) return "24H AGO " + base
  var reg = day.session.regular
  return (reg ? closeName(day, reg.start, today, calendars) : "PREV CLOSE") + " " + base
}

// What a scrubbed moment `t` counts from, in words: past the bell of a day
// tonight has traded on, the close just gone, the panel's dashed line
// (`Chart.nightBell`).
function scrubBaselineText(day, t, today, calendars) {
  var bell = Chart.nightBell(day)
  if (bell === null || t < bell) return dayBaselineText(day, today, calendars)
  var named = closeLabel(day, today, calendars)
  return named.label + (named.time ? " " + named.time : "") + " " + Quote.priceText(day, Quote.regularClose(day))
}

// A close that isn't known has no dashed line on the chart, and so no legend:
// as at an open abroad before Yahoo counts from the close just gone, and on a
// future's settled day whose close Yahoo has moved on from.
function scrubLegend(day, t, today, calendars) {
  var bell = Chart.nightBell(day)
  var close = bell === null || t < bell ? Quote.dayBase(day) : Quote.regularClose(day)
  return Format.isFiniteNumber(close) ? "┄ " + scrubBaselineText(day, t, today, calendars) : ""
}

// The headline's close, named by its day once that day is past. Where Yahoo
// sent no price, the headline is the chart's last bar, which isn't the
// close: LAST TRADE and its time.
function closeLabel(quote, today, calendars) {
  var head = Quote.headlineQuote(quote)
  var day = head && head.t !== null ? pastDayName(quote, head.t, today, calendars) : ""
  if (head && head.source === "chart") return { label: "LAST TRADE", time: (day ? day + " " : "") + Market.tradeTime(quote, head.t, calendars) }
  return { label: (day ? day + " " : "") + "CLOSE", time: "" }
}

// The close before the price on top, which the price on top no longer is,
// and its day's move: CLOSE 171.99 −5.68%, or MON CLOSE once that day is
// past. Where the price on top is that close, counted from the same close
// (`shown`), it would only repeat it, except when it explains a flat
// after-hours move.
function closeLine(quote, today, changeMode, shown, calendars) {
  var row = rowModel(quote, 0, changeMode === "abs" ? "abs" : "pct")
  var same = shown.newest.phase !== "post" && row.priceText === shown.priceText && row.close === shown.close
  var named = closeLabel(quote, today, calendars)
  return { label: named.label, time: named.time, price: same ? "" : row.priceText, changeText: same ? "" : row.changeText,
    tone: same ? "flat" : row.tone, stale: false }
}

// The part of a day's move since its close, while the price on top is a
// trade after its bell. A move that rounds to zero still names its session.
function sinceClose(quote, newest, changeMode) {
  var unit = changeMode === "abs" ? "abs" : "pct"
  var since = Quote.change({ prevClose: Quote.regularClose(quote) }, newest.p, quote.priceDigits)
  var tone = Format.changeTone(since, unit, quote.priceDigits)
  if (since.pct === null) return null
  var text = moveText(quote, since, unit)
  return { label: Market.phaseLabel(newest.phase).toUpperCase(), changeText: tone === "flat" ? inMoney(quote, text, unit) : text, tone: tone }
}

// TODAY, or the day's name once it is past.
function moveDay(quote, t, today, calendars) {
  return exchangeDay(quote, t, calendars) >= today ? "TODAY" : dayName(quote, t, today, calendars)
}

// What the move on top covers. A day's whole move, after hours in it, is
// its day's; the night's and the pre-market's, counted from the close just
// gone, are their session's. Where Yahoo's quote is older than the day the
// night joined (`joined` without `closed`), the move covers that day too,
// and goes unnamed.
function moveName(quote, newest, from, today, calendars) {
  if (newest) {
    if (newest.joined) return newest.closed ? "OVERNIGHT" : ""
    return newest.closed ? moveDay(quote, quote.session.regular.start, today, calendars) : Market.phaseLabel(newest.phase).toUpperCase()
  }
  return !from ? "" : quote.rolling ? "24H" : moveDay(quote, from.dayT, today, calendars)
}

// A close named by its day, the trading day before the one `t` falls in:
// FRI CLOSE within the week, 4 SEP CLOSE beyond, and PREV CLOSE where no
// calendar can say which day that was. On a listing's first day it is the
// offer price (`Quote.listingDay`). The panel's lines, the scrub's legend and
// the screenshot all name a close this one way.
function closeName(quote, t, today, calendars) {
  if (Quote.listingDay(quote)) return "IPO PRICE"
  var cal = Calendar.calendarFor(calendars, quote)
  var date = Calendar.closeBeforeDate(cal, t)
  return date === null ? "PREV CLOSE" : dayName(quote, Calendar.epochAt(cal, date, "12:00"), today, calendars) + " CLOSE"
}

// The close the move on top counts from (`view.close`), named by its day,
// and the day the price on top is of (`view.asOf`): the session's, or the
// last one's while Yahoo's quote is still its close, before the new day's
// first trade. None where that close isn't known, as at Tokyo's open before
// its first bar.
function closeCountedFrom(quote, view, today, calendars) {
  var reg = quote.session.regular
  if (!reg || !Format.isFiniteNumber(view.close)) return null
  var dayT = Quote.sessionDate(reg, view.asOf)
  return { label: quote.rolling ? "24H AGO" : closeName(quote, dayT, today, calendars),
    price: Quote.priceText(quote, view.close), dayT: dayT }
}

// The two lines under the price and the move, one rule at every hour, and
// the move itself (`move`). Under the price, the close before the price on
// top, named by its day, with its day's move until the next session opens
// (`closeLine`), and while the move on top is the whole day's with trades
// after the bell in it, the part since the close (`since`), which gives way
// first. Where the price on top is a trade of the session or the close
// itself, the close it counts from (`closeCountedFrom`); where it is the
// close and Yahoo holds a pre- or after-hours trade beside it, that trade
// (`extendedStack`). Under the move, its name and the same move in the
// other unit (`view.unit`): TODAY +4.57 USD, OVERNIGHT −1.83 USD,
// PRE-MARKET −5.74 USD, FRI −0.43 USD, 24H −795.72 USD, 1M −90.97 USD,
// On a range or a scrub the dashed line's legend takes the first line's place.
// Where the move isn't known, the first is the close it would count from, if
// known, and the second a mode's or a range's name alone, or at an open
// while the day's move waits on its close, FIRST TRADES · MOVE SOON.
function heroLines(quote, view, latest, now, day, calendars, changeMode, scrubbing) {
  var none = { label: "", changeText: "", tone: "flat" }
  if (!quote || !view) return { close: null, caption: none, move: "" }
  var today = exchangeDay(quote, now, calendars)
  var newest = view.newest || null
  var period = view.periodLabel || ""
  var rangeName = period === "24H" ? "" : period
  var from = rangeName || scrubbing ? null : closeCountedFrom(quote, view, today, calendars)
  var close = null
  if (!scrubbing && !rangeName) close = newest ? closeLine(quote, today, changeMode, view, calendars)
    : extendedStack(quote, latest, now, day, changeMode, calendars) || closeOnly(from, quote.untraded)
  var whole = !!close && !!newest && newest.closed && !newest.joined
  if (whole && close.price === "") close = closeOnly(from) || close
  else if (whole && period === "") {
    close.since = sinceClose(quote, newest, changeMode)
    if (close.since) close.changeText = ""
  }
  if (view.pct === null) return { close: close, caption: { label: !scrubbing && period === "" && moveAwaited(quote, view) ? "FIRST TRADES · MOVE SOON" : rangeName, changeText: "", tone: "flat" }, move: view.changeText }
  var label = scrubbing ? rangeName : period || moveName(quote, newest, from, today, calendars)
  var other = view.unit === "abs" ? "pct" : "abs"
  var caption = { label: label, changeText: inMoney(quote, moveText(quote, view, other), other), tone: Format.changeTone(view, other, quote.priceDigits) }
  return { close: close, caption: caption, move: inMoney(quote, view.changeText, view.unit) }
}

// A move in money beside a percent names its currency, as the listing's
// line does (`listingMeta`), so +4.75 USD never reads as a percent. An
// index moves in points, so its move names none, as in screenshots.
function inMoney(quote, text, unit) {
  return unit === "abs" && quote.currency && quote.instrumentType !== "INDEX" ? text + " " + currencyLabel(quote.currency) : text
}

// The close the move counts from, or only its name where the price on top
// is it (`shown`), as a listing's IPO price before its first trade.
function closeOnly(from, shown) {
  return from ? { label: from.label, time: "", price: shown ? "" : from.price, changeText: "", tone: "flat", stale: false } : null
}

// A price of the session with no close to count from: for minutes after an
// open, until Yahoo's answers count from the close just gone
// (`Chart.carryClose`). A day that is over waits for nothing: a future's
// settled day whose close Yahoo has moved on from stays without a move
// (`Quote.closeMovedOn`).
function moveAwaited(quote, view) {
  var reg = quote.session.regular
  return !!reg && !quote.wholeDay && !Format.isFiniteNumber(view.close) && Format.isFiniteNumber(view.asOf) && view.asOf >= reg.start
}

// Before the first trade, label the offer so it can't read as a trade.
function pillPrice(quote, row) {
  if (!row || (!quote.untraded && !Format.isFiniteNumber(row.price))) return ""
  return inMoney(quote, row.priceText, "abs") + (quote.untraded ? " IPO price" : "")
}

// The pill's hover on a listing's first day: before its first trade, that
// there is none yet, with the IPO price the pill shows; after it, the IPO
// price, while the pill's move (`row`) counts from it rather than
// from the close just gone once tonight or the next day's pre-market
// trades.
function listingNote(quote, row) {
  if (!Quote.listingDay(quote) || !Format.isFiniteNumber(quote.prevClose)) return ""
  var price = Quote.priceText(quote, quote.prevClose)
  if (quote.untraded) return "Not traded yet · IPO price " + price
  return !!row && row.close === quote.prevClose ? "From its IPO price, " + price : ""
}

// The pill's hover past its symbol and move: only what the pill can't
// show. `session`, said beside the price, is that of a price from outside
// the regular one, "after hours", with "as of 23:12" once late, by the rules
// the rows and the panel go by: a row's "As of" (`Market.freshnessText`) and
// the panel's night trade time (`nightTimeShown`). `move` is the pill's, with
// its day, where that covers more than the session: "+0.64% today" after
// hours. `rest` is a regular price's "as of 14:32", or at night how the
// closed day ended, "today −3.45%" or "Fri −1.42%". Nothing while a warning
// names both itself. `fresh` is the pill's own (`Market.freshness`), `row`
// what the pill shows.
function pillNote(quote, row, newest, fresh, mode, calendars, retro) {
  var none = { session: "", move: "", rest: "" }
  if (Market.freshnessWarns(fresh)) return none
  var now = fresh.now
  var late = fresh.state === "aged" || fresh.state === "saved" || nightTimeShown(newest, now)
  var asOf = late ? asOfNote(quote, fresh.asOf, now, calendars) : ""
  if (!newest) return { session: "", move: "", rest: asOf }
  var session = Market.phaseLabel(newest.phase).toLowerCase() + (asOf ? " " + asOf : "")
  var today = exchangeDay(quote, now, calendars)
  if (!newest.joined) {
    var covers = newest.closed && row.pct !== null ? dayWord(moveDay(quote, quote.session.regular.start, today, calendars)) : ""
    return { session: session, move: covers ? Format.lookSigns(row.changeText, retro) + " " + covers : "", rest: "" }
  }
  var closed = rowModel(quote, 0, mode === "abs" ? "abs" : "pct")
  if (closed.pct === null) return { session: session, move: "", rest: "" }
  var head = Quote.headlineQuote(quote)
  var dayT = head && head.t !== null ? head.t : quote.session && quote.session.regular ? quote.session.regular.start : null
  var day = dayT !== null ? dayWord(moveDay(quote, dayT, today, calendars)) : ""
  return { session: session, move: "", rest: (day ? day + " " : "") + Format.lookSigns(closed.changeText, retro) }
}

function dayWord(named) { return named === "TODAY" ? "today" : Format.sentenceCase(named) }

function asOfNote(quote, t, now, calendars) {
  return "as of " + Market.tradeDay(quote, t, now, calendars) + Market.tradeTime(quote, t, calendars)
}

function nightTimeShown(newest, now) {
  return !!newest && newest.phase === "overnight" && now - newest.t > Overnight.OVERNIGHT_AS_OF
}

function newestStale(newest, now) {
  return !!newest && newest.phase === "overnight" && now - newest.t > Overnight.OVERNIGHT_STALE
}

function staleNightNote(quote, newest, now, calendars) {
  return quote && nightTimeShown(newest, now) ? asOfNote(quote, newest.t, now, calendars).toUpperCase() : ""
}

// The bull or bear for a stock's day move, shared by the header and the pill.
// A flat day's is the plain bull, Stonks' own mark, in neither the up nor the
// down colour. None while no move is known, as at an open abroad: the pill
// draws a rule then, as the row draws its dash.
function animalKind(row) {
  return !row || row.dayUp === null ? "" : row.dayTone === "flat" ? "plain" : row.dayTone === "up" ? "bull" : "bear"
}

// The header always has an animal: the plain bull while no move is known.
function headerAnimal(row) { return animalKind(row) || "plain" }


// ---- Share card formatting

// What the screenshot says, in Stonks' own words: every figure is one Stonks
// already shows or knows. The picture outlives the reader's clock, so its
// times always name their zone. Knows nothing of drawing or of files.

// Its axis ends at the newest trade, so a picture taken at 16:03 has no empty
// evening.
function pictureDay(day) {
  if (!day || !day.points.length) return day
  var axis = Chart.chartSpan(day)
  var newest = day.points[day.points.length - 1].t
  return Object.assign({}, day, { axis: Object.assign({}, axis, { end: Math.max(axis.start, newest) }) })
}

// By the calendar that knows that day's clock (`Market.tradeClock`), else
// by Yahoo's.
function local(quote, t, calendars) {
  var at = Market.tradeClock(quote, t, calendars)
  var d = new Date((t + at.offset) * 1000)
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), weekday: d.getUTCDay(),
    clock: Format.hhmm(t, at.offset), zone: at.zone || Format.offsetName(at.offset) }
}

// "16:00 EDT".
function clockOf(quote, t, calendars) {
  var l = local(quote, t, calendars)
  return l.clock + " " + l.zone
}

// "TUE 20 OCT 2026".
function dateOf(quote, t, calendars) {
  var l = local(quote, t, calendars)
  return Format.WEEKDAYS[l.weekday].toUpperCase() + " " + l.d + " " + Format.MONTHS[l.m - 1] + " " + l.y
}

// As a scrub at the bell reads it (`Quote.readingAt`); a cryptocurrency has no
// close.
function headlineIsClose(quote) {
  var head = Quote.headlineQuote(quote)
  var reg = quote.session.regular
  return !quote.crypto && !!head && head.source === "quote" && !!reg && head.t >= reg.end
}

// For a range's bar, the bar: the scrubbed one, or with no headline the last,
// whose close the range then shows.
function moment(o) {
  if (o.history && o.scrubT) {
    var bar = History.historyBarAt(o.history, History.historyFraction(o.history, o.scrubT))
    if (bar) return { t: bar.t, close: false, bar: bar }
  }
  if (!o.history && o.scrubT) {
    var read = Quote.readingAt(o.day, o.scrubT)
    return { t: read.t, close: read.close, bar: null }
  }
  // At rest, the newest price since the close where it is on top, on the day
  // and on a range, whose line ends on it.
  if (o.newest) return { t: o.newest.t, close: false, bar: null }
  var head = Quote.headlineQuote(o.quote)
  if (!head && o.history) {
    var last = History.historyBarAt(o.history, 1)
    if (last) return { t: last.t, close: false, bar: last }
  }
  var close = headlineIsClose(o.quote)
  return { t: close ? o.quote.session.regular.end : head ? head.t : 0, close: close, bar: null }
}

// As its scrub names it (`History.historyScrubForms`), a time always with its
// zone, and without the price, which the picture shows large.
function barDate(history, bar) {
  var day = History.barDay(history, bar, true)
  var clock = day.clock
  return clock ? day.date + ", " + Format.hhmm(bar.t, clock.offset) + " " + (clock.zone || Format.offsetName(clock.offset)) : day.date
}

function sentenceMonths(text) {
  return String(text || "").replace(/\b(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\b/g, function(m) {
    return m.charAt(0) + m.slice(1).toLowerCase()
  })
}

// The range bar's moment in the notification sentence, matching the card's
// date while using natural month casing and the right preposition.
function barSaid(history, bar) {
  var day = History.barDay(history, bar)
  var clock = day.clock
  var at = clock ? " at " + Format.hhmm(bar.t, clock.offset) + " " + (clock.zone || Format.offsetName(clock.offset)) : ""
  if (bar === history.start) {
    if (bar.listed && history.offered) return "at the IPO price"
    if (!bar.clock && !bar.listed) return "at the close before " + sentenceMonths(day.date.replace(/^CLOSE BEFORE /, ""))
    return "on " + sentenceMonths(day.date) + at
  }
  if (clock) return "on " + sentenceMonths(day.date) + at
  if (day.date.indexOf("WEEK OF ") === 0) return "for the week of " + sentenceMonths(day.date.slice(8))
  if (history.interval === "1mo" || history.interval === "3mo") return "for " + sentenceMonths(day.date)
  return "on " + sentenceMonths(day.date)
}

// What a picture says of its price: when it was (`when`), the same for the
// notification in the reader's own clock (`said`), and its currency.
function words(o) {
  var quote = o.quote
  var at = moment(o)
  var history = o.history
  var out = { when: "", said: "",
    currency: quote.instrumentType === "INDEX" ? "" : currencyLabel(String(quote.currency || "")) }
  if (at.bar) {
    out.when = stripLabel(barDate(history, at.bar))
    out.said = barSaid(history, at.bar)
  } else if (at.t) {
    out.when = Format.sentenceCase(dateOf(quote, at.t, o.calendars)) + (at.close ? ", close " : ", ") + clockOf(quote, at.t, o.calendars)
    out.said = at.close ? "at the close" : "at " + Market.tradeTime(quote, at.t, o.calendars)
  }
  return out
}

function span(label, history) {
  if (label === "ALL" && history.bars.length) return "Since " + History.historyDateParts(history, history.bars[0].t).year
  if (label.indexOf("SINCE ") === 0) return stripLabel(label)
  var names = { TODAY: "Today", OVERNIGHT: "Overnight", "PRE-MARKET": "Pre-market", "24H": "In 24 hours",
    "1W": "In a week", "1M": "In a month", "3M": "In 3 months", "6M": "In 6 months", "1Y": "In a year",
    "5Y": "In 5 years", YTD: "This year" }
  return names[label] || (label ? "On " + Format.sentenceCase(label) : "")
}

function baseline(quote, history, view, close, legend, now, calendars) {
  if (!quote || !view) return ""
  if (history) {
    var spec = History.HISTORY_RANGES[history.range]
    var price = Quote.priceText(quote, history.baseline)
    return (history.offered ? "IPO price " + price : price + " at the start") + (spec && spec.scale === "log" ? " · log scale" : "")
  }
  if (legend) return legend.replace(/^┄ /, "")
  if (view.newest && view.newest.stepped) {
    var named = closeLabel(quote, exchangeDay(quote, now, calendars), calendars)
    var steppedPrice = Quote.priceText(quote, view.close)
    return steppedPrice ? stripLabel(named.label) + (named.time ? " " + named.time : "") + " " + steppedPrice : ""
  }
  var from = closeCountedFrom(quote, view, exchangeDay(quote, now, calendars), calendars)
  if (!from || !from.price) return ""
  return from.label === "24H AGO" ? from.price + " 24 hours ago" : stripLabel(from.label) + " " + from.price
}

function units(text) {
  return text.replace(/\bPENCE\b/g, "pence").replace(/\bPTS\b/g, "points")
}

// "AAPL at the close", "AAPL 1Y on 3 Aug 2026".
function subject(symbol, range, said) {
  return symbol + (range && range !== "1D" ? " " + range : "") + (said ? " " + said : "")
}

// So no symbol can name another folder or carry a character a shell or a file
// manager reads.
function fileSymbol(symbol) {
  return String(symbol).toLowerCase().replace(/[^a-z0-9.-]/g, "").slice(0, 32) || "chart"
}

// ---- The two lines under the chart

// Each figure is dim words, the figure, and dim words after it: `label`,
// `value` and `note`, with a `tone` where it is a move. A line too short for
// all of them leaves out the `spare` ones first (`Layout.fitLine`). What
// isn't known has no figure.
function figure(label, value, note, extra) {
  return Object.assign({ label: label, value: value, note: note || "", tone: "", spare: false }, extra)
}

function plainPercent(value) {
  var abs = Math.abs(value)
  return abs < 9.95 ? abs.toFixed(1) + "%" : Format.grouped(String(Math.round(abs))) + "%"
}

// How far `price` is from the high or the low (`end`), as both read on
// screen, and at it only where they read the same: in points for a Treasury
// yield, whose percent of a percent says little.
function fromEnd(quote, price, end, name) {
  var from = Quote.yearPrice(end, quote.priceDigits)
  var gap = Quote.yearPrice(price, quote.priceDigits) - from
  if (gap === 0) return figure("At the " + name, "")
  var share = plainPercent(gap / from * 100)
  return figure("", Quote.treasuryYield(quote) ? Math.abs(gap).toFixed(3) + " pts" : share === "0.0%" ? "<0.1%" : share,
    (gap > 0 ? "above" : "below") + " the " + name)
}

// A coin's volume is money, so it names its currency.
function volumeText(quote, volume) {
  return (quote.crypto && quote.currency ? quote.currency + " " : "") + Format.compactNumber(volume)
}

// Yahoo's volume for an index is its members', and a yield or a currency has
// none.
function countsVolume(quote) {
  return ["EQUITY", "ETF", "CRYPTOCURRENCY", "FUTURE"].indexOf(quote.instrumentType) >= 0
}

// What the range on show did, and under a scrub what has happened since. `o`:
// the `quote`, the `day` drawn, its range's `history` (null on 1D), the
// chart's `ends`, the newest `price`, the moment scrubbed (`scrubT`, 0 for
// none) and the once-a-day `fundamentals`.
function rangeFigures(o) {
  if (!o.quote || !Format.isFiniteNumber(o.price)) return []
  if (o.scrubT) return sinceFigures(o)
  return o.history ? historyFigures(o) : dayFigures(o)
}

function dayFigures(o) {
  var quote = o.quote
  var out = []
  // A day held through the next one's first minutes has no count of its own.
  var volume = o.day && o.day.held ? o.day.volume : quote.volume
  if (countsVolume(quote) && volume > 0) {
    var usual = o.fundamentals ? o.fundamentals.averageVolume : null
    var share = usual > 0 ? Math.round(volume / usual * 100) : null
    out.push(figure("Volume", volumeText(quote, volume),
      share === null ? "" : "(" + (share < 1 ? "<1" : Format.grouped(String(share))) + "% of avg)"))
  }
  if (!o.ends) return out
  var high = fromEnd(quote, o.price, o.ends.high.p, "high")
  var low = fromEnd(quote, o.price, o.ends.low.p, "low")
  // Beside the volume there's room for one: the end the price has passed.
  if (out.length) out.push(o.price < o.ends.low.p ? low : high)
  else out.push(high, low)
  return out
}

var FULL_DAYS = 5
var YEAR = 365.25 * 24 * 60 * 60

function historyFigures(o) {
  var quote = o.quote
  var history = o.history
  var out = o.ends ? [fromEnd(quote, o.price, o.ends.high.p, "high")] : []
  var log = History.HISTORY_RANGES[history.range].scale === "log"
  if (log) {
    var growth = yearlyGrowth(o)
    if (growth !== null) {
      var rate = plainPercent(growth)
      out.push(figure(rate === "0.0%" ? "" : growth < 0 ? "Down" : "Up", rate, "a year"))
    }
  } else if (history.interval === "1d" && countsVolume(quote)) {
    // Full days alone: the newest may still be trading.
    var volumes = history.bars.slice(0, History.ownLast(history)).map(function(bar) { return History.barVolume(history, bar) })
      .filter(function(volume) { return volume !== null })
    if (volumes.length >= FULL_DAYS)
      out.push(figure("Volume", volumeText(quote, volumes.reduce(function(a, b) { return a + b }, 0) / volumes.length), "a day"))
  }
  // Years on, a price is so far above its low that the gap says nothing.
  if (o.ends && (!log || (out.length < 2 && o.price < o.ends.low.p * 3)))
    out.push(fromEnd(quote, o.price, o.ends.low.p, "low"))
  return out
}

// The even yearly rate from the range's start to now, for what an owner can
// hold: an index of shares, which has a volume, but not a volatility index.
// Null under two years, where a yearly rate would dress up a short move.
function yearlyGrowth(o) {
  var kind = o.quote.instrumentType
  var held = kind === "EQUITY" || kind === "ETF" || kind === "CRYPTOCURRENCY"
    || (kind === "INDEX" && !!o.fundamentals && o.fundamentals.averageVolume > 0)
  var bars = History.drawnBars(o.history)
  if (!held || !bars.length || !(o.history.baseline > 0)) return null
  var years = (bars[bars.length - 1].t - bars[0].t) / YEAR
  return years >= 2 ? (Math.pow(o.price / o.history.baseline, 1 / years) - 1) * 100 : null
}

var BAR_SPANS = { "15m": "in 15 min", "30m": "in 30 min", "1h": "that hour", "1d": "that day", "1wk": "that week", "1mo": "that month", "3mo": "that quarter" }

function sinceFigures(o) {
  var quote = o.quote
  var bar = o.history ? History.historyBarAt(o.history, History.historyFraction(o.history, o.scrubT)) : null
  var then = bar ? bar.c : o.day ? Quote.readingAt(o.day, o.scrubT).price : null
  var out = []
  if (Format.isFiniteNumber(then) && then > 0) {
    var move = Quote.change({ prevClose: then }, o.price)
    out.push(figure("Since then", Format.pct(move.pct), "", { tone: Format.changeTone(move, "pct") }))
  }
  var volume = bar ? History.barVolume(o.history, bar) : dayBarVolume(o.day, o.scrubT)
  if (volume !== null) out.push(figure("Volume", volumeText(quote, volume), bar ? BAR_SPANS[o.history.interval] : "in 5 min"))
  return out
}

function dayBarVolume(day, t) {
  var points = day ? day.points : []
  for (var i = points.length - 1; i >= 0; i--)
    if (points[i].t <= t) return t - points[i].t < Quote.BAR && points[i].v > 0 ? points[i].v : null
  return null
}

// What the listing is, the same on every range but one: 1Y's chart already
// is the 52 weeks, so the 200-day average stands where their rule does
// (`yearRange`). It is also what an index, a yield or a currency has, and
// where the window has room for one more (`roomy`), what any listing has. Past
// a contract's last day by `now`, its future trades the next, whose figures
// aren't in yet.
function listingFigures(quote, fundamentals, range, roomy, now) {
  if (!quote || !fundamentals) return []
  var head = Quote.headlineQuote(quote)
  var price = head ? head.price : null
  var out = []
  var kind = quote.instrumentType
  if (kind === "EQUITY" || kind === "CRYPTOCURRENCY") {
    var cap = Quote.capValue(fundamentals, price, quote.currency)
    var code = cap !== null ? fundamentals.cap.currency : ""
    if (cap !== null) out.push(figure("Cap", (code && code !== quote.currency ? code + " " : "") + Format.compactNumber(cap)))
  }
  if (kind === "EQUITY") {
    var pe = Quote.peRatio(fundamentals, price, quote.currency)
    var ps = pe === null ? Quote.psRatio(fundamentals, price, quote.currency) : null
    if (pe !== null) out.push(figure("P/E", Quote.peText(pe)))
    else if (ps !== null) out.push(figure("P/S", Quote.psText(ps)))
  }
  if (kind === "ETF" && fundamentals.fee > 0) out.push(figure("Fee", Number(fundamentals.fee.toFixed(4)) + "%"))
  if ((kind === "EQUITY" || kind === "ETF") && fundamentals.dividendYield > 0)
    out.push(figure("Yield", fundamentals.dividendYield.toFixed(2) + "%", "", { spare: kind === "EQUITY" }))
  if (kind === "ETF" && fundamentals.assets) {
    var assets = fundamentals.assets
    out.push(figure("Assets", (assets.currency !== quote.currency ? assets.currency + " " : "") + Format.compactNumber(assets.value), "", { spare: true }))
  }
  if (kind === "CRYPTOCURRENCY" && fundamentals.supply) out.push(supplyFigure(fundamentals.supply))
  var over = fundamentals.expires && now >= fundamentals.expires + 24 * 60 * 60
  if (kind === "FUTURE" && fundamentals.expires && !over) {
    var day = new Date(fundamentals.expires * 1000)
    out.push(figure("Expires", day.getUTCDate() + " " + Format.sentenceCase(Format.MONTHS[day.getUTCMonth()])))
  }
  if (kind === "FUTURE" && fundamentals.openInterest > 0 && !over)
    out.push(figure("Open interest", Format.compactNumber(fundamentals.openInterest), "", { spare: true }))
  var average = fundamentals.average200
  // An index's points have no currency to match.
  if (average && (kind === "INDEX" || average.quoteCurrency === quote.currency) && (range === "1Y" || roomy || !out.length))
    out.push(figure("200-day average", Quote.priceText(quote, Quote.yearPrice(average.price, quote.priceDigits)), "", { spare: range !== "1Y" && out.length > 0 }))
  return out
}

// Rounded down, so a coin never reads as all out before it is.
function supplyFigure(supply) {
  if (supply.most !== null && supply.value <= supply.most)
    return figure("Supply", (Math.floor(supply.value / supply.most * 1000) / 10).toFixed(1) + "%", "of " + Format.compactNumber(supply.most).replace(".0", ""))
  return figure("Supply", Format.compactNumber(supply.value), supply.uncapped ? "no cap" : "")
}

// A trade Stonks shows past Yahoo's marks widens the 52 weeks, as the day
// does: Yahoo's leave out the night and the hours around the session. A
// longer range never stands in: its ends can be older than a year. Trades
// compare at the listing's decimals, so float noise never passes a mark.
function yearRange(quote, trades, newest) {
  if (!quote) return null
  var q = quote
  var head = Quote.headlineQuote(q)
  var reads = function(v) { return Quote.yearPrice(v, q.priceDigits) }
  var both = Format.isFiniteNumber(q.fiftyTwoWeekLow) && Format.isFiniteNumber(q.fiftyTwoWeekHigh)
  var low = null
  var high = null
  var atHigh = false
  var atLow = false
  if (both) {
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
  var line = Quote.infoRange(q, low, high, current)
  if (atHigh) line.highTone = "up"
  if (atLow) line.lowTone = "down"
  return line
}
