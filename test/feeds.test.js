import { test, expect, describe } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { load } from "./load.js"
import { requestUrl } from "./request-url.js"

const Http = load("Http.js")
const DataEngine = load("DataEngine.js")
const Overnight = load("Overnight.js")

// Controllable fake clock + timer queue so feed controllers run deterministically
// in milliseconds without wall-clock sleeps.
function makeClock(startSec = 1790000000) {
  let ms = startSec * 1000
  let nextId = 1
  const timers = []
  return {
    now: () => Math.floor(ms / 1000),
    nowMs: () => ms,
    after: (delay, fn) => {
      const entry = { id: nextId++, at: ms + Math.max(0, delay), fn, cancelled: false }
      timers.push(entry)
      return () => { entry.cancelled = true }
    },
    advance(deltaMs) {
      const target = ms + deltaMs
      for (;;) {
        let next = null
        for (const t of timers) {
          if (!t.cancelled && t.at <= target && (!next || t.at < next.at || (t.at === next.at && t.id < next.id))) next = t
        }
        if (!next) break
        next.cancelled = true
        ms = next.at
        next.fn()
      }
      ms = target
    },
    flush(maxSteps = 200) {
      for (let i = 0; i < maxSteps; i++) {
        let next = null
        for (const t of timers) {
          if (!t.cancelled && (!next || t.at < next.at || (t.at === next.at && t.id < next.id))) next = t
        }
        if (!next) return
        next.cancelled = true
        ms = next.at
        next.fn()
      }
    }
  }
}

// Controllable mock `batchTransport` runner exercising the real shipping
// `Http.sendBatch` (`curlConfig` + `createCurlDecoder`) sequentially per URL,
// matching `curl -q -K -` + `SplitParser`.
function makeBatchTransport(handler) {
  const created = []
  const batches = []
  const runner = spec => {
    const urls = []
    const reqHeaders = {}
    let includeHeaders = false
    let maxFilesize = 0
    let maxTimeSec = 10
    for (const line of String(spec.stdin || "").split("\n")) {
      if (line === "include") includeHeaders = true
      else if (line.startsWith('url = "')) urls.push(line.slice(7, -1))
      else if (line.startsWith('user-agent = "')) reqHeaders["User-Agent"] = line.slice(14, -1)
      else if (line.startsWith('header = "')) {
        const raw = line.slice(10, -1), sep = raw.indexOf(": ")
        if (sep > 0) reqHeaders[raw.slice(0, sep)] = raw.slice(sep + 2)
      } else if (line.startsWith("max-filesize = ")) maxFilesize = Number(line.slice(15)) || 0
      else if (line.startsWith("max-time = ")) maxTimeSec = Number(line.slice(11)) || 10
    }
    let stopped = false
    let idx = 0
    let active = null
    const batchRec = { spec, urls, reqHeaders, includeHeaders, maxFilesize, maxTimeSec, get stopped() { return stopped } }
    batches.push(batchRec)

    function next() {
      if (stopped) return
      if (idx >= urls.length) {
        if (spec.onExit) spec.onExit()
        return
      }
      const i = idx++
      const req = {
        url: urls[i],
        index: i,
        reqHeaders,
        includeHeaders,
        maxFilesize,
        maxTimeSec,
        aborted: false,
        settled: false,
        emit(_state, props = {}) {
          if (stopped || this.aborted || this.settled) return
          this.settled = true
          active = null
          const status = Number(props.status) || 0
          const exitCode = props.exitCode !== undefined ? props.exitCode : (status === 0 ? 28 : 0)
          const hdrs = props.headers || {}
          let retryAfter = ""
          let headBlock = ""
          if (status > 0) {
            const hLines = ["HTTP/2 " + status]
            for (const [k, v] of Object.entries(hdrs)) {
              if (k.toLowerCase() === "retry-after") retryAfter = String(v)
              hLines.push(k + ": " + v)
            }
            if (includeHeaders) headBlock = hLines.join("\r\n") + "\r\n\r\n"
          }
          const raw = headBlock + String(props.responseText || "")
            + "\n@@stonks " + i + " " + String(status + 1000).slice(1) + " " + exitCode + " " + retryAfter
          for (const line of raw.split("\n")) {
            if (stopped) break
            if (spec.onLine && spec.onLine(line) === false) {
              stopped = true
              break
            }
          }
          if (!stopped) next()
        }
      }
      active = req
      created.push(req)
      handler(req, req.url)
    }

    next()
    return {
      stop() {
        if (stopped) return
        stopped = true
        if (active && !active.settled) active.aborted = true
        active = null
      }
    }
  }
  runner.created = created
  runner.batches = batches
  return runner
}

function chartPayload(symbol, price = 200, prev = 195) {
  const t0 = 1790000000
  return JSON.stringify({
    chart: {
      result: [{
        meta: {
          symbol,
          shortName: symbol + " Corp",
          instrumentType: "EQUITY",
          exchangeName: "NMS",
          currency: "USD",
          priceHint: 2,
          regularMarketPrice: price,
          regularMarketTime: t0 + 300,
          chartPreviousClose: prev,
          currentTradingPeriod: { regular: { start: t0, end: t0 + 23400 } }
        },
        timestamp: [t0, t0 + 300],
        indicators: { quote: [{ open: [prev, price], close: [prev, price], high: [price, price], low: [prev, prev], volume: [100, 100] }] }
      }]
    }
  })
}

function sparkPayload(symbols) {
  const t0 = 1790000000
  return JSON.stringify({
    spark: {
      result: symbols.map((symbol, i) => ({
        symbol,
        response: [{
          meta: {
            symbol,
            shortName: symbol + " Corp",
            instrumentType: "EQUITY",
            exchangeName: "NMS",
            currency: "USD",
            priceHint: 2,
            regularMarketPrice: 100 + i,
            regularMarketTime: t0 + 300,
            chartPreviousClose: 100,
            currentTradingPeriod: { regular: { start: t0, end: t0 + 23400 } }
          },
          timestamp: [t0, t0 + 300],
          indicators: { quote: [{ close: [100, 100 + i] }] }
        }]
      }))
    }
  })
}

describe("Http.js transport security and bounds", () => {
  test("strict HTTPS host allowlist accepts only the 5 public endpoints and rejects everything else", () => {
    for (const ok of [
      "https://query1.finance.yahoo.com/v8/finance/chart/AAPL?range=1d&interval=5m&includePrePost=true",
      "https://QUERY2.FINANCE.YAHOO.COM/v1/finance/search?q=AAPL&quotesCount=10&newsCount=0",
      "https://fc.yahoo.com",
      "https://api.robinhood.com/instruments/?symbols=AAPL",
      "https://raw.githubusercontent.com/gmchande/omarchy-stonks/main/manifest.json"
    ]) expect(Http.allowedUrl(ok), ok).toBe(true)

    for (const bad of [
      "",
      "http://query1.finance.yahoo.com/v8/finance/chart/AAPL",
      "https://bonfire.robinhood.com/test",
      "https://evil.test/v8/finance/chart/AAPL",
      "https://query1.finance.yahoo.com.evil.test/",
      "https://user:pass@query1.finance.yahoo.com/",
      "https://query1.finance.yahoo.com:443/v8/finance/chart/AAPL",
      "https://query1.finance.yahoo.com/v8/finance/chart/AA PL",
      'https://query1.finance.yahoo.com/v8/finance/chart/AAPL"',
      "https://query1.finance.yahoo.com/v8/finance/chart/AAPL\nX-Injected: 1",
      "https://query1.finance.yahoo.com/v8/finance/chart/<AAPL>",
      "https://query1.finance.yahoo.com/" + "a".repeat(4100)
    ]) expect(Http.allowedUrl(bad), bad).toBe(false)

    const clock = makeClock()
    const batchTransport = makeBatchTransport(() => { throw new Error("must not spawn curl on disallowed URL") })
    let got = null
    Http.sendBatch(["https://evil.test/steal"], { after: clock.after, batchTransport }, { onEnded: res => { got = res } })
    clock.flush()
    expect(batchTransport.created.length).toBe(0)
    expect(got).toEqual([{ index: 0, status: 0, kind: "bad", body: "", retryAfter: 0 }])
  })

  test("builds one-block curlConfig without location or next and rejects header/user-agent directive injection", () => {
    const cfg = Http.curlConfig([
      "https://query1.finance.yahoo.com/v8/finance/chart/AAPL",
      "https://query1.finance.yahoo.com/v7/finance/spark?symbols=MSFT"
    ], [Http.DAY_CAP, Http.SPARK_CAP], {
      headers: ["Cookie: A3=abc123"],
      timeoutMs: 10000
    })
    expect(cfg).not.toBeNull()
    expect(cfg.urlCount).toBe(2)
    expect(cfg.text).toContain('proto = "=https"\n')
    expect(cfg.text).toContain("max-redirs = 0\n")
    expect(cfg.text).toContain("max-filesize = " + Http.SPARK_CAP + "\n")
    expect(cfg.text).toContain('header = "Cookie: A3=abc123"\n')
    expect(cfg.text).toContain('write-out = "\\n@@stonks %{urlnum} %{http_code} %{exitcode} %header{retry-after}\\n"\n')
    expect(cfg.text).not.toContain("\nnext\n")
    expect(cfg.text).not.toContain("location")

    // Reject header / user-agent / URL injection attempts.
    expect(Http.curlConfig(["https://evil.example/a"], null, {})).toBeNull()
    expect(Http.curlConfig(["https://query1.finance.yahoo.com/a"], null, { headers: ['Cookie: a"\nlocation\n'] })).toBeNull()
    expect(Http.curlConfig(["https://query1.finance.yahoo.com/a"], null, { headers: ["Cookie: a\\b"] })).toBeNull()
    expect(Http.curlConfig(["https://query1.finance.yahoo.com/a"], null, { userAgent: 'Bad"\nlocation' })).toBeNull()
  })

  test("decodes exact bodies across 9 framing cases, enforces per-URL UTF-8 byte caps, and rejects redirect statuses", () => {
    const cases = [
      '{"a":1}',
      '{"a":1}\n',
      '{"a":1}\n\n',
      "",
      "\n",
      'line1\n\nline3',
      'HTTP/2 200\r\nSet-Cookie: A3=ok\r\n\r\n{"utf8":"€€"}',
      '{"spoof_inline":"@@stonks 1 429 0 999"}',
      "trailing spaces   "
    ]
    for (const fold of [false, true]) {
      const got = []
      const decode = Http.createCurlDecoder(cases.length, null, { cap: 4096 }, () => 0, a => got.push(a))
      const full = cases.map((body, i) => body + `\n@@stonks ${i} 200 0 \n`).join("")
      const pieces = fold
        ? full.slice(0, -1).replace(/\n+(?=@@stonks )/g, m => "\x00" + m.slice(1)).split(/\n|\x00/)
        : full.slice(0, -1).split("\n")
      for (const line of pieces) decode(line)
      expect(got.map(a => a.body)).toEqual(cases)
    }

    // Per-URL UTF-8 byte cap ("€€" = 6 UTF-8 bytes > cap 4) drops URL 0 and still reads URL 1.
    const clock = makeClock()
    let capped = null
    Http.sendBatch([
      "https://query1.finance.yahoo.com/v8/finance/chart/AAPL",
      "https://query1.finance.yahoo.com/v8/finance/chart/MSFT"
    ], {
      caps: [4, 64],
      after: clock.after,
      batchTransport: makeBatchTransport((req, url) => {
        req.emit(4, { status: 200, responseText: url.includes("AAPL") ? "€€" : '{"ok":true}' })
      })
    }, { onEnded: res => { capped = res } })
    expect(capped.map(a => [a.kind, a.body])).toEqual([["bad", ""], ["ok", '{"ok":true}']])

    // Any 3xx response (curl without location) is rejected as kind: "bad" with empty body.
    for (const code of [301, 302, 303, 307, 308]) {
      let redir = null
      Http.sendBatch(["https://query1.finance.yahoo.com/v8/finance/chart/AAPL"], {
        after: clock.after,
        batchTransport: makeBatchTransport(req => req.emit(4, { status: code, responseText: "Moved" }))
      }, { onEnded: res => { redir = res[0] } })
      expect([code, redir.kind, redir.body]).toEqual([code, "bad", ""])
    }
  })

  test("stops active batch on explicit stop() and never hangs fundamentals or a paused gate when mayAsk turns false mid-flight", () => {
    const clock = makeClock()
    let cancelled = null, endedGot = null, endedHalted = null
    const handle = Http.sendBatch(["https://query1.finance.yahoo.com/v8/finance/chart/AAPL"], {
      after: clock.after,
      batchTransport: makeBatchTransport(req => { cancelled = req })
    }, { onEnded: (got, halted) => { endedGot = got; endedHalted = halted } })
    handle.stop()
    expect(cancelled.aborted).toBe(true)
    clock.flush()
    expect([handle.isOut(), endedHalted, endedGot]).toEqual([false, true, []])

    // Closing the panel while fc.yahoo.com cookie is in flight must finish
    // the batch cleanly so reopening still loads MKT CAP / P/E.
    let open = true
    const pending = []
    const host = {
      now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0,
      batchTransport: makeBatchTransport((req, url) => { pending.push({ req, url }) })
    }
    const engine = DataEngine.createEngine({
      host,
      mayAskFundamentals: () => open
    })
    engine.setFundamentalsWanted(["AAPL"], ["AAPL"])
    expect(pending.length).toBe(1)
    expect(pending[0].url).toBe("https://fc.yahoo.com")

    // Panel closes BEFORE cookie answer lands.
    open = false
    pending.shift().req.emit(4, {
      status: 404,
      responseText: "404",
      headers: { "Set-Cookie": "A3=cookie-1; Path=/" }
    })
    clock.flush()
    expect(pending.length).toBe(0)

    // Reopen panel 60s later: fundamentals runner must NOT be hung!
    clock.advance(60000)
    open = true
    engine.sendWaiting()
    while (pending.length > 0) {
      const { req, url } = pending.shift()
      if (url === "https://fc.yahoo.com") req.emit(4, { status: 404, responseText: "404", headers: { "Set-Cookie": "A3=cookie-1; Path=/" } })
      else if (url.includes("/getcrumb")) req.emit(4, { status: 200, responseText: "crumb-1" })
      else req.emit(4, { status: 200, responseText: JSON.stringify({ quoteResponse: { result: [{ symbol: "AAPL", quoteType: "EQUITY", currency: "USD", regularMarketPrice: 200, marketCap: 3e12, trailingPE: 28 }], error: null } }) })
    }
    clock.flush()
    expect(engine.snapshot().fundamentals.AAPL?.status).toBe("ok")
    engine.destroy()
  })

  test("sendBatch streams answers in order, stops immediately on 429/503, and updates the gate before onEnded", () => {
    const clock = makeClock()
    const gate = DataEngine.createGate({ hostName: "Yahoo", host: { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0 } })
    const sentUrls = []
    const streamed = []
    let pausedAtOnEnded = null
    let haltedAtOnEnded = null
    const batchTransport = makeBatchTransport((xhr, url) => {
      sentUrls.push(url)
      if (sentUrls.length === 1) {
        xhr.emit(4, { status: 200, responseText: '{"n":1}' })
      } else if (sentUrls.length === 2) {
        xhr.emit(4, { status: 429, responseText: "Too Many Requests", headers: { "Retry-After": "45" } })
      } else {
        throw new Error("must stop after 429 refusal")
      }
    })
    Http.sendBatch([
      "https://query1.finance.yahoo.com/v8/finance/chart/AAPL",
      "https://query1.finance.yahoo.com/v8/finance/chart/MSFT",
      "https://query1.finance.yahoo.com/v8/finance/chart/NVDA"
    ], { gate, after: clock.after, batchTransport, streaming: true }, {
      onAnswer: a => streamed.push([a.index, a.kind, a.retryAfter]),
      onEnded: (_got, halted) => { pausedAtOnEnded = gate.state().pause; haltedAtOnEnded = halted }
    })
    expect(sentUrls.length).toBe(2)
    expect(streamed).toEqual([[0, "ok", 0], [1, "refused", 45]])
    expect(pausedAtOnEnded).toBe("refused")
    expect(haltedAtOnEnded).toBe(false)
    expect(gate.state().pausedUntil).toBeGreaterThanOrEqual(clock.now() + 45)
  })

  test("preserves 429/503 refusals across exit 63 / cap overflow, stops concurrent batches on shared pause, and enforces per-URL caps", () => {
    const clock = makeClock()
    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0 }

    // 1. 503 with non-zero curl exit (e.g. 28 timeout or 63 max-filesize) + Retry-After: 120 preserves refusal and skips URL 2.
    const gate1 = DataEngine.createGate({ hostName: "Yahoo", host })
    const sent1 = []
    Http.sendBatch([
      "https://query1.finance.yahoo.com/v8/finance/chart/AAPL",
      "https://query1.finance.yahoo.com/v8/finance/chart/MSFT"
    ], {
      gate: gate1, cap: 4, after: clock.after,
      batchTransport: makeBatchTransport((xhr, url) => {
        sent1.push(url)
        xhr.emit(4, { status: 503, exitCode: 28, headers: { "Retry-After": "120" } })
      })
    }, {})
    expect(sent1.length).toBe(1)
    expect(gate1.state().pause).toBe("refused")
    expect(gate1.state().pausedUntil).toBeGreaterThanOrEqual(clock.now() + 120)

    // 2. 429 with body > cap -> preserves refusal and skips URL 2.
    const gate2 = DataEngine.createGate({ hostName: "Yahoo", host })
    const sent2 = []
    Http.sendBatch([
      "https://query1.finance.yahoo.com/v8/finance/chart/AAPL",
      "https://query1.finance.yahoo.com/v8/finance/chart/MSFT"
    ], {
      gate: gate2, cap: 4, after: clock.after,
      batchTransport: makeBatchTransport((xhr, url) => {
        sent2.push(url)
        xhr.emit(4, { status: 429, responseText: "12345" })
      })
    }, {})
    expect(sent2.length).toBe(1)
    expect(gate2.state().pause).toBe("refused")

    // 3. Concurrent batch B hits 429 while batch A's URL 1 is out -> batch A stops after URL 1 and skips URL 2.
    const gate3 = DataEngine.createGate({ hostName: "Yahoo", host })
    const reqs3 = []
    const t3 = makeBatchTransport(req => { reqs3.push(req) })
    let endedA = 0
    const batchA = Http.sendBatch([
      "https://query1.finance.yahoo.com/v8/finance/chart/AAPL",
      "https://query1.finance.yahoo.com/v8/finance/chart/MSFT"
    ], { gate: gate3, after: clock.after, batchTransport: t3 }, { onEnded: () => { endedA++ } })
    Http.sendBatch([
      "https://query1.finance.yahoo.com/v8/finance/chart/NVDA"
    ], { gate: gate3, after: clock.after, batchTransport: t3 }, {})
    expect(reqs3.length).toBe(2)
    reqs3[1].emit(4, { status: 429, responseText: "Too Many Requests" })
    reqs3[0].emit(4, { status: 200, responseText: "{}" })
    expect([reqs3.length, gate3.state().pause, endedA, batchA.isOut()]).toEqual([2, "refused", 1, false])

    // 4. Per-URL caps array rejects a 64001-byte chart while accepting a larger spark in the same batch.
    let mixedRes = null
    Http.sendBatch([
      "https://query1.finance.yahoo.com/v8/finance/chart/AAPL",
      "https://query1.finance.yahoo.com/v7/finance/spark?symbols=MSFT"
    ], {
      caps: [Http.DAY_CAP, Http.SPARK_CAP], after: clock.after,
      batchTransport: makeBatchTransport((xhr, url) => {
        const len = url.includes("/chart/") ? Http.DAY_CAP + 1 : Http.DAY_CAP + 500
        xhr.emit(4, { status: 200, responseText: "a".repeat(len) })
      })
    }, { onEnded: got => { mixedRes = got } })
    expect(mixedRes.map(a => a.kind)).toEqual(["bad", "ok"])
  })
})

describe("DataEngine.js unified store and runners", () => {
  test("gate.clearOffline clears offline ('none') pauses on network wake without ever overriding 429/503 refusals", () => {
    const clock = makeClock()
    const reopened = []
    const gate = DataEngine.createGate({
      hostName: "Yahoo",
      host: { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0 },
      onChange: (_snap, didReopen) => { if (didReopen) reopened.push(true) }
    })
    gate.report(["none"], 0, gate.pauses())
    gate.report(["none"], 0, gate.pauses())
    expect(gate.state().pause).toBe("none")
    expect(gate.clearOffline()).toBe(true)
    expect(gate.state().pause).toBe("")
    expect(reopened.length).toBe(1)

    gate.report(["refused"], 60, gate.pauses())
    expect(gate.state().pause).toBe("refused")
    expect(gate.clearOffline()).toBe(false)
    expect(gate.state().pause).toBe("refused")
  })

  test("batches chart + spark with valid URLs, chunks landing, and retries transient failures", () => {
    const clock = makeClock()
    const urls = []
    let failMsftOnce = true
    const batchTransport = makeBatchTransport((xhr, url) => {
      requestUrl(url)
      urls.push(url)
      if (url.includes("/chart/AAPL")) {
        xhr.emit(4, { status: 200, responseText: chartPayload("AAPL", 210, 200) })
      } else if (url.includes("/spark")) {
        if (failMsftOnce) {
          failMsftOnce = false
          xhr.emit(4, { status: 502, responseText: "Bad Gateway" })
        } else {
          xhr.emit(4, { status: 200, responseText: sparkPayload(["MSFT", "NVDA"]) })
        }
      } else if (url.includes("/chart/MSFT")) {
        xhr.emit(4, { status: 200, responseText: chartPayload("MSFT", 400, 395) })
      } else {
        xhr.emit(4, { status: 404, responseText: "" })
      }
    })
    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, batchTransport }
    const engine = DataEngine.createEngine({ host, retryAfter: 500 })
    engine.setFeatured("AAPL")
    engine.setCharted(["AAPL"])
    engine.setSymbols(["AAPL", "MSFT", "NVDA"])
    engine.setWatched(["AAPL", "MSFT", "NVDA"])
    engine.setReady(true)
    clock.flush()
    expect(urls.some(u => u.includes("/v8/finance/chart/AAPL"))).toBe(true)
    expect(urls.some(u => u.includes("/v7/finance/spark"))).toBe(true)
    const snap = engine.snapshot()
    expect(snap.quotes.AAPL.price).toBe(210)
    expect(snap.quotes.MSFT.price).toBe(100)
    expect(snap.quotes.NVDA.price).toBe(101)
    expect(snap.quotesBusy).toBe(false)
    engine.destroy()
  })

  test("automatically retries a malformed spark payload and still marks validly omitted symbols missing", () => {
    const clock = makeClock()
    let malformedOnce = true
    const urls = []
    const batchTransport = makeBatchTransport((xhr, url) => {
      requestUrl(url)
      urls.push(url)
      if (url.includes("/chart/AAPL")) {
        xhr.emit(4, { status: 200, responseText: chartPayload("AAPL", 210, 200) })
      } else if (url.includes("/spark")) {
        if (malformedOnce) {
          malformedOnce = false
          xhr.emit(4, { status: 200, responseText: '{"spark":{"result":[null]}}' })
        } else {
          xhr.emit(4, { status: 200, responseText: sparkPayload(["MSFT", "NVDA"]) })
        }
      } else {
        xhr.emit(4, { status: 404, responseText: "" })
      }
    })
    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, batchTransport }
    const engine = DataEngine.createEngine({ host, retryAfter: 500 })
    engine.setFeatured("AAPL")
    engine.setCharted(["AAPL"])
    engine.setSymbols(["AAPL", "MSFT", "NVDA", "ZZZZ"])
    engine.setWatched(["AAPL", "MSFT", "NVDA", "ZZZZ"])
    engine.setReady(true)
    clock.flush()
    const snap = engine.snapshot()
    expect(snap.quotes.AAPL.price).toBe(210)
    expect(snap.quotes.MSFT.price).toBe(100)
    expect(snap.quotes.NVDA.price).toBe(101)
    expect(snap.entries.ZZZZ.missing).toBe(true)
    expect(snap.quotesBusy).toBe(false)
    expect(urls.length).toBe(3)
    engine.destroy()
  })

  test("busts Yahoo spark edge cache on every refresh and never overwrites a newer quote with an older one", () => {
    const clock = makeClock()
    const t0 = 1790000000
    const sparkUrls = []
    const makeSpark = (sym, price, marketTime, bars) => JSON.stringify({
      spark: {
        result: [{
          symbol: sym,
          response: [{
            meta: {
              symbol: sym, shortName: sym + " Corp", instrumentType: "EQUITY",
              exchangeName: "LSE", currency: "GBp", priceHint: 2,
              regularMarketPrice: price, regularMarketTime: marketTime,
              chartPreviousClose: 3800,
              currentTradingPeriod: { regular: { start: t0, end: t0 + 23400 } }
            },
            timestamp: bars.map(b => b[0]),
            indicators: { quote: [{ close: bars.map(b => b[1]) }] }
          }]
        }]
      }
    })
    let step = 0
    const batchTransport = makeBatchTransport((xhr, url) => {
      requestUrl(url)
      if (url.includes("/chart/AAPL")) {
        xhr.emit(4, { status: 200, responseText: chartPayload("AAPL", 210, 200) })
      } else if (url.includes("/spark")) {
        sparkUrls.push(url)
        step++
        if (step === 1) xhr.emit(4, { status: 200, responseText: makeSpark("SHEL.L", 3837, t0 + 840, [[t0, 3810], [t0 + 600, 3837]]) })
        else if (step === 2) xhr.emit(4, { status: 200, responseText: makeSpark("SHEL.L", 3836.5, t0 + 600, [[t0, 3810], [t0 + 600, 3836.5]]) })
        else if (step === 3) xhr.emit(4, { status: 200, responseText: makeSpark("SHEL.L", 3837, t0 + 840, [[t0, 3810], [t0 + 600, 3837], [t0 + 900, 3840]]) })
        else if (step === 4) xhr.emit(4, { status: 200, responseText: makeSpark("SHEL.L", 3837, t0 + 840, [[t0, 3810], [t0 + 600, 3837]]) })
        else xhr.emit(4, { status: 200, responseText: makeSpark("SHEL.L", 3845, t0 + 1200, [[t0, 3810], [t0 + 600, 3837], [t0 + 900, 3840], [t0 + 1200, 3845]]) })
      } else {
        xhr.emit(4, { status: 404, responseText: "" })
      }
    })
    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, batchTransport }
    const engine = DataEngine.createEngine({ host, retryAfter: 500 })
    engine.setFeatured("AAPL")
    engine.setCharted(["AAPL"])
    engine.setSymbols(["AAPL", "SHEL.L", "NVDA"])
    engine.setWatched(["AAPL", "SHEL.L", "NVDA"])
    engine.setReady(true)
    clock.flush()
    const refresh = () => {
      clock.advance(60000)
      engine.askQuotes(["SHEL.L", "NVDA"], clock.now(), false)
      clock.flush()
    }
    expect(engine.snapshot().quotes["SHEL.L"].price).toBe(3837)
    expect(engine.snapshot().quotes["SHEL.L"].marketTime).toBe(t0 + 840)

    refresh()
    expect(engine.snapshot().quotes["SHEL.L"].price).toBe(3837)
    expect(engine.snapshot().quotes["SHEL.L"].marketTime).toBe(t0 + 840)

    refresh()
    expect(engine.snapshot().quotes["SHEL.L"].points.at(-1)).toEqual({ t: t0 + 900, p: 3840 })

    refresh()
    expect(engine.snapshot().quotes["SHEL.L"].points.at(-1)).toEqual({ t: t0 + 900, p: 3840 })

    refresh()
    expect(engine.snapshot().quotes["SHEL.L"].price).toBe(3845)
    expect(engine.snapshot().quotes["SHEL.L"].marketTime).toBe(t0 + 1200)

    const busts = sparkUrls.map(u => Number(new URL(u).searchParams.get("_")))
    expect(busts.length).toBe(5)
    for (let i = 1; i < busts.length; i++) expect(busts[i]).toBeGreaterThan(busts[i - 1])
    engine.destroy()
  })

  test("fundamentals fetches cookie -> crumb -> quote, reuses crumb, and refreshes once on 401/403", () => {
    const clock = makeClock()
    const log = []
    let staleOnce = true
    let crumbVersion = 1
    const batchTransport = makeBatchTransport((xhr, url) => {
      requestUrl(url)
      if (url === "https://fc.yahoo.com") {
        log.push("cookie")
        xhr.emit(4, { status: 404, responseText: "<html>404</html>", headers: { "Set-Cookie": "A3=cookie-" + crumbVersion + "; Path=/" } })
      } else if (url.includes("/v1/test/getcrumb")) {
        log.push("crumb:" + crumbVersion)
        xhr.emit(4, { status: 200, responseText: "crumb-" + crumbVersion })
      } else if (url.includes("/v7/finance/quote")) {
        const sym = /symbols=([^&]+)/.exec(url)[1]
        const crumb = /crumb=([^&]+)/.exec(url)[1]
        log.push("quote:" + sym + ":" + crumb)
        if (sym === "MSFT" && staleOnce) {
          staleOnce = false
          crumbVersion = 2
          xhr.emit(4, { status: 401, responseText: '{"finance":{"error":{"code":"Unauthorized"}}}' })
          return
        }
        xhr.emit(4, {
          status: 200,
          responseText: JSON.stringify({
            quoteResponse: { result: [{ symbol: sym, quoteType: "EQUITY", currency: "USD", regularMarketPrice: 200, marketCap: 3e12, trailingPE: 30 }], error: null }
          })
        })
      }
    })
    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, batchTransport }
    const engine = DataEngine.createEngine({ host })
    engine.setFundamentalsWanted(["AAPL"], ["AAPL"])
    clock.flush()
    expect(engine.snapshot().fundamentals.AAPL.status).toBe("ok")
    expect(engine.snapshot().fundamentals.AAPL.fundamentals.cap.value).toBe(3e12)
    expect(log).toEqual(["cookie", "crumb:1", "quote:AAPL:crumb-1"])

    engine.setFundamentalsWanted(["NVDA"], ["NVDA"])
    clock.flush()
    expect(engine.snapshot().fundamentals.NVDA.status).toBe("ok")
    expect(log).toEqual(["cookie", "crumb:1", "quote:AAPL:crumb-1", "quote:NVDA:crumb-1"])

    engine.setFundamentalsWanted(["MSFT"], ["MSFT"])
    clock.flush()
    expect(engine.snapshot().fundamentals.MSFT.status).toBe("ok")
    expect(engine.gates.yahoo.state().paused).toBe(false)
    expect(log).toEqual([
      "cookie", "crumb:1", "quote:AAPL:crumb-1",
      "quote:NVDA:crumb-1",
      "quote:MSFT:crumb-1", "cookie", "crumb:2", "quote:MSFT:crumb-2"
    ])
    engine.destroy()
  })

  // An engine whose once-a-day figures are asked of `answer(symbols)`, with
  // each request's symbols in `asked`.
  const figuresEngine = (clock, answer, more = {}) => {
    const asked = []
    const batchTransport = makeBatchTransport((xhr, url) => {
      requestUrl(url)
      if (url === "https://fc.yahoo.com") xhr.emit(4, { status: 404, responseText: "", headers: { "Set-Cookie": "A3=cookie-1; Path=/" } })
      else if (url.includes("/v1/test/getcrumb")) xhr.emit(4, { status: 200, responseText: "crumb-1" })
      else {
        const symbols = new URL(url).searchParams.get("symbols").split(",")
        asked.push(symbols)
        xhr.emit(4, answer(symbols))
      }
    })
    const engine = DataEngine.createEngine({ host: { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, batchTransport }, ...more })
    return { engine, asked, figures: () => engine.snapshot().fundamentals }
  }
  const figuresFor = (symbols, more) => ({ status: 200, responseText: JSON.stringify({ quoteResponse: { error: null,
    result: symbols.map(symbol => ({ symbol, quoteType: "EQUITY", currency: "USD", regularMarketPrice: 200, marketCap: 3e12, trailingPE: 30, ...more })) } }) })

  test("the figures of the rows in sight come in one request, the one on show first, and once a day", () => {
    const clock = makeClock()
    const { engine, asked, figures } = figuresEngine(clock, symbols => figuresFor(symbols.filter(s => s !== "GONE")))
    engine.setFundamentalsWanted(["AAPL", "MSFT", "GONE"], ["AAPL"])
    clock.flush()
    expect(asked).toEqual([["AAPL", "MSFT", "GONE"]])
    expect([figures().AAPL.fundamentals.cap.value, figures().MSFT.status]).toEqual([3e12, "ok"])
    // One Yahoo leaves out has none, which holds for the day too.
    expect(figures().GONE).toEqual({ status: "ok", fundamentals: null, checkedAt: clock.now() })
    engine.setFundamentalsWanted(["MSFT", "AAPL", "GONE"], ["MSFT"])
    clock.advance(23 * 3600 * 1000)
    engine.tickFundamentals()
    engine.setFundamentalsWanted(["MSFT", "AAPL", "GONE", "KO"], ["MSFT"])
    clock.flush()
    expect(asked.slice(1)).toEqual([["KO"]])
    clock.advance(3600 * 1000)
    engine.tickFundamentals()
    clock.flush()
    expect(asked.slice(2)).toEqual([["MSFT", "AAPL", "GONE"]])
    engine.destroy()

    // More than a screen's worth goes in bounded requests.
    const many = Array.from({ length: 90 }, (_, i) => "S" + i)
    const tall = figuresEngine(clock, symbols => figuresFor(symbols))
    tall.engine.setFundamentalsWanted(many, ["S0"])
    clock.flush()
    expect(tall.asked.map(symbols => symbols.length)).toEqual([40, 40, 10])
    expect(tall.asked.flat()).toEqual(many)
    tall.engine.destroy()
  })

  test("a failed batch keeps every figure it had, and a listing it took down is asked for again as it goes on show", () => {
    const clock = makeClock()
    let answer = symbols => figuresFor(symbols)
    const { engine, asked, figures } = figuresEngine(clock, symbols => answer(symbols))
    engine.setFundamentalsWanted(["AAPL", "MSFT"], ["AAPL"])
    clock.flush()
    clock.advance(25 * 3600 * 1000)
    answer = () => ({ status: 200, responseText: '{"quoteResponse":{"result":[],"error":null}}' })
    engine.setFundamentalsWanted(["AAPL", "MSFT", "KO"], ["AAPL"])
    clock.flush()
    expect(["AAPL", "MSFT", "KO"].map(s => [figures()[s].status, figures()[s].fundamentals?.cap.value])).toEqual([["failed", 3e12], ["failed", 3e12], ["failed", undefined]])
    // It isn't asked for over and over.
    const before = asked.length
    engine.tickFundamentals()
    clock.flush()
    expect(asked.length).toBe(before)
    // Clicked, KO alone is asked for, and waited for meanwhile.
    const waited = []
    answer = symbols => { waited.push(figures().KO); return figuresFor(symbols) }
    engine.setFundamentalsWanted(["KO", "AAPL", "MSFT"], ["KO"])
    clock.flush()
    expect([asked.at(-1), waited, figures().KO.status, figures().AAPL.fundamentals.cap.value]).toEqual([["KO"], [undefined], "ok", 3e12])
    // One listing sent broken leaves the rest of its answer good.
    clock.advance(25 * 3600 * 1000)
    answer = symbols => {
      const sent = JSON.parse(figuresFor(symbols).responseText)
      sent.quoteResponse.result.find(q => q.symbol === "MSFT").regularMarketPrice = 0
      return { status: 200, responseText: JSON.stringify(sent) }
    }
    engine.setFundamentalsWanted([], [])
    engine.setFundamentalsWanted(["AAPL", "MSFT"], ["AAPL"])
    clock.flush()
    expect([asked.at(-1), figures().AAPL.status, figures().MSFT.status, figures().MSFT.fundamentals.cap.value]).toEqual([["AAPL", "MSFT"], "ok", "failed", 3e12])
    // Left out, sent with no kind, or with one Stonks doesn't chart, a listing keeps the figures it had.
    for (const odd of [null, { quoteType: undefined }, { quoteType: "OPTION" }]) {
      clock.advance(25 * 3600 * 1000)
      answer = symbols => {
        const sent = JSON.parse(figuresFor(symbols).responseText), rows = sent.quoteResponse.result
        sent.quoteResponse.result = rows.flatMap(q => q.symbol !== "MSFT" ? [q] : odd ? [{ ...q, ...odd }] : [])
        return { status: 200, responseText: JSON.stringify(sent) }
      }
      engine.setFundamentalsWanted([], [])
      engine.setFundamentalsWanted(["AAPL", "MSFT"], ["AAPL"])
      clock.flush()
      expect([figures().AAPL.status, figures().MSFT.status, figures().MSFT.fundamentals?.cap.value]).toEqual(["ok", "failed", 3e12])
    }
    engine.destroy()
  })

  test("figures from a cache under a day old spare the request, and nothing is asked for while nothing is open", () => {
    const clock = makeClock()
    let open = false
    const { engine, asked, figures } = figuresEngine(clock, symbols => figuresFor(symbols), { mayAskFundamentals: () => open })
    const saved = (checkedAt, value) => ({ quote: { symbol: "X", price: 1, points: [] }, receivedAt: clock.now() - 60,
      fundamentals: { status: "ok", checkedAt, fundamentals: value === null ? null : { cap: { value } } } })
    engine.setSymbols(["AAPL", "MSFT", "KO"])
    engine.seed({ AAPL: saved(clock.now() - 3600, 1e12), MSFT: saved(clock.now() - 86400, 2e12), KO: saved(clock.now() - 60, null) })
    expect([figures().AAPL.fundamentals.cap.value, figures().MSFT, figures().KO.fundamentals]).toEqual([1e12, undefined, null])
    engine.setFundamentalsWanted(["AAPL", "MSFT", "KO"], ["AAPL"])
    clock.flush()
    expect(asked).toEqual([])
    open = true
    engine.sendWaiting()
    clock.flush()
    expect(asked).toEqual([["MSFT"]])
    engine.destroy()
  })

  test("Robinhood batching splits >75 symbols into valid <=75 batches and retries transient errors", () => {
    const clock = makeClock()
    const batchSizes = []
    let failFirst = true
    const batchTransport = makeBatchTransport((xhr, url) => {
      requestUrl(url)
      const syms = /symbols=([^&]+)/.exec(url)[1].split(",")
      batchSizes.push(syms.length)
      if (failFirst) {
        failFirst = false
        xhr.emit(4, { status: 502, responseText: "Bad Gateway" })
        return
      }
      xhr.emit(4, {
        status: 200,
        responseText: JSON.stringify({ results: syms.map(symbol => ({ symbol, last_non_reg_trade_price: "150.00", venue_last_non_reg_trade_time: "2026-10-08T05:00:00Z" })) })
      })
    })
    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, batchTransport }
    const engine = DataEngine.createEngine({ host, retryAfter: 500 })
    const syms = Array.from({ length: 80 }, (_, i) => "SYM" + i)
    engine.setOpen(true)
    engine.setWatched(syms)
    engine.fetchLastTrade(syms, clock.now())
    clock.flush()
    expect(batchSizes.every(n => n <= 75)).toBe(true)
    expect(batchSizes).toEqual([75, 5, 75])
    expect(Object.keys(engine.snapshot().lastTradeEntries).length).toBe(80)
    expect(engine.snapshot().lastTradeEntries.SYM0.status).toBe("ok")
    engine.destroy()
  })

  test("searchFeed debounces typing, caches answered queries (including 'constructor'), and aborts stale in-flight queries", () => {
    const clock = makeClock()
    const pending = []
    const asked = []
    const answers = []
    const batchTransport = makeBatchTransport((xhr, url) => {
      requestUrl(url)
      const q = new URL(url).searchParams.get("q")
      asked.push(q)
      pending.push({ xhr, q })
    })
    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, batchTransport }
    const gate = DataEngine.createGate({ hostName: "Yahoo", host })
    const sf = DataEngine.createSearchFeed({
      host, gate, debounceMs: 250,
      onAnswered: (q, found, why) => answers.push({ q, count: found ? found.results.length : -1, why: found ? "" : why })
    })
    sf.setActive(true)
    sf.setWanted("cons")
    sf.askSoon()
    clock.advance(100)
    expect(asked).toEqual([])
    sf.setWanted("constructor")
    sf.askSoon()
    clock.advance(250)
    expect(asked).toEqual(["constructor"])

    sf.setWanted("aapl")
    sf.ask()
    expect(pending[0].xhr.aborted).toBe(true)
    clock.advance(0)
    expect(asked).toEqual(["constructor", "aapl"])
    pending[1].xhr.emit(4, { status: 200, responseText: JSON.stringify({ quotes: [{ symbol: "AAPL", shortname: "Apple Inc.", quoteType: "EQUITY", exchDisp: "NASDAQ" }] }) })
    expect(answers[answers.length - 1]).toEqual({ q: "aapl", count: 1, why: "" })

    sf.setWanted("aapl")
    sf.askSoon()
    expect(asked).toEqual(["constructor", "aapl"])
    expect(answers.length).toBe(2)

    sf.askAgain()
    expect(asked).toEqual(["constructor", "aapl", "aapl"])
    sf.destroy()
  })

  test("release check stays silent at boot until ready, then fetches manifest and retries only when unanswered", () => {
    const clock = makeClock()
    const asked = []
    let offlineOnce = true
    const batchTransport = makeBatchTransport((xhr, url) => {
      requestUrl(url)
      asked.push(url)
      if (offlineOnce) {
        offlineOnce = false
        xhr.emit(4, { status: 0, responseText: "" })
      } else {
        xhr.emit(4, { status: 200, responseText: JSON.stringify({ version: "1.6.0" }) })
      }
    })
    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, batchTransport }
    const versions = []
    const engine = DataEngine.createEngine({ host, onReleaseChanged: v => versions.push(v) })

    engine.sendWaiting()
    expect(asked.length).toBe(0)

    engine.setReleaseReady(true)
    expect(asked.length).toBe(1)
    expect(engine.snapshot().releaseVersion).toBe("")

    engine.gates.github.clearOffline()
    engine.askReleaseAgain()
    expect(asked.length).toBe(2)
    expect(versions).toEqual(["1.6.0"])

    engine.askReleaseAgain()
    expect(asked.length).toBe(2)
    engine.destroy()
  })

  test("history and fundamentals emit waitingForBudget and resume once the budget refills", () => {
    const clock = makeClock()
    const sent = []
    const batchTransport = makeBatchTransport((xhr, url) => {
      sent.push(url)
      if (url.includes("/chart/")) {
        xhr.emit(4, { status: 200, responseText: chartPayload("MSFT", 400, 395) })
      } else if (url === "https://fc.yahoo.com") {
        xhr.emit(4, { status: 404, responseText: "", headers: { "Set-Cookie": "A3=cookie-1; Path=/" } })
      } else if (url.includes("/v1/test/getcrumb")) {
        xhr.emit(4, { status: 200, responseText: "crumb-1" })
      } else {
        xhr.emit(4, { status: 200, responseText: JSON.stringify({ quoteResponse: { result: [{ symbol: "MSFT", quoteType: "EQUITY", currency: "USD", regularMarketPrice: 400, marketCap: 3e12, trailingPE: 32 }], error: null } }) })
      }
    })
    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, batchTransport }

    const e1 = DataEngine.createEngine({ host, yahooCapacity: 1, yahooReserve: 0, yahooPerMinute: 60 })
    expect(e1.gates.yahoo.take(1)).toBe(1)
    e1.requestHistory("MSFT", "1Y", true)
    expect(e1.snapshot().historyWaitingBudget).toBe(true)
    expect(sent.length).toBe(0)
    clock.advance(2000)
    e1.clearExpiredBudgets(clock.now())
    e1.sendWaiting()
    expect(e1.snapshot().historyWaitingBudget).toBe(false)
    expect(sent.length).toBe(1)
    e1.destroy()

    const e2 = DataEngine.createEngine({ host, yahooCapacity: 1, yahooReserve: 0, yahooPerMinute: 60 })
    expect(e2.gates.yahoo.take(1)).toBe(1)
    e2.setFundamentalsWanted(["MSFT"], ["MSFT"])
    expect(e2.snapshot().fundWaitingBudget).toBe(true)
    for (let step = 0; step < 3; step++) {
      clock.advance(2000)
      e2.clearExpiredBudgets(clock.now())
      e2.sendWaiting()
    }
    expect(e2.snapshot().fundWaitingBudget).toBe(false)
    expect(e2.snapshot().fundamentals.MSFT.status).toBe("ok")
    expect(sent.some(u => u === "https://fc.yahoo.com")).toBe(true)
    e2.destroy()
  })

  test("Listing store preserves Robinhood listDate across Yahoo refreshes, honors settled listed cache, promotes preview in place, and gates cold boot on watched", () => {
    const clock = makeClock(1790000000) // 2026-09-21
    const urls = []
    let price = 100
    const batchTransport = makeBatchTransport((xhr, url) => {
      urls.push(url)
      if (url.includes("/chart/")) {
        const sym = /\/chart\/([^?]+)/.exec(url)[1]
        xhr.emit(4, { status: 200, responseText: chartPayload(sym, ++price, 100) })
      } else if (url.includes("/instruments/")) {
        xhr.emit(4, { status: 200, responseText: JSON.stringify({ results: [{ symbol: "NEWCO", list_date: "2026-09-20" }] }) })
      } else if (url.includes("/spark")) {
        const syms = /symbols=([^&]+)/.exec(url)[1].split(",")
        xhr.emit(4, { status: 200, responseText: sparkPayload(syms) })
      }
    })
    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, batchTransport }
    const engine = DataEngine.createEngine({ host })
    engine.setSymbols(["OLDCO", "NEWCO", "OTHER"])

    // Seed OLDCO with settled listed: true -> Overnight.listDateDue must stay false.
    const Quote = load("Quote.js")
    const seededOld = Quote.parseChart(JSON.parse(chartPayload("OLDCO", 50, 49)))
    engine.seed({ OLDCO: { quote: seededOld, receivedAt: clock.now() - 60, listed: true } })
    expect(Overnight.listDateDue(engine.snapshot().listDateEntries.OLDCO, clock.now())).toBe(false)

    // Cold boot with watched=[] (hidden bar + closed panel): 0 requests!
    engine.setWatched([])
    engine.setReady(true)
    clock.flush()
    expect(urls.length).toBe(0)

    // Visible pill watching only NEWCO: warms the watchlist once on boot
    // (prioritizing NEWCO chart first, then batching OLDCO/OTHER via spark),
    // and keeps steady-state closed refreshes strictly on `watched`.
    engine.setBarSymbol("NEWCO")
    engine.setFeatured("NEWCO")
    engine.setCharted(["NEWCO"])
    engine.setWatched(["NEWCO"])
    clock.flush()
    expect(urls.length).toBe(2)
    expect(urls[0]).toContain("/chart/NEWCO")
    expect(urls[1]).toContain("/spark")
    expect(urls[1]).toContain("OLDCO")
    expect(urls[1]).toContain("OTHER")
    const afterWarm = urls.length
    clock.advance(60000)
    engine.askQuotes(["OLDCO", "OTHER"], clock.now(), false)
    clock.flush()
    expect(urls.length).toBe(afterWarm)

    // Robinhood listDate arrives for NEWCO; subsequent Yahoo refresh must preserve listDate!
    engine.fetchListDates(["NEWCO"], clock.now())
    clock.flush()
    expect(engine.snapshot().quotes.NEWCO.listDate).toBe("2026-09-20")
    clock.advance(60000)
    engine.askQuotes(["NEWCO"], clock.now(), false)
    clock.flush()
    expect(engine.snapshot().quotes.NEWCO.listDate).toBe("2026-09-20")

    // Ephemeral preview promoted in place keeps its quote without re-fetching.
    const beforePreview = urls.length
    engine.setPreview("PREV", true)
    clock.flush()
    expect(engine.quoteOf("PREV").price).toBeGreaterThan(100)
    expect(engine.snapshot().quotes.PREV).toBeUndefined()
    const afterPreview = urls.length
    expect(afterPreview).toBe(beforePreview + 1)
    engine.promoteSymbol("PREV")
    engine.setSymbols(["OLDCO", "NEWCO", "OTHER", "PREV"])
    engine.setWatched(["NEWCO", "PREV"])
    clock.flush()
    expect(engine.snapshot().quotes.PREV.price).toBe(engine.quoteOf("PREV").price)
    expect(urls.length).toBe(afterPreview) // zero re-fetch on promotion!

    // Per-Listing lineFor caches (day, geometry) across repeated reads.
    const line1 = engine.lineFor("NEWCO", 0)
    const line2 = engine.lineFor("NEWCO", 0)
    expect(line1).not.toBeNull()
    expect(line2).toBe(line1)

    engine.destroy()
  })

  test("mid-batch lock/hide halts queued dispatches and resumes on wake; abandoned previews clear asked/owed/quotesBusy; 1Y preview survives forgetLeft; listDate settle dirties cache", () => {
    const clock = makeClock(1791399600)
    const calendars = JSON.parse(readFileSync(join(import.meta.dir, "../calendars.json"), "utf8"))
    let allowed = true
    const pending = []
    const batchTransport = makeBatchTransport((xhr, url) => { pending.push({ xhr, url }) })
    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, batchTransport }
    const changes = []
    const engine = DataEngine.createEngine({
      host, mayAsk: () => allowed, onChange: ch => { changes.push(ch) }
    })
    engine.setCalendars(calendars, [])

    // 1. 80-symbol warmup: locking mid-batch (mayAsk -> false) stops the batch after URL 0,
    //    starts 0 further URLs, leaves remaining symbols cleanly in asked (not failed or owed), and completes them when unlocked.
    const syms80 = ["AAPL"].concat(Array.from({ length: 79 }, (_, i) => "US" + (i + 1)))
    engine.setSymbols(syms80)
    engine.setFeatured("AAPL")
    engine.setCharted(["AAPL"])
    engine.setWatched(["AAPL"])
    engine.setReady(true)
    expect(pending.length).toBe(1)
    allowed = false
    pending.shift().xhr.emit(4, { status: 200, responseText: chartPayload("AAPL", 200, 198) })
    clock.flush()
    expect(pending.length).toBe(0) // stopped batch immediately, zero spark dispatches while locked!
    expect(engine.snapshot().quotes.AAPL.price).toBe(200)
    expect(Object.values(engine.snapshot().entries).some(e => e.status === "failed")).toBe(false)
    pending.length = 0
    allowed = true
    engine.sendWaiting()
    expect(pending.length).toBeGreaterThan(0)
    while (pending.length > 0) {
      const req = pending.shift()
      if (req.url.includes("/spark")) {
        const list = decodeURIComponent(req.url.match(/symbols=([^&]+)/)[1]).split(",")
        req.xhr.emit(4, { status: 200, responseText: sparkPayload(list) })
      } else {
        const sym = decodeURIComponent(req.url.match(/\/chart\/([^?]+)/)[1])
        req.xhr.emit(4, { status: 200, responseText: chartPayload(sym, 100, 99) })
      }
      clock.advance(0)
    }
    clock.flush()
    expect(Object.keys(engine.snapshot().quotes).length).toBe(80)

    // 2. Abandoned previews cleared + forgetLeft before replies land never leave asked/owed/quotesBusy stuck.
    for (const p of ["PREV1", "PREV2", "PREV3"]) {
      engine.setPreview(p, true)
      engine.setPreview("", false)
      engine.forgetLeft("", clock.now(), 60)
    }
    clock.advance(60000)
    expect(engine.snapshot().asked).toEqual({})
    expect(engine.snapshot().owed).toEqual({})
    expect(engine.snapshot().quotesBusy).toBe(false)

    // 3. Returning to a 1Y preview after clearing and forgetLeft still serves cached history from state.histories.
    pending.length = 0
    engine.setPreview("SHOP.TO", true)
    engine.requestHistory("SHOP.TO", "1Y", false)
    while (pending.length > 0) {
      const req = pending.shift()
      if (req.url.includes("range=1y")) {
        req.xhr.emit(4, { status: 200, responseText: chartPayload("SHOP.TO", 120, 110) })
      } else {
        req.xhr.emit(4, { status: 200, responseText: chartPayload("SHOP.TO", 120, 119) })
      }
      clock.advance(0)
    }
    clock.flush()
    expect(engine.chartFor("SHOP.TO", "1Y", 0).history).not.toBeNull()
    engine.setPreview("", false)
    engine.forgetLeft("", clock.now(), 60)
    expect(engine.listings["SHOP.TO"]).toBeUndefined()
    engine.setPreview("SHOP.TO", true)
    engine.requestHistory("SHOP.TO", "1Y", false)
    expect(pending.filter(r => r.url.includes("range=1y")).length).toBe(0)
    while (pending.length > 0) {
      const req = pending.shift()
      req.xhr.emit(4, { status: 200, responseText: chartPayload("SHOP.TO", 120, 119) })
      clock.advance(0)
    }
    clock.flush()
    expect(engine.chartFor("SHOP.TO", "1Y", 0).history).not.toBeNull()
    engine.setPreview("", false)
    clock.flush()

    // 4. Settling an old IPO date emits listedSettled: true once and false on repeat.
    pending.length = 0
    changes.length = 0
    engine.fetchListDates(["AAPL"], clock.now())
    expect(pending.length).toBe(1)
    pending.shift().xhr.emit(4, { status: 200, responseText: JSON.stringify({ results: [{ symbol: "AAPL", list_date: "1980-12-12" }] }) })
    clock.flush()
    expect(engine.snapshot().listDateEntries.AAPL.settled).toBe(true)
    expect(changes.some(c => c.listedSettled === true)).toBe(true)
    changes.length = 0
    engine.fetchListDates(["AAPL"], clock.now() + 10)
    pending.shift().xhr.emit(4, { status: 200, responseText: JSON.stringify({ results: [{ symbol: "AAPL", list_date: "1980-12-12" }] }) })
    clock.flush()
    expect(changes.some(c => c.listedSettled === true)).toBe(false)

    // 5. Repeat setOpen(true) does zero redundant recomputation of unchanged listings (newestTrades identity preserved).
    engine.setOpen(true)
    const firstNewestRef = engine.snapshot().newestTrades
    engine.setOpen(false)
    engine.setOpen(true)
    expect(engine.snapshot().newestTrades).toBe(firstNewestRef)

    // 6. Hiding the last surface halts in-flight Robinhood multi-batch waves and suppresses delayed 502 retries.
    pending.length = 0
    const syms226 = Array.from({ length: 226 }, (_, i) => "RH" + i)
    engine.setOpen(true)
    engine.setWatched(syms226)
    engine.fetchLastTrade(syms226, clock.now())
    expect(pending.length).toBe(1) // 4 batches queued sequentially in one curl run
    engine.setOpen(false)
    engine.setWatched([])
    pending.shift().xhr.emit(4, { status: 200, responseText: JSON.stringify({ results: [] }) })
    clock.advance(5000)
    expect(pending.length).toBe(0) // zero 2nd/3rd/4th URL dispatched while hidden
    pending.length = 0
    engine.setOpen(true)
    engine.setWatched(["AAPL"])
    engine.fetchLastTrade(["AAPL"], clock.now())
    expect(pending.length).toBe(1)
    engine.setOpen(false)
    engine.setWatched([])
    pending.shift().xhr.emit(4, { status: 502, responseText: "" })
    clock.advance(5000)
    expect(pending.length).toBe(0) // zero hidden retry after 502

    // 7. Slow multi-URL batches (>1 s per answer) never re-probe Hyprland monitors or abort in-flight requests mid-batch.
    const slowPending = []
    let monitorProbes = 0, screensAnsweredAt = -10000
    const slowClock = makeClock(1_760_000_000)
    const slowTransport = makeBatchTransport((xhr, url) => { slowPending.push({ url, xhr }) })
    const slowEngine = DataEngine.createEngine({
      host: { now: slowClock.now, nowMs: slowClock.nowMs, after: slowClock.after, random: () => 0.1, batchTransport: slowTransport },
      mayAsk: (probe) => {
        if (!probe) return true
        if (slowClock.nowMs() - screensAnsweredAt < 1000) return true
        monitorProbes++
        slowClock.after(5, () => { screensAnsweredAt = slowClock.nowMs(); slowEngine.sendWaiting() })
        return false
      }
    })
    const syms154 = Array.from({ length: 154 }, (_, i) => "SLOW" + i)
    slowEngine.setSymbols(syms154)
    slowEngine.setWatched(syms154)
    slowEngine.setFeatured("SLOW0")
    slowEngine.setCharted(["SLOW0"])
    slowEngine.setReady(true)
    expect(monitorProbes).toBe(1)
    expect(slowPending.length).toBe(0)
    slowClock.advance(5) // monitor probe completes, 9-URL batch launches
    expect(slowPending.length).toBe(1)
    while (slowPending.length > 0) {
      slowClock.advance(1200) // >1000 ms latency so screensClear() would be stale if probed mid-batch
      const req = slowPending.shift()
      const symMatch = req.url.match(/\/chart\/([^?]+)/)
      const body = symMatch
        ? chartPayload(decodeURIComponent(symMatch[1]), 100, 99)
        : sparkPayload(decodeURIComponent((req.url.match(/symbols=([^&]+)/) || ["", ""])[1]).split(","))
      req.xhr.emit(4, { status: 200, responseText: body })
      slowClock.advance(0)
    }
    slowClock.flush()
    expect(monitorProbes).toBe(1)
    expect(slowTransport.created.filter(x => x.aborted).length).toBe(0)
    expect(slowTransport.created.length).toBe(9) // 1 featured chart + 8 spark batches (153 / 20)
    expect(Object.keys(slowEngine.snapshot().quotes).length).toBe(154)
    slowEngine.destroy()

    engine.destroy()
  })

  test("judges unjudged spark jumps only for visible rows until off-screen rows scroll into sight", () => {
    const clock = makeClock()
    const urls = []
    const t0 = 1790000000
    const jumpingSpark = symbols => JSON.stringify({
      spark: {
        result: symbols.map(symbol => ({
          symbol,
          response: [{
            meta: {
              symbol,
              shortName: symbol + " Corp",
              instrumentType: "EQUITY",
              exchangeName: "NMS",
              currency: "USD",
              priceHint: 2,
              regularMarketPrice: 100,
              regularMarketTime: t0 + 300,
              chartPreviousClose: 100,
              currentTradingPeriod: {
                regular: { start: t0, end: t0 + 600 },
                post: { start: t0 + 600, end: t0 + 3600 }
              }
            },
            timestamp: [t0, t0 + 300, t0 + 900, t0 + 1200],
            indicators: { quote: [{ close: [100, 100, 135, 100] }] }
          }]
        }))
      }
    })
    const batchTransport = makeBatchTransport((xhr, url) => {
      requestUrl(url)
      urls.push(url)
      const chartMatch = url.match(/\/chart\/([^?]+)/)
      if (chartMatch) xhr.emit(4, { status: 200, responseText: chartPayload(decodeURIComponent(chartMatch[1]), 100, 100) })
      else if (url.includes("/spark")) xhr.emit(4, { status: 200, responseText: jumpingSpark(["VIS", "OFF"]) })
      else xhr.emit(4, { status: 404, responseText: "" })
    })
    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, batchTransport }
    const engine = DataEngine.createEngine({ host })
    engine.setFeatured("AAPL")
    engine.setCharted(["AAPL"])
    engine.setSymbols(["AAPL", "VIS", "OFF"])
    engine.setWatched(["AAPL", "VIS", "OFF"])
    engine.setVisible(["AAPL", "VIS"])
    engine.setReady(true)
    clock.flush()

    expect(urls.some(u => u.includes("/chart/VIS"))).toBe(true)
    expect(urls.some(u => u.includes("/chart/OFF"))).toBe(false)

    engine.setVisible(["AAPL", "VIS", "OFF"])
    clock.flush()
    expect(urls.some(u => u.includes("/chart/OFF"))).toBe(true)
    engine.destroy()
  })

  test("closed charted warm derives overnightSymbols for the panel's active stock even when crypto is pinned in the bar", () => {
    const clock = makeClock(1790000000)
    const calendars = JSON.parse(readFileSync(join(import.meta.dir, "../calendars.json"), "utf8"))
    const batchTransport = makeBatchTransport((xhr, url) => {
      if (url.includes("/chart/BTC-USD")) {
        xhr.emit(4, {
          status: 200,
          responseText: JSON.stringify({
            chart: { result: [{ meta: { symbol: "BTC-USD", shortName: "Bitcoin", instrumentType: "CRYPTOCURRENCY", exchangeName: "CCC", currency: "USD", regularMarketPrice: 95000, regularMarketTime: 1790000000, chartPreviousClose: 94000 }, timestamp: [1789999700, 1790000000], indicators: { quote: [{ open: [94000, 94500], high: [94600, 95100], low: [93900, 94400], close: [94500, 95000], volume: [10, 12] }] } }] }
          })
        })
      } else if (url.includes("/chart/NVDA")) {
        xhr.emit(4, { status: 200, responseText: chartPayload("NVDA", 216.57, 210.96) })
      }
    })
    const engine = DataEngine.createEngine({
      host: { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, batchTransport }
    })
    engine.setCalendars(calendars, [])
    engine.setSymbols(["BTC-USD", "NVDA"])
    engine.setBarSymbol("BTC-USD")
    engine.setFeatured("BTC-USD")
    engine.setCharted(["NVDA", "BTC-USD"])
    engine.setWatched(["BTC-USD"])
    engine.setReady(true)
    clock.flush()

    expect(engine.snapshot().overnightSymbols).toEqual(["NVDA"])
    expect(Boolean(engine.snapshot().quotes.NVDA.closesOnly)).toBe(false)
    engine.destroy()
  })

  test("never marks settled closed-market quotes owed, drops unanswered owed symbols when halted by Stonks, and logs host gate pauses", () => {
    const calendars = JSON.parse(readFileSync(join(import.meta.dir, "../calendars.json"), "utf8"))
    const Quote = load("Quote.js")
    // Saturday 2026-12-26 07:01:51 UTC (02:01:51 EST): market shut since Thu Dec 24 early close (13:00 EST, post 17:00 EST).
    const satBoot = Date.UTC(2026, 11, 26, 7, 1, 51) / 1000
    const thuRegStart = Date.UTC(2026, 11, 24, 14, 30, 0) / 1000
    const thuRegEnd = Date.UTC(2026, 11, 24, 18, 0, 0) / 1000
    const thuPostEnd = Date.UTC(2026, 11, 24, 22, 0, 0) / 1000
    const clock = makeClock(satBoot)
    const warnings = []

    const thuQuote = Quote.parseChart({
      chart: {
        result: [{
          meta: {
            symbol: "NVDA", shortName: "NVIDIA Corporation", instrumentType: "EQUITY",
            exchangeName: "NMS", exchangeTimezoneName: "America/New_York", gmtoffset: -18000,
            currency: "USD", priceHint: 2, regularMarketPrice: 56.67,
            regularMarketTime: thuRegEnd - 60, chartPreviousClose: 55.73,
            currentTradingPeriod: {
              regular: { start: thuRegStart, end: thuRegEnd, gmtoffset: -18000, timezone: "EST" },
              post: { start: thuRegEnd, end: thuPostEnd, gmtoffset: -18000, timezone: "EST" }
            }
          },
          timestamp: [thuRegStart, thuPostEnd - 60],
          indicators: { quote: [{ open: [55.8, 56.6], high: [56.7, 56.7], low: [55.7, 56.5], close: [56.1, 56.67], volume: [100, 50] }] }
        }]
      }
    }, [], satBoot)

    let pending = []
    const host = {
      now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0,
      warn: msg => warnings.push(msg),
      batchTransport: makeBatchTransport((req, url) => { pending.push({ req, url }) })
    }
    const engine = DataEngine.createEngine({ host })
    engine.setCalendars(calendars, ["NMS"])
    engine.setSymbols(["NVDA"])
    // Seed NVDA as received Friday (well after Thursday post-market settled).
    engine.seed({ NVDA: { quote: thuQuote, receivedAt: thuPostEnd + 3600, listed: true } })
    engine.setBarSymbol("NVDA")
    engine.setFeatured("NVDA")
    engine.setCharted(["NVDA"])
    engine.setWatched(["NVDA"])
    engine.setReady(true)

    // Cold boot sends the safety check, and even after two 429 refusals (>90s), NVDA is settled so owed stays empty!
    expect(pending.length).toBe(1)
    expect(engine.snapshot().owed).toEqual({})
    pending.shift().req.emit(4, { status: 429, responseText: "Too Many Requests", headers: { "Retry-After": "120" } })
    expect(warnings.some(w => w.includes("Yahoo refused requests, retrying in"))).toBe(true)
    clock.advance(95000)
    expect(engine.snapshot().owed).toEqual({})
    engine.destroy()

    // During open Tuesday regular hours, pauseForScreens() halts an in-flight refresh and clears unanswered owed so wake doesn't flash "!".
    const tueOpen = Date.UTC(2026, 9, 27, 15, 0, 0) / 1000
    const openClock = makeClock(tueOpen)
    pending = []
    let screensOn = true
    const e2 = DataEngine.createEngine({
      host: {
        now: openClock.now, nowMs: openClock.nowMs, after: openClock.after, random: () => 0,
        batchTransport: makeBatchTransport((req, url) => { pending.push({ req, url }) })
      },
      mayAsk: () => screensOn
    })
    e2.setCalendars(calendars, ["NMS"])
    e2.setSymbols(["AAPL"])
    e2.setBarSymbol("AAPL")
    e2.setFeatured("AAPL")
    e2.setCharted(["AAPL"])
    e2.setWatched(["AAPL"])
    e2.setReady(true)
    expect(pending.length).toBe(1)
    expect(e2.snapshot().owed.AAPL).toBe(tueOpen)

    screensOn = false
    e2.pauseForScreens()
    openClock.flush()
    expect(e2.snapshot().owed).toEqual({})
    openClock.advance(10 * 60 * 1000) // wake 10 minutes later: still not overdue before wake fetch lands!
    expect(e2.snapshot().owed).toEqual({})
    e2.destroy()
  })
})
