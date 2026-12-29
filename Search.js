.pragma library
.import "Format.js" as Format
.import "Quote.js" as Quote
// Yahoo's symbol search: its URL, answer parser, cache, and local benchmark
// matching.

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

// Why a lookup failed, from its answer (`Http.sendBatch`), or none: "none"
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

var FOLLOWED = Object.assign(Object.create(null), {
  EQUITY: true, ETF: true, INDEX: true, CRYPTOCURRENCY: true, CURRENCY: true
})

// A continuous symbol follows the front contract as it changes. A dated
// contract (M6EH27.CME, for example) would stop updating at expiry.
function followed(q) {
  if (q.quoteType === "FUTURE") return /^[A-Z0-9]+=F$/.test(q.symbol)
  return !q.quoteType || FOLLOWED[q.quoteType] === true
}

function parseSearch(json) {
  var quotes = Format.fetchedList((json && json.quotes) || [], MOST_QUOTES)
  if (!quotes) return null
  var results = []
  var left = []
  for (var i = 0; i < quotes.length; i++) {
    var rawSymbol = quotes[i] ? quotes[i].symbol : null
    if (!Format.validSymbol(rawSymbol)) continue
    var sym = rawSymbol.trim().toUpperCase()
    var q = {
      symbol: sym,
      quoteType: Format.fetchedText(quotes[i].quoteType, Format.MOST_CODE),
      typeDisp: Format.fetchedText(quotes[i].typeDisp, Format.MOST_NAME),
      exchange: Format.fetchedText(quotes[i].exchange, Format.MOST_CODE),
      longname: Format.fetchedText(quotes[i].longname, Format.MOST_NAME),
      shortname: Format.fetchedText(quotes[i].shortname, Format.MOST_NAME)
    }
    if (!followed(q)) {
      // Named only when it came before all Stonks shows: below a result, it
      // isn't what was looked for.
      if (results.length === 0) left.push(q)
      continue
    }
    results.push({ symbol: q.symbol, name: searchName(q), exchange: Quote.EXCHANGE_NAMES[q.exchange] || q.exchange.toUpperCase(),
      instrumentType: q.quoteType })
  }
  return { results: results, note: leftOutNote(left) }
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
  var seen = Object.create(null)
  for (var i = 0; i < left.length; i++) {
    var word = String(left[i].typeDisp || left[i].quoteType).toLowerCase()
    var name = KIND_NAMES[left[i].quoteType] || (/s$/.test(word) ? word : word + "s")
    if (seen[name] !== true) {
      seen[name] = true
      names.push(name)
    }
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
  { words: ["s&p", "s&p 500"], symbol: "^GSPC", name: "S&P 500", exchange: "S&P" },
  { words: ["gold"], symbol: "GC=F", name: "Gold futures", exchange: "COMEX" },
  { words: ["eur/usd", "eurusd", "euro"], symbol: "EURUSD=X", name: "EUR/USD", exchange: "FX" },
  { words: ["us 10y", "10y", "10y yield", "treasury"], symbol: "^TNX", name: "US 10-year Treasury yield", exchange: "CBOE" },
  { words: ["oil", "wti", "wti crude", "crude", "crude oil"], symbol: "CL=F", name: "WTI crude oil futures", exchange: "NYMEX" },
  { words: ["brent", "brent crude", "brent oil"], symbol: "BZ=F", name: "Brent crude oil futures", exchange: "NYMEX" },
  { words: ["natural gas", "natgas", "henry hub"], symbol: "NG=F", name: "Henry Hub natural gas futures", exchange: "NYMEX" },
  { words: ["ttf", "dutch ttf"], symbol: "TTF=F", name: "Dutch TTF natural gas futures", exchange: "NYMEX" },
  { words: ["silver"], symbol: "SI=F", name: "Silver futures", exchange: "COMEX" },
  { words: ["nasdaq 100"], symbol: "^NDX", name: "Nasdaq 100", exchange: "NASDAQ" },
  { words: ["dxy"], symbol: "DX-Y.NYB", name: "US Dollar Index", exchange: "ICE" },
  { words: ["usd/jpy", "usdjpy", "yen"], symbol: "USDJPY=X", name: "USD/JPY", exchange: "FX" }
]

// What search from All shows before you type: the first four not in it yet, one
// each of an index, a commodity, a currency and a yield. Nothing is asked for
// until you pick one.
function examples(listed) {
  return BENCHMARKS.filter(function(b) { return listed.indexOf(b.symbol) < 0 }).slice(0, 4)
}

function benchmark(query) {
  var words = query.trim().toLowerCase().replace(/\s+/g, " ")
  return BENCHMARKS.find(function(b) { return b.words.indexOf(words) >= 0 })
}

// A listed stock found by its symbol, whose chart opens as you type. One found
// by its company's name only is listed.
function symbolMatches(query, symbol) {
  var first = benchmark(query)
  return (!!first && symbol === first.symbol) || symbol.toLowerCase().indexOf(query.trim().toLowerCase()) === 0
}

// The one of Yahoo's results that leads the list's own matches (`own`), or
// "": where the words typed are exactly its symbol and the list's own matches
// only start with it. "T" asks for AT&T, though TSLA is in the list. A
// benchmark's words ask for the benchmark: "gold" is the future, not the
// company called GOLD.
function leadingSymbol(query, own, results) {
  var typed = String(query || "").trim().toUpperCase()
  if (typed === "" || own.length === 0 || benchmark(typed)) return ""
  if (own.some(function(r) { return r.symbol === typed })) return ""
  return results.some(function(r) { return r.symbol === typed }) ? typed : ""
}

// The rows search shows: the result that leads (`lead`, `leadingSymbol`), the
// list's own matches, then Yahoo's others.
function shownResults(lead, own, results) {
  var mine = Object.create(null)
  for (var i = 0; i < own.length; i++) mine[own[i].symbol] = true
  var first = lead === "" ? [] : results.filter(function(r) { return r.symbol === lead }).slice(0, 1)
  return first.concat(own, results.filter(function(r) { return mine[r.symbol] !== true && r.symbol !== lead }))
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
