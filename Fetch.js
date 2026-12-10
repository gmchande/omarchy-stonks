.pragma library
.import "Commands.js" as Commands
// The one curl every feed runs, several URLs over one connection. Knows
// nothing of what it fetches.

var USER_AGENT = "Mozilla/5.0 (Omarchy Stonks)"

// Curl writes this line after each answer; a JSON body never holds a
// newline followed by it. Curl's status is 000 when nothing answered.
var ANSWER_MARK = "@@stonks"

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

function overnightCap(count, span) {
  return 16000 + (span === "hour" ? 8000 : 80000) * count
}

function instrumentsCap(count) {
  return 16000 + 8000 * count
}

// Curl's own line after each answer, as `-w` writes it, with room for a
// Retry-After header far longer than any host sends.
var MARK_ROOM = 1024

// Most URLs in one curl run, keeping worst-case timeout <= 105 s and aggregate
// stdout buffering to a few megabytes while letting a 154-stock watchlist load
// in a single run (1 chart + 8 spark = 9 URLs). Overnight day responses can
// reach 2 MB each, so OvernightFeed uses a tighter run cap.
var MOST_URLS = 10
var MOST_OVERNIGHT_URLS = 4

// Only strict https URLs without whitespace, quotes, backslashes, angle
// brackets or control characters ride `curl -K -`, so no URL can inject
// another config directive.
var SAFE_URL = /^https:\/\/[^\s\x22\\<>\x00-\x1f\x7f]+$/

// Request headers riding `curl -K -` stdin (never argv) reject quotes,
// backslashes, newlines, control characters, non-ASCII and whitespace-only
// values, so a server-supplied cookie cannot inject curl config directives.
var SAFE_HEADER = /^[A-Za-z0-9-]+: [\x21\x23-\x5b\x5d-\x7e](?:[\x20-\x21\x23-\x5b\x5d-\x7e]*[\x21\x23-\x5b\x5d-\x7e])?$/
var MOST_HEADERS = 4
var MOST_HEADER_BYTES = 4096

function curlConfig(urls, options) {
  if (!urls || urls.length === 0 || urls.length > MOST_URLS) return null
  var lines = []
  if (options && options.includeHeaders) lines.push("include")
  if (options && options.headers !== undefined) {
    if (!Array.isArray(options.headers) || options.headers.length > MOST_HEADERS) return null
    for (var h = 0; h < options.headers.length; h++) {
      var hdr = options.headers[h]
      if (typeof hdr !== "string" || hdr.length > MOST_HEADER_BYTES || !SAFE_HEADER.test(hdr)) return null
      lines.push('header = "' + hdr + '"')
    }
  }
  for (var i = 0; i < urls.length; i++) {
    if (typeof urls[i] !== "string" || !SAFE_URL.test(urls[i])) return null
    lines.push('url = "' + urls[i] + '"')
  }
  return lines.join("\n") + "\n"
}

// `--max-time` is per URL, so no URL holds a run more than 10 s, and the
// URLs go one after another: `timeout` ends the whole run 5 s after the
// last could, curl and all, and so does a stop. Curl stops an answer past
// `maxBytes`, and head hands on what it writes, as it comes, up to that for
// every URL, so the cap holds where curl's output is made too. Unbuffered,
// since a head that held its output would hold each answer until the next.
// URLs ride stdin (`-K -`) rather than argv so symbols and search words stay
// out of `/proc/<pid>/cmdline`.
function curlCommand(urls, maxBytes) {
  return Commands.bounded(10 * Math.min(urls.length, MOST_URLS) + 5, ["sh", "-c",
    "curl \"$@\" | exec stdbuf -o0 head -c " + Math.min(urls.length, MOST_URLS) * (maxBytes + MARK_ROOM), "sh",
    "-q", "--proto", "=https", "-sS", "-g", "--compressed", "--max-filesize", String(maxBytes), "--connect-timeout", "5", "--max-time", "10", "-A", USER_AGENT,
    "-w", "\\n" + ANSWER_MARK + " %{urlnum} %{http_code} %{exitcode} %header{retry-after}\\n", "-K", "-"])
}

// none: no HTTP answer, as with no network or a timeout before the status.
// refused: the host wants fewer requests. missing: asking again won't help.
function answerKind(status, exit) {
  if (status === 0) return "none"
  if (status === 429 || status === 503) return "refused"
  if (exit !== 0 || status >= 500) return "bad"
  if (status >= 400) return "missing"
  return status === 200 ? "ok" : "bad"
}

// Matches one curl `-w` line emitted by SplitParser (`\n`-split), including
// any leading `\n`s SplitParser folds from adjacent blank lines. The exit code
// is curl's, at most three digits: unbounded, a line starting like a mark and
// running on in digits has the pattern try every split of them.
var MARK_LINE = new RegExp("^(\\n*)" + ANSWER_MARK + " (\\d+) (\\d{3}) (\\d{1,3}) ?([^\\n]*)$")

function parseMarkLine(line) {
  var match = MARK_LINE.exec(line)
  if (!match) return null
  return {
    leading: match[1].length,
    index: Number(match[2]),
    status: Number(match[3]),
    exit: Number(match[4]),
    retryHeader: match[5]
  }
}

function makeAnswer(body, mark, now, end) {
  var out = {
    index: mark.index,
    status: mark.status,
    kind: answerKind(mark.status, mark.exit),
    body: body,
    retryAfter: retrySeconds(mark.retryHeader, now)
  }
  if (end !== undefined) out.end = end
  return out
}

// `now`, in seconds, turns a Retry-After given as a date into seconds.
function answers(text, from, now) {
  var out = []
  var pattern = new RegExp("\\n" + ANSWER_MARK + " (\\d+) (\\d{3}) (\\d{1,3}) ?([^\\n]*)\\n", "g")
  from = from || 0
  pattern.lastIndex = from
  var match
  while ((match = pattern.exec(text)) !== null) {
    out.push(makeAnswer(text.slice(from, match.index), {
      index: Number(match[1]),
      status: Number(match[2]),
      exit: Number(match[3]),
      retryHeader: match[4]
    }, now, pattern.lastIndex))
    from = pattern.lastIndex
  }
  return out
}

// A Retry-After's seconds: a count, or a date in the one form HTTP lets a
// host send (RFC 9110), never less than none. Anything else is none.
function retrySeconds(header, now) {
  if (/^\s*\d+\s*$/.test(header)) return Number(header)
  if (!/^\s*[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT\s*$/.test(header)) return 0
  var at = Date.parse(header.trim()) / 1000
  return at === at ? Math.max(0, at - now) : 0
}
