.pragma library
.import "Format.js" as Format
// HTTPS transport over bounded `curl -q -K -` batches (`Service.qml` +
// `Commands.curlFetch`). Redirects stay off (`-q` ignores `~/.curlrc`,
// `location` is never set, and `max-redirs = 0` + `proto = "=https"` hold),
// every URL is checked against the HTTPS host allowlist before dispatch,
// URLs and headers travel over stdin rather than `/proc/<pid>/cmdline`, and
// answers stream line by line under per-URL UTF-8 byte caps.

var USER_AGENT = "Mozilla/5.0 (Omarchy Stonks)"

// Curl writes this line after each answer; a JSON body never holds a newline
// followed by it, and every batch goes to one host.
var ANSWER_MARK = "@@stonks"

// Each cap is above the largest real answer, uncompressed: a day's chart up
// to 22 KB, a spark of 20 listings 90 KB, a history of 500 bars 60 KB,
// Robinhood's trades 56.3 KB a listing a day and 2.6 KB an hour, the
// once-a-day figures of 40 listings 40 KB, the rest a few KB.
var DAY_CAP = 64000
var SPARK_CAP = 400000
var FUNDAMENTALS_CAP = 64000
var SEARCH_CAP = 64000
var HISTORY_CAP = 256000
var MANIFEST_CAP = 16000
var HEADER_CAP = 16384
var MARK_ROOM = 1024

var MOST_URLS = 10
var MOST_OVERNIGHT_URLS = 4
var DEFAULT_TIMEOUT_MS = 10000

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

// Request headers and user-agent riding `curl -K -` stdin (never argv) reject
// quotes, backslashes, newlines, control characters, and non-ASCII bytes so no
// value can inject another curl config directive.
var SAFE_HEADER = /^[A-Za-z0-9-]+: [\x21\x23-\x5b\x5d-\x7e](?:[\x20-\x21\x23-\x5b\x5d-\x7e]*[\x21\x23-\x5b\x5d-\x7e])?$/
var SAFE_UA = /^[\x20-\x21\x23-\x5b\x5d-\x7e]{1,256}$/
var MOST_HEADERS = 4
var MOST_HEADER_BYTES = 4096

function capAt(caps, index, fallback) {
  var raw = caps && caps[index] > 0 ? caps[index] : (fallback > 0 ? fallback : DAY_CAP)
  return Math.max(1, Math.floor(raw))
}

// Builds a single-block `curl -q -K -` stdin config for one batch: `location`
// is omitted (with `max-redirs = 0` and `proto = "=https"` alongside) so curl
// never follows a 3xx redirect, all URLs share one kept-alive TLS/HTTP2 pool,
// and URLs and headers stay out of `/proc/<pid>/cmdline`.
function curlConfig(urls, caps, options) {
  if (!Array.isArray(urls) || urls.length === 0 || urls.length > MOST_URLS) return null
  var opts = options || {}
  var ua = opts.userAgent || USER_AGENT
  if (!SAFE_UA.test(ua)) return null
  var includeHeaders = !!opts.includeHeaders
  var headers = []
  if (opts.headers !== undefined) {
    if (!Array.isArray(opts.headers) || opts.headers.length > MOST_HEADERS) return null
    for (var h = 0; h < opts.headers.length; h++) {
      var hdr = opts.headers[h]
      if (typeof hdr !== "string" || hdr.length > MOST_HEADER_BYTES || !SAFE_HEADER.test(hdr)) return null
      headers.push(hdr)
    }
  }
  var timeoutMs = opts.timeoutMs > 0 ? opts.timeoutMs : DEFAULT_TIMEOUT_MS
  var timeoutSec = Math.max(1, Math.min(30, Math.ceil(timeoutMs / 1000)))
  var maxWireCap = 0
  var totalCap = 0
  var urlLines = []
  for (var i = 0; i < urls.length; i++) {
    if (!allowedUrl(urls[i])) return null
    var cap = capAt(caps, i, opts.cap)
    var wireCap = cap + (includeHeaders ? HEADER_CAP : 0)
    if (wireCap > maxWireCap) maxWireCap = wireCap
    totalCap += wireCap + MARK_ROOM
    urlLines.push('url = "' + urls[i] + '"')
  }
  var lines = [
    'proto = "=https"',
    "max-redirs = 0",
    "silent",
    "globoff",
    "compressed",
    "connect-timeout = 5",
    "max-time = " + timeoutSec,
    "max-filesize = " + maxWireCap,
    'user-agent = "' + ua + '"'
  ]
  if (includeHeaders) lines.push("include")
  for (var j = 0; j < headers.length; j++) lines.push('header = "' + headers[j] + '"')
  lines.push('write-out = "\\n' + ANSWER_MARK + ' %{urlnum} %{http_code} %{exitcode} %header{retry-after}\\n"')
  return { text: lines.concat(urlLines).join("\n") + "\n", totalCap: totalCap, urlCount: urls.length }
}

// none: no HTTP answer, as with no network or a timeout before a status.
// refused: the host wants fewer requests. missing: asking again won't help.
function answerKind(status, bad) {
  if (status === 429 || status === 503) return "refused"
  if (bad) return "bad"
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

var MARK_TAIL = /^(\d{1,2}) (\d{3}) (\d{1,3}) ?([^\r\n]*)$/

function parseMarkLine(line) {
  if (typeof line !== "string") return null
  var pos = 0
  while (pos < line.length && line.charCodeAt(pos) === 10) pos++
  if (line.indexOf(ANSWER_MARK + " ", pos) !== pos) return null
  var m = MARK_TAIL.exec(line.slice(pos + ANSWER_MARK.length + 1))
  if (!m) return null
  return {
    leading: pos,
    index: Number(m[1]),
    status: Number(m[2]),
    exit: Number(m[3]),
    retryHeader: m[4]
  }
}

// Streaming `\n`-line decoder for `curl -q -K -` stdout (`SplitParser`),
// enforcing each URL's own UTF-8 byte cap in memory as lines arrive so a
// compressed payload cannot accumulate past its transfer's cap.
function createCurlDecoder(count, caps, options, nowFn, onAnswer) {
  var opts = options || {}
  var includeHeaders = !!opts.includeHeaders
  var currentIndex = 0
  var seen = Object.create(null)
  var chunks = []
  var chunkBytes = 0
  var chunkOverflow = false

  function activeCap(idx) {
    return capAt(caps, idx, opts.cap) + (includeHeaders ? HEADER_CAP : 0)
  }

  return function readLine(line) {
    var m = parseMarkLine(line)
    if (!m) {
      if (chunkOverflow) return
      var added = Format.utf8Bytes(line) + (chunks.length > 0 ? 1 : 0)
      var limit = activeCap(currentIndex)
      if (chunkBytes + added > limit) {
        chunkOverflow = true
        chunks = []
        return
      }
      chunkBytes += added
      chunks.push(line)
      return
    }
    var idx = m.index
    var cap = activeCap(idx)
    var trailingBytes = chunks.length > 0 ? m.leading : Math.max(0, m.leading - 1)
    var overflow = chunkOverflow || (chunkBytes + trailingBytes > cap)
    var body = overflow ? ""
      : chunks.length > 0
        ? chunks.join("\n") + (m.leading > 0 ? "\n".repeat(m.leading) : "")
        : (m.leading > 1 ? "\n".repeat(m.leading - 1) : "")
    chunks = []
    chunkBytes = 0
    chunkOverflow = false
    currentIndex = idx + 1
    if (idx < 0 || idx >= count || seen[idx] === true) return
    seen[idx] = true
    var kind = answerKind(m.status, overflow || m.exit === 63 || (m.status !== 0 && m.exit !== 0))
    onAnswer({
      index: idx,
      status: m.status,
      kind: kind,
      body: kind === "bad" || kind === "refused" ? "" : body,
      retryAfter: retrySeconds(m.retryHeader, nowFn ? nowFn() : 0)
    })
  }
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

var _batchTransport = null

function setBatchTransport(runner) {
  _batchTransport = typeof runner === "function" ? runner : null
}

// Sends a batch of URLs over one `batchTransport` (`curl -q -K -` in
// `Service.qml`, or an injected line runner in tests). Reports to `gate` once
// before `onEnded`, stops immediately on a 429/503 refusal, and finishes
// cleanly (`halted = true`) when `mayAsk` turns false or another batch pauses
// `gate` mid-run.
function sendBatch(urls, options, callbacks) {
  var opts = options || {}
  var cbs = callbacks || {}
  var list = Array.isArray(urls) ? urls.slice(0, MOST_URLS) : []
  var batchRunner = _batchTransport || opts.batchTransport
  var gate = opts.gate || null
  var after = opts.after || defaultAfter
  var nowFn = gate ? gate.now : (opts.now || function() { return 0 })
  var streaming = !!opts.streaming
  var caps = Array.isArray(opts.caps) ? opts.caps : null
  var sentUnder = gate ? gate.pauses() : 0
  var got = []
  var out = true
  var stopped = false
  var refusedStop = false
  var told = false
  var handle = null
  var cancelEnd = null

  function tell(badConfig) {
    if (told) return
    told = true
    if (!gate) return
    var kinds = got.map(function(a) { return a.kind })
    if (kinds.length === 0 && !stopped && list.length > 0) kinds = [badConfig ? "bad" : "none"]
    var retryAfter = 0
    for (var i = 0; i < got.length; i++) if (got[i].retryAfter > retryAfter) retryAfter = got[i].retryAfter
    gate.report(kinds, retryAfter, sentUnder)
  }

  function finish(badConfig) {
    if (!out) return
    out = false
    if (cancelEnd) { cancelEnd(); cancelEnd = null }
    var h = handle
    handle = null
    if (h) h.stop()
    tell(!!badConfig)
    var answers = got
    got = []
    answers.sort(function(a, b) { return a.index - b.index })
    if (cbs.onEnded) cbs.onEnded(answers, stopped && !refusedStop)
  }

  if (list.length === 0 || (opts.mayAsk && !opts.mayAsk())) {
    stopped = list.length > 0
    cancelEnd = after(0, function() { finish(false) })
    return {
      isOut: function() { return out },
      stop: function() {
        if (!out) return
        stopped = true
        finish(false)
      }
    }
  }

  var cfg = curlConfig(list, caps, opts)
  if (!cfg) {
    for (var b = 0; b < list.length; b++)
      got.push({ index: b, status: 0, kind: "bad", body: "", retryAfter: 0 })
    cancelEnd = after(0, function() { finish(true) })
    return {
      isOut: function() { return out },
      stop: function() {
        if (!out) return
        stopped = true
        finish(true)
      }
    }
  }

  if (!batchRunner) {
    cancelEnd = after(0, function() { finish(false) })
    return {
      isOut: function() { return out },
      stop: function() {
        if (!out) return
        stopped = true
        finish(false)
      }
    }
  }

  var decode = createCurlDecoder(list.length, caps, opts, nowFn, function(answer) {
    if (!out || stopped) return
    got.push(answer)
    if (answer.kind === "refused") {
      stopped = true
      refusedStop = true
      tell(false)
      if (streaming && cbs.onAnswer) cbs.onAnswer(answer)
      finish(false)
      return
    }
    var mayContinue = !opts.mayAsk || opts.mayAsk()
    var peerPaused = got.length < list.length && gate && gate.state().paused
    if (!mayContinue || peerPaused) {
      stopped = true
      if (streaming && cbs.onAnswer) cbs.onAnswer(answer)
      finish(false)
      return
    }
    if (got.length >= list.length) tell(false)
    if (streaming && cbs.onAnswer) cbs.onAnswer(answer)
  })

  var h = batchRunner({
    urlCount: cfg.urlCount,
    totalCap: cfg.totalCap,
    stdin: cfg.text,
    onLine: function(line) {
      decode(line)
      return out && !stopped
    },
    onExit: function() { finish(false) }
  })
  if (!out) {
    if (h) h.stop()
  } else {
    handle = h
  }

  return {
    isOut: function() { return out },
    stop: function() {
      if (!out || stopped) return
      stopped = true
      if (handle) {
        var h = handle
        handle = null
        h.stop()
      }
      cancelEnd = after(0, function() { finish(false) })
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
