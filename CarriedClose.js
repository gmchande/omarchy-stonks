.pragma library
.import "Calendar.js" as Calendar
.import "Format.js" as Format
.import "Quote.js" as Quote

// The close a move counts from, carried across an open while Yahoo catches up.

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
// held day's open, with its night and pre-market (`Day.dayChart`,
// `Day.sessionDay`). The close before it is the one Stonks drew before the
// open (`heldBase`), and its open its own; the new day's trades count from
// its close, the one the move counts from and the panel's dashed line, as
// for tonight's trades (`Day.nightBell`), or since the new
// day's open (`nextOpen`). Its figures are its own: its open, its low and
// high from its bars, and no volume, which Yahoo gives only the new day's.
// Each is left out where unknown (`held`). Robinhood's trades of the new
// session (`bars`, where the stock trades at night) count toward its
// first bars too, so a chart that has them doesn't hold the day again once
// Yahoo's two-day answer comes. A US stock's (`pre`) count from its
// pre-market, so a day whose pre-market traded holds nothing at the open.
// A trade an hour past the open ends the hold however few came before
// (`HOLD_LIMIT`), as `Day.heldWindow` judges by its reach: a two-day answer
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
    points: quote.before.points.concat(quote.points.map(function(p) { return { t: p.t, p: p.p, s: Quote.pointSession(quote, p) } })),
    prevClose: Format.isFiniteNumber(quote.before.base) ? quote.before.base : null,
    price: close,
    marketTime: known ? quote.before.session.regular.end : null,
    dayOpen: quote.before.dayOpen,
    openSession: quote.before.openSession,
    nextOpen: quote.dayOpen,
    nextOpenAt: quote.session && quote.session.regular ? quote.session.regular.start : null,
    figuresDay: quote.before.session.regular ? quote.before.session.regular.start : null,
    dayLow: Format.isFiniteNumber(quote.before.dayLow) ? quote.before.dayLow : null,
    dayHigh: Format.isFiniteNumber(quote.before.dayHigh) ? quote.before.dayHigh : null,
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
// will (`Day.dayChart`).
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
