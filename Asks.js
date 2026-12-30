.pragma library
.import "Calendar.js" as Calendar
.import "Chart.js" as Chart
.import "History.js" as History
.import "Market.js" as Market
.import "Overnight.js" as Overnight
.import "Quote.js" as Quote

// What Stonks asks Yahoo and Robinhood for, and when. Screens and each
// host's gate still decide whether it goes now.

// ---- Quotes

// Two seconds of a minute are never more than 30 s apart one way, so a
// symbol answered at its own second (featured, added, retried) joins the
// next run and the list stays one run.
var DUE_SOON = 30

var REFRESH_AGAIN = 10

var TRIES = 3

// Reads each calendar once per moment, not once a listing.
function calendarsAt(calendars, now) {
  var read = new Map()
  var atTimes = null
  var lookup = Calendar.calendarLookup(calendars)
  return function(quote, at) {
    var cal = lookup(quote)
    if (at === undefined || at === now) {
      if (!read.has(cal)) read.set(cal, Calendar.calendarNow(cal, now, calendars))
      return read.get(cal)
    }
    if (!atTimes) atTimes = new Map()
    var bucket = atTimes.get(at)
    if (!bucket) { bucket = new Map(); atTimes.set(at, bucket) }
    if (!bucket.has(cal)) bucket.set(cal, Calendar.calendarNow(cal, at, calendars))
    return bucket.get(cal)
  }
}

function watchedSymbols(allSymbols, featured, open) {
  return allSymbols.filter(function(s) { return open || s === featured })
}

function readingOrder(featured, sights, shown, allSymbols) {
  var order = []
  var seen = Object.create(null)
  var add = function(s) {
    if (!s || seen[s]) return
    seen[s] = true
    order.push(s)
  }
  if (featured) add(featured)
  sights.forEach(function(sight) { sight.symbols.forEach(add) })
  shown.forEach(add)
  allSymbols.forEach(add)
  return order
}

// Earliest future second at which `quote`'s session/cadence changes (regular
// open/close, pre/post boundaries, lunch break end, or weekly market open),
// or 0 when none is known. Keeps a closed bar pill waking right on session
// boundaries instead of sleeping past the bell on a slower pre-open cadence.
function cadenceChangeAt(quote, now, cal, dayOf) {
  if (!quote || quote.crypto) return 0
  var best = 0
  var take = function(t) { if (t > now && (best === 0 || t < best)) best = t }
  if (Market.weekly(quote)) {
    var pause = Market.weekBreak(quote, now, cal && cal.calendars)
    if (pause) take(pause.open)
    return best
  }
  if (cal) {
    if (cal.breakEnd) take(cal.breakEnd)
    if (cal.regular) { take(cal.regular.start); take(cal.regular.end) }
    var raw = cal.cal !== undefined ? cal.cal : cal
    var day = raw ? dayOf(raw, now, cal.dateOf || null) : null
    if (day) { take(day.from); take(day.to); take(day.next) }
    var segs = cal.segments || (day && day.segments)
    if (segs) {
      for (var j = 0; j < segs.length; j++) {
        take(segs[j].start)
        take(segs[j].end)
      }
    }
  }
  var sessions = [Market.clampedSession(quote.session, cal), Market.clampedSession(quote.current, cal)]
  for (var i = 0; i < sessions.length; i++) {
    var s = sessions[i]
    if (!s) continue
    if (s.pre) { take(s.pre.start); take(s.pre.end) }
    if (s.regular) { take(s.regular.start); take(s.regular.end) }
    if (s.post) { take(s.post.start); take(s.post.end) }
  }
  return best
}

// The featured stock skips the quiet wait (`quietUntil`), so a calendar wrong
// about a session can't leave the pill behind; so does a failed answer,
// which may answer next time.
function quotesDue(watched, entries, asked, quotes, charted, featured, now, interval, calNow) {
  var at = {}
  var next = 0
  var dayOf = Calendar.tradingDays()
  watched.forEach(function(s) {
    var entry = entries[s]
    if (!entry || entry.status === "saved" || s in asked) return
    var cal = calNow(quotes[s])
    var quiet = s === featured || entry.status !== "ok" ? 0 : quietUntil(quotes[s], entry.receivedAt, now, cal, dayOf)
    // A batch can take a refresh early, but never before the market reopens.
    // An answer given before a bell or break keeps the faster pace in force
    // then for one post-boundary refresh before settling to the slower pace.
    if (entry.answeredAt > now) at[s] = now
    else if (quiet) next = next ? Math.min(next, quiet) : quiet
    else {
      var isCharted = charted.indexOf(s) >= 0
      var pace = quoteCadence(quotes[s], now, interval, isCharted, cal)
      if (entry.answeredAt > 0 && entry.answeredAt < now && entry.answeredAt + pace > now)
        pace = Math.min(pace, quoteCadence(quotes[s], entry.answeredAt, interval, isCharted, calNow(quotes[s], entry.answeredAt)))
      at[s] = entry.answeredAt + pace
    }
  })
  var symbols = Object.keys(at)
  var asking = symbols.some(function(s) { return at[s] <= now })
  var cutoff = asking ? now + DUE_SOON : now
  var due = []
  for (var i = 0; i < symbols.length; i++) {
    var sym = symbols[i]
    if (at[sym] <= cutoff) {
      due.push(sym)
    } else {
      var wake = at[sym]
      var boundary = cadenceChangeAt(quotes[sym], now, calNow(quotes[sym]), dayOf)
      if (boundary > now && boundary < wake) wake = boundary
      if (next === 0 || wake < next) next = wake
    }
  }
  return { due: due, next: next }
}

function refreshQuotes(watched, entries, now) {
  return watched.filter(function(s) {
    var entry = entries[s]
    return !!entry && entry.status !== "saved" && now - entry.answeredAt > REFRESH_AGAIN
  })
}

function toSet(list) {
  var set = Object.create(null)
  if (!list) return set
  for (var i = 0; i < list.length; i++) set[list[i]] = true
  return set
}

function firstAnswer(entry) {
  return !entry || entry.status === "saved"
}

// Keeps asks for watched symbols, in-flight runs, and (while any surface or
// pill is visible, i.e., `watched.length > 0`) one initial cold-boot warm
// across saved watchlist `firstAnswer` symbols so the first pill wheel-scroll
// or panel open lands on fresh prices without a stale flash. Drops everything
// when nothing is visible (`watched.length === 0`), drops abandoned preview
// symbols outside `symbols`, and drops steady-state unwatched asks.
function keptAsks(asked, watched, entries, running, symbols) {
  var empty = true
  for (var k in asked) { empty = false; break }
  if (empty) return asked
  var watchedSet = toSet(watched)
  var runningSet = toSet(running)
  var symbolSet = symbols ? toSet(symbols) : null
  var warm = watched && watched.length > 0
  var next = {}
  var dropped = false
  for (var s in asked) {
    if (watchedSet[s] === true || runningSet[s] === true
        || (warm && (!symbolSet || symbolSet[s] === true) && firstAnswer(entries[s])))
      next[s] = asked[s]
    else dropped = true
  }
  return dropped ? next : asked
}

function runWaiting(symbols, asked, entries, first, held) {
  var heldSet = toSet(held)
  return symbols.filter(function(s) {
    return s in asked && firstAnswer(entries[s]) === first && heldSet[s] !== true
  })
}

// Only a stock some screen shows: the rest wait until one does.
function runJudging(toJudge, asked, held, watched) {
  var watchedSet = toSet(watched)
  var heldSet = toSet(held)
  return toJudge.filter(function(s) { return watchedSet[s] === true && !(s in asked) && heldSet[s] !== true })
}

// A batch asks two days for all when one wants two. Keep the listings
// that always need two apart from those that usually need one.
function alwaysTwoDays(quote) {
  return !!quote && (quote.crypto || quote.instrumentType === "FUTURE")
}

function quoteRequests(waiting, asked, symbols, featured, charted, bulk, quotes) {
  var rank = Object.create(null)
  for (var r = 0; r < symbols.length; r++) rank[symbols[r]] = r
  var rankOf = function(s) { return rank[s] !== undefined ? rank[s] : -1 }
  var order = waiting.slice().sort(function(a, b) {
    return (b === featured) - (a === featured) || asked[a] - asked[b] || rankOf(a) - rankOf(b)
  })
  var chartedSet = Object.create(null)
  for (var c = 0; c < charted.length; c++) chartedSet[charted[c]] = true
  var alone = function(s) { return !bulk || chartedSet[s] === true }
  var charts = order.filter(alone).map(function(s) { return { symbols: [s], spark: false } })
  var batches = []
  var one = [], two = []
  order.forEach(function(s) {
    if (!alone(s)) (alwaysTwoDays(quotes && quotes[s]) ? two : one).push(s)
  })
  // A batch of one takes a chart for the open. A coin's open is a
  // close 24 hours ago, so spark suffices even alone.
  ;[one, two].forEach(function(group) {
    for (var i = 0; i < group.length; i += Quote.SPARK_BATCH) {
      var batch = group.slice(i, i + Quote.SPARK_BATCH)
      var first = quotes && quotes[batch[0]]
      batches.push({ symbols: batch, spark: batch.length > 1 || !!(first && first.crypto) })
    }
  })
  // Each batch is in the order asked, so its first symbol places it.
  var orderRank = Object.create(null)
  for (var o = 0; o < order.length; o++) orderRank[order[o]] = o
  batches.sort(function(x, y) { return orderRank[x.symbols[0]] - orderRank[y.symbols[0]] })
  return charts.concat(batches)
}

// A spark quote has no opens for the hero's line or the day's open.
function sparkCharted(charted, quotes, entries, afterLanding) {
  return charted.filter(function(s) {
    return !!quotes[s] && !!quotes[s].closesOnly && !(afterLanding && entries[s] && entries[s].status === "failed")
  })
}

// A refusal or no answer is the host's, not the symbol's: it stays asked
// for, and the gate paces it.
function answerVerdict(kind, outcome, tries, judgingOnly) {
  if (kind === "refused" || kind === "none") return "host"
  var quote = kind === "ok" && outcome && outcome !== "missing" ? outcome.quote : null
  if (quote) return "show"
  if (judgingOnly) return "unchanged"
  if (kind !== "missing" && outcome !== "missing" && tries < TRIES - 1) return "retry"
  return "fail"
}

// What a run's answers do to the quotes held. `held` is the feed's { quotes,
// entries, asked, tries, toJudge }; `requests` are the run's, by each
// answer's `index`, and `symbols` those the feed still keeps. Returns the
// next of each, `quotes` the same object when no quote changed, so nothing
// is worked out again and no line repaints; and `retry`, the symbols to ask
// again once the feed has waited, `back`, every symbol answered, and
// `warnings`, what to say in the log.
function quotesLanded(held, requests, got, symbols, calendars, now) {
  var quotes = null
  var entries = Object.assign({}, held.entries)
  var asked = Object.assign({}, held.asked)
  var tries = Object.assign({}, held.tries)
  var symbolSet = toSet(symbols)
  var heldJudgeSet = toSet(held.toJudge)
  var toJudgeSet = toSet(held.toJudge)
  var toJudge = held.toJudge.slice()
  var retry = [], back = [], warnings = []
  var show = function(symbol, answered) {
    var previous = held.quotes[symbol]
    if (Quote.olderQuote(previous, answered)) {
      var prevEntry = held.entries[symbol]
      entries[symbol] = { status: "ok", receivedAt: prevEntry && prevEntry.receivedAt > 0 ? prevEntry.receivedAt : now, answeredAt: now }
      return false
    }
    if (answered.before && !twoDays(answered, now, calendars))
      answered = Object.assign({}, answered, { before: null })
    var carried = Chart.carryClose(previous, answered, calendars, now)
    // It keeps the listing date its quote was given (`Overnight.withListDates`),
    // so an unchanged answer stays the same quote.
    var quote = previous && previous.listDate ? Object.assign({}, carried, { listDate: previous.listDate }) : carried
    var dropped = Quote.bucketTimes(quote.droppedTimes)
    if (dropped && dropped !== Quote.bucketTimes(previous ? previous.droppedTimes : null) && !quote.closesOnly)
      warnings.push(symbol + " dropped stray buckets " + dropped)
    if (!previous || !Quote.sameQuote(quote, previous)) {
      if (!quotes) quotes = Object.assign({}, held.quotes)
      quotes[symbol] = quote
    }
    entries[symbol] = { status: "ok", receivedAt: now, answeredAt: now }
    return true
  }
  var heard = function(answer, request, symbol) {
    // Removed while its run was out.
    if (symbolSet[symbol] !== true) return
    // A judging chart keeps the spark answer's second: the symbol stays due
    // with the rest of its run.
    var judging = !request.spark && heldJudgeSet[symbol] === true
    var outcome = answer.kind === "ok" ? answer.outcomes[symbol] : null
    var verdict = answerVerdict(answer.kind, outcome, tries[symbol] || 0, judging && !(symbol in held.asked))
    // A refusal or no answer leaves it asked, for the gate to pace.
    if (verdict === "host") return
    if (!request.spark && toJudgeSet[symbol] === true) {
      delete toJudgeSet[symbol]
      toJudge = toJudge.filter(function(s) { return s !== symbol })
    }
    if (verdict === "unchanged") return
    if (verdict === "show") {
      var accepted = show(symbol, outcome.quote)
      if (accepted && outcome.unjudged && toJudgeSet[symbol] !== true) {
        toJudgeSet[symbol] = true
        toJudge.push(symbol)
      }
      if (judging && held.entries[symbol]) entries[symbol].answeredAt = held.entries[symbol].answeredAt
    } else if (verdict === "retry") {
      tries[symbol] = (tries[symbol] || 0) + 1
      retry.push(symbol)
      return
    } else {
      var missing = answer.kind === "missing" || outcome === "missing"
      entries[symbol] = Object.assign({}, entries[symbol] || { receivedAt: 0 }, { status: "failed", missing: missing, answeredAt: now })
    }
    delete asked[symbol]
    delete tries[symbol]
  }
  got.forEach(function(answer) {
    var request = requests[answer.index]
    if (!request) return
    request.symbols.forEach(function(symbol) { heard(answer, request, symbol) })
    back = back.concat(request.symbols)
  })
  return {
    quotes: quotes || held.quotes, entries: entries, asked: asked, tries: tries,
    toJudge: toJudge.filter(function(s) { return symbolSet[s] === true }),
    retry: retry, back: back, warnings: warnings
  }
}

// Asking sooner brings back the same price. An index's periods stay the last
// session's until its open, and London's pre-market is Yahoo's alone, so the
// calendar and Yahoo's current period both have a say.
function quietUntil(quote, receivedAt, now, cal, dayOf) {
  if (!quote || quote.crypto || !receivedAt) return 0
  if (Market.weekly(quote)) {
    var pause = Market.weekBreak(quote, now, cal && cal.calendars)
    return pause && receivedAt >= pause.close + Quote.SETTLED ? pause.open : 0
  }
  var s = Market.clampedSession(quote.session, cal)
  if (!s || !s.regular || receivedAt < (s.post || s.regular).end + Quote.SETTLED) return 0
  var c = Market.clampedSession(quote.current, cal)
  if (c && c.regular && receivedAt >= (c.pre || c.regular).start && receivedAt < (c.post || c.regular).end + Quote.SETTLED) return 0
  var raw = cal && cal.cal !== undefined ? cal.cal : cal
  var dateOf = cal && cal.dateOf ? cal.dateOf : null
  var starts = []
  if (raw) {
    var day = dayOf(raw, receivedAt, dateOf)
    if (day.to && receivedAt >= day.from && receivedAt < day.to + Quote.SETTLED) return 0
    var open = receivedAt < day.from ? day.from : day.next
    if (open) starts.push(open)
  }
  if (c && c.regular && (c.pre || c.regular).start > receivedAt) starts.push((c.pre || c.regular).start)
  var next = starts.length ? Math.min.apply(null, starts) : 0
  return next > now ? next : 0
}

// Yahoo's day answer for a stock turns to the coming day with its
// pre-market, and London's and Tokyo's with their open, whose first bar
// comes about 15 minutes late. Two days keep the last session in the answer
// until the new one has a trade, and through its first minutes, while the
// chart holds the last (`Chart.heldDay`), a US stock's from its
// pre-market on. An index's answer stays the last session's until its
// open.
function twoDays(quote, now, calendars) {
  if (!quote) return true
  // Globex opens the evening before Yahoo's calendar day.
  if (alwaysTwoDays(quote)) return true
  if (quote.instrumentType === "INDEX") return false
  var cal = Calendar.calendarFor(calendars, quote)
  var date = cal ? Calendar.dateStringOf(Calendar.localDate(now, cal)) : ""
  var segs = cal ? Calendar.segmentsOn(cal, date) : []
  var pts = quote.points
  var tradedSince = function(t) { return pts.length > 0 && pts[pts.length - 1].t >= t }
  var held = function(open, pre) { return !tradedSince(open) || (Chart.firstMinutes(quote, null, pre) && now < open + Chart.HOLD_LIMIT) }
  if (cal && cal.pre) {
    var pre = Calendar.epochAt(cal, date, cal.pre.open)
    return segs.length > 0 && now >= pre && (now < segs[0].start || (now < Calendar.postClose(cal, date) && held(segs[0].start, true)))
  }
  var open = segs.length ? { start: segs[0].start, end: segs[segs.length - 1].end } : !cal && quote.current ? quote.current.regular : null
  if (quote.instrumentType === "CURRENCY" && open && now >= open.end) return Market.tradingNow(quote, now, calendars)
  if (!open || now < open.start || now >= open.end) return false
  return held(open.start)
}

// How often, while Yahoo may still answer with the last session's quote
// (`Market.awaitingOpen`).
var OPENING_ASK = 15

// Outside the session only the day's dim tail can move, so only a charted
// stock keeps the interval.
function quoteCadence(quote, now, interval, charted, calNow) {
  if (!quote) return 15 * 60
  if (quote.crypto || Market.regularNow(quote, now, calNow)) return Market.awaitingOpen(quote, now, calNow) ? Math.min(OPENING_ASK, interval) : interval
  if (calNow.quiet || calNow.breakEnd) return 15 * 60
  var phase = Market.sessionPhase(quote, now, calNow)
  if (phase === "pre" || phase === "post") return charted ? interval : Math.max(5 * 60, interval)
  return 15 * 60
}

// ---- Robinhood

// A cached quote still fresh enough to ask Robinhood for the closed pill's
// sparkline without waiting on Yahoo's first live answer.
var SAVED_FRESH = 7 * 24 * 60 * 60

// Small visible-row batches go with the chart waited on in one request; larger
// runs still send the waited chart alone first.
var WAITED_BATCH = 10

// Trades due within half an interval go with those due now, so the list
// stays one request each night's 5 minutes. With a surface open, the stock
// on show, a preview and the rows in sight (`shownListings`) are asked; with
// nothing open while a night trades, a pill's symbol is asked so its line
// stays current. Every US stock or ETF's trades are asked alike, since
// they say whether it trades at night (`Overnight.tradesAtNight`), and
// with them the day it listed. `listDates` and `nights` are Robinhood's
// entries; `quoteEntries` Yahoo's.
function overnightAsks(s) {
  if (!s.open && !s.pill) return null
  var featured = s.featured
  var cal = Overnight.overnightMarket(s.calendars)
  var tonight = cal && !s.open ? Overnight.nightAt(cal, s.now) : null
  var night = !!tonight && tonight.open && s.overnightSymbols.indexOf(featured) >= 0
  var kept = s.open || night
  var freshQuote = function(sym) {
    if (!sym || s.overnightSymbols.indexOf(sym) < 0) return false
    var e = s.quoteEntries[sym]
    var saved = !!e && e.status === "saved" && !!s.quotes && !!s.quotes[sym]
      && e.receivedAt > 0 && s.now - e.receivedAt <= SAVED_FRESH
    return !!e && (e.status === "ok" || saved)
  }
  var live = freshQuote(featured)
  var warm = !s.open && s.pill && s.warm && s.warm !== featured && freshQuote(s.warm) ? s.warm : ""
  var warmNeedsDate = warm !== "" && !s.listDates[warm] && Overnight.listDateDue(null, s.now)
  var warmNeedsTrades = warm !== "" && !s.nights[warm]
  if (!kept && !live && !warmNeedsDate && !warmNeedsTrades) return null
  var shown = shownListings(s)
  var previewing = shown.previewing
  var waited = previewing ? s.preview : (featured || warm)
  var listings = s.open ? shown.listings : (kept || live ? [featured] : [])
  // By day with nothing open, once each stock the pill shows, and again
  // after a check that failed.
  var listDates = listings.filter(function(x) {
    var entry = s.listDates[x]
    return Overnight.listDateDue(entry, s.now) && (kept || !entry || entry.status === "failed")
  })
  if (warmNeedsDate && listDates.indexOf(warm) < 0) listDates = listDates.concat([warm])
  // Listings asked together share `entry.at`, so each ask is judged once.
  var judged = {}
  var hole = null
  if (s.yahooHole !== undefined) {
    if (s.yahooHole !== null && s.yahooHole + Overnight.OVERNIGHT_LAG <= s.now) hole = s.yahooHole
    if (previewing && s.previewQuote.session) {
      var pHole = Overnight.yahooHole(s.previewQuote)
      if (pHole !== null && pHole + Overnight.OVERNIGHT_LAG <= s.now && (hole === null || pHole > hole)) hole = pHole
    }
  } else {
    var quotes = s.overnightSymbols.map(function(x) { return s.quotes[x] })
    if (previewing && s.previewQuote.session) quotes.push(s.previewQuote)
    hole = newestHole(quotes, s.now)
  }
  var holeDue = function(x) {
    return hole !== null && Overnight.tradesAtNight(s.nights[x], cal) && Overnight.holeDue(hole, s.nights[x], s.now)
  }
  var preMissingDue = function(x, at) {
    var entry = s.nights[x]
    if (!entry || !Overnight.tradesAtNight(entry, cal)) return false
    var q = x === s.preview && previewing ? s.previewQuote : s.quotes && s.quotes[x]
    return Overnight.preMissing(q, cal, s.now) && at - entry.at >= Overnight.OVERNIGHT_INTERVAL
  }
  var tradesDue = function(x, at) {
    var entry = s.nights[x]
    if (!entry) return true
    // At the clock's own second, not `at`: Robinhood's bars for the stretch
    // must be in.
    if (holeDue(x) || preMissingDue(x, at)) return true
    if (!kept) return false
    if (entry.status === "failed" && (entry.retry || s.probe)) return true
    // One Robinhood doesn't carry, once a day, as its listing date is, in
    // case it carries it later.
    if (Overnight.uncarried(entry)) return at - entry.at >= Overnight.LIST_DATE_INTERVAL
    var key = at + " " + entry.at + " " + entry.status
    if (!(key in judged)) judged[key] = Overnight.overnightDue(entry.at, at, s.calendars, entry.status === "failed")
    return judged[key]
  }
  var trades = listings.filter(function(x) { return tradesDue(x, s.now) })
  if (trades.length > 0)
    trades = listings.filter(function(x) { return tradesDue(x, s.now + Overnight.OVERNIGHT_INTERVAL / 2) })
  if (warmNeedsTrades && trades.indexOf(warm) < 0) trades = trades.concat([warm])
  if (listDates.length === 0 && trades.length === 0) return null
  return { listDates: waitedAlone(listDates, waited, s.listDates), trades: waitedAlone(trades, waited, s.nights) }
}

// With a surface open, the US stock on show, a preview outside All and the
// US rows in sight (`inSight`), the preview last; `previewing` says whether
// it is among them.
function shownListings(s) {
  var previewing = s.open && s.previewShown && !!s.previewQuote && s.allSymbols.indexOf(s.preview) < 0
    && Overnight.hasOvernight(s.previewQuote, s.calendars)
  var sightSet = toSet(s.inSight)
  var shown = function(x) { return x === s.featured || (s.previewShown && x === s.preview) || sightSet[x] === true }
  return { listings: s.overnightSymbols.filter(shown).concat(previewing ? [s.preview] : []), previewing: previewing }
}

// The listings Robinhood's quote is asked about, for the night's last
// trade, only while a night trades: with nothing open, the pill's stock
// once its trades show it trading at night; with a surface open, the whole
// list on show (plus the stock on show and a preview) so sorting by change
// agrees with every row before it scrolls into sight,
// skipping any listing whose trades already show it doesn't trade at night.
function lastTradeListings(s) {
  var cal = Overnight.overnightMarket(s.calendars)
  var tonight = cal ? Overnight.nightAt(cal, s.now) : null
  if (!tonight || !tonight.open || (!s.open && !s.pill)) return []
  if (!s.open) {
    return s.overnightSymbols.indexOf(s.featured) >= 0 && Overnight.tradesAtNight(s.nights[s.featured], cal)
      ? [s.featured] : []
  }
  var shown = shownListings(s)
  var rowSet = toSet(s.listSymbols || s.allSymbols)
  var listed = function(x) { return x === s.featured || (s.previewShown && x === s.preview) || rowSet[x] === true }
  var listings = s.overnightSymbols.filter(listed).concat(shown.previewing ? [s.preview] : [])
  return listings.filter(function(x) { return !s.nights[x] || Overnight.tradesAtNight(s.nights[x], cal) })
}

// The quote goes once any listed symbol has none yet, one asked before is
// `interval` seconds old, or one is behind its trades: those asked now
// (`alongside`), or answered since. A quote asked before its trades can't
// say whether its trade is newer than their last bar
// (`Overnight.joinedTrade`). With it go every listing not yet asked, those
// due within half an interval, and those behind. `lastTrades` is the quote
// feed's entries, `nights` the trades'.
function lastTradeAsks(s, alongside) {
  var traded = lastTradeListings(s)
  var alongsideSet = toSet(alongside)
  var dueBy = function(at) {
    return function(x) {
      var e = s.lastTrades[x]
      return !!e && ((e.status === "failed" && (!!e.retry || !!s.probe)) || at - e.at >= s.interval)
    }
  }
  var behind = function(x) {
    var entry = s.lastTrades[x]
    return !!entry && ((alongsideSet[x] === true && entry.at < s.now) || (!!s.nights[x] && s.nights[x].at > entry.at))
  }
  if (!traded.some(function(x) { return !s.lastTrades[x] }) && !traded.some(dueBy(s.now)) && !traded.some(behind)) return []
  return traded.filter(function(x) { return !s.lastTrades[x] || dueBy(s.now + s.interval / 2)(x) || behind(x) })
}

// When the next quote falls due, for the clock to wake then; 0 for none.
function lastTradeNext(s) {
  return lastTradeListings(s).reduce(function(next, x) {
    var entry = s.lastTrades[x]
    return entry && (!next || entry.at + s.interval < next) ? entry.at + s.interval : next
  }, 0)
}

// When the next Robinhood overnight bar, hole, or list-date check falls due,
// so the clock wakes at its exact second without a 1 Hz open heartbeat.
function overnightNext(s) {
  if (!s.open && !s.pill) return 0
  var cal = Overnight.overnightMarket(s.calendars)
  var tonight = cal ? Overnight.nightAt(cal, s.now) : null
  var nightOpen = !!tonight && tonight.open
  var pre = cal ? Overnight.preAt(cal, s.now) : null
  var shown = shownListings(s)
  var listings = s.open ? shown.listings : (s.overnightSymbols.indexOf(s.featured) >= 0 ? [s.featured] : [])
  var next = 0
  var take = function(at) { if (at > s.now && (!next || at < next)) next = at }
  for (var i = 0; i < listings.length; i++) {
    var x = listings[i]
    var entry = s.nights[x]
    var q = x === s.preview && shown.previewing ? s.previewQuote : s.quotes && s.quotes[x]
    if (entry) {
      if (Overnight.uncarried(entry)) take(entry.at + Overnight.LIST_DATE_INTERVAL)
      else if (entry.status === "failed" || nightOpen
          || (Overnight.tradesAtNight(entry, cal) && Overnight.preMissing(q, cal, s.now)))
        take(entry.at + Overnight.OVERNIGHT_INTERVAL)
      else if (pre && s.now < pre.start + Overnight.OVERNIGHT_LAG && Overnight.tradesAtNight(entry, cal))
        take(pre.start + Overnight.OVERNIGHT_LAG)
    }
    var ld = s.listDates[x]
    if (ld && !Overnight.listDateSettled(ld, s.now))
      take(ld.at + (ld.status === "ok" ? Overnight.LIST_DATE_INTERVAL : Overnight.OVERNIGHT_INTERVAL))
  }
  var hole = s.yahooHole
  if (hole !== null && hole !== undefined) take(hole + Overnight.OVERNIGHT_LAG)
  if (shown.previewing && s.previewQuote && s.previewQuote.session) {
    var pHole = Overnight.yahooHole(s.previewQuote)
    if (pHole !== null) take(pHole + Overnight.OVERNIGHT_LAG)
  }
  return next
}

// The newest stretch Yahoo left empty in these quotes, once Robinhood's bars
// for it are in; null if none.
function newestHole(quotes, now) {
  var hole = null
  for (var i = 0; i < quotes.length; i++) {
    var last = quotes[i] ? Overnight.yahooHole(quotes[i]) : null
    if (last === null || last + Overnight.OVERNIGHT_LAG > now) continue
    if (hole === null || last > hole) hole = last
  }
  return hole
}

// The chart waited on, the preview's or else the featured stock's, goes
// alone ahead of a large run while it has no answer; small visible-row
// batches go together in one request.
function waitedAlone(symbols, waited, answers) {
  if (symbols.length > WAITED_BATCH && symbols.indexOf(waited) >= 0 && !answers[waited]) return [waited]
  return symbols
}

function refreshTrades(charts, overnightSymbols, askedAt, now, inSight, entries) {
  var out = []
  var add = function(s) { if (overnightSymbols.indexOf(s) >= 0 && out.indexOf(s) < 0) out.push(s) }
  if (now - askedAt > REFRESH_AGAIN) charts.forEach(add)
  if (entries) {
    charts.concat(inSight || []).forEach(function(s) {
      if (entries[s] && entries[s].status === "failed") add(s)
    })
  }
  return out
}

// ---- Charts

function chartsOnShow(openSurfaces, featured, preview, previewSurface, previewShown) {
  if (openSurfaces.length === 0) return []
  var charts = []
  if (preview === "" || openSurfaces.some(function(s) { return s !== previewSurface }))
    charts.push(featured)
  if (preview !== "" && previewShown && charts.indexOf(preview) < 0)
    charts.push(preview)
  return charts.filter(function(s) { return s !== "" })
}

function historyCharts(charts, range) {
  return range === "1D" ? [] : charts
}

// A chart answered under `REFRESH_AGAIN` ago is owed nothing, as a quote.
function historyOwing(charts, range, entries, now) {
  var owing = {}
  charts.forEach(function(s) {
    var key = History.historyKey(s, range)
    var entry = entries[key]
    if (!entry || now - entry.answeredAt > REFRESH_AGAIN) owing[key] = entry || null
  })
  return owing
}

function nextHistory(charts, range, entries, owing) {
  var key = function(s) { return History.historyKey(s, range) }
  var owed = charts.filter(function(s) { return key(s) in owing && entries[key(s)] === owing[key(s)] })
  if (owed.length > 0) return { symbol: owed[0], force: true }
  var unanswered = charts.filter(function(s) { return !entries[key(s)] })
  return unanswered.length > 0 ? { symbol: unanswered[0], force: false } : null
}

function staleHistory(charts, range, entries, quotes, previewQuotes, now, calendars) {
  for (var i = 0; i < charts.length; i++) {
    var s = charts[i]
    var entry = entries[History.historyKey(s, range)]
    var quote = quotes[s] || previewQuotes[s]
    var trading = !!quote && (quote.crypto || Market.inRegularSession(quote, now, calendars))
    if (!!entry && !!entry.history && History.historyDue(range, entry, quote, now, trading)) return s
  }
  return ""
}

function aheadRows(open, range, charted, sights, keep) {
  if (!open || range === "1D") return []
  var rows = []
  var seen = toSet(charted)
  sights.forEach(function(sight) {
    sight.symbols.forEach(function(s) {
      if (seen[s] !== true) {
        seen[s] = true
        rows.push(s)
      }
    })
  })
  return rows.slice(0, keep - charted.length)
}

function aheadCharts(rows, range, entries, missed) {
  return rows.filter(function(s) {
    var key = History.historyKey(s, range)
    return !entries[key] && !missed[key]
  })
}

// ---- Once-a-day figures

// The listings whose figures are asked for: the ones on show, then the rows
// in sight, so a click on one finds them there.
function fundamentalsWanted(charted, rows, quotes, previewQuotes) {
  var wanted = []
  charted.concat(rows).forEach(function(s) {
    var quote = quotes[s] || previewQuotes[s]
    if (!quote || !Quote.hasFundamentals(quote)) return
    if (wanted.indexOf(s) >= 0) return
    wanted.push(s)
  })
  return wanted
}

// ---- The clock

// Every discrete wake deadline shared by Service.armClock and the simulator.
function clockDeadlines(s) {
  var out = [s.dueAt || 0, s.lastTradeDueAt || 0, s.overnightDueAt || 0]
  if (s.gates) {
    for (var i = 0; i < s.gates.length; i++) {
      var g = s.gates[i]
      if (!g) continue
      if (g.pausedUntil) out.push(g.pausedUntil)
      if (g.budgetDueAt) out.push(g.budgetDueAt)
    }
  }
  if (s.owed) out.push(Market.overdueAt(s.owed, s.now))
  if (s.quotes && s.visible && s.visible.length) out.push(Market.staleAt(s.quotes, s.visible, s.now, s.calendars))
  if (s.newestStaleAt) out.push(s.newestStaleAt)
  if (s.bellWindowEndAt) out.push(s.bellWindowEndAt)
  if (!s.open && s.soundsOn && s.featured && s.quotes && s.quotes[s.featured])
    out.push(Market.nextBellAt(s.quotes[s.featured], s.now, s.calendars))
  return out
}

// `nowMs` is the wall clock, `now` the service's second. While a surface is
// open, wakes at least at each minute boundary so relative timestamps stay
// current; while closed, wakes only at real deadlines (0 when none exists,
// allowing the clock timer to stop).
function clockWait(open, nowMs, now, deadlines) {
  var wall = Math.floor(nowMs / 1000)
  var next = open ? (Math.floor(wall / 60) + 1) * 60 : 0
  deadlines.forEach(function(at) { if (at > now && (next === 0 || at < next)) next = at })
  if (next === 0) return 0
  var wait = Math.max(0, (next - wall - 1) * 1000 + 1000 - nowMs % 1000) + 5
  return Math.min(wait, 2147483647)
}
