// Seeded hostile-input fuzzer and property suite for all remote parsers,
// saved-file readers, command parsers, chart geometry, and cross-surface
// figure consistency. Runs in <1 s on any fresh clone with no private fixtures.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { load } from "./load.js"

const root = join(import.meta.dirname, "..")
const Quote = load("Quote.js")
const History = load("History.js")
const Search = load("Search.js")
const Overnight = load("Overnight.js")
const Settings = load("Settings.js")
const Commands = load("Commands.js")
const Format = load("Format.js")
const Chart = load("Chart.js")
const Figures = load("Figures.js")
const Market = load("Market.js")
const calendars = JSON.parse(readFileSync(join(root, "calendars.json"), "utf8"))

// Deterministic PRNG (Mulberry32) so every failure reproduces cleanly.
function makeRng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const PROTO_KEYS = ["__proto__", "constructor", "prototype", "toString", "valueOf", "hasOwnProperty"]
const HOSTILE_STRINGS = [
  "", " ", "AAPL", "BRK-B", "7203.T", "^GSPC", "GC=F", "BTC-USD", "EURUSD=X",
  "<img src=https://evil.test/x>", "../../etc/passwd", "A\x00B", "A\x1b[31mB",
  "A\u202eB", "A\u2066B", "A\x85B", "A\u2028B", "A\uD800B", "A\uDC00B",
  "__proto__", "constructor", "toString", "all", " All ",
  "N".repeat(256), "0".repeat(400), "-1e309", "NaN", "Infinity",
  "2026-10-19T14:30:00Z", "+275760-09-13T00:00:00.000Z", "not-a-date",
  "[output]\ndirectory = ~/Shots\n", 'XDG_PICTURES_DIR="$HOME/Pics"\n'
]
const HOSTILE_NUMS = [
  0, -0, 1, -1, 0.0001, 100.25, 1e15, 1e16, 1e300, -1e300,
  NaN, Infinity, -Infinity, Number.MIN_VALUE, Number.MAX_SAFE_INTEGER,
  1791399600, 8.64e12, -8.64e12
]

function pick(rng, arr) { return arr[Math.floor(rng() * arr.length)] }

function randomValue(rng, depth = 0) {
  const kind = Math.floor(rng() * (depth >= 3 ? 6 : 10))
  if (kind === 0) return null
  if (kind === 1) return undefined
  if (kind === 2) return rng() < 0.5
  if (kind === 3) return pick(rng, HOSTILE_NUMS)
  if (kind === 4) return pick(rng, HOSTILE_STRINGS)
  if (kind === 5) return { length: 1e12, toString: null }
  if (kind === 6 || kind === 7) {
    const len = Math.floor(rng() * 6)
    const out = []
    for (let i = 0; i < len; i++) out.push(randomValue(rng, depth + 1))
    return out
  }
  const obj = {}
  const keys = Math.floor(rng() * 6)
  const names = [
    ...PROTO_KEYS, "symbol", "symbols", "meta", "result", "results", "chart", "spark",
    "timestamp", "indicators", "quote", "close", "open", "high", "low", "volume",
    "regularMarketPrice", "chartPreviousClose", "previousClose", "currency", "exchangeName",
    "exchange", "quoteType", "quotes", "historicals", "begins_at", "close_price", "session",
    "list_date", "lists", "list", "range", "order", "featured", "pinned", "version",
    "currentTradingPeriod", "tradingPeriods", "regular", "pre", "post", "start", "end",
    "gmtoffset", "timezone", "priceDigits", "verdict", "points", "receivedAt", "listed",
    "marketCap", "trailingPE", "epsTrailingTwelveMonths", "revenue", "financialCurrency"
  ]
  for (let i = 0; i < keys; i++) {
    const k = pick(rng, names)
    Object.defineProperty(obj, k, { value: randomValue(rng, depth + 1), enumerable: true, configurable: true, writable: true })
  }
  return obj
}

function makeValidChart(rng, sym, barCount) {
  const t0 = 1792416600 // 2026-10-19 09:30 NY (EDT, -14400)
  const step = 300
  const base = 10 + Math.floor(rng() * 50000) / 100
  const ts = []
  const opens = [], highs = [], lows = [], closes = [], vols = []
  let p = base
  for (let i = 0; i < barCount; i++) {
    ts.push(t0 + i * step)
    const delta = (rng() - 0.49) * Math.max(0.05, base * 0.008)
    const o = Math.max(0.01, p)
    p = Math.max(0.01, p + delta)
    opens.push(o)
    closes.push(p)
    highs.push(Math.max(o, p) * (1 + rng() * 0.002))
    lows.push(Math.max(0.01, Math.min(o, p) * (1 - rng() * 0.002)))
    vols.push(Math.floor(rng() * 500000))
  }
  const end = t0 + Math.max(barCount, 78) * step
  const period = { start: t0, end, gmtoffset: -14400, timezone: "EDT" }
  return {
    chart: {
      result: [{
        meta: {
          symbol: sym,
          shortName: sym + " Corp",
          exchangeName: "NMS",
          exchangeTimezoneName: "America/New_York",
          timezone: "EDT",
          gmtoffset: -14400,
          currency: "USD",
          instrumentType: "EQUITY",
          regularMarketPrice: p,
          chartPreviousClose: base,
          regularMarketTime: ts[ts.length - 1],
          regularMarketVolume: vols.reduce((a, b) => a + b, 0),
          currentTradingPeriod: { regular: period },
          tradingPeriods: [[period]]
        },
        timestamp: ts,
        indicators: { quote: [{ open: opens, high: highs, low: lows, close: closes, volume: vols }] }
      }]
    }
  }
}

describe("seeded parser and invariant fuzzer", () => {
  test("all remote parsers, config readers, and command parsers survive 1,500 hostile inputs without throwing or stalling", () => {
    const rng = makeRng(0x5704c515)
    const started = performance.now()
    const ranges = Object.keys(History.HISTORY_RANGES)

    for (let i = 0; i < 1500; i++) {
      const payload = randomValue(rng)
      const str = typeof payload === "string" ? payload : pick(rng, HOSTILE_STRINGS)

      const q = Quote.parseChart(payload, ["NMS"], 1792420000)
      if (q) {
        expect(typeof q.symbol).toBe("string")
        expect(q.price === null || (typeof q.price === "number" && isFinite(q.price))).toBe(true)
      }
      Quote.sparkResults(payload)
      Quote.sparkQuote(payload, null, ["NMS"], 1792420000)
      Quote.parseFundamentals(payload, ["AAPL"])
      Quote.keptFundamentals(payload)
      History.parseHistory(payload, pick(rng, ranges), ["NMS"])
      Search.parseSearch(payload)
      Overnight.overnightResults(payload)
      Overnight.overnightAnswer(payload, ["AAPL", "__proto__"], i % 2)
      Overnight.overnightAnswer([{ symbol: "AAPL", historicals: [{ begins_at: { toString: null }, close_price: { toString: null }, session: "overnight" }] }], ["AAPL"], 0)
      Overnight.lastTrades({ results: [{ symbol: "AAPL", venue_last_non_reg_trade_time: "2026-10-21T01:00:00Z", last_non_reg_trade_price: { toString: null } }] }, ["AAPL"])
      Overnight.lastTrades(payload, ["AAPL", "constructor"])
      Overnight.listDates(payload, ["AAPL", "toString"])
      Quote.keptQuotes(payload)
      Settings.readListsFile(str)
      Settings.fileSettings(payload)
      Commands.omasnapFolder(str)
      Commands.userDirsPictures(str)
      Commands.readScreenshotPrepare(str)
      Commands.readScreenshotCommit(str)
      Commands.screenshotPrepare(str, str, str, str, str, str)
      Commands.update(str, i % 2 === 0)
      Format.validSymbol(str)
      Format.fetchedText(str, 64)
      const bytes = new Uint8Array(16)
      for (let b = 0; b < bytes.length; b++) bytes[b] = Math.floor(rng() * 256)
      Format.validUtf8(bytes)
    }

    const elapsed = performance.now() - started
    expect(elapsed).toBeLessThan(1000)
  })

  test("adversarial 2,500-bar offer and stray runs parse in linear time (<50 ms)", () => {
    const t0 = 1792416600
    const n = 2500
    const ts = new Array(n)
    const open = new Array(n), high = new Array(n), low = new Array(n), close = new Array(n), vol = new Array(n)
    for (let i = 0; i < n; i++) {
      ts[i] = t0 + i * 10
      const p = i % 3 === 0 ? 50 : 100 + (i % 7) * 0.25
      open[i] = p; high[i] = p; low[i] = p; close[i] = p; vol[i] = i % 3 === 0 ? 0 : 100
    }
    const period = { start: t0, end: t0 + n * 10, gmtoffset: -14400, timezone: "EDT" }
    const chartJson = {
      chart: {
        result: [{
          meta: {
            symbol: "FAST", exchangeName: "NMS", currency: "USD", instrumentType: "EQUITY",
            regularMarketPrice: 101, chartPreviousClose: 100, regularMarketTime: ts[n - 1],
            currentTradingPeriod: { regular: period }, tradingPeriods: [[period]]
          },
          timestamp: ts,
          indicators: { quote: [{ open, high, low, close, volume: vol }] }
        }]
      }
    }

    const tChart = performance.now()
    const q = Quote.parseChart(chartJson, ["NMS"], ts[n - 1])
    const chartMs = performance.now() - tChart
    expect(q).not.toBeNull()
    expect(chartMs).toBeLessThan(50)

    const tHist = performance.now()
    const h = History.parseHistory(chartJson, "1W", ["NMS"])
    const histMs = performance.now() - tHist
    expect(h).not.toBeNull()
    expect(histMs).toBeLessThan(50)
  })

  test("packQuote -> keptQuotes round-trip is IEEE-754 lossless and Settings.fileSettings is idempotent while keeping unknown keys", () => {
    const rng = makeRng(0x1337c0de)
    const tickers = ["AAPL", "MSFT", "BRK-B", "7203.T", "SHEL.L", "NVDA", "SPY", "QQQ"]

    for (let i = 0; i < 40; i++) {
      const sym = tickers[i % tickers.length]
      const raw = makeValidChart(rng, sym, 12 + (i % 40))
      const q = Quote.parseChart(raw, ["NMS"], 1792430000)
      expect(q).not.toBeNull()

      const packed = Quote.packQuote(q)
      // Plain JSON verdict must not duplicate point arrays.
      if (packed.verdict) {
        expect(packed.verdict.times).toBeUndefined()
        expect(packed.verdict.closes).toBeUndefined()
      }
      const serialized = JSON.parse(JSON.stringify({ [sym]: { quote: packed, receivedAt: 1792430000, listed: i % 2 === 0 } }))
      const restored = Quote.keptQuotes(serialized)
      expect(restored[sym]).toBeDefined()
      expect(restored[sym].listed).toBe(i % 2 === 0)
      expect(restored[sym].quote.price).toBe(q.price)
      expect(restored[sym].quote.prevClose).toBe(q.prevClose)
      expect(restored[sym].quote.points).toEqual(q.points)
      expect(restored[sym].quote.verdict).toEqual(q.verdict)
    }

    // Settings idempotence + unknown-key preservation across randomized settings.
    for (let i = 0; i < 80; i++) {
      const syms = tickers.slice(0, 1 + Math.floor(rng() * tickers.length))
      const extraKey = "futureFlag_" + i
      const listExtraKey = "listMeta_" + i
      const raw = {
        version: 1,
        symbols: syms,
        featured: pick(rng, syms.concat(["MISSING", ""])),
        pinned: pick(rng, syms.concat(["", "BAD"])),
        range: pick(rng, ["1D", "1W", "1M", "1Y", "ALL", "BOGUS"]),
        order: pick(rng, ["manual", "pct", "symbol", "bad"]),
        reversed: rng() < 0.5,
        changeMode: pick(rng, ["pct", "abs", "bad"]),
        style: pick(rng, ["smooth", "retro", "bad"]),
        sounds: rng() < 0.5,
        checkUpdates: rng() < 0.5,
        refreshIntervalSec: pick(rng, [15, 60, 300, -5, 999999]),
        list: pick(rng, ["", "Core", "Missing"]),
        lists: [{ name: "Core", symbols: syms.slice(0, 2), order: "pct", [listExtraKey]: { kept: i } }],
        [extraKey]: [1, "kept", true]
      }
      const once = Settings.fileSettings(raw)
      const twice = Settings.fileSettings(once)
      expect(twice).toEqual(once)
      expect(once[extraKey]).toEqual([1, "kept", true])
      expect(once.lists[0][listExtraKey]).toEqual({ kept: i })
      const patched = Settings.withValues(once, { range: "1Y" })
      expect(patched[extraKey]).toEqual([1, "kept", true])
      expect(patched.lists[0][listExtraKey]).toEqual({ kept: i })
    }
  })

  test("chart geometries stay finite within [0, 1] and Hero/Pill/Row models agree on price, change, and tone", () => {
    const rng = makeRng(0xfeedface)
    for (let i = 0; i < 60; i++) {
      const sym = "SYM" + i
      const raw = makeValidChart(rng, sym, 4 + Math.floor(rng() * 70))
      const q = Quote.parseChart(raw, ["NMS"], 1792430000)
      expect(q).not.toBeNull()

      const day = Chart.lineDay(sym, q, null, calendars, 0)
      const geom = Chart.chartGeometry(day, calendars)
      expect(geom).not.toBeNull()
      expect(geom.baselineY === null || (isFinite(geom.baselineY) && geom.baselineY >= 0 && geom.baselineY <= 1)).toBe(true)
      for (const pt of geom.points) {
        expect(isFinite(pt.x) && pt.x >= 0 && pt.x <= 1).toBe(true)
        expect(isFinite(pt.y) && pt.y >= 0 && pt.y <= 1).toBe(true)
      }

      const h = History.parseHistory(raw, i % 2 === 0 ? "1Y" : "5Y", ["NMS"])
      const hg = History.historyGeometry(h, History.rangeEnds(h))
      if (hg) {
        for (const pt of hg.points) {
          expect(isFinite(pt.x) && pt.x >= 0 && pt.x <= 1).toBe(true)
          expect(isFinite(pt.y) && pt.y >= 0 && pt.y <= 1).toBe(true)
        }
      }

      // Hero/Pill (Figures.rowModel) and WatchlistRow (Figures.listRow) must agree exactly.
      for (const mode of ["pct", "abs"]) {
        const hero = Figures.rowModel(q, 0, mode, null)
        const row = Figures.listRow(q, mode, null, null, 0)
        expect(row.priceText).toBe(hero.priceText)
        expect(row.changeText).toBe(hero.changeText)
        expect(row.tone).toBe(hero.tone)
        expect(Market.freshnessWarns(Market.freshness({ status: "ok", receivedAt: 1792430000 }, q, 1792430010, 0, false, null, false, calendars))).toBe(false)
      }
    }
  })
})
