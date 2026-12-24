.pragma library
// In-process HTTPS transport over Qt's XMLHttpRequest (and QNetworkCookieJar),
// with a strict host allowlist, redirect validation, response size caps,
// timeouts, and an injectable XHR factory for fast unit and QML tests.

var USER_AGENT = "Mozilla/5.0 (Omarchy Stonks)"

// Each cap is above the largest real answer, uncompressed: a day's chart up
// to 22 KB, a spark of 20 listings 90 KB, a history of 500 bars 60 KB,
// Robinhood's trades 56.3 KB a listing a day and 2.6 KB an hour, the rest a
// few KB.
var DAY_CAP = 64000
var SPARK_CAP = 400000
var FUNDAMENTALS_CAP = 64000
var SEARCH_CAP = 64000
var HISTORY_CAP = 256000
var MANIFEST_CAP = 16000

var MOST_URLS = 10
var MOST_OVERNIGHT_URLS = 4
var DEFAULT_TIMEOUT_MS = 10000

var ALLOWED_HOSTS = {
  "query1.finance.yahoo.com": true,
  "query2.finance.yahoo.com": true,
  "fc.yahoo.com": true,
  "api.robinhood.com": true,
  "bonfire.robinhood.com": true,
  "raw.githubusercontent.com": true
}

function overnightCap(count, span) {
  return 16000 + (span === "hour" ? 8000 : 80000) * count
}

function instrumentsCap(count) {
  return 16000 + 8000 * count
}

// Strict HTTPS URL with an allowlisted host, no port, no userinfo, and no
// whitespace, quotes, backslashes, angle brackets, or control characters.
var SAFE_URL = /^https:\/\/([A-Za-z0-9.-]+)(?:$|[/?][^\s\x22\\<>\x00-\x1f\x7f]*)$/

function allowedUrl(url) {
  if (typeof url !== "string" || url.length === 0 || url.length > 4096) return false
  var match = SAFE_URL.exec(url)
  if (!match) return false
  return ALLOWED_HOSTS[match[1].toLowerCase()] === true
}

// none: no HTTP answer, as with no network or a timeout before a status.
// refused: the host wants fewer requests. missing: asking again won't help.
function answerKind(status, overflow) {
  if (overflow) return "bad"
  if (status === 0) return "none"
  if (status === 429 || status === 503) return "refused"
  if (status >= 500) return "bad"
  if (status >= 400) return "missing"
  return status === 200 ? "ok" : "bad"
}

// A Retry-After's seconds: a count, or a date in the one form HTTP lets a
// host send (RFC 9110), never less than none. Anything else is none.
function retrySeconds(header, now) {
  var text = String(header || "")
  if (/^\s*\d+\s*$/.test(text)) return Number(text)
  if (!/^\s*[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT\s*$/.test(text)) return 0
  var at = Date.parse(text.trim()) / 1000
  return at === at ? Math.max(0, at - now) : 0
}

// Default timer fallback for Node/Bun tests when no QML scheduler is passed.
function defaultAfter(ms, fn) {
  if (typeof setTimeout === "function") {
    var id = setTimeout(fn, ms)
    return function() { clearTimeout(id) }
  }
  fn()
  return function() {}
}

var _transport = null

function setTransport(factory) {
  _transport = typeof factory === "function" ? factory : null
}

function defaultTransport() {
  return new XMLHttpRequest()
}

// Sends one GET request over XMLHttpRequest (or an injected transport),
// enforcing the host allowlist before open() and on responseURL at
// HEADERS_RECEIVED (2), LOADING (3), and DONE (4), plus Content-Length and
// streaming body caps and a timeout. Always clears onreadystatechange on
// completion, abort, or timeout.
function send(url, options, onDone) {
  var opts = options || {}
  var cap = opts.cap > 0 ? opts.cap : 0
  var timeoutMs = opts.timeoutMs > 0 ? opts.timeoutMs : DEFAULT_TIMEOUT_MS
  var after = opts.after || defaultAfter
  var nowFn = opts.now || function() { return 0 }
  var factory = opts.transport || _transport || defaultTransport
  var ua = opts.userAgent || USER_AGENT

  if (!allowedUrl(url)) {
    var cancelledInvalid = false
    var cancelInvalid = after(0, function() {
      if (!cancelledInvalid) onDone({ status: 0, kind: "bad", body: "", retryAfter: 0, url: url })
    })
    return {
      abort: function() {
        cancelledInvalid = true
        if (cancelInvalid) cancelInvalid()
      }
    }
  }

  var xhr = factory()
  var settled = false
  var cancelTimer = null

  function cleanup() {
    if (cancelTimer) {
      var c = cancelTimer
      cancelTimer = null
      c()
    }
    if (xhr) {
      try { xhr.onreadystatechange = null } catch (e) {}
    }
  }

  function finish(status, body, retryHeader, forcedKind) {
    if (settled) return
    settled = true
    cleanup()
    var kind = forcedKind || answerKind(status, false)
    onDone({
      status: status,
      kind: kind,
      body: kind === "bad" ? "" : body,
      retryAfter: retrySeconds(retryHeader, nowFn()),
      url: url
    })
  }

  function abortBad() {
    if (settled) return
    settled = true
    cleanup()
    try { xhr.abort() } catch (e) {}
    onDone({ status: 0, kind: "bad", body: "", retryAfter: 0, url: url })
  }

  function checkResponseUrl() {
    var actual = xhr.responseURL ? String(xhr.responseURL) : ""
    if (actual !== "" && !allowedUrl(actual)) {
      abortBad()
      return false
    }
    return true
  }

  function headerOf(name) {
    try {
      return typeof xhr.getResponseHeader === "function" ? (xhr.getResponseHeader(name) || "") : ""
    } catch (e) {
      return ""
    }
  }

  xhr.onreadystatechange = function() {
    if (settled) return
    var state = xhr.readyState
    if (state === 2) {
      if (!checkResponseUrl()) return
      var cl = Number(headerOf("Content-Length") || 0)
      if (cap > 0 && cl > 0 && cl > cap) {
        abortBad()
        return
      }
      return
    }
    if (state === 3) {
      if (!checkResponseUrl()) return
      var partial = typeof xhr.responseText === "string" ? xhr.responseText : ""
      if (cap > 0 && partial.length > cap) {
        abortBad()
        return
      }
      return
    }
    if (state === 4) {
      if (!checkResponseUrl()) return
      var status = Number(xhr.status) || 0
      var body = typeof xhr.responseText === "string" ? xhr.responseText : ""
      var retryHdr = headerOf("Retry-After")
      if (cap > 0 && body.length > cap) {
        finish(status, "", retryHdr, "bad")
        return
      }
      finish(status, body, retryHdr, null)
    }
  }

  cancelTimer = after(timeoutMs, function() {
    if (settled) return
    settled = true
    cancelTimer = null
    try { xhr.onreadystatechange = null } catch (e) {}
    try { xhr.abort() } catch (e) {}
    onDone({ status: 0, kind: "none", body: "", retryAfter: 0, url: url })
  })

  try {
    xhr.open("GET", url, true)
    if (typeof xhr.setRequestHeader === "function") xhr.setRequestHeader("User-Agent", ua)
    xhr.send()
  } catch (e) {
    finish(0, "", "", "none")
  }

  return {
    abort: function() {
      if (settled) return
      settled = true
      cleanup()
      try { xhr.abort() } catch (e) {}
    }
  }
}

// Sends a batch of URLs sequentially over the shared QNetworkAccessManager
// keep-alive pool. Reports to `gate` once before `onEnded` so anything
// triggered by `onEnded` sees the updated pause state, and stops the rest of
// the batch immediately on a 429/503 refusal.
function sendBatch(urls, options, callbacks) {
  var opts = options || {}
  var cbs = callbacks || {}
  var gate = opts.gate || null
  var after = opts.after || defaultAfter
  var streaming = !!opts.streaming
  var list = Array.isArray(urls) ? urls.slice(0, MOST_URLS) : []
  var sentUnder = gate ? gate.pauses() : 0
  var got = []
  var nextIndex = 0
  var active = null
  var out = true
  var stopped = false
  var told = false
  var cancelEnd = null

  function tell() {
    if (told) return
    told = true
    if (!gate) return
    var kinds = got.map(function(a) { return a.kind })
    if (kinds.length === 0 && !stopped && list.length > 0) kinds = ["none"]
    var retryAfter = 0
    for (var i = 0; i < got.length; i++) if (got[i].retryAfter > retryAfter) retryAfter = got[i].retryAfter
    gate.report(kinds, retryAfter, sentUnder)
  }

  function finish() {
    if (!out) return
    out = false
    active = null
    if (cancelEnd) {
      cancelEnd()
      cancelEnd = null
    }
    tell()
    var answers = got
    got = []
    if (cbs.onEnded) cbs.onEnded(answers)
  }

  function step() {
    if (!out || stopped) return
    if (nextIndex >= list.length) {
      finish()
      return
    }
    var index = nextIndex++
    var url = list[index]
    var reqOpts = {
      cap: opts.cap,
      timeoutMs: opts.timeoutMs,
      now: gate ? gate.now : opts.now,
      after: after,
      transport: opts.transport,
      userAgent: opts.userAgent
    }
    active = send(url, reqOpts, function(res) {
      if (!out || stopped) return
      active = null
      var answer = {
        index: index,
        status: res.status,
        kind: res.kind,
        body: res.body,
        retryAfter: res.retryAfter
      }
      got.push(answer)
      if (answer.kind === "refused") {
        stopped = true
        tell()
        if (streaming && cbs.onAnswer) cbs.onAnswer(answer)
        finish()
        return
      }
      if (got.length >= list.length) tell()
      if (streaming && cbs.onAnswer) cbs.onAnswer(answer)
      if (nextIndex >= list.length) finish()
      else step()
    })
  }

  if (list.length === 0) {
    cancelEnd = after(0, finish)
  } else {
    step()
  }

  return {
    isOut: function() { return out },
    stop: function() {
      if (!out || stopped) return
      stopped = true
      if (active) {
        active.abort()
        active = null
      }
      cancelEnd = after(0, finish)
    }
  }
}
