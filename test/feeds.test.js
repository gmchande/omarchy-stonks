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

// Controllable mock XMLHttpRequest factory. `handler(xhr, url)` either resolves
// immediately or stores `xhr` for manual step-by-step state transitions.
function makeTransport(handler) {
  const created = []
  const factory = () => {
    const headers = {}
    const reqHeaders = {}
    const xhr = {
      readyState: 0,
      status: 0,
      responseText: "",
      responseURL: "",
      onreadystatechange: null,
      aborted: false,
      method: "",
      url: "",
      reqHeaders,
      open(method, url) { this.method = method; this.url = url; this.readyState = 1 },
      setRequestHeader(k, v) { reqHeaders[k] = v },
      getResponseHeader(k) {
        const lower = String(k).toLowerCase()
        for (const key of Object.keys(headers)) if (key.toLowerCase() === lower) return headers[key]
        return ""
      },
      setResponseHeaders(map) { Object.assign(headers, map) },
      abort() { this.aborted = true },
      emit(state, props = {}) {
        Object.assign(this, props)
        if (props.headers) this.setResponseHeaders(props.headers)
        this.readyState = state
        if (typeof this.onreadystatechange === "function") this.onreadystatechange()
      },
      send() {
        created.push(this)
        handler(this, this.url)
      }
    }
    return xhr
  }
  factory.created = created
  return factory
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
    const transport = makeTransport(() => { throw new Error("must not open XHR") })
    let got = null
    Http.send("https://evil.test/steal", { after: clock.after, transport }, r => { got = r })
    clock.flush()
    expect(transport.created.length).toBe(0)
    expect(got.kind).toBe("bad")
  })

  test("rejects off-allowlist responseURL at states 2, 3, and 4, deferring abort out of state 2 to avoid Qt reentrancy", () => {
    const clock = makeClock()
    for (const state of [2, 3, 4]) {
      let lastXhr = null
      let got = null
      const transport = makeTransport(xhr => {
        lastXhr = xhr
        xhr.emit(state, { status: 200, responseURL: "https://evil.example/redirected", responseText: '{"ok":true}' })
      })
      Http.send("https://query1.finance.yahoo.com/v8/finance/chart/AAPL", { after: clock.after, transport }, r => { got = r })
      // In state 2, abort is deferred out of HEADERS_RECEIVED (Qt 6.12 crashes
      // on synchronous abort inside state 2) while onDone and handler cleanup happen immediately.
      expect([state, got.kind, got.body, lastXhr.onreadystatechange]).toEqual([state, "bad", "", null])
      expect(lastXhr.aborted).toBe(state !== 2)
      clock.advance(0)
      expect(lastXhr.aborted).toBe(true)
    }

    // Redirect staying inside the allowlist succeeds and sends Stonks' User-Agent.
    let okXhr = null
    let okGot = null
    const okTransport = makeTransport(xhr => {
      okXhr = xhr
      xhr.emit(2, { status: 200, responseURL: "https://query2.finance.yahoo.com/v8/finance/chart/AAPL", headers: { "Content-Length": "12" } })
      xhr.emit(4, { status: 200, responseURL: "https://query2.finance.yahoo.com/v8/finance/chart/AAPL", responseText: '{"ok":true}!' })
    })
    Http.send("https://query1.finance.yahoo.com/v8/finance/chart/AAPL", { after: clock.after, transport: okTransport, cap: 64 }, r => { okGot = r })
    expect(okGot.kind).toBe("ok")
    expect(okGot.body).toBe('{"ok":true}!')
    expect(okXhr.reqHeaders["User-Agent"]).toBe(Http.USER_AGENT)
    expect(okXhr.onreadystatechange).toBeNull()
  })

  test("takes the answer to a two-word search, whose address Qt reports back with its space decoded, and still turns a redirect away", () => {
    const clock = makeClock()
    const asked = load("Search.js").searchUrl("apple inc")
    // As Qt prints `responseURL`: empty at HEADERS_RECEIVED, then the address
    // with "%20" back as a space.
    const reported = asked.replace(/%20/g, " ")
    expect(asked).toContain("q=apple%20inc")
    expect([Http.allowedUrl(asked), Http.allowedUrl(reported), Http.allowedResponseUrl(reported)]).toEqual([true, false, true])
    let got = null
    const transport = makeTransport(xhr => {
      xhr.emit(2, { status: 200, responseURL: "" })
      xhr.emit(3, { status: 200, responseURL: reported, responseText: '{"quotes"' })
      xhr.emit(4, { status: 200, responseURL: reported, responseText: '{"quotes":[]}' })
    })
    Http.send(asked, { after: clock.after, transport, cap: Http.SEARCH_CAP }, r => { got = r })
    expect([got.kind, got.status, got.body]).toEqual(["ok", 200, '{"quotes":[]}'])

    for (const ok of [
      reported,
      "https://query1.finance.yahoo.com",
      "https://QUERY2.FINANCE.YAHOO.COM/v1/finance/search?q=société générale <sa>&quotesCount=8",
      "https://api.robinhood.com/marketdata/quotes/?symbols=BRK.B&bounds=24_5"
    ]) expect(Http.allowedResponseUrl(ok), ok).toBe(true)

    for (const bad of [
      "",
      "http://query2.finance.yahoo.com/v1/finance/search?q=apple inc",
      "https://evil.test/v1/finance/search?q=apple inc",
      "https://evil.test/?https://query2.finance.yahoo.com/",
      "https://query2.finance.yahoo.com.evil.test/",
      "https://query2.finance.yahoo.com@evil.test/",
      "https://user:pass@query2.finance.yahoo.com/",
      "https://query2.finance.yahoo.com:8443/v1/finance/search",
      "https://query2.finance.yahoo.com/v1/finance/search?q=apple\ninc",
      "https://query2.finance.yahoo.com/v1/finance/search?q=apple\x7finc",
      "https://query2.finance.yahoo.com/" + "a".repeat(4100)
    ]) expect(Http.allowedResponseUrl(bad), bad).toBe(false)
  })

  test("enforces UTF-8 byte caps at HEADERS_RECEIVED (deferred abort), LOADING, and DONE", () => {
    const clock = makeClock()

    // Content-Length cap at HEADERS_RECEIVED defers xhr.abort() out of state 2.
    let hXhr = null, hGot = null
    Http.send("https://query1.finance.yahoo.com/v8/finance/chart/AAPL", {
      cap: 100,
      after: clock.after,
      transport: makeTransport(xhr => {
        hXhr = xhr
        xhr.emit(2, { headers: { "Content-Length": "101" } })
      })
    }, r => { hGot = r })
    expect([hGot.kind, hXhr.aborted, hXhr.onreadystatechange]).toEqual(["bad", false, null])
    clock.advance(0)
    expect(hXhr.aborted).toBe(true)

    // Streaming chunked body cap at LOADING counts UTF-8 bytes ("€€" = 6 bytes > cap 4).
    let lXhr = null, lGot = null
    Http.send("https://query1.finance.yahoo.com/v8/finance/chart/AAPL", {
      cap: 4,
      after: clock.after,
      transport: makeTransport(xhr => {
        lXhr = xhr
        xhr.emit(2, {})
        xhr.emit(3, { responseText: "€" })
        expect(lGot).toBeNull()
        xhr.emit(3, { responseText: "€€" })
      })
    }, r => { lGot = r })
    expect([lGot.kind, lXhr.aborted, lXhr.onreadystatechange]).toEqual(["bad", true, null])

    // Final DONE cap check also counts UTF-8 bytes.
    let dXhr = null, dGot = null
    Http.send("https://query1.finance.yahoo.com/v8/finance/chart/AAPL", {
      cap: 4,
      after: clock.after,
      transport: makeTransport(xhr => {
        dXhr = xhr
        xhr.emit(4, { status: 200, responseText: "€€" })
      })
    }, r => { dGot = r })
    expect([dGot.kind, dGot.body, dXhr.onreadystatechange]).toEqual(["bad", "", null])
  })

  test("aborts and clears onreadystatechange on timeout and on explicit cancel", () => {
    const clock = makeClock()
    let stuck = null, timedOut = null
    Http.send("https://query1.finance.yahoo.com/v8/finance/chart/AAPL", {
      timeoutMs: 3000,
      after: clock.after,
      transport: makeTransport(xhr => { stuck = xhr })
    }, r => { timedOut = r })
    clock.advance(2999)
    expect(timedOut).toBeNull()
    clock.advance(1)
    expect([timedOut.kind, stuck.aborted, stuck.onreadystatechange]).toEqual(["none", true, null])

    // Explicit abort clears handler and ignores late replies.
    let cancelled = null, lateCalled = false
    const handle = Http.send("https://query1.finance.yahoo.com/v8/finance/chart/AAPL", {
      timeoutMs: 3000,
      after: clock.after,
      transport: makeTransport(xhr => { cancelled = xhr })
    }, () => { lateCalled = true })
    handle.abort()
    expect([cancelled.aborted, cancelled.onreadystatechange]).toEqual([true, null])
    cancelled.emit(4, { status: 200, responseText: "{}" })
    clock.advance(5000)
    expect(lateCalled).toBe(false)
  })

  test("sendBatch streams answers in order, stops immediately on 429/503, and updates the gate before onEnded", () => {
    const clock = makeClock()
    const gate = DataEngine.createGate({ hostName: "Yahoo", host: { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0 } })
    const sentUrls = []
    const streamed = []
    let pausedAtOnEnded = null
    const transport = makeTransport((xhr, url) => {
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
    ], { gate, after: clock.after, transport, streaming: true }, {
      onAnswer: a => streamed.push([a.index, a.kind, a.retryAfter]),
      onEnded: () => { pausedAtOnEnded = gate.state().pause }
    })
    expect(sentUrls.length).toBe(2)
    expect(streamed).toEqual([[0, "ok", 0], [1, "refused", 45]])
    expect(pausedAtOnEnded).toBe("refused")
    expect(gate.state().pausedUntil).toBeGreaterThanOrEqual(clock.now() + 45)
  })

  test("preserves 429/503 refusals across timeout and cap overflow, stops concurrent batches on shared pause, and enforces per-URL caps", () => {
    const clock = makeClock()
    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0 }

    // 1. State 2 sends 503 + Retry-After: 120 then stalls until timeout -> preserves refusal and skips URL 2.
    const gate1 = DataEngine.createGate({ hostName: "Yahoo", host })
    const sent1 = []
    Http.sendBatch([
      "https://query1.finance.yahoo.com/v8/finance/chart/AAPL",
      "https://query1.finance.yahoo.com/v8/finance/chart/MSFT"
    ], {
      gate: gate1, cap: 4, timeoutMs: 1000, concurrency: 1, after: clock.after,
      transport: makeTransport((xhr, url) => {
        sent1.push(url)
        xhr.emit(2, { status: 503, headers: { "Retry-After": "120" } })
      })
    }, {})
    clock.advance(1000)
    expect(sent1.length).toBe(1)
    expect(gate1.state().pause).toBe("refused")
    expect(gate1.state().pausedUntil).toBeGreaterThanOrEqual(clock.now() + 120)

    // 2. State 3 sends 429 with body > cap -> preserves refusal and skips URL 2.
    const gate2 = DataEngine.createGate({ hostName: "Yahoo", host })
    const sent2 = []
    Http.sendBatch([
      "https://query1.finance.yahoo.com/v8/finance/chart/AAPL",
      "https://query1.finance.yahoo.com/v8/finance/chart/MSFT"
    ], {
      gate: gate2, cap: 4, concurrency: 1, after: clock.after,
      transport: makeTransport((xhr, url) => {
        sent2.push(url)
        xhr.emit(3, { status: 429, responseText: "12345" })
      })
    }, {})
    expect(sent2.length).toBe(1)
    expect(gate2.state().pause).toBe("refused")

    // 3. Concurrent batch B hits 429 while batch A's URL 1 is out -> batch A skips URL 2.
    const gate3 = DataEngine.createGate({ hostName: "Yahoo", host })
    const xhrs3 = []
    const t3 = makeTransport(xhr => { xhrs3.push(xhr) })
    Http.sendBatch([
      "https://query1.finance.yahoo.com/v8/finance/chart/AAPL",
      "https://query1.finance.yahoo.com/v8/finance/chart/MSFT"
    ], { gate: gate3, concurrency: 1, after: clock.after, transport: t3 }, {})
    Http.sendBatch([
      "https://query1.finance.yahoo.com/v8/finance/chart/NVDA"
    ], { gate: gate3, concurrency: 1, after: clock.after, transport: t3 }, {})
    expect(xhrs3.length).toBe(2)
    xhrs3[1].emit(4, { status: 429, responseText: "Too Many Requests" })
    xhrs3[0].emit(4, { status: 200, responseText: "{}" })
    expect(xhrs3.length).toBe(2)
    expect(gate3.state().pause).toBe("refused")

    // 4. Bounded 3-way concurrency launches index 0 first, holds URL 4 until a slot frees,
    //    and aborts in-flight peers immediately on 429 without opening URL 4.
    const gate4 = DataEngine.createGate({ hostName: "Yahoo", host })
    const xhrs4 = []
    const sent4 = []
    let ended4 = null
    Http.sendBatch([
      "https://query1.finance.yahoo.com/v8/finance/chart/AAPL",
      "https://query1.finance.yahoo.com/v8/finance/chart/MSFT",
      "https://query1.finance.yahoo.com/v8/finance/chart/NVDA",
      "https://query1.finance.yahoo.com/v8/finance/chart/GOOGL"
    ], {
      gate: gate4, after: clock.after,
      transport: makeTransport((xhr, url) => { sent4.push(url); xhrs4.push(xhr) })
    }, { onEnded: got => { ended4 = got } })
    expect(sent4.map(u => u.split("/").pop())).toEqual(["AAPL", "MSFT", "NVDA"])
    xhrs4[1].emit(4, { status: 429, responseText: "Too Many Requests", headers: { "Retry-After": "30" } })
    expect([sent4.length, xhrs4[0].aborted, xhrs4[2].aborted, gate4.state().pause]).toEqual([3, true, true, "refused"])
    expect(ended4.map(a => [a.index, a.kind])).toEqual([[1, "refused"]])

    // 5. Overlapping 429 on a second batch sharing a gate terminates the first 4-URL batch cleanly
    //    (aborting peers, calling onEnded once, and leaving isOut() === false).
    const gate5 = DataEngine.createGate({ hostName: "Yahoo", host })
    const xhrs5 = []
    let ended5 = 0
    const batch5 = Http.sendBatch([
      "https://query1.finance.yahoo.com/v8/finance/chart/AAPL",
      "https://query1.finance.yahoo.com/v8/finance/chart/MSFT",
      "https://query1.finance.yahoo.com/v8/finance/chart/NVDA",
      "https://query1.finance.yahoo.com/v8/finance/chart/GOOGL"
    ], {
      gate: gate5, after: clock.after,
      transport: makeTransport(xhr => { xhrs5.push(xhr) })
    }, { onEnded: () => { ended5++ } })
    let xhr5Other = null
    Http.sendBatch(["https://query1.finance.yahoo.com/v8/finance/chart/SPY"], {
      gate: gate5, after: clock.after,
      transport: makeTransport(xhr => { xhr5Other = xhr })
    }, {})
    expect(xhrs5.length).toBe(3)
    xhr5Other.emit(4, { status: 429, responseText: "Too Many Requests" })
    xhrs5[0].emit(4, { status: 200, responseText: "{}" })
    xhrs5[1].emit(4, { status: 200, responseText: "{}" })
    xhrs5[2].emit(4, { status: 200, responseText: "{}" })
    clock.advance(120000)
    batch5.stop()
    clock.flush()
    expect([gate5.state().pause, ended5, batch5.isOut(), xhrs5.length]).toEqual(["refused", 1, false, 3])

    // 6. Per-URL caps array rejects a 64001-byte chart while accepting a larger spark in the same batch.
    let mixedRes = null
    Http.sendBatch([
      "https://query1.finance.yahoo.com/v8/finance/chart/AAPL",
      "https://query1.finance.yahoo.com/v7/finance/spark?symbols=MSFT"
    ], {
      caps: [Http.DAY_CAP, Http.SPARK_CAP], after: clock.after,
      transport: makeTransport((xhr, url) => {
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
    const transport = makeTransport((xhr, url) => {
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
    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, transport }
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
    const transport = makeTransport((xhr, url) => {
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
    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, transport }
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
    const transport = makeTransport((xhr, url) => {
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
    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, transport }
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
    const transport = makeTransport((xhr, url) => {
      requestUrl(url)
      if (url === "https://fc.yahoo.com") {
        log.push("cookie")
        xhr.emit(4, { status: 404, responseText: "<html>404</html>" })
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
    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, transport }
    const engine = DataEngine.createEngine({ host })
    engine.setFundamentalsWanted(["AAPL"])
    clock.flush()
    expect(engine.snapshot().fundamentals.AAPL.status).toBe("ok")
    expect(engine.snapshot().fundamentals.AAPL.fundamentals.cap.value).toBe(3e12)
    expect(log).toEqual(["cookie", "crumb:1", "quote:AAPL:crumb-1"])

    engine.setFundamentalsWanted(["NVDA"])
    clock.flush()
    expect(engine.snapshot().fundamentals.NVDA.status).toBe("ok")
    expect(log).toEqual(["cookie", "crumb:1", "quote:AAPL:crumb-1", "quote:NVDA:crumb-1"])

    engine.setFundamentalsWanted(["MSFT"])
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

  test("Robinhood batching splits >75 symbols into valid <=75 batches and retries transient errors", () => {
    const clock = makeClock()
    const batchSizes = []
    let failFirst = true
    const transport = makeTransport((xhr, url) => {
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
    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, transport }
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
    const transport = makeTransport((xhr, url) => {
      requestUrl(url)
      const q = new URL(url).searchParams.get("q")
      asked.push(q)
      pending.push({ xhr, q })
    })
    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, transport }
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
    const transport = makeTransport((xhr, url) => {
      requestUrl(url)
      asked.push(url)
      if (offlineOnce) {
        offlineOnce = false
        xhr.emit(4, { status: 0, responseText: "" })
      } else {
        xhr.emit(4, { status: 200, responseText: JSON.stringify({ version: "1.6.0" }) })
      }
    })
    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, transport }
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
    const transport = makeTransport((xhr, url) => {
      sent.push(url)
      if (url.includes("/chart/")) {
        xhr.emit(4, { status: 200, responseText: chartPayload("MSFT", 400, 395) })
      } else if (url === "https://fc.yahoo.com") {
        xhr.emit(4, { status: 404, responseText: "" })
      } else if (url.includes("/v1/test/getcrumb")) {
        xhr.emit(4, { status: 200, responseText: "crumb-1" })
      } else {
        xhr.emit(4, { status: 200, responseText: JSON.stringify({ quoteResponse: { result: [{ symbol: "MSFT", quoteType: "EQUITY", currency: "USD", regularMarketPrice: 400, marketCap: 3e12, trailingPE: 32 }], error: null } }) })
      }
    })
    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, transport }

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
    e2.setFundamentalsWanted(["MSFT"])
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
    const transport = makeTransport((xhr, url) => {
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
    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, transport }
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
    const transport = makeTransport((xhr, url) => { pending.push({ xhr, url }) })
    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, transport }
    const changes = []
    const engine = DataEngine.createEngine({
      host, mayAsk: () => allowed, onChange: ch => { changes.push(ch) }
    })
    engine.setCalendars(calendars, [])

    // 1. 80-symbol warmup: locking mid-batch (mayAsk -> false) after 3 dispatches starts 0 further URLs,
    //    leaves remaining symbols cleanly in asked (not failed), and completes them when unlocked.
    const syms80 = ["AAPL"].concat(Array.from({ length: 79 }, (_, i) => "US" + (i + 1)))
    engine.setSymbols(syms80)
    engine.setFeatured("AAPL")
    engine.setCharted(["AAPL"])
    engine.setWatched(["AAPL"])
    engine.setReady(true)
    expect(pending.length).toBe(3)
    allowed = false
    pending.shift().xhr.emit(4, { status: 200, responseText: chartPayload("AAPL", 200, 198) })
    clock.flush()
    expect(pending.length).toBe(2) // aborted peers, zero 4th/5th dispatch while locked!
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
    expect(pending.length).toBe(3) // 4 batches, concurrency 3
    engine.setOpen(false)
    engine.setWatched([])
    pending.shift().xhr.emit(4, { status: 200, responseText: JSON.stringify({ results: [] }) })
    clock.advance(5000)
    expect(pending.length).toBe(2) // zero 4th URL dispatched while hidden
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

    // 7. Slow multi-wave batches (>1 s per answer) never re-probe Hyprland monitors or abort in-flight requests mid-batch.
    const slowPending = []
    let monitorProbes = 0, screensAnsweredAt = -10000
    const slowClock = makeClock(1_760_000_000)
    const slowTransport = makeTransport((xhr, url) => { slowPending.push({ url, xhr }) })
    const slowEngine = DataEngine.createEngine({
      host: { now: slowClock.now, nowMs: slowClock.nowMs, after: slowClock.after, random: () => 0.1, transport: slowTransport },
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
    slowClock.advance(5) // monitor probe completes, wave 1 (3 requests) launches
    expect(slowPending.length).toBe(3)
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
    const transport = makeTransport((xhr, url) => {
      requestUrl(url)
      urls.push(url)
      const chartMatch = url.match(/\/chart\/([^?]+)/)
      if (chartMatch) xhr.emit(4, { status: 200, responseText: chartPayload(decodeURIComponent(chartMatch[1]), 100, 100) })
      else if (url.includes("/spark")) xhr.emit(4, { status: 200, responseText: jumpingSpark(["VIS", "OFF"]) })
      else xhr.emit(4, { status: 404, responseText: "" })
    })
    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, transport }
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
    const transport = makeTransport((xhr, url) => {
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
      host: { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0, transport }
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
})
