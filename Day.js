.pragma library
.import "Calendar.js" as Calendar
.import "CarriedClose.js" as CarriedClose
.import "Market.js" as Market
.import "Overnight.js" as Overnight
.import "Quote.js" as Quote

// A US stock's or ETF's 1D chart keeps the day that closed until the next
// open, with what has traded since joined at its end. For a stock that
// trades at night, dayChart combines Yahoo's day with Robinhood's trades.
// Otherwise sessionDay uses Yahoo's alone.

// Where the trades joined to the day that closed, tonight's or the coming
// day's pre-market, start counting from its close: its bell, so its after
// hours read against that close too. So do a day abroad's first trades
// joined to the day before it, where that close is known
// (`CarriedClose.heldDay`). Null before the first trade joined, and on any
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
// as `CarriedClose.heldDay` will once that answer comes, counting the same
// bars from 04:00, so the chart never turns to one trade and back.
function heldWindow(cal, quote, bars, reach, win) {
  if (!win || win.open <= quote.session.regular.start || reach >= win.open + CarriedClose.HOLD_LIMIT) return win
  var day = CarriedClose.sessionTrades(quote.points, bars, win.start, win.end)
  return CarriedClose.firstBars(day, win.start) ? drawnWindow(cal, win.start - 1) : win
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
// (`CarriedClose.heldDay`).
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
// next one's first minutes (`CarriedClose.heldDay`) stays, with that day's
// first trades joined at its end, as it does when Robinhood has those
// trades before Yahoo's answer has any (`heldWindow`).
function dayChart(quote, answer, calendars, now) {
  var cal = Calendar.calendarFor(calendars, quote)
  if (!cal || !cal.overnight || !quote.session.regular) return { day: quote, latest: null }
  // allTrades labels each trade with its session, so it needs the early bell too.
  var yahoo = Market.clampedSession(quote.session, cal)
  if (yahoo !== quote.session) quote = Object.assign({}, quote, { session: yahoo })
  var all = Overnight.allTrades(quote, answer.bars)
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
// or the first minutes of a held day (`CarriedClose.heldDay`), skipping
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
