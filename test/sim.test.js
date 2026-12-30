// Headless 7-day DataEngine simulator across 154 symbols, DST fallback,
// weekends, Tokyo lunch breaks, overnight US trading, 429 refusal storms,
// offline wakes, screensOff/sessionLocked suppression, and 500 user actions.
// Runs in <500 ms on any fresh clone with no private fixtures.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { load } from "./load.js"

const root = join(import.meta.dirname, "..")
const DataEngine = load("DataEngine.js")
const Asks = load("Asks.js")
const History = load("History.js")
const Overnight = load("Overnight.js")
const Market = load("Market.js")
const calendars = JSON.parse(readFileSync(join(root, "calendars.json"), "utf8"))

function makeSimClock(startSec) {
  let nowMs = startSec * 1000
  let nextId = 1
  const timers = new Map()
  return {
    now: () => Math.floor(nowMs / 1000),
    nowMs: () => nowMs,
    after(ms, fn) {
      const id = nextId++
      timers.set(id, { at: nowMs + Math.max(0, ms), fn })
      return () => timers.delete(id)
    },
    flush() {
      let guard = 0
      while (guard++ < 500) {
        let ready = null
        for (const [id, t] of timers) {
          if (t.at <= nowMs && (!ready || t.at < ready.t.at)) ready = { id, t }
        }
        if (!ready) break
        timers.delete(ready.id)
        ready.t.fn()
      }
    },
    advanceTo(sec) {
      const target = sec * 1000
      let guard = 0
      while (guard++ < 5000) {
        let next = null
        for (const [id, t] of timers) {
          if (t.at <= target && (!next || t.at < next.t.at)) next = { id, t }
        }
        if (!next) break
        nowMs = Math.max(nowMs, next.t.at)
        timers.delete(next.id)
        next.t.fn()
      }
      nowMs = Math.max(nowMs, target)
    }
  }
}

function makeChartBody(sym, nowSec, priceBase) {
  const isCrypto = sym === "BTC-USD"
  const isFx = sym === "EURUSD=X"
  const isFuture = sym === "GC=F"
  const isTokyo = sym.endsWith(".T")
  const isLondon = sym.endsWith(".L")
  const isToronto = sym.endsWith(".TO")
  const isIndex = sym.startsWith("^")

  const exchange = isCrypto ? "CCC" : isFx ? "CCY" : isFuture ? "CMX"
    : isTokyo ? "JPX" : isLondon ? "LSE" : isToronto ? "TOR" : "NMS"
  const tzName = isTokyo ? "Asia/Tokyo" : isLondon ? "Europe/London" : isToronto ? "America/Toronto" : "America/New_York"
  const offset = isTokyo ? 32400 : isLondon ? 0 : (nowSec >= 1793512800 ? -18000 : -14400) // Nov 1 2026 DST switch
  const tz = isTokyo ? "JST" : isLondon ? "GMT" : (offset === -18000 ? "EST" : "EDT")
  const type = isCrypto ? "CRYPTOCURRENCY" : isFx ? "CURRENCY" : isFuture ? "FUTURE" : isIndex ? "INDEX" : "EQUITY"
  const currency = isIndex ? "" : isTokyo ? "JPY" : isLondon ? "GBp" : isToronto ? "CAD" : "USD"

  // Anchor regular session to a weekday (Friday on Sat/Sun) so weekend quotes match real Yahoo behavior.
  const localDay = Math.floor((nowSec + offset) / 86400)
  const dow = new Date(localDay * 86400 * 1000).getUTCDay()
  const tradeDay = isCrypto ? localDay : dow === 0 ? localDay - 2 : dow === 6 ? localDay - 1 : localDay
  const dayStart = tradeDay * 86400 - offset
  const regStart = isCrypto ? nowSec - 86400 : dayStart + (isTokyo ? 9 * 3600 : isLondon ? 8 * 3600 : 9.5 * 3600)
  const regEnd = isCrypto ? nowSec : dayStart + (isTokyo ? 15.5 * 3600 : isLondon ? 16.5 * 3600 : 16 * 3600)
  const lastT = Math.max(regStart, Math.min(nowSec - (nowSec % 300), regEnd))
  const ts = [regStart, Math.max(regStart + 300, lastT - 300), Math.max(regStart + 600, lastT)]
  const drift = Math.sin(nowSec / 3600 + priceBase) * 2
  const p = Math.max(1, Number((priceBase + drift).toFixed(2)))
  const closes = [priceBase, Number(((priceBase + p) / 2).toFixed(2)), p]
  const reg = { start: regStart, end: regEnd, gmtoffset: offset, timezone: tz }

  return {
    meta: {
      symbol: sym,
      shortName: sym,
      exchangeName: exchange,
      exchangeTimezoneName: tzName,
      timezone: tz,
      gmtoffset: offset,
      currency,
      instrumentType: type,
      regularMarketPrice: p,
      chartPreviousClose: priceBase,
      regularMarketTime: ts[ts.length - 1],
      regularMarketVolume: 100000,
      currentTradingPeriod: { regular: reg },
      tradingPeriods: [[reg]]
    },
    timestamp: ts,
    indicators: { quote: [{ open: closes, high: closes, low: closes, close: closes, volume: [1000, 1000, 1000] }] }
  }
}

describe("headless 7-day DataEngine simulator", () => {
  test("maintains bounded memory, zero hidden/locked/screensOff fetches, and sane request budgets across 7 days and 500 user actions", () => {
    const startSec = Date.UTC(2026, 9, 30, 18, 0, 0) / 1000 // Fri 2026-10-30 14:00 EDT (pre-DST weekend)
    const endSec = startSec + 7 * 86400 // Fri 2026-11-06 13:00 EST (post-DST)
    const clock = makeSimClock(startSec)

    // Build 154 symbols spanning global exchanges, indices, FX, futures, and crypto.
    const baseSymbols = ["AAPL", "MSFT", "NVDA", "SPY", "^GSPC", "BTC-USD", "EURUSD=X", "GC=F", "7203.T", "SHEL.L", "SHOP.TO"]
    while (baseSymbols.length < 154) baseSymbols.push("US" + baseSymbols.length)
    let symbols = baseSymbols.slice()
    const priceOf = sym => 50 + (sym.charCodeAt(0) * 7 + sym.length * 13) % 400

    let surfaceOpen = false
    let pillInBar = true
    let screensOff = false
    let sessionLocked = false
    let soundsOn = false
    let activeRange = "1D"
    let featured = "AAPL"
    let barSymbol = "AAPL"
    let lastRemoved = ""
    let stormMode = "" // "", "429", "offline"

    let totalReqs = 0
    let hiddenReqs = 0
    let lockedOrOffReqs = 0
    let steadyClosedNonBarQuoteReqs = 0
    let coldBootWarmed = false
    let wakeBeforeDeadline = 0

    const batchTransport = spec => {
      const urls = []
      let includeHeaders = false
      for (const line of String(spec.stdin || "").split("\n")) {
        if (line === "include") includeHeaders = true
        else if (line.startsWith('url = "')) urls.push(line.slice(7, -1))
      }
      let stopped = false
      let idx = 0

      function serveOne(url) {
        totalReqs++
        if (screensOff || sessionLocked) lockedOrOffReqs++
        if (!surfaceOpen && !pillInBar) hiddenReqs++
        const now = clock.now()
        if (coldBootWarmed && !surfaceOpen && pillInBar && (url.includes("/v8/finance/chart/") || url.includes("/v7/finance/spark"))) {
          const mChart = /\/v8\/finance\/chart\/([^?]+)/.exec(url)
          const mSpark = /symbols=([^&]+)/.exec(url)
          const syms = mChart ? [decodeURIComponent(mChart[1])] : mSpark ? decodeURIComponent(mSpark[1]).split(",") : []
          const entries = engine.snapshot().entries
          if (syms.some(s => s !== barSymbol && !!entries[s])) steadyClosedNonBarQuoteReqs++
        }

        let status = 200, body = "", retryAfter = "", head = ""
        if (stormMode === "offline") {
          status = 0
        } else if (stormMode === "429") {
          status = 429
          retryAfter = "60"
          body = "Too Many Requests"
        } else if (url.includes("/v8/finance/chart/")) {
          const sym = decodeURIComponent(/\/v8\/finance\/chart\/([^?]+)/.exec(url)[1])
          body = JSON.stringify({ chart: { result: [makeChartBody(sym, now, priceOf(sym))] } })
        } else if (url.includes("/v7/finance/spark")) {
          const syms = decodeURIComponent(/symbols=([^&]+)/.exec(url)[1]).split(",")
          const result = syms.map(s => {
            const r = makeChartBody(s, now, priceOf(s))
            return { symbol: s, response: [{ meta: r.meta, timestamp: r.timestamp, indicators: { quote: [{ close: r.indicators.quote[0].close }] } }] }
          })
          body = JSON.stringify({ spark: { result } })
        } else if (url.includes("/instruments/")) {
          const syms = decodeURIComponent(/symbols=([^&]+)/.exec(url)[1]).split(",")
          body = JSON.stringify({ results: syms.map(s => ({ symbol: s, list_date: "2010-01-04" })) })
        } else if (url.includes("/marketdata/historicals/")) {
          const syms = decodeURIComponent(/symbols=([^&]+)/.exec(url)[1]).split(",")
          const barTime = new Date(Math.floor(now / 300) * 300 * 1000).toISOString()
          body = JSON.stringify({
            results: syms.map(s => ({
              symbol: s,
              historicals: [{ begins_at: barTime, open_price: "100", close_price: "101", high_price: "101", low_price: "100", volume: 50, session: "overnight", interpolated: false }]
            }))
          })
        } else if (url.includes("/marketdata/quotes/")) {
          const syms = decodeURIComponent(/symbols=([^&]+)/.exec(url)[1]).split(",")
          const tIso = new Date(now * 1000).toISOString()
          body = JSON.stringify({
            results: syms.map(s => ({ symbol: s, last_non_reg_trade_price: "101.25", venue_last_non_reg_trade_time: tIso, last_non_reg_trade_price_source: "boats" }))
          })
        } else if (url === "https://fc.yahoo.com") {
          status = 404; body = "404"
          if (includeHeaders) head = "HTTP/2 404\r\nSet-Cookie: A3=sim-cookie; Path=/\r\n\r\n"
        } else if (url.includes("/getcrumb")) {
          body = "sim-crumb"
        } else if (url.includes("/v7/finance/quote")) {
          const sym = decodeURIComponent(/symbols=([^&]+)/.exec(url)[1])
          body = JSON.stringify({ quoteResponse: { result: [{ symbol: sym, quoteType: "EQUITY", currency: "USD", regularMarketPrice: priceOf(sym), marketCap: 5e11, trailingPE: 25 }] } })
        } else if (url.includes("manifest.json")) {
          body = JSON.stringify({ version: "1.5.0" })
        }
        return { status, text: head + body, retryAfter, exitCode: status === 0 ? 28 : 0 }
      }

      const cancel = clock.after(5, () => {
        while (!stopped && idx < urls.length) {
          const i = idx++
          const ans = serveOne(urls[i])
          const raw = ans.text + "\n@@stonks " + i + " " + String(ans.status + 1000).slice(1) + " " + ans.exitCode + " " + ans.retryAfter
          for (const line of raw.split("\n")) {
            if (spec.onLine) spec.onLine(line)
          }
        }
        if (!stopped && spec.onExit) spec.onExit()
      })

      return {
        stop() {
          stopped = true
          cancel()
        }
      }
    }

    const screensClear = () => !screensOff && !sessionLocked
    const watchedList = () => (!screensClear() ? [] : Asks.watchedSymbols(symbols, pillInBar ? barSymbol : "", surfaceOpen))
    const chartedList = () => {
      const out = []
      if (surfaceOpen && featured) out.push(featured)
      if (pillInBar && barSymbol && out.indexOf(barSymbol) < 0) out.push(barSymbol)
      return out
    }

    const host = { now: clock.now, nowMs: clock.nowMs, after: clock.after, random: () => 0.1, batchTransport }
    const engine = DataEngine.createEngine({
      host,
      mayAsk: () => screensClear(),
      reading: () => symbols
    })
    engine.setCalendars(calendars, ["NMS", "NYQ", "ASE", "PCX", "BAT", "TXS", "TOR", "JPX", "HKG", "ASX"])
    engine.setSymbols(symbols)
    engine.setFeatured(featured)
    engine.setBarSymbol(barSymbol)
    engine.setCharted(chartedList())
    engine.setWatched(watchedList())
    engine.setOpen(surfaceOpen)
    engine.setReady(true)

    function syncContext() {
      engine.setOpen(surfaceOpen)
      engine.setFeatured(featured)
      engine.setBarSymbol(barSymbol)
      engine.setWatched(watchedList())
      engine.setCharted(chartedList())
      engine.setSymbols(symbols)
      if (surfaceOpen && activeRange !== "1D") {
        engine.requestHistory(featured, activeRange, false)
      }
    }

    function robinhoodCtx(snap, now) {
      const withPill = list => pillInBar && barSymbol && list.indexOf(barSymbol) < 0 ? list.concat([barSymbol]) : list
      return {
        open: surfaceOpen, pill: pillInBar, featured: surfaceOpen ? featured : barSymbol,
        quoteEntries: snap.entries, quotes: snap.quotes, yahooHole: snap.yahooHole,
        overnightSymbols: snap.overnightSymbols, listSymbols: withPill(symbols.slice(0, 20)),
        allSymbols: symbols, inSight: withPill(surfaceOpen ? symbols.slice(0, 12) : []),
        preview: "", previewShown: false, previewQuote: null,
        listDates: snap.listDateEntries, nights: snap.overnightEntries,
        lastTrades: snap.lastTradeEntries, probe: false,
        interval: 60, now, calendars
      }
    }

    function askStep() {
      const now = clock.now()
      engine.clearExpiredBudgets(now)
      if (!screensClear()) return
      const snap = engine.snapshot()
      const watched = watchedList()
      if (watched.length === 0) return

      const featuredForAsk = pillInBar ? barSymbol : featured
      const due = Asks.quotesDue(watched, snap.entries, snap.asked, snap.quotes, chartedList(), featuredForAsk, now, 60, Asks.calendarsAt(calendars, now))
      if (due.due.length > 0) engine.askQuotes(due.due, now, false)

      const rh = robinhoodCtx(snap, now)
      const over = Asks.overnightAsks(rh)
      const lt = Asks.lastTradeAsks(rh, over && !snap.overnightBusy ? over.trades : [])
      if (over) {
        if (over.listDates.length > 0) engine.fetchListDates(over.listDates, now)
        if (over.trades.length > 0) engine.fetchOvernight(over.trades, now)
      }
      if (lt.length > 0) engine.fetchLastTrade(lt, now)

      engine.forgetLeft(lastRemoved, now, 60)
    }

    // Complete cold-boot warm once while pill is visible.
    clock.advanceTo(startSec + 10)
    askStep()
    clock.advanceTo(startSec + 30)
    coldBootWarmed = true

    // Verify zero fetches when hidden, locked, or screensOff before main loop.
    pillInBar = false; surfaceOpen = false; syncContext()
    expect(Asks.clockWait(false, clock.nowMs(), clock.now(), [])).toBe(0)
    const beforeHidden = totalReqs
    clock.advanceTo(clock.now() + 600)
    askStep()
    clock.advanceTo(clock.now() + 30)
    expect(totalReqs).toBe(beforeHidden)

    pillInBar = true; syncContext()

    // Drive 7 days with discrete deadline steps + 500 user actions interleaved.
    const ranges = ["1D", "1W", "1M", "3M", "6M", "YTD", "1Y", "5Y", "ALL"]
    const removedSet = new Set()
    let actionCount = 0
    const actionInterval = Math.floor((endSec - clock.now()) / 500)
    let nextActionAt = clock.now() + actionInterval
    let closeSurfaceAt = 0

    const started = performance.now()
    while (clock.now() < endSec) {
      const now = clock.now()

      // Inject 429 refusal storm on Day 2 (60 s) and offline blackout on Day 4 (180 s).
      const dayOffset = now - startSec
      if (dayOffset >= 86400 && dayOffset < 86460) stormMode = "429"
      else if (dayOffset >= 3 * 86400 && dayOffset < 3 * 86400 + 180) stormMode = "offline"
      else {
        if (stormMode === "offline") engine.retryOfflineGates()
        stormMode = ""
      }

      if (surfaceOpen && closeSurfaceAt > 0 && now >= closeSurfaceAt) {
        surfaceOpen = false
        closeSurfaceAt = 0
        syncContext()
      }

      // Apply scheduled user actions (500 total across the 7 days).
      if (now >= nextActionAt && actionCount < 500) {
        const a = actionCount++
        nextActionAt = now + actionInterval
        const kind = a % 10
        if (kind === 0) { surfaceOpen = true; closeSurfaceAt = now + 180; syncContext() }
        else if (kind === 1) { surfaceOpen = false; closeSurfaceAt = 0; pillInBar = a % 20 !== 1; syncContext() }
        else if (kind === 2) { screensOff = true; syncContext() }
        else if (kind === 3) { screensOff = false; sessionLocked = (a % 30 === 3); syncContext() }
        else if (kind === 4) { sessionLocked = false; pillInBar = true; syncContext() }
        else if (kind === 5) {
          featured = symbols[a % symbols.length]
          barSymbol = symbols[(a + 3) % symbols.length]
          syncContext()
        } else if (kind === 6) {
          surfaceOpen = true
          closeSurfaceAt = now + 120
          activeRange = ranges[a % ranges.length]
          syncContext()
        } else if (kind === 7) {
          const prevSym = "TMP" + a
          engine.setPreview(prevSym, surfaceOpen)
          if (a % 2 === 0) {
            engine.promoteSymbol(prevSym)
            if (symbols.indexOf(prevSym) < 0) symbols.push(prevSym)
          } else {
            engine.setPreview("", false)
          }
          surfaceOpen = false
          closeSurfaceAt = 0
          syncContext()
        } else if (kind === 8 && symbols.length > 140) {
          const idx = symbols.length - 1
          const rem = symbols[idx]
          if (rem !== featured && rem !== barSymbol) {
            symbols.pop()
            lastRemoved = rem
            removedSet.add(rem)
            syncContext()
          }
        } else if (kind === 9) {
          soundsOn = !soundsOn
          if (surfaceOpen) engine.setFundamentalsWanted([featured], [featured])
        }
      }

      askStep()
      // Settle in-flight mock HTTP replies (5 ms) before computing the next idle deadline.
      clock.advanceTo(now + 1)

      // Compute next discrete clock deadline through the same shared pure helper Service.armClock uses.
      const settledNow = clock.now()
      const snap = engine.snapshot()
      const watched = watchedList()
      let deadlines = []
      if (screensClear() && (surfaceOpen || pillInBar || soundsOn)) {
        const featuredForAsk = pillInBar ? barSymbol : featured
        const due = Asks.quotesDue(watched, snap.entries, snap.asked, snap.quotes, chartedList(), featuredForAsk, settledNow, 60, Asks.calendarsAt(calendars, settledNow))
        const rh = robinhoodCtx(snap, settledNow)
        const visible = surfaceOpen ? chartedList() : (pillInBar ? [barSymbol] : [])
        deadlines = Asks.clockDeadlines({
          open: surfaceOpen, now: settledNow, dueAt: due.next,
          lastTradeDueAt: Asks.lastTradeNext(rh), overnightDueAt: Asks.overnightNext(rh),
          gates: [snap.gates.yahoo, snap.gates.robinhood, snap.gates.github],
          owed: snap.owed, quotes: snap.quotes, visible,
          soundsOn, featured: barSymbol, calendars
        })
      }
      const waitMs = Asks.clockWait(surfaceOpen, clock.nowMs(), settledNow, deadlines)
      if (!surfaceOpen && waitMs > 0) {
        const minDeadline = deadlines.filter(d => d > 0).reduce((m, d) => Math.min(m, d), Infinity)
        if (isFinite(minDeadline) && clock.nowMs() + waitMs < minDeadline * 1000) wakeBeforeDeadline++
      }

      // Advance to the earliest of next action, close timer, or clock deadline.
      const stepSec = waitMs > 0 ? Math.max(1, Math.ceil(waitMs / 1000)) : 900
      let target = Math.min(endSec, Math.min(nextActionAt, settledNow + stepSec))
      if (closeSurfaceAt > settledNow) target = Math.min(target, closeSurfaceAt)
      clock.advanceTo(Math.max(settledNow + 1, target))
    }

    // Final GC sweep after 25 hours so every removed symbol's TTL expires cleanly.
    lastRemoved = ""
    clock.advanceTo(endSec + 90000)
    engine.forgetLeft("", clock.now(), 60)

    const elapsedMs = performance.now() - started
    const finalSnap = engine.snapshot()

    expect(actionCount).toBe(500)
    expect(hiddenReqs).toBe(0)
    expect(lockedOrOffReqs).toBe(0)
    expect(steadyClosedNonBarQuoteReqs).toBe(0)
    expect(wakeBeforeDeadline).toBe(0)
    expect(Object.keys(finalSnap.histories).length).toBeLessThanOrEqual(40)

    // Removed symbols must not leak in any DataEngine map.
    for (const rem of removedSet) {
      expect(finalSnap.quotes[rem]).toBeUndefined()
      expect(finalSnap.entries[rem]).toBeUndefined()
      expect(finalSnap.nights[rem]).toBeUndefined()
      expect(finalSnap.overnightEntries[rem]).toBeUndefined()
      expect(finalSnap.lastTradeEntries[rem]).toBeUndefined()
      expect(finalSnap.listDateEntries[rem]).toBeUndefined()
      expect(finalSnap.fundamentals[rem]).toBeUndefined()
    }

    // Per-symbol Robinhood bars stay bounded across 7 days (pruned to <= 2 trading nights).
    for (const sym of Object.keys(finalSnap.nights)) {
      const bars = finalSnap.nights[sym].bars || []
      expect(bars.length).toBeLessThanOrEqual(400)
    }

    // Total 7-day requests stay well below runaway ceilings, and sim finishes fast.
    expect(totalReqs).toBeGreaterThan(20)
    expect(totalReqs).toBeLessThan(8000)
    expect(elapsedMs).toBeLessThan(5000)

    engine.destroy()
  })
})
