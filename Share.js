.pragma library
.import "Chart.js" as Chart
.import "Figures.js" as Figures
.import "Format.js" as Format
.import "History.js" as History
.import "Market.js" as Market
.import "Quote.js" as Quote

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
function barDate(history, bar, fullDate) {
  var day = History.barDay(history, bar, fullDate)
  var clock = day.clock
  return clock ? day.date + (fullDate ? ", " : " ") + Format.hhmm(bar.t, clock.offset) + " " + (clock.zone || Format.offsetName(clock.offset)) : day.date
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

// The price's date, the chart ends and the moment the scrub stops at.
// Only the notification (said) follows the reader's clock preferences.
function words(o) {
  var quote = o.quote
  var at = moment(o)
  var history = o.history
  var out = { when: "", start: "", end: "", pin: "", said: "",
    currency: quote.instrumentType === "INDEX" ? "" : Figures.currencyLabel(String(quote.currency || "")) }
  if (at.bar) {
    out.when = Figures.stripLabel(barDate(history, at.bar, true))
    out.said = barSaid(history, at.bar)
    if (o.scrubT) out.pin = Figures.stripLabel(barDate(history, at.bar)).replace(/^Week of /, "").replace(/^.*–/, "")
  } else if (at.t) {
    out.when = Format.sentenceCase(dateOf(quote, at.t, o.calendars)) + (at.close ? ", close " : ", ") + clockOf(quote, at.t, o.calendars)
    out.said = at.close ? "at the close" : "at " + Market.tradeTime(quote, at.t, o.calendars)
    if (o.scrubT) out.pin = local(quote, at.t, o.calendars).clock
  }
  if (history) {
    var bars = history.bars
    if (bars.length) {
      out.start = axisDate(history, bars[0])
      out.end = axisDate(history, bars[bars.length - 1])
    }
  } else if (o.day.points.length) {
    var axis = Chart.chartSpan(pictureDay(o.day))
    var first = local(o.day, axis.start, o.calendars)
    var last = local(o.day, axis.end, o.calendars)
    var acrossDays = last.y !== first.y || last.m !== first.m || last.d !== first.d
    out.start = (acrossDays ? Format.WEEKDAYS[first.weekday] + " " : "") + first.clock
    out.end = (acrossDays ? Format.WEEKDAYS[last.weekday] + " " : "") + last.clock + " " + last.zone
  }
  return out
}

function axisDate(history, bar) {
  return Format.sentenceCase(History.barDay(history, bar).date.replace(/^WEEK OF /, ""))
}

function span(label, history, pin) {
  if (pin) return "By " + pin
  if (label === "ALL" && history.bars.length) return "Since " + History.historyDateParts(history, history.bars[0].t).year
  if (label.indexOf("SINCE ") === 0) return Figures.stripLabel(label)
  var names = { TODAY: "Today", OVERNIGHT: "Overnight", "PRE-MARKET": "Pre-market", "24H": "In 24 hours",
    "1W": "In a week", "1M": "In a month", "3M": "In 3 months", "6M": "In 6 months", "1Y": "In a year",
    "5Y": "In 5 years", YTD: "This year" }
  return names[label] || (label ? "On " + Format.sentenceCase(label) : "")
}

// The day before a joined night, or the part of today's move after the bell.
function extraMove(view, close) {
  if (!close) return null
  if (close.since) return close.since
  if (view.newest && view.newest.joined && close.changeText)
    return { label: close.label.replace(/ CLOSE$/, ""), changeText: close.changeText, tone: close.tone }
  return !view.newest && close.time && close.changeText ? close : null
}

function baseline(quote, history, view, close, legend, now, calendars) {
  if (!quote || !view) return ""
  if (history) {
    var spec = History.HISTORY_RANGES[history.range]
    var price = Quote.priceText(quote, history.baseline)
    return (history.offered ? "IPO price " + price : price + " at the start") + (spec && spec.scale === "log" ? " · log scale" : "")
  }
  if (legend) return legend.replace(/^┄ /, "")
  var from = view.newest && view.newest.joined ? close : Figures.closeCountedFrom(quote, view, Figures.exchangeDay(quote, now), calendars)
  if (!from || !from.price) return ""
  return from.label === "24H AGO" ? from.price + " 24 hours ago" : Figures.stripLabel(from.label) + " " + from.price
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
