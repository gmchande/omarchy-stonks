.pragma library
.import "Format.js" as Format
// In-process HTTPS transport over Qt's XMLHttpRequest (and QNetworkCookieJar),
// with a strict host allowlist, responseURL validation, UTF-8 response size
// caps, timeouts, refusal preservation, and an injectable XHR factory for fast
// unit and QML tests.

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
var DEFAULT_CONCURRENCY = 3

var ALLOWED_HOSTS = Object.assign(Object.create(null), {
  "query1.finance.yahoo.com": true,
  "query2.finance.yahoo.com": true,
  "fc.yahoo.com": true,
  "api.robinhood.com": true,
  "raw.githubusercontent.com": true
})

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

// The address Qt says an answer came from (`responseURL`) is Qt's own print
// of it, with a search's "%20" back as a space, so the rule for an address
// Stonks builds would turn a good answer away. It is read only to catch a
// redirect: still HTTPS and an allowlisted host, with no port, no userinfo
// and no control character. Its path and query are Qt's to write.
var RESPONSE_URL = /^https:\/\/([A-Za-z0-9.-]+)(?:$|[/?][^\x00-\x1f\x7f]*)$/

function allowedResponseUrl(url) {
  if (typeof url !== "string" || url.length === 0 || url.length > 4096) return false
  var match = RESPONSE_URL.exec(url)
  if (!match) return false
  return ALLOWED_HOSTS[match[1].toLowerCase()] === true
}

// none: no HTTP answer, as with no network or a timeout before a status.
// refused: the host wants fewer requests. missing: asking again won't help.
function answerKind(status, overflow) {
  if (status === 429 || status === 503) return "refused"
  if (overflow) return "bad"
  if (status === 0) return "none"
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
// UTF-8 streaming body caps and a timeout. Defers xhr.abort() out of
// HEADERS_RECEIVED (state 2) because synchronous abort inside Qt 6.12's
// header handler re-enters QQmlXMLHttpRequest and crashes the process.
// Always preserves a 429/503 status and Retry-After once heard, and always
// clears onreadystatechange on completion, abort, or timeout.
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
  var seenStatus = 0
  var seenRetry = ""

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

  function safeAbort(defer) {
    if (!xhr) return
    if (defer) {
      var target = xhr
      after(0, function() {
        try { target.abort() } catch (e) {}
      })
    } else {
      try { xhr.abort() } catch (e) {}
    }
  }

  function headerOf(name) {
    try {
      return typeof xhr.getResponseHeader === "function" ? (xhr.getResponseHeader(name) || "") : ""
    } catch (e) {
      return ""
    }
  }

  function noteHeaders() {
    var st = Number(xhr.status) || 0
    if (st > 0) seenStatus = st
    var rh = headerOf("Retry-After")
    if (rh !== "") seenRetry = rh
  }

  function finish(status, body, retryHeader, forcedKind) {
    if (settled) return
    settled = true
    cleanup()
    var finalStatus = status || seenStatus
    var finalRetry = retryHeader || seenRetry
    var kind = forcedKind || answerKind(finalStatus, false)
    if (finalStatus === 429 || finalStatus === 503) kind = "refused"
    onDone({
      status: finalStatus,
      kind: kind,
      body: kind === "bad" || kind === "refused" ? "" : body,
      retryAfter: retrySeconds(finalRetry, nowFn()),
      url: url
    })
  }

  function abortRejected(deferAbort, preserveRefusal) {
    if (settled) return
    settled = true
    cleanup()
    safeAbort(deferAbort)
    var isRefused = preserveRefusal && (seenStatus === 429 || seenStatus === 503)
    onDone({
      status: isRefused ? seenStatus : 0,
      kind: isRefused ? "refused" : "bad",
      body: "",
      retryAfter: isRefused ? retrySeconds(seenRetry, nowFn()) : 0,
      url: url
    })
  }

  function checkResponseUrl(deferAbort) {
    var actual = xhr.responseURL ? String(xhr.responseURL) : ""
    if (actual !== "" && !allowedResponseUrl(actual)) {
      abortRejected(deferAbort, false)
      return false
    }
    return true
  }

  xhr.onreadystatechange = function() {
    if (settled) return
    var state = xhr.readyState
    if (state === 2) {
      noteHeaders()
      if (!checkResponseUrl(true)) return
      var cl = Number(headerOf("Content-Length") || 0)
      if (cap > 0 && cl > 0 && cl > cap) {
        abortRejected(true, true)
        return
      }
      return
    }
    if (state === 3) {
      noteHeaders()
      if (!checkResponseUrl(false)) return
      var partial = typeof xhr.responseText === "string" ? xhr.responseText : ""
      if (Format.exceedsBytes(partial, cap)) {
        abortRejected(false, true)
        return
      }
      return
    }
    if (state === 4) {
      noteHeaders()
      if (!checkResponseUrl(false)) return
      var status = Number(xhr.status) || seenStatus
      var body = typeof xhr.responseText === "string" ? xhr.responseText : ""
      var retryHdr = headerOf("Retry-After") || seenRetry
      if (Format.exceedsBytes(body, cap)) {
        finish(status, "", retryHdr, answerKind(status, true))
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
    safeAbort(false)
    var isRefused = seenStatus === 429 || seenStatus === 503
    onDone({
      status: isRefused ? seenStatus : 0,
      kind: isRefused ? "refused" : "none",
      body: "",
      retryAfter: isRefused ? retrySeconds(seenRetry, nowFn()) : 0,
      url: url
    })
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
      safeAbort(false)
    }
  }
}

// Sends a batch of URLs with bounded concurrency (default 3) over the shared
// QNetworkAccessManager keep-alive pool, launching index 0 first so featured
// charts keep priority. Reports to `gate` once before `onEnded` so anything
// triggered by `onEnded` sees the updated pause state, aborts in-flight peers
// and stops the rest of the batch immediately on a 429/503 refusal, and
// re-checks the shared gate before opening any subsequent URL.
function sendBatch(urls, options, callbacks) {
  var opts = options || {}
  var cbs = callbacks || {}
  var gate = opts.gate || null
  var after = opts.after || defaultAfter
  var streaming = !!opts.streaming
  var concurrency = opts.concurrency > 0 ? Math.min(DEFAULT_CONCURRENCY, Math.floor(opts.concurrency)) : DEFAULT_CONCURRENCY
  var list = Array.isArray(urls) ? urls.slice(0, MOST_URLS) : []
  var caps = Array.isArray(opts.caps) ? opts.caps : null
  var sentUnder = gate ? gate.pauses() : 0
  var got = []
  var nextIndex = 0
  var inFlight = []
  var out = true
  var stopped = false
  var told = false
  var launching = false
  var cancelEnd = null

  function abortInFlight() {
    var running = inFlight
    inFlight = []
    for (var i = 0; i < running.length; i++) {
      running[i].done = true
      if (running[i].handle) running[i].handle.abort()
    }
  }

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
    abortInFlight()
    if (cancelEnd) {
      cancelEnd()
      cancelEnd = null
    }
    tell()
    var answers = got
    got = []
    answers.sort(function(a, b) { return a.index - b.index })
    if (cbs.onEnded) cbs.onEnded(answers, stopped)
  }

  function startOne(index) {
    var url = list[index]
    var reqOpts = {
      cap: caps && caps[index] > 0 ? caps[index] : opts.cap,
      timeoutMs: opts.timeoutMs,
      now: gate ? gate.now : opts.now,
      after: after,
      transport: opts.transport,
      userAgent: opts.userAgent
    }
    var slot = { handle: null, done: false }
    inFlight.push(slot)
    var handle = send(url, reqOpts, function(res) {
      if (slot.done || !out || stopped) return
      slot.done = true
      var pos = inFlight.indexOf(slot)
      if (pos >= 0) inFlight.splice(pos, 1)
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
        abortInFlight()
        tell()
        if (streaming && cbs.onAnswer) cbs.onAnswer(answer)
        finish()
        return
      }
      var allLanded = nextIndex >= list.length && inFlight.length === 0
      if (allLanded) tell()
      if (streaming && cbs.onAnswer) cbs.onAnswer(answer)
      if (!launching) launch()
    })
    if (!slot.done) slot.handle = handle
  }

  function launch() {
    if (launching || !out) return
    launching = true
    try {
      while (out && !stopped && inFlight.length < concurrency && nextIndex < list.length) {
        // Stop opening further URLs and abort in-flight peers when a concurrent
        // batch paused the shared gate (e.g. 429/503) or eligibility flipped off
        // (e.g. screen lock or last surface hidden), completing once cleanly.
        if ((nextIndex > 0 && gate && gate.state().paused) || (opts.mayAsk && !opts.mayAsk())) {
          stopped = true
          abortInFlight()
          break
        }
        startOne(nextIndex++)
      }
    } finally {
      launching = false
    }
    if (out && inFlight.length === 0 && (stopped || nextIndex >= list.length)) {
      if (nextIndex === 0) cancelEnd = after(0, finish)
      else finish()
    }
  }

  if (list.length === 0) {
    cancelEnd = after(0, finish)
  } else {
    launch()
  }

  return {
    isOut: function() { return out },
    stop: function() {
      if (!out || stopped) return
      stopped = true
      abortInFlight()
      cancelEnd = after(0, finish)
    }
  }
}


// ---- Host gate

// One host's gate, which every request to that host asks first: a budget, and
// a pause when the host stops answering or says no.
//
// Normal use never reaches the budget's edge. A run of quotes (`bulk`) leaves
// `reserve` for single requests, so a long list never starves a history, a
// search or a P/E. No answer at all pauses 2 s, doubling to 60, since nothing
// reached the server; a refusal (429, 503) pauses for Retry-After, else a
// minute, doubling with each refusal until the host answers again, and at
// most 30 minutes, so a hostile Retry-After can't silence Stonks for days.
// Each pause varies by ±20%, or by up to +20% for the host's own
// Retry-After, so installs don't all come back at once. After a pause one
// request goes alone, and only its answer reopens the host.
//
// A gate is { left, filledAt, pause, pausedUntil, silences, refusals,
// loneOut, warned, pauses }: the requests left in its budget and when that
// was last filled; why the host is paused ("" while it answers, "none" or
// "refused") and until when; how many times in a row no answer came, and
// how many refusals came since the host last answered, which set the next
// pause's length; whether the lone request after a pause is out; whether
// the budget has held a request back yet; and how many pauses have begun.
// Every rule here returns a new gate. `limits` is { capacity, perMinute,
// reserve }, and every time a second on the wall clock.

function openGate(capacity) {
  return { left: capacity, filledAt: 0, pause: "", pausedUntil: 0, silences: 0, refusals: 0, loneOut: false, warned: false, pauses: 0 }
}

function refilledGate(gate, limits, now) {
  var left = gate.filledAt > 0 ? Math.min(limits.capacity, gate.left + Math.max(0, now - gate.filledAt) * limits.perMinute / 60) : gate.left
  return Object.assign({}, gate, { left: left, filledAt: now })
}

// How many of `count` requests may go now: one alone once a pause has run
// out, and none while it lasts. `heldBack` is how many the budget kept back
// the first time it keeps any, for the gate to say so once.
function takenFromGate(gate, limits, count, bulk, now) {
  if (count <= 0) return { gate: gate, granted: 0, heldBack: 0 }
  var filled = refilledGate(gate, limits, now)
  if (filled.pause !== "") {
    if (filled.loneOut || now < filled.pausedUntil) return { gate: filled, granted: 0, heldBack: 0 }
    return { gate: Object.assign({}, filled, { loneOut: true, left: Math.max(0, filled.left - 1) }), granted: 1, heldBack: 0 }
  }
  var granted = Math.max(0, Math.min(count, Math.floor(filled.left - (bulk ? limits.reserve : 0))))
  var first = granted < count && !filled.warned
  var need = granted < count ? (bulk ? limits.reserve : 0) + 1 - (filled.left - granted) : 0
  var refillAt = need > 0 && limits.perMinute > 0 ? now + Math.max(1, Math.ceil(need * 60 / limits.perMinute)) : 0
  return {
    gate: Object.assign({}, filled, { left: filled.left - granted, warned: filled.warned || first }),
    granted: granted,
    heldBack: first ? count - granted : 0,
    refillAt: refillAt
  }
}

// For a request that can wait, such as a chart fetched ahead of a click:
// only while half the budget is left, so quotes and the charts on show always
// find it.
function gateHasSpare(gate, limits) {
  return gate.pause === "" && gate.left >= limits.capacity / 2
}

// The gate once a run's answers are in. `kinds` are as `Http.answerKind`
// names them, and `sentUnder` is the gate's `pauses` when the run was sent:
// answers to a run sent before the latest pause can only refuse, and whatever
// was let through before a pause, the lone request included, no longer speaks
// for the host. `spread` is a number from 0 to 1, which varies the pause.
// `reopened` says the host answers again.
function gateAfterAnswers(gate, kinds, retryAfter, sentUnder, now, spread) {
  var current = sentUnder === gate.pauses
  var heard = current ? Object.assign({}, gate, { loneOut: false }) : gate
  if (kinds.indexOf("refused") >= 0) {
    // The rest of the run that began this pause adds no refusal.
    if (!current && heard.pause === "refused") return { gate: heard, reopened: false }
    var refusals = heard.refusals + 1
    var asked = Math.min(retryAfter > 0 ? retryAfter : 60 * Math.pow(2, refusals - 1), 30 * 60)
    // The host's own wait is never cut short.
    var varied = asked * (retryAfter > 0 ? 1 + 0.2 * spread : 0.8 + 0.4 * spread)
    return { gate: pausedGate(Object.assign({}, heard, { refusals: refusals, silences: 0 }), "refused", varied, now), reopened: false }
  }
  if (!current || kinds.length === 0) return { gate: heard, reopened: false }
  if (kinds.some(function(k) { return k !== "none" }))
    return { gate: Object.assign({}, heard, { pause: "", silences: 0, refusals: 0 }), reopened: heard.pause !== "" }
  var silences = heard.silences + 1
  var waited = Math.min(2 * Math.pow(2, silences - 1), 60) * (0.8 + 0.4 * spread)
  return { gate: pausedGate(Object.assign({}, heard, { silences: silences }), "none", waited, now), reopened: false }
}

function pausedGate(gate, kind, seconds, now) {
  return Object.assign({}, gate, {
    pause: kind,
    pauses: gate.pauses + 1,
    loneOut: false,
    pausedUntil: now + Math.max(1, Math.round(seconds))
  })
}

// By r or RETRY: the network may be back, so a pause for no answer ends now.
// A refusal's holds: the host asked for fewer requests.
function gateRetriedNow(gate, now) {
  return gate.pause === "none" && !gate.loneOut && gate.pausedUntil > now ? Object.assign({}, gate, { pausedUntil: now }) : gate
}
