.pragma library
.import "Calendar.js" as Calendar
.import "Format.js" as Format
.import "Quote.js" as Quote
// The moment in an exchange's day: its sessions and bells, and the header's
// words for them. Yahoo owns today; the rest is the calendar's.

var PHASES = {
  closed: "Closed", weekend: "Weekend", pre: "Pre-market",
  opening: "Opening bell", open: "Market open", lunch: "Lunch lull", power: "Power hour",
  closing: "Closing bell", post: "After hours", always: "Open around the clock", overnight: "Overnight"
}

function calendarOf(calendars, quote) {
  if (calendars && (calendars.sessions || calendars.cal !== undefined)) return calendars
  return Calendar.calendarFor(calendars, quote)
}

// On a calendar half day where Yahoo still sends a full-day regular end,
// clamp the regular close (and its after-hours span) to the early close so
// the header, freshness, cadence and sleep agree with the exchange. Yahoo
// can move the close itself and still end the after hours at the full day's
// 20:00, as on 24 December 2026, when its last bar came at 16:59: where the
// calendar names the after hours, they end by it either way.
function clampedSession(s, cal) {
  var cache = cal && cal.dateOf ? cal : null
  var c = cache ? cache.cal : cal
  if (!c || !s || !s.regular) return s
  var date = cache ? cache.dateOf(s.regular.start) : Calendar.dateStringOf(Calendar.localDate(s.regular.start, c))
  if (!c.earlyCloses || !c.earlyCloses[date]) return s
  var early
  if (cache) {
    early = cache.earlyOf(date)
  } else {
    var segs = Calendar.segmentsOn(c, date)
    early = segs.length ? { close: segs[segs.length - 1].end, postEnd: c.post ? Calendar.postClose(c, date) : null } : null
  }
  if (!early) return s
  var close = early.close
  if (s.regular.end <= close) {
    if (!s.post || !c.post || s.post.end <= early.postEnd || early.postEnd <= s.post.start) return s
    return { pre: s.pre, regular: s.regular, post: { start: s.post.start, end: early.postEnd } }
  }
  var post = s.post ? { start: close, end: c.post ? early.postEnd : Math.min(s.post.end, close + (s.post.end - s.post.start)) } : null
  return { pre: s.pre, regular: { start: s.regular.start, end: close }, post: post }
}

// Calendar session for a held quote on today's trading day: its regular span,
// plus calendar-defined extended hours where the listing trades them.
function heldDaySession(quote, cal, now) {
  if (!cal || quote.crypto) return null
  var date = Calendar.dateStringOf(Calendar.localDate(now, cal))
  var segs = Calendar.segmentsOn(cal, date)
  if (!segs.length) return null
  var open = segs[0].start
  var close = segs[segs.length - 1].end
  var pre = cal.pre && quote.session.pre ? { start: Calendar.epochAt(cal, date, cal.pre.open), end: open } : null
  var post = cal.post && quote.session.post ? { start: close, end: Calendar.postClose(cal, date) } : null
  var start = pre ? pre.start : open
  var end = post ? post.end : close
  if (now < start || now >= end) return null
  return { pre: pre, regular: { start: open, end: close }, post: post }
}

// A quote held without a fetch passes from its bars' session into Yahoo's
// current period, as Monday's pre-market on Friday's bars.
function clockSession(quote, t, cal) {
  var s = clampedSession(quote.session, cal)
  var c = clampedSession(quote.current, cal)
  if (!c || !c.regular || !s.regular || t < (s.post || s.regular).end) return s
  return t >= (c.pre || c.regular).start && t < (c.post || c.regular).end ? c : s
}

// A calendar-day boundary isn't a bell. Use the trading week for polling,
// and name a session only where we know its hours.
function weekly(quote) {
  var reg = quote.session && quote.session.regular
  return quote.instrumentType === "CURRENCY" || (Quote.globex(quote) && (!reg || reg.end - reg.start >= 23 * 3600))
    || (!quote.crypto && Quote.calendarDay(reg, quote.gmtoffset))
}

function weekOpenHour(quote) {
  return Quote.globex(quote) ? 18 : quote.instrumentType === "CURRENCY" ? 17 : null
}

function weekPhase(quote, t, calendars) {
  var map = Calendar.calendarMap(calendars)
  var local = map && map.US ? Calendar.localDate(t, map.US) : Format.localClock(t, Quote.clockAt(quote, t).offset)
  // Without New York's clock, London alone can't date the weekend
  // boundaries when the two change clocks on different Sundays.
  if (quote.instrumentType === "CURRENCY" && !(map && map.US)) return local.weekday === 6 ? "weekend" : "open"
  var phase = weekPhaseAt(local, weekOpenHour(quote) || 17)
  return phase === "open" && weekHoliday(quote, t, calendars) ? "closed" : phase
}

// The week's clock knows no holiday. FX desks shut on Christmas Day and New
// Year's Day and Globex halts early on every US holiday, yet on Thanksgiving
// a currency pair trades all day, and no calendar Stonks carries tells the
// two apart. So on a trading day New York's exchanges shut for a holiday, a
// weekly market is open only while it trades: `Quote.SETTLED` after its last
// trade, and after that day's own open, it is shut for the holiday, named
// here, else "". Its day runs from the evening open before to 17:00 New York,
// so the evening of a holiday is the next day's and trades by the clock again.
function weekHoliday(quote, t, calendars) {
  var map = Calendar.calendarMap(calendars)
  var ny = map && map.US
  var open = weekOpenHour(quote)
  if (!ny || !open) return ""
  var local = Calendar.localDate(t, ny)
  if (weekPhaseAt(local, open) !== "open") return ""
  var today = Calendar.dateStringOf(local)
  var evening = local.hour >= open
  var kind = Calendar.dayKind(ny, evening ? Calendar.nextDateString(today) : today)
  if (kind.kind !== "closure") return ""
  var opened = Calendar.epochAt(ny, evening ? today : Calendar.previousDateString(today), open + ":00")
  var head = Quote.headlineQuote(quote)
  var traded = head && head.t !== null ? head.t : 0
  return t - Math.max(traded, opened) > Quote.SETTLED ? kind.name : ""
}

function weekPhaseAt(local, open) {
  if (local.weekday === 6 || (local.weekday === 5 && local.hour >= 17)
      || (local.weekday === 0 && local.hour < open)) return "weekend"
  return local.hour >= 17 && local.hour < open ? "closed" : "open"
}

// Only FX and the known Globex contracts have hours we can wait for.
// Friday and Sunday can have different offsets, so date each bell in New York.
function weekBreak(quote, now, calendars) {
  var map = Calendar.calendarMap(calendars)
  var ny = map && map.US
  var open = weekOpenHour(quote)
  if (!ny || !open) return null
  var local = Calendar.localDate(now, ny)
  var phase = weekPhaseAt(local, open)
  if (phase === "open") return null
  var today = Calendar.dateStringOf(local)
  var closeDate = today
  var openDate = today
  if (phase === "weekend") {
    var saturday = local.weekday === 5 ? Calendar.nextDateString(today)
      : local.weekday === 0 ? Calendar.previousDateString(today) : today
    closeDate = Calendar.previousDateString(saturday)
    openDate = Calendar.nextDateString(saturday)
  }
  if (!Calendar.covers(ny, closeDate) || !Calendar.covers(ny, openDate)) return null
  return { close: Calendar.epochAt(ny, closeDate, "17:00"), open: Calendar.epochAt(ny, openDate, open + ":00") }
}

// The chart endpoint carries no market state.
// The hour is by the clock of `t`'s own period, across a change of clocks too.
function sessionPhase(quote, t, cal, calendars) {
  if (weekly(quote)) return weekPhase(quote, t, calendars || (cal && cal.calendars))
  var s = clockSession(quote, t, cal)
  if (quote.crypto) return "always"
  if (!s.regular) return "closed"
  var local = Format.localClock(t, Quote.clockAt(quote, t).offset)
  var future = quote.instrumentType === "FUTURE"
  if (!future && s.pre && t >= s.pre.start && t < s.regular.start) return "pre"
  if (t >= s.regular.start && t < s.regular.end) {
    if (future) return "open"
    if (t < s.regular.start + 30 * 60) return "opening"
    if (t >= s.regular.end - 5 * 60) return "closing"
    if (t >= s.regular.end - 60 * 60) return "power"
    if (local.hour === 12 && quote.timezoneName === "America/New_York") return "lunch"
    return "open"
  }
  if (!future && s.post && t >= s.post.start && t < s.post.end) return "post"
  // Saudi's exchange trades on Sunday.
  var day = function(at) { return Math.floor((at + Quote.clockAt(quote, at).offset) / 86400) }
  var weekend = (local.weekday === 0 || local.weekday === 6) && day(t) !== day(s.regular.start)
  return weekend ? "weekend" : "closed"
}

function phaseLabel(phase) {
  return PHASES[phase] || PHASES.closed
}

function isTrading(phase) {
  return phase === "opening" || phase === "open" || phase === "lunch" || phase === "power" || phase === "closing" || phase === "always"
}

// Yahoo describes one session an answer, so after it there is nothing to
// count to: adding days would land the next open on a holiday.
function secondsToBell(quote, now, cal) {
  var reg = clockSession(quote, now, cal).regular
  if (!reg || quote.crypto || weekly(quote)) return null
  if (now >= reg.start && now < reg.end) return { seconds: reg.end - now, bell: "close" }
  if (now < reg.start) return { seconds: reg.start - now, bell: "open" }
  return null
}

function formatNextOpen(cal, nxt) {
  var local = Calendar.localDate(nxt.t, cal)
  return "opens " + Format.WEEKDAYS[local.weekday] + " " + Calendar.calendarClock(cal, nxt.t)
}

function scheduleNote(quote, now, calendars) {
  var cal = Calendar.calendarFor(calendars, quote)
  if (!cal) return Calendar.calendarMap(calendars) ? "" : " · market hours unknown"
  var nxt = Calendar.nextOpen(cal, now)
  return nxt ? " · " + formatNextOpen(cal, nxt) : " · market hours unknown"
}

function scrubPhase(quote, t) {
  if (!quote.axis || (t >= Quote.dayStart(quote) && t < Quote.dayEnd(quote))) return sessionPhase(quote, t)
  var pts = quote.points
  var session = ""
  for (var i = 0; i < pts.length && pts[i].t <= t; i++) session = Quote.pointSession(quote, pts[i])
  return session === "reg" ? "open" : session || "closed"
}

// On a day the calendar doesn't cover, a change of clocks it doesn't list
// would read as standard time, an hour out.
function clockCalendar(quote, t, calendars) {
  var cal = quote.calendar || Calendar.calendarFor(calendars, quote)
  return cal && Calendar.covers(cal, Calendar.dateStringOf(Calendar.localDate(t, cal))) ? cal : null
}

// The exchange's own clock at `t`, `{ offset, zone }`.
function tradeClock(quote, t, calendars) {
  var cal = clockCalendar(quote, t, calendars)
  if (!cal) return Quote.clockAt(quote, t)
  var offset = Calendar.localDate(t, cal).offset
  return { offset: offset, zone: Calendar.zoneName(cal, offset, quote) }
}

function tradeTime(quote, t, calendars) {
  var clock = tradeClock(quote, t, calendars)
  return Format.zonedHhmm(t, clock.offset, clock.zone)
}

// The calendars keep their source's names, since they are renewed from it:
// Toronto's "In Lieu of Boxing Day" reads as London's "Boxing Day" does.
function holidayName(name) {
  return name.replace(/^In Lieu of /, "").replace(/ (observed|\(substitute\))$/, "")
}

// The status, then shorter forms for a narrower header; each keeps the
// time, its day and its zone. A scrub into a calendar's lunch break says
// so, as the header at rest does. `end`: the chart's high or low it stands on.
function statusForms(quote, now, scrubT, calendars, overnight, end) {
  if (scrubT) {
    var read = Quote.readingAt(quote, scrubT, end)
    var at = "At " + tradeDay(quote, read.t, now, calendars) + tradeTime(quote, read.t, calendars)
    if (weekly(quote)) return [at]
    var lunch = !read.close && Calendar.breakUntil(Calendar.calendarFor(calendars, quote), scrubT)
    return [at + " · " + (lunch ? "Lunch break" : phaseLabel(read.close ? "closing" : scrubPhase(quote, scrubT))), at]
  }
  if (weekly(quote)) {
    var week = weekPhase(quote, now, calendars)
    var map = Calendar.calendarMap(calendars)
    var fx = quote.instrumentType === "CURRENCY" && map && map.US
    if (week === "open" && !fx && !Quote.globex(quote)) return ["Market hours unknown"]
    var holiday = week === "closed" ? weekHoliday(quote, now, calendars) : ""
    return holiday ? [holidayName(holiday), phaseLabel(week)] : [phaseLabel(week)]
  }
  var cal = Calendar.calendarFor(calendars, quote)
  var brk = cal ? Calendar.breakUntil(cal, now) : null
  if (brk) {
    var reopens = "reopens " + Calendar.calendarClock(cal, brk, quote)
    return ["Lunch break · " + reopens + " · in " + Format.duration(brk - now), "Lunch break · " + reopens, sentence(reopens)]
  }
  // The calendar's clock today, not the held answer's, which may be from
  // before a change of clocks.
  var basePhase = sessionPhase(quote, now, cal)
  var held = !overnight && !isTrading(basePhase) && basePhase !== "pre" && basePhase !== "post" ? heldDaySession(quote, cal, now) : null
  var q = held ? Object.assign({}, quote, { session: held, current: null,
    clocks: [], gmtoffset: Calendar.localDate(now, cal).offset }) : quote
  var phase = overnight ? "overnight" : sessionPhase(q, now, cal)
  var bell = secondsToBell(q, now, cal) || indexBell(quote, cal, now)
  var kind = cal ? Calendar.dayKind(cal, Calendar.dateStringOf(Calendar.localDate(now, cal))) : null
  // On a holiday Yahoo may still send a session nobody trades.
  var closure = !overnight && kind && kind.kind === "closure"
  if (!closure && bell && bell.bell === "close") {
    var named = phase === "opening" || phase === "lunch" || phase === "power" || phase === "closing"
    var pause = Calendar.sessionBreaks(cal, now).filter(function(b) { return now < b.start })[0]
    var closes = pause ? "lunch break in " + Format.duration(pause.start - now) : "closes in " + Format.duration(bell.seconds)
    return [named ? phaseLabel(phase) + " · " + closes : pause ? sentence(closes) : "Market " + closes, sentence(closes)]
  }
  if (!closure && bell) {
    var opens = "opens in " + Format.duration(bell.seconds)
    var before = quote.instrumentType === "INDEX" ? phaseLabel("closed") + " · "
      : phase === "pre" || phase === "overnight" ? phaseLabel(phase) + " · " : "Market "
    return [before + opens, sentence(opens)]
  }
  var reg = clockSession(q, now, cal).regular
  if (!closure && phase === "post" && reg && now >= reg.end) {
    var closedAt = "closed at " + tradeTime(quote, reg.end, calendars)
    return [phaseLabel(phase) + " · " + closedAt, sentence(closedAt)]
  }
  var note = phase === "post" ? "" : scheduleNote(quote, now, calendars)
  var names = closure ? [holidayName(kind.name), phaseLabel("closed")] : [phaseLabel(phase)]
  return names.map(function(name) { return name + note }).concat(note ? [sentence(note.slice(" · ".length))] : [])
}

// By the clock `tradeTime` reads.
function tradeDay(quote, t, now, calendars) {
  var day = function(at) {
    return Math.floor((at + tradeClock(quote, at, calendars).offset) / 86400)
  }
  var days = day(now) - day(t)
  if (days === 0) return ""
  var d = new Date((day(t) * 86400) * 1000)
  return (days > 0 && days < 7 ? Format.WEEKDAYS[d.getUTCDay()] : d.getUTCDate() + " " + sentence(Format.MONTHS[d.getUTCMonth()].toLowerCase())) + " "
}

function sentence(words) {
  return words.charAt(0).toUpperCase() + words.slice(1)
}

// Yahoo's periods for an index stay the last session's until it opens, so
// through its calendar's pre-market it counts to the calendar's open.
function indexBell(quote, cal, now) {
  if (quote.instrumentType !== "INDEX" || !cal || !cal.pre) return null
  var date = Calendar.dateStringOf(Calendar.localDate(now, cal))
  var segs = Calendar.segmentsOn(cal, date)
  if (!segs.length || now < Calendar.epochAt(cal, date, cal.pre.open) || now >= segs[0].start) return null
  return { seconds: segs[0].start - now, bell: "open" }
}

function inRegularSession(quote, now, calendars) {
  return regularNow(quote, now, Calendar.calendarNow(Calendar.calendarFor(calendars, quote), now, calendars))
}

function regularNow(quote, now, calNow) {
  if (!quote || quote.crypto || calNow.quiet || calNow.breakEnd) return false
  if (calNow.earlyEnd && now >= calNow.earlyEnd) return false
  return calNow.segment || isTrading(sessionPhase(quote, now, calNow))
}

// Whether a listing's market is actively trading its headline price now:
// always for coins, otherwise in its regular session by both Yahoo and its
// calendar (never during a holiday, lunch break, or past a half-day close).
function tradingNow(quote, now, calendars) {
  if (!quote) return false
  if (quote.crypto) return true
  return inRegularSession(quote, now, calendars)
}

// A bell rings when a regular open or close falls in `(before, now]` and
// `now` is within 30 s of that bell (or within 90 s when ticks are at most
// 90 s apart, as on an open surface). A jump that wakes well past the bell
// (Stonks starting or the machine resuming from sleep) stays silent.
function bellBetween(quote, before, now, calendars) {
  if (!quote || quote.instrumentType === "FUTURE" || weekly(quote) || now <= before) return ""
  var cal = Calendar.calendarFor(calendars, quote)
  var then = Calendar.calendarNow(cal, before)
  var at = Calendar.calendarNow(cal, now)
  if (then.breakEnd || at.breakEnd) return ""
  var was = regularNow(quote, before, then)
  var is = regularNow(quote, now, at)
  if (was === is) return ""
  if (now - before > 90) {
    var bellAt = nextBellAt(quote, before, calendars)
    if (!bellAt || bellAt > now || now - bellAt > 30) return ""
  }
  return is ? "open" : "close"
}

// Earliest future second at which `quote` rings a regular open or close bell,
// or 0 when none is known. Used to wake a closed shell for sound bells without
// a 60-second heartbeat.
function nextBellAt(quote, now, calendars) {
  if (!quote || quote.crypto || quote.instrumentType === "FUTURE" || weekly(quote)) return 0
  var cal = Calendar.calendarFor(calendars, quote)
  var calNow = Calendar.calendarNow(cal, now, calendars)
  if (!calNow.quiet) {
    var bell = secondsToBell(quote, now, cal)
    if (bell && bell.seconds > 0) return now + bell.seconds
    if (calNow.regular && calNow.regular.start > now) return calNow.regular.start
    if (calNow.regular && calNow.regular.end > now) return calNow.regular.end
  }
  var nxt = cal ? Calendar.nextOpen(cal, now) : null
  return nxt && nxt.t > now ? nxt.t : 0
}

// A quote whose periods don't describe today takes their extended hours'
// lengths around today's segments.
function inExtendedHours(quote, now, calendars) {
  if (!quote || quote.crypto || Calendar.calendarQuiet(calendars, quote, now)) return false
  var cal = Calendar.calendarFor(calendars, quote)
  var phase = sessionPhase(quote, now, cal)
  if (phase === "pre" || phase === "post") return true
  var date = cal ? Calendar.dateStringOf(Calendar.localDate(now, cal)) : ""
  var described = cal && [quote.session, quote.current].some(function(p) {
    return !!p && !!p.regular && Calendar.dateStringOf(Calendar.localDate(p.regular.start, cal)) === date
  })
  var segs = cal && !described ? Calendar.segmentsOn(cal, date) : []
  var s = quote.session
  if (!segs.length || !s.regular) return false
  var open = segs[0].start
  var close = segs[segs.length - 1].end
  var pre = !!s.pre && now >= open - (s.regular.start - s.pre.start) && now < open
  var postEnd = cal.post ? Calendar.postClose(cal, date) : close + (s.post ? s.post.end - s.regular.end : 0)
  var post = !!s.post && now >= close && now < postEnd
  return pre || post
}

// Yahoo can answer with the last session's quote for seconds after the open.
var OPENING_WAIT = 60

function awaitingOpen(quote, now, calendars) {
  if (!quote || quote.crypto || weekly(quote)) return false
  var cal = calendarOf(calendars, quote)
  var reg = clockSession(quote, now, cal).regular
  if (!reg || now < reg.start || now >= reg.end) reg = cal && cal.cal !== undefined ? cal.regular : Calendar.calendarRegular(cal, now)
  var head = Quote.headlineQuote(quote)
  return !!reg && !!head && head.t !== null && head.t < reg.start && now >= reg.start && now < reg.start + OPENING_WAIT
}


// ---- Freshness

// How fresh a price is, and what Stonks says when it isn't: the live dot,
// "As of" with the price's own time, "Not updating", "Refresh failed", "No
// data", and the header's line while a site doesn't answer.

// For `StonksBody.yahooDown`, which says the warning once for the list.
function quietFreshness(fresh) {
  return freshnessWarns(fresh) ? Object.assign({}, fresh, { state: "aged" }) : fresh
}

// A trading symbol is asked for at every refresh, so a quote under two
// minutes old is live.
var LIVE_QUOTE_MAX_AGE = 120

// Room for a run of the whole list and three tries of a bad answer before
// a refresh owed counts as overdue.
var OVERDUE_AFTER = 90

// So the clock wakes for the "!" only while something is owed.
function overdueAt(owed, now) {
  var at = 0
  for (var symbol in owed) {
    var due = owed[symbol] + OVERDUE_AFTER
    if (due > now && (!at || due < at)) at = due
  }
  return at
}

// Earliest future second when any shown trading listing's quote crosses
// LIVE_QUOTE_MAX_AGE and switches from live to "As of".
function staleAt(quotes, symbols, now, calendars) {
  var at = 0
  for (var i = 0; i < symbols.length; i++) {
    var quote = quotes[symbols[i]]
    if (!quote) continue
    var head = Quote.headlineQuote(quote)
    if (!head || head.t === null || head.t === undefined) continue
    if (!tradingNow(quote, now, calendars)) continue
    var due = head.t + LIVE_QUOTE_MAX_AGE + 1
    if (due > now && (!at || due < at)) at = due
  }
  return at
}

// A normal answer's time, so a surface opening on a quote nothing kept fresh
// says no "As of" before its price lands. `Service.asking` times it to the
// millisecond; in the clock's whole seconds it ends 1 to 2 s on.
var ASKED_GRACE = 2

// `owedSince` is `QuoteFeed.owed`'s, `inGrace` `Service.asking`'s. Only a
// quote Stonks let go old keeps its age unsaid while asked: a source that
// sends late, as London's 15 minutes, is answered every minute and says
// "As of" throughout. The time is the newest price's, as a Robinhood trade
// stays on top while Yahoo fails. `nightFailed`: Robinhood failed to say
// whether the night trades this listing, or its trades
// (`Service.nightFailed`), a refresh failed as Yahoo's is.
function freshness(entry, quote, now, owedSince, inGrace, newest, nightFailed, calendars) {
  var head = quote ? Quote.headlineQuote(quote) : null
  var trading = quote ? tradingNow(quote, now, calendars) : false
  var asOf = head ? head.t : null
  var shownAt = head && newest ? newest.t : asOf
  var overdue = owedSince > 0 && now - owedSince >= OVERDUE_AFTER
  var aged = asOf !== null && trading && now - asOf > LIVE_QUOTE_MAX_AGE
  var asking = aged && ((!!inGrace && !!entry && now - entry.answeredAt > LIVE_QUOTE_MAX_AGE) || awaitingOpen(quote, now, calendars))
  var state = entry && entry.status === "failed" ? "failed"
    : overdue ? "overdue"
    : !quote || (!head && !quote.untraded) ? "unavailable"
    : nightFailed ? "failed"
    : entry && entry.status === "saved" ? "saved"
    : aged ? (asking ? "asking" : "aged")
    : "fresh"
  // `now`: the words name the day when it isn't the clock's, as a trade does (`tradeDay`).
  return { state: state, asOf: shownAt, session: newest ? newest.phase : "", now: now,
    live: asOf !== null && state === "fresh" && trading }
}

function freshnessText(fresh, quote, calendars) {
  if (!fresh) return ""
  var head = quote ? Quote.headlineQuote(quote) : null
  if (!fresh.asOf) {
    // A listing yet to trade has no price, and isn't missing one.
    var unsaid = head ? "TIME UNKNOWN" : quote && quote.untraded ? "NOT TRADED YET" : ""
    if (unsaid) return (fresh.state === "failed" ? "REFRESH FAILED · "
      : fresh.state === "overdue" ? "NOT UPDATING · " : "") + unsaid
    return fresh.state === "failed" ? "NO DATA FOR THIS SYMBOL" : fresh.state === "unavailable" || fresh.state === "overdue" ? "NO DATA" : ""
  }
  // Where Yahoo sent no price, what's on top is a trade, not the close, so
  // it says when.
  var chartTrade = head && head.source === "chart"
  var lead = fresh.session ? phaseLabel(fresh.session).toUpperCase() + " " : chartTrade ? "LAST TRADE · " : "AS OF "
  var asOf = lead + tradeDay(quote, fresh.asOf, fresh.now, calendars).toUpperCase()
    + tradeTime(quote, fresh.asOf, calendars)
  if (fresh.state === "failed") return "REFRESH FAILED · " + asOf
  if (fresh.state === "overdue") return "NOT UPDATING · " + asOf
  if (chartTrade || fresh.state === "aged" || fresh.state === "saved") return asOf
  return ""
}

function freshnessWarns(fresh) {
  return !!fresh && (fresh.state === "failed" || fresh.state === "overdue")
}

// The clock as the overdue check reads it: the latest moment a refresh owed
// turned overdue, 0 before any has. It gives every owed symbol the answer
// `now` would, and moves only when one turns, so a count of them reruns
// then, not every second.
function overdueClock(owed, now) {
  var at = 0
  for (var symbol in owed) {
    var due = owed[symbol] + OVERDUE_AFTER
    if (due <= now && due > at) at = due
  }
  return at
}

// Single-pass summary of how many symbols warn and whether Yahoo is down for
// every non-missing symbol in `symbols`.
function sourceSummary(symbols, entries, previewEntries, owed, clock) {
  var warnings = 0
  var healthy = false
  for (var i = 0; i < symbols.length; i++) {
    var symbol = symbols[i]
    var entry = entries && entries[symbol] || previewEntries && previewEntries[symbol] || null
    var owedSince = owed[symbol] || 0
    if (entry && entry.status === "failed" && !entry.missing || owedSince > 0 && clock - owedSince >= OVERDUE_AFTER) {
      warnings++
    } else if (!(entry && entry.status === "failed" && entry.missing)) {
      healthy = true
    }
  }
  return { warnings: warnings, down: !healthy && warnings > 0 }
}

// How many of `symbols` warn because Yahoo failed or went overdue, as
// `freshnessWarns` reads each. A symbol Yahoo answered as missing (404 /
// omitted) is its own trouble, not Yahoo's.
function warningCount(symbols, entries, previewEntries, owed, clock) {
  return sourceSummary(symbols, entries, previewEntries, owed, clock).warnings
}

// Whether every non-missing symbol in `symbols` is warning (Yahoo failed or
// overdue), with at least one such warning: true when Yahoo is down for the
// whole list even if the list also holds a delisted 404 symbol, and false
// when every symbol was explicitly answered as missing.
function sourceDown(symbols, entries, previewEntries, owed, clock) {
  return sourceSummary(symbols, entries, previewEntries, owed, clock).down
}

// From the quote host's gate (`Http.js`); null while the host answers. A
// pause for no answer lasts 72 s at most, so it says minutes, rounded up; a
// refusal's can last half an hour, so it says the time. `why` and `when` are
// the pill's hover, a sentence each. `forms` is the header, each shorter than
// the last: the window starts at the first, the panel at the second, and the
// last fits at text size 20.
function hostPause(pause, pausedUntil, now) {
  var left = pausedUntil - now
  if (pause === "none") {
    var minutes = Format.duration(Math.max(1, left))
    var inWords = left > 60 ? Math.ceil(left / 60) + " minutes" : "1 minute"
    return { why: "Can't connect. Check your internet.", when: "Retrying in " + inWords + ".",
      forms: ["Can't connect · Check your internet · Retrying in " + inWords, "Can't connect · Retrying in " + minutes, "Can't connect · " + minutes] }
  }
  if (pause === "refused") {
    var at = left > 0 ? Format.hhmm(pausedUntil, Format.readerOffset(pausedUntil)) : ""
    var retrying = at ? "Retrying at " + at : "Retrying now"
    return { why: "The price server is busy.", when: retrying + ".",
      forms: ["The price server is busy · " + retrying, "Server busy · " + retrying, at ? "Server busy · " + at : "Server busy · Retrying"] }
  }
  return null
}
