.pragma library
.import "Format.js" as Format
.import "Quote.js" as Quote

// Market cap, P/E and sales from Yahoo's v7/finance/quote (anchored at Yahoo's
// regularMarketPrice so each moves with the live price), plus the 52-week line.
// Knows nothing of sessions or charts.

var COOKIE_URL = "https://fc.yahoo.com"
var CRUMB_URL = "https://query1.finance.yahoo.com/v1/test/getcrumb"
var QUOTE_URL = "https://query1.finance.yahoo.com/v7/finance/quote"
var QUOTE_FIELDS = "symbol,quoteType,currency,regularMarketPrice,marketCap,epsTrailingTwelveMonths,trailingPE,revenue,financialCurrency"

// One symbol is asked; a small bound keeps a hostile response list cheap.
var MOST_FUNDAMENTALS = 8
var MOST_COOKIE_HEADERS = 8
var MOST_COOKIE_HEADER_BYTES = 16384
var MOST_COOKIE_BYTES = 2048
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

var HTTP_STATUS_LINE = /^HTTP\/\d(?:\.\d)? \d{3}\b/i
var COOKIE_NAME = /^[A-Za-z0-9!#$%&'*+\-.^_`|~]{1,64}$/
var COOKIE_VALUE = /^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]{1,2048}$/

// Extracts validated cookie pairs strictly from an HTTP response's header
// block (before the first blank line), never from the response body.
function parseCookie(text) {
  if (typeof text !== "string" || !HTTP_STATUS_LINE.test(text)) return ""
  var sep = text.search(/\r?\n\r?\n/)
  var head = sep >= 0 ? text.slice(0, sep) : text
  if (head.length > MOST_COOKIE_HEADER_BYTES) return ""
  var lines = head.split(/\r?\n/)
  var names = []
  var byName = Object.create(null)
  for (var i = 1; i < lines.length; i++) {
    var match = /^set-cookie:[ \t]*([^\r\n]+)$/i.exec(lines[i])
    if (!match) continue
    var pair = match[1].split(";")[0].trim()
    var eq = pair.indexOf("=")
    if (eq <= 0) continue
    var name = pair.slice(0, eq).trim()
    var value = pair.slice(eq + 1).trim()
    if (!COOKIE_NAME.test(name) || !COOKIE_VALUE.test(value)) continue
    if (!(name in byName)) {
      if (names.length >= MOST_COOKIE_HEADERS) break
      names.push(name)
    }
    byName[name] = value
  }
  var out = names.map(function(n) { return n + "=" + byName[n] }).join("; ")
  return out.length <= MOST_COOKIE_BYTES ? out : ""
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

function capValue(fundamentals, price, currency) {
  var cap = fundamentals ? fundamentals.cap : null
  if (!cap || !Format.isFiniteNumber(cap.value) || cap.value <= 0
      || !Format.isFiniteNumber(cap.price) || cap.price <= 0
      || !Format.isFiniteNumber(price) || price <= 0) return null
  if (cap.quoteCurrency && currency && cap.quoteCurrency !== currency) return null
  var scaled = cap.value * price / cap.price
  return Format.isFiniteNumber(scaled) && scaled > 0 ? scaled : null
}

function peRatio(fundamentals, price, currency) {
  var pe = fundamentals ? fundamentals.pe : null
  if (!pe || !Format.isFiniteNumber(pe.ratio) || pe.ratio <= 0
      || !Format.isFiniteNumber(pe.price) || pe.price <= 0
      || !Format.isFiniteNumber(price) || price <= 0) return null
  if (pe.quoteCurrency && currency && pe.quoteCurrency !== currency) return null
  var scaled = pe.ratio * price / pe.price
  return Format.isFiniteNumber(scaled) && scaled > 0 ? scaled : null
}

function psRatio(fundamentals, price, currency) {
  var sales = fundamentals ? fundamentals.sales : null
  if (!sales || !Format.isFiniteNumber(sales.value) || sales.value <= 0) return null
  var cap = capValue(fundamentals, price, currency)
  if (cap === null) return null
  if (fundamentals.cap && fundamentals.cap.currency && sales.currency && fundamentals.cap.currency !== sales.currency) return null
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
  var head = Quote.headlineQuote(q)
  var reads = function(v) { return Number(Format.fixed(v, Format.isFiniteNumber(q.priceDigits) ? q.priceDigits : Format.moneyDigits(Math.abs(v)))) }
  var both = Format.isFiniteNumber(q.fiftyTwoWeekLow) && Format.isFiniteNumber(q.fiftyTwoWeekHigh)
  var low = null
  var high = null
  var atHigh = false
  var atLow = false
  if (yearEnds) {
    low = yearEnds.low.p
    high = yearEnds.high.p
    var reached = [q.dayHigh, q.dayLow].concat((trades || []).map(function(trade) { return trade.p }))
      .filter(function(p) { return Format.isFiniteNumber(p) })
    atHigh = reached.some(function(p) { return reads(p) >= reads(high) })
    atLow = reached.some(function(p) { return reads(p) <= reads(low) })
  } else if (both) {
    atHigh = Format.isFiniteNumber(q.dayHigh) && q.dayHigh >= q.fiftyTwoWeekHigh
    atLow = Format.isFiniteNumber(q.dayLow) && q.dayLow <= q.fiftyTwoWeekLow
    low = atLow ? q.dayLow : q.fiftyTwoWeekLow
    high = atHigh ? q.dayHigh : q.fiftyTwoWeekHigh
    ;(head ? [{ p: head.price }] : []).concat(trades || []).forEach(function(trade) {
      if (!trade || !Format.isFiniteNumber(trade.p)) return
      if (reads(trade.p) > reads(high)) { high = trade.p; atHigh = true }
      if (reads(trade.p) < reads(low)) { low = trade.p; atLow = true }
    })
  }
  var current = newest && Format.isFiniteNumber(newest.p) ? newest.p : (head ? head.price : null)
  var line = Format.infoRange(low, high, current, q.priceDigits)
  if (atHigh) line.highTone = "up"
  if (atLow) line.lowTone = "down"
  var facts = []
  if (hasFundamentals(q)) {
    var cap = fundamentals ? fundamentals.cap : null
    var capNum = head ? capValue(fundamentals, head.price, q.currency) : null
    var pe = head ? peRatio(fundamentals, head.price, q.currency) : null
    var ps = pe === null && head ? psRatio(fundamentals, head.price, q.currency) : null
    // Until the cap comes, the listing's whole-unit code sizes its slot.
    var named = cap ? cap.currency : wholeCurrency(q.currency).toUpperCase()
    var code = named ? named + " " : ""
    facts.push({
      label: "MKT CAP",
      value: capNum !== null ? code + Format.compactNumber(capNum) : "",
      widest: code + Format.widest("999.9B")
    })
    var showPs = pe === null && ps !== null
    facts.push({
      label: showPs ? "P/S" : "P/E",
      value: pe !== null ? peText(pe) : showPs ? psText(ps) : "",
      widest: Format.widest("88,888")
    })
  }
  return { title: "52W", range: line, facts: facts }
}
