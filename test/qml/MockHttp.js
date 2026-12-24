.pragma library
// In-process mock XMLHttpRequest transport for QML walks and picture harnesses.
// Validates every request against the independent HTTP contract (matching
// test/request-url.js), serves fixture JSONs from STONKS_FIXTURES in memory
// without spawning curl/jq/flock, and records per-kind counts and request logs.

var HISTORY_INTERVALS = {
  "5d": "15m", "1mo": "1h", "3mo": "1d", "6mo": "1d",
  "ytd": "1d", "1y": "1d", "5y": "1wk", "max": "1mo"
}
var QUOTE_FIELDS = "symbol,quoteType,currency,regularMarketPrice,marketCap,epsTrailingTwelveMonths,trailingPE,revenue,financialCurrency"

function parseUrl(raw) {
  var m = /^https:\/\/([^/?#:@]+)(\/[^?#]*)?(?:\?([^#]*))?$/.exec(String(raw || ""))
  if (!m) return null
  var host = m[1].toLowerCase()
  var pathname = m[2] || "/"
  var search = m[3] !== undefined ? m[3] : ""
  var q = Object.create(null)
  var count = 0
  if (search !== "") {
    var parts = search.split("&")
    for (var i = 0; i < parts.length; i++) {
      var eq = parts[i].indexOf("=")
      var k = decodeURIComponent(eq < 0 ? parts[i] : parts[i].slice(0, eq))
      var v = decodeURIComponent(eq < 0 ? "" : parts[i].slice(eq + 1).replace(/\+/g, " "))
      if (k in q) return null
      q[k] = v
      count++
    }
  }
  return { host: host, pathname: pathname, search: search, q: q, paramCount: count }
}

function validSym(s) { return !!s && !/[\s/?&#%]/.test(s) }
function validSyms(s) {
  if (!s) return false
  var parts = s.split(",")
  for (var i = 0; i < parts.length; i++) if (!validSym(parts[i])) return false
  return true
}

function checkParams(q, fixed, variable) {
  var expected = Object.keys(fixed).concat(Object.keys(variable)).sort().join(",")
  var got = Object.keys(q).sort().join(",")
  if (got !== expected) return "unexpected parameters: " + got
  for (var k in fixed) if (q[k] !== fixed[k]) return "wrong " + k
  for (var vk in variable) if (!variable[vk](q[vk])) return "invalid " + vk
  return ""
}

function validateUrl(raw) {
  var u = parseUrl(raw)
  if (!u) return { error: "expected an unadorned HTTPS address" }
  var q = u.q
  var err = ""
  if (u.host === "raw.githubusercontent.com") {
    if (u.pathname !== "/gmchande/omarchy-stonks/main/manifest.json" || u.search !== "") err = "wrong manifest"
  } else if (u.host === "fc.yahoo.com") {
    if (u.pathname !== "/" || u.search !== "") err = "wrong cookie route"
  } else if (u.host === "api.robinhood.com") {
    if (u.pathname === "/instruments/") err = checkParams(q, {}, { symbols: validSyms })
    else if (u.pathname === "/marketdata/historicals/") {
      err = checkParams(q, { interval: "5minute", bounds: "24_5" }, {
        symbols: validSyms, span: function(s) { return s === "day" || s === "hour" }
      })
    } else if (u.pathname === "/marketdata/quotes/") err = checkParams(q, { bounds: "24_5" }, { symbols: validSyms })
    else err = "unknown Robinhood route"
  } else if (u.host === "query2.finance.yahoo.com" && u.pathname === "/v1/finance/search") {
    err = checkParams(q, { newsCount: "0" }, {
      q: function(s) { return String(s || "").trim().length > 0 },
      quotesCount: function(s) { return /^\d+$/.test(s) && Number(s) > 0 }
    })
  } else if (u.host === "query1.finance.yahoo.com") {
    var chart = /^\/v8\/finance\/chart\/([^/]+)$/.exec(u.pathname)
    if (chart && validSym(decodeURIComponent(chart[1]))) {
      if (!("includePrePost" in q)) {
        if (!(q.range in HISTORY_INTERVALS)) err = "unknown history range"
        else err = checkParams(q, { range: q.range, interval: HISTORY_INTERVALS[q.range] }, {})
      } else {
        err = checkParams(q, { interval: "5m", includePrePost: "true" }, { range: function(s) { return s === "1d" || s === "2d" } })
      }
    } else if (u.pathname === "/v7/finance/spark") {
      err = checkParams(q, { interval: "5m", includePrePost: "true" }, {
        symbols: validSyms, range: function(s) { return s === "1d" || s === "2d" },
        _: function(s) { return /^\d+$/.test(s) && Number(s) > 0 }
      })
    } else if (u.pathname === "/v1/test/getcrumb") {
      if (u.search !== "") err = "unexpected parameters"
    } else if (u.pathname === "/v7/finance/quote") {
      err = checkParams(q, { fields: QUOTE_FIELDS }, {
        symbols: function(s) { return validSym(s) && s.indexOf(",") < 0 },
        crumb: function(s) { return !!s && !/[\s"\\<>{}]/.test(s) }
      })
    } else err = "unknown Yahoo route"
  } else err = "unknown host"
  return err ? { error: err } : { url: u }
}

function stripAfterHours(raw) {
  var obj = JSON.parse(raw)
  var r = obj && obj.chart && obj.chart.result && obj.chart.result[0]
  if (!r || !r.timestamp) return raw
  var end = r.meta && r.meta.currentTradingPeriod && r.meta.currentTradingPeriod.regular
    ? r.meta.currentTradingPeriod.regular.end : Infinity
  var keep = []
  var ts = []
  for (var i = 0; i < r.timestamp.length; i++) {
    var ok = r.timestamp[i] < end
    keep.push(ok)
    if (ok) ts.push(r.timestamp[i])
  }
  r.timestamp = ts
  var q0 = r.indicators && r.indicators.quote && r.indicators.quote[0]
  if (q0) {
    for (var k in q0) {
      if (!Array.isArray(q0[k])) continue
      var arr = q0[k], out = []
      for (var j = 0; j < keep.length; j++) if (keep[j]) out.push(arr[j])
      q0[k] = out
    }
  }
  return JSON.stringify(obj)
}

function stamp(raw, sym) {
  return raw.replace(/"symbol":"[^"]*"/, '"symbol":"' + sym + '"')
}

function install(Http, harness) {
  var stateDir = harness.env("STONKS_FAKE_STATE")
  var fixturesDir = harness.env("STONKS_FIXTURES")
  var fileCache = Object.create(null)
  var cookieJar = false

  var api = {
    counts: Object.create(null),
    requests: [],
    runs: [],
    calls: function(name) { return api.counts[name] || 0 },
    reset: function() {
      api.counts = Object.create(null)
      api.requests = []
      api.runs = []
      cookieJar = false
    }
  }

  function bump(name) {
    api.counts[name] = (api.counts[name] || 0) + 1
  }

  function stateExists(name) {
    return stateDir !== "" && harness.fileExists(stateDir + "/" + name)
  }

  function stateText(name) {
    return stateDir !== "" ? harness.readFile(stateDir + "/" + name).trim() : ""
  }

  function fixture(rel) {
    if (fixturesDir === "") return null
    if (rel in fileCache) return fileCache[rel]
    var full = fixturesDir + "/" + rel
    var text = harness.fileExists(full) ? harness.readFile(full) : null
    fileCache[rel] = text
    return text
  }

  function momentFolders() {
    var raw = stateText("overnight.set")
    return raw ? raw.split(/\s+/).filter(function(s) { return s !== "" }) : []
  }

  function inMoment(rel) {
    var folders = momentFolders()
    for (var i = 0; i < folders.length; i++) {
      var text = fixture("moments/" + folders[i] + "/" + rel)
      if (text !== null) return text
    }
    return null
  }

  function serveChart(rawSym, range, ranged) {
    var sym = decodeURIComponent(rawSym)
    bump(rawSym)
    var lower = sym.replace(/^\^/, "").toLowerCase()
    var folders = momentFolders()
    if (folders.length > 0) {
      if (!ranged) {
        var mDay = range === "2d" ? inMoment("2d/" + lower + ".json") : null
        if (mDay === null) mDay = inMoment(lower + ".json")
        if (mDay !== null) return { status: 200, body: mDay }
      } else if (range === "1mo") {
        var m1m = inMoment(lower + "-1m.json")
        if (m1m !== null) { bump(rawSym + ".history"); return { status: 200, body: m1m } }
      } else if (range === "3mo") {
        var m3m = inMoment(lower + "-3m.json")
        if (m3m !== null) { bump(rawSym + ".history"); return { status: 200, body: m3m } }
      }
    }
    if (ranged) {
      bump(rawSym + ".history")
      var hRaw = null
      if (sym === "AAPL" || sym === "MSFT" || sym === "NVDA" || sym === "GOOGL" || sym === "SPCX" || /^TALL/.test(sym)) {
        hRaw = fixture("history/aapl-1y.json")
        return hRaw !== null ? { status: 200, body: stamp(hRaw, sym) } : { status: 502, body: "" }
      }
      if (sym === "NEST") hRaw = fixture("history/nest-1mo.json")
      else if (/^(KILN|SHOP\.TO|SPY|\^GSPC|BTC-USD|SHEL\.L|7203\.T)$/.test(sym)) {
        hRaw = fixture("history/" + lower.replace(/\./g, "-") + "-1y.json")
      }
      return hRaw !== null ? { status: 200, body: hRaw } : { status: 502, body: "" }
    }
    var dRaw = null
    if (sym === "AAPL" || sym === "MSFT" || sym === "NVDA" || sym === "GOOGL" || sym === "SPCX" || /^TALL/.test(sym)) {
      dRaw = fixture("aapl.json")
      if (dRaw === null) return { status: 502, body: "" }
      var stamped = stamp(dRaw, sym)
      return { status: 200, body: stateExists("after-hours") ? stamped : stripAfterHours(stamped) }
    }
    if (sym === "STRAY") {
      dRaw = fixture("nest-2026-09-11-day-prepost.json")
      return dRaw !== null ? { status: 200, body: stamp(dRaw, sym) } : { status: 502, body: "" }
    }
    if (sym === "SHOP.TO") dRaw = fixture("shop-to.json")
    else if (sym === "SPY") dRaw = fixture("spy-2026-09-11-day-prepost.json")
    else if (sym === "BTC-USD") dRaw = fixture("btc-usd-day.json")
    else if (/^LONG/.test(sym)) {
      dRaw = fixture("moments/listings-2026-10-07-1455/nest.json")
      return dRaw !== null ? { status: 200, body: stamp(dRaw, sym) } : { status: 502, body: "" }
    } else if (/^ZZZZ/.test(sym)) return { status: 404, body: "" }
    return dRaw !== null ? { status: 200, body: dRaw } : { status: 502, body: "" }
  }

  function serve(u, rawUrl) {
    var hostTag = u.host.indexOf("robinhood.com") >= 0 ? "ROBINHOOD"
      : u.host.indexOf("githubusercontent.com") >= 0 ? "GITHUB" : "YAHOO"
    if (stateExists(hostTag + ".offline")) return { status: 0, body: "", delay: 0 }
    if (stateExists(hostTag + ".refuse")) return { status: 429, body: "Too Many Requests", delay: 0 }
    if (stateExists(hostTag + ".bad")) return { status: 502, body: "Bad Gateway", delay: 0 }

    if (u.host === "raw.githubusercontent.com") {
      return { status: 502, body: "", delay: 0, kind: "manifest", name: "manifest" }
    }
    if (u.host === "fc.yahoo.com") {
      bump("COOKIE")
      cookieJar = !stateExists("COOKIE.bad")
      return { status: 404, body: "<!doctype html>404", delay: 0, kind: "cookie", name: "cookie" }
    }
    if (u.pathname === "/v1/test/getcrumb") {
      bump("CRUMB")
      if (!cookieJar || stateExists("CRUMB.401")) {
        return { status: 401, body: '{"finance":{"result":null,"error":{"code":"Unauthorized"}}}', delay: 0, kind: "crumb", name: "crumb" }
      }
      return { status: 200, body: stateText("YAHOO.crumb") || "fake-crumb-1", delay: 0, kind: "crumb", name: "crumb" }
    }
    if (u.pathname === "/v1/finance/search") {
      bump("SEARCH.asked")
      if (stateExists("SEARCH.down")) return { status: 502, body: "", delay: 40, kind: "search", name: "search" }
      var sRaw = fixture("search.json")
      return { status: sRaw !== null ? 200 : 502, body: sRaw || "", delay: 40, kind: "search", name: "search" }
    }
    if (u.pathname === "/v7/finance/quote") {
      var qSym = u.q.symbols
      bump("FUNDAMENTALS")
      bump(qSym + ".fundamentals")
      var wantCrumb = stateText("YAHOO.crumb") || "fake-crumb-1"
      if (!cookieJar || u.q.crumb !== wantCrumb || stateExists("FUNDAMENTALS.401")) {
        return { status: 401, body: '{"finance":{"result":null,"error":{"code":"Unauthorized"}}}', delay: 0, kind: "fundamentals", name: qSym }
      }
      if (stateExists("FUNDAMENTALS.empty")) {
        return { status: 200, body: '{"quoteResponse":{"result":[],"error":null}}', delay: 0, kind: "fundamentals", name: qSym }
      }
      var fKey = (qSym === "AAPL" || qSym === "MSFT" || qSym === "NVDA" || qSym === "GOOGL" || qSym === "SPCX" || /^TALL/.test(qSym)) ? "aapl"
        : (qSym === "NEST" || /^LONG/.test(qSym)) ? "nbis-ps"
        : qSym.toLowerCase().replace(/\./g, "-")
      var fRaw = fixture("fundamentals/quote-" + fKey + ".json")
      if (fRaw === null) fRaw = fixture("fundamentals/quote-spy.json")
      return {
        status: fRaw !== null ? 200 : 502,
        body: fRaw !== null ? stamp(fRaw, qSym) : "",
        delay: 0, kind: "fundamentals", name: qSym
      }
    }
    if (u.pathname === "/v7/finance/spark") {
      var list = u.q.symbols.split(",")
      var range = u.q.range
      var out = []
      for (var i = 0; i < list.length; i++) {
        var r = serveChart(list[i], range, false)
        if (r.status !== 200) continue
        try {
          var parsed = JSON.parse(r.body)
          var item = parsed && parsed.chart && parsed.chart.result && parsed.chart.result[0]
          if (!item) continue
          var close = item.indicators && item.indicators.quote && item.indicators.quote[0] ? item.indicators.quote[0].close : []
          out.push({
            symbol: item.meta.symbol,
            response: [{ meta: item.meta, timestamp: item.timestamp, indicators: { quote: [{ close: close }] } }]
          })
        } catch (e) {}
      }
      return { status: 200, body: JSON.stringify({ spark: { result: out } }), delay: 0, kind: "spark", name: u.q.symbols }
    }
    if (u.pathname === "/instruments/") {
      bump("INSTRUMENTS")
      var askedI = u.q.symbols.split(",")
      var instRaw = inMoment("robinhood-instruments.json")
      var resultsI = []
      if (instRaw !== null) {
        var instObj = JSON.parse(instRaw)
        var allI = instObj.results || []
        for (var ii = 0; ii < allI.length; ii++) {
          if (askedI.indexOf(allI[ii].symbol) >= 0) resultsI.push(allI[ii])
        }
      } else {
        for (var ij = 0; ij < askedI.length; ij++) resultsI.push({ symbol: askedI[ij], all_day_tradability: "tradable" })
      }
      var nextI = null
      if (resultsI.length > 100) { nextI = "https://api.robinhood.com/instruments/?cursor=page2"; resultsI = resultsI.slice(0, 100) }
      return { status: 200, body: JSON.stringify({ next: nextI, results: resultsI }), delay: 0, kind: "instruments", name: "instruments" }
    }
    if (u.pathname === "/marketdata/quotes/") {
      bump("LASTTRADE")
      var askedQ = u.q.symbols.split(",")
      var ntLine = stateText("NIGHT.trade")
      var ntParts = ntLine ? ntLine.split(/\s+/) : []
      var savedQ = []
      var qRawFile = inMoment("robinhood-quotes.json")
      if (qRawFile !== null) {
        try { savedQ = JSON.parse(qRawFile).results || [] } catch (e) {}
      }
      var resQ = []
      for (var iq = 0; iq < askedQ.length; iq++) {
        var sq = askedQ[iq]
        if (ntParts.length >= 2) {
          resQ.push({ symbol: sq, last_non_reg_trade_price: ntParts[1], venue_last_non_reg_trade_time: ntParts[0], last_non_reg_trade_price_source: "boats" })
        } else {
          var foundQ = null
          for (var jq = 0; jq < savedQ.length; jq++) if (savedQ[jq] && savedQ[jq].symbol === sq) { foundQ = savedQ[jq]; break }
          resQ.push(foundQ)
        }
      }
      return { status: 200, body: JSON.stringify({ results: resQ }), delay: 0, kind: "lasttrade", name: u.q.symbols }
    }
    if (u.pathname === "/marketdata/historicals/") {
      bump("OVERNIGHT")
      var askedH = u.q.symbols.split(",")
      if (askedH.length > 75) {
        return { status: 400, body: '{"non_field_errors":["Too many instruments requested. No more than 75 allowed."]}', delay: 0, kind: "overnight", name: u.q.symbols }
      }
      var span = u.q.span
      var nbLine = stateText("NIGHT.bar")
      var nbParts = nbLine ? nbLine.split(/\s+/) : []
      var dayRaw = inMoment("robinhood-day.json")
      var dayResults = []
      if (dayRaw !== null) {
        try { dayResults = JSON.parse(dayRaw).results || [] } catch (e) {}
      }
      var resH = []
      for (var ih = 0; ih < askedH.length; ih++) {
        var sh = askedH[ih]
        var fromSym = /^LONG\d+$/.test(sh) ? "NEST" : sh
        var srcH = null
        for (var jh = 0; jh < dayResults.length; jh++) if (dayResults[jh] && dayResults[jh].symbol === fromSym) { srcH = dayResults[jh]; break }
        if (srcH) {
          var bars = (srcH.historicals || []).slice()
          if (nbParts.length >= 2) {
            bars = bars.filter(function(b) { return b.begins_at !== nbParts[0] })
            bars.push({ begins_at: nbParts[0], open_price: nbParts[1], close_price: nbParts[1], high_price: nbParts[1], low_price: nbParts[1], volume: 100, session: "overnight", interpolated: false })
          }
          if (span === "hour") bars = bars.slice(-12)
          resH.push({ symbol: sh, span: span, historicals: bars })
        } else {
          resH.push({ symbol: "", historicals: [] })
        }
      }
      return { status: 200, body: JSON.stringify({ results: resH }), delay: 0, kind: "overnight", name: u.q.symbols }
    }
    var cm = /^\/v8\/finance\/chart\/([^/]+)$/.exec(u.pathname)
    if (cm) {
      var ranged = !("includePrePost" in u.q)
      var cr = serveChart(cm[1], u.q.range, ranged)
      return { status: cr.status, body: cr.body, delay: 0, kind: ranged ? "history" : "chart", name: cm[1] }
    }
    return { status: 502, body: "", delay: 0, kind: "other", name: rawUrl }
  }

  Http.setTransport(function() {
    var xhr = {
      readyState: 0,
      status: 0,
      responseText: "",
      responseURL: "",
      onreadystatechange: null,
      _url: "",
      _aborted: false,
      _cancel: null,
      open: function(method, url) { this._url = String(url || ""); this.readyState = 1 },
      setRequestHeader: function() {},
      getResponseHeader: function() { return "" },
      abort: function() {
        this._aborted = true
        if (this._cancel) { this._cancel(); this._cancel = null }
      },
      send: function() {
        var self = this
        var url = this._url
        var check = validateUrl(url)
        if (check.error) {
          console.log("FAIL unexpected HTTP request — " + url + ": " + check.error)
          self._cancel = harness.defer(0, function() {
            if (self._aborted) return
            self.status = 0
            self.responseText = ""
            self.readyState = 4
            if (typeof self.onreadystatechange === "function") self.onreadystatechange()
          })
          return
        }
        var reply = serve(check.url, url)
        if (reply.kind) {
          api.requests.push(reply.kind + " " + reply.name + " " + reply.status)
          api.runs.push(reply.kind + ":" + reply.name)
        }
        self._cancel = harness.defer(reply.delay || 0, function() {
          self._cancel = null
          if (self._aborted) return
          self.responseURL = url
          self.status = reply.status
          self.readyState = 2
          if (typeof self.onreadystatechange === "function") self.onreadystatechange()
          if (self._aborted) return
          self.responseText = reply.body
          self.readyState = 4
          if (typeof self.onreadystatechange === "function") self.onreadystatechange()
        })
      }
    }
    return xhr
  })

  return api
}
