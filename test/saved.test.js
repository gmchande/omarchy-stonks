import { test, expect } from "bun:test"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { load, rules } from "./load.js"

// The rules read against Yahoo's and Robinhood's saved answers, which are
// private (test/fixtures; test/fixtures-dir.sh finds them). Without them it
// says why and exits 77, which test/unit.sh counts as a skip. The pure rules
// are model.test.js.
const found = Bun.spawnSync([join(import.meta.dir, "fixtures-dir.sh")])
// fixtures-dir.sh exits 1 for no saved answers; anything else is a failure.
if (found.exitCode === 1) {
  console.log(`SKIP saved.test.js: ${found.stderr.toString().trim()}`)
  process.exit(77)
}
if (!found.success) throw new Error(`fixtures-dir.sh failed (${found.exitCode}): ${found.stderr.toString().trim()}`)
const fixtures = found.stdout.toString().trim()
// The reader is in New York: an exchange's time is named
// with its zone only where that clock differs from the reader's.
process.env.TZ = "America/New_York"
// The rule files' names these tests read, under one name. A name two files
// define is read from its file (test/load.js).
const M = rules(["Format", "Quote", "Calendar", "Market", "CarriedClose", "Overnight", "Day", "History", "Fundamentals", "Figures", "Freshness",
  "Chart", "Settings", "Rows", "Search", "Asks"])

const fixture = name => JSON.parse(readFileSync(join(fixtures, name), "utf8"))
const calendars = JSON.parse(readFileSync(join(import.meta.dir, "..", "calendars.json"), "utf8"))
// The day the rows measure, as the list's header names it at `now`.
const sharedDay = (symbols, quotes, newest) => M.rowsSharedDay(symbols,
  Object.fromEntries(Object.entries(quotes).map(([s, quote]) => [s, { quote, newest: newest[s] }])), calendars)
const rowsDay = (symbols, quotes, newest, now) => M.rowsDayName(sharedDay(symbols, quotes, newest), now)
// Each listing's newest trade, as the service works them out one by one
// (`Chart.newestTradeOf`).
const newestTrades = (symbols, quotes, nights) => Object.fromEntries(symbols
  .map(s => [s, M.newestTradeOf(s, quotes[s], nights, calendars)]).filter(([, newest]) => newest))
// Robinhood's trades for `symbols` with no night trade in them: a US stock
// that doesn't trade at night, whose day is Yahoo's alone.
const noNight = symbols => Object.fromEntries(symbols.map(s => [s, { status: "ok", bars: [], from: null, through: null, at: 0 }]))
// The pill's hover past its symbol and move (`Figures.pillNote`), as the pill
// reads it with its own freshness: a refresh's answer, or one `status`.
const pillHover = (quote, newest, now, mode = "pct", retro = false, status = "ok") =>
  M.pillNote(quote, newest, M.freshness({ status }, quote, now, 0, false, newest, false), mode, calendars, retro)
// The header's status at full width, the first of its forms.
const marketStatus = (...args) => M.statusForms(...args)[0]
const US = calendars.calendars.US
const JPX = calendars.calendars.JPX
// The exchanges that trade in whole cents from $1, as the feeds read with.
const cents = M.centExchanges(calendars)
// A listing's cadence, by its calendar's reading, as askDue reads it.
const calNow = (q, now) => M.calendarNow(M.calendarFor(calendars, q), now)
const quoteCadence = (q, now, interval, charted) => M.quoteCadence(q, now, interval, charted, calNow(q, now))
const quote = M.parseChart(fixture("aapl.json"))
const shop = M.parseChart(fixture("shop-to.json"))
const btc = M.parseChart(fixture("btc-usd-day.json"))
const search = fixture("search.json")
const reg = quote.session.regular
const DAY = 24 * 3600

// A quote with only the points inside the regular session, so it reads as
// "still trading" for tests that need a live market.
function duringSession(q) {
  return { ...q, points: M.regularPoints(q) }
}
test("parseChart keeps the fields the panel needs", () => {
  const fields = q => ({ symbol: q.symbol, currency: q.currency, exchange: q.exchange, timezoneName: q.timezoneName, instrumentType: q.instrumentType, crypto: q.crypto })
  expect(fields(quote)).toEqual({ symbol: "AAPL", currency: "USD", exchange: "NASDAQ", timezoneName: "America/New_York", instrumentType: "EQUITY", crypto: false })
  expect(fields(shop)).toEqual({ symbol: "SHOP.TO", currency: "CAD", exchange: "TSX", timezoneName: "America/Toronto", instrumentType: "EQUITY", crypto: false })
  expect(fields(btc)).toEqual({ symbol: "BTC-USD", currency: "USD", exchange: "CRYPTO", timezoneName: "UTC", instrumentType: "CRYPTOCURRENCY", crypto: true })
  // Names as the company writes them, as search takes them: Yahoo's short
  // name is in capitals for SHOP.TO and cut at 31 characters for SPY.
  expect(shop.name).toBe("Shopify Inc.")
  expect(M.parseChart(fixture("spy-2026-09-11-day-prepost.json")).name).toBe("State Street SPDR S&P 500 ETF Trust")
  expect(M.parseChart(fixture("nest-2026-09-11-day-prepost.json")).name).toBe("Nest Holdings Inc")
})

test("the listing line names a pair's currency, and pence as pence", () => {
  expect(btc.name).toBe("Bitcoin USD")
  expect(M.listingMeta(btc)).toBe("CRYPTO · USD")
  expect(M.listingMeta(quote)).toBe("NASDAQ · USD")
  expect(M.listingMeta(shop)).toBe("TSX · CAD")
  // London quotes in pence, which Yahoo calls GBp: in the hero's capitals,
  // or read fast, that is GBP, and 3,648.00 reads as pounds.
  const london = M.parseChart(fixture("shel-l-day.json"))
  expect(london.currency).toBe("GBp")
  expect(M.listingMeta(london)).toBe("LSE · PENCE")
  expect(M.currencyLabel("GBp")).toBe("PENCE")
  // Its price stays in pence, never turned into pounds.
  expect(M.rowModel(london, 0, "pct").priceText).toBe("3,589.00")
  expect(M.pillPrice(london, M.rowModel(london, 0, "pct"))).toBe("3,589.00 PENCE")
})

test("a listing Yahoo names no currency for says its exchange alone, never USD", () => {
  const day = fixture("ftse-day.json")
  day.chart.result[0].meta.currency = null
  expect(M.listingMeta(M.parseChart(day))).toBe("FTSE")
})

test("parseChart drops a null close, even on the newest bar the stray filter never judges", () => {
  const json = fixture("aapl.json")
  const result = json.chart.result[0]
  const gone = quote.points[quote.points.length - 1].t
  result.indicators.quote[0].close[result.timestamp.indexOf(gone)] = null
  expect(M.parseChart(json).points.map(p => p.t)).toEqual(quote.points.map(p => p.t).filter(t => t !== gone))
})

test("across every saved intraday response the filter drops only those eleven bars", () => {
  const days = [
    ["aapl.json", []],
    ["aapl-2026-09-04-day-prepost.json", []],
    ["aapl-2026-09-04-day-regular.json", []],
    ["shop-to.json", []],
    // A continuous market gives the filter nothing to judge.
    ["btc-usd-day.json", []],
    ["nest-2026-09-11-day-prepost.json", [1789158000]],
    ["spy-2026-09-11-day-prepost.json", [1789156800]],
    ["msft-2026-09-11-day-prepost.json", [1789157100, 1789162200, 1789162500]],
    // BRK-B's after hours on Friday 2 October: 520.93, 489.66, 500.31, and
    // 489.66 between 502.80 and 502.65, 30, 5, 10, and 10 minutes apart.
    ["moments/listings-2026-10-03-1200/brk-b.json", [1790973900, 1790974200, 1790974800, 1790975400]],
    // JPM's after hours on Friday 16 October: 16:50 and 17:00 opened at
    // 339.83 and 339.52 and closed at 318.24, 16:55 missing, and 17:05
    // opened back at 339.50: left in, they end the sparkline in a spike.
    ["moments/power-user-2026-10-16/jpm.json", [1792183800, 1792184400]],
    // A cent or two under $2 is more than half a percent and still a trade:
    // PLUG's, AITX's at $0.0016 (a tick of 0.0001), and BOLT's 1.97 between
    // 1.98s all stay.
    ["moments/power-user-2026-10-16/plug.json", []],
    ["moments/power-user-2026-10-16/aitx.json", []],
    ["moments/listings-2026-10-07-1455/bolt.json", []],
    ["moments/listings-2026-10-08-1054/bolt.json", []]
  ]
  for (const [name, expected] of days) {
    const json = fixture(name)
    const result = json.chart.result[0]
    const parsed = M.parseChart(json, cents)
    const kept = parsed.points.map(point => point.t)
    const dropped = result.timestamp.filter((t, i) =>
      result.indicators.quote[0].close[i] !== null && kept.indexOf(t) < 0)
    expect([name, dropped]).toEqual([name, expected])
    expect([name, parsed.droppedTimes]).toEqual([name, expected])
  }
  // MSFT at 17:30 and 17:35 ET traded at 515.03 then 510.62 between 495.40 and
  // 495.01. The second opens where the first closed, so no single bar breaks
  // continuity; 17:40 opening at 495.20 gives the pair away. At 16:05 the
  // same shape sits one bucket after the bell, only 0.62% wide. The
  // neighbours stay.
  const msft = M.parseChart(fixture("msft-2026-09-11-day-prepost.json"))
  expect(msft.points.filter(p => [1789157400, 1789161900, 1789162800].indexOf(p.t) >= 0).map(p => p.p))
    .toEqual([495.3218, 495.4, 495.0108])
  // REED's after hours on Thursday 1 October: 21.63 at 18:25 and 21.30 at
  // 18:40 after 21.50 at 18:20, and the bar after opens back at 21.50: a thin
  // stock's own trades, BRK-B's shape two bars long. A mixed run is three.
  const reed = M.parseChart(fixture("moments/night/reed.json"))
  expect(reed.points.filter(p => p.t === 1790893500 || p.t === 1790894400).map(p => p.p)).toEqual([21.63, 21.3])
  // A real move across a gap stays: TOY rose from 325.33 at 09:10 on Monday
  // 5 October to 327.38, 327.90, and, 09:25 missing, 328.43 at 09:30, and
  // 09:35 opened back near 325. The bar after the gap opened from 327.90,
  // where the move had got to, so the gap is not bridged.
  const toy = M.parseChart(fixture("moments/live-2026-10-05/toy.json"))
  expect(toy.points.filter(p => p.t >= 1790946900 && p.t <= 1790947800).map(p => p.t))
    .toEqual([1790946900, 1790947200, 1790947800])
  // Progressive bar-by-bar replay across every saved intraday response with
  // `needOpen = false` and traded-bar `settled`: every stray bar is still
  // caught identically to full-day `parseChart`.
  const allDays = days.concat([["moments/live-2026-10-05/toy.json", [1790971500, 1790971800]]])
  for (const [name, expected] of allDays) {
    const json = fixture(name)
    const full = json.chart.result[0]
    const ts = full.timestamp || []
    const q = (full.indicators && full.indicators.quote && full.indicators.quote[0]) || {}
    let verdict = null
    let lastQuote = null
    for (let n = 2; n <= ts.length; n++) {
      const slice = {
        meta: full.meta,
        timestamp: ts.slice(0, n),
        indicators: { quote: [{ close: (q.close || []).slice(0, n) }] }
      }
      const sparked = M.sparkQuote(slice, verdict, cents, undefined, undefined, false)
      lastQuote = sparked.quote
      if (sparked.unjudged) {
        const chartSlice = {
          chart: { result: [{
            meta: full.meta,
            timestamp: ts.slice(0, n),
            indicators: { quote: [{
              close: (q.close || []).slice(0, n),
              open: (q.open || []).slice(0, n),
              volume: q.volume ? q.volume.slice(0, n) : undefined,
              high: q.high ? q.high.slice(0, n) : undefined,
              low: q.low ? q.low.slice(0, n) : undefined
            }] }
          }] }
        }
        const judged = M.parseChart(chartSlice, cents)
        verdict = judged.verdict
        lastQuote = judged
      }
    }
    expect([name, lastQuote.droppedTimes]).toEqual([name, expected])
  }
})

test("a bar with shares traded in it is a trade, never stray", () => {
  // TOY's climb into Friday 2 October's close, 15:50 and 15:55 on 38,404 and
  // 121,968 shares, opened back from at 16:05 by an after-hours trade: taken
  // for strays, the line would end the session 3.54 under the last trade.
  const toy = M.parseChart(fixture("moments/live-2026-10-05/toy.json"))
  const close = M.epochAt(US, "2026-10-02", "15:50")
  expect(toy.points.filter(p => p.t === close || p.t === close + 300).map(p => p.p)).toEqual([320.0400085449219, 320.8299865722656])
  // From that close, 320.77 at 16:00, Yahoo's 317.05 at 16:05 and 318.57 at
  // 16:10, no shares, the bar after each opening back at 320.77, are strays:
  // Robinhood's tape of those minutes has no trade until 319.80 at 16:25, its
  // price held at 320.77.
  expect(toy.droppedTimes).toEqual([close + 900, close + 1200])
})

test("a young listing shows only what traded: on its first day the IPO price, named, and nothing else before its first trade; its ranges from its first trade", () => {
  // ANT on Thursday 19 November, its first day: Yahoo sends its 83.00 IPO
  // price as its price, its close, its day's and its 52 weeks' low and high,
  // and in a bar at 09:35 with no shares, before its first trade at 11:45.
  // At 11:41 its IPO price is on top, named, with no move, no open, no low
  // or high and no bar: not 83.00 "As of 09:37" over "WED CLOSE 83.00 0.00%".
  const ipo = (hhmm, file) => fixture(`moments/ipo-2026-11-19-${hhmm}/${file}.json`)
  const listed = (hhmm, listDate) => M.withListDates({ ANT: M.parseChart(ipo(hhmm, "ant"), cents) }, { ANT: { listDate } }, M.epochAt(US, "2026-11-19", "12:00")).ANT
  const robinhood = M.listDates(ipo("1141", "robinhood-instruments"), ["ANT", "NBIS"])
  expect(robinhood).toEqual({ ANT: "2026-11-19", NBIS: "2011-05-24" })
  const lines = (q, hhmm) => M.heroLines(q, M.rowModel(q, 0, "pct"), null, M.epochAt(US, "2026-11-19", hhmm), q, calendars, "pct", false)
  const before = M.parseChart(ipo("1141", "ant"), cents)
  expect([before.price, before.dayOpen, before.dayLow, before.dayHigh, before.fiftyTwoWeekLow, before.fiftyTwoWeekHigh, before.points])
    .toEqual([null, null, null, null, null, null, []])
  expect([M.rowModel(before, 0, "pct").priceText, M.rowModel(before, 0, "pct").pct]).toEqual(["83.00", null])
  expect(lines(before, "11:41").close).toMatchObject({ label: "IPO PRICE", price: "" })
  const fresh = M.freshness({ status: "ok", receivedAt: 0 }, before, M.epochAt(US, "2026-11-19", "11:41"), 0, false, null, false)
  expect(M.freshnessText(fresh, before, calendars)).toBe("NOT TRADED YET")
  expect(M.dayNote(before, M.epochAt(US, "2026-11-19", "11:41"), calendars)).toBe("Not traded yet")
  const note = (q, mode, newest) => M.listingNote(q, M.rowModel(q, 0, mode, newest), mode)
  expect([note(before, "pct"), note(before, "open")]).toEqual(["Not traded yet · IPO price 83.00", "Not traded yet · IPO price 83.00"])
  // Its ranges then hold the IPO price twice, at the bell and at Yahoo's
  // live moment, as its day does (here its day's answer stands in for the
  // range's, from the same endpoint): no 0.00% from it, no 83.00 to 83.00,
  // but the IPO price on top, named, as on 1D.
  const early = M.viewChart("ANT", "1W", { ANT: before }, {}, { "ANT|1W": { status: "ok", history: M.parseHistory(ipo("1141", "ant"), "1W", cents) } }, {}, undefined, calendars).history
  const earlyView = M.historyRowModel(early, before, 0)
  expect([early.bars, earlyView.priceText, earlyView.pct, earlyView.periodLabel]).toEqual([[], "83.00", null, ""])
  expect(M.heroLines(before, earlyView, null, M.epochAt(US, "2026-11-19", "11:41"), before, calendars, "pct", false).close)
    .toMatchObject({ label: "IPO PRICE", price: "" })
  // At 11:52 its move counts from the IPO price, named as Robinhood's listing
  // date shows it is: not "WED CLOSE 83.00". Its open is its first trade's,
  // not the IPO price's bar, and its 52 weeks are Yahoo's, not from 83.00.
  const after = listed("1152", robinhood.ANT)
  expect([after.price, after.dayOpen, after.points.some(p => p.p === 83)]).toEqual([108.24, 111.5, false])
  expect(M.yearLine(after, null, null, after.points).range).toMatchObject({ lowText: "107.19", highText: "114.99" })
  expect(lines(after, "11:52")).toMatchObject({ close: { label: "IPO PRICE", price: "83.00" }, caption: { label: "TODAY" }, move: "+30.41%" })
  expect([note(after, "pct"), note(after, "open")]).toEqual(["From its IPO price, 83.00", ""])
  // The next morning's pre-market counts from its first close, so the pill
  // no longer names the IPO price, though its quote is still that day's.
  const evening = listed("1314", robinhood.ANT)
  const friday = { t: M.epochAt(US, "2026-11-20", "04:05"), p: 102, phase: "pre", base: M.regularClose(evening), stepped: true }
  expect(note(evening, "pct", friday)).toBe("")
  // A row's spark answer sends no shares: the chart answer's verdict leaves
  // the IPO price's bar out of its line too, and an unjudged IPO spark still
  // requests a chart even with `needOpen` off.
  const antSpark = M.sparkResults(ipo("1152", "spark")).ANT
  expect(M.sparkQuote(antSpark, null, cents, undefined, undefined, false).unjudged).toBe(true)
  const spark = M.sparkQuote(antSpark, after.verdict, cents)
  expect([spark.quote.points.length > 0, spark.quote.points.some(p => p.p === 83)]).toEqual([true, false])
  // A day that isn't its listing day names its close as any listing's.
  expect(lines(listed("1152", "2026-11-18"), "11:52").close.label).toBe("WED CLOSE")
  // A quote stays on its listing day until the next session, a Friday
  // listing's through the weekend and a Monday holiday: Thursday's, standing
  // in, still names its IPO price on the Tuesday morning after.
  const tuesday = M.withListDates({ ANT: M.parseChart(ipo("1152", "ant"), cents) }, { ANT: { listDate: robinhood.ANT } }, M.epochAt(US, "2026-11-24", "08:00")).ANT
  expect(lines(tuesday, "11:52").close.label).toBe("IPO PRICE")
  // Its ranges count from the IPO price that day, so say so: SINCE IPO, not
  // 1W, its start IPO 83.00, and no 83.00 low from the bar at 09:30.
  const quotes = { ANT: listed("1217", robinhood.ANT) }
  for (const [file, range] of [["5d", "1W"], ["1mo", "1M"], ["1y", "1Y"], ["max", "All"]]) {
    const entry = { status: "ok", history: M.parseHistory(fixture(`history/ant-2026-11-19-1217-${file}.json`), range, cents) }
    const history = M.viewChart("ANT", range, quotes, {}, { [`ANT|${range}`]: entry }, {}, undefined, calendars).history
    const line = M.rangeLine(history, M.rangeEnds(history, M.periodStats(history), quotes.ANT), quotes.ANT)
    expect([range, M.historyRowModel(history, quotes.ANT, 0).periodLabel, line.facts[0], history.bars.some(b => b.l === 83)])
      .toMatchObject([range, "SINCE IPO", { label: "IPO", value: "83.00" }, false])
    expect([range, M.barDay(history, history.start).date, M.baselineLegend(history, quotes.ANT)]).toEqual([range, "IPO PRICE", "┄ IPO PRICE 83.00"])
  }
  // From its second day Yahoo names its first trade at the bell, 09:30, yet
  // its All still opens with the IPO price's bar at 09:35: no 83.00 low and
  // no line from a price no share traded at, on any range.
  for (const hhmm of ["1300", "1640"]) {
    const day2 = M.parseChart(fixture(`moments/ipoday-2026-11-20-${hhmm}/ant.json`), cents)
    for (const [file, range] of [["5d", "1W"], ["1mo", "1M"], ["ytd", "YTD"], ["1y", "1Y"], ["5y", "5Y"], ["max", "All"]]) {
      const history = M.parseHistory(fixture(`history/ant-2026-11-20-${hhmm}-${file}.json`), range, cents)
      const line = M.rangeLine(history, M.rangeEnds(history, M.periodStats(history), day2), day2)
      expect([hhmm, range, history.bars.some(b => b.l === 83), line.range.lowText === "83.00"]).toEqual([hhmm, range, false, false])
    }
  }

  // WREN, first traded Friday 16 October: Yahoo's 1W and 1M open with its
  // 18.00 offer at 09:30, no shares traded, its first trade 23.00 at 11:45.
  // 1W must not say "18.00 23.00", nor drop the week's 23.875 high on
  // 257,049 shares among 11 bars as strays; nor 1M "18.00 23.88", nor 3M
  // and the 52-week line "19.75 23.88".
  const set = "moments/premarket-2026-10-23-0622/"
  const quote = M.parseChart(fixture(set + "wren.json"), cents)
  expect(M.yearLine(quote).range).toMatchObject({ lowText: "19.75", highText: "23.88" })
  for (const [file, range] of [["wren-1w", "1W"], ["wren-1m", "1M"], ["wren-3m", "3M"]]) {
    const history = M.parseHistory(fixture(set + file + ".json"), range, cents)
    const ends = M.rangeEnds(history, M.periodStats(history), quote)
    expect([range, M.rangeLine(history, ends, quote).range]).toMatchObject([range, { lowText: "19.75", highText: "23.88" }])
    expect([range, history.droppedTimes, history.bars.some(b => b.l === 18)]).toEqual([range, [], false])
    expect([range, M.historyRowModel(history, quote, 0).periodLabel]).toEqual([range, "SINCE 16 OCT 2026"])
  }
})

test("the lines under the chart hold room for every range held for the stock, not only the one on show", () => {
  // FIG on Sunday 1 November at 21:48: its day ran 21.00 to 22.29, its All,
  // once fetched, 16.60 to 142.92, a digit wider. Another stock's range and
  // a failed fetch hold no room.
  const fig = M.parseChart(fixture("moments/gap-2026-11-01-2148/fig.json"))
  const all = M.parseHistory(fixture("history/fig-max.json"), "All")
  const held = {
    "FIG|All": { status: "ok", history: all },
    "FIG|1M": { status: "failed", history: null },
    "AAPL|1W": { status: "ok", history: all }
  }
  expect(M.heldLines(held, "FIG", fig).map(line => [line.title, line.range.lowText, line.range.highText, line.range.widest]))
    .toEqual([["ALL", "16.60", "142.92", "888.88"]])
})

test("a day with no bar says nothing against the trade its quote holds, and a thin day's note counts every trade of its day", () => {
  // WREN at 09:37 on Friday 23 October: Yahoo's quote is its 09:30 trade,
  // 20.62 on 366 shares, and its day has no bar: no "No trades today"
  // under "1D 20.62 20.62 VOL 366".
  const wren = M.parseChart(fixture("moments/bell-2026-10-23-0937/wren.json"), cents)
  expect([wren.points.length, wren.price, wren.volume]).toEqual([0, 20.62, 366])
  expect(M.dayNote(wren, M.epochAt(US, "2026-10-23", "09:37"), calendars)).toBe("")
  // CVR untraded on Friday 16 October, its quote Wednesday's, still says
  // so, and names the day once the chart shows an earlier one.
  const cvr = M.parseChart(fixture("moments/power-user-2026-10-16/cvr.json"), cents)
  expect(M.dayNote(cvr, M.epochAt(US, "2026-10-16", "14:09"), calendars)).toBe("No trades today")
  expect(M.dayNote(cvr, M.epochAt(US, "2026-10-17", "12:00"), calendars)).toBe("No trades on Fri")
  // A Sunday night trade counts toward Monday's total, even when the
  // chart has no trades of its own. The empty chart still spans the session.
  const monday = M.parseChart(fixture("moments/watch-2026-10-26-1800/cvr.json"))
  const cvrNight = traded("watch-2026-10-26-1800", fixture("moments/watch-2026-10-26-1800/robinhood-day.json").results.map(r => r.symbol)).CVR
  const sundayTrade = { t: at("2026-10-25", "21:00"), p: 10.2, s: "overnight" }
  const thin = (points, through = cvrNight.through) => M.dayChart({ ...monday, points }, { ...cvrNight, bars: [sundayTrade], through }, calendars).day
  const evening = at("2026-10-26", "20:30")
  expect([thin(monday.points.slice(-1)), thin([])].map(day => [day.points.length, M.dayNote(day, evening, calendars)]))
    .toEqual([[1, ""], [0, "Traded only at Sun 21:00"]])
  expect(M.chartSpan(thin([], at("2026-10-26", "19:55")))).toMatchObject({ start: at("2026-10-26", "09:30"), end: at("2026-10-26", "16:00") })
})

test("the headline uses the regular quote or labels the last chart trade with its time", () => {
  expect(M.headlineQuote(quote)).toEqual({ price: quote.price, t: quote.marketTime, source: "quote" })
  expect(M.regularClose(quote)).toBe(quote.price)
  const regular = M.regularPoints(quote)
  const noMeta = { ...quote, price: null }
  expect(M.headlineQuote(noMeta)).toEqual({ price: regular[regular.length - 1].p, t: regular[regular.length - 1].t, source: "chart" })
  const noTime = { ...quote, marketTime: null }
  expect(M.headlineQuote(noTime)).toEqual({ price: quote.price, t: null, source: "quote" })
  const untimed = M.freshness({ status: "ok" }, noTime, quote.marketTime, 0)
  expect(untimed.asOf).toBeNull()
  expect(untimed.live).toBe(false)
  expect(M.freshnessText(untimed, noTime, calendars)).toBe("TIME UNKNOWN")
  expect(M.freshnessText({ ...untimed, state: "saved" }, noTime, calendars)).toBe("TIME UNKNOWN")
  expect(M.freshnessText({ ...untimed, state: "failed" }, noTime, calendars)).toBe("REFRESH FAILED · TIME UNKNOWN")
  expect(M.freshnessText({ ...untimed, state: "overdue" }, noTime, calendars)).toBe("NOT UPDATING · TIME UNKNOWN")
  const nothing = { ...quote, price: null, points: [] }
  expect(M.headlineQuote(nothing)).toBeNull()
  expect(M.regularClose(nothing)).toBeNull()
  // A constructed omission, not a claim that this capture lacked metadata.
  const night = M.parseChart(fixture("moments/listings-2026-10-07-0100/nest.json"))
  const now = Date.UTC(2026, 9, 7, 5) / 1000
  for (const omitted of [{ price: null }, { price: null, marketTime: null }]) {
    const fallback = { ...night, ...omitted }
    const fresh = M.freshness({ status: "ok" }, fallback, now, 0)
    expect(M.headlineQuote(fallback)).toEqual({ price: 249.77999877929688, t: 1791316500, source: "chart" })
    expect(M.freshnessText(fresh, fallback, calendars)).toBe("LAST TRADE · TUE 15:55")
    expect(M.freshnessWarns(fresh)).toBe(false)
    expect(M.freshnessText({ ...fresh, now: fresh.asOf }, fallback, calendars)).toBe("LAST TRADE · 15:55")
    expect(M.freshnessText({ ...fresh, state: "failed" }, fallback, calendars)).toBe("REFRESH FAILED · LAST TRADE · TUE 15:55")
    expect(M.freshnessText({ ...fresh, state: "overdue" }, fallback, calendars)).toBe("NOT UPDATING · LAST TRADE · TUE 15:55")
  }
  expect(M.freshnessText(M.freshness({ status: "ok" }, night, now, 0), night, calendars)).toBe("")
})

const sep4 = M.parseChart(fixture("aapl-2026-09-04-day-prepost.json"))
const sep4Reg = sep4.session.regular

test("a bucket stamped at the bell is post-market, unless it holds the closing trade, and the quote a second later is the close, as is a trade at the close's price seconds after the bell", () => {
  const regular = M.regularPoints(sep4)
  expect(regular.length).toBe(78)
  expect(regular[regular.length - 1].t).toBe(sep4Reg.end - 300)
  const atBell = sep4.points.find(p => p.t === sep4Reg.end)
  expect(atBell).toBeDefined()
  expect(M.chartGeometry(sep4).points.find(p => p.x === M.chartGeometry(sep4).ticks[0]).ext).toBe(true)
  // The closing quote one second after the bell is still the regular quote,
  // not the bell bucket's 319.92.
  expect(M.headlineQuote(sep4)).toEqual({ price: 319.97, t: sep4Reg.end + 1, source: "quote" })
  // CVR on Monday 26 October traded twice: at 13:10 for 10.55, and its
  // close at 16:00 for 9.82, down 6.48% with a bear. The bell's bucket holds
  // that closing trade, so the dot sits on it, below the dashed line, the
  // line's bright part ends there, and a scrub there reads the close.
  const cvr = M.viewChart("CVR", "1D", { CVR: savedDay("watch-2026-10-26-1800", "cvr") }, {}, {}, noNight(["CVR"]), calendars).day
  const geometry = M.chartGeometry(cvr)
  const dot = M.newestPoint(geometry)
  expect([geometry.points.length, geometry.points.indexOf(dot), dot.y > geometry.baselineY]).toEqual([2, 1, true])
  const rest = M.rowModel(cvr, 0, "pct")
  expect([rest.priceText, rest.changeText, M.animalKind(rest)]).toEqual(["9.82", "\u22126.48%", "bear"])
  const scrub = M.rowModel(cvr, cvr.points[1].t, "pct")
  expect([scrub.priceText, M.animalKind(scrub)]).toEqual(["9.82", "bear"])
  expect(marketStatus(cvr, at("2026-10-26", "18:00"), cvr.points[1].t, calendars)).toBe("At 16:00 · Closing bell")
  // The trade at 13:10 reads its own price, not the close.
  expect(M.rowModel(cvr, cvr.points[0].t, "pct").priceText).toBe("10.55")
  // Thursday 29 October at 20:20: PSIX made no after-hours trade. Yahoo's
  // answer ends on its closing trade at 16:00:00 and its live moment at
  // 16:00:13, at the close's price: that is the close, not an after-hours
  // trade, so nothing is on top but the close. BLDP traded after hours to
  // 17:55, and the pill's hover names its session.
  const night = "night-2026-10-29-2020"
  const quotes = { PSIX: savedDay(night, "psix"), BLDP: savedDay(night, "bldp") }
  expect(quotes.PSIX.points.at(-1).t - quotes.PSIX.session.regular.end).toBe(13)
  expect(M.pointSession(quotes.PSIX, quotes.PSIX.points.at(-1))).toBe("reg")
  const tops = newestTrades(["PSIX", "BLDP"], quotes, noNight(["PSIX", "BLDP"]))
  expect([tops.PSIX || null, pillHover(quotes.BLDP, tops.BLDP, answeredAt(night))]).toEqual([null, "after hours"])
})

test("after the close, the session's last trade reads the close at the bell, and the bucket after it reads itself", () => {
  // London on Wednesday 7 October, fetched 14:55 New York: its last regular
  // bucket is 16:25 at 3,646.50, its close 3,648.00 stamped 17:20:32 BST,
  // after its 16:30 and 16:35 buckets. A row's dot sits at the bell, where
  // the line runs on to the bucket after it.
  const london = M.parseChart(fixture("moments/listings-2026-10-07-1455/shel.l.json"))
  const bell = london.session.regular.end
  expect(london.marketTime).toBeGreaterThan(bell)
  expect(M.readingAt(london, bell - 300)).toEqual({ price: 3648, t: bell, close: true, at: bell })
  expect(marketStatus(london, at("2026-10-07", "14:55"), bell - 300, calendars)).toBe("At 16:30 BST · Closing bell")
  expect(M.readingAt(london, bell)).toEqual({ price: 3657, t: bell, close: false, at: bell })
})

test("a scrub reads the trade at or before it, from the day's first trade through Tokyo's lunch to its last", () => {
  // Toyota on Wednesday 7 October, its whole day: 30 morning trades, the
  // last 11:30's at 2,915, then none until 12:30's at 2,917, and the day
  // closing at 2,900.50 at 15:30, after its last trade, 15:20's, where its
  // line ends and a row's dot sits.
  const toyota = M.parseChart(fixture("overnight/sweep-2026-10-07-1455/7203.t.json"))
  const pts = toyota.points
  const read = t => M.readingAt(toyota, t)
  const reopen = pts.findIndex((p, i) => i > 0 && p.t - pts[i - 1].t > 1800)
  expect([pts.length, reopen, pts[reopen - 1].p, pts[reopen].p]).toEqual([65, 30, 2915, 2917])
  expect(read(pts[0].t - 60)).toEqual({ price: 2930.5, t: pts[0].t - 60, close: false, at: null })
  expect(read(pts[0].t)).toEqual({ price: 2939.5, t: pts[0].t, close: false, at: pts[0].t })
  expect(read(pts[3].t + 30)).toEqual({ price: 2927.5, t: pts[3].t + 30, close: false, at: pts[3].t })
  expect(read(pts[reopen].t - 1800).price).toBe(2915)
  expect(read(pts[reopen].t).price).toBe(2917)
  expect(read(pts[pts.length - 1].t)).toEqual({ price: 2900.5, t: toyota.session.regular.end, close: true, at: pts[pts.length - 1].t })
})

test("a scrub inside Tokyo's lunch draws no dot, as the line and the chimes leave it, and the header says the lunch break; either side of it the dot is on the line", () => {
  const toyota = M.parseChart(fixture("overnight/sweep-2026-10-07-1455/7203.t.json"))
  const pts = M.chartGeometry(toyota, calendars).points
  const reopen = pts.findIndex(p => p.brk)
  const [morning, afternoon] = [pts[reopen - 1], pts[reopen]]
  const chime = load("ChartSound.js").lineBars({ points: pts })
  const inside = [0.01, 0.5, 0.99].map(f => morning.x + (afternoon.x - morning.x) * f)
  expect(inside.map(x => [M.yAt(pts, x), chime(x)])).toEqual(inside.map(() => [null, -1]))
  expect([M.yAt(pts, morning.x), M.yAt(pts, afternoon.x)]).toEqual([morning.y, afternoon.y])
  const beforeLunch = (pts[reopen - 2].x + morning.x) / 2
  expect(M.yAt(pts, beforeLunch)).toBeCloseTo((pts[reopen - 2].y + morning.y) / 2, 9)
  const jst = clock => Date.parse(`2026-10-07T${clock}:00+09:00`) / 1000
  expect(["11:00", "12:00", "12:29", "13:00"].map(clock => marketStatus(toyota, jst("14:55"), jst(clock), calendars)))
    .toEqual(["At 11:00 JST · Market open", "At 12:00 JST · Lunch break", "At 12:29 JST · Lunch break", "At 13:00 JST · Market open"])
})

// Smooth's replay of `day`, from its first trade to its last over 2 s, as a
// surface plays it (ChartMotion's `replay`), heard against the line drawn:
// where each bar's fundamental rises (its amplitude over 40 ms, every 4 ms,
// up a twelfth of the loudest's against 40 ms before), each bar's own, so
// bars struck together are each heard. `wrong` holds the strikes of a bar
// the line didn't have in the 80 ms before or the 20 ms after, as the
// strikes' 45 ms spacing and the window allow; `unstruck` the moves onto a
// bar the line then holds 45 ms or more not heard as that bar's strike;
// `inBreak` the strikes that start where the line lifts.
function smoothHeard(day) {
  const sound = load("ChartSound.js")
  const geometry = M.chartGeometry(day, calendars), pts = geometry.points
  const from = M.fractionAtTime(day, day.points[0].t), to = M.fractionAtTime(day, M.lastTradeTime(day))
  const s = sound.smooth(geometry, from, to, 2).samples, rate = sound.RATE, penta = sound.PENTATONIC
  const place = t => sound.placeAt(t, from, to, 2)
  // The line's height at `x`, null where it lifts (`brk`), the trade before
  // a stretch with no trade across it (`untraded`).
  const lineY = x => {
    if (x <= pts[0].x) return pts[0].y
    const k = pts.findIndex((p, i) => i > 0 && p.x >= x)
    if (k < 0) return pts.at(-1).y
    const [a, b] = [pts[k - 1], pts[k]]
    if (b.brk && x > a.x && x < b.x) return null
    if (b.untraded && x < b.x) return a.y
    return a.y + (b.y - a.y) * (x - a.x) / Math.max(1e-9, b.x - a.x)
  }
  const barAt = t => {
    if (t > 2) return -2
    const y = lineY(place(t))
    return y === null ? -1 : Math.round((1 - Math.max(0, Math.min(1, y))) * (penta.length - 1))
  }
  const span = 960, hop = 96, amp = penta.map(() => []), coef = penta.map(f => 2 * Math.cos(2 * Math.PI * f / rate))
  let top = 0
  for (let at = 0; at + span < s.length; at += hop) {
    penta.forEach((_, b) => {
      let q1 = 0, q2 = 0
      for (let k = 0; k < span; k++) {
        const q0 = coef[b] * q1 - q2 + s[at + k] * (0.5 - 0.5 * Math.cos(2 * Math.PI * k / span))
        q2 = q1; q1 = q0
      }
      const a = Math.sqrt(Math.max(0, q1 * q1 + q2 * q2 - coef[b] * q1 * q2))
      amp[b].push(a)
      top = Math.max(top, a)
    })
  }
  // A rise under half the window's greatest is another bar heard through
  // it, and one bar's rises within 40 ms of its strike are that strike.
  const strikes = [], lastOf = []
  for (let w = 0; w < amp[0].length; w++) {
    const rises = penta.map((_, c) => (amp[c][w] - (w >= 10 ? amp[c][w - 10] : 0)) / top)
    const most = Math.max(...rises), t = (w * hop + span / 2) / rate
    rises.forEach((rise, c) => {
      if (rise <= 0.08 || rise < most / 2 || (lastOf[c] !== undefined && t - lastOf[c] <= 0.04)) return
      lastOf[c] = t
      strikes.push({ t, bar: c })
    })
  }
  strikes.sort((a, b) => a.t - b.t)
  const around = (t, before, after) => {
    const bars = []
    for (let u = t - before; u <= t + after; u += 0.002) bars.push(barAt(u))
    return bars
  }
  const inBreak = strikes.filter(st => around(st.t, 0.025, 0.02).every(b => b === -1))
  const wrong = strikes.filter(st => !inBreak.includes(st) && !around(st.t, 0.08, 0.02).includes(st.bar))
  const runs = []
  for (let v = 0; v <= 2; v += 0.002) {
    const held = barAt(v), run = runs.at(-1)
    if (!run || run.bar !== held) runs.push({ bar: held, from: v, to: v })
    else run.to = v
  }
  // Heard from 20 ms before the move to 65 ms after: the gap's 45 ms and
  // the window's give.
  const moves = runs.filter(r => r.bar >= 0 && r.to - r.from >= 0.045)
  const unstruck = moves.filter(r => !strikes.some(st => st.bar === r.bar && st.t >= r.from - 0.02 && st.t <= r.from + 0.065))
  const breakMs = runs.filter(r => r.bar === -1).reduce((sum, r) => sum + (r.to - r.from) * 1000, 0)
  return { geometry, place, strikes, wrong, moves, unstruck, inBreak, breakMs }
}

// Nine strikes in ten are the bar under the line, and nine of ten held
// moves are struck.
const followsLine = heard => {
  expect(heard.strikes.length).toBeGreaterThanOrEqual(5)
  expect(heard.wrong.length).toBeLessThanOrEqual(heard.strikes.length * 0.1)
  expect(heard.unstruck.length).toBeLessThanOrEqual(heard.moves.length * 0.1)
}

test("smooth's replay strikes the scrub's chimes: the bar under the line as the replay moves along it", () => {
  followsLine(smoothHeard(quote))
})

test("smooth's replay of Tokyo's day strikes no bar across lunch, where the chart draws nothing, and the bar under the line either side", () => {
  // Toyota on Monday 19 October, its line stopping for lunch below the
  // close and starting again above it.
  const heard = smoothHeard(savedDay("demo-2026-10-19-1146", "7203.t"))
  expect(heard.breakMs).toBeGreaterThan(100)
  expect(heard.inBreak).toEqual([])
  followsLine(heard)
})

test("smooth's replay of a thin night follows the line through its trades", () => {
  // TOY at 00:36 on Monday 5 October: Friday, then Sunday night's five
  // trades where the clock puts each, the line running on from Friday
  // across the weekend that takes no room, and holding each trade until
  // the next.
  const day = dayAt("live-2026-10-05", "toy").day
  const heard = smoothHeard(day)
  const tonight = heard.geometry.points.filter((p, i) => day.points[i].t >= at("2026-10-04", "20:00"))
  expect([tonight.length, heard.geometry.points.some(p => p.brk)]).toEqual([5, false])
  followsLine(heard)
})

test("retro colours each column by its own price's side of the close, as smooth does: SHOP.TO's day a hair under it, on the close's row, is down", () => {
  // SHOP.TO closed at 194.60 against a close of 194.62: its last trades
  // round onto the close's row in a chart 300 by 80 of 3-pixel cells.
  const geometry = M.chartGeometry(shop, calendars), g = M.retroGrid(geometry, 300, 80, 3, 1)
  const side = []
  for (const p of geometry.points) side[Math.min(g.columns - 1, Math.floor(p.x * g.columns))] = p.y <= geometry.baselineY
  const hugging = side.map((up, c) => up === false && g.levels[c] === g.baseRow ? c : -1).filter(c => c >= 0)
  expect(hugging.length).toBeGreaterThan(0)
  expect(hugging.map(c => g.above[c])).toEqual(hugging.map(() => false))
  expect(side.map((up, c) => up === undefined ? undefined : g.above[c])).toEqual(side)
})

test("the day is drawn whole, and its range holds the previous close", () => {
  const spy = M.parseChart(fixture("spy-2026-09-11-day-prepost.json"))
  const spyReg = spy.session.regular
  const geo = M.chartGeometry(spy)
  expect(geo.start).toBe(spy.points[0].t)
  expect(geo.start).toBeLessThan(spyReg.start)
  expect(geo.points[0].ext).toBe(true)
  expect(geo.points[0].x).toBe(0)
  expect(geo.points.filter(p => !p.ext).length).toBe(78)
  expect(geo.points.filter(p => p.ext).length).toBe(109)
  // The last regular trade is the 15:55 bucket, one five-minute step before
  // the bell tick.
  expect(geo.ticks[0] - geo.points.filter(p => !p.ext).at(-1).x).toBeCloseTo(300 / (geo.end - geo.start), 10)
  // SPY gapped up on 11 September: the session traded 763.97 to 766.31, more
  // than six points above the 757.83 previous close, and only the pre-market
  // climbs between them: the session alone would leave the line in the top
  // fifth over an empty chart.
  expect(geo.lo).toBeLessThan(757.83)
  expect(geo.hi).toBeGreaterThan(766.31)
  const lowest = Math.max(...geo.points.map(p => p.y))
  const highest = Math.min(...geo.points.map(p => p.y))
  expect(lowest - highest).toBeGreaterThan(0.5)
  expect(geo.baselineY).toBeGreaterThan(lowest)
  // While the session trades, the axis ends at the bell, and time and
  // position map onto each other; before the axis there is no cursor.
  const live = duringSession(quote)
  expect(M.chartGeometry(live)).toMatchObject({ ticks: [], end: reg.end })
  expect(M.timeAtFraction(live, 0)).toBe(reg.start)
  expect(M.timeAtFraction(live, 1)).toBe(reg.end)
  expect(M.fractionAtTime(live, reg.start + 3.25 * 3600)).toBeCloseTo(0.5, 5)
  expect(M.fractionAtTime(live, reg.start - 60)).toBe(-1)
  expect(M.newestPoint(null)).toBeNull()
})

test("sessionPhase follows the bells the exchange announced", () => {
  // The periods are trusted: an empty series does not make a holiday.
  const q = { ...quote, points: [] }
  expect(M.sessionPhase(q, q.session.pre.start + 60)).toBe("pre")
  expect(M.sessionPhase(q, reg.start + 60)).toBe("opening")
  expect(M.sessionPhase(q, reg.start + 2 * 3600)).toBe("open")
  expect(M.sessionPhase(q, reg.start + 2.75 * 3600)).toBe("lunch")
  expect(M.sessionPhase(q, reg.end - 30 * 60)).toBe("power")
  expect(M.sessionPhase(q, reg.end - 60)).toBe("closing")
  expect(M.sessionPhase(q, q.session.post.start + 60)).toBe("post")
  expect(M.sessionPhase(q, q.session.post.end + 3600)).toBe("closed")
  expect(M.sessionPhase(q, reg.start + 5 * DAY)).toBe("weekend")
  // The lunch lull is a New York thing.
  expect(M.sessionPhase({ ...q, timezoneName: "Europe/London" }, reg.start + 2.75 * 3600)).toBe("open")
})

// Saudi's exchange trades Sunday to Thursday, 10:00 to 15:00 at UTC+3. No
// saved answer is from one, so Toyota's day is moved to Sunday 25 October's
// session there, priced to 11:45.
test("a session on a Sunday trades, and its evening is closed, not the weekend", () => {
  const json = fixture("7203-t-day.json")
  const r = json.chart.result[0]
  const sunday = Date.UTC(2026, 9, 25) / 1000
  const start = sunday + 7 * 3600, end = sunday + 12 * 3600, noon = sunday + 9 * 3600
  const shift = start - r.meta.currentTradingPeriod.regular.start
  r.timestamp = r.timestamp.map(t => t + shift).filter(t => t <= noon - 900)
  for (const k of Object.keys(r.indicators.quote[0])) r.indicators.quote[0][k] = r.indicators.quote[0][k].slice(0, r.timestamp.length)
  const p = { timezone: "AST", gmtoffset: 10800 }
  const periods = { pre: { ...p, start, end: start }, regular: { ...p, start, end }, post: { ...p, start: end, end } }
  Object.assign(r.meta, { symbol: "2222.SR", exchangeName: "SAU", timezone: "AST", exchangeTimezoneName: "Asia/Riyadh",
    gmtoffset: 10800, currency: "SAR", regularMarketTime: noon - 900, currentTradingPeriod: periods,
    tradingPeriods: { pre: [[periods.pre]], regular: [[periods.regular]], post: [[periods.post]] } })
  const q = M.parseChart(json, cents, noon)
  // At noon its price is 15 minutes old: asked for each minute, and its age
  // said.
  expect(M.sessionPhase(q, noon)).toBe("open")
  expect(quoteCadence(q, noon, 60, false)).toBe(60)
  expect(M.freshness({ status: "ok", answeredAt: noon - 5 }, q, noon, 0, false)).toMatchObject({ state: "aged" })
  // The Saturday before is the weekend; Sunday after the bell is closed.
  expect(M.sessionPhase(q, start - DAY)).toBe("weekend")
  expect(M.sessionPhase(q, end + 3600)).toBe("closed")
})

test("crypto is always open, never sees a weekend, reads its last 24 hours everywhere, and still reports quote age", () => {
  const t = btc.session.regular.start + 3600
  expect(M.sessionPhase(btc, t)).toBe("always")
  expect(M.sessionPhase(btc, t + 5 * DAY)).toBe("always")
  expect(marketStatus(btc, t, 0, calendars)).toBe("Open around the clock")
  const ok = { status: "ok", receivedAt: t - 5 }
  expect(M.freshness(ok, { ...btc, marketTime: t - 10 }, t, 0)).toMatchObject({ state: "fresh", live: true })
  expect(M.freshness(ok, { ...btc, marketTime: t - 500 }, t, 0)).toMatchObject({ state: "aged", live: false })
  // Bitcoin's two-day answer at 13:22 New York on 28 October: its day is the
  // last 24 hours, from the price 24 hours before the newest, not Yahoo's
  // UTC day, which restarts at 20:00 New York with one trade. The move
  // beside the price, a row's and the pill's, the dashed line, the day's
  // open, low and high all read those 24 hours; the chart fills the width,
  // the dot on the newest trade.
  const raw = fixture("moments/coin-2026-10-28-1322/btc-usd.json").chart.result[0]
  const q = raw.indicators.quote[0]
  const bars = raw.timestamp.map((t, i) => ({ t, p: q.close[i], h: q.high[i], l: q.low[i] })).filter(b => b.p !== null)
  const ago = bars.filter(b => b.t <= bars.at(-1).t - DAY).at(-1)
  const coin = M.parseChart({ chart: { result: [raw] } }, cents)
  // Its low and high are its bars' since then, which a close can miss.
  const since = bars.filter(b => b.t > ago.t)
  const low = Math.min(ago.p, ...since.map(b => b.l))
  const high = Math.max(ago.p, ...since.map(b => b.h))
  expect([coin.points[0].t, coin.points.at(-1).t, coin.prevClose, coin.dayOpen, coin.dayLow, coin.dayHigh])
    .toEqual([ago.t, bars.at(-1).t, ago.p, ago.p, low, high])
  expect(low < Math.min(...since.map(b => b.p)) || high > Math.max(...since.map(b => b.p))).toBe(true)
  expect(ago.t).toBeLessThan(Date.UTC(2026, 9, 28) / 1000)
  // Its volume is Yahoo's, already the last 24 hours, never its bars' sum.
  expect(coin.volume).toBe(raw.meta.regularMarketVolume)
  const row = M.rowModel(coin, 0, "pct")
  expect([row.changeText, row.periodLabel, M.dayTitle(coin, M.exchangeDay(coin, coin.marketTime)),
    rowsDay(["BTC-USD"], { "BTC-USD": coin }, {}, coin.marketTime)])
    .toEqual([M.pct((coin.price - ago.p) / ago.p * 100), "24H", "24H", "24H"])
  const line = M.chartGeometry(coin)
  expect([M.dayBase(coin), line.points[0].x, line.points.at(-1).x, M.newestPoint(line)]).toEqual([ago.p, 0, 1, line.points.at(-1)])
  // A coin never closes: the line under its chart names the price 24 hours
  // ago, scrubbed or at rest.
  const today = M.exchangeDay(coin, coin.marketTime)
  expect(M.dayBaselineText(coin, today, calendars)).toBe("24H AGO " + M.money(ago.p, coin.priceDigits))
  // An answer that doesn't reach back 24 hours, a one-day answer, has no
  // price 24 hours ago: its quote stays Yahoo's UTC day, titled as a day.
  expect([btc.rolling, btc.prevClose, M.dayTitle(btc, M.exchangeDay(btc, btc.marketTime))])
    .toEqual([undefined, fixture("btc-usd-day.json").chart.result[0].meta.chartPreviousClose, "1D"])
})

test("after the close the header names the day and the next open from the calendar", () => {
  // Saturday 5 September 2026 with Friday's response: the countdown must not
  // go to Monday 7 September, which Nasdaq closed for Labor Day.
  const saturday = 1788582233
  const short = JSON.parse(JSON.stringify(calendars))
  short.calendars.US.validThrough = "2026-09-06"
  const rows = [
    // Friday evening: the regular close is named so 16:00 is not read as the
    // end of trading, then the post-market ends.
    [sep4.session.post.start + 1800, calendars, "After hours · closed at 16:00"],
    [sep4.session.post.end + 60, calendars, "Closed · opens Tue 09:30"],
    [saturday, calendars, "Weekend · opens Tue 09:30"],
    [1788793200, calendars, "Labor Day · opens Tue 09:30"],
    // Standard time, and a closure that keeps its opens verb.
    [M.epochAt(US, "2026-11-26", "12:00"), calendars, "Thanksgiving Day · opens Fri 09:30"],
    [M.epochAt(US, "2027-06-18", "12:00"), calendars, "Juneteenth · opens Mon 09:30"],
    // Past validThrough the schedule is unknown, and the header says so.
    [saturday, short, "Weekend · market hours unknown"]
  ]
  for (const [now, cals, expected] of rows) expect([now, marketStatus(sep4, now, 0, cals)]).toEqual([now, expected])
})

// The readers every exchange's clock is pinned for, and an answer as Yahoo
// sends it once the exchange's clocks have changed: its `gmtoffset` and
// zone are the new ones, and each period keeps its own day's.
const READERS = ["America/New_York", "Europe/London", "Asia/Tokyo", "Asia/Kolkata"]
const readAs = (zone, fn) => {
  process.env.TZ = zone
  try { return fn() } finally { process.env.TZ = "America/New_York" }
}
const sentAt = (json, gmtoffset, timezone) => {
  const copy = structuredClone(json)
  Object.assign(copy.chart.result[0].meta, { gmtoffset, timezone })
  return copy
}

test("the popular indexes Yahoo files under their own codes keep their exchange's hours", () => {
  // ^N225 under Osaka, ^FTSE under FTSE Index, ^RUT under Chicago Options,
  // and the TSX Composite under Toronto: through Tokyo's lunch the Nikkei
  // must not say "Market closes in 3h 30m" nor be asked every minute, and
  // after each close each says when it opens.
  const n225 = M.parseChart(fixture("first-day-2026-10-14/n225-day.json"))
  const lunch = n225.session.regular.start + 2.75 * 3600
  expect(marketStatus(n225, lunch, 0, calendars)).toBe("Lunch break · reopens 12:30 JST · in 45m")
  expect(quoteCadence(n225, lunch, 60, false)).toBe(15 * 60)
  const closed = q => marketStatus(q, q.session.regular.end + 4 * 3600, 0, calendars)
  expect(closed(n225)).toBe("Closed · opens Thu 09:00 JST")
  const ftse = M.parseChart(fixture("ftse-day.json"))
  expect(closed(ftse)).toBe("Closed · opens Wed 08:00 BST")
  expect(closed(M.parseChart(fixture("rut-day.json")))).toBe("Closed · opens Wed 09:30")
  expect(closed(M.parseChart(fixture("gsptse-day.json")))).toBe("Closed · opens Wed 09:30")
  // ^VIX keeps Chicago's hours, which no calendar has; FTSE's global
  // indexes, filed under FTSE Index too, are calculated while any of their
  // markets trade, not on London's days.
  expect(closed(M.parseChart(fixture("vix-day.json")))).toBe("Closed")
  expect(closed({ ...ftse, symbol: "GEISAC.FGI" })).toBe("Closed")
})

test("an exchange's time names its zone only where the reader's clock differs", () => {
  const tokyo = M.parseChart(fixture("7203-t-day.json"))
  const evening = tokyo.session.regular.end + 3 * 3600
  const aapl = M.parseChart(fixture("aapl.json"))
  // Saturday 31 October: New York's clocks go back that night.
  const saturday = M.epochAt(US, "2026-10-31", "12:00")
  const tokyoNext = () => marketStatus(tokyo, evening, 0, calendars)
  expect(readAs("America/New_York", tokyoNext)).toMatch(/^Closed · opens \w{3} 09:00 JST$/)
  expect(readAs("Asia/Tokyo", tokyoNext)).toMatch(/^Closed · opens \w{3} 09:00$/)
  // Nasdaq's Monday open, after the clocks change: nothing to name in New
  // York or Toronto; London, already on GMT, is told it is EST.
  const usNext = () => marketStatus(aapl, saturday, 0, calendars)
  expect(readAs("America/New_York", usNext)).toBe("Weekend · opens Mon 09:30")
  expect(readAs("America/Toronto", usNext)).toBe("Weekend · opens Mon 09:30")
  expect(readAs("Europe/London", usNext)).toBe("Weekend · opens Mon 09:30 EST")
  // A listing with no calendar names its zone as Yahoo does; "AS OF" too.
  const btc = M.parseChart(fixture("btc-usd-day.json"))
  expect(M.freshnessText({ state: "aged", asOf: btc.marketTime, now: btc.marketTime }, btc)).toBe("AS OF 18:32 UTC")
})

test("an exchange's time across a change of clocks reads by its own day's clock, for every reader", () => {
  // A listing with a calendar: an answer fetched after New York's clocks go
  // back (EST) holds a close from before (EDT): 09:30 reads 09:30, not
  // 08:30 EST.
  const aapl = { ...M.parseChart(fixture("aapl.json")), gmtoffset: -18000, zoneName: "EST" }
  const close = at("2026-10-30", "16:00")
  // Sydney's clocks went forward on 4 October: today's 1M answer is sent in
  // AEDT, and its periods keep each day's own, so the 10:00 AEST open of 21
  // September reads 10:00, not 11:00 AEDT.
  const bhp = M.parseHistory(fixture("history/bhp-ax-1mo.json"), "1M")
  // Ranges, a day, and closes fetched before 25 October (XETRA, Madrid) and
  // 1 November (Nasdaq, Chicago, OTC), each also as Yahoo sends it after.
  // Madrid's close is stamped 17:35:26, past its periods' end at 17:30.
  const nest = fixture("history/nest-1mo.json")
  const sap = fixture("history/sap-de-5d.json")
  const vix = fixture("vix-day.json")
  const aitx = fixture("moments/power-user-2026-10-16/aitx.json")
  const day = fixture("aapl.json")
  const iag = fixture("moments/cents-2026-10-17/iag.mc.json")
  const sides = [[nest, sentAt(nest, -18000, "EST")], [sap, sentAt(sap, 3600, "CET")],
    [vix, sentAt(vix, -21600, "CST")], [aitx, sentAt(aitx, -18000, "EST")], [day, sentAt(day, -18000, "EST")],
    [iag, sentAt(iag, 3600, "CET")]]
  for (const reader of READERS) readAs(reader, () => {
    // New York's own clock is named only to the other readers.
    const edt = reader === "America/New_York" ? "" : " EDT"
    expect(M.freshnessText({ state: "aged", asOf: close, now: close }, aapl, calendars)).toBe("AS OF 16:00" + edt)
    expect(M.historyScrubForms(bhp, bhp.bars[0])[0]).toBe("21 SEP 10:00 AEST · 60.56")
    expect(M.historyScrubForms(bhp, bhp.bars[bhp.bars.length - 2])[0]).toBe("20 OCT 16:00 AEDT · 59.50")
    for (const [n, s, v, a, d, m] of [sides.map(side => side[0]), sides.map(side => side[1])]) {
      const month = M.parseHistory(n, "1M")
      const week = M.parseHistory(s, "1W")
      const chicago = M.parseChart(v)
      const otc = M.parseChart(a)
      const nasdaq = M.parseChart(d)
      expect(M.historyScrubForms(month, month.bars[0])[0]).toBe("12 AUG 09:30" + edt + " · 233.17")
      expect(M.historyScrubForms(week, week.bars[0])[0]).toBe("14 OCT 09:00 CEST · 196.32")
      expect(M.freshnessText({ state: "aged", asOf: chicago.marketTime, now: chicago.marketTime + DAY }, chicago, calendars)).toBe("AS OF TUE 09:35 CDT")
      expect(M.freshnessText({ state: "aged", asOf: otc.marketTime, now: otc.marketTime + DAY }, otc, calendars)).toBe("AS OF FRI 16:00" + edt)
      const madrid = M.parseChart(m)
      expect(M.freshnessText({ state: "aged", asOf: madrid.marketTime, now: madrid.marketTime + DAY }, madrid, calendars)).toBe("AS OF FRI 17:35 CEST")
      // The day's lunch lull is New York's noon, whichever clock the
      // answer was sent by.
      const noon = nasdaq.session.regular.start + 2.5 * 3600
      expect(marketStatus(nasdaq, nasdaq.session.post.end, noon, calendars)).toBe("At 12:00" + edt + " · Lunch lull")
    }
  })
})

test("a weeknight after post-market leads with closed and the next open", () => {
  const q = {
    ...duringSession(quote),
    session: {
      pre: { start: M.epochAt(US, "2026-09-17", "04:00"), end: M.epochAt(US, "2026-09-17", "09:30") },
      regular: { start: M.epochAt(US, "2026-09-17", "09:30"), end: M.epochAt(US, "2026-09-17", "16:00") },
      post: { start: M.epochAt(US, "2026-09-17", "16:00"), end: M.epochAt(US, "2026-09-17", "20:00") }
    },
    points: [
      { t: M.epochAt(US, "2026-09-17", "04:00"), p: quote.prevClose },
      { t: M.epochAt(US, "2026-09-17", "15:55"), p: quote.price },
      { t: M.epochAt(US, "2026-09-17", "19:55"), p: quote.price + 1 }
    ]
  }
  const nextPre = M.epochAt(US, "2026-09-18", "04:00")
  for (const clock of ["20:01", "23:59"]) {
    const now = M.epochAt(US, "2026-09-17", clock)
    expect(marketStatus(q, now, 0, calendars)).toBe("Closed · opens Fri 09:30")
  }
  for (const clock of ["00:01", "03:59"]) {
    const now = M.epochAt(US, "2026-09-18", clock)
    expect(marketStatus(q, now, 0, calendars)).toBe("Closed · opens Fri 09:30")
  }
  // At 04:00 the next day's pre-market opens by the US calendar, matching
  // `inExtendedHours` and the waking animal even while Thursday's quote is held.
  expect(marketStatus(q, nextPre, 0, calendars)).toBe("Pre-market · opens in 5h 30m")
  const geometry = M.chartGeometry(q)
  expect(geometry.end).toBe(q.points[q.points.length - 1].t)
})

test("a listing's prices take the decimals they need, decided once from its headline price", () => {
  // On a market that trades in whole cents from $1 (the US), cents there,
  // or Yahoo's hint where coarser; elsewhere the hint. The hint at least
  // and four significant digits under 1; none from 10,000 up. The hints are
  // the real ones (SHIB-USD 5, DOGE-USD 5, AITX 4, LUMN 4, BRK-A 2).
  const shown = (price, hint, inCents) => M.money(price, M.priceDigits(price, hint, inCents))
  expect(shown(5.41e-6, 5)).toBe("0.000005410")
  // However small: a ten-decimal cap's 1.234e-11 is not 0.
  expect(shown(1.234e-11, 8)).toBe("0.00000000001234")
  expect(shown(0.08711, 5)).toBe("0.08711")
  expect(shown(0.5, 2)).toBe("0.5000")
  expect(shown(0.0016, 4)).toBe("0.001600")
  // Yahoo's hint of 4 under $5 read "4.6500" on the row and the hero; after
  // hours, PLUG's sub-penny 1.3891 reads in cents too.
  for (const [name, price] of [["lumn", "4.65"], ["plug", "1.38"]]) {
    const q = M.parseChart(fixture("moments/power-user-2026-10-16/" + name + ".json"), cents)
    expect([name, M.rowModel(q, 0, "pct").priceText]).toEqual([name, price])
  }
  expect(shown(1.3891, 4, true)).toBe("1.39")
  // Off the US a listing over $1 trades finer than a cent and keeps Yahoo's
  // hint, its tick too: XRP-USD at 1.3065 and IAG at 4.927 EUR in Madrid,
  // each with a hint of 4, read four decimals and move by 0.0001. In cents,
  // a coin's real moves would hide, and two cents of XRP would be 1.5% to
  // the stray filter.
  for (const [name, price] of [["xrp-usd", "1.3065"], ["iag.mc", "4.9270"]]) {
    const json = fixture("moments/cents-2026-10-17/" + name + ".json")
    const q = M.parseChart(json, cents)
    expect([name, M.rowModel(q, 0, "pct").priceText, M.answerTick(json.chart.result[0].meta, [], cents)]).toEqual([name, price, 0.0001])
  }
  expect(shown(235.62, 2)).toBe("235.62")
  expect(shown(759748.25, 2)).toBe("759,748")
  expect(shown(2900.5, undefined)).toBe("2,900.50")
  // A coin's day and every scrub of it are in the headline's decimals.
  const shib = M.parseChart(fixture("moments/listings-2026-10-08-1054/shib-usd.json"))
  expect(shib.priceDigits).toBe(9)
  expect(M.rowModel(shib, 0, "pct").priceText).toBe("0.000005410")
  expect(M.rowModel(shib, shib.points[3].t, "pct").priceText).toMatch(/^0\.00000\d{4}$/)
  // Its tick is never coarser than its second significant digit: Yahoo's
  // hint of 5 decimals makes it 0.00001, twice its price.
  const shibMeta = fixture("moments/listings-2026-10-08-1054/shib-usd.json").chart.result[0].meta
  expect([shibMeta.priceHint, M.answerTick(shibMeta, [], cents)]).toEqual([5, 1e-7])
  // A move in money keeps the price's decimals: none where the price shows
  // none, and a coin's decimals where it has more; its colour agrees with what
  // is drawn.
  expect(M.signedMoney(-2105.766, 0)).toBe("\u22122,106")
  expect(M.changeText({ abs: -2e-8, pct: -0.37 }, "abs", 9)).toBe("\u22120.000000020")
  expect(M.changeTone({ abs: -2e-8, pct: -0.37 }, "abs", 9)).toBe("down")
  expect(M.changeTone({ abs: -2e-8, pct: -0.37 }, "abs")).toBe("flat")
})

test("rowModel shows the regular close at rest and the trade under the finger", () => {
  const view = (t, mode, q = quote) => {
    const v = M.rowModel(q, t, mode)
    return { price: v.price, priceText: v.priceText, changeText: v.changeText, tone: v.tone, dayUp: v.dayUp }
  }
  // aapl.json ends on an after-hours trade (324.72); at rest the row shows
  // the close, and the change mode moves only the change.
  const close = { price: 325.13, priceText: "325.13", tone: "up", dayUp: true }
  expect(view(0, "pct")).toEqual({ ...close, changeText: "+2.61%" })
  expect(view(0, "abs")).toEqual({ ...close, changeText: "+8.28" })
  // Since the open: from the OPEN the info line shows, 316.98.
  expect(view(0, "open")).toEqual({ ...close, changeText: "+2.57%" })
  // The rows carry the mode's word inline. Percent and amount carry none.
  expect(M.rowModel(quote, 0, "open")).toMatchObject({ changeLine: "+2.57% open", periodLabel: "SINCE OPEN" })
  expect(M.rowModel(quote, 0, "abs")).toMatchObject({ changeLine: "+8.28", periodLabel: "" })
  // Scrubbing reads the trade at that moment and holds it until the next;
  // the direction is the moment's too, so the bull and bear follow a scrub.
  const mid = quote.points[40]
  const scrubbed = { price: 316.23, priceText: "316.23", changeText: "\u22120.20%", tone: "down", dayUp: false }
  expect(view(mid.t, "pct")).toEqual(scrubbed)
  expect(view(mid.t + 30, "pct")).toEqual(scrubbed)
  // Before the first trade the row reads the previous close.
  expect(view(quote.points[0].t - 60, "pct")).toEqual({ price: 316.85, priceText: "316.85", changeText: "0.00%", tone: "flat", dayUp: true })
  // Open mode can turn the change down while the day is still up.
  const flip = {
    ...quote, prevClose: 100, price: 105, marketTime: reg.end - 30, dayOpen: 110,
    points: [{ t: reg.start + 60, p: 110 }, { t: reg.end - 60, p: 105 }]
  }
  expect(view(0, "open", flip)).toMatchObject({ price: 105, tone: "down", dayUp: true })
  // The pill's animal reads the day against its close in every mode.
  expect([M.animalKind(M.rowModel(flip, 0, "open")), M.animalKind(M.rowModel(flip, 0, "pct"))]).toEqual(["bull", "bull"])
  // With no data nothing is invented: no price, no change, no direction.
  const nothing = { ...quote, price: null, marketTime: null, points: [] }
  expect(view(0, "pct", nothing)).toMatchObject({ priceText: "—", changeText: "—", dayUp: null })
  expect(M.rowModel(nothing, 0, "open").changeLine).toBe("—")
  // The scrub has no last trade to stop at, rather than failing.
  expect(M.lastTradeTime(nothing)).toBeNull()
  expect(M.rowModel(nothing, 0, "pct")).toMatchObject({ pct: null, asOf: null })
  const emptyHistory = { symbol: "AAPL", range: "1Y", interval: "1d", baseline: null, bars: [] }
  expect(M.historyRowModel(emptyHistory, nothing, 0).dayUp).toBeNull()
})

test("the header's status says whether the market is open, and where the finger is while scrubbing", () => {
  const q = duringSession(quote)
  expect(marketStatus(q, reg.start + 2 * 3600, 0, calendars)).toBe("Market closes in 4h 30m")
  expect(marketStatus(q, reg.start - 600, 0, calendars)).toBe("Pre-market · opens in 10m")
  expect(marketStatus(q, q.session.pre.start - 600, 0, calendars)).toBe("Market opens in 5h 40m")
  expect(marketStatus(quote, quote.session.post.start + 60, 0, calendars)).toBe("After hours · closed at 16:00")
  expect(marketStatus(q, reg.start + 2 * 3600, reg.start + 3600)).toBe("At 10:30 · Market open")
  expect(marketStatus(q, reg.start + 2 * 3600, reg.start + 2.75 * 3600)).toBe("At 12:15 · Lunch lull")
  // At rest the day's named moments lead too, as they do while scrubbing.
  expect(marketStatus(q, reg.start + 600, 0, calendars)).toBe("Opening bell · closes in 6h 20m")
  expect(marketStatus(q, reg.start + 2.75 * 3600, 0, calendars)).toBe("Lunch lull · closes in 3h 45m")
  expect(marketStatus(q, reg.end - 40 * 60, 0, calendars)).toBe("Power hour · closes in 40m")
  expect(marketStatus(q, reg.end - 3 * 60, 0, calendars)).toBe("Closing bell · closes in 3m")
  // With less room, each says its time alone: the session is named on the
  // line under the price, and a scrub's moment goes before its time.
  expect(M.statusForms(quote, quote.session.post.start + 60, 0, calendars)).toEqual(["After hours · closed at 16:00", "Closed at 16:00"])
  expect(M.statusForms(q, reg.start - 600, 0, calendars)).toEqual(["Pre-market · opens in 10m", "Opens in 10m"])
  expect(M.statusForms(q, reg.start + 2 * 3600, reg.start + 3600)).toEqual(["At 10:30 · Market open", "At 10:30"])
})

test("extendedStack labels the trade after the bell against the close", () => {
  expect(M.extendedStack(quote)).toEqual({ price: "324.72", changeText: "\u22120.13%", tone: "down", label: "AFTER HOURS", time: "", stale: false })
  expect(M.extendedStack(duringSession(quote))).toBeNull()
  // With the change as an amount, this line takes the hero's unit, not a
  // percent beside the hero's "+1.99"; since the open it stays a percent
  // from the close.
  expect(M.extendedStack(quote, null, 0, null, "abs")).toMatchObject({ price: "324.72", changeText: "\u22120.41", tone: "down" })
  expect(M.extendedStack(quote, null, 0, null, "open")).toEqual(M.extendedStack(quote))
  const close = M.regularClose(quote)
  const last = quote.points[quote.points.length - 1]
  const echo = { ...quote, points: [...quote.points.slice(0, -1), { t: last.t, p: close + 0.001 }] }
  expect(M.extendedStack(echo)).toBeNull()
})

test("a change that rounds to nothing has no sign and no direction", () => {
  expect(M.pct(0)).toBe("0.00%")
  expect(M.pct(0.004)).toBe("0.00%")
  expect(M.pct(-0.004)).toBe("0.00%")
  expect(M.pct(0.005)).toBe("+0.01%")
  expect(M.signedMoney(0)).toBe("0.00")
  expect(M.signedMoney(-0.001)).toBe("0.00")
  expect(M.money(-0.001)).toBe("0.00")
  expect(M.lookSigns(M.pct(0), true)).toBe("0.00%")
  expect(M.changeTone({ abs: 0, pct: 0 }, "pct")).toBe("flat")
  // Each mode judges its own figure as drawn: a big stock's +1.20 can be
  // 0.00%, flat in percent and up in amount.
  expect(M.changeTone({ abs: 0.004, pct: 0.00004 }, "abs")).toBe("flat")
  expect(M.changeTone({ abs: 1.2, pct: 0.004 }, "pct")).toBe("flat")
  expect(M.changeTone({ abs: 1.2, pct: 0.004 }, "abs")).toBe("up")
  expect(M.changeTone({ abs: -3, pct: -2 }, "open")).toBe("down")
  expect(M.changeTone({ abs: null, pct: null }, "pct")).toBe("flat")
  const still = { ...quote, prevClose: M.regularClose(quote) }
  const view = M.rowModel(still, 0, "pct")
  expect(view.changeText).toBe("0.00%")
  expect(view.tone).toBe("flat")
  // The chart's direction still has one: the day did not fall.
  expect(view.dayUp).toBe(true)
})

// An info line as one string to read: its title, its range (an end's tone
// after it, "+" up and "-" down; an unknown end as "?"; "@" the price the
// tick marks), and its facts, an empty slot as "_".
const said = line => line && [
  line.title,
  (line.range.lowText || "?") + (line.range.lowTone === "down" ? "-" : "") + "–"
    + (line.range.highText || "?") + (line.range.highTone === "up" ? "+" : "")
    + (line.range.price === null ? "" : " @" + M.money(line.range.price)),
  ...line.facts.map(f => [f.label, f.value || "_", f.after].filter(Boolean).join(" "))
].join(" · ")
// The day line as it reads at `t`: its `today` is the day `t` falls on in
// the listing's exchange, counted in whole days at the quote's UTC offset.
const dayLineAt = (q, t) => M.dayLine(q, Math.floor((t + (q.gmtoffset || 0)) / 86400))

// Yahoo sends some day answers with their trading periods in a range's
// shape, one list of days, in place of pre, regular, and post: every non-US
// listing's, and an index's at night. Those periods are the regular
// session's: SHEL.L is open through its session, not "Closed · opens Mon",
// and ^GSPC's day line over Thursday's figures says THU, not 1D.
test("a day answer whose trading periods are one list of days has them as its regular session", () => {
  const shel = M.parseChart(fixture("shel-l-2026-10-23-trading.json"))
  const london = calendars.calendars.LSE
  expect(shel.session).toEqual({ pre: null, regular: { start: M.epochAt(london, "2026-10-23", "08:00"), end: M.epochAt(london, "2026-10-23", "16:30") }, post: null })
  const opening = M.epochAt(london, "2026-10-23", "08:10")
  expect(marketStatus(shel, opening, 0, calendars)).toBe("Opening bell · closes in 8h 20m")
  const toyota = M.parseChart(fixture("7203-t-2026-10-23-day.json"))
  expect(toyota.session.regular).toEqual({ start: M.epochAt(JPX, "2026-10-23", "09:00"), end: M.epochAt(JPX, "2026-10-23", "15:30") })
  expect(marketStatus(toyota, M.epochAt(JPX, "2026-10-23", "11:00"), 0, calendars)).toBe("Lunch break in 30m")
  const gspc = M.parseChart(fixture("gspc-2026-10-23-night.json"))
  expect(gspc.session.regular).toEqual({ start: M.epochAt(US, "2026-10-22", "09:30"), end: M.epochAt(US, "2026-10-22", "16:00") })
  expect(dayLineAt(gspc, at("2026-10-23", "03:03")).title).toBe("THU")
})

test("the day line is 1D, or its figures' weekday when they are not today's: its low and high, its open and volume", () => {
  // On its own day a session's line is 1D: SHOP.TO's saved day is
  // Wednesday 2 September in Toronto, AAPL's Tuesday 1 September, read
  // after its close. The open is the first regular bar's.
  expect(said(dayLineAt(shop, at("2026-09-02", "15:00")))).toBe("1D · 192.88–196.46 @194.60 · OPEN 194.74 · VOL 353K")
  expect(said(dayLineAt(quote, at("2026-09-01", "17:30")))).toBe("1D · 314.74–327.30 @325.13 · OPEN 316.98 · VOL 52.4M")
  // On a Saturday, Friday's figures are FRI: NEST's 11 September.
  const nest = M.parseChart(fixture("nest-2026-09-11-day-prepost.json"))
  expect(said(dayLineAt(nest, at("2026-09-12", "12:00")))).toBe("FRI · 223.64–234.80 @224.55 · OPEN 234.80 · VOL 11.2M")
  // On Labor Day, Monday 7 September, AAPL's Friday 4 September.
  expect(dayLineAt(M.parseChart(fixture("aapl-2026-09-04-day-prepost.json")), at("2026-09-07", "12:00")).title).toBe("FRI")
  // Six days on, the weekday still names one day of the week before; a
  // week on it would read as today's, and a month alone as the month, so
  // the line is 1D and the line under the price names the day.
  expect([dayLineAt(nest, at("2026-09-17", "12:00")).title, dayLineAt(nest, at("2026-09-18", "12:00")).title]).toEqual(["FRI", "1D"])
  // VOL's slot is as wide as 999.9M, whatever the day's volume.
  expect(dayLineAt(quote, at("2026-09-01", "17:30")).facts[1].widest).toBe("888.8M")
  // A listing untraded on its answer's day keeps its last trading day's
  // figures, and says that day: CVR at 23:09 on Friday 16 October answered
  // with Friday's session and Wednesday's figures, its quote stamped
  // Wednesday 16:00: WED, not 1D.
  const cvr = M.parseChart(fixture("moments/power-user-2026-10-16/cvr.json"))
  expect(said(dayLineAt(cvr, at("2026-10-16", "23:09")))).toBe("WED · 11.28–11.87 @11.28 · OPEN _ · VOL 68")
  expect(M.dayLine(null)).toBeNull()
  // Yahoo sends an index no volume, as a 0: the FTSE's VOL is left out, as
  // a range's is, not said to be none.
  const ftse = M.parseChart(fixture("ftse-day.json"))
  expect(said(dayLineAt(ftse, ftse.marketTime)).split(" · ").pop()).toBe("VOL _")
  // Before the session's first bar there is no open to give: its slot is
  // kept, empty, so the line keeps its shape.
  const early = fixture("aapl.json")
  const result = early.chart.result[0]
  const pre = result.timestamp.filter(t => t < result.meta.currentTradingPeriod.regular.start).length
  result.timestamp = result.timestamp.slice(0, pre)
  for (const key of Object.keys(result.indicators.quote[0])) result.indicators.quote[0][key] = result.indicators.quote[0][key].slice(0, pre)
  expect(said(dayLineAt(M.parseChart(early), at("2026-09-01", "09:00")))).toBe("1D · 314.74–327.30 @325.13 · OPEN _ · VOL 52.4M")
  // A day that reaches a 52-week mark says so by that end's tone, and an
  // ordinary day does not.
  const reaching = (field, from) => {
    const json = fixture("aapl.json")
    const meta = json.chart.result[0].meta
    meta[field] = meta[from]
    return M.parseChart(json)
  }
  expect(said(dayLineAt(reaching("fiftyTwoWeekHigh", "regularMarketDayHigh"), at("2026-09-01", "17:30"))))
    .toBe("1D · 314.74–327.30+ @325.13 · OPEN 316.98 · VOL 52.4M")
  expect(said(dayLineAt(reaching("fiftyTwoWeekLow", "regularMarketDayLow"), at("2026-09-01", "17:30"))))
    .toBe("1D · 314.74-–327.30 @325.13 · OPEN 316.98 · VOL 52.4M")

})

test("the day line's title is 1D through its figures' last second, their weekday from the next midnight, over a weekend and a holiday, and 1D again a week on", () => {
  // AAPL's figures are Tuesday 1 September's.
  const title = t => dayLineAt(quote, t).title
  expect([title(at("2026-09-01", "23:59") + 59), title(at("2026-09-02", "00:00")), title(at("2026-09-05", "12:00")),
    title(at("2026-09-07", "12:00")), title(at("2026-09-08", "12:00"))]).toEqual(["1D", "TUE", "TUE", "TUE", "1D"])
  // CKX traded on Friday 16 October, so at 23:09 that Friday its figures
  // are the day's; CVR's are Wednesday's.
  const ckx = M.parseChart(fixture("moments/power-user-2026-10-16/ckx.json"))
  const cvr = M.parseChart(fixture("moments/power-user-2026-10-16/cvr.json"))
  expect([dayLineAt(ckx, at("2026-10-16", "23:09")).title, dayLineAt(cvr, at("2026-10-16", "23:09")).title]).toEqual(["1D", "WED"])
})

// Saved v7/finance/quote answers from 10 December 2026 across US, dual-class,
// ADR, unprofitable, cross-currency, and sub-unit currency listings.
const quoteFundamentals = (name, symbol) => M.parseFundamentals(fixture(`fundamentals/quote-${name}.json`), symbol)

test("Yahoo's v7/finance/quote anchors cap and P/E at regularMarketPrice and ignores non-equities", () => {
  const aapl = quoteFundamentals("aapl", "AAPL")
  expect(aapl).toEqual({
    cap: { value: 4986718126080, price: 343.15, currency: "USD", quoteCurrency: "USD" },
    pe: { ratio: 38.42665, price: 343.15, quoteCurrency: "USD" },
    sales: null
  })
  // Dual-class (GOOGL) preserves total company cap across share classes;
  // ADR (TSM) already carries Yahoo's converted USD P/E.
  expect(quoteFundamentals("googl", "GOOGL")).toEqual({
    cap: { value: 3348393623552, price: 272.36, currency: "USD", quoteCurrency: "USD" },
    pe: { ratio: 14.380147, price: 272.36, quoteCurrency: "USD" },
    sales: null
  })
  expect(quoteFundamentals("tsm", "TSM")).toEqual({
    cap: { value: 1682647416832, price: 324.43, currency: "USD", quoteCurrency: "USD" },
    pe: { ratio: 20.796793, price: 324.43, quoteCurrency: "USD" },
    sales: null
  })
  // Sub-unit listings map to whole currency codes on cap and carry Yahoo's P/E.
  expect(quoteFundamentals("shel-l", "SHEL.L")).toEqual({
    cap: { value: 212229849088, price: 3778, currency: "GBP", quoteCurrency: "GBp" },
    pe: { ratio: 8.786046, price: 3778, quoteCurrency: "GBp" },
    sales: null
  })
  expect(quoteFundamentals("sbk-jo", "SBK.JO")).toEqual({
    cap: { value: 462296285184, price: 28549, currency: "ZAR", quoteCurrency: "ZAc" },
    pe: { ratio: 9.068933, price: 28549, quoteCurrency: "ZAc" },
    sales: null
  })
  expect(quoteFundamentals("lumi-ta", "LUMI.TA")).toEqual({
    cap: { value: 108470198272, price: 7389, currency: "ILS", quoteCurrency: "ILA" },
    pe: { ratio: 10.4217205, price: 7389, quoteCurrency: "ILA" },
    sales: null
  })
  expect(quoteFundamentals("teva-ta", "TEVA.TA")).toEqual({
    cap: { value: 147253542912, price: 12620, currency: "ILS", quoteCurrency: "ILA" },
    pe: { ratio: 94.887215, price: 12620, quoteCurrency: "ILA" },
    sales: null
  })
  expect(quoteFundamentals("nbk-kw", "NBK.KW")).toEqual({
    cap: { value: 8280272384, price: 902, currency: "KWD", quoteCurrency: "KWF" },
    pe: { ratio: 15.033334, price: 902, quoteCurrency: "KWF" },
    sales: null
  })
  // Unprofitable equities keep market cap and omit P/E.
  expect(quoteFundamentals("oklo", "OKLO")).toEqual({
    cap: { value: 3594519808, price: 18.4061, currency: "USD", quoteCurrency: "USD" },
    pe: null,
    sales: null
  })
  expect(quoteFundamentals("nbis", "NBIS")).toEqual({
    cap: { value: 26328995840, price: 89.89, currency: "USD", quoteCurrency: "USD" },
    pe: null,
    sales: null
  })
  // An equity with P/E but no marketCap still parses cleanly.
  expect(quoteFundamentals("reliance-ns", "RELIANCE.NS")).toEqual({
    cap: null,
    pe: { ratio: 21.07449, price: 1278.8, quoteCurrency: "INR" },
    sales: null
  })
  // Captures with revenue and financialCurrency keep same-currency sales (including sub-unit GBp/GBP)
  // and leave out cross-currency (USD/CNY) or missing revenue.
  expect(quoteFundamentals("nbis-ps", "NBIS")).toEqual({
    cap: { value: 26428583936, price: 90.23, currency: "USD", quoteCurrency: "USD" },
    pe: null,
    sales: { value: 2189799940, currency: "USD" }
  })
  expect(quoteFundamentals("nio-ps", "NIO").sales).toBeNull()
  expect(quoteFundamentals("qs-ps", "QS").sales).toBeNull()
  expect(quoteFundamentals("ocdo-l-ps", "OCDO.L")).toEqual({
    cap: { value: 2479997696, price: 296, currency: "GBP", quoteCurrency: "GBp" },
    pe: null,
    sales: { value: 1744700030, currency: "GBP" }
  })
  // ETFs and cryptocurrencies carry trailingPE or marketCap on v7/finance/quote,
  // yet parseFundamentals and hasFundamentals both leave them out.
  expect(quoteFundamentals("spy", "SPY")).toBeNull()
  expect(quoteFundamentals("btc-usd", "BTC-USD")).toBeNull()
  expect(M.parseFundamentals({ finance: { error: "Too Many Requests" } }, "AAPL")).toBeNull()
  expect(M.parseFundamentals(fixture("fundamentals/quote-aapl.json"), "MSFT")).toBeNull()
  // Only an equity is asked.
  expect([quote, shop, btc].map(M.hasFundamentals)).toEqual([true, true, false])
  expect(M.hasFundamentals(M.parseChart(fixture("spy-2026-09-11-day-prepost.json")))).toBe(false)
  expect(M.hasFundamentals({ ...quote, symbol: "^GSPC", instrumentType: "INDEX" })).toBe(false)
})

test("the 52-week line scales Yahoo's cap and P/E with the live price across currencies and sub-units", () => {
  const year = (q, f) => said(M.yearLine(q, f, null))
  const facts = (q, f) => year(q, f).split(" · ").slice(2).join(" · ")
  const atPrice = (symbol, currency, price) => ({
    symbol, instrumentType: "EQUITY", exchange: "TEST", currency, price, marketTime: 1796928645, points: [], session: {}
  })
  expect(facts(atPrice("AAPL", "USD", 343.15), quoteFundamentals("aapl", "AAPL"))).toBe("MKT CAP USD 4.99T · P/E 38.4")
  expect(facts(atPrice("GOOGL", "USD", 272.36), quoteFundamentals("googl", "GOOGL"))).toBe("MKT CAP USD 3.35T · P/E 14.4")
  expect(facts(atPrice("TSM", "USD", 324.43), quoteFundamentals("tsm", "TSM"))).toBe("MKT CAP USD 1.68T · P/E 20.8")
  expect(facts(atPrice("7203.T", "JPY", 3373), quoteFundamentals("7203-t", "7203.T"))).toBe("MKT CAP JPY 39.59T · P/E 9.8")
  // Cross-currency CAD/USD listing: Yahoo's P/E moves cleanly past 100 with no decimals.
  const shopF = quoteFundamentals("shop-to", "SHOP.TO")
  expect(facts(atPrice("SHOP.TO", "CAD", 210.34), shopF)).toBe("MKT CAP CAD 270.6B · P/E 93.1")
  expect(facts(atPrice("SHOP.TO", "CAD", 236.24), shopF)).toBe("MKT CAP CAD 303.9B · P/E 105")
  // One that rounds up to 100 has none either: never "100.0".
  expect([M.peText(99.94), M.peText(99.96)]).toEqual(["99.9", "100"])
  // Sub-unit listings: GBp -> GBP, ZAc -> ZAR, ILA -> ILS, KWF -> KWD, accurate P/E.
  expect(facts(atPrice("SHEL.L", "GBp", 3778), quoteFundamentals("shel-l", "SHEL.L"))).toBe("MKT CAP GBP 212.2B · P/E 8.8")
  expect(facts(atPrice("SBK.JO", "ZAc", 28549), quoteFundamentals("sbk-jo", "SBK.JO"))).toBe("MKT CAP ZAR 462.3B · P/E 9.1")
  expect(facts(atPrice("LUMI.TA", "ILA", 7389), quoteFundamentals("lumi-ta", "LUMI.TA"))).toBe("MKT CAP ILS 108.5B · P/E 10.4")
  expect(facts(atPrice("TEVA.TA", "ILA", 12620), quoteFundamentals("teva-ta", "TEVA.TA"))).toBe("MKT CAP ILS 147.3B · P/E 94.9")
  expect(facts(atPrice("NBK.KW", "KWF", 902), quoteFundamentals("nbk-kw", "NBK.KW"))).toBe("MKT CAP KWD 8.3B · P/E 15.0")
  // Missing marketCap leaves Mkt cap blank while keeping P/E.
  expect(facts(atPrice("RELIANCE.NS", "INR", 1278.8), quoteFundamentals("reliance-ns", "RELIANCE.NS"))).toBe("MKT CAP _ · P/E 21.1")
  // Before its cap comes, a slot is as wide as its whole-unit currency in capitals and 999.9B, the ratio's as 88,888.
  expect(M.yearLine(atPrice("SHEL.L", "GBp", 3778), null).facts.map(f => f.widest)).toEqual(["GBP 888.8B", "88,888"])
  expect(M.yearLine(atPrice("SBK.JO", "ZAc", 28549), null).facts.map(f => f.widest)).toEqual(["ZAR 888.8B", "88,888"])
  expect(M.yearLine(atPrice("LUMI.TA", "ILA", 7389), null).facts.map(f => f.widest)).toEqual(["ILS 888.8B", "88,888"])
  expect(M.yearLine(atPrice("NBK.KW", "KWF", 902), null).facts.map(f => f.widest)).toEqual(["KWD 888.8B", "88,888"])
  // A cap whose currency Yahoo doesn't name says none.
  const aaplF = quoteFundamentals("aapl", "AAPL")
  expect(facts(atPrice("AAPL", "USD", 343.15), { ...aaplF, cap: { ...aaplF.cap, currency: "" } })).toBe("MKT CAP 4.99T · P/E 38.4")
  // Cap and P/E move linearly with the live price from Yahoo's anchor price.
  expect(facts(atPrice("AAPL", "USD", 343.15 * 1.1), aaplF)).toBe("MKT CAP USD 5.49T · P/E 42.3")
  // After a loss there is no P/E; with same-currency sales, P/S takes the slot and moves with the price.
  const nest = M.parseChart(fixture("nest-2026-09-11-day-prepost.json"))
  expect(facts(atPrice("OKLO", "USD", 18.4061), quoteFundamentals("oklo", "OKLO"))).toBe("MKT CAP USD 3.6B · P/E _")
  expect(year({ ...nest, price: 89.89 }, quoteFundamentals("nbis", "NBIS"))).toBe("52W · 73.52–299.86 @89.89 · MKT CAP USD 26.3B · P/E _")
  const nbisPs = quoteFundamentals("nbis-ps", "NBIS")
  expect(facts(atPrice("NBIS", "USD", 90.23), nbisPs)).toBe("MKT CAP USD 26.4B · P/S 12.1")
  expect(facts(atPrice("NBIS", "USD", 90.23 * 1.1), nbisPs)).toBe("MKT CAP USD 29.1B · P/S 13.3")
  expect(facts(atPrice("OKLO", "USD", 18.4), quoteFundamentals("oklo-ps", "OKLO"))).toBe("MKT CAP USD 3.6B · P/S 1,170")
  expect(facts(atPrice("LCID", "USD", 2.97), quoteFundamentals("lcid-ps", "LCID"))).toBe("MKT CAP USD 1.2B · P/S 0.75")
  expect(facts(atPrice("OCDO.L", "GBp", 296), quoteFundamentals("ocdo-l-ps", "OCDO.L"))).toBe("MKT CAP GBP 2.5B · P/S 1.4")
  // Cross-currency (USD/CNY) and pre-revenue loss-makers stay blank; a profitable equity keeps P/E even with sales.
  expect(facts(atPrice("NIO", "USD", 2.48), quoteFundamentals("nio-ps", "NIO"))).toBe("MKT CAP USD 6.2B · P/E _")
  expect(facts(atPrice("QS", "USD", 2.75), quoteFundamentals("qs-ps", "QS"))).toBe("MKT CAP USD 1.7B · P/E _")
  expect(facts(atPrice("AAPL", "USD", 341.43), quoteFundamentals("aapl-ps", "AAPL"))).toBe("MKT CAP USD 4.96T · P/E 38.2")
  // An ETF and a cryptocurrency have their 52-week range only, and no slot
  // for a cap or a P/E they never have.
  expect(year(M.parseChart(fixture("spy-2026-09-11-day-prepost.json")), null)).toBe("52W · 629.28–779.37 @764.29")
  expect(year(btc, null)).toBe("52W · 57,748–126,198 @77,152")
  expect(M.yearLine(null, aaplF)).toBeNull()
})

// Yahoo's 52-week marks can trail the day: a day past one shows the same
// high (or low) on both lines, in that direction's tone.
test("a day past its 52-week mark widens the 52-week range to it", () => {
  const past = { ...quote, fiftyTwoWeekHigh: quote.dayHigh - 1 }
  expect(said(M.dayLine(past)).split(" · ")[1]).toBe("314.74–327.30+ @325.13")
  expect(said(M.yearLine(past, null)).split(" · ")[1]).toBe("225.95–327.30+ @325.13")
  const under = { ...quote, fiftyTwoWeekLow: quote.dayLow + 1 }
  expect(said(M.dayLine(under)).split(" · ")[1]).toBe("314.74-–327.30 @325.13")
  expect(said(M.yearLine(under, null)).split(" · ")[1]).toBe("314.74-–344.57 @325.13")
  // A trade Stonks shows past Yahoo's marks, as a night's above its 52-week
  // high, widens them too, so a week ending on it never tops the year.
  expect(said(M.yearLine(quote, null, null, [{ t: quote.marketTime + 4 * 3600, p: 345.03 }])).split(" · ")[1]).toBe("225.95–345.03+ @325.13")
  expect(said(M.yearLine(quote, null, null, [{ t: quote.marketTime + 4 * 3600, p: 225.5 }])).split(" · ")[1]).toBe("225.50-–344.57 @325.13")
  // So does the price on top, which the chart's bars can trail.
  expect(said(M.yearLine({ ...quote, price: 345.03 }, null, null, [])).split(" · ")[1]).toBe("225.95–345.03+ @345.03")
  // A trade that reads as the mark, short of it by float noise, leaves it.
  expect(said(M.yearLine(quote, null, null, [{ t: quote.marketTime, p: 344.57 + 1e-9 }])).split(" · ")[1]).toBe("225.95–344.57 @325.13")
})

// Yahoo's 52 weeks leave out the 1Y range's first day, so on 1Y the line is
// the range's own low and high and always agrees with the chart's marks:
// RGTI's 1Y line must not say 58.15 over a 52-week high of 57.97. Saved 14
// October 2026, when that first day held a stock's high (RGTI) and low
// (GOOG), a cryptocurrency's high, an index's low, a Toronto listing's low,
// and an ETF's neither.
test("on 1Y the 52-week line is the range's low and high", () => {
  const saved = name => {
    const q = M.parseChart(fixture(`first-day-2026-10-14/${name}-day.json`))
    const h = M.parseHistory(fixture(`first-day-2026-10-14/${name}-1y.json`), "1Y")
    return { q, h, ends: M.rangeEnds(h, null, q) }
  }
  const ends = line => said(line).split(" · ")[1].replace(/ @.*/, "")
  const lines = ({ q, h, ends: e }) => [ends(M.rangeLine(h, e, q)), ends(M.yearLine(q, null, e)), ends(M.yearLine(q, null, null))]
  expect(lines(saved("rgti"))).toEqual(["11.77–58.15", "11.77-–58.15", "11.77-–57.97"])
  expect(lines(saved("goog"))).toEqual(["241.18–404.47", "241.18–404.47", "244.67–404.47"])
  expect(lines(saved("eth-usd"))).toEqual(["1,506.51–4,265.11", "1,506.51–4,265.11", "1,506.51–4,250.67"])
  expect(lines(saved("n225"))).toEqual(["46,544–72,832", "46,544–72,832", "46,911–72,832"])
  expect(lines(saved("td-to"))).toEqual(["109.56–175.33", "109.56–175.33", "110.17–175.33"])
  expect(lines(saved("spy"))).toEqual(["629.28–781.62", "629.28–781.62", "629.28–781.62"])
  // A 52-week figure of Yahoo's wider than the chart's ends gives way to
  // them: no 600.00–800.00 under a chart marked 629.28 and 781.62.
  const spy = saved("spy")
  expect(ends(M.yearLine({ ...spy.q, fiftyTwoWeekLow: 600, fiftyTwoWeekHigh: 800 }, null, spy.ends))).toBe("629.28–781.62")
  // A day at Yahoo's high under a higher first day is not at the line's
  // high, so takes no tone.
  const rgti = saved("rgti")
  expect(ends(M.yearLine({ ...rgti.q, fiftyTwoWeekHigh: rgti.q.dayHigh }, null, rgti.ends))).toBe("11.77-–58.15")
  // A day at its 52-week high keeps its tone on 1Y, though its own bar's
  // high carries float noise past the day's.
  const goog = saved("goog")
  const capped = goog.h.bars.map(b => ({ ...b, h: Math.min(b.h, goog.q.dayHigh) }))
  capped[capped.length - 1].h = goog.q.dayHigh + 1e-9
  const googQ = { ...goog.q, fiftyTwoWeekHigh: goog.q.dayHigh }
  expect(ends(M.yearLine(googQ, null, M.rangeEnds({ ...goog.h, bars: capped }, null, googQ)))).toBe("241.18–355.25+")
  // A trade Stonks shows past the chart's high, as tonight's, is the 1Y
  // range's high and the 52-week line's, in the 52-week high's tone, and both
  // ticks sit on that newest trade.
  const night = [{ t: goog.q.marketTime + 4 * 3600, p: 410 }]
  const nightNewest = { t: goog.q.marketTime + 4 * 3600, p: 410, phase: "overnight", stepped: true }
  const lifted = M.rangeEnds(goog.h, null, goog.q, night)
  const hWithNight = M.withNewest(goog.h, nightNewest, null)
  expect([ends(M.rangeLine(hWithNight, lifted, goog.q)), ends(M.yearLine(goog.q, null, lifted, night, nightNewest))])
    .toEqual(["241.18–410.00", "241.18–410.00+"])
  expect(M.yearLine(goog.q, null, lifted, night, nightNewest).range.price)
    .toBe(M.rangeLine(hWithNight, lifted, goog.q).range.price)
  // Off 1Y, 52W also puts its tick on the newest extended/overnight trade.
  const afterNewest = { t: quote.marketTime + 4 * 3600, p: 345.03, phase: "post", stepped: false }
  expect(M.yearLine(quote, null, null, [afterNewest], afterNewest).range.price).toBe(345.03)
  // On 1D during after-hours, dayLine puts its tick on the newest after-hours
  // trade (matching the range it widened); during pre-market once figuresDay
  // turns ahead of the held day, it uses the newest pre-market trade; at night
  // while figures are still the closed day's, the tick stays on the close.
  const afterDay = M.dayLine(quote, M.exchangeDay(quote, quote.marketTime), quote, afterNewest)
  expect(afterDay.range.price).toBe(345.03)
  const nightDay = dayAt("watch-2026-10-25-2335", "nbis")
  const nbisNewest = M.newestTrade(nightDay.quote, nightDay.latest, calendars, nightDay.day)
  expect(M.dayLine(nightDay.quote, M.exchangeDay(nightDay.quote, at("2026-10-25", "23:35")), nightDay.day, nbisNewest).range.price)
    .toBe(nightDay.quote.price)
  const preFiguresQuote = { ...nightDay.quote, figuresDay: at("2026-10-26", "04:00"), dayLow: null, dayHigh: null }
  const preNewest = { t: at("2026-10-26", "07:00"), p: 162.5, phase: "pre", stepped: true }
  expect(M.dayLine(preFiguresQuote, M.exchangeDay(preFiguresQuote, at("2026-10-26", "07:00")), nightDay.day, preNewest).range.price)
    .toBe(162.5)
})

test("each symbol is asked for on its own market's clock", () => {
  const q = duringSession(quote)
  const s = q.session
  const cadence = (quote, now, charted = false, interval = 60) => quoteCadence(quote, now, interval, charted)
  // Its regular session: the refresh interval, whatever the setting says.
  expect(cadence(q, reg.start + 3600)).toBe(60)
  expect(cadence(q, reg.start + 3600, false, 45)).toBe(45)
  // Pre-market and after hours: the close can't move, only the dim tail, so
  // every 5 minutes unless it is an open surface's hero; never faster than
  // the interval.
  expect(cadence(q, s.pre.start + 60)).toBe(300)
  expect(cadence(q, s.post.start + 60)).toBe(300)
  expect(cadence(q, s.post.start + 60, true)).toBe(60)
  expect(cadence(q, s.post.start + 60, false, 600)).toBe(600)
  // Closed: the night and the weekend.
  expect(cadence(q, s.post.end + 3600)).toBe(900)
  expect(cadence(q, reg.start + 5 * DAY, true)).toBe(900)
  // A cryptocurrency trades through every night and weekend, and keeps only
  // itself on the minute.
  expect(cadence(btc, btc.session.regular.start + 5 * DAY)).toBe(60)
  // No quote yet, or a first fetch that failed: the slow clock.
  expect(cadence(null, reg.start + 3600)).toBe(900)
})

// A held quote describes its own session until the new day's answer lands,
// so at the open it would say closed; while the calendar has a segment
// trading, that session stands in. SHEL.L's Friday answer held to Monday
// must not say "Closed · opens Tue 08:00 GMT" at 08:00:10; Toyota's lunch
// is still a break.
test("a quote held from an earlier session says the calendar's session while it trades", () => {
  const shel = M.parseChart(fixture("shel-l-2026-10-23-trading.json"))
  const london = calendars.calendars.LSE
  const monday = hm => marketStatus(shel, M.epochAt(london, "2026-10-26", hm), 0, calendars)
  expect(monday("07:59")).toBe("Closed · opens Mon 08:00 GMT")
  expect(monday("08:00")).toBe("Opening bell · closes in 8h 30m")
  expect(monday("12:00")).toBe("Market closes in 4h 30m")
  expect(monday("16:40")).toBe("Closed · opens Tue 08:00 GMT")
  expect(marketStatus(shel, M.epochAt(london, "2026-10-24", "10:00"), 0, calendars)).toBe("Weekend · opens Mon 08:00 GMT")
  const toyota = M.parseChart(fixture("7203-t-2026-10-23-day.json"))
  const tokyo = hm => marketStatus(toyota, M.epochAt(JPX, "2026-10-26", hm), 0, calendars)
  expect([tokyo("09:00"), tokyo("11:45"), tokyo("13:00")])
    .toEqual(["Opening bell · lunch break in 2h 30m", "Lunch break · reopens 12:30 JST · in 45m", "Market closes in 2h 30m"])
  // The hour is the calendar's on the day, not the held answer's: AAPL's
  // answer of Tuesday 1 September, in EDT, held to Monday 2 November, in
  // EST: no "Lunch lull" at 11:00.
  const aapl = hm => marketStatus(quote, M.epochAt(US, "2026-11-02", hm), 0, calendars)
  expect([aapl("11:00"), aapl("12:10")]).toEqual(["Market closes in 5h", "Lunch lull · closes in 3h 50m"])
})

test("a published closure is closed, whatever Yahoo's periods say", () => {
  const labor = 1788793200
  const fakeOpen = {
    ...sep4,
    session: { pre: null, post: null, regular: { start: labor - 3600, end: labor + 3600 } }
  }
  expect(M.quoteCadence(fakeOpen, labor, 60, false, M.calendarNow(null, labor))).toBe(60)
  expect(quoteCadence(fakeOpen, labor, 60, false)).toBe(900)
  expect(M.inRegularSession(fakeOpen, labor, calendars)).toBe(false)
  // The header agrees: the published closure outranks a response that still
  // describes a session.
  expect(marketStatus(fakeOpen, labor, 0, calendars)).toBe("Labor Day · opens Tue 09:30")
  expect(marketStatus(fakeOpen, labor, 0, null)).toBe("Power hour · closes in 1h")
  // Where the header has no room for the holiday's name, it says the
  // closure as a weekend is said, and with less room still, when it opens:
  // every form keeps the time.
  expect(M.statusForms(fakeOpen, labor, 0, calendars)).toEqual(["Labor Day · opens Tue 09:30", "Closed · opens Tue 09:30", "Opens Tue 09:30"])
  expect(M.statusForms(fakeOpen, labor, 0, null)).toEqual(["Power hour · closes in 1h", "Closes in 1h"])
  // A held answer that puts the holiday in pre-market sleeps, and is asked on the slow clock.
  const fakePre = { ...sep4, session: { pre: { start: labor - 3600, end: labor + 3600 }, regular: { start: labor + 3600, end: labor + 7200 }, post: null } }
  expect([M.marketAsleep(fakePre, false, labor, calendars), quoteCadence(fakePre, labor, 60, false)]).toEqual([true, 900])
  // Freshness agrees with the calendar on a holiday, a lunch break, a half
  // day, and a held previous-day quote: never pulsing live or stamping false
  // "As of" while closed, and honestly ageing a held quote past the opening
  // minute.
  const okAt = t => ({ status: "ok", receivedAt: t, answeredAt: t })
  // 1. Holiday with a phantom Yahoo session (Labor Day & Thanksgiving OTC).
  const laborFresh = M.freshness(okAt(labor - 10), fakeOpen, labor, 0, false, null, false, calendars)
  expect([laborFresh.state, laborFresh.live, M.freshnessText(laborFresh, fakeOpen, calendars), M.staleAt({ X: fakeOpen }, ["X"], labor, calendars)])
    .toEqual(["fresh", false, "", 0])
  const tcehyHol = savedDay("otc-2026-11-26-1210", "tcehy")
  const tgv = at("2026-11-26", "12:10")
  const tcehyPhantom = { ...tcehyHol, session: { pre: null, regular: { start: at("2026-11-26", "09:30"), end: at("2026-11-26", "16:00") }, post: null } }
  const tgvFresh = M.freshness(okAt(tgv), tcehyPhantom, tgv, 0, false, null, false, calendars)
  expect([tgvFresh.state, tgvFresh.live, M.freshnessText(tgvFresh, tcehyPhantom, calendars), marketStatus(tcehyPhantom, tgv, 0, calendars)])
    .toEqual(["fresh", false, "", "Thanksgiving Day · opens Fri 09:30"])
  // 2. Lunch break (saved Hong Kong 12:35 HKT & Tokyo 11:31/11:45 JST).
  const hkLunch = Date.UTC(2026, 10, 26, 4, 35) / 1000
  const hkJustLunch = Date.UTC(2026, 10, 26, 4, 1) / 1000
  for (const name of ["0700.hk", "9988.hk", "hsi"]) {
    const q = savedDay("hongkong-2026-11-25-2335", name)
    const fEarly = M.freshness(okAt(hkJustLunch), q, hkJustLunch, 0, false, null, false, calendars)
    const fMid = M.freshness(okAt(hkLunch), q, hkLunch, 0, false, null, false, calendars)
    expect([name, fEarly.state, fEarly.live, fMid.state, fMid.live, M.freshnessText(fMid, q, calendars), M.staleAt({ [q.symbol]: q }, [q.symbol], hkJustLunch, calendars)])
      .toEqual([name, "fresh", false, "fresh", false, "", 0])
  }
  const tokyoDay = M.parseChart(fixture("7203-t-day.json"))
  const jpxLunch1 = Date.UTC(2026, 9, 2, 2, 31) / 1000
  const jpxLunch2 = Date.UTC(2026, 9, 2, 2, 45) / 1000
  const jpxNear = { ...tokyoDay, marketTime: Date.UTC(2026, 9, 2, 2, 30) / 1000 }
  expect([M.freshness(okAt(jpxLunch1), jpxNear, jpxLunch1, 0, false, null, false, calendars).live,
    M.freshness(okAt(jpxLunch2), jpxNear, jpxLunch2, 0, false, null, false, calendars).state,
    M.staleAt({ "7203.T": jpxNear }, ["7203.T"], jpxLunch1, calendars)]).toEqual([false, "fresh", 0])
  // 3. Half day where Yahoo still sends a full-day regular end: US Black Friday
  // (13:00 close, 17:00 post), OTC Black Friday (13:00 close, no post), and
  // Frankfurt Ascension Day (20:00 close, Yahoo 22:00).
  const bf = clock => at("2026-11-27", clock)
  const bfFull = { pre: { start: bf("04:00"), end: bf("09:30") }, regular: { start: bf("09:30"), end: bf("16:00") }, post: { start: bf("16:00"), end: bf("20:00") } }
  const nestBf = { ...savedDay("listings-2026-10-07-1455", "nest"), marketTime: bf("13:00"), session: bfFull, current: bfFull }
  expect(marketStatus(nestBf, bf("12:30"), 0, calendars)).toBe("Power hour · closes in 30m")
  expect(marketStatus(nestBf, bf("13:30"), 0, calendars)).toBe("After hours · closed at 13:00")
  expect([M.inRegularSession(nestBf, bf("13:30"), calendars), M.inExtendedHours(nestBf, bf("13:30"), calendars),
    M.freshness(okAt(bf("13:30")), nestBf, bf("13:30"), 0, false, null, false, calendars).state,
    quoteCadence(nestBf, bf("13:30"), 60, false)]).toEqual([false, true, "fresh", 300])
  expect([marketStatus(nestBf, bf("17:30"), 0, calendars), M.inExtendedHours(nestBf, bf("17:30"), calendars),
    M.marketAsleep(nestBf, false, bf("17:30"), calendars), quoteCadence(nestBf, bf("17:30"), 60, false),
    M.quietUntil(nestBf, bf("17:20"), bf("17:30"), US, M.tradingDays())])
    .toEqual(["Closed · opens Mon 09:30", false, true, 900, at("2026-11-30", "04:00")])
  const bfDay = M.dayChart(nestBf, { bars: [], through: bf("13:30") }, calendars, bf("13:30")).day
  expect([bfDay.axis.ticks.includes(bf("13:00")), bfDay.axis.ticks.includes(bf("16:00"))]).toEqual([true, false])
  expect(M.chartSpan(bfDay).end).toBe(bf("13:00"))
  const post = { ...nestBf, points: [{ t: bf("12:55"), p: 99 }, { t: bf("14:00"), p: 100 }] }
  const yahoo = M.lineDay("NEST", post, noNight(["NEST"]), calendars, bf("14:05"))
  const combined = M.dayChart(post, { bars: [], through: bf("14:00") }, calendars).day
  for (const after of [combined, yahoo]) {
    const line = M.chartGeometry(after)
    expect(line.end).toBe(bf("17:00"))
    expect(line.ticks.map(x => M.timeAtFraction(after, x))).toEqual([bf("13:00")])
    expect(line.points.map(p => p.faint)).toEqual([false, true])
    expect(after.dayOpen).toBe(post.dayOpen)
  }
  // Monday's pre-market joins Friday where its shortened evening ended.
  const monday = at("2026-11-30", "04:00")
  const joined = M.sessionDay({ ...post, next: { pre: { start: monday } },
    points: post.points.concat({ t: monday, p: 101, s: "pre" }) }, monday, US)
  expect(M.nightBell(joined)).toBe(bf("13:00"))
  expect(M.stepTime(joined, monday, -1)).toBe(bf("16:55"))
  const tcehyBf = { ...savedDay("otc-2026-11-25-1641", "tcehy"), marketTime: bf("13:00"),
    session: { pre: null, regular: { start: bf("09:30"), end: bf("16:00") }, post: null }, current: null }
  expect([marketStatus(tcehyBf, bf("13:30"), 0, calendars), M.marketAsleep(tcehyBf, false, bf("13:30"), calendars),
    M.freshness(okAt(bf("13:30")), tcehyBf, bf("13:30"), 0, false, null, false, calendars).state,
    quoteCadence(tcehyBf, bf("13:30"), 60, false)]).toEqual(["Closed · opens Mon 09:30", true, "fresh", 900])
  const FRA = calendars.calendars.FRA
  const asc = hm => M.epochAt(FRA, "2026-05-14", hm)
  const sapAsc = { ...savedDay("frankfurt-2026-11-26-0435", "sap.f"), marketTime: asc("20:00"),
    session: { pre: null, regular: { start: asc("08:00"), end: asc("22:00") }, post: null }, current: null }
  expect([marketStatus(sapAsc, asc("20:30"), 0, calendars), M.marketAsleep(sapAsc, false, asc("20:30"), calendars),
    M.freshness(okAt(asc("20:30")), sapAsc, asc("20:30"), 0, false, null, false, calendars).state,
    quoteCadence(sapAsc, asc("20:30"), 60, false)]).toEqual(["Closed · opens Fri 08:00 CEST", true, "fresh", 900])
  // 4. Held previous-day "ok" quote waking on the next trading day: opening
  // minute awaits open, past that ages honestly, and US pre/post header matches
  // the awake animal.
  const heldNest = savedDay("listings-2026-10-07-1455", "nest")
  const thuOpen10 = at("2026-10-08", "09:30") + 10
  const thuOpen5m = at("2026-10-08", "09:35")
  const fWait = M.freshness(okAt(at("2026-10-07", "14:55")), heldNest, thuOpen10, 0, false, null, false, calendars)
  const fLate = M.freshness(okAt(at("2026-10-07", "14:55")), heldNest, thuOpen5m, 0, false, null, false, calendars)
  expect([fWait.state, fLate.state, M.freshnessText(fLate, heldNest, calendars)])
    .toEqual(["asking", "aged", "AS OF WED 14:55"])
  expect([marketStatus(heldNest, at("2026-10-08", "07:00"), 0, calendars), marketStatus(heldNest, at("2026-10-08", "17:00"), 0, calendars)])
    .toEqual(["Pre-market · opens in 2h 30m", "After hours · closed at 16:00"])
})

test("the bell rings once at a market's open and once at its close, never late, on a holiday, or for a coin", () => {
  const q = duringSession(quote)
  const bell = (quote, before, now) => M.bellBetween(quote, before, now, calendars)
  // The minute's tick over the open and the close, and a step just over.
  expect([bell(q, reg.start - 60, reg.start), bell(q, reg.start - 1, reg.start + 5), bell(q, reg.end - 30, reg.end + 30)])
    .toEqual(["open", "open", "close"])
  // Nothing between them, and nothing late: Stonks started, or the machine
  // woke, after the bell.
  expect([bell(q, reg.start + 60, reg.start + 120), bell(q, reg.start - 3600, reg.start + 60), bell(q, reg.end - 60, reg.end + 600)])
    .toEqual(["", "", ""])
  // Labor Day, whatever Yahoo's periods say, and a coin's day, ring nothing.
  const labor = 1788793200
  const fakeOpen = { ...sep4, session: { pre: null, post: null, regular: { start: labor - 3600, end: labor + 3600 } } }
  expect([bell(fakeOpen, labor - 3630, labor - 3570), bell(fakeOpen, labor + 3570, labor + 3630)]).toEqual(["", ""])
  const day = btc.session.regular
  expect([bell(btc, day.start - 30, day.start + 30), bell(btc, day.end - 30, day.end + 30)]).toEqual(["", ""])
  // A coin is never in a regular session, which it doesn't have.
  expect(M.inRegularSession(btc, day.start + 3600, calendars)).toBe(false)
})

test("freshness keeps quote age, an unanswered ask, and the refresh outcome apart", () => {
  const q = duringSession(quote)
  const trading = reg.start + 3600
  const ok = { status: "ok", receivedAt: trading - 10 }
  const live = { ...q, price: 100, marketTime: trading - 30 }
  expect(M.freshness(ok, live, trading, 0)).toMatchObject({ state: "fresh", live: true, asOf: trading - 30 })
  // The same old quote fetched again is still an old quote.
  const aged = { ...q, price: 100, marketTime: trading - 121 }
  expect(M.freshness(ok, aged, trading, 0)).toMatchObject({ state: "aged", live: false, asOf: trading - 121 })
  expect(M.freshnessText(M.freshness(ok, aged, trading, 0), q)).toBe("AS OF 10:27")
  // An old quote in its refresh's grace (`Service.asking`) says nothing of
  // its age, and claims no live price, where its last answer is old too (a
  // coin nothing kept fresh, as a surface opens); one answered a minute ago
  // is late at its source, and says "As of" through each refresh.
  const unrefreshed = { status: "ok", answeredAt: trading - 3600 }
  expect(M.freshness(unrefreshed, aged, trading, 0, true)).toMatchObject({ state: "asking", live: false })
  expect(M.freshnessText(M.freshness(unrefreshed, aged, trading, 0, true), q)).toBe("")
  expect(M.freshness(unrefreshed, aged, trading, 0, false).state).toBe("aged")
  expect(M.freshness({ status: "ok", answeredAt: trading - 60 }, aged, trading, 0, true).state).toBe("aged")
  // A refresh asked for and unanswered for 90 s is overdue, however old the
  // last answer; one nobody asked for never is.
  expect(M.freshness(ok, live, trading, trading - 89).state).toBe("fresh")
  expect(M.freshness(ok, live, trading, trading - 90)).toMatchObject({ state: "overdue", live: false })
  expect(M.freshnessText(M.freshness(ok, live, trading, trading - 90), q)).toBe("NOT UPDATING · AS OF 10:29")
  expect(M.freshnessWarns(M.freshness(ok, live, trading, trading - 90))).toBe(true)
  expect(M.freshness({ status: "ok", receivedAt: trading - 86400 }, live, trading, 0).state).toBe("fresh")
  // A failed refresh is a failure whatever the quote's age, and keeps its as-of.
  const failed = { status: "failed", receivedAt: trading - 10 }
  expect(M.freshness(failed, live, trading, 0)).toMatchObject({ state: "failed", live: false, asOf: trading - 30 })
  expect(M.freshnessText(M.freshness(failed, live, trading, 0), q)).toBe("REFRESH FAILED · AS OF 10:29")
  expect(M.freshnessWarns(M.freshness(failed, live, trading, 0))).toBe(true)
  // While Yahoo sends nothing for any listing, the warning is said once for
  // the list, and a row says only when its price is from.
  expect(M.freshnessText(M.quietFreshness(M.freshness(failed, live, trading, 0)), q)).toBe("AS OF 10:29")
  // No quote at all: unavailable, failed when the first fetch failed, and a
  // warning once its ask has gone 90 s unanswered.
  expect(M.freshness(null, null, trading, 0)).toMatchObject({ state: "unavailable", live: false })
  expect(M.freshnessText(M.freshness({ status: "failed", receivedAt: 0 }, null, trading, 0), null)).toBe("NO DATA FOR THIS SYMBOL")
  const nothing = M.freshness(null, null, trading, trading - 90)
  expect([nothing.state, M.freshnessText(nothing, null), M.freshnessWarns(nothing)]).toEqual(["overdue", "NO DATA", true])
})

test("a quote kept from an earlier session says when it is from, and warns only once asked for and unanswered", () => {
  const q = duringSession(quote)
  const close = { ...q, price: 100, marketTime: reg.end - 1 }
  const saved = { status: "saved", receivedAt: reg.end }
  // The same day: its time. Another day: the day too, so yesterday's close
  // is never read as now; in its exchange's time, with no live mark.
  const sameDay = M.freshness(saved, close, q.session.post.start + 60, 0)
  expect([sameDay.state, sameDay.live, M.freshnessText(sameDay, q)]).toEqual(["saved", false, "AS OF 15:59"])
  const nextDay = M.freshness(saved, close, reg.start + DAY + 60, 0)
  expect([nextDay.state, nextDay.live, M.freshnessWarns(nextDay), M.freshnessText(nextDay, q)])
    .toEqual(["saved", false, false, "AS OF TUE 15:59"])
  const late = M.freshness(saved, close, reg.start + DAY + 90, reg.start + DAY)
  expect([late.state, M.freshnessText(late, q)]).toEqual(["overdue", "NOT UPDATING · AS OF TUE 15:59"])
  // A week or more back: its date, as a trade says it, never a weekday read as this week's.
  const weekOld = M.freshness(saved, close, reg.start + 7 * DAY + 60, 0)
  expect(M.freshnessText(weekOld, q)).toBe("AS OF 1 SEP 15:59")
  // A row says it in sentence case, its day and month named as the hero names them.
  expect([nextDay, weekOld].map(f => M.sentenceCase(M.freshnessText(f, q)))).toEqual(["As of Tue 15:59", "As of 1 Sep 15:59"])
})

test("outside trading an old close is normal, but a failed refresh still shows", () => {
  const q = duringSession(quote)
  const night = q.session.post.end + 3600
  const closeQuote = { ...q, price: 100, marketTime: reg.end + 1 }
  const ok = { status: "ok", receivedAt: night - 60 }
  expect(M.freshness(ok, closeQuote, night, 0)).toMatchObject({ state: "fresh", live: false })
  expect(M.freshnessText(M.freshness(ok, closeQuote, night, 0), q)).toBe("")
  const failed = { status: "failed", receivedAt: night - 60 }
  expect(M.freshness(failed, closeQuote, night, 0).state).toBe("failed")
  // So does Robinhood's while a night trades: a US stock's trades that
  // failed, on its first ask or after an answer, leave unknown whether it
  // traded, whether or not it trades at night; so does a failed quote of
  // one that trades at night. A quote that failed on a night BLDP traded
  // says nothing once its trades show none, as it is no longer asked. By
  // day Yahoo's price is the newest, and nothing is said.
  const cal = M.overnightMarket(calendars)
  const nightly = { status: "ok", bars: [{ t: night - 600, p: 10, s: "overnight" }], through: night - 300, at: night - 60 }
  const nights = { AAPL: { status: "failed", bars: [], through: null, at: night - 60 }, MSFT: { status: "failed", bars: [], through: night - 3600, at: night - 60 },
    NVDA: nightly, JNJ: { status: "ok", bars: [], through: night - 600, at: night - 60 }, BLDP: { status: "ok", bars: [], through: night - 300, at: night - 60 } }
  const lastTrades = { NVDA: { status: "failed", trade: null, at: night - 30 }, BLDP: { status: "failed", trade: null, at: night - DAY } }
  expect([M.nightFailures(nights, lastTrades, true, cal), M.nightFailures(nights, lastTrades, false, cal)])
    .toEqual([{ AAPL: true, MSFT: true, NVDA: true }, {}])
  const robinhoodFailed = M.freshness(ok, closeQuote, night, 0, false, null, true)
  expect([robinhoodFailed.state, M.freshnessWarns(robinhoodFailed), M.freshnessText(robinhoodFailed, q)]).toEqual(["failed", true, "REFRESH FAILED · AS OF 16:00"])
})

test("parseSearch keeps tradable results with names and readable exchanges", () => {
  const { results: rows, note } = M.parseSearch(search)
  expect(rows[0].symbol).toBe("SHOP")
  expect(rows[0].exchange).toBe("NASDAQ")
  expect(rows.find(r => r.symbol === "SHOP.TO").exchange).toBe("TSX")
  for (const r of rows) expect(r.name.length).toBeGreaterThan(0)
  expect(note).toBe("")
})

// "vfiax" still explains the missing fund. "eurusd" leads with the pair.
test("search names the kinds it leaves out, beside what it shows or alone", () => {
  const vfiax = fixture("search-vfiax.json")
  const eurusd = fixture("search-eurusd.json")
  expect(M.parseSearch(vfiax)).toEqual({ results: [], note: "Stonks doesn't show mutual funds", topLeftOut: true })
  const pair = M.parseSearch(eurusd)
  expect(pair.results.map(r => r.symbol)).toEqual(["EURUSD=X", "M6E=F", "18QQ.Z", "Q0SF.Z"])
  expect(pair.note).toBe("Stonks doesn't show dated futures")
  expect([pair.topLeftOut, M.parseSearch(search).topLeftOut]).toEqual([false, false])
  expect(M.parseSearch({ quotes: vfiax.quotes.concat(eurusd.quotes) }).note)
    .toBe("Stonks doesn't show mutual funds or dated futures")
  expect(M.parseSearch({ quotes: [{ symbol: "W", quoteType: "WARRANT", typeDisp: "Warrant" }] }).note)
    .toBe("Stonks doesn't show warrants")
})

test("a search result opens the same listing, venue and price in the chart and row", () => {
  for (const [name, symbol, exchange] of [["gc", "GC=F", "COMEX"], ["cl", "CL=F", "NYMEX"], ["es", "ES=F", "CME"],
    ["tnx", "^TNX", "CBOE"], ["eurusd", "EURUSD=X", "FX"]]) {
    const hit = M.parseSearch(fixture("assets/" + name + "-search.json")).results[0]
    const chart = fixture("assets/" + name + "-chart.json")
    const meta = chart.chart.result[0].meta
    const q = M.parseChart(chart, cents, meta.regularMarketTime)
    expect([hit.symbol, hit.exchange, hit.instrumentType]).toEqual([symbol, exchange, q.instrumentType])
    expect([q.symbol, q.exchange, M.rowModel(q, 0, "pct").price]).toEqual([symbol, exchange, meta.regularMarketPrice])
    expect(q.points.length).toBeGreaterThan(1)
    expect(M.hasOvernight(q, calendars)).toBe(false)
  }
})

test("Globex opens at the evening bar, FX stays open through midnight and the yield keeps Chicago time", () => {
  const now = at("2026-12-22", "18:52")
  const read = name => M.parseChart(fixture("assets/" + name + "-chart.json"), cents, now)
  for (const name of ["gc", "cl", "es"]) {
    const q = read(name)
    expect(M.twoDays(q, now, calendars)).toBe(true)
    expect(q.points[0].t).toBe(at("2026-12-22", "18:00"))
    expect(M.lastTradeTime(q)).toBe(q.marketTime)
    expect(quoteCadence(q, now, 60, false)).toBe(60)
    expect(M.freshness({ status: "ok" }, q, now, 0, false, null, false, calendars).state).toBe("aged")
  }
  const fx = read("eurusd")
  expect(marketStatus(fx, now, 0, calendars)).toBe("Market open")
  // The first poll after London midnight still has yesterday's periods.
  expect(M.twoDays(fx, fx.current.regular.end + 75, calendars)).toBe(true)
  expect(M.twoDays(fx, at("2026-12-26", "12:00"), calendars)).toBe(false)
  expect(M.freshness({ status: "ok" }, fx, now, 0, false, null, false, calendars).live).toBe(true)
  const yieldQuote = read("tnx")
  expect(M.listingMeta(yieldQuote)).toBe("CBOE")
  const view = M.rowModel(yieldQuote, 0, "pct")
  const lines = M.heroLines(yieldQuote, view, null, now, yieldQuote, calendars, "pct", false)
  expect([view.priceText, lines.move, lines.caption.changeText]).toEqual(["5.011%", "+0.02%", "+0.001 PTS"])
  expect(lines.close.price).toBe("5.010%")
  const absolute = M.rowModel(yieldQuote, 0, "abs")
  expect(M.heroLines(yieldQuote, absolute, null, now, yieldQuote, calendars, "abs", false).move).toBe("+0.001 PTS")
  const day = M.dayLine(yieldQuote, M.exchangeDay(yieldQuote, now), yieldQuote)
  expect([day.range.lowText, day.range.highText, day.facts[0].value]).toEqual(["5.003%", "5.028%", "5.022%"])
  expect(M.yearLine(yieldQuote).range.lowText).toBe("3.956%")
  expect(M.tradeTime(yieldQuote, yieldQuote.marketTime, calendars)).toBe("13:59 CST")
})

test("request URLs are the exact strings Yahoo is sent, and history never takes the 1D path", () => {
  expect(M.searchUrl("a b")).toContain("q=a%20b")
  // Half a UTF-16 pair, left by a cut between an emoji's halves, is left
  // out of the words asked; a whole emoji goes.
  expect([M.searchUrl("AAPL\ud83d"), M.searchUrl("\udc00\udc00X🚀")].map(url => url.match(/q=([^&]*)/)[1])).toEqual(["AAPL", "X%F0%9F%9A%80"])
  expect(M.historyUrl("AAPL", "1D")).toBeNull()
  // The saved v7/finance/quote answers are the feed's own requests.
  const saved = name => readFileSync(join(fixtures, "fundamentals", name + ".url"), "utf8").replace(/^# /, "").trim()
  for (const [name, symbol] of [
    ["aapl-ps", "AAPL"], ["nbis-ps", "NBIS"], ["nio-ps", "NIO"], ["oklo-ps", "OKLO"],
    ["lcid-ps", "LCID"], ["ocdo-l-ps", "OCDO.L"], ["qs-ps", "QS"]
  ]) {
    const url = saved("quote-" + name)
    const crumb = decodeURIComponent(url.match(/crumb=([^&]+)/)[1])
    expect(M.quoteUrl(symbol, crumb)).toBe(url)
  }
})

test("the saved NVDA split response uses split-adjusted close columns on both sides", () => {
  const json = fixture("history/nvda-split.json")
  const split = json.chart.result[0].events.splits["1718026200"]
  const history = M.parseHistory(json, "1Y")
  expect(split.splitRatio).toBe("10:1")
  expect(history.bars[4]).toMatchObject({ t: 1717767000, c: 120.88800048828125 })
  expect(history.bars[5]).toMatchObject({ t: 1718026200, c: 121.79000091552734 })
  expect(history.bars[5].c / history.bars[4].c).toBeCloseTo(1.0074614554265338, 10)
  expect(history.bars[0].c).toBe(115)
  expect(json.chart.result[0].indicators.adjclose[0].adjclose[0]).toBe(114.67301177978516)
})

test("historyGeometry uses uniform bar spacing and retains bar facts", () => {
  const history = M.parseHistory(fixture("history/aapl-1y.json"), "1Y")
  const geometry = M.historyGeometry(history)
  const step = 1 / (history.bars.length - 1)
  expect(geometry.points.length).toBe(history.bars.length)
  expect(geometry.points[0]).toMatchObject({ x: 0, t: 1757683800, p: 234.07000732421875, ext: false })
  expect(geometry.points[geometry.points.length - 1]).toMatchObject({ x: 1, t: 1789133400, p: 332.2699890136719, ext: false })
  for (let i = 1; i < geometry.points.length; i++)
    expect(geometry.points[i].x - geometry.points[i - 1].x).toBeCloseTo(step, 12)
  const closes = history.bars.map(bar => bar.c).concat([history.baseline])
  expect(geometry.day).toBe(false)
  // Headroom: every close and the baseline sit strictly inside the range.
  expect(geometry.lo).toBeLessThan(Math.min(...closes))
  expect(geometry.hi).toBeGreaterThan(Math.max(...closes))
  expect(geometry.baselineY).toBeGreaterThan(0)
  expect(geometry.baselineY).toBeLessThan(1)
  expect(geometry.start).toBe(1757683800)
  expect(geometry.end).toBe(1789133400)
  // A start above every close still sits on the chart.
  const above = M.historyGeometry({ range: "1M", baseline: 120, bars: [{ t: 1, c: 100 }, { t: 2, c: 110 }] })
  expect(above.baselineY > 0 && above.baselineY < 1).toBe(true)
})

test("5Y and longer draw on a log scale; shorter ranges stay linear", () => {
  const weekly = M.parseHistory(fixture("history/aapl-5y.json"), "5Y")
  const geometry = M.historyGeometry(weekly)
  const logY = p => 1 - (Math.log(p) - Math.log(geometry.lo)) / (Math.log(geometry.hi) - Math.log(geometry.lo))
  for (const point of geometry.points) expect(point.y).toBeCloseTo(logY(point.p), 12)
  expect(geometry.baselineY).toBeCloseTo(logY(weekly.baseline), 12)
  const highest = geometry.points.reduce((a, b) => (b.p > a.p ? b : a))
  const lowest = geometry.points.reduce((a, b) => (b.p < a.p ? b : a))
  expect(Math.min(...geometry.points.map(point => point.y))).toBe(highest.y)
  expect(Math.max(...geometry.points.map(point => point.y))).toBe(lowest.y)
  // The scrub walks bars by position, so the scale cannot move it.
  const bar = weekly.bars[100]
  expect(M.historyBarAt(weekly, geometry.points[100].x)).toBe(bar)
  expect(M.historyFraction(weekly, bar.t)).toBe(geometry.points[100].x)
  const long = M.historyGeometry({ ...weekly, range: "All" })
  const longY = p => 1 - (Math.log(p) - Math.log(long.lo)) / (Math.log(long.hi) - Math.log(long.lo))
  for (const point of long.points) expect(point.y).toBeCloseTo(longY(point.p), 12)
  const linear = M.historyGeometry({ ...weekly, range: "1Y" })
  const linearY = p => 1 - (p - linear.lo) / (linear.hi - linear.lo)
  for (const point of linear.points) expect(point.y).toBeCloseTo(linearY(point.p), 12)
})

// A price at or under zero is none, as a zero high or low is: a day's
// negative price, zero previous close, and negative first close; a range's
// zero previous close and negative first close, its START then its first
// good close, its long range still on a log scale. No "-5.00" on every
// coin, no "0.00%", no "START 0.00", no cliff at the chart's left.
test("a price at or under zero in an answer is left out", () => {
  const day = fixture("aapl.json")
  const meta = day.chart.result[0].meta
  const closes = day.chart.result[0].indicators.quote[0].close
  const firstTime = day.chart.result[0].timestamp[0]
  meta.regularMarketPrice = -5
  meta.chartPreviousClose = 0
  closes[0] = -1
  const q = M.parseChart(day)
  expect([q.price, q.prevClose]).toEqual([null, null])
  expect(q.points.some(p => p.t === firstTime || p.p <= 0)).toBe(false)
  // With no previous close the day's trades set its scale alone, and it
  // draws no dashed line: a null close would draw one at zero, the day
  // squeezed flat against the top.
  const day1 = M.chartGeometry(q, calendars)
  const ys = day1.points.map(p => p.y)
  expect(day1.baselineY).toBeNull()
  expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.8)
  const year = fixture("history/aapl-5y.json")
  year.chart.result[0].meta.chartPreviousClose = 0
  year.chart.result[0].indicators.quote[0].close[0] = -1
  year.chart.result[0].indicators.quote[0].low[1] = 0
  const h = M.parseHistory(year, "5Y")
  const secondClose = year.chart.result[0].indicators.quote[0].close[1]
  expect(h.bars[0].t).toBe(year.chart.result[0].timestamp[1])
  expect([h.baseline, h.bars[0].l]).toEqual([secondClose, null])
  const geometry = M.historyGeometry(h)
  const logY = p => 1 - (Math.log(p) - Math.log(geometry.lo)) / (Math.log(geometry.hi) - Math.log(geometry.lo))
  for (const point of geometry.points) expect(point.y).toBeCloseTo(logY(point.p), 12)
})

test("history scrub lookup snaps to a bar and maps its timestamp back", () => {
  const history = M.parseHistory(fixture("history/aapl-1y.json"), "1Y")
  const middle = history.bars[125]
  expect(M.historyBarAt(history, 0.5)).toBe(middle)
  expect(M.historyFraction(history, middle.t)).toBe(0.5)
  expect(M.historyBarAt(history, -1)).toBe(history.bars[0])
  expect(M.historyBarAt(history, 2)).toBe(history.bars[history.bars.length - 1])
  expect(M.historyFraction(history, history.bars[0].t - 1)).toBe(-1)
  expect(M.historyFraction(history, history.bars[history.bars.length - 1].t + 1)).toBe(-1)
})

// A range's high and low, each with its bar's place and its date, as its
// chart's marks show them (`rangeEnds`, `rangeMarks`).
const marksOf = (h, q) => M.rangeMarks(h, M.rangeEnds(h, null, q), q)

test("a range marks its high and low on its chart, over their bars, with their dates", () => {
  const aapl = M.parseHistory(fixture("history/aapl-1y.json"), "1Y")
  const week = M.parseHistory(fixture("history/nest-5d.json"), "1W")
  const month = M.parseHistory(fixture("history/nest-1mo.json"), "1M")
  const fab = M.parseHistory(fixture("history/fab-max.json"), "All")
  const weekly = M.parseHistory(fixture("history/aapl-5y.json"), "5Y")
  const quarters = M.parseHistory(fixture("history/msft-2026-11-11-1800-max.json"), "All")
  const marks = h => {
    const m = marksOf(h)
    return `HIGH ${m.high.price} ${m.high.date} · LOW ${m.low.price} ${m.low.date}`
  }
  expect(marks(aapl)).toBe("HIGH 344.57 29 JUL 2026 · LOW 229.02 12 SEP 2025")
  expect(marks(week)).toBe("HIGH 254.74 8 SEP · LOW 209.40 4 SEP")
  expect(marks(month)).toBe("HIGH 280.83 17 AUG · LOW 194.80 1 SEP")
  expect(marks(fab)).toBe("HIGH 142.92 1 AUG 2025 · LOW 16.60 30 APR 2026")
  // The year whole, as the scrub writes it: "JAN 23" would read as 23
  // January.
  expect(marks(weekly)).toBe("HIGH 344.57 JUL 2026 · LOW 124.17 JAN 2023")
  // MSFT's All comes in quarters: each names its three months, as its high
  // could be in any of them.
  expect(marks(quarters)).toBe("HIGH 559.15 SEP–NOV 2026 · LOW 0.09 JUN–AUG 1986")
  // Each stands where the chart draws the bar that made it.
  for (const h of [aapl, week, month, fab, weekly, quarters]) {
    const m = marksOf(h)
    const highs = h.bars.map(b => b.h).filter(Number.isFinite)
    const lows = h.bars.map(b => b.l).filter(Number.isFinite)
    expect(M.historyBarAt(h, m.high.x).h).toBe(Math.max(...highs))
    expect(M.historyBarAt(h, m.low.x).l).toBe(Math.min(...lows))
  }
  // No bars, no marks.
  expect(marksOf({ ...week, bars: [] })).toBeNull()
  // A weekly bar names no day, so it carries its year even when the whole
  // period sits inside one.
  const oneYear = {
    ...weekly, interval: "1wk",
    bars: weekly.bars.filter(bar => bar.t >= 1767225600 && bar.t < 1798761600)
  }
  expect(M.historySpansYears(oneYear)).toBe(false)
  expect(marks(oneYear)).toMatch(/^HIGH [\d.]+ [A-Z]{3} 2026 · LOW [\d.]+ [A-Z]{3} 2026$/)
  expect(M.historyScrubForms(aapl, aapl.bars[0])[0]).toBe("12 SEP 2025 · 234.07")
  expect(M.historyScrubForms(week, week.bars[0])[0]).toBe("4 SEP 09:30 · 213.58")
  expect(M.historyScrubForms({ ...week, interval: "30m" }, week.bars[0])[0]).toBe("4 SEP 09:30 · 213.58")
  expect(M.historyScrubForms(month, month.bars[0])[0]).toBe("12 AUG 09:30 · 233.17")
  expect(M.historyScrubForms({ ...week, interval: "1wk" }, week.bars[0])[0]).toBe("WEEK OF 4 SEP · 213.58")
  expect(M.historyScrubForms({ ...aapl, interval: "1mo" }, aapl.bars[0])[0]).toBe("SEP 2025 · 234.07")
  // A quarter names its year on each side of a new year. The live moment
  // Yahoo appends to the quarters is a moment, so its own month.
  const december = quarters.bars.filter(b => new Date(b.t * 1000).getUTCMonth() === 11).at(-1)
  expect([december, quarters.bars.at(-1)].map(b => M.historyScrubForms(quarters, b)[0])).toEqual(["DEC 2025–FEB 2026 · 392.74", "NOV 2026 · 521.13"])
  // A week whose trading days cross into a new month names both months, as
  // its high could be in either: a stock's Monday to Friday, a coin's Monday
  // to Sunday. The scrub names the week by its Monday.
  const weekOf = date => weekly.bars.find(b => M.historyScrubForms(weekly, b)[1] === `WEEK OF ${date}`)
  const highOf = (bar, quote) => marksOf({ ...weekly, bars: weekly.bars.map(b => (b === bar ? { ...b, h: 1000 } : b)) }, quote).high.date
  const stock = { priceDigits: 2 }
  const coin = { priceDigits: 2, crypto: true }
  expect([stock, coin].map(q => highOf(weekOf("27 OCT 2025"), q))).toEqual(["OCT 2025", "OCT–NOV 2025"])
  expect([stock, coin].map(q => highOf(weekOf("29 DEC 2025"), q))).toEqual(["DEC 2025–JAN 2026", "DEC 2025–JAN 2026"])
  expect([stock, coin].map(q => highOf(weekOf("5 JAN 2026"), q))).toEqual(["JAN 2026", "JAN 2026"])
})

// A range is fetched each hour and the quote each minute, so the quote's day
// can pass every bar a range holds, or come before the range has a bar for
// it: on every range, its high and low count, dated by its day. RGTI made its
// 52-week low of 11.77 on 14 October 2026; its 1Y answer from before had the
// day at 12.05.
test("every range's line and marks take in the quote's day, dated by its day", () => {
  const saved = name => ({
    q: M.parseChart(fixture(`first-day-2026-10-14/${name}-day.json`)),
    h: M.parseHistory(fixture(`first-day-2026-10-14/${name}-1y.json`), "1Y")
  })
  const rgti = saved("rgti")
  const earlier = { ...rgti.h, bars: rgti.h.bars.map((b, i, all) => (i === all.length - 1 ? { ...b, l: 12.05 } : b)) }
  const low = marksOf(earlier, rgti.q).low
  expect(`${low.price} ${low.date}`).toBe("11.77 14 OCT 2026")
  expect(M.historyBarAt(earlier, low.x)).toBe(earlier.bars[earlier.bars.length - 1])
  expect(M.rangeLine(earlier, M.rangeEnds(earlier, null, rgti.q), rgti.q).range.lowText).toBe("11.77")
  // A quarter's bar begins months before the day, so the day keeps its own
  // month, at the line's end. At 18:00 on 11 November, MSFT's All ends on
  // its after-hours price, after the quarter of 1 September.
  const evening = topsAt("ranges-2026-11-11-1800")
  const quarters = M.viewChart("MSFT", "All", evening.quotes, {},
    { "MSFT|All": { status: "ok", history: M.parseHistory(fixture("history/msft-2026-11-11-1800-max.json"), "All") } }, evening.nights, calendars).history
  expect(marksOf(quarters, { ...evening.quotes.MSFT, dayHigh: 600 }).high).toEqual({ x: 1, price: "600.00", date: "NOV 2026" })
  // So does a week's: Yahoo's weekly answer ends with the week of Monday 7
  // September and the live moment, Friday the 11th, as a bar of its own.
  // A day after the range's last bar counts too, at its end: the Monday
  // after the live moment, and the Nikkei's 14 October, its bar taken away
  // or sent without its close.
  const weekly = M.parseHistory(fixture("history/aapl-5y.json"), "5Y")
  const weekOf = weekly.bars[weekly.bars.length - 2]
  expect(weekly.bars[weekly.bars.length - 1].t).toBe(weekly.liveAt)
  const thursday = { figuresDay: weekOf.t + 3 * DAY, dayHigh: 400, dayLow: 300, priceDigits: 2 }
  for (const day of [thursday, { ...thursday, figuresDay: weekOf.t + 7 * DAY }])
    expect(marksOf(weekly, day).high).toEqual({ x: 1, price: "400.00", date: "SEP 2026" })
  const n225 = saved("n225")
  for (const h of [{ ...n225.h, unclosed: [] }, n225.h])
    expect(marksOf(h, { ...n225.q, dayHigh: 80000 }).high).toEqual({ x: 1, price: "80,000", date: "14 OCT 2026" })
  // On 15-minute bars the day's high stands at its last bar: NEST's week
  // to Friday 11 September, a high past every bar's.
  const week = M.parseHistory(fixture("history/nest-5d.json"), "1W")
  const lastBar = week.bars.at(-1)
  const open = week.bars.find(b => lastBar.t - b.t < 7 * 3600)
  const high = marksOf(week, { figuresDay: open.t, dayHigh: 999, dayLow: 1, priceDigits: 2 }).high
  expect([M.historyBarAt(week, high.x), high.price, high.date]).toEqual([lastBar, "999.00", "11 SEP"])
  // A coin's 24 hours cross midnight, so each end is dated by the bar it
  // came from: Bitcoin's at 13:22 New York on 28 October began at 17:20 UTC
  // on the 27th, and its high of 81,694 came at 08:35 UTC on the 28th.
  const coin = M.parseChart(fixture("moments/coin-2026-10-28-1322/btc-usd.json"), cents)
  const year = M.parseHistory(fixture("history/btc-usd-1y.json"), "1Y")
  const under = { ...year, bars: year.bars.map(b => ({ ...b, h: Math.min(b.h, 80000) })) }
  expect(marksOf(under, coin).high).toEqual({ x: 1, price: "81,694", date: "28 OCT 2026" })
  // A quote kept from before the range counts for nothing, nor do its
  // trades: MSFT's of 11 September beside its week to 11 November.
  const september = M.parseChart(fixture("msft-2026-09-11-day-prepost.json"))
  const november = M.parseHistory(fixture("history/msft-2026-11-11-1800-5d.json"), "1W")
  expect(M.rangeEnds(november, null, september, september.points)).toEqual(M.rangeEnds(november))
})

// Yahoo's daily answer for Tokyo leaves the day's close out after the
// close, with the day's high, low, and shares: Toyota's 1Y on 16 October.
// They count in the range's high, low, and VOL; the chart draws closes, so
// it leaves the bar out, and no close is made up: the last three days must
// not read VOL 51.4M and a high of 3,046.
test("a bar without a close counts its high, low, and volume in the range, and is not drawn", () => {
  const json = fixture("history/7203-t-1y.json")
  const year = M.parseHistory(json, "1Y")
  expect(year.unclosed).toEqual([{ t: Date.UTC(2026, 9, 16) / 1000, o: 3051, h: 3096, l: 3047, c: null, v: 25007500 }])
  expect(year.bars.length).toBe(242)
  expect(year.bars.every(bar => bar.c > 0)).toBe(true)
  // The answer's last three days, as Yahoo sent them.
  const three = structuredClone(json)
  const result = three.chart.result[0]
  result.timestamp = result.timestamp.slice(-3)
  for (const key of Object.keys(result.indicators.quote[0])) result.indicators.quote[0][key] = result.indicators.quote[0][key].slice(-3)
  const days = M.parseHistory(three, "1Y")
  expect(days.bars.length).toBe(2)
  const line = said(M.rangeLine(days, M.rangeEnds(days, null, null), null))
  expect(line.split(" · ").filter(part => part.startsWith("VOL"))).toEqual(["VOL 76.4M"])
  expect(M.periodStats(days).high).toEqual({ p: 3096, t: Date.UTC(2026, 9, 16) / 1000 })
  // Its mark stands at the chart's right edge, dated the day it was made.
  const high = marksOf(days, null).high
  expect([high.x, high.price, high.date]).toEqual([1, "3,096.00", "16 OCT"])
  // Without its volume, the day's high still counts, and VOL is left out
  // rather than undercount the range.
  const noVolume = { ...days, unclosed: days.unclosed.map(bar => ({ ...bar, v: null })) }
  expect([M.rangeVolume(noVolume), M.periodStats(noVolume).high.p]).toEqual(["", 3096])
})

// On a range, the first info line is the range's: its low and high (as its
// marks) with the price between them, then START, the price its change is
// measured from, and VOL over the range, where the day's OPEN and VOL sit.
test("a range's line gives its low and high, START, and the volume traded over it", () => {
  const nest = M.parseChart(fixture("nest-2026-09-11-day-prepost.json"))
  const rangeLine = (h, q) => said(M.rangeLine(h, M.rangeEnds(h, null, q), q))
  const week = M.parseHistory(fixture("history/nest-5d.json"), "1W")
  expect(rangeLine(week, nest)).toBe("1W · 209.40–254.74 @224.55 · START 210.63 · VOL 69.5M")
  // Yahoo's weekly answer ends with the live moment as a bar of its own,
  // whose volume the week's bar before it already counts: 80.5B with it.
  expect(rangeLine(M.parseHistory(fixture("history/aapl-5y.json"), "5Y"), quote))
    .toBe("5Y · 124.17–344.57 @325.13 · START 148.97 · VOL 80.4B")
  // An index has its volume; with no quote the tick is the last close.
  expect(rangeLine(M.parseHistory(fixture("history/gspc-1y.json"), "1Y"), null))
    .toBe("1Y · 6,316.91–7,844.52 @7,735.81 · START 6,629.07 · VOL 1.34T")
  // A bar whose volume isn't known leaves VOL out rather than undercount
  // it, and so does an answer with no volume above zero.
  expect(rangeLine({ ...week, bars: week.bars.map((b, i) => (i === 3 ? { ...b, v: null } : b)) }, nest).endsWith("VOL _")).toBe(true)
  expect(rangeLine({ ...week, bars: week.bars.map(b => ({ ...b, v: 0 })) }, nest).endsWith("VOL _")).toBe(true)
})

// A listing younger than its range says so under its change, with the day
// it began, in place of the range's name. All starts where the listing
// does, so it never says SINCE; nor does a listing whose start Yahoo
// doesn't give.
test("a listing younger than its range says SINCE its first day under the change", () => {
  const fig = fixture("history/fig-max.json")
  const label = (range, h) => M.historyRowModel(h || M.parseHistory(fig, range), quote, 0).periodLabel
  expect(label("5Y")).toBe("SINCE 31 JUL 2025")
  expect(label("All")).toBe("ALL")
  expect(label("5Y", { ...M.parseHistory(fig, "5Y"), firstTradeDate: null })).toBe("5Y")
  expect(label("1Y", M.parseHistory(fixture("history/aapl-1y.json"), "1Y"))).toBe("1Y")
})

test("historyRowModel uses the quote until a historical bar is scrubbed", () => {
  const history = M.parseHistory(fixture("history/aapl-1y.json"), "1Y")
  const resting = M.historyRowModel(history, quote, 0)
  expect(resting).toMatchObject({ price: 325.13, asOf: 1788292801, changeText: "+41.34%", periodLabel: "1Y", dayUp: true })
  const bar = history.bars[20]
  expect(M.historyRowModel(history, quote, bar.t)).toMatchObject({ price: 245.27000427246094, asOf: bar.t, changeText: "+6.63%" })
  // The direction follows the change shown: up at rest, down on a bar under
  // the baseline.
  const below = {
    symbol: "TEST", range: "1Y", interval: "1d", baseline: 300,
    bars: [{ t: 1, h: 251, l: 249, c: 250 }, { t: 2, h: 281, l: 279, c: 280 }]
  }
  expect(M.historyRowModel(below, { ...quote, price: 325 }, 0).dayUp).toBe(true)
  expect(M.historyRowModel(below, quote, 1)).toMatchObject({ price: 250, tone: "down", dayUp: false })
  const fallback = M.historyRowModel(history, null, 0)
  expect(fallback).toMatchObject({
    symbol: "AAPL", name: "AAPL", price: 332.2699890136719,
    asOf: history.bars[history.bars.length - 1].t
  })
  expect(M.historyRowModel(null, quote, 0)).toBeNull()
})

// ---------------------------------------------------------------- a run's answers

// NEST's and SPY's Friday 11 September, as a chart answers, and a run of
// one request each or one spark for both.
const nestDay = () => M.parseChart(fixture("nest-2026-09-11-day-prepost.json"), cents)
const spyDay = () => M.parseChart(fixture("spy-2026-09-11-day-prepost.json"), cents)
const charts = (...symbols) => symbols.map(symbol => ({ symbols: [symbol], spark: false }))
const answer = (index, kind, outcomes = {}) => ({ index, kind, outcomes })
const read = (quote, unjudged = false) => ({ quote, unjudged })
const nothingHeld = asked => ({ quotes: {}, entries: {}, asked, tries: {}, toJudge: [] })

test("a run's answers show their quotes, give nothing to a stock removed while it was out, and a quote that comes again unchanged keeps the one on screen", () => {
  const now = nestDay().marketTime + 60
  const first = M.quotesLanded(nothingHeld({ NEST: now - 5, SPY: now - 5 }), charts("NEST", "SPY"),
    [answer(0, "ok", { NEST: read(nestDay()) }), answer(1, "ok", { SPY: read(spyDay()) })], ["NEST"], calendars, now)
  expect([Object.keys(first.quotes), first.entries.NEST, "NEST" in first.asked, first.back])
    .toEqual([["NEST"], { status: "ok", receivedAt: now, answeredAt: now }, false, ["NEST", "SPY"]])
  // A minute on the same day comes again: the row keeps the quote it shows,
  // so nothing is worked out again, and says it was answered now.
  const held = { ...first, asked: { NEST: now + 55 } }
  const again = M.quotesLanded(held, charts("NEST"), [answer(0, "ok", { NEST: read(nestDay()) })], ["NEST"], calendars, now + 60)
  expect([again.quotes === first.quotes, again.entries.NEST.receivedAt]).toEqual([true, now + 60])
  // So does one whose quote carries its listing date, as a new listing's
  // does: the unchanged answer keeps it, and the quote on screen.
  const dated = { ...held, quotes: M.withListDates(first.quotes, { NEST: { listDate: "2026-09-11" } }, now) }
  const datedAgain = M.quotesLanded(dated, charts("NEST"), [answer(0, "ok", { NEST: read(nestDay()) })], ["NEST"], calendars, now + 60)
  expect([dated.quotes.NEST.listDate, datedAgain.quotes === dated.quotes]).toEqual(["2026-09-11", true])
  // Tokyo's first answer a quarter hour into Monday 2 November, with no
  // close of Friday's held: Yahoo may still count from Thursday's, so the
  // row leaves the move out (`carryClose`).
  const monday = at("2026-11-01", "19:15")
  const tokyo = M.quotesLanded(nothingHeld({ "7203.T": monday }), charts("7203.T"),
    [answer(0, "ok", { "7203.T": read(M.parseChart(fixture("moments/tokyo-2026-11-01-1915/2d/7203.t.json"), cents)) })], ["7203.T"], calendars, monday)
  expect(M.rowModel(tokyo.quotes["7203.T"], 0, "pct").changeText).toBe("\u2014")
})

test("a bad answer is asked again after a wait, twice, then the row says it failed and keeps its last price; a refusal leaves it asked, for the gate to pace", () => {
  const now = nestDay().marketTime + 60
  const shown = M.quotesLanded(nothingHeld({ NEST: now }), charts("NEST"), [answer(0, "ok", { NEST: read(nestDay()) })], ["NEST"], calendars, now)
  var held = { ...shown, asked: { NEST: now + 60 } }
  const tried = []
  for (let i = 0; i < 3; i++) {
    const next = M.quotesLanded(held, charts("NEST"), [answer(0, "bad")], ["NEST"], calendars, now + 60 + i)
    tried.push([next.retry, next.entries.NEST.status, "NEST" in next.asked])
    held = next
  }
  expect(tried).toEqual([[["NEST"], "ok", true], [["NEST"], "ok", true], [[], "failed", false]])
  expect([held.quotes.NEST === shown.quotes.NEST, held.entries.NEST.receivedAt, held.entries.NEST.answeredAt]).toEqual([true, now, now + 62])
  // Refused, or no answer at all: still asked, with no try counted.
  for (const kind of ["refused", "none"]) {
    const paced = M.quotesLanded({ ...shown, asked: { NEST: now + 60 } }, charts("NEST"), [answer(0, kind)], ["NEST"], calendars, now + 60)
    expect([paced.retry, "NEST" in paced.asked, paced.tries, paced.entries]).toEqual([[], true, {}, shown.entries])
  }
})

test("a spark day with a jump shows at once and is checked on a chart, whose answer, good or bad, ends the check and keeps the spark's time for the row's next ask", () => {
  const now = nestDay().marketTime + 60
  const spark = [{ symbols: ["NEST", "SPY"], spark: true }]
  const sparked = M.quotesLanded(nothingHeld({ NEST: now, SPY: now }), spark,
    [answer(0, "ok", { NEST: read(nestDay(), true), SPY: read(spyDay()) })], ["NEST", "SPY"], calendars, now)
  expect([Object.keys(sparked.quotes), sparked.toJudge]).toEqual([["NEST", "SPY"], ["NEST"]])
  // The chart asked only to check it, answered 30 s on: the row shows the
  // chart's quote, and is next asked a minute from the spark's answer.
  const checked = M.quotesLanded(sparked, charts("NEST"), [answer(0, "ok", { NEST: read(nestDay()) })], ["NEST", "SPY"], calendars, now + 30)
  expect([checked.toJudge, checked.entries.NEST.receivedAt, checked.entries.NEST.answeredAt]).toEqual([[], now + 30, now])
  // A bad chart changes nothing on the row, and the check ends.
  const failed = M.quotesLanded(sparked, charts("NEST"), [answer(0, "bad")], ["NEST", "SPY"], calendars, now + 30)
  expect([failed.toJudge, failed.entries.NEST, failed.retry, failed.quotes]).toEqual([[], sparked.entries.NEST, [], sparked.quotes])
})

// ---------------------------------------------------------------- overnight

// Robinhood's answer by symbol, read as the feed reads it, each symbol by
// its place in the request.
const overnight = (answer, symbols) => {
  const results = M.overnightResults(answer)
  return results && Object.fromEntries(symbols.map((symbol, i) => [symbol, M.overnightAnswer(results, symbols, i)]))
}
// Robinhood's saved span=day answer for a moment, by symbol: the bars that
// traded, and how far it reached.
const traded = (set, symbols) => overnight(fixture(`moments/${set}/robinhood-day.json`), symbols)
const savedDay = (set, name) => M.parseChart(fixture(`moments/${set}/${name}.json`))
const at = (date, clock) => M.epochAt(US, date, clock)

test("Robinhood's answer keeps only the bars that traded, by the symbols asked for", () => {
  // Saved Friday 2 October at 13:40 New York. bounds=24_5 still fills SILK's
  // quiet five-minute slots with flat interpolated bars; GRIT.TO, a Toronto
  // listing Robinhood does not trade, comes back empty in its place.
  const raw = fixture("moments/day/robinhood-day.json").results
  const bars = traded("day", ["NEST", "SILK", "REED", "GRIT.TO"])
  expect(raw[1].historicals.length).toBe(288)
  expect(bars.SILK.bars.length).toBe(288 - raw[1].historicals.filter(b => b.interpolated).length)
  expect(bars.NEST.bars.filter(b => b.s === "overnight").length).toBe(96)
  expect(bars.REED.bars.filter(b => b.s === "overnight")).toEqual([])
  expect(bars["GRIT.TO"]).toEqual({ bars: [], from: null, through: null })
  // It reaches its newest slot, traded or not: REED traded in none of
  // them, and still reaches as far as SILK and NEST.
  expect(bars.REED.through).toBe(Date.parse(raw[2].historicals.at(-1).begins_at) / 1000)
  expect([bars.NEST.through, bars.SILK.through]).toEqual([bars.REED.through, bars.REED.through])
  // Asked in another order than it answers in, each listing still reads its
  // own result. One the answer leaves out is no answer, so it is asked
  // again soon, and never taken for one Robinhood doesn't carry, even where
  // the placeholder of one it doesn't carry has moved into its place.
  const day = fixture("moments/day/robinhood-day.json")
  expect(overnight(day, ["SILK", "NEST"])).toEqual({ SILK: bars.SILK, NEST: bars.NEST })
  expect(overnight({ results: day.results.filter((_, i) => i !== 2) }, ["NEST", "SILK", "REED", "GRIT.TO"]))
    .toEqual({ NEST: bars.NEST, SILK: bars.SILK, REED: null, "GRIT.TO": null })
  expect(overnight({ results: day.results.slice(1) }, ["NEST", "SILK"])).toEqual({ NEST: null, SILK: bars.SILK })
  expect(overnight({ chart: {} }, ["NEST"])).toBeNull()
})

test("a refresh within half an hour asks Robinhood for the last hour, which brings the day in hand up to what a day asked then holds", () => {
  // Saved Wednesday 7 October at 00:05 and 01:00 New York, 55 minutes
  // apart, as a night's refreshes come with the panel closed between.
  const earlier = traded("2026-10-07-0005", ["NEST"]).NEST
  const later = fixture("moments/2026-10-07-0100/robinhood-day.json")
  const hour = { results: later.results.map(r => ({ ...r, span: "hour", historicals: r.historicals.slice(-12) })) }
  const joined = M.joinTrades(earlier, overnight(hour, ["NEST"]).NEST)
  const day = overnight(later, ["NEST"]).NEST
  expect(joined.through).toBe(day.through)
  expect(joined.bars.filter(b => b.t >= day.from)).toEqual(day.bars)
  // The older trades stay: a chart of the day before still has them.
  expect(joined.bars[0]).toEqual(earlier.bars[0])
  // An hour that answers nothing keeps the trades in hand.
  expect(M.joinTrades(earlier, { bars: [], from: null, through: null })).toEqual({ bars: earlier.bars, through: earlier.through })
  // A day asked again joins on to the trades in hand too, so a thin stock
  // keeps the night before that the day no longer reaches. BLDP traded on
  // Wednesday night until 00:20, and, its Thursday night's trades taken
  // out, not since: a day asked at 00:35 on Friday reaches back only to
  // 00:35 on Thursday, and alone would put BLDP to sleep mid-night.
  const cal = M.overnightMarket(calendars)
  const thin = traded("night-2026-11-19-2216", fixture("moments/night-2026-11-19-2216/robinhood-day.json").results.map(r => r.symbol)).BLDP
  const quiet = { ...thin, bars: thin.bars.filter(b => !(b.s === "overnight" && b.t >= at("2026-11-19", "20:00"))) }
  const from = at("2026-11-20", "00:35") - DAY
  const again = { bars: quiet.bars.filter(b => b.t >= from), from, through: at("2026-11-20", "00:30") }
  expect([M.tradesAtNight(again, cal), M.tradesAtNight(M.keptTrades(quiet, again, "day"), cal)]).toEqual([false, true])
  // With none in hand, a day stands as it came, and an hour is left
  // unanswered.
  expect([M.keptTrades(undefined, again, "day"), M.keptTrades(undefined, again, "hour")]).toEqual([{ bars: again.bars, through: again.through }, null])
  // Ten minutes after the newest slot in hand, the hour reaches back past
  // it; an hour after, it would leave slots out, so the day is asked again,
  // as it is for a listing never answered.
  expect(M.overnightSpan({ through: earlier.through }, earlier.through + 10 * 60)).toBe("hour")
  expect(M.overnightSpan({ through: earlier.through }, earlier.through + 60 * 60)).toBe("day")
  expect(M.overnightSpan(undefined, earlier.through)).toBe("day")
  expect(M.overnightSpan({ through: null }, earlier.through)).toBe("day")
})

test("on a morning Yahoo left an hour empty, Robinhood is asked once more for the listings that trade at night, once its bars for the hour are in, and on no other saved day", () => {
  // Monday 2 November at 09:41: Yahoo sent no bar from 08:30 to 09:29, and
  // the trades in hand stop where the night ended, asked at 04:10.
  const set = "open-2026-11-02-0941"
  const names = ["NBIS", "CRWV", "SHOP"]
  const quotes = Object.fromEntries(names.map(s => [s, savedDay(set, s.toLowerCase())]))
  const whole = traded(set, names)
  const nightEnd = at("2026-11-02", "04:05")
  const asked = at("2026-11-02", "04:10")
  const inHand = Object.fromEntries(names.map(s => [s, { status: "ok", bars: whole[s].bars.filter(b => b.t <= nightEnd), through: nightEnd, at: asked }]))
  const listDates = Object.fromEntries(names.map(s => [s, { status: "ok", listDate: null, at: asked }]))
  const asks = (clock, changes = {}) => {
    const now = at("2026-11-02", clock)
    return M.overnightAsks({ open: false, pill: true, featured: "NBIS", quoteEntries: Object.fromEntries(names.map(s => [s, { status: "ok", receivedAt: now, answeredAt: now }])),
      quotes, overnightSymbols: names, allSymbols: names, inSight: names, preview: "", previewShown: false, previewQuote: null, listDates, nights: inHand, now, calendars, ...changes })
  }
  // NBIS and CRWV traded on Yahoo in every slot up to 08:25; SHOP, thin,
  // left no stretch of its own, but is asked with them on such a day.
  expect(names.map(s => M.yahooHole(quotes[s]))).toEqual([at("2026-11-02", "09:25"), at("2026-11-02", "09:25"), null])
  // Of two stretches, the last: NBIS with an earlier half hour, 06:00 to 06:35, taken out too.
  const twice = { ...quotes.NBIS, points: quotes.NBIS.points.filter(p => p.t < at("2026-11-02", "06:00") || p.t >= at("2026-11-02", "06:40")) }
  expect(M.yahooHole(twice)).toBe(at("2026-11-02", "09:25"))
  // Before the open, Yahoo's two-day answer holds the coming pre-market
  // after the day that closed: AAPL at 06:00 on Friday 23 October, with
  // Yahoo's 05:00 to 05:30 taken out after twelve slots that traded, is
  // such a stretch too.
  const morning = savedDay("night-2026-10-23-0600", "aapl")
  const holed = { ...morning, points: morning.points.filter(p => p.t < at("2026-10-23", "05:00") || p.t >= at("2026-10-23", "05:35")) }
  expect(M.yahooHole(holed)).toBe(at("2026-10-23", "05:30"))
  // Robinhood's bar for 09:25 is in by 09:35: the pill's stock alone with
  // nothing open, every row in sight with a surface open, the pill on SHOP too.
  expect([asks("09:34"), asks("09:35"), asks("09:35", { open: true }), asks("09:35", { featured: "SHOP" })]).toEqual([null,
    { listDates: [], trades: ["NBIS"] }, { listDates: [], trades: names }, { listDates: [], trades: ["SHOP"] }])
  // Once an answer from then on is in, nothing asks again, whether it
  // reached the hour or not; a failed one is asked again 5 minutes on.
  const after = entry => Object.fromEntries(names.map(s => [s, { ...inHand[s], ...entry }]))
  const then = at("2026-11-02", "09:35")
  expect([asks("10:30", { nights: after({ through: at("2026-11-02", "09:30"), at: then }) }),
    asks("10:30", { nights: after({ through: at("2026-11-02", "09:20"), at: then }) }),
    asks("09:39", { nights: after({ status: "failed", at: then }) }), asks("09:40", { nights: after({ status: "failed", at: then }) })])
    .toEqual([null, null, null, { listDates: [], trades: ["NBIS"] }])
  // One whose trades show no night trade draws none of Robinhood's, and is
  // never asked.
  const dayOnly = { ...inHand.NBIS, bars: inHand.NBIS.bars.filter(b => b.s !== "overnight") }
  expect(asks("09:35", { nights: { ...inHand, NBIS: dayOnly } })).toBe(null)
  // NBIS previewed outside All, whose only listing trades abroad: its own
  // quote tells of the hour, and it is asked.
  expect(asks("09:35", { open: true, allSymbols: ["SHEL.L"], overnightSymbols: [], preview: "NBIS", previewShown: true, previewQuote: quotes.NBIS }))
    .toEqual({ listDates: [], trades: ["NBIS"] })
  // Every other saved day of a US stock or ETF, Yahoo's pre-market whole or
  // a thin stock's sparse: no such stretch, so no ask.
  const holes = []
  let read = 0
  const walk = dir => {
    for (const name of readdirSync(join(fixtures, dir), { withFileTypes: true })) {
      const path = join(dir, name.name)
      if (name.isDirectory()) { if (name.name !== ".git") walk(path); continue }
      if (!name.name.endsWith(".json")) continue
      const json = fixture(path)
      const quote = json && json.chart ? M.parseChart(json, cents) : null
      if (!quote || !quote.session || !M.hasOvernight(quote, calendars)) continue
      read++
      if (M.yahooHole(quote) !== null) holes.push(path)
    }
  }
  walk("")
  expect(holes.sort()).toEqual([`moments/${set}/crwv.json`, `moments/${set}/nbis.json`])
  expect(read).toBeGreaterThan(500)
})

test("the trades Stonks keeps for a listing hold every one its 1D chart draws, however long a surface stays open", () => {
  // Every saved Robinhood answer, oldest first, each joined on to what is in
  // hand as an hour's answer is: weeks of trades, far past MOST_TRADES,
  // where a real surface is asked for a day again after half an hour. At
  // each moment, each listing's chart is the one every trade sent so far
  // would draw.
  const sets = readdirSync(join(fixtures, "moments")).filter(set => existsSync(join(fixtures, "moments", set, "robinhood-day.json")))
    .map(set => {
      const answer = fixture(`moments/${set}/robinhood-day.json`)
      const parsed = overnight(answer, answer.results.map(r => r.symbol))
      return { set, parsed, through: Math.max(...Object.values(parsed).map(a => a.through ?? 0)) }
    })
    .sort((a, b) => a.through - b.through)
  const kept = {}
  const sent = {}
  let drawn = 0
  for (const { set, parsed } of sets) {
    for (const [symbol, answer] of Object.entries(parsed)) {
      kept[symbol] = M.keptTrades(kept[symbol], answer, "day")
      sent[symbol] = sent[symbol] || new Map()
      for (const bar of answer.bars) sent[symbol].set(bar.t, bar)
    }
    for (const file of readdirSync(join(fixtures, "moments", set))) {
      if (!file.endsWith(".json") || file.startsWith("robinhood")) continue
      const quote = M.parseChart(fixture(`moments/${set}/${file}`))
      const symbol = quote && M.robinhoodSymbol(quote.symbol)
      if (!quote || !quote.session.regular || !kept[symbol]?.bars.length) continue
      const all = { bars: [...sent[symbol].values()].sort((a, b) => a.t - b.t), through: kept[symbol].through }
      const chart = M.dayChart(quote, all, calendars)
      if (!chart.latest) continue
      expect([set, file, M.dayChart(quote, kept[symbol], calendars)]).toEqual([set, file, chart])
      drawn++
    }
  }
  expect(Math.max(...Object.values(kept).map(k => k.bars.length))).toBe(M.MOST_TRADES)
  expect(drawn).toBeGreaterThan(100)
})

test("Robinhood's trades say which US listings trade at night: a night trade tonight or the night before, whatever its 24 Hour Market says", () => {
  const cal = M.overnightMarket(calendars)
  const nightOf = set => traded(set, fixture(`moments/${set}/robinhood-day.json`).results.map(r => r.symbol))
  // Thursday 19 November at 22:16. Robinhood's 24 Hour Market takes orders
  // for NVDA and AAPL, not BRK.B and BLDP, yet all four traded at night.
  const thursday = nightOf("night-2026-11-19-2216")
  expect(["NVDA", "AAPL", "BRK.B", "BLDP"].map(s => M.tradesAtNight(thursday[s], cal))).toEqual([true, true, true, true])
  // Thursday 29 October at 21:55: Berkshire's A shares and CVR made no
  // night trade, Nebius many.
  const october = nightOf("thu-2026-10-29-2155")
  expect(["BRK.A", "CVR", "NBIS"].map(s => M.tradesAtNight(october[s], cal))).toEqual([false, false, true])
  // BLDP, thin, traded at 22:50 and 00:20 on Wednesday night, then not
  // until 20:30 on Thursday. Its trades as they stood: by day, and at 20:25
  // before tonight's first, Wednesday's night keeps it trading at night, so
  // nothing changes at 20:00. Without Wednesday's, it wakes at its first
  // trade of the night.
  const cut = (entry, through) => ({ ...entry, bars: entry.bars.filter(b => b.t <= through), through })
  const bldp = thursday.BLDP
  const wednesday = b => b.s === "overnight" && b.t < at("2026-11-19", "20:00")
  const quiet = { ...bldp, bars: bldp.bars.filter(b => !wednesday(b)) }
  expect([cut(bldp, at("2026-11-19", "19:55")), cut(bldp, at("2026-11-19", "20:25")), cut(quiet, at("2026-11-19", "20:25")), cut(quiet, at("2026-11-19", "20:30"))]
    .map(entry => M.tradesAtNight(entry, cal))).toEqual([true, true, false, true])
  // A share class is asked with a dot.
  expect(M.listDateUrl(["BRK-B", "NEST"])).toContain("?symbols=BRK.B,NEST")
})

test("which listings have an overnight market comes from Yahoo, never from Robinhood's answer", () => {
  // Asked for SPX, ^GSPC, BTC, and BTC-USD, Robinhood answers the index and
  // the cryptocurrency with nothing, and BTC with the bars of a bitcoin ETF.
  const answer = overnight(fixture("moments/robinhood-index-crypto.json"), ["SPX", "^GSPC", "BTC", "BTC-USD"])
  expect([answer.SPX.bars.length, answer["^GSPC"].bars.length, answer["BTC-USD"].bars.length]).toEqual([0, 0, 0])
  expect(answer.BTC.bars.length).toBeGreaterThan(0)
  // So the quote decides: a stock or an ETF on a US exchange.
  expect(M.hasOvernight(savedDay("day", "nest"), calendars)).toBe(true)
  expect(M.hasOvernight(M.parseChart(fixture("spy-2026-09-11-day-prepost.json")), calendars)).toBe(true)
  expect(M.hasOvernight(savedDay("day", "gspc"), calendars)).toBe(false)
  expect(M.hasOvernight(btc, calendars)).toBe(false)
  expect(M.hasOvernight(shop, calendars)).toBe(false)
  expect(M.hasOvernight(M.parseChart(fixture("7203-t-day.json")), calendars)).toBe(false)
  expect(M.hasOvernight(M.parseChart(fixture("shel-l-day.json")), calendars)).toBe(false)
  // One request for the list, a share class in Robinhood's spelling.
  expect(M.overnightUrl(["NEST", "BRK-B"], "day"))
    .toBe("https://api.robinhood.com/marketdata/historicals/?symbols=NEST,BRK.B&interval=5minute&span=day&bounds=24_5")
  expect(M.overnightUrl(["NEST"], "hour")).toContain("&span=hour&")
})

// The 1D chart of a saved moment, with the quote it was built from.
// Robinhood's answer is read for the symbols it holds, in its order.
const dayAt = (set, name) => {
  const asked = fixture(`moments/${set}/robinhood-day.json`).results.map(r => r.symbol)
  const quote = savedDay(set, name)
  return { ...M.dayChart(quote, traded(set, asked)[name.toUpperCase()], calendars), quote }
}
// The line under the price at `now`, as the hero reads it.
const stripAt = (built, now) => M.extendedStack(built.quote, built.latest, now, built.day)

test("1D makes room for after hours at the first trade past the close, then joins the night until the next open", () => {
  // Wednesday 11:53. NEST traded from 04:00, so only the opening bell
  // falls inside the chart.
  const quote = savedDay("2026-10-07-1153", "nest")
  const { day } = dayAt("2026-10-07-1153", "nest")
  expect(M.chartSpan(day)).toMatchObject({ start: at("2026-10-07", "04:00"), end: at("2026-10-07", "16:00") })
  expect([...new Set(day.points.map(p => p.s))]).toEqual(["pre", "reg"])
  expect(M.chartGeometry(day).points.at(-1).x).toBeCloseTo((day.points.at(-1).t - at("2026-10-07", "04:00")) / (12 * 3600), 5)
  expect(day.points.at(-1).t).toBeGreaterThan(at("2026-10-07", "11:50"))
  expect(M.chartGeometry(day).ticks.map(x => M.timeAtFraction(day, x))).toEqual([at("2026-10-07", "09:30")])
  // Measured from Tuesday's close, the quote's previous close.
  expect(day.prevClose).toBe(quote.prevClose)
  // At 07:00 Nebius still shows Friday with the night and pre-market
  // joined. Monday's chart reaches 16:00 by day and 20:00 after hours.
  const spans = ["0700", "0935", "1200", "1500", "1955"].map(m => M.chartSpan(dayAt(`watch-2026-10-26-${m}`, "nbis").day))
  expect(spans[0]).toMatchObject({ start: at("2026-10-23", "07:00"), skip: { from: at("2026-10-23", "20:00"), to: at("2026-10-25", "20:00") } })
  expect(spans[0].end).toBeGreaterThan(at("2026-10-26", "06:45"))
  expect(spans.slice(1).map(a => [a.start, a.end])).toEqual(["16:00", "16:00", "16:00", "20:00"]
    .map(end => [at("2026-10-26", "04:00"), at("2026-10-26", end)]))
  // Replay a sparse Monday every five minutes. Friday has no daytime
  // trades here. Monday starts at 04:30 and its 16:00 trade leaves the
  // close at the edge until the 18:00 bar arrives. Robinhood's newest
  // slot stays at 04:05 by day and runs five minutes behind at night.
  const quiet = savedDay("watch-2026-10-27-0130", "nbis")
  const sparse = ["04:30", "09:35", "14:00", "16:00", "18:00"].map(c => at("2026-10-26", c))
  const quietDay = quiet.points.filter(p => sparse.includes(p.t))
  const robinhood = set => traded(set, fixture(`moments/${set}/robinhood-day.json`).results.map(r => r.symbol)).NBIS
  const joinedNights = [robinhood("watch-2026-10-26-2005"), robinhood("watch-2026-10-27-0130")].flatMap(n => n.bars)
  const quietNight = [at("2026-10-25", "21:00"), at("2026-10-26", "22:00"), at("2026-10-27", "00:30")].map(t => joinedNights.find(b => b.t === t))
  expect([quietDay.length, quietNight.every(Boolean)]).toEqual([5, true])
  const axes = []
  for (let t = at("2026-10-26", "04:10"); t <= at("2026-10-27", "03:55"); t += 300) {
    const through = t < at("2026-10-26", "20:00") ? at("2026-10-26", "04:05") : t - 300
    const day = M.dayChart({ ...quiet, wholeDay: false, points: quietDay.filter(p => p.t + 300 <= t) }, { bars: quietNight.filter(b => b.t <= through), through }, calendars).day
    axes.push([t, M.chartSpan(day)])
  }
  const opened = axes.findIndex(([, a]) => a.start === at("2026-10-26", "04:30"))
  expect(axes[opened][0]).toBe(at("2026-10-26", "09:40"))
  expect(axes.slice(0, opened).every(([, a]) => a.start === at("2026-10-23", "09:30"))).toBe(true)
  expect(axes.slice(opened).every(([, a]) => a.start === at("2026-10-26", "04:30"))).toBe(true)
  const running = axes.slice(opened).filter(([t]) => t < at("2026-10-26", "20:00"))
  expect(running.every(([t, a]) => a.end === at("2026-10-26", t < at("2026-10-26", "18:05") ? "16:00" : "20:00"))).toBe(true)
  const night = axes.filter(([t]) => t > at("2026-10-26", "20:00")).map(([t, a]) => [t, a.end])
  expect(night.every(([t, end], k) => end === t - 300 && (k === 0 || end > night[k - 1][1]))).toBe(true)
})

test("through a night the chart keeps the day that closed with tonight at its end, and tonight counts from the close just gone", () => {
  // Wednesday 00:05: Robinhood's newest bar is Tuesday 23:55. The chart is
  // Tuesday's, from its 04:00 to that bar, dashed at Tuesday's close, the
  // day before the bell faint. The price on top counts from Tuesday's
  // close; Tuesday's close and its day are under the price, and the
  // night's move in money under the change. The row, which keeps the day's
  // move, is dashed at Monday's close, tonight faint, on the same scale, so
  // nothing moves when one turns into the other.
  const built = dayAt("2026-10-07-0005", "nest")
  const { day, latest, quote } = built
  expect(M.chartSpan(day)).toMatchObject({ start: at("2026-10-06", "04:00"), end: at("2026-10-06", "23:55") })
  expect(M.lastTradeTime(day)).toBe(at("2026-10-06", "23:55"))
  // By the shell's clock, five minutes on, the axis runs on to now, the
  // closed day narrowing.
  const nestNight = traded("2026-10-07-0005", fixture("moments/2026-10-07-0005/robinhood-day.json").results.map(r => r.symbol)).NEST
  expect(M.chartSpan(M.dayChart(quote, nestNight, calendars, at("2026-10-07", "00:10")).day).end).toBe(at("2026-10-07", "00:10"))
  const newest = M.newestTrade(quote, latest, calendars, day)
  expect([M.money(newest.base), M.money(M.dayBase(day)), newest.closed, newest.joined]).toEqual(["249.87", "232.57", true, true])
  const top = M.rowModel(quote, 0, "pct", newest)
  const lines = M.heroLines(quote, top, latest, at("2026-10-07", "00:05"), day, calendars, "pct", false)
  expect([top.changeText, lines.close.label, lines.close.price, lines.close.changeText, lines.caption.label, lines.caption.changeText])
    .toEqual(["\u22120.66%", "TUE CLOSE", "249.87", "+7.44%", "OVERNIGHT", "\u22121.64 USD"])
  const geometry = M.chartGeometry(day, calendars)
  const bellX = M.axisFraction(M.chartSpan(day), day.session.regular.end)
  const dashedAt = g => M.money(g.lo + (1 - g.baselineY) * (g.hi - g.lo))
  expect([geometry.aside, dashedAt(geometry)]).toEqual([{ from: 0, to: bellX }, "249.87"])
  // Yahoo can send the close without the one before it: the night keeps its
  // line, and its price on top stands below it, as the move says.
  const unanchored = M.chartGeometry({ ...day, prevClose: null }, calendars)
  expect([dashedAt(unanchored), unanchored.points.at(-1).y > unanchored.baselineY, top.changeText.startsWith("\u2212")]).toEqual(["249.87", true, true])
  // Yahoo still on Friday while Robinhood answers Monday's night (Tuesday
  // 01:30): the night is joined to Monday all the same, but Yahoo holds no
  // close of Monday's, so the move counts from Friday's, named under the
  // price, and goes unnamed under the change: it isn't the night's.
  const stale = savedDay("watch-2026-10-25-1000", "nbis")
  const asked = fixture("moments/watch-2026-10-27-0130/robinhood-day.json").results.map(r => r.symbol)
  const late = M.dayChart(stale, traded("watch-2026-10-27-0130", asked).NBIS, calendars)
  const lateNewest = M.newestTrade(stale, late.latest, calendars, late.day)
  const tue = at("2026-10-27", "01:30")
  const lateLines = M.heroLines(stale, M.rowModel(stale, 0, "pct", lateNewest), late.latest, tue, late.day, calendars, "pct", false)
  expect([pillHover(stale, lateNewest, tue), rowsDay(["NBIS"], { NBIS: stale }, { NBIS: lateNewest }, tue),
    lateLines.close.label, lateLines.caption.label]).toEqual(["overnight as of 01:25 · Fri \u22120.27%", "MON", "FRI CLOSE", ""])
})

// Wherever the pointer is on a 1D chart, its change and its animal say
// where that price stands against the close it counts from, as the price on
// top does at rest: past the bell of a day tonight has traded on, the close
// just gone, the dashed line.
const againstDashedLine = (day, where) => {
  const bell = M.nightBell(day)
  const under = t => bell !== null && t >= bell ? M.regularClose(day) : M.dayBase(day)
  for (const p of day.points) {
    const row = M.rowModel(day, p.t, "pct")
    const base = under(p.t)
    const flat = row.dayTone === "flat"
    const side = flat ? "" : row.price > base ? "bull" : "bear"
    if (M.animalKind(row) !== side || (!flat && row.dayUp !== row.price > base)) return `${where} ${p.t} ${row.priceText} ${row.changeText} ${M.animalKind(row)} vs ${M.money(base)}`
  }
  return `${where} all against ${M.money(M.dayBase(day))}` + (bell !== null ? ` then ${M.money(M.regularClose(day))}` : "")
}

test("once a listing trades after its close, its newest price is on top, measured from the chart's dashed line, and a scrub of the night reads the same", () => {
  // Wednesday 01:00: NEST closed Tuesday at 249.87, +7.44%, and traded at
  // 248.04 at 00:50, joined to Tuesday's chart. The price on top is 248.04,
  // −0.73% from Tuesday's close, the dashed line, with a bear; Tuesday's
  // close and move go on the line beneath, and the night's move in money
  // under the change. A scrub of that trade reads the same −0.73%, and one
  // of Tuesday's session reads from Monday's close.
  const quote = savedDay("2026-10-07-0100", "nest")
  const built = dayAt("2026-10-07-0100", "nest")
  const { day, latest } = built
  const one = at("2026-10-07", "01:00")
  const newest = M.newestTrade(quote, latest, calendars, day)
  expect(newest).toEqual({ t: latest.t, p: 248.04, phase: "overnight", base: quote.price, own: false, closed: true, joined: true, stepped: true, dayStart: at("2026-10-06", "09:30") })
  const top = M.rowModel(quote, 0, "pct", newest)
  expect([top.priceText, top.changeText, M.animalKind(top)]).toEqual(["248.04", "\u22120.73%", "bear"])
  expect(pillHover(quote, newest, one)).toBe("overnight as of 00:50 · Tue +7.44%")
  expect(M.heroLines(quote, top, latest, one, day, calendars, "pct", false)).toEqual({
    close: { label: "TUE CLOSE", time: "", price: "249.87", changeText: "+7.44%", tone: "up", stale: false },
    caption: { label: "OVERNIGHT", changeText: "\u22121.83 USD", tone: "down" }, move: "\u22120.73%" })
  expect(M.rowModel(day, latest.t, "pct", newest)).toMatchObject({ changeText: "\u22120.73%", dayUp: false })
  const morning = at("2026-10-06", "11:00")
  expect([M.scrubBaselineText(day, latest.t, M.exchangeDay(day, one), calendars), M.scrubBaselineText(day, morning, M.exchangeDay(day, one), calendars)])
    .toEqual(["TUE CLOSE 249.87", "MON CLOSE 232.57"])
  expect(M.money(M.rowModel(day, morning, "pct", newest).close)).toBe("232.57")
  expect(againstDashedLine(day, "01:00")).toBe("01:00 all against 232.57 then 249.87")
  // A row matches the panel at rest, and following the pointer into
  // Tuesday's after hours reads its line against the close just gone, as
  // the chart's line does there.
  expect(M.listRow(quote, "pct", newest).changeText).toBe("\u22120.73%")
  const evening = day.points.find(p => p.t >= at("2026-10-06", "17:00")).t
  expect(M.money(M.listRow(quote, "pct", newest, day, evening).close)).toBe("249.87")
  // Yahoo failing while Robinhood answers: the panel's, a row's and the
  // pill's warning name the time of their price on top, the night's.
  const failed = M.freshness({ status: "failed", answeredAt: one - 60 }, quote, one, 0, false, newest)
  expect(M.freshnessText(failed, quote, calendars)).toBe("REFRESH FAILED · OVERNIGHT 00:50")
  // Read with no newest price, the close is on top.
  expect(M.rowModel(quote, 0, "pct").changeText).toBe("+7.44%")
  // Where Yahoo sent no price, the headline is the chart's 15:55 bar: the
  // line beneath calls it the last trade, never the close. The line above
  // the price, a row and the pill say the night's price on top is the 00:50
  // trade.
  const untraded = { ...quote, price: null }
  const lines = M.heroLines(untraded, M.rowModel(untraded, 0, "pct", newest), null, one, day, calendars, "pct", false)
  expect(lines.close).toMatchObject({ label: "LAST TRADE", time: "TUE 15:55", price: "249.78", changeText: "+7.40%" })
  const untradedFresh = M.freshness({ status: "ok", answeredAt: one - 60 }, untraded, one, 0, false, newest)
  expect(M.freshnessText(untradedFresh, untraded, calendars)).toBe("OVERNIGHT 00:50")
})

// A watch moment's listings as the service holds them, answered at the
// moment: their quotes, Robinhood's trades, with the last trade from its
// quote where the moment saved one for a listing whose trades show it
// trading at night, and each one's newest price since its close
// (`newestTrades`).
const topsAt = set => {
  const now = answeredAt(set)
  const asked = fixture(`moments/${set}/robinhood-day.json`).results.map(r => r.symbol)
  const trades = traded(set, asked)
  const cal = M.overnightMarket(calendars)
  const quotes = {}, answered = {}
  for (const file of readdirSync(join(fixtures, "moments", set))) {
    if (!file.endsWith(".json") || file.startsWith("robinhood")) continue
    const q = M.parseChart(fixture(`moments/${set}/${file}`), cents, now)
    quotes[q.symbol] = q
    const rs = M.robinhoodSymbol(q.symbol)
    if (asked.includes(rs)) answered[q.symbol] = { status: "ok", ...trades[rs], at: now }
  }
  // A null in the saved answer is a symbol Robinhood doesn't know, asked
  // with them.
  const saved = existsSync(join(fixtures, "moments", set, "robinhood-quotes.json")) ? fixture(`moments/${set}/robinhood-quotes.json`) : null
  const quoted = saved ? M.lastTrades(saved, [...Object.keys(answered), ...saved.results.filter(r => r === null).map((r, i) => "UNKNOWN" + i)]) : {}
  const lastTrades = Object.fromEntries(Object.keys(answered).filter(s => M.tradesAtNight(answered[s], cal))
    .map(s => [s, { status: "ok", trade: quoted[s] || null, at: now }]))
  const nights = M.joinedNights(answered, lastTrades, cal, { nights: {}, joins: {} }).nights
  const symbols = Object.keys(quotes)
  const newest = newestTrades(symbols, quotes, nights)
  // The panel's two lines (`heroLines`), each said whole: under the price,
  // the close before it with its day's move and the part since; under the
  // move, its name and the same move in the other unit.
  const lines = (s, mode = "pct") => {
    const row = M.rowModel(quotes[s], 0, mode, newest[s] || null)
    const said = M.heroLines(quotes[s], row, null, now, null, calendars, mode, false)
    const close = said.close
    return [close ? [close.label, close.price, close.changeText, close.since ? "· " + close.since.label + " " + close.since.changeText : ""].filter(Boolean).join(" ") : "",
      [said.caption.label, said.caption.changeText].filter(Boolean).join(" ")]
  }
  // What a listing shows on top, as the panel reads it, and the panel's
  // lines under it.
  const top = s => {
    const row = M.rowModel(quotes[s], 0, "pct", newest[s] || null)
    return [row.priceText + " " + row.changeText, ...lines(s)].join(" | ")
  }
  // The pill: price, move and animal, and the pill's hover.
  const pill = (s, mode = "pct", retro = false) => {
    const row = M.rowModel(quotes[s], 0, mode, newest[s] || null)
    return [[row.priceText, row.changeText, M.animalKind(row)].join(" "), pillHover(quotes[s], newest[s] || null, now, mode, retro)].join(" | ")
  }
  return { now, quotes, nights, symbols, newest, top, lines, pill }
}

test("at night the price on top is Robinhood's last trade at its venue's second, the line ending on it, never its bid, ask or mid, nor one older than the line's last bar", () => {
  // Thursday 19 November 22:16 New York, as Robinhood's night traded: its
  // historicals' newest bar began at 22:10, and its quotes' trades came
  // within 12 seconds of the answer. Robinhood's 24 Hour Market takes
  // orders for NVDA and AAPL, not BRK-B and BLDP, yet all four traded
  // tonight, and each shows its newest night trade, BLDP's thin night
  // too.
  const set = "night-2026-11-19-2216"
  const night = topsAt(set)
  const t = clock => at("2026-11-19", clock)
  expect(["NVDA", "AAPL", "BRK-B", "BLDP"].map(s => [s, night.newest[s].p, night.newest[s].t, night.newest[s].phase])).toEqual([
    ["NVDA", 143.83, t("22:16") + 24, "overnight"], ["AAPL", 351.12, t("22:16") + 12, "overnight"],
    ["BRK-B", 573.29, t("22:15") + 28, "overnight"], ["BLDP", 1.16, t("21:53") + 45, "overnight"]])
  // Berkshire's panel, row and pill count tonight from Thursday's close, with
  // Thursday's closed move in the pill's hover, as NVDA's do.
  expect(["NVDA", "BRK-B"].map(s => [night.top(s), night.pill(s)])).toEqual([
    ["143.83 \u22121.47% | CLOSE 145.98 \u22123.30% | OVERNIGHT \u22122.15 USD", "143.83 \u22121.47% bear | overnight · today \u22123.30%"],
    ["573.29 +0.22% | CLOSE 572.04 \u22120.45% | OVERNIGHT +1.25 USD", "573.29 +0.22% bull | overnight · today \u22120.45%"]])
  // AAPL's bid was 351.07 and its ask 351.26. The panel's price is the
  // trade's, up 0.55% on Yahoo's close of 349.21, the pill shows the same
  // move with no time in its hover while fresh (only overnight and today's
  // close), and the line ends on it.
  expect(night.top("AAPL").split(" | ")[0]).toBe("351.12 +0.55%")
  expect(pillHover(night.quotes.AAPL, night.newest.AAPL, night.now)).toBe("overnight · today \u22120.92%")
  expect(M.lineDay("AAPL", night.quotes.AAPL, night.nights, calendars, night.now).points.at(-1))
    .toEqual({ t: t("22:16") + 12, p: 351.12, s: "overnight" })
  // A quote asked before the bars, its trade inside their last bar's slot,
  // the 22:10 one, may be older than that bar's close, which then stays on
  // top. After that slot it is the newer, however it was asked.
  const cal = M.overnightMarket(calendars)
  const bars = { status: "ok", ...traded(set, ["NVDA"]).NVDA, at: night.now }
  const trade = { t: t("22:14"), p: 143.8, s: "overnight" }
  expect(bars.bars.at(-1).t).toBe(t("22:10"))
  expect([M.joinedTrade(bars, { status: "ok", trade, at: night.now }, cal), M.joinedTrade(bars, { status: "ok", trade, at: night.now - 1 }, cal)])
    .toEqual([trade, null])
  const later = { ...trade, t: t("22:15") }
  expect(M.joinedTrade(bars, { status: "ok", trade: later, at: night.now - 600 }, cal)).toBe(later)
  // A trade before 20:00, after hours, or on a Saturday night is no night's
  // price, and a symbol Robinhood doesn't know has none.
  const none = { ...bars, bars: [] }
  expect([t("19:59"), at("2026-11-21", "21:00")].map(when => M.joinedTrade(none, { status: "ok", trade: { ...trade, t: when }, at: when + 1 }, cal)))
    .toEqual([null, null])
  expect(M.lastTrades(fixture(`moments/${set}/robinhood-quotes.json`), ["NVDA", "AAPL", "BRK-B", "BLDP", "ZZZZQ"]).ZZZZQ).toBe(null)
})

test("in every phase, a stock that has traded since its close shows that newest price on top of the panel, on its row and on the pill, measured from its chart's dashed line", () => {
  // The weekend watch's moments, 25 to 27 October. NBIS and JNJ trade at
  // night on Robinhood; PSIX doesn't; BRK-A and CVR hadn't traded since
  // their close; an index, a coin, and London, Tokyo and Toronto have no
  // newest price, ever. A day's move runs from the close before it, its
  // after hours in it, until the night's first trade; from there the move
  // counts from the close just gone, through the night, across 04:00 and
  // the pre-market, and the session. Under the price, the close before the
  // price on top with its day's move until the next session opens, and the
  // part since the close while the move on top is the whole day's; where
  // the price on top is the close itself, the close it counts from. Under
  // the move, its name and its amount.
  const phases = {
    "watch-2026-10-25-1000": ["NBIS 158.74 −0.27% | THU CLOSE 159.17 | FRI −0.43 USD",
      "JNJ 263.16 −1.66% | FRI CLOSE 263.81 −1.42% · AFTER HOURS −0.25% | FRI −4.45 USD",
      "PSIX 45.69 −3.14% | FRI CLOSE 45.63 −3.26% · AFTER HOURS +0.13% | FRI −1.48 USD"],
    "watch-2026-10-25-2335": ["NBIS 152.51 −3.92% | FRI CLOSE 158.74 −0.27% | OVERNIGHT −6.23 USD",
      "JNJ 264.11 +0.11% | FRI CLOSE 263.81 −1.42% | OVERNIGHT +0.30 USD",
      "PSIX 45.69 −3.14% | FRI CLOSE 45.63 −3.26% · AFTER HOURS +0.13% | FRI −1.48 USD"],
    "watch-2026-10-26-0100": ["NBIS 153.07 −3.57% | FRI CLOSE 158.74 −0.27% | OVERNIGHT −5.67 USD",
      "JNJ 264.05 +0.09% | FRI CLOSE 263.81 −1.42% | OVERNIGHT +0.24 USD"],
    "watch-2026-10-26-0420": ["NBIS 151.28 −4.70% | FRI CLOSE 158.74 −0.27% | PRE-MARKET −7.46 USD",
      "JNJ 264.55 +0.28% | FRI CLOSE 263.81 −1.42% | PRE-MARKET +0.74 USD"],
    "watch-2026-10-26-0700": ["NBIS 153.00 −3.62% | FRI CLOSE 158.74 −0.27% | PRE-MARKET −5.74 USD"],
    "watch-2026-10-26-1200": ["NBIS 163.31 +2.88% | FRI CLOSE 158.74 | TODAY +4.57 USD", "JNJ 265.78 +0.75% | FRI CLOSE 263.81 | TODAY +1.97 USD"],
    "watch-2026-10-26-1800": ["NBIS 155.34 −2.14% | CLOSE 153.27 −3.45% · AFTER HOURS +1.35% | TODAY −3.40 USD",
      "JNJ 266.42 +0.99% | CLOSE 266.30 +0.94% · AFTER HOURS +0.05% | TODAY +2.61 USD", "PSIX 47.15 +3.33% | FRI CLOSE 45.63 | TODAY +1.52 USD",
      "CVR 9.82 −6.48% | FRI CLOSE 10.50 | TODAY −0.68 USD"],
    "watch-2026-10-26-2005": ["NBIS 156.80 +2.30% | CLOSE 153.27 −3.45% | OVERNIGHT +3.53 USD", "JNJ 266.30 +0.94% | FRI CLOSE 263.81 | TODAY +2.49 USD"],
    "watch-2026-10-27-0350": ["NBIS 153.03 −0.16% | MON CLOSE 153.27 −3.45% | OVERNIGHT −0.24 USD",
      "JNJ 266.89 +0.22% | MON CLOSE 266.30 +0.94% | OVERNIGHT +0.59 USD"],
    "watch-2026-10-27-0405": ["NBIS 154.04 +0.50% | MON CLOSE 153.27 −3.45% | PRE-MARKET +0.77 USD",
      "JNJ 266.60 +0.11% | MON CLOSE 266.30 +0.94% | PRE-MARKET +0.30 USD"]
  }
  for (const [set, expected] of Object.entries(phases)) {
    const at = topsAt(set)
    expect([set, ...expected.map(e => e.split(" ")[0] + " " + at.top(e.split(" ")[0]))]).toEqual([set, ...expected])
    for (const s of ["BRK-A", "^GSPC", "BTC-USD", "SHEL.L", "7203.T", "SHOP.TO"]) expect([set, s, at.newest[s]]).toEqual([set, s, undefined])
    // The panel reads the newest price from its chart's newest trade, the
    // rows and the pill from the list's: the same one. A row's line and the
    // pill's draw the day the 1D chart does, and, while Robinhood's answers
    // are out, as at the first open after a restart, none for a US listing,
    // as the chart waits too: a line that drew Yahoo's day then would take
    // another shape once they land.
    for (const s of at.symbols) {
      const view = M.viewChart(s, "1D", at.quotes, {}, {}, at.nights, calendars)
      expect([set, s, M.newestTrade(at.quotes[s], view.latest, calendars, view.day)]).toEqual([set, s, at.newest[s] || null])
      expect([set, s, M.lineDay(s, at.quotes[s], at.nights, calendars)]).toEqual([set, s, view.day])
      const waiting = M.viewChart(s, "1D", at.quotes, {}, {}, {}, calendars)
      expect([set, s, M.lineDay(s, at.quotes[s], {}, calendars)]).toEqual([set, s, waiting ? waiting.day : null])
    }
  }
  // Sunday 23:35: JNJ's row and pill draw Friday and tonight's trades against
  // Friday's close, with Friday set aside and tonight bright, showing
  // tonight's move (+0.11%, bull) and Friday's (−1.42%) in the pill's hover.
  {
    const at = topsAt("watch-2026-10-25-2335")
    const day = M.lineDay("JNJ", at.quotes.JNJ, at.nights, calendars)
    const rowLine = M.chartGeometry(day, calendars)
    const row = M.listRow(at.quotes.JNJ, "pct", at.newest.JNJ)
    const gspcRow = M.listRow(at.quotes["^GSPC"], "pct", at.newest["^GSPC"] || null)
    expect([day.points.at(-1).p > M.regularClose(day), row.changeText, M.rowNote(at.quotes.JNJ, row, true, at.now),
      M.rowNote(at.quotes["^GSPC"], gspcRow, true, at.now), M.money(rowLine.lo + (1 - rowLine.baselineY) * (rowLine.hi - rowLine.lo)),
      M.asideAt(rowLine, rowLine.points.at(-1).x), M.asideAt(rowLine, 0)]).toEqual([true, "+0.11%", "", "Fri", "263.81", false, true])
    expect(M.pillPrice(at.quotes.JNJ, row)).toBe("264.11 USD")
    expect(M.pillPrice(at.quotes["^GSPC"], gspcRow)).toBe(gspcRow.priceText)
    expect(at.pill("JNJ")).toBe("264.11 +0.11% bull | overnight as of 23:25 · Fri \u22121.42%")
  }
  // The list's header says OVERNIGHT while rows count tonight's moves, and
  // names the day at other hours: Friday all weekend, today by day and from
  // the pre-market's first trade. A list holding no stock trading tonight
  // keeps its day at night too.
  const header = set => { const at = topsAt(set); return rowsDay(at.symbols, at.quotes, at.newest, at.now) }
  expect(["watch-2026-10-25-1000", "watch-2026-10-25-2335", "watch-2026-10-26-1200", "watch-2026-10-26-2005", "watch-2026-10-27-0350", "watch-2026-10-27-0405"].map(header))
    .toEqual(["FRI", "OVERNIGHT", "TODAY", "OVERNIGHT", "OVERNIGHT", "TODAY"])
  // A list with no US stock names its own shared day, or stays blank when
  // empty or when its rows disagree.
  {
    const sun = topsAt("watch-2026-10-25-1000")
    expect(rowsDay(["SHEL.L"], sun.quotes, sun.newest, sun.now)).toBe("FRI")
    expect(rowsDay(["7203.T"], sun.quotes, sun.newest, sun.now)).toBe("FRI")
    expect(rowsDay(["^GSPC"], sun.quotes, sun.newest, sun.now)).toBe("FRI")
    expect(rowsDay([], sun.quotes, sun.newest, sun.now)).toBe("")
    const sunNight = topsAt("watch-2026-10-25-2335")
    expect(rowsDay(["SHEL.L", "7203.T"], sunNight.quotes, sunNight.newest, sunNight.now)).toBe("")
    expect(rowsDay(["BRK-A", "^GSPC"], sunNight.quotes, sunNight.newest, sunNight.now)).toBe("FRI")
  }
  // A row Yahoo sent no time for measures no day it can name: the rest
  // still name theirs.
  {
    const at = topsAt("watch-2026-10-25-1000")
    const untimed = { ...at.quotes.NBIS, symbol: "UNTIMED", marketTime: undefined }
    expect(rowsDay(at.symbols.concat("UNTIMED"), { ...at.quotes, UNTIMED: untimed }, at.newest, at.now)).toBe("FRI")
  }
  // Rows that measure tomorrow, from tonight's trades, say TODAY.
  {
    const at = topsAt("watch-2026-10-26-2005")
    const tomorrow = Object.fromEntries(Object.entries(at.newest).map(([s, n]) => [s, { ...n, dayStart: n.dayStart + DAY, joined: false }]))
    expect(rowsDay(Object.keys(tomorrow), at.quotes, tomorrow, at.now)).toBe("TODAY")
  }
  // Monday 20:05 the low, high, open and volume under the chart are
  // today's; past midnight they are Monday's, and say so.
  for (const [set, title] of [["watch-2026-10-26-2005", "1D"], ["watch-2026-10-27-0350", "MON"]]) {
    const at = topsAt(set)
    const day = dayAt(set, "nbis").day
    expect([set, M.dayLine(at.quotes.NBIS, M.exchangeDay(at.quotes.NBIS, at.now), day).title]).toEqual([set, title])
  }
  // A fresh shell at night, before Robinhood answers: the chart and the
  // lines wait for the day, and a row and the pill show the last
  // after-hours trade Yahoo holds, its day's move as before the night's
  // first trade; Robinhood's answer brings tonight's trade, counted from the
  // close just gone.
  for (const set of ["watch-2026-10-25-2335", "watch-2026-10-26-2005", "watch-2026-10-27-0350"]) {
    const at = topsAt(set)
    const waiting = newestTrades(at.symbols, at.quotes, {}, {})
    for (const s of ["NBIS", "JNJ"]) {
      expect([set, s, waiting[s].phase, waiting[s].base, waiting[s].t <= at.newest[s].t]).toEqual([set, s, "post", M.dayBase(at.quotes[s]), true])
      if (at.newest[s].joined) expect([set, s, at.newest[s].base]).toEqual([set, s, M.regularClose(at.quotes[s])])
    }
  }
  // Monday 17:58: since the open, the move's name and its amount, the
  // close and its day's move under the price, and none of the part since
  // the close, which isn't the open's; in money, the close's lines in money.
  {
    const at = topsAt("watch-2026-10-26-1800")
    expect(at.lines("NBIS", "open")).toEqual(["CLOSE 153.27 \u22123.45%", "SINCE OPEN +1.37 USD"])
    expect(at.lines("NBIS", "abs")).toEqual(["CLOSE 153.27 \u22125.47 · AFTER HOURS +2.07", "TODAY \u22122.14%"])
    expect(M.rowModel(at.quotes.NBIS, 0, "pct", at.newest.NBIS).periodLabel).toBe("")
  }
  // While the price on top is a trade of the session or the close itself,
  // under the price is the close the move counts from, named by its day, and
  // under the move the day's move in the other unit, named by its day: Monday
  // 12:00 for Nebius and for the S&P 500, which has no session but the
  // regular one, and all evening for the S&P 500, whose close stays on top;
  // since the open, that move's name and amount. Toyota at 01:00 Tuesday in Tokyo names
  // the day that ended, MON, as does BHP, whose close before is Friday's by
  // Sydney's calendar.
  const under = (at, s, mode = "pct") => M.heroLines(at.quotes[s], M.rowModel(at.quotes[s], 0, mode, at.newest[s] || null), null, at.now, null, calendars, mode, false)
  const said = lines => [lines.close ? [lines.close.label, lines.close.price, lines.close.changeText].filter(Boolean).join(" ") : "",
    [lines.caption.label, lines.caption.changeText].filter(Boolean).join(" ")]
  {
    const noon = topsAt("watch-2026-10-26-1200")
    expect(under(noon, "NBIS")).toEqual({ close: { label: "FRI CLOSE", time: "", price: "158.74", changeText: "", tone: "flat", stale: false },
      caption: { label: "TODAY", changeText: "+4.57 USD", tone: "up" }, move: "+2.88%" })
    expect(said(under(noon, "NBIS", "abs"))).toEqual(["FRI CLOSE 158.74", "TODAY +2.88%"])
    expect(under(noon, "NBIS", "abs").move).toBe("+4.57 USD")
    expect(said(under(noon, "NBIS", "open"))).toEqual(["FRI CLOSE 158.74", "SINCE OPEN +9.34 USD"])
    // An index moves in points, so its move names no unit.
    expect(said(under(noon, "^GSPC"))).toEqual(["FRI CLOSE 7,623.68", "TODAY +53.42"])
    expect(said(under(noon, "7203.T"))).toEqual(["FRI CLOSE 3,105.00", "MON +12.00 JPY"])
    expect(said(under(noon, "BHP.AX"))).toEqual(["FRI CLOSE 55.05", "MON +0.57 AUD"])
    const evening = topsAt("watch-2026-10-26-1605")
    expect(said(under(evening, "^GSPC"))).toEqual(["FRI CLOSE 7,623.68", "TODAY +53.09"])
    // Power Solutions' only after-hours trade repeats its close, so the
    // close it counts from stands under it; J&J's moved the price, so that
    // close and its day's move go under the price, then the part since it,
    // and the day's whole move under the change.
    expect(said(under(evening, "PSIX"))).toEqual(["FRI CLOSE 45.63", "TODAY +1.52 USD"])
    expect(evening.lines("JNJ")).toEqual(["CLOSE 266.35 +0.96% · AFTER HOURS \u22120.02%", "TODAY +2.49 USD"])
    // Sunday: Friday's close on top for the S&P 500, and for Nebius, whose
    // last after-hours trade was at its close; the move is Friday's, from
    // Thursday's close, and named so.
    const saturday = topsAt("watch-2026-10-25-1000")
    expect(said(under(saturday, "^GSPC"))).toEqual(["THU CLOSE 7,663.43", "FRI \u221239.75"])
    expect(said(under(saturday, "NBIS"))).toEqual(["THU CLOSE 159.17", "FRI \u22120.43 USD"])
    // Monday 07:00, the pre-market: Friday's close and its day's move, as
    // before, and the pre-market's move from that close under the change.
    expect(said(under(topsAt("watch-2026-10-26-0700"), "NBIS"))).toEqual(["FRI CLOSE 158.74 \u22120.27%", "PRE-MARKET \u22125.74 USD"])
    // From a new day's first answer until its first trade, the price on top
    // is still the last day's close and its move: Berkshire at 04:05 Monday,
    // Friday's close counted from Thursday's, and Toyota at 09:05 Monday in
    // Tokyo, before Yahoo's first bar, Friday's close counted from Thursday's.
    expect(said(under(topsAt("watch-2026-10-26-0405"), "BRK-A"))).toEqual(["THU CLOSE 820,500", "FRI \u22126,905 USD"])
    expect(said(under(topsAt("watch-2026-10-25-2005"), "7203.T"))).toEqual(["THU CLOSE 3,084.00", "FRI +21.00 JPY"])
    // A coin's day is its last 24 hours: the price 24 hours ago, and the
    // move in dollars under the 24H its row says.
    const coin = savedDay("coin-2026-10-25-2005", "btc-usd")
    expect(said(M.heroLines(coin, M.rowModel(coin, 0, "pct"), null, at("2026-10-25", "20:05"), null, calendars, "pct", false)))
      .toEqual(["24H AGO 80,711", "24H \u2212796 USD"])
  }
  // Wherever those lines show, at every saved watch moment: the close plus
  // the move under the change is the price on top, to its last digit, and a
  // price from a past day never says TODAY.
  const number = text => Number(text.split(" ")[0].replace(/%$/, "").replace(/,/g, "").replace("\u2212", "-"))
  const addsUp = (close, move, price) => Math.abs(number(close) + number(move) - number(price)) < 1e-9
  {
    const off = []
    const sets = readdirSync(join(fixtures, "moments")).filter(set => set.startsWith("watch-") && existsSync(join(fixtures, "moments", set, "times.txt")))
    for (const set of sets) {
      const at = topsAt(set)
      for (const s of at.symbols) {
        const view = M.rowModel(at.quotes[s], 0, "pct", at.newest[s] || null)
        const lines = under(at, s)
        if (!lines.close || lines.close.changeText !== "" || lines.caption.changeText === "") continue
        const today = M.exchangeDay(at.quotes[s], at.now) === M.exchangeDay(at.quotes[s], view.asOf)
        if (!addsUp(lines.close.price, lines.caption.changeText, view.priceText, at.quotes[s].priceDigits) || (lines.caption.label === "TODAY" && !today))
          off.push(`${set} ${s}: ${view.priceText} ${view.changeText} | ${said(lines).join(" | ")}`)
      }
    }
    expect(off).toEqual([])
  }
  // And in every saved answer read at rest, where Yahoo sends half-cents:
  // AAPL's 347.725 under a close of 348.22 shows 347.73 and −0.49, not −0.50.
  {
    const off = []
    const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith(".json") ? [join(dir, e.name)] : [])
    const check = (quote, file) => {
      const row = quote && M.rowModel(quote, 0, "abs")
      if (!row || row.pct === null || !M.isFiniteNumber(row.close)) return
      const close = M.money(row.close, quote.priceDigits)
      if (!addsUp(close, row.changeText, row.priceText, quote.priceDigits)) off.push(`${file.slice(fixtures.length + 1)} ${quote.symbol}: ${close} ${row.changeText} ${row.priceText}`)
    }
    for (const file of walk(fixtures)) {
      let answer
      try { answer = JSON.parse(readFileSync(file, "utf8")) } catch { continue }
      if (answer && answer.spark && answer.spark.result) {
        for (const r of answer.spark.result) {
          const day = r.response && r.response[0]
          if (day && day.meta) check(M.sparkQuote(day, null, cents)?.quote, file)
        }
      } else if (answer && answer.chart && answer.chart.result) check(M.parseChart(answer, cents), file)
    }
    expect(off).toEqual([])
  }
  // Sorting by change reads the same moves as the rows. At
  // Sunday 23:35, NBIS, −3.92% tonight from Friday's close, sorts last, as
  // its row shows, and JNJ, +0.11% tonight, sorts up. At Monday 20:05
  // NBIS's +2.30% tonight counts up, though Monday fell 3.45%.
  const sunday = topsAt("watch-2026-10-25-2335")
  const moves = at => M.sortedSymbols(at.symbols, at.quotes, "pct", false, "pct", at.newest)
    .map(s => s + " " + M.listRow(at.quotes[s], "pct", at.newest[s] || null).changeText)
  expect(moves(sunday)).toEqual(["CVR +4.79%", "SHEL.L +3.72%", "BHP.AX +0.94%", "7203.T +0.84%", "NVDA +0.35%", "JNJ +0.11%",
    "SPY +0.10%", "SHOP.TO \u22120.07%", "^GSPC \u22120.52%", "AAPL \u22120.58%", "BTC-USD \u22120.67%", "BRK-A \u22120.84%", "BLDP \u22120.87%",
    "PSIX \u22123.14%", "NBIS \u22123.92%"])
  const monday = topsAt("watch-2026-10-26-2005")
  expect(M.listRow(monday.quotes.NBIS, "pct", monday.newest.NBIS).tone).toBe("up")
  // At rest, and scrubbed: Sunday 22:00 and Monday noon; Monday 18:55 seen
  // at 04:05 the next day, where SPY's last trade before it is above
  // Friday's close and its next below; Friday's open seen at 04:05 on
  // Monday, before Toyota's line, Monday in Tokyo, has a trade; and a second
  // before London's Friday close, seen on Sunday, where Shell's last bar is
  // 4,033.50 and its close 4,033.00. A row scrubbed reads its own line, its
  // dot on the price it says, on the side of the dashed line its move says;
  // before its line's first trade it has no dot and shows no price.
  const scrubs = [[sunday, at("2026-10-25", "22:00")], [monday, at("2026-10-26", "12:00")],
    [topsAt("watch-2026-10-27-0405"), at("2026-10-26", "18:55")], [topsAt("watch-2026-10-26-0405"), at("2026-10-23", "09:30")],
    [topsAt("watch-2026-10-25-1000"), at("2026-10-23", "11:29") + 59]]
  for (const [moment, t] of scrubs) {
    const lines = Object.fromEntries(moment.symbols.map(s => [s, M.lineDay(s, moment.quotes[s], moment.nights, calendars, moment.now)]))
    for (const s of moment.symbols) {
      const line = lines[s]
      const row = M.listRow(moment.quotes[s], "pct", moment.newest[s] || null, line, t)
      const x = line ? M.tradeFraction(line, t) : -1
      if (x < 0) {
        if (line && line.points.length && t < line.points[0].t)
          expect(row).toMatchObject({ price: null, priceText: "—", changeLine: "", tone: "flat",
            dayUp: M.listRow(moment.quotes[s], "pct", moment.newest[s] || null).dayUp })
        else expect(row).toEqual(M.listRow(moment.quotes[s], "pct", moment.newest[s] || null))
        continue
      }
      // A close after the line's last trade, as an index's 15:55 bar, has no
      // place on the line: the dot sits where it ends. A dot on the faint
      // stretch takes its own side, not the move's.
      const geometry = M.chartGeometry(line, calendars)
      const y = M.yAt(geometry.points, x), base = geometry.baselineY
      const last = line.points.at(-1)
      const said = M.readingAt(line, t).at === last.t && row.price !== last.p ? M.money(last.p, line.priceDigits) : row.priceText
      expect([t, s, M.asideAt(geometry, x) || (row.tone === "up" ? y < base : row.tone === "down" ? y > base : true), said])
        .toEqual([t, s, true, M.money(geometry.lo + (1 - y) * (geometry.hi - geometry.lo), line.priceDigits)])
    }
  }
  expect(scrubs[3][0].symbols.includes("7203.T") && M.tradeFraction(M.lineDay("7203.T", scrubs[3][0].quotes["7203.T"], {}, {}, calendars, scrubs[3][0].now), scrubs[3][1])).toBe(-1)
  // Monday 04:20 JNJ's pre-market price, up on Friday's close though Friday fell, counts up.
  const early = topsAt("watch-2026-10-26-0420")
  expect(M.listRow(early.quotes.JNJ, "pct", early.newest.JNJ).tone).toBe("up")
  // Name the time after two minutes, keep the colour through fifteen.
  const nbis = sunday.newest.NBIS
  expect([121, 900, 901].map(age => M.newestStale(nbis, nbis.t + age))).toEqual([false, false, true])
  expect([M.staleNightNote(sunday.quotes.NBIS, nbis, nbis.t + 120, calendars),
    M.staleNightNote(sunday.quotes.NBIS, nbis, nbis.t + 121, calendars),
    M.staleNightNote(sunday.quotes.NBIS, nbis, at("2026-10-26", "00:05"), calendars)])
    .toEqual(["", "AS OF 23:30", "AS OF SUN 23:30"])
  // An after-hours price never dims.
  expect([M.newestStale(sunday.newest.PSIX, sunday.newest.PSIX.t + DAY),
    M.staleNightNote(sunday.quotes.PSIX, sunday.newest.PSIX, sunday.newest.PSIX.t + DAY, calendars)]).toEqual([false, ""])
  // The pill's hover gives a night's price's time after two minutes, and names
  // a session outside the regular one, with its time only where a row
  // says "As of": a price saved before a refresh, a week on with its date,
  // since a weekday would read as this week's. A failed refresh's warning
  // names both itself.
  expect(pillHover(sunday.quotes.NBIS, nbis, sunday.now)).toBe("overnight as of 23:30 · Fri \u22120.27%")
  expect([pillHover(sunday.quotes.PSIX, sunday.newest.PSIX, sunday.now), pillHover(sunday.quotes.PSIX, sunday.newest.PSIX, sunday.now, "pct", false, "saved"),
    pillHover(sunday.quotes.PSIX, sunday.newest.PSIX, sunday.now + 7 * DAY, "pct", false, "saved"), pillHover(sunday.quotes.PSIX, sunday.newest.PSIX, sunday.now, "pct", false, "failed")])
    .toEqual(["after hours", "after hours as of Fri 19:00", "after hours as of 23 Oct 19:00", ""])
  // The pill matches the panel at every hour: Monday 19:55 it shows the
  // day's whole move, after hours in it; from tonight's first trade,
  // tonight's price, move and animal, with how the closed day ended in its
  // hover; from 04:00 the pre-market's.
  expect(["watch-2026-10-26-1955", "watch-2026-10-26-2005", "watch-2026-10-27-0350", "watch-2026-10-27-0405"]
    .map(set => topsAt(set).pill("NBIS"))).toEqual(["155.90 \u22121.79% bear | after hours",
    "156.80 +2.30% bull | overnight as of 20:00 · today \u22123.45%",
    "153.03 \u22120.16% bear | overnight as of 03:45 · Mon \u22123.45%",
    "154.04 +0.50% bull | pre-market"])
  // Sunday night it shows tonight's move in each unit and look, with
  // Friday's close in its hover; since the open, tonight has no open yet,
  // so the pill shows a dash and the hover still gives Friday's close.
  expect([sunday.pill("NBIS"), sunday.pill("NBIS", "abs"), sunday.pill("NBIS", "pct", true), sunday.pill("NBIS", "open")]).toEqual([
    "152.51 \u22123.92% bear | overnight as of 23:30 · Fri \u22120.27%",
    "152.51 \u22126.23 bear | overnight as of 23:30 · Fri \u22120.43",
    "152.51 \u22123.92% bear | overnight as of 23:30 · Fri ▼0.27%",
    "152.51 \u2014 bear | overnight as of 23:30 · Fri \u22120.27%"])
  // At every saved moment and every stock in it, a row's price, move and the
  // close it counts from equal the panel's when that stock is on show, in
  // every unit and look, and the row's and pill's chart geometry match the
  // panel's. An off-screen row with only Robinhood's quote trade (`lastTrades`,
  // no fuller bars yet) produces the same night price, move and close.
  {
    const off = []
    let moments = 0
    let nights = 0
    const cal = M.overnightMarket(calendars)
    for (const entry of readdirSync(join(fixtures, "moments"), { withFileTypes: true }).filter(e => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
      const set = entry.name
      const dir = join(fixtures, "moments", set)
      const stamp = existsSync(join(dir, "times.txt")) ? readFileSync(join(dir, "times.txt"), "utf8").match(/answers to (\S+)/) : null
      const now = stamp ? Date.parse(stamp[1]) / 1000 : undefined
      const quotes = {}
      for (const file of readdirSync(dir)) {
        if (!file.endsWith(".json") || file.startsWith("robinhood") || file === "spark.json") continue
        const raw = fixture(`moments/${set}/${file}`)
        if (!raw || !raw.chart || !raw.chart.result) continue
        const q = M.parseChart(raw, cents, now)
        if (q) quotes[q.symbol] = q
      }
      const symbols = Object.keys(quotes)
      if (!symbols.length) continue
      moments++
      const answered = {}
      if (existsSync(join(dir, "robinhood-day.json"))) {
        const rh = fixture(`moments/${set}/robinhood-day.json`)
        const asked = rh.results.map(r => r.symbol)
        const trades = traded(set, asked)
        for (const s of symbols) {
          const rs = M.robinhoodSymbol(s)
          if (asked.includes(rs)) answered[s] = { status: "ok", ...trades[rs], at: now || 0 }
        }
      }
      const saved = existsSync(join(dir, "robinhood-quotes.json")) ? fixture(`moments/${set}/robinhood-quotes.json`) : null
      const quoteSyms = saved && Array.isArray(saved.results)
        ? [...Object.keys(answered), ...Array.from({ length: Math.max(0, saved.results.length - Object.keys(answered).length) }, (_, i) => "UNKNOWN" + i)] : []
      const quoted = (saved ? M.lastTrades(saved, quoteSyms) : null) || {}
      const lastTrades = Object.fromEntries(Object.keys(answered).filter(s => M.tradesAtNight(answered[s], cal))
        .map(s => [s, { status: "ok", trade: quoted[s] || null, at: now || 0 }]))
      const nightsMap = M.joinedNights(answered, lastTrades, cal, { nights: {}, joins: {} }).nights
      for (const s of symbols) {
        if (!(s in nightsMap) && M.hasOvernight(quotes[s], calendars))
          nightsMap[s] = { status: "ok", bars: [], from: null, through: null, at: 0 }
      }
      const allNewest = {}
      for (const s of symbols) {
        const rn = M.newestTradeOf(s, quotes[s], nightsMap, calendars)
        if (rn) allNewest[s] = rn
      }
      const overnightList = !!sharedDay(symbols, quotes, allNewest)?.overnight
      for (const s of symbols) {
        const view = M.viewChart(s, "1D", quotes, {}, {}, nightsMap, calendars, now)
        const panelNewest = M.newestTrade(quotes[s], view.latest, calendars, view.day)
        const rowNewest = allNewest[s] || null
        if (panelNewest && panelNewest.joined) nights++
        for (const mode of ["pct", "abs", "open"]) {
          const panel = M.rowModel(quotes[s], 0, mode, panelNewest)
          const row = M.listRow(quotes[s], mode, rowNewest)
          if (row.priceText !== panel.priceText || row.changeText !== panel.changeText || row.close !== panel.close)
            off.push(`${set} ${s} (${mode}): row ${row.priceText} ${row.changeText} (close ${row.close}), panel ${panel.priceText} ${panel.changeText} (close ${panel.close})`)
        }
        const rowPct = M.listRow(quotes[s], "pct", rowNewest)
        const gotNote = M.rowNote(quotes[s], rowPct, overnightList, now)
        if (!overnightList || (panelNewest && panelNewest.joined)) {
          if (gotNote !== "") off.push(`${set} ${s} (note): ${gotNote}, not ""`)
        } else if (now && !quotes[s].untraded && gotNote === "") {
          off.push(`${set} ${s} (note): missing day note in overnight list`)
        }
        const rowGeom = M.chartGeometry(M.lineDay(s, quotes[s], nightsMap, calendars, now), calendars)
        const panelGeom = M.chartGeometry(view.day, calendars)
        if (rowGeom.baselineY !== panelGeom.baselineY || JSON.stringify(rowGeom.aside) !== JSON.stringify(panelGeom.aside))
          off.push(`${set} ${s} (geometry): row baseline ${rowGeom.baselineY} aside ${JSON.stringify(rowGeom.aside)}, panel ${panelGeom.baselineY} ${JSON.stringify(panelGeom.aside)}`)
        if (lastTrades[s] && lastTrades[s].trade && panelNewest && panelNewest.joined && lastTrades[s].trade.t >= panelNewest.t) {
          const quotedNewest = M.newestTradeOf(s, quotes[s], {}, calendars, lastTrades)
          const quotedRow = M.listRow(quotes[s], "pct", quotedNewest)
          const panelPct = M.rowModel(quotes[s], 0, "pct", panelNewest)
          if (quotedRow.priceText !== panelPct.priceText || quotedRow.changeText !== panelPct.changeText || quotedRow.close !== panelPct.close)
            off.push(`${set} ${s} (quoted off-screen): ${quotedRow.priceText} ${quotedRow.changeText} (close ${quotedRow.close}), panel ${panelPct.priceText} ${panelPct.changeText} (close ${panelPct.close})`)
          // Clicking that stock while on a multi-day range (1Y) before
          // overnight bars arrive uses lastTrades so hero, header and range
          // endpoint agree with the row and pill.
          const hist = { range: "1Y", baseline: quotes[s].prevClose, bars: [{ t: quotes[s].session.regular.start - 86400, c: quotes[s].prevClose, h: quotes[s].prevClose, l: quotes[s].prevClose }] }
          const rangeView = M.viewChart(s, "1Y", quotes, {}, { [M.historyKey(s, "1Y")]: { status: "ok", history: hist } }, {}, calendars, now, lastTrades)
          const rangeNewest = M.newestTrade(quotes[s], rangeView.latest, calendars, rangeView.day)
          const rangeEnd = rangeView.history.bars[rangeView.history.bars.length - 1].c
          if (!rangeView.tradesAtNight || !rangeNewest || rangeNewest.p !== lastTrades[s].trade.p || rangeEnd !== lastTrades[s].trade.p)
            off.push(`${set} ${s} (quoted 1Y before bars): tradesAtNight=${rangeView.tradesAtNight} newest=${rangeNewest ? rangeNewest.p : null} end=${rangeEnd} want=${lastTrades[s].trade.p}`)
        }
      }
    }
    expect([off, moments > 50, nights > 0]).toEqual([[], true, true])
  }
  // On 1W, 1M and 1Y too, NBIS's line ends on its newest price, the price
  // on top, as Robinhood's ranges did at 20:00 on 28 October: the move from
  // the range's start to it, named under it by the range, so the week's
  // move never reads as the night's; a scrub at the line's end reading it,
  // and the range's low taking it. The range's volume stays Yahoo's bars'.
  // The line starts at the range's start, on its dashed line, so the move
  // reads from the line's left end to its right: in the week NBIS gapped
  // from 141.52 at Wednesday 4 November's close to 127.23 by 09:45 Thursday,
  // as on any other.
  for (const [set, moment, when, day] of [["watch-2026-10-25-2335", "2026-10-25-2335", "23:30", "25 OCT"], ["watch-2026-10-26-2005", "2026-10-26-2005", "20:00", "26 OCT"],
    ["ranges-2026-11-11-1800", "2026-11-11-1800", "17:57", "11 NOV"]]) {
    const at = topsAt(set)
    const top = M.rowModel(at.quotes.NBIS, 0, "pct", at.newest.NBIS)
    for (const [range, span] of [["1W", "5d"], ["1M", "1mo"], ["1Y", "1y"]]) {
      const where = `${set} ${range}`
      const raw = M.parseHistory(fixture(`history/nbis-${moment}-${span}.json`), range)
      const chart = M.viewChart("NBIS", range, at.quotes, {}, { ["NBIS|" + range]: { status: "ok", history: raw } }, at.nights, calendars)
      const history = chart.history
      const model = M.historyRowModel(history, at.quotes.NBIS, 0)
      const geometry = M.historyGeometry(history)
      const line = geometry.points
      expect([where, model.priceText, model.newest.t, line.at(-1).p]).toEqual([where, top.priceText, at.newest.NBIS.t, at.newest.NBIS.p])
      expect([where, line[0].p, line[0].y]).toEqual([where, raw.baseline, geometry.baselineY])
      expect([where, M.heroLines(at.quotes.NBIS, model, chart.latest, at.now, chart.day, calendars, "pct", false).caption.label]).toEqual([where, range])
      expect([where, model.changeText]).toEqual([where, M.pct((at.newest.NBIS.p - raw.baseline) / raw.baseline * 100)])
      expect([where, M.historyRowModel(history, at.quotes.NBIS, at.newest.NBIS.t).priceText]).toEqual([where, top.priceText])
      // The range line marks the newest price's place, and a scrub names it by its day and time.
      expect([where, M.rangeLine(history, M.rangeEnds(history), at.quotes.NBIS).range.price]).toEqual([where, at.newest.NBIS.p])
      expect([where, M.historyScrubForms(history, history.bars.at(-1))[1]]).toEqual([where, `${day}${range === "1Y" ? " 2026" : ""} ${when}`])
      expect([where, M.rangeVolume(history)]).toEqual([where, M.rangeVolume(raw)])
    }
  }
  // A scrub at the line's start reads the close the move counts from, by
  // its day and time where the calendar names it, as 1D names its close, and
  // as the close before the first bar where it doesn't reach; the screenshot
  // says it with its zone. Its move is none. Retro, at the panel's 69
  // columns for 1W's 132 points, keeps the first column for the start, on
  // the dashed line's row, the column the scrub there lights, and Yahoo's
  // first bar stands in the next.
  {
    const at = topsAt("ranges-2026-11-11-1800")
    const start = range => {
      const span = { "1W": "5d", "1M": "1mo", "3M": "3mo", "6M": "6mo", YTD: "ytd", "1Y": "1y", "5Y": "5y", All: "max" }[range]
      const raw = M.parseHistory(fixture(`history/nbis-2026-11-11-1800-${span}.json`), range)
      const history = M.viewChart("NBIS", range, at.quotes, {}, { ["NBIS|" + range]: { status: "ok", history: raw } }, at.nights, calendars).history
      const bar = M.historyBarAt(history, 0)
      const geometry = M.historyGeometry(history)
      const grid = M.retroGrid(geometry, 69 * 6, 120, 4, 2)
      const scrubbed = M.retroColumn(grid, M.historyFraction(history, bar.t))
      // A replay's place stands in the column of the point the scrub reads
      // there, from the start to the first bar, and so sounds it.
      const replayed = [0, 0.4, 0.6, 1].map(k => k * geometry.points[1].x)
        .every(x => M.retroColumn(grid, x) === M.retroColumn(grid, M.historyFraction(history, M.historyBarAt(history, x).t)))
      return [range, M.historyScrubForms(history, bar)[0], load("Share.js").barDate(history, bar), M.historyRowModel(history, at.quotes.NBIS, bar.t).changeText,
        geometry.points[0].p === raw.baseline, grid.levels[0] === grid.baseRow, scrubbed, M.retroColumn(grid, geometry.points[1].x), replayed]
    }
    // A daily range's close is its day's, and a listing younger than the
    // range, as NBIS since its return on 21 October 2024, starts at its
    // first day's price.
    for (const [range, words, picture] of [["1W", "4 NOV 16:00 · 141.52", "4 NOV 16:00 EST"], ["1M", "9 OCT 16:00 · 221.07", "9 OCT 16:00 EDT"],
      ["3M", "11 AUG · 193.23", "11 AUG"], ["6M", "11 MAY · 186.10", "11 MAY"],
      ["YTD", "CLOSE BEFORE 2 JAN · 83.71", "CLOSE BEFORE 2 JAN"], ["1Y", "CLOSE BEFORE 12 NOV 2025 · 102.22", "CLOSE BEFORE 12 NOV 2025"],
      ["5Y", "21 OCT 2024 · 14.29", "21 OCT 2024"],
      ["All", "21 OCT 2024 · 14.29", "21 OCT 2024"]])
      expect(start(range)).toEqual([range, words, picture, "0.00%", true, true, 0, 1, true])
  }
  // Its own day and clock, as 1D names it, though the range's periods are
  // stamped otherwise: at 23:00 on Sunday 25 October, a day's bar reads
  // midnight by its offset, and the picture says that Sunday.
  {
    const at23 = at("2026-10-25", "23:00")
    const nights = { NBIS: { ...sunday.nights.NBIS, bars: sunday.nights.NBIS.bars.filter(b => b.t <= at23), through: at23 } }
    const raw = M.parseHistory(fixture("history/nbis-2026-10-25-2335-1y.json"), "1Y")
    const chart = M.viewChart("NBIS", "1Y", sunday.quotes, {}, { "NBIS|1Y": { status: "ok", history: raw } }, nights, calendars)
    const model = M.historyRowModel(chart.history, sunday.quotes.NBIS, 0)
    const newest = model.newest
    expect(newest.t).toBe(at23)
    expect(M.historyScrubForms(chart.history, chart.history.bars.at(-1))[1]).toBe("25 OCT 2026 23:00")
    expect(load("Share.js").words({ quote: sunday.quotes.NBIS, day: chart.day, history: chart.history, newest, scrubT: 0,
      calendars }).foot).toBe("SUN 25 OCT 2026 · 23:00 EDT")
  }
  // Sunday 1 November at 21:48, the clocks gone back, under a week kept from
  // before: the night's trade reads New York's clock now, 21:40 EST.
  {
    const gap = topsAt("gap-2026-11-01-2148")
    const raw = M.parseHistory(fixture("history/nbis-2026-10-26-2005-5d.json"), "1W")
    const history = M.viewChart("NBIS", "1W", gap.quotes, {}, { "NBIS|1W": { status: "ok", history: raw } }, gap.nights, calendars).history
    expect([M.historyScrubForms(history, history.bars.at(-1))[1], load("Share.js").barDate(history, history.bars.at(-1))]).toEqual(["1 NOV 21:40", "1 NOV 21:40 EST"])
    // So does a high made earlier that night, by the exchange's clock then,
    // though the week, or the quote too, is held from before the change:
    // 23:30 EST would read 00:30 on the 2nd by EDT.
    const peak = (Math.ceil(M.periodStats(raw).high.p * 100) + 100) / 100
    const night = [{ t: at("2026-11-01", "23:30"), p: peak, s: "overnight" }]
    for (const quote of [gap.quotes.NBIS, topsAt("watch-2026-10-26-2005").quotes.NBIS]) {
      const ends = M.rangeEnds(history, null, quote, night)
      expect(M.rangeMarks(history, ends, quote, t => M.tradeClock(quote, t, calendars)).high.date).toBe("1 NOV")
    }
  }
  const sundayWeek = M.viewChart("NBIS", "1W", sunday.quotes, {},
    { "NBIS|1W": { status: "ok", history: M.parseHistory(fixture("history/nbis-2026-10-25-2335-5d.json"), "1W") } }, sunday.nights, calendars)
  const week = sundayWeek.history
  expect(M.rangeEnds(week).low).toEqual({ p: 152.51, t: sunday.newest.NBIS.t })
  // Every trade Stonks shows counts, as on the 52W line: the night's 152.15
  // at 22:50, which the 1D chart draws before the newest price, is the
  // week's low, dated that night.
  const shown = sundayWeek.day.trades.concat([sunday.newest.NBIS])
  const ends = M.rangeEnds(week, null, sunday.quotes.NBIS, shown)
  expect([ends.low, M.rangeMarks(week, ends, sunday.quotes.NBIS).low.date]).toMatchObject([{ p: 152.15, t: at("2026-10-25", "22:50") }, "25 OCT"])
  // Monday 17:58 on 1W, Yahoo's week as it stood then (the 20:05 answer cut
  // to its bars before 17:58): the line under the price shows the close and
  // its day's move, as 1D does, and the caption under the change the range
  // and its amount, so the part since the close is said on 1D only.
  {
    const at = topsAt("watch-2026-10-26-1800")
    const raw = M.parseHistory(fixture("history/nbis-2026-10-26-2005-5d.json"), "1W")
    const then = { ...raw, bars: raw.bars.filter(b => b.t < at.newest.NBIS.t) }
    const chart = M.viewChart("NBIS", "1W", at.quotes, {}, { "NBIS|1W": { status: "ok", history: then } }, at.nights, calendars)
    const model = M.historyRowModel(chart.history, at.quotes.NBIS, 0)
    const lines = M.heroLines(at.quotes.NBIS, model, chart.latest, at.now, chart.day, calendars, "pct", false)
    expect([lines.close.label, lines.close.changeText, lines.close.since, lines.caption.label, lines.caption.changeText])
      .toEqual(["CLOSE", "\u22123.45%", undefined, "1W", M.signedMoney(model.abs) + " USD"])
  }
})

test("before the open the pre-market is measured from the last session's close, though Yahoo's previous close is the one before", () => {
  // Friday 23 October, 06:00: Yahoo's answer holds Thursday and Friday's
  // pre-market from 04:00, its quote Thursday's close and its previous
  // close Wednesday's. The chart is Thursday's with the pre-market joined,
  // and past Thursday's bell its line and a scrub must not measure AAPL's
  // pre-market from Wednesday's 343.99, green above it, while the line
  // under the price says it is down from Thursday's.
  const quote = savedDay("night-2026-10-23-0600", "aapl")
  expect([quote.price, quote.prevClose]).toEqual([348.22, 343.99])
  const fourFortyFive = at("2026-10-23", "04:45")
  const days = [M.dayChart(quote, { bars: [], through: null }, calendars).day, M.sessionDay(quote)]
  for (const day of days) {
    const line = M.chartGeometry(day)
    expect([line.points.at(-1).y > line.baselineY, M.money(line.lo + (1 - line.baselineY) * (line.hi - line.lo))]).toEqual([true, "348.22"])
  }
  // A row scrubbed there reads the same.
  for (const day of [quote, ...days]) expect(M.rowModel(day, fourFortyFive, "pct")).toMatchObject({ priceText: "345.92", changeText: "\u22120.66%", dayUp: false })
  for (const day of days) expect(M.scrubBaselineText(day, fourFortyFive, M.exchangeDay(day, fourFortyFive), calendars)).toBe("THU CLOSE 348.22")
  // The headline is still Thursday's close and Thursday's move.
  expect(M.rowModel(quote, 0, "pct").changeText).toBe("+1.23%")
  // NVDA the other way round: down on Thursday, up since.
  const nvda = savedDay("night-2026-10-23-0600", "nvda")
  expect(M.rowModel(M.sessionDay(nvda), fourFortyFive, "pct").changeText).toBe("+1.19%")
  expect(M.rowModel(nvda, 0, "pct").changeText).toBe("\u22124.40%")
})

test("in a session's first minute a quote still the last session's says nothing of its age, and is asked again within 15 s", () => {
  // Friday 23 October: Yahoo's answers held Thursday's quote until 09:30:09
  // (^GSPC) and 09:30:12 (AAPL): from 09:30:02 no US row may say "As of Thu
  // 16:00" until 09:30:46, when the rows asked at 09:29:46 next fall due.
  const bell = at("2026-10-23", "09:30")
  for (const name of ["aapl", "gspc"]) {
    const thursday = savedDay("bell-2026-10-23-0929", name)
    const opening = M.freshness({ status: "ok", answeredAt: bell }, thursday, bell + 2, 0, false)
    expect([name, opening.state, opening.live, M.freshnessText(opening, thursday, calendars)]).toEqual([name, "asking", false, ""])
    expect([name, quoteCadence(thursday, bell + 2, 60, false)]).toEqual([name, 15])
    // A minute on, a quote still Thursday's is old, and says so.
    const later = M.freshness({ status: "ok", answeredAt: bell + 60 }, thursday, bell + 61, 0, false)
    expect([name, M.freshnessText(later, thursday, calendars)]).toEqual([name, name === "aapl" ? "AS OF THU 16:00" : "AS OF THU 16:31"])
    expect([name, quoteCadence(thursday, bell + 61, 60, false)]).toEqual([name, 60])
    // The first answer with the session's price is live, asked each minute.
    const friday = savedDay("bell-2026-10-23-0930", name)
    expect([name, M.freshness({ status: "ok", answeredAt: bell + 12 }, friday, bell + 12, 0, false)])
      .toMatchObject([name, { state: "fresh", live: true }])
    expect([name, quoteCadence(friday, bell + 12, 60, false)]).toEqual([name, 60])
  }
})

test("before the open an index counts to the bell, closed, and its open goes when the stocks' does", () => {
  // Friday 23 October, 06:22: the S&P 500's periods are still Thursday's,
  // its current period Friday's; AAPL's day is Friday's already. The index
  // must not say "Closed · opens Fri 09:30" and "−0.41% open" while every
  // stock says "Pre-market · opens in 3h 11m" and "—": it says it in the
  // stocks' shape.
  const now = at("2026-10-23", "06:20")
  const read = (set, name, received) => M.parseChart(fixture(`moments/${set}/${name}.json`), cents, received)
  const gspc = read("premarket-2026-10-23-0622", "gspc", at("2026-10-23", "06:22"))
  const aapl = read("premarket-2026-10-23-0622", "aapl", at("2026-10-23", "06:22"))
  expect(M.statusForms(gspc, now, 0, calendars)).toEqual(["Closed · opens in 3h 10m", "Opens in 3h 10m"])
  expect(marketStatus(aapl, now, 0, calendars)).toBe("Pre-market · opens in 3h 10m")
  for (const q of [gspc, aapl]) expect([q.symbol, M.rowModel(q, 0, "open").changeLine]).toEqual([q.symbol, "—"])
  // At 01:00 the stocks' answers are still Tuesday's, and so is the
  // index's open, though Yahoo's current period is Wednesday's: the index
  // must not say "—" from midnight while its stocks show Tuesday's moves
  // since the open.
  const one = at("2026-10-07", "01:00")
  const night = ["gspc", "nest", "spy", "kiln"].map(name => read("listings-2026-10-07-0100", name, one))
  expect(night.map(q => M.rowModel(q, 0, "open").changeLine)).toEqual(["+0.17% open", "+5.33% open", "+0.12% open", "+4.65% open"])
  // A scrub of the index's Thursday still reads from Thursday's open.
  expect(M.rowModel(gspc, at("2026-10-22", "10:30"), "open").changeLine).toBe("\u22120.58% open")
  // Its headline is still Thursday's close and move, as theirs are.
  expect(M.rowModel(gspc, 0, "pct").changeText).toBe("\u22121.21%")
  // Before the pre-market it names the open's day, as a stock does.
  expect(marketStatus(gspc, at("2026-10-23", "03:59"), 0, calendars)).toBe("Closed · opens Fri 09:30")
})

test("a night's trades join the day that closed, dashed at the close before it until the bell and at its own close after, read from the line under them at rest and scrubbed, the after hours and the night bright", () => {
  // Tuesday 23:00: NEST has traded since 20:00, so the chart is Tuesday's
  // last 24 hours up to Robinhood's newest slot, tonight's trades bright at
  // its end, dashed at Monday's close until Tuesday's bell and at Tuesday's
  // close after it. Its newest price on top and a scrub of any trade read
  // from the line under them, so the two never disagree.
  const quote = savedDay("2026-10-06-2300", "nest")
  const built = dayAt("2026-10-06-2300", "nest")
  const day = built.day
  const close = quote.prevClose
  const tonight = day.points.filter(p => p.t >= at("2026-10-06", "20:00"))
  expect([tonight.length, tonight.every(p => p.s === "overnight"), M.dayBase(day), day.litFrom]).toEqual([35, true, close, at("2026-10-06", "20:00")])
  expect([M.chartSpan(day).end, M.nightBell(day)]).toEqual([M.lastTradeTime(day), at("2026-10-06", "16:00")])
  // With the closed day set apart, all but tonight draws lighter.
  expect(M.chartGeometry(day).points.map(p => [p.dim, p.faint])).toEqual(day.points.map(p => Array(2).fill(p.t < at("2026-10-06", "20:00"))))
  const top = M.rowModel(quote, 0, "pct", M.newestTrade(quote, built.latest, calendars, day))
  expect(M.rowModel(day, built.latest.t, "pct").changeText).toBe(top.changeText)
  expect(againstDashedLine(day, "23:00")).toBe(`23:00 all against ${M.money(close)} then ${M.money(quote.price)}`)
  // Beside a scrub of Tuesday's session, what it reads from is named by its
  // day: Monday's close, the one before Tuesday; read a week on or more, as
  // a halted listing's last day, by its date, never its month alone, which
  // would read as October's close. Beside a scrub of the night, Tuesday's
  // close, which is today's.
  const today = M.exchangeDay(day, at("2026-10-06", "23:00"))
  const noon = at("2026-10-06", "12:00")
  expect(M.scrubBaselineText(day, noon, today, calendars)).toBe(`MON CLOSE ${M.money(close)}`)
  expect([5, 6, 30].map(days => M.scrubBaselineText(day, noon, today + days, calendars))).toEqual([
    `MON CLOSE ${M.money(close)}`, `5 OCT CLOSE ${M.money(close)}`, `5 OCT CLOSE ${M.money(close)}`])
  expect(M.scrubBaselineText(day, built.latest.t, today, calendars)).toBe(`CLOSE ${M.money(quote.price)}`)
  // Before 20:00 the day runs to its own end: Monday 19:55, NBIS's after
  // hours on Monday's chart, from its 04:00 to its own 20:00.
  expect(M.chartSpan(dayAt("watch-2026-10-26-1955", "nbis").day)).toMatchObject({ start: at("2026-10-26", "04:00"), end: at("2026-10-26", "20:00") })
  // Tuesday 18:00: NEST's after hours is bright from the bell.
  expect(dayAt("2026-10-06-1800", "nest").day.litFrom).toBe(at("2026-10-06", "16:00"))
  // Its session still draws full and its pre-market and after hours
  // lighter, so a picture after the close shows the day's move at full
  // strength; the dot is on the after hours' newest trade.
  const evening = dayAt("2026-10-06-1800", "nest").day
  const lit = M.chartGeometry(evening)
  expect(lit.points.map(p => p.faint)).toEqual(evening.points.map(p => M.pointSession(evening, p) !== "reg"))
  expect(M.newestPoint(lit)).toBe(lit.points.at(-1))
})

// When a watch moment's answers came, by its times.txt: how long after
// its day a quote was answered decides whether that day is over.
const answeredAt = set => Date.parse(readFileSync(join(fixtures, "moments", set, "times.txt"), "utf8").match(/answers to (\S+)/)[1]) / 1000
// Two of Yahoo's day answers for a listing joined into the two-day answer
// one request would have brought at the later's time: the earlier's bars
// and periods, then the later's, and the later's quote. A later answer with
// no periods yet has its current period's.
const joined = (earlier, later) => {
  const a = earlier.chart.result[0]
  const b = later.chart.result[0]
  const periods = (p, q) => Array.isArray(p) ? [...p, ...(q || [[b.meta.currentTradingPeriod.regular]])]
    : Object.fromEntries(Object.keys(p).map(k => [k, [...p[k], ...q[k]]]))
  const bars = r => r.indicators.quote[0]
  return { chart: { result: [{
    meta: { ...b.meta, range: "2d", tradingPeriods: periods(a.meta.tradingPeriods, b.meta.tradingPeriods) },
    timestamp: [...a.timestamp, ...(b.timestamp || [])],
    indicators: { quote: [Object.fromEntries(["open", "high", "low", "close", "volume"].map(f => [f, [...bars(a)[f], ...((b.timestamp && bars(b)[f]) || [])]]))] }
  }] } }
}

test("a weekend shows Friday from 04:00 to its last trade, then Sunday's night and Monday's pre-market joined to it, then Monday from 04:00, each trade at its time", () => {
  // Saturday noon: Friday's day is over, Robinhood's answer reaching its
  // 19:55 slot: from 04:00 to its last trade, 19:55, edge to edge; ticks at
  // the open and the close.
  const saturday = dayAt("2026-10-03-1200", "nest").day
  expect(M.chartSpan(saturday)).toMatchObject({ start: at("2026-10-02", "04:00"), end: at("2026-10-02", "19:55") })
  expect(M.lastTradeTime(saturday)).toBe(at("2026-10-02", "19:55"))
  expect(M.chartGeometry(saturday).points.at(-1).x).toBe(1)
  expect(M.chartGeometry(saturday).ticks.map(x => M.timeAtFraction(saturday, x))).toEqual([at("2026-10-02", "09:30"), at("2026-10-02", "16:00")])
  // A thin feed: SHOP's Friday 23 October, its after hours ending with a
  // 19:05 bar, as Robinhood's answer stood at 20:30 that evening (cut from
  // its week, fetched Monday 00:12). Over, its day runs from 04:00 to
  // its last trade, 19:05, on the right edge, where a scrub says its own
  // time: nothing made up after it.
  const shopRaw = fixture("moments/shop-2026-10-26-0013/robinhood-week.json")
  const week = overnight(shopRaw, ["SHOP"]).SHOP
  const fridayNight = { bars: week.bars.filter(b => b.t < at("2026-10-23", "20:00")), through: at("2026-10-23", "19:55") }
  const shopQuote = M.parseChart(fixture("moments/shop-2026-10-26-0013/shop.json"), cents, at("2026-10-23", "20:30"))
  const thinFeed = M.dayChart(shopQuote, fridayNight, calendars).day
  const shopLast = M.lastTradeTime(thinFeed)
  expect(M.chartSpan(thinFeed)).toMatchObject({ start: at("2026-10-23", "04:00"), end: shopLast })
  expect(Math.abs(shopLast - at("2026-10-23", "19:05"))).toBeLessThan(60)
  expect(M.chartGeometry(thinFeed).points.at(-1).x).toBe(1)
  expect(marketStatus(thinFeed, at("2026-10-23", "20:30"), shopLast, calendars)).toBe("At 19:05 · After hours")
  expect(marketStatus(thinFeed, at("2026-10-26", "00:13"), shopLast, calendars)).toBe("At Fri 19:05 · After hours")
  // Yahoo answered after the day, so it is over, edge to edge, though Robinhood's answer stopped at 18:55.
  const short = { bars: fridayNight.bars.filter(b => b.t <= at("2026-10-23", "18:55")), through: at("2026-10-23", "18:55") }
  expect(M.chartSpan(M.dayChart(shopQuote, short, calendars).day).end).toBe(shopLast)
  // Sunday 10:00, NBIS: the same, from Friday's 04:00 to its last trade,
  // 19:59, Thursday's close dashed. Nothing trades, and the dot sits on
  // Friday's last after-hours trade, the one the price on top shows, not
  // on its close.
  const sunday = dayAt("watch-2026-10-25-1000", "nbis")
  const friday = M.chartGeometry(sunday.day)
  expect(M.chartSpan(sunday.day)).toMatchObject({ start: at("2026-10-23", "04:00"), end: M.lastTradeTime(sunday.day) })
  expect(Math.abs(M.lastTradeTime(sunday.day) - at("2026-10-23", "19:59"))).toBeLessThan(60)
  expect(M.dayBase(sunday.day)).toBe(sunday.quote.prevClose)
  const dot = sunday.day.points[friday.points.indexOf(M.newestPoint(friday))]
  const shown = M.newestTrade(sunday.quote, sunday.latest, calendars, sunday.day)
  expect([dot.t, dot.p]).toEqual([shown.t, shown.p])
  expect(dot.t).toBeGreaterThan(sunday.day.session.regular.end)
  // Sunday 19:50, no trade of the night yet: still Friday, from its 04:00.
  // By 20:05 Robinhood has sent the night's 20:00 bar, which joins
  // Friday's right end, the weekend taking no room.
  expect(M.chartSpan(dayAt("watch-2026-10-25-1950", "nbis").day).start).toBe(at("2026-10-23", "04:00"))
  const lone = dayAt("watch-2026-10-25-2005", "nbis").day
  expect(M.chartSpan(lone)).toMatchObject({ start: at("2026-10-23", "04:00"), end: at("2026-10-25", "20:00"),
    skip: { from: at("2026-10-23", "20:00"), to: at("2026-10-25", "20:00") } })
  expect([lone.litFrom, M.newestPoint(M.chartGeometry(lone)).x]).toEqual([at("2026-10-25", "20:00"), 1])
  // Sunday 23:35: Friday and tonight, dashed at Thursday's close until
  // Friday's bell and at Friday's close after it, the one the price on top
  // is measured from, so a scrub of the newest trade and the price on top
  // say the same. Tonight is bright, the dot on its newest trade, 23:30, on
  // the right edge.
  const night = dayAt("watch-2026-10-25-2335", "nbis")
  const close = night.quote.prevClose
  const geometry = M.chartGeometry(night.day)
  expect(M.dayBase(night.day)).toBe(close)
  expect(night.day.points.filter(p => p.t >= at("2026-10-25", "20:00")).every(p => p.s === "overnight")).toBe(true)
  expect([night.day.litFrom, M.newestPoint(geometry)]).toEqual([at("2026-10-25", "20:00"), geometry.points.at(-1)])
  expect([geometry.points.at(-1).x, M.lastTradeTime(night.day)]).toEqual([1, at("2026-10-25", "23:30")])
  expect(againstDashedLine(night.day, "23:35")).toBe(`23:35 all against ${M.money(close)} then ${M.money(night.quote.price)}`)
  const top = M.rowModel(night.quote, 0, "pct", M.newestTrade(night.quote, night.latest, calendars, night.day))
  expect(M.rowModel(night.day, night.latest.t, "pct").changeText).toBe(top.changeText)
  // A scrub names the day of a trade that isn't from today.
  const ten = night.day.points.find(p => p.t === at("2026-10-25", "21:10")).t
  expect(marketStatus(night.day, at("2026-10-25", "23:35"), ten, calendars)).toBe("At 21:10 · Overnight")
  expect(marketStatus(night.day, at("2026-10-26", "01:00"), ten, calendars)).toBe("At Sun 21:10 · Overnight")
  // Monday 01:00: still Friday and the night, ticked at Friday's open and
  // close, the night's open and its midnight. 04:20: still Friday, the
  // night and now the pre-market joined, bright, the dot on its newest
  // trade, the dashed line at the close the pre-market counts from,
  // Friday's, Friday itself faint. JNJ at 04:05 too: nothing turns at 04:00.
  const one = dayAt("watch-2026-10-26-0100", "nbis").day
  expect(M.chartGeometry(one).ticks).toEqual([at("2026-10-23", "09:30"), at("2026-10-23", "16:00"), at("2026-10-25", "20:00"), at("2026-10-26", "00:00")]
    .map(t => M.fractionAtTime(one, t)))
  const robinhood = set => traded(set, fixture(`moments/${set}/robinhood-day.json`).results.map(r => r.symbol)).NBIS
  const dawn = dayAt("watch-2026-10-26-0420", "nbis")
  const early = M.chartGeometry(dawn.day)
  // Its Yahoo answer is one day, Monday's, its quote still Friday's close
  // and its previous close Thursday's: Friday is dashed at Thursday's close
  // until its bell, never at its own.
  expect([M.chartSpan(dawn.day).start, M.dayBase(dawn.day), M.nightBell(dawn.day), dawn.day.points.at(-1).s, M.newestTrade(dawn.quote, dawn.latest, calendars, dawn.day).base])
    .toEqual([at("2026-10-23", "04:20"), sunday.quote.prevClose, at("2026-10-23", "16:00"), "pre", M.regularClose(sunday.quote)])
  expect(M.newestPoint(early)).toBe(early.points.at(-1))
  expect(M.chartSpan(dayAt("watch-2026-10-26-0405", "jnj").day).start).toBe(at("2026-10-23", "04:20"))
  // 07:00 from Yahoo's two-day answer: a scrub of Friday's after hours
  // reads the same in the panel and in the row, both from Friday's close,
  // the dashed line.
  const twoDay = M.parseChart(fixture("moments/watch-2026-10-26-0700/2d/nbis.json"), cents)
  const seven = M.dayChart(twoDay, robinhood("watch-2026-10-26-0700"), calendars)
  const sevenNewest = M.newestTrade(twoDay, seven.latest, calendars, seven.day)
  const evening = seven.day.points.find(p => p.t >= at("2026-10-23", "18:00")).t
  expect(M.listRow(twoDay, "pct", sevenNewest, seven.day, evening).close).toBe(M.regularClose(twoDay))
  expect(M.rowModel(seven.day, evening, "pct", sevenNewest).close).toBe(M.regularClose(twoDay))
  // At the bell by the shell's clock, with the newest answer 09:25's, still
  // Friday, its joined hours running on to now: the day turns with the new
  // session's first trade.
  const bell = M.dayChart(savedDay("watch-2026-10-26-0925", "nbis"), robinhood("watch-2026-10-26-0925"), calendars, at("2026-10-26", "09:30")).day
  expect([M.chartSpan(bell).start, M.chartSpan(bell).end]).toEqual([at("2026-10-23", "09:25"), at("2026-10-26", "09:30")])
  // Answers more than a day behind the clock keep their own day: the 09:25
  // answer read a week on is still Friday, with Monday's pre-market joined.
  const stale = M.dayChart(savedDay("watch-2026-10-26-0925", "nbis"), robinhood("watch-2026-10-26-0925"), calendars, at("2026-11-02", "12:00")).day
  expect([M.chartSpan(stale).start, M.chartSpan(stale).end < at("2026-10-26", "09:30")]).toEqual([at("2026-10-23", "09:25"), true])
  // 09:35: Monday's chart from 04:00 to its 16:00, dashed at Friday's
  // close, the dot on the session's trade.
  const open = dayAt("watch-2026-10-26-0935", "nbis")
  expect([M.chartSpan(open.day).start, M.chartSpan(open.day).end, M.dayBase(open.day)])
    .toEqual([at("2026-10-26", "04:00"), at("2026-10-26", "16:00"), M.regularClose(sunday.quote)])
  const first = M.chartGeometry(open.day)
  expect(open.day.points[first.points.indexOf(M.newestPoint(first))].t).toBeGreaterThanOrEqual(at("2026-10-26", "09:30"))
  // Yahoo still on Friday, with no price: Monday's pre-market counts from
  // Friday's last regular trade, never Thursday's close. At 09:35, Yahoo's
  // cached Friday answer still out while Robinhood's has Monday's
  // pre-market and first trade of the session, the chart holds Friday with
  // them at its end, as it will once Yahoo's two-day answer comes, never
  // Monday with one trade: Robinhood's pre-market bars count toward no
  // hold, since Monday's chart would draw them only where Yahoo has none.
  const priceless = { ...sunday.quote, price: null }
  const pricelessDawn = M.dayChart(priceless, robinhood("watch-2026-10-26-0420"), calendars)
  expect(M.newestTrade(priceless, pricelessDawn.latest, calendars, pricelessDawn.day).base).toBe(M.regularClose(priceless))
  const outOfOrder = M.dayChart(priceless, robinhood("watch-2026-10-26-0935"), calendars, at("2026-10-26", "09:35")).day
  expect([M.chartSpan(outOfOrder).start, outOfOrder.points.at(-1).t >= at("2026-10-26", "09:30"), M.nightBell(outOfOrder), M.regularClose(outOfOrder)])
    .toEqual([at("2026-10-23", "04:00"), true, at("2026-10-23", "16:00"), M.regularClose(priceless)])
})

test("every price stands at its time from its day's first trade, a quiet night a line through its few trades, and Robinhood's trades fill an hour Yahoo lost", () => {
  // Thursday 23:00: SILK traded 13 times since 20:00, joined to Thursday's
  // chart up to Robinhood's newest slot: a line through the 13 trades, each
  // where the clock puts it, with no break, dashed at Wednesday's close
  // until Thursday's bell, then at Thursday's close.
  const quote = savedDay("night", "silk")
  const built = dayAt("night", "silk")
  const day = built.day
  const axis = M.chartSpan(day)
  const tonight = day.points.filter(p => p.t >= at("2026-10-01", "20:00"))
  expect(M.dayBase(day)).toBe(quote.prevClose)
  expect(tonight.map(p => p.s)).toEqual(Array(13).fill("overnight"))
  const geometry = M.chartGeometry(day)
  day.points.forEach((p, k) => {
    expect(geometry.points[k].brk).toBe(false)
    expect(geometry.points[k].x).toBeCloseTo((p.t - axis.start) / (axis.end - axis.start), 9)
    // A scrub where a trade is drawn reads it.
    expect(M.timeAtFraction(day, geometry.points[k].x)).toBe(p.t)
  })
  expect(built.latest).toEqual(day.points.at(-1))
  const top = M.rowModel(quote, 0, "pct", M.newestTrade(quote, built.latest, calendars, day))
  expect(M.rowModel(day, built.latest.t, "pct").changeLine).toBe(top.changeLine)
  expect(againstDashedLine(day, "SILK")).toBe(`SILK all against ${M.money(quote.prevClose)} then ${M.money(quote.price)}`)
  // Friday 13:42: Friday's own day from its 04:45, its pre-market in and
  // Thursday night's 13 trades left out; every trade at its time, a quiet
  // hour as wide as a busy one.
  const friday = dayAt("day", "silk").day
  const fridaySpan = M.chartSpan(friday)
  const fridayLine = M.chartGeometry(friday).points
  expect([fridaySpan.start, friday.points[0].s, friday.points.some(p => p.t < at("2026-10-02", "04:00"))]).toEqual([at("2026-10-02", "04:45"), "pre", false])
  expect(friday.points.map((p, k) => Math.abs(fridayLine[k].x - (p.t - fridaySpan.start) / (fridaySpan.end - fridaySpan.start)) < 1e-9).every(Boolean)).toBe(true)
  // Sunday 22:30, SILK, and Sunday 23:35, JNJ: Friday, then the night's
  // trades where the clock puts them, the weekend taking no room: the line
  // runs on across it from Friday's last trade, and through the night.
  for (const [set, name, date] of [["sunday", "silk", "2026-09-27"], ["watch-2026-10-25-2335", "jnj", "2026-10-25"]]) {
    const sunday = dayAt(set, name).day
    const line = M.chartGeometry(sunday).points
    const night = sunday.points.map((p, k) => [p, line[k]]).filter(([p]) => p.t >= at(date, "20:00"))
    expect([set, line.some(g => g.brk)]).toEqual([set, false])
    expect(night.map(([, g]) => g.x)).toEqual(night.map(([p]) => M.fractionAtTime(sunday, p.t)))
  }
  // Sunday 1 November at 21:48, the night the owner saw Friday's line and
  // tonight's stand apart on every chart: each runs on from Friday's last
  // trade to tonight's first, and a scrub's dot and the chime ride the
  // line between them. SHOP's Friday ended with its 18:35 trade.
  const chime = load("ChartSound.js")
  for (const name of ["nbis", "be", "fig", "shop"]) {
    const day = dayAt("gap-2026-11-01-2148", name).day
    const line = M.chartGeometry(day, calendars).points
    const first = day.points.findIndex(p => p.t >= day.axis.skip.to)
    const between = (line[first - 1].x + line[first].x) / 2
    expect([name, line[first].brk, M.yAt(line, between) !== null, chime.lineBars({ points: line })(between) >= 0])
      .toEqual([name, false, true, true])
  }
  // By keys, one press crosses the weekend each way, as the pointer does:
  // Left from tonight's first slot lands on Friday's last, Right brings it back.
  const shop = dayAt("gap-2026-11-01-2148", "shop").day
  const nightOpen = at("2026-11-01", "20:00"), fridayLast = at("2026-10-30", "19:55")
  expect([M.stepTime(shop, nightOpen, -1, M.lastTradeTime(shop)), M.stepTime(shop, fridayLast, 1, M.lastTradeTime(shop))])
    .toEqual([fridayLast, nightOpen])
  expect(dayAt("watch-2026-10-25-2335", "jnj").day.points.filter(p => p.t >= at("2026-10-25", "20:00")).length).toBe(19)
  // REED had no trade on Sunday night: Friday from its 04:00, the night's
  // hours after it to Robinhood's newest slot, as every chart's that
  // night, its line ending at its last trade, its session bright.
  const reed = dayAt("sunday", "reed").day
  expect(M.chartSpan(reed)).toMatchObject({ start: at("2026-09-25", "04:00"), end: at("2026-09-27", "22:20") })
  expect([M.lastTradeTime(reed), reed.litFrom]).toEqual([at("2026-09-25", "19:20"), null])
  // Monday 2 November at 09:41, the first trading day after the clocks
  // went back: Yahoo sent no bar from 08:30 to 09:29 for any US listing,
  // and Stonks drew a straight line across the hour, a path no trade took.
  // Robinhood traded through it, and its trades fill the hour, each at its
  // time and read as the pre-market, drawn on the chart and among the
  // day's trades its low and high count: NBIS rose to
  // 157.70 at 08:40. Yahoo's every bar stays as it came, and the price on
  // top and the close the move counts from stay Yahoo's. SHOP's last bar
  // before the hour was 08:20, so its stretch is the 13 slots from 08:25 to
  // 09:25, and Robinhood traded in 8 of them.
  for (const [name, filled] of [["nbis", 12], ["crwv", 12], ["shop", 8]]) {
    const built = dayAt("open-2026-11-02-0941", name)
    const yahoo = built.quote.points
    const hour = built.day.trades.filter(p => p.t > yahoo.findLast(y => y.t < at("2026-11-02", "09:00")).t && p.t < at("2026-11-02", "09:30"))
    expect([name, hour.length, hour.every(p => p.s === "pre")]).toEqual([name, filled, true])
    expect([name, yahoo.every(y => built.day.trades.some(p => p.t === y.t && p.p === y.p))]).toEqual([name, true])
    expect([name, built.latest.t, built.latest.p, built.day.prevClose]).toEqual([name, yahoo.at(-1).t, yahoo.at(-1).p, built.quote.prevClose])
  }
  expect(dayAt("open-2026-11-02-0941", "nbis").day.trades.find(p => p.t === at("2026-11-02", "08:40")).p).toBe(157.7)
  // Read by Yahoo's periods as the pre-market, whatever session Robinhood names its bars.
  const nbisNight = traded("open-2026-11-02-0941", fixture("moments/open-2026-11-02-0941/robinhood-day.json").results.map(r => r.symbol)).NBIS
  const misnamed = { ...nbisNight, bars: nbisNight.bars.map(b => ({ ...b, s: "overnight" })) }
  expect(M.dayChart(savedDay("open-2026-11-02-0941", "nbis"), misnamed, calendars).day.trades
    .filter(p => p.t > at("2026-11-02", "08:25") && p.t < at("2026-11-02", "09:30")).map(p => p.s)).toEqual(Array(12).fill("pre"))
  // Yahoo's 5-minute history ended NEST's after hours on 6 October at
  // 19:00: its trades to 19:55 fill the hour up to the night's first, at
  // 20:00. A thin stock's sparse trading stays as it is: SHOP's one trade
  // in the 40 minutes after its 04:00 bar on 30 October draws nothing.
  const evening = dayAt("2026-10-06-2300", "nest").day.points
  expect(evening.filter(p => p.t > at("2026-10-06", "19:00") && p.t < at("2026-10-06", "20:00")).map(p => p.s))
    .toEqual(Array(9).fill("post"))
  expect(dayAt("gap-2026-11-01-2148", "shop").day.points.filter(p => p.t > at("2026-10-30", "04:00") && p.t < at("2026-10-30", "04:45")))
    .toEqual([])
  // A two-day answer holds the coming morning after the day that closed:
  // AAPL at 06:00 on Friday 23 October, with Yahoo's 04:30 to 05:25 taken
  // out, fills that hour from Robinhood as Friday's pre-market, never as
  // Thursday's after hours.
  const twoDays = savedDay("night-2026-10-23-0600", "aapl")
  const lost = { ...twoDays, points: twoDays.points.filter(p => p.t < at("2026-10-23", "04:30") || p.t >= at("2026-10-23", "05:30")) }
  const asked0600 = fixture("moments/night-2026-10-23-0600/robinhood-day.json").results.map(r => r.symbol)
  const friday23 = M.dayChart(lost, traded("night-2026-10-23-0600", asked0600).AAPL, calendars).day.points
    .filter(p => p.t >= at("2026-10-23", "04:30") && p.t < at("2026-10-23", "05:30"))
  expect([friday23.length, friday23.every(p => p.s === "pre")]).toEqual([11, true])
  // Robinhood's trades stop where Yahoo's own of the coming morning begin: each of Friday's 23 slots once.
  const morning = M.dayChart(twoDays, traded("night-2026-10-23-0600", asked0600).AAPL, calendars).day.points.filter(p => p.t >= at("2026-10-23", "04:00"))
  expect([morning.length, new Set(morning.map(p => p.t)).size]).toEqual([23, 23])
})

// The 1D charts of a saved moment as the view builds them (`Chart.viewChart`),
// each listing routed by Robinhood's trades for it: by the symbols `names`
// (file names) stand for.
const SYMBOLS = { nvda: "NVDA", aapl: "AAPL", jnj: "JNJ", wren: "WREN", gspc: "^GSPC" }
const chartsAt = (set, names) => {
  const asked = fixture(`moments/${set}/robinhood-day.json`).results.map(r => r.symbol)
  const nights = {}
  const trades = traded(set, asked)
  for (const s of asked) nights[s] = { status: "ok", ...trades[s] }
  const quotes = {}
  for (const n of names) quotes[SYMBOLS[n]] = M.parseChart(fixture(`moments/${set}/${n}.json`), cents)
  return names.map(n => ({ quote: quotes[SYMBOLS[n]], ...M.viewChart(SYMBOLS[n], "1D", quotes, {}, {}, nights, calendars) }))
}
// The New York date of a day's regular session.
const sessionDate = q => M.dateStringOf(M.localDate(q.session.regular.start, US))

test("until the next open a listing that trades at night shows the day that closed with its night and pre-market joined; one that doesn't with its pre-market; an index its last session", () => {
  // Friday 23 October at 01:00 and 02:30: every headline is Thursday's
  // close and move. NVDA, AAPL and JNJ (a thin night) have traded since
  // Thursday's 20:00: their charts are Thursday's, the night so far joined
  // at its end and bright, dashed at Thursday's close, Thursday before its
  // bell faint. WREN, with no night trade in Robinhood's answer, and the
  // S&P 500 draw Thursday too, dashed at Wednesday's close, with no night.
  // A scrub anywhere says where the price stands against the close it
  // counts from.
  for (const set of ["night-2026-10-23-0100", "night-2026-10-23-0230"]) {
    const charts = chartsAt(set, ["nvda", "aapl", "jnj", "wren", "gspc"])
    const [nvda, aapl, jnj, wren, gspc] = charts
    for (const { quote, day, symbol } of [nvda, aapl, jnj]) {
      const where = `${set} ${symbol}`
      expect([where, sessionDate(day), sessionDate(quote), day.litFrom >= at("2026-10-22", "20:00"), day.points.at(-1).s, M.dayBase(day)])
        .toEqual([where, "2026-10-22", "2026-10-22", true, "overnight", quote.prevClose])
      expect(againstDashedLine(day, where)).toBe(`${where} all against ${M.money(quote.prevClose)} then ${M.money(quote.price)}`)
    }
    for (const { quote, day, symbol } of [wren, gspc]) {
      const where = `${set} ${symbol}`
      expect([where, sessionDate(day)]).toEqual([where, "2026-10-22"])
      expect(againstDashedLine(day, where)).toBe(`${where} all against ${M.money(quote.prevClose)}`)
    }
    expect(M.rowModel(nvda.quote, 0, "pct").changeText).toBe("\u22124.40%")
    if (set.endsWith("0230")) {
      // Pointing at 02:25, the newest trade: each reads what is on top at
      // rest, from Thursday's close. NVDA, down 4.40% on Thursday, has
      // risen since its close: a bull, and Thursday's fall under the price.
      const read = c => { const r = M.rowModel(c.day, at("2026-10-23", "02:25"), "pct"); return [r.priceText, r.changeText, M.animalKind(r)] }
      const top = c => { const r = M.rowModel(c.quote, 0, "pct", M.newestTrade(c.quote, c.latest, calendars, c.day)); return [r.priceText, r.changeText, M.animalKind(r)] }
      expect([nvda, aapl, jnj].map(read)).toEqual([nvda, aapl, jnj].map(top))
      expect(read(nvda)).toEqual(["214.37", "+1.02%", "bull"])
      const newest = M.newestTrade(nvda.quote, nvda.latest, calendars, nvda.day)
      const lines = M.heroLines(nvda.quote, M.rowModel(nvda.quote, 0, "pct", newest), nvda.latest, at("2026-10-23", "02:30"), nvda.day, calendars, "pct", false)
      expect([lines.close.label, lines.close.changeText, lines.caption.label]).toEqual(["THU CLOSE", "\u22124.40%", "OVERNIGHT"])
    }
  }
  // 06:00, a two-day answer holding Thursday and Friday's pre-market: still
  // Thursday's charts, from its 04:00, with the night and then the
  // pre-market joined, bright, the dot on its newest trade, dashed at
  // Wednesday's close until Thursday's bell and at Thursday's after it.
  // WREN, with no night trade, has no trade since 04:00: Thursday alone.
  // The headline is still Thursday's close and move, and the index's chart
  // still Thursday's.
  const [nvda, aapl, jnj, wren, gspc] = chartsAt("night-2026-10-23-0600", ["nvda", "aapl", "jnj", "wren", "gspc"])
  for (const { quote, day, symbol } of [nvda, aapl, jnj]) {
    const geometry = M.chartGeometry(day)
    expect([symbol, sessionDate(day), sessionDate(quote), M.dayBase(day)]).toEqual([symbol, "2026-10-22", "2026-10-22", quote.prevClose])
    expect([symbol, M.newestPoint(geometry)]).toEqual([symbol, geometry.points.at(-1)])
    expect(againstDashedLine(day, symbol)).toBe(`${symbol} all against ${M.money(quote.prevClose)} then ${M.money(quote.price)}`)
    expect([symbol, M.chartSpan(day).start, day.points[0].s, day.points.at(-1).s]).toEqual([symbol, at("2026-10-22", "04:00"), "pre", "pre"])
  }
  expect([sessionDate(wren.day), wren.quote.points.at(-1).t < at("2026-10-23", "04:00")]).toEqual(["2026-10-22", true])
  const top = M.rowModel(aapl.quote, 0, "pct", M.newestTrade(aapl.quote, aapl.latest, calendars, aapl.day))
  expect(M.rowModel(aapl.day, aapl.latest.t, "pct").changeText).toBe(top.changeText)
  // A row following a scrub into the pre-market its quote holds reads the
  // hero's move, from Thursday's close, not Wednesday's.
  const fiveAm = nvda.quote.points.find(p => p.t >= at("2026-10-23", "05:00")).t
  expect(M.rowModel(nvda.quote, fiveAm, "pct").changeText).toBe(M.rowModel(nvda.day, fiveAm, "pct").changeText)
  // WREN, with no pre-market trade, is still on Thursday: a row of it at
  // that moment reads its last trade against its own chart's dashed line.
  expect(M.rowModel(wren.quote, fiveAm, "pct").changeText).toBe(M.rowModel(wren.day, wren.day.points.at(-1).t, "pct").changeText)
  expect(M.rowModel(nvda.quote, 0, "pct").changeText).toBe("\u22124.40%")
  expect(sessionDate(gspc.day)).toBe("2026-10-22")
})

test("at the open the chart holds the last session, with the new one's first trades at its end, until the new one has three bars, in New York counted from 04:00, as abroad, or a trade an hour past the open", () => {
  // Friday 09:31, from answers Stonks no longer asks for one day at the
  // open: AAPL's chart is Friday's, the S&P 500's Friday's session.
  for (const { day, symbol } of chartsAt("night-2026-10-23-0931", ["aapl", "gspc"]))
    expect([symbol, sessionDate(day)]).toEqual([symbol, "2026-10-23"])
  // Nebius at 09:35 on Monday 26 October, its pre-market well past three
  // bars: Monday's chart from 04:00 from the open, dashed at Friday's
  // close, which every trade counts from, whether it traded at night or
  // not, and asked for one day once it trades.
  const nbisAt = (set, at) => M.carryClose(savedDay("watch-2026-10-25-1000", "nbis"),
    M.parseChart(joined(fixture("moments/watch-2026-10-25-1000/nbis.json"), fixture(`moments/${set}/nbis.json`)), cents), calendars, at)
  const nbisNight = set => ({ status: "ok", ...traded(set, fixture(`moments/${set}/robinhood-day.json`).results.map(r => r.symbol)).NBIS })
  const nights = (set, atNight) => atNight ? { NBIS: nbisNight(set) } : noNight(["NBIS"])
  const nbisDay = (set, at, atNight) => M.viewChart("NBIS", "1D", { NBIS: nbisAt(set, at) }, {}, {}, nights(set, atNight), calendars, at).day
  const nineThirtyFive = at("2026-10-26", "09:35")
  const carried = nbisAt("watch-2026-10-26-0935", nineThirtyFive)
  expect(M.twoDays(carried, nineThirtyFive, calendars)).toBe(false)
  const fridayClose = savedDay("watch-2026-10-25-1000", "nbis").price
  for (const atNight of [true, false]) {
    const day = nbisDay("watch-2026-10-26-0935", nineThirtyFive, atNight)
    expect([atNight, sessionDate(day), M.chartSpan(day).start, M.chartSpan(day).end, M.pointSession(day, day.points[0]), M.pointSession(day, day.points.at(-1))])
      .toEqual([atNight, "2026-10-26", at("2026-10-26", "04:00"), at("2026-10-26", "16:00"), "pre", "reg"])
    expect([atNight, M.dayBase(day), M.nightBell(day)]).toEqual([atNight, fridayClose, null])
    // A scrub of any trade on the chart, the pre-market's too, reads it on
    // the panel and on the row, which reads its own line, against Friday's
    // close.
    const rowLine = M.lineDay("NBIS", carried, nights("watch-2026-10-26-0935", atNight), calendars, nineThirtyFive)
    for (const { t } of day.points) {
      const scrubbed = M.rowModel(day, t, "pct")
      const row = M.listRow(carried, "pct", null, rowLine, t)
      expect([atNight, t, scrubbed.priceText, scrubbed.changeText, scrubbed.close]).toEqual([atNight, t, row.priceText, row.changeText, fridayClose])
    }
    // Since the open, a moment of the pre-market has no move: the open came
    // after it. One of the session counts from the open.
    const pre = day.points.find(p => p.t < at("2026-10-26", "09:30")).t
    expect([atNight, M.rowModel(day, pre, "open").changeLine, M.rowModel(day, day.points.at(-1).t, "open").changeLine.endsWith(" open")])
      .toEqual([atNight, "\u2014", true])
  }
  // Berkshire's A shares at 09:35, no pre-market trade: Monday's first
  // bars alone would draw a spike, so the chart holds Friday from its
  // 09:30, with Monday's first trades at its end, asked for two days
  // meanwhile, dashed at Thursday's close until Friday's bell and at
  // Friday's after it, which they count from.
  const brkAt = set => M.carryClose(savedDay("watch-2026-10-25-1000", "brk-a"),
    M.parseChart(joined(fixture("moments/watch-2026-10-25-1000/brk-a.json"), fixture(`moments/${set}/brk-a.json`)), cents), calendars, nineThirtyFive)
  const brk = brkAt("watch-2026-10-26-0935")
  const brkDay = M.viewChart("BRK-A", "1D", { "BRK-A": brk }, {}, {}, noNight(["BRK-A"]), calendars, nineThirtyFive).day
  expect([M.twoDays(brk, nineThirtyFive, calendars), sessionDate(brkDay), M.chartSpan(brkDay).start, brkDay.points.at(-1).t >= at("2026-10-26", "09:30"), M.nightBell(brkDay)])
    .toEqual([true, "2026-10-23", at("2026-10-23", "09:30"), true, at("2026-10-23", "16:00")])
  // The figures under the chart are the held day's, Friday's, and Yahoo
  // gives only Monday's volume, so none.
  const line = M.dayLine(brk, M.exchangeDay(brk, nineThirtyFive), brkDay)
  expect([line.title, line.facts[1].value]).toEqual(["FRI", ""])
  // Since the open on a held day, scrubbing yesterday's after-hours, the
  // night, or today's pre-market must not measure against today's future open;
  // only a trade at or after today's open does.
  const heldNight = M.heldDay({ ...brk, dayOpen: 750000 }, null, true)
  const heldOpenDay = M.dayChart(heldNight, {
    bars: [
      { t: at("2026-10-23", "18:00"), p: 741000, s: "post" },
      { t: at("2026-10-25", "22:00"), p: 742000, s: "overnight" },
      { t: at("2026-10-26", "07:00"), p: 743000, s: "pre" }
    ],
    through: at("2026-10-26", "07:00")
  }, calendars, nineThirtyFive).day
  const monToday = M.exchangeDay(heldOpenDay, nineThirtyFive)
  for (const t of [at("2026-10-23", "18:00"), at("2026-10-25", "22:00"), at("2026-10-26", "07:00")]) {
    expect([t, M.rowModel(heldOpenDay, t, "open").changeLine, M.scrubLegend(heldOpenDay, t, monToday, calendars, "open").startsWith("OPEN ")])
      .toEqual([t, "\u2014", false])
  }
  const monOpenTrade = heldOpenDay.points.find(p => p.t >= at("2026-10-26", "09:30")).t
  expect([M.rowModel(heldOpenDay, monOpenTrade, "open").changeLine.endsWith(" open"), M.scrubLegend(heldOpenDay, monOpenTrade, monToday, calendars, "open")])
    .toEqual([true, "OPEN 750,000"])
  // Robinhood's first three bars of Monday end the hold as Yahoo's would:
  // with Friday's quote cached the chart is Monday's, and it stays Monday's
  // when Yahoo's two-day answer comes.
  const noonNight = nbisNight("watch-2026-10-26-1200")
  const threeBars = { ...noonNight, bars: noonNight.bars.filter(b => b.t <= at("2026-10-26", "09:40")), through: at("2026-10-26", "09:40") }
  const threeDay = quote => M.viewChart("NBIS", "1D", { NBIS: quote }, {}, {}, { NBIS: threeBars }, calendars, at("2026-10-26", "09:45")).day
  expect([sessionDate(threeDay(savedDay("watch-2026-10-25-1000", "nbis"))), sessionDate(threeDay(carried))]).toEqual(["2026-10-26", "2026-10-26"])
  const noon = nbisDay("watch-2026-10-26-1200", at("2026-10-26", "12:00"), true)
  expect([sessionDate(noon), M.chartSpan(noon).start]).toEqual(["2026-10-26", at("2026-10-26", "04:00")])
  // London before its session opens, its answer still the last session's:
  // the chart, the headline and its day are that session's.
  const london = M.parseChart(fixture("shel-l-day.json"), cents)
  const view = M.viewChart("SHEL.L", "1D", { "SHEL.L": london }, {}, {}, {}, {}, calendars)
  const LSE = calendars.calendars.LSE
  expect(M.dateStringOf(M.localDate(view.day.session.regular.start, LSE))).toBe(M.dateStringOf(M.localDate(london.marketTime, LSE)))
  expect(view.day.points.every(p => p.t < view.day.session.regular.end + 600)).toBe(true)
  // A listing with fewer than three bars an hour after its open trades too
  // seldom to wait for: once a trade comes past that hour, its chart is the
  // new day, though a two-day answer comes, as one asked in a batch with a
  // US stock in its pre-market. SHEL.L's of 3 November, thinned to a bar at
  // 08:00 and one more, at 08:20 or at 09:10.
  const lse = clock => M.epochAt(LSE, "2026-11-03", clock)
  const thinTo = clocks => {
    const answer = structuredClone(fixture("moments/london-2026-11-03-0330/2d/shel.l.json"))
    const r = answer.chart.result[0], q = r.indicators.quote[0]
    const keep = r.timestamp.map(t => t < lse("08:00") || t === lse("08:00"))
    r.timestamp = r.timestamp.filter((_, i) => keep[i]).concat(clocks.map(lse))
    for (const k of Object.keys(q)) q[k] = q[k].filter((_, i) => keep[i]).concat(clocks.map(() => k === "volume" ? 100 : 3915))
    r.meta.regularMarketTime = lse(clocks.at(-1))
    const quote = M.carryClose(null, M.parseChart(answer, cents, lse("10:00")), calendars, lse("10:00"))
    return M.viewChart("SHEL.L", "1D", { "SHEL.L": quote }, {}, {}, {}, calendars, lse("10:00")).day
  }
  expect([!!thinTo(["08:20"]).held, !!thinTo(["09:10"]).held]).toEqual([true, false])
  // Tokyo at Sunday 20:05 New York, Monday 09:05 there: Yahoo's day answer
  // has turned to Monday and holds no bar yet, so a chart of it alone is
  // empty. Asked for two days until Monday has a bar (`twoDays`), the
  // answer holds Friday's day and Monday's periods, and the chart stays
  // Friday's. By 20:20 Monday's first bars are in: Monday's day, from them.
  const tokyo = set => fixture(`moments/${set}/7203.t.json`)
  const sunday = at("2026-10-25", "20:05")
  const turned = M.parseChart(tokyo("watch-2026-10-25-2005"), cents)
  expect([turned.points.length, M.twoDays(turned, sunday, calendars)]).toEqual([0, true])
  const both = later => M.parseChart(joined(tokyo("watch-2026-10-25-1950"), tokyo(later)), cents)
  const tokyoDate = q => M.dateStringOf(M.localDate(q.session.regular.start, JPX))
  const tokyoDay = q => M.viewChart("7203.T", "1D", { "7203.T": q }, {}, {}, {}, {}, calendars).day
  const friday = tokyoDay(both("watch-2026-10-25-2005"))
  expect([tokyoDate(friday), friday.points.length]).toEqual(["2026-10-23", 66])
  // By 20:20 Monday's first two bars are in, which alone, scaled to the
  // chart's height, draw a line from top to bottom: the chart holds Friday,
  // with Monday's trades joined after it, until Monday has three bars.
  const monday = tokyoDay(both("watch-2026-10-25-2020"))
  expect([tokyoDate(monday), monday.points.length]).toEqual(["2026-10-23", 68])
  // Toyota at Tokyo's open on Monday 2 November, from 08:55 to 09:21 there
  // (Sunday 18:55 to 19:21 New York), each answer as Stonks asks for it:
  // one day before the open, two from the open until Monday has three bars,
  // then one; the rows' spark answers beside the charts.
  // Friday closed at 3,070, −0.23% from Thursday's 3,077. Until Monday's
  // first bar the row reads Friday's move, never 0.00% (the two-day answer
  // holding Friday alone gives Friday's own close as its previous close).
  // Once trades land, Monday's move counts from Friday's 3,070, though for
  // six minutes Yahoo's answers still count from Thursday's: the close
  // Stonks held, carried (`carryClose`).
  const open = (time, file) => M.parseChart(fixture(`moments/tokyo-2026-11-01-${time}/${file}`), cents)
  const spark = (time, file) => M.parseChart({ chart: { result: [fixture(`moments/tokyo-2026-11-01-${time}/spark/${file}`).spark.result[0].response[0]] } }, cents)
  const asks = []
  const sinceOpen = []
  let held = null
  const read = (label, quote, now) => {
    held = M.carryClose(held, quote, calendars, now)
    const row = M.rowModel(held, 0, "pct")
    asks.push(`${label} ${row.priceText} ${row.changeText}`)
  }
  const nyAt = time => at("2026-11-01", time.slice(0, 2) + ":" + time.slice(2))
  for (const time of ["1855", "1903", "1910", "1915", "1920", "1921"]) {
    const two = M.twoDays(held, nyAt(time), calendars)
    const file = (two ? "2d/" : "") + "7203.t.json"
    read(time, open(time, file), nyAt(time))
    // A row's spark answer takes its open from the chart's verdict.
    const row = M.sparkQuote(fixture(`moments/tokyo-2026-11-01-${time}/spark/${file}`).spark.result[0].response[0], held.verdict, cents).quote
    sinceOpen.push(`${time} ${M.rowModel(held, 0, "open").changeText}`, `${time} row ${M.rowModel(M.carryClose(held, row, calendars, nyAt(time)), 0, "open").changeText}`)
    read(time + " row", spark(time, file), nyAt(time))
  }
  expect(asks).toEqual(["1855 3,070.00 \u22120.23%", "1855 row 3,070.00 \u22120.23%",
    "1903 3,070.00 \u22120.23%", "1903 row 3,070.00 \u22120.23%", "1910 3,070.00 \u22120.23%", "1910 row 3,070.00 \u22120.23%",
    "1915 3,077.00 +0.23%", "1915 row 3,072.00 +0.07%", "1920 3,051.00 \u22120.62%", "1920 row 3,052.00 \u22120.59%",
    "1921 3,054.00 \u22120.52%", "1921 row 3,054.00 \u22120.52%"])
  // Since the open, Friday's move from Friday's open until Monday's first
  // bar. At 09:15 Monday's only bar is 09:00:03's: Yahoo's echo of its
  // quote, one price and no shares, off the five-minute grid. Its price is
  // not the day's open, which Yahoo's 09:00 bar gives at 09:20: 3,090, where
  // the echo held 3,077. So the move since the open is left out until then.
  expect(sinceOpen).toEqual(["1855 \u22121.19%", "1855 row \u22121.19%", "1903 \u22121.19%", "1903 row \u22121.19%",
    "1910 \u22121.19%", "1910 row \u22121.19%", "1915 \u2014", "1915 row \u2014", "1920 \u22121.26%", "1920 row \u22121.23%",
    "1921 \u22121.17%", "1921 row \u22121.17%"])
  // Pointed at on the 1D chart, which holds Friday through those minutes,
  // Monday's newest trade reads since Monday's open, as at rest, and a
  // moment of Friday since Friday's, as before the open.
  const heldAt1920 = M.carryClose(open("1855", "7203.t.json"), open("1920", "2d/7203.t.json"), calendars, nyAt("1920"))
  const heldChart = M.viewChart("7203.T", "1D", { "7203.T": heldAt1920 }, {}, {}, {}, {}, calendars).day
  const sinceOpenAt = t => `${M.rowModel(heldChart, t, "open").changeText} ${M.scrubLegend(heldChart, t, M.exchangeDay(heldChart, nyAt("1920")), calendars, "open", null)}`
  expect([M.rowModel(heldAt1920, 0, "open").changeText, sinceOpenAt(heldAt1920.points.at(-1).t), sinceOpenAt(Date.UTC(2026, 9, 30, 3, 30) / 1000)])
    .toEqual(["\u22121.26%", "\u22121.26% OPEN 3,090.00", "\u22121.51% OPEN 3,107.00"])
  // A shell started in those minutes holds no close of Friday's, and no
  // field of Yahoo's answers names it at every open: Tokyo's two-day answer
  // counted from Friday's close, London's below from the close before its
  // first day. So it leaves the move out until the trades are ten minutes
  // past the first, by when Yahoo had caught up: Yahoo's own figures read
  // 0.00% at 09:15. Its first answer at each minute, and one started at
  // 09:15 through its refreshes, restarted before the last: never −0.88%
  // from Thursday's close at 09:20. The carried close is saved with the quote,
  // so a restart in those minutes keeps it.
  const fresh = (time, file, mode = "pct") => M.rowModel(M.carryClose(null, open(time, file), calendars, nyAt(time)), 0, mode).changeText
  expect(["1915", "1920", "1921"].map(time => fresh(time, "2d/7203.t.json"))).toEqual(["\u2014", "\u2014", "\u2014"])
  expect(["1915", "1920"].map(time => fresh(time, "2d/7203.t.json", "open"))).toEqual(["\u2014", "\u22121.26%"])
  // The line under the price is left out with it, naming no close the shell
  // doesn't hold, and the caption under the dash says the move comes after
  // the day's first trades. The header's animal stays, as the plain bull:
  // no move to cheer or mourn.
  const started1915 = M.carryClose(null, open("1915", "2d/7203.t.json"), calendars, nyAt("1915"))
  expect(M.heroLines(started1915, M.rowModel(started1915, 0, "pct"), null, nyAt("1915"), null, calendars, "pct", false))
    .toEqual({ close: null, caption: { label: "FIRST TRADES · MOVE SOON", changeText: "", tone: "flat" }, move: "\u2014" })
  expect(M.headerAnimal(M.rowModel(started1915, 0, "pct"))).toBe("plain")
  let started = null
  const startedRows = []
  for (const time of ["1915", "1920", "1921"]) {
    const two = M.twoDays(started, nyAt(time), calendars)
    if (time === "1921") started = JSON.parse(JSON.stringify(started))
    started = M.carryClose(started, open(time, (two ? "2d/" : "") + "7203.t.json"), calendars, nyAt(time))
    startedRows.push(`${time} ${two ? "2d" : "1d"} ${M.rowModel(started, 0, "pct").changeText}`)
  }
  expect(startedRows).toEqual(["1915 2d \u2014", "1920 2d \u2014", "1921 2d \u2014"])
  const restarted = M.carryClose(JSON.parse(JSON.stringify(M.carryClose(null, open("1910", "2d/7203.t.json"), calendars, nyAt("1910")))), open("1920", "7203.t.json"), calendars, nyAt("1920"))
  expect(M.rowModel(restarted, 0, "pct").changeText).toBe("\u22120.65%")
  // A one-day answer of Monday before its first trade still reads Friday's move.
  expect(M.rowModel(M.carryClose(open("1855", "7203.t.json"), open("1903", "7203.t.json"), calendars, nyAt("1903")), 0, "pct").changeText).toBe("\u22120.23%")
  // An index or a coin keeps Yahoo's previous close, as a US stock does,
  // with a close held or none: NBIS at 09:35, five minutes into its day.
  const kept = (previous, kind) => M.carryClose(previous, { ...open("1920", "7203.t.json"), ...kind }, calendars, nyAt("1920")).prevClose
  expect([kept(open("1855", "7203.t.json"), { instrumentType: "INDEX" }), kept(open("1855", "7203.t.json"), { crypto: true }),
    kept(null, { instrumentType: "INDEX" }), kept(null, { crypto: true })]).toEqual([3077, 3077, 3077, 3077])
  const nbis = savedDay("watch-2026-10-26-0935", "nbis")
  expect(M.rowModel(M.carryClose(null, nbis, calendars, at("2026-10-26", "09:35")), 0, "pct").changeText).toBe(M.rowModel(nbis, 0, "pct").changeText)
  // A stock abroad that trades a few times a day, made from Toyota's saved
  // answer at 09:20 by keeping its first trades alone: the 09:00 bar, then
  // one trade at 09:04:30 and none after. No saved answer is of such a
  // stock in its first minutes. A Stonks started at 09:20, or one holding
  // the close of 23 October, from before a day the stock didn't trade,
  // holds no close of the session before. At 09:20 Yahoo still counts
  // from Thursday's 3,077, so the move is left out. At 10:30 Yahoo's
  // trades are long past the first, though the stock's are not, and its
  // answer counts from Friday's 3,070, as its 09:21 answer did: −0.65%.
  const thin = previousClose => {
    const answer = structuredClone(fixture("moments/tokyo-2026-11-01-1920/7203.t.json"))
    const result = answer.chart.result[0]
    const kept = result.timestamp.length - 1
    result.timestamp = result.timestamp.slice(0, kept)
    for (const key of Object.keys(result.indicators.quote[0])) result.indicators.quote[0][key] = result.indicators.quote[0][key].slice(0, kept)
    Object.assign(result.meta, { regularMarketTime: result.timestamp[0] + 270, regularMarketPrice: 3050 }, previousClose ? { previousClose, chartPreviousClose: previousClose } : {})
    return M.parseChart(answer, cents)
  }
  const october = M.parseChart(fixture("7203-t-2026-10-23-day.json"), cents)
  const thinRow = (previous, quote, time) => M.rowModel(M.carryClose(previous, quote, calendars, nyAt(time)), 0, "pct").changeText
  expect([thinRow(null, thin(), "1920"), thinRow(october, thin(), "1920"), thinRow(null, thin(3070), "2030"), thinRow(october, thin(3070), "2030")])
    .toEqual(["\u2014", "\u2014", "\u22120.65%", "\u22120.65%"])
  // Shell at London's open on Tuesday 3 November, 07:55 to 08:30 there
  // (02:55 to 03:30 New York), each answer as Stonks asks for it: Monday's
  // move from Friday's 4,036.50 until Tuesday's first bar, then Tuesday's
  // from Monday's 3,921. Yahoo had caught up by the first bars Stonks saw.
  // A shell started at 08:20 leaves the move out, and one started at 08:30,
  // its trades 14 minutes past the first, shows it.
  const answerAt = (place, time, file) => M.parseChart(fixture(`moments/${place}-2026-11-03-${time}/${file}`), cents, nyOn3(time))
  const nyOn3 = time => at("2026-11-03", time.slice(0, 2) + ":" + time.slice(2))
  const opening = (place, symbol, times, mode = "pct", cals = calendars) => {
    let held = null
    return times.map(time => {
      const two = M.twoDays(held, nyOn3(time), cals)
      held = M.carryClose(held, answerAt(place, time, (two ? "2d/" : "") + symbol + ".json"), cals, nyOn3(time))
      const row = M.rowModel(held, 0, mode)
      return `${time} ${row.priceText} ${row.changeText}`
    })
  }
  const startedAt = (place, symbol, time, mode = "pct") => M.rowModel(M.carryClose(null, answerAt(place, time, `2d/${symbol}.json`), calendars, nyOn3(time)), 0, mode).changeText
  expect(opening("london", "shel.l", ["0255", "0303", "0310", "0320", "0330"])).toEqual(["0255 3,921.00 \u22122.86%",
    "0303 3,921.00 \u22122.86%", "0310 3,921.00 \u22122.86%", "0320 3,906.50 \u22120.37%", "0330 3,913.00 \u22120.20%"])
  expect([startedAt("london", "shel.l", "0320"), startedAt("london", "shel.l", "0330")]).toEqual(["\u2014", "\u22120.20%"])
  // While it's left out, the caption and the plain bull, as at Tokyo's; then
  // the day's move and its animal.
  const waiting = (place, symbol, time) => {
    const quote = M.carryClose(null, answerAt(place, time, `2d/${symbol}.json`), calendars, nyOn3(time))
    const row = M.rowModel(quote, 0, "pct")
    return [time, M.heroLines(quote, row, null, nyOn3(time), null, calendars, "pct", false).caption.label, M.headerAnimal(row)]
  }
  expect([waiting("london", "shel.l", "0320"), waiting("london", "shel.l", "0330")])
    .toEqual([["0320", "FIRST TRADES · MOVE SOON", "plain"], ["0330", "TODAY", "bear"]])
  // BHP at Sydney's open on Wednesday 4 November, 09:55 to 10:30 there
  // (Tuesday 17:55 to 18:30 New York): Tuesday's move from Monday's 56.74,
  // then Wednesday's from Tuesday's 56.42, the close of 16:10, two minutes
  // before Yahoo's day ended, held from the answers before the open. A
  // shell started at 10:20 holds no close, and leaves the move out, as at
  // London's open.
  expect(opening("sydney", "bhp.ax", ["1755", "1803", "1810", "1820", "1830"])).toEqual(["1755 56.42 \u22120.56%",
    "1803 56.42 \u22120.56%", "1810 56.42 \u22120.56%", "1820 55.78 \u22121.13%", "1830 55.75 \u22121.20%"])
  expect([startedAt("sydney", "bhp.ax", "1820"), startedAt("sydney", "bhp.ax", "1830")]).toEqual(["\u2014", "\u22121.20%"])
  // At 10:20 there the two-day answer's only bar of Wednesday is Yahoo's
  // echo of its quote at 10:00:03, 55.78, inside the day's range. The day
  // opened at 55.905, Yahoo's 10:00 bar says at 10:30: since the open is
  // left out until then, with a close held or none.
  expect(opening("sydney", "bhp.ax", ["1755", "1803", "1810", "1820", "1830"], "open")).toEqual(["1755 56.42 \u22121.35%",
    "1803 56.42 \u22121.35%", "1810 56.42 \u22121.35%", "1820 55.78 \u2014", "1830 55.75 \u22120.29%"])
  expect([startedAt("sydney", "bhp.ax", "1820", "open"), startedAt("sydney", "bhp.ax", "1830", "open")]).toEqual(["\u2014", "\u22120.29%"])
  // Toyota at Tokyo's open on Wednesday 4 November, 08:55 to 09:20 there
  // (Tuesday 18:55 to 19:20 New York), after Tuesday's holiday: Monday's
  // move from Friday's 3,070 until Wednesday's first trade. At 09:15
  // Yahoo's answer had the quote's time in Wednesday but Monday's close,
  // 3,051, as the price and Friday's as the close before it, while
  // Wednesday's day had traded 3,030 to 3,040: Monday's quote restated, so
  // the move and the open are left out, never 0.00%. By 09:20 its two-day
  // answer, asked while Wednesday had no bar, counted from Monday's close.
  // A shell started at either leaves the move out. On Monday 2 November the
  // quote's first price, 3,077, was off Friday's close, inside its day's
  // range, and between the spark answers' 3,083 and 3,072 that minute.
  const tokyoTimes = ["1855", "1903", "1910", "1915", "1920"]
  expect(opening("tokyo", "7203.t", tokyoTimes)).toEqual(["1855 3,051.00 \u22120.62%",
    "1903 3,051.00 \u22120.62%", "1910 3,051.00 \u22120.62%", "1915 3,051.00 \u2014", "1920 3,048.00 \u22120.10%"])
  expect(opening("tokyo", "7203.t", tokyoTimes, "open")).toEqual(["1855 3,051.00 \u22121.26%",
    "1903 3,051.00 \u22121.26%", "1910 3,051.00 \u22121.26%", "1915 3,051.00 \u2014", "1920 3,048.00 \u2014"])
  expect([startedAt("tokyo", "7203.t", "1915"), startedAt("tokyo", "7203.t", "1920")]).toEqual(["\u2014", "\u2014"])
  // An answer that came just after Monday's close, while Yahoo's quote,
  // 15 minutes late, still held a trade of 15:15, holds no close: at 09:15
  // Wednesday, Yahoo counting from Friday's, the move is left out, never
  // counted from that trade.
  const late = structuredClone(fixture("moments/tokyo-2026-11-03-1855/7203.t.json"))
  Object.assign(late.chart.result[0].meta, { regularMarketTime: M.epochAt(JPX, "2026-11-02", "15:15"), regularMarketPrice: 3060 })
  const lateMonday = M.parseChart(late, cents, M.epochAt(JPX, "2026-11-02", "15:31"))
  const lateFile = (M.twoDays(lateMonday, nyOn3("1915"), calendars) ? "2d/" : "") + "7203.t.json"
  expect(M.rowModel(M.carryClose(lateMonday, answerAt("tokyo", "1915", lateFile), calendars, nyOn3("1915")), 0, "pct").changeText).toBe("\u2014")
  // The 1D chart in those minutes, each answer as Stonks asks for it: the
  // last session as drawn before the open, its dashed line and all, with the
  // new one's first trades joined after it, the dot at the newest, until the
  // new one has three bars. One or two alone, scaled to the chart's height,
  // drew a dot, a line from top to bottom, or, from BHP's close above, a
  // crash. Once the new one trades, the dashed line is the close the move
  // counts from, as at night, where that is known. A shell started in those
  // minutes drew no dashed line before the open, and knows no close before
  // the last session.
  const charted = (place, symbol, times, started = false) => {
    let held = null
    return times.map(time => {
      held = M.carryClose(started ? null : held, answerAt(place, time, (started || M.twoDays(held, nyOn3(time), calendars) ? "2d/" : "") + symbol + ".json"),
        calendars, nyOn3(time))
      const day = M.viewChart(held.symbol, "1D", { [held.symbol]: held }, {}, {}, {}, {}, calendars).day
      const weekday = M.WEEKDAYS[M.localClock(day.session.regular.start, day.gmtoffset).weekday]
      const money = p => M.money(p, day.priceDigits) || "\u2014"
      const step = M.chartGeometry(day, calendars).aside ? money(M.regularClose(day)) : "\u2014"
      return `${time} ${weekday} ${money(M.dayBase(day))} ${step} ${money(day.points.at(-1).p)}`
    })
  }
  expect(charted("tokyo", "7203.t", ["1910", "1915", "1920"]))
    .toEqual(["1910 Mon 3,070.00 \u2014 3,051.00", "1915 Mon 3,070.00 \u2014 3,051.00", "1920 Mon 3,070.00 3,051.00 3,048.00"])
  expect(charted("london", "shel.l", ["0310", "0320", "0330"]))
    .toEqual(["0310 Mon 4,036.50 \u2014 3,921.00", "0320 Mon 4,036.50 3,921.00 3,906.50", "0330 Tue 3,921.00 \u2014 3,913.00"])
  expect(charted("sydney", "bhp.ax", ["1810", "1820", "1830"]))
    .toEqual(["1810 Tue 56.74 \u2014 56.42", "1820 Tue 56.74 56.42 55.78", "1830 Tue 56.74 56.42 55.74"])
  // Started at 10:20, before Yahoo has caught up, as at Tokyo's open: the
  // last session's close is left out until it has.
  expect(charted("sydney", "bhp.ax", ["1820", "1830"], true)).toEqual(["1820 Tue \u2014 \u2014 55.78", "1830 Tue \u2014 56.42 55.74"])
  expect(charted("tokyo", "7203.t", ["1915"], true)).toEqual(["1915 Mon \u2014 \u2014 3,051.00"])
  // With no calendar for Tokyo, the close held, Monday's, is from before a
  // weekday with no session seen, and at 09:15 Yahoo still counts from the
  // close before it: the move is left out, never −0.62% from Friday's close.
  const noTokyo = { ...calendars, calendars: Object.fromEntries(Object.entries(calendars.calendars).filter(([id]) => id !== "JPX")) }
  expect(opening("tokyo", "7203.t", tokyoTimes, "pct", noTokyo)).toEqual(["1855 3,051.00 \u22120.62%",
    "1903 3,051.00 \u22120.62%", "1910 3,051.00 \u22120.62%", "1915 3,051.00 \u2014", "1920 3,048.00 \u22120.10%"])
  // Saudi's exchange trades Sunday to Thursday, 10:00 to 15:00 at UTC+3,
  // with no calendar here. No saved answer is from it, so Toyota's day is
  // moved to Thursday 22 October, closing at 2,856 from 2,900, and to Sunday
  // 25 October at 10:05, priced 2,880. By the weekdays Sunday's open skips
  // Friday, but Yahoo counts from Thursday's close, the one held: the move
  // shows from the first bar. Had Yahoo still counted from Wednesday's, it
  // would be left out.
  const saudiDay = (day, through, price, prevClose) => {
    const json = structuredClone(fixture("7203-t-day.json"))
    const r = json.chart.result[0]
    const start = day + 7 * 3600, end = day + 12 * 3600
    const shift = start - r.meta.currentTradingPeriod.regular.start
    r.timestamp = r.timestamp.map(t => t + shift).filter(t => t <= through)
    for (const k of Object.keys(r.indicators.quote[0])) r.indicators.quote[0][k] = r.indicators.quote[0][k].slice(0, r.timestamp.length)
    const p = { timezone: "AST", gmtoffset: 10800 }
    const periods = { pre: { ...p, start, end: start }, regular: { ...p, start, end }, post: { ...p, start: end, end } }
    Object.assign(r.meta, { symbol: "2222.SR", exchangeName: "SAU", timezone: "AST", exchangeTimezoneName: "Asia/Riyadh", gmtoffset: 10800,
      currency: "SAR", regularMarketPrice: price, regularMarketTime: Math.min(through, end), previousClose: prevClose, chartPreviousClose: prevClose,
      currentTradingPeriod: periods, tradingPeriods: { pre: [[periods.pre]], regular: [[periods.regular]], post: [[periods.post]] } })
    return M.parseChart(json, cents, through)
  }
  const saudiThursday = Date.UTC(2026, 9, 22) / 1000, saudiSunday = Date.UTC(2026, 9, 25) / 1000
  const thursdayClosed = saudiDay(saudiThursday, saudiThursday + 13 * 3600, 2856, 2900)
  const sundayMove = prevClose => {
    const now = saudiSunday + 7 * 3600 + 300
    return M.rowModel(M.carryClose(thursdayClosed, saudiDay(saudiSunday, now, 2880, prevClose), calendars, now), 0, "pct").changeText
  }
  expect([sundayMove(2856), sundayMove(2900)]).toEqual(["+0.84%", "\u2014"])
  // Nor does either know the day's open: the only bars of Wednesday are
  // Yahoo's echoes of its quote, 09:00:03's at Monday's close and 09:05:03's
  // at 3,048, each one price, no shares, off the five-minute grid.
  expect([startedAt("tokyo", "7203.t", "1915", "open"), startedAt("tokyo", "7203.t", "1920", "open")]).toEqual(["\u2014", "\u2014"])
  // Nor its high: an echo is no trade. While the chart holds Monday, the
  // day before, which it draws with the echo at 3,051 joined, the 1D line
  // is Monday's own, its low and high from its bars, named by its day.
  const echo = answerAt("tokyo", "1915", "2d/7203.t.json")
  const echoDay = M.viewChart("7203.T", "1D", { "7203.T": echo }, {}, {}, {}, {}, calendars).day
  const echoLine = M.dayLine(echo, M.exchangeDay(echo, at("2026-11-03", "19:15")), echoDay)
  expect([M.money(echoDay.points.at(-1).p), echoLine.title, echoLine.range.lowText, echoLine.range.highText])
    .toEqual(["3,051.00", "MON", "3,019.00", "3,094.00"])
  // Friday 30 October at 09:26 there, with Friday's first two bars: Friday's
  // move, from Thursday's close, over Thursday's chart, Friday's trades
  // joined after it.
  const after = M.parseChart(fixture("moments/tokyo-2026-10-30-0926/7203.t.json"), cents)
  expect([tokyoDate(tokyoDay(after)), M.rowModel(after, 0, "pct").changeText]).toEqual(["2026-10-29", "+0.71%"])
})

test("a two-day answer is read as the headline's session, with the coming day's pre-market after it", () => {
  // Friday 06:00: Thursday's day and Friday's pre-market to 05:55. The
  // quote is Thursday's, measured from Wednesday's close, and the line
  // under the price is the pre-market's, from Thursday's close.
  const aapl = savedDay("night-2026-10-23-0600", "aapl")
  expect([sessionDate(aapl), aapl.prevClose, M.rowModel(aapl, 0, "pct").changeText]).toEqual(["2026-10-22", 343.99, "+1.23%"])
  const tail = aapl.points.filter(p => p.t >= at("2026-10-23", "04:00"))
  expect([tail.length, tail.every(p => p.s === "pre")]).toEqual([23, true])
  expect(M.extendedStack(aapl, null, at("2026-10-23", "06:00"), null)).toMatchObject({ label: "PRE-MARKET", changeText: "\u22120.49%" })
  // The row's line: Thursday, then the pre-market, the night between taking
  // no room and the line running on across it.
  const row = M.chartGeometry(aapl, calendars)
  const first = aapl.points.indexOf(tail[0])
  expect([row.points[first].brk, row.points[first].x - row.points[first - 1].x < 0.02]).toEqual([false, true])
  // Since the open at rest is "—", as the S&P 500's is: the coming session
  // has no open yet. A scrub of Thursday still reads from Thursday's open.
  // The two-day answer must not bring back Thursday's open.
  expect(M.rowModel(aapl, 0, "open").changeLine).toBe("—")
  expect(M.rowModel(aapl, at("2026-10-22", "12:00"), "open").changeLine).toMatch(/^[+\u2212]\d+\.\d\d% open$/)
  // Without the quote's time, the session is still Thursday's, the last
  // with regular bars, not Friday's unopened one: the chart is not the night
  // alone, its scrub not from Wednesday's close.
  const untimed = fixture("moments/night-2026-10-23-0600/aapl.json")
  delete untimed.chart.result[0].meta.regularMarketTime
  const timeless = M.parseChart(untimed, cents)
  expect([sessionDate(timeless), timeless.points.length, timeless.prevClose]).toEqual(["2026-10-22", aapl.points.length, 343.99])
  // Mid-session, a listing's first answer is asked for two days too: the
  // day is Friday's, from Thursday's close, and Thursday is left out.
  const noon = savedDay("twodays-2026-10-23-1208", "aapl")
  expect([sessionDate(noon), noon.prevClose, noon.next, noon.points[0].t]).toEqual(["2026-10-23", 348.22, null, at("2026-10-23", "04:00")])
})

test("an overnight trade is its own line under the price, measured from the close, with its time", () => {
  const now = at("2026-10-01", "23:00")
  const strip = name => stripAt(dayAt("night", name), now)
  const nest = savedDay("night", "nest")
  const nestDay = dayAt("night", "nest").day
  // NEST traded ten minutes ago. Its time shows and the move keeps its ink.
  expect(strip("nest")).toEqual({ price: "234.27", changeText: "+0.86%", tone: "up", label: "OVERNIGHT", time: "22:50", stale: false })
  expect(stripAt(dayAt("night", "nest"), at("2026-10-01", "22:52")).stale).toBe(false)
  expect(M.money(M.regularClose(nest))).toBe("232.28")
  // The night's trades are the line of the day they open, its newest the
  // 22:50 bar; never the headline, which with no newest price given is
  // Thursday's close, nor Thursday's high, Yahoo's own.
  expect(nestDay.points.at(-1)).toEqual({ t: at("2026-10-01", "22:50"), p: 234.27, s: "overnight" })
  expect(M.dayLine(nest, M.exchangeDay(nest, now)).range.high).toBe(nest.dayHigh)
  expect(M.rowModel(nest, 0, "pct").priceText).toBe("232.28")
  // SILK last traded at 22:20: forty minutes old, it dims too.
  expect(strip("silk")).toMatchObject({ label: "OVERNIGHT", time: "22:20", stale: true })
  // REED has not traded tonight: no overnight line, its after-hours stays.
  expect(strip("reed")).toMatchObject({ label: "AFTER HOURS", time: "" })
  // The 1D row's low and high take in every trade of the day from its
  // night's open, as the 52W row does, though the chart starts at the open:
  // REED's one trade at 21.00, at 23:25 the night before, is
  // the day's low under Yahoo's 21.27, so both rows end at it in the 52-week
  // low's tone. Tonight's trades, joined at the chart's end, are the next
  // day's.
  const reed = dayAt("night", "reed")
  const reedNight = reed.day.trades.filter(p => p.t < reed.quote.session.regular.start && p.s === "overnight")
  expect([M.money(reed.quote.dayLow), M.money(Math.min(...reedNight.map(p => p.p))), reedNight.some(p => p.t < M.chartSpan(reed.day).start)])
    .toEqual(["21.27", "21.00", true])
  const reedDay = M.dayLine(reed.quote, M.exchangeDay(reed.quote, now), reed.day).range
  const reedYear = M.yearLine(reed.quote, null, null, reed.day.trades).range
  expect([M.money(reedDay.low), reedDay.lowTone, M.money(reedYear.low), reedYear.lowTone]).toEqual(["21.00", "down", "21.00", "down"])
  // Sunday 25 October at 23:35: NBIS's night has fallen to 152.15, under
  // Friday's low; the row is still Friday's.
  const nbis = dayAt("watch-2026-10-25-2335", "nbis")
  const sundayNight = nbis.day.points.filter(p => p.t >= nbis.day.tonight)
  const friday = M.dayLine(nbis.quote, M.exchangeDay(nbis.quote, at("2026-10-25", "23:35")), nbis.day)
  expect([friday.title, M.money(friday.range.low), M.money(Math.min(...sundayNight.map(p => p.p)))]).toEqual(["FRI", "155.86", "152.15"])
  // While a scrub reads the night, the header names it.
  expect(marketStatus(nestDay, now, at("2026-10-01", "21:30"), calendars)).toBe("At 21:30 · Overnight")
})

test("no session on Friday or Saturday night, or the night before a holiday", () => {
  const weekend = dayAt("weekend", "nest")
  // Saturday noon: Friday's after-hours is the newest trade.
  expect(stripAt(weekend, at("2026-09-26", "12:00"))).toMatchObject({ label: "AFTER HOURS" })
  expect(M.lastTradeTime(weekend.day)).toBe(at("2026-09-25", "19:55"))
  const night = t => M.nightAt(US, t)
  expect(night(at("2026-09-27", "22:00")).open).toBe(true)
  expect(night(at("2026-09-29", "02:00")).open).toBe(true)
  expect(night(at("2026-09-25", "22:00")).open).toBe(false)
  expect(night(at("2026-09-26", "22:00")).open).toBe(false)
  // Thanksgiving is Thursday 26 November: no session Wednesday night, and
  // Thursday night trades into Friday.
  expect(night(at("2026-11-25", "22:00")).open).toBe(false)
  expect(night(at("2026-11-26", "22:00")).open).toBe(true)
  expect(night(at("2026-10-02", "12:00"))).toBeNull()
})

test("the line under the price: Friday night's is the after-hours, a quiet night keeps its last trade, c makes it an amount, and an index or a coin has none", () => {
  expect(stripAt(dayAt("weekend", "nest"), at("2026-09-25", "22:00")).label).toBe("AFTER HOURS")
  // Twenty minutes on from Thursday 23:00 with nothing newer.
  expect(stripAt(dayAt("night", "nest"), at("2026-10-01", "23:11"))).toMatchObject({ label: "OVERNIGHT", time: "22:50", price: "234.27" })
  // Wednesday 01:00: as an amount, the same sign; since the open, the
  // percent from the close.
  const built = dayAt("2026-10-07-0100", "nest")
  const now = at("2026-10-07", "01:00")
  const line = mode => M.extendedStack(built.quote, built.latest, now, built.day, mode)
  expect(line("abs").changeText).toMatch(/^[+\u2212]\d+\.\d\d$/)
  expect(line("abs").changeText.charAt(0)).toBe(line("pct").changeText.charAt(0))
  expect(line("open").changeText).toBe(line("pct").changeText)
  // With no regular price the night still has its line.
  expect(M.extendedStack({ ...built.quote, price: null, marketTime: null }, built.latest, now, built.day))
    .toMatchObject({ label: "OVERNIGHT", time: "00:50", price: "248.04" })
  // An index and a coin: no overnight line, and an index's day is its session.
  const gspc = savedDay("night", "gspc")
  expect(M.extendedStack(gspc, null, at("2026-10-01", "23:00"))).toBeNull()
  const index = M.chartSpan(M.viewChart("^GSPC", "1D", { "^GSPC": gspc }, {}, {}, {}, {}, calendars).day)
  expect(index.end - index.start).toBeLessThan(8 * 3600)
  expect(M.extendedStack(savedDay("listings-2026-10-07-0100", "btc-usd"), null, now)).toBeNull()
})

test("without night trades, 1D covers the regular session and the extended hours that traded, then joins the next pre-market", () => {
  const notAllDay = (set, file, symbol, received) => {
    const q = M.parseChart(fixture(`moments/${set}/${file}.json`), cents, received)
    return { quote: q, ...M.viewChart(symbol, "1D", { [symbol]: q }, {}, {}, noNight([symbol]), calendars) }
  }
  // BRK-A traded from bell to bell. The 16:00 trade leaves the chart
  // unchanged all evening and into the weekend.
  for (const received of [at("2026-10-23", "19:00"), answeredAt("watch-2026-10-25-1000")]) {
    const brk = notAllDay("watch-2026-10-25-1000", "brk-a", "BRK-A", received)
    const friday = M.chartGeometry(brk.day)
    expect(M.chartSpan(brk.day)).toMatchObject({ start: at("2026-10-23", "09:30"), end: at("2026-10-23", "16:00") })
    expect([friday.points.length, friday.points[0].x, friday.points.at(-1).x, friday.ticks]).toEqual([61, 0, 1, []])
    expect(load("Share.js").words({ ...brk, calendars })).toMatchObject({ start: "09:30", end: "16:00" })
  }
  // Power Solutions traded from the open to 16:56. Both trades sit at the edges.
  const psix = notAllDay("watch-2026-10-27-0350", "psix", "PSIX", answeredAt("watch-2026-10-27-0350")).day
  expect([M.chartSpan(psix).start, M.chartSpan(psix).end, psix.points[0].t]).toEqual([at("2026-10-26", "09:30"), psix.points.at(-1).t, at("2026-10-26", "09:30")])
  expect(Math.abs(psix.points.at(-1).t - at("2026-10-26", "16:56"))).toBeLessThan(60)
  // CVR's last trade at 15:35 leaves the rest of the session empty.
  const cvrFriday = notAllDay("watch-2026-10-25-1000", "cvr", "CVR", answeredAt("watch-2026-10-25-1000")).day
  expect([M.lastTradeTime(cvrFriday), M.chartSpan(cvrFriday).end, M.chartGeometry(cvrFriday).ticks])
    .toEqual([at("2026-10-23", "15:35"), at("2026-10-23", "16:00"), []])
  // Friday 06:00, AAPL read as a listing Robinhood doesn't trade all day:
  // its two-day answer holds Friday's pre-market, so the chart is
  // Thursday's from its 04:00 with the pre-market joined, the night between
  // taking no room, dashed at Wednesday's close until Thursday's bell and
  // at Thursday's after it; its session bright and the pre-market dim, as
  // the hours around a session are. WREN, with no trade since 04:00, keeps
  // Thursday alone (above).
  const aapl = notAllDay("night-2026-10-23-0600", "aapl", "AAPL")
  expect(M.chartSpan(aapl.day)).toMatchObject({ start: at("2026-10-22", "04:00"), end: M.lastTradeTime(aapl.day),
    skip: { from: at("2026-10-22", "20:00"), to: at("2026-10-23", "04:00") } })
  expect([...new Set(aapl.day.points.map(p => M.pointSession(aapl.day, p)))]).toEqual(["pre", "reg", "post"])
  expect([M.dayBase(aapl.day), M.nightBell(aapl.day), M.regularClose(aapl.day)])
    .toEqual([aapl.quote.prevClose, at("2026-10-22", "16:00"), M.regularClose(aapl.quote)])
  expect(M.chartGeometry(aapl.day).points.filter(g => !g.dim).length).toBe(aapl.day.points.filter(p => M.pointSession(aapl.day, p) === "reg").length)
  // The shell's clock carries the axis on to now, five minutes at a time,
  // the hours to come empty.
  const sixFive = at("2026-10-23", "06:05")
  expect(M.chartSpan(M.sessionDay(aapl.quote, sixFive)).end).toBe(sixFive)
  // At the bell by that clock, the answer still the two-day one, still
  // Thursday with the pre-market joined, running on to now.
  const bellDay = M.sessionDay(aapl.quote, at("2026-10-23", "09:30"))
  expect([M.chartSpan(bellDay).start, M.chartSpan(bellDay).end, M.dayBase(bellDay)])
    .toEqual([at("2026-10-22", "04:00"), at("2026-10-23", "09:30"), aapl.quote.prevClose])
  // CVR at 09:35 on Monday 26 October hadn't traded since Friday, and
  // Yahoo's day answer held Monday's periods and no bar: alone, an empty
  // chart. It is still asked for two days past the bell (`twoDays`), and
  // the chart stays on Friday until Monday's first trade, 13:10's. By 15:00,
  // more than an hour past the open, it is asked for one day, and the chart
  // shows Monday from the open, with the morning empty.
  const cvrAt = (set, received) => M.parseChart(joined(fixture("moments/watch-2026-10-25-1000/cvr.json"), fixture(`moments/${set}/cvr.json`)), cents, received)
  const opened = cvrAt("watch-2026-10-26-0935", at("2026-10-26", "09:35"))
  expect(M.twoDays(opened, at("2026-10-26", "09:35"), calendars)).toBe(true)
  const cvrDay = q => M.viewChart("CVR", "1D", { CVR: q }, {}, {}, noNight(["CVR"]), calendars).day
  expect([sessionDate(cvrDay(opened)), cvrDay(opened).points.length]).toEqual(["2026-10-23", 2])
  const traded = M.parseChart(fixture("moments/watch-2026-10-26-1500/cvr.json"), cents, at("2026-10-26", "15:00"))
  expect([M.twoDays(cvrAt("watch-2026-10-26-1500", at("2026-10-26", "15:00")), at("2026-10-26", "15:00"), calendars), sessionDate(cvrDay(traded)), cvrDay(traded).points[0].t])
    .toEqual([false, "2026-10-26", at("2026-10-26", "13:10")])
  expect(M.chartSpan(cvrDay(traded))).toMatchObject({ start: at("2026-10-26", "09:30"), end: at("2026-10-26", "16:00") })
  // The first pre-market trade sets each chart's left edge.
  for (const [file, symbol, first] of [["kiln", "KILN", "07:50"], ["bolt", "BOLT", "04:00"]]) {
    const chart = notAllDay("listings-2026-10-07-0100", file, symbol)
    expect(M.chartSpan(chart.day)).toMatchObject({ start: at("2026-10-06", first), end: at("2026-10-06", "20:00") })
    const line = M.extendedStack(chart.quote, chart.latest, at("2026-10-07", "01:00"), chart.day)
    expect(line && line.label).not.toBe("OVERNIGHT")
  }
  // On Wednesday KILN first traded at the open.
  const kiln = notAllDay("listings-2026-10-07-1455", "kiln", "KILN")
  expect(M.chartSpan(kiln.day).start).toBe(at("2026-10-07", "09:30"))
  expect(kiln.day.points.length).toBe(kiln.quote.points.length)
  // The keys step five minutes at a time, by the clock, as the trades
  // stand.
  const bolt = notAllDay("listings-2026-10-07-1455", "bolt", "BOLT").day
  expect(M.stepTime(bolt, bolt.points[0].t, 3)).toBe(bolt.points[0].t + 15 * 60)
})

test("a thin US day's quiet spans take their hours, the line holding its last trade across them", () => {
  // VANE's night and pre-market on Wednesday 21 October, as the chart drew
  // them at 09:25, joined to Tuesday.
  const set = "gaps-2026-10-21-1006"
  const open = at("2026-10-21", "09:30")
  const vane = savedDay(set, "vane")
  const q = { ...vane, points: vane.points.filter(p => p.t < open) }
  const night = traded(set, ["VANE"]).VANE
  const nights = { VANE: { status: "ok", ...night, bars: night.bars.filter(b => b.t < open), through: open - 300 } }
  const day = M.viewChart("VANE", "1D", { VANE: q }, {}, {}, nights, calendars).day
  const line = M.chartGeometry(day, calendars).points
  const span = M.chartSpan(day)
  expect(line.some(g => g.brk)).toBe(false)
  for (const [from, to] of [[1792555800, 1792561200], [1792565400, 1792569600], [1792571400, 1792580700]]) {
    const [a, b] = [from, to].map(t => line[day.points.findIndex(p => p.t === t)].x)
    expect(b - a).toBeCloseTo((to - from) / (span.end - span.start), 9)
  }
  // A thin night, weekend or after hours: across a stretch of more than
  // half an hour with no trade, the line, and a scrub's dot on it, stand at
  // the price the scrub reads, the trade before it, and retro lights no
  // column: a slope would draw trading that never happened. EZ's Friday
  // 19:59 to Sunday 22:40, TOY's few trades on Sunday night, REED's after
  // hours.
  const sloped = []
  for (const [set, name] of [["live-2026-10-05", "ez"], ["live-2026-10-05", "toy"], ["night", "reed"]]) {
    const thin = dayAt(set, name).day
    const geometry = M.chartGeometry(thin, calendars)
    const axis = M.chartSpan(thin)
    const grid = M.retroGrid(geometry, 300, 80, 3, 1)
    const quiet = thin.points.map((p, k) => k).filter(k => k > 0 && M.clockRoom(axis, thin.points[k].t) - M.clockRoom(axis, thin.points[k - 1].t) > 30 * 60)
    expect([set, name, quiet.length > 0]).toEqual([set, name, true])
    for (const k of quiet) {
      const [a, b] = [geometry.points[k - 1], geometry.points[k]]
      const mid = (a.x + b.x) / 2
      const read = M.readingAt(thin, M.timeAtFraction(thin, mid)).price
      const dot = M.yAt(geometry.points, mid)
      if (Math.abs(dot - (1 - (read - geometry.lo) / (geometry.hi - geometry.lo))) > 1e-9) sloped.push(`${set} ${name} dot off ${read} at ${M.timeAtFraction(thin, mid)}`)
      for (let c = M.retroColumn(grid, a.x) + 1; c < M.retroColumn(grid, b.x); c++)
        if (grid.levels[c] !== undefined) sloped.push(`${set} ${name} column ${c} lit between ${thin.points[k - 1].t} and ${thin.points[k].t}`)
    }
  }
  expect(sloped).toEqual([])
})

test("a night's chart on each saved moment: its span, its trades, and what a scrub of it reads", () => {
  // Sunday 22:30: a scrub at the left edge reads the first trade the chart
  // holds, Friday's pre-market's, never the previous close.
  const sunday = dayAt("sunday", "nest")
  const edge = M.timeAtFraction(sunday.day, 0.03)
  expect(marketStatus(sunday.day, at("2026-09-27", "22:30"), edge, calendars)).toMatch(/^At Fri 04:\d\d · Pre-market$/)
  expect(M.rowModel(sunday.day, edge, "pct").priceText).not.toBe("243.48")
  // Monday 08:00: still Friday, with the night and the pre-market joined, a
  // scrub three quarters in reading the night after midnight against
  // Friday's close.
  const monday = dayAt("monday", "nest")
  expect(M.chartSpan(monday.day).start).toBe(at("2026-09-25", "07:55"))
  const dawn = M.timeAtFraction(monday.day, 0.75)
  expect(marketStatus(monday.day, at("2026-09-28", "08:00"), dawn, calendars)).toMatch(/^At 0[0-3]:\d\d · Overnight$/)
  expect(M.rowModel(monday.day, dawn, "pct").priceText).not.toBe("237.33")
  // Thursday 23:00: NEST's night joins Thursday's chart up to Robinhood's
  // newest slot; REED, with no trade tonight, moves on with the same clock,
  // its line ending at its last trade before its own 20:00, its session
  // bright.
  const nest = dayAt("night", "nest").day
  expect(M.chartSpan(nest).end).toBe(M.lastTradeTime(nest))
  const reed = dayAt("night", "reed").day
  expect([M.chartSpan(reed).end, reed.litFrom]).toEqual([M.chartSpan(nest).end, null])
  expect(reed.points.every(p => p.t < at("2026-10-01", "20:00"))).toBe(true)
  // Monday 5 October 00:36: EZ traded once since Sunday 20:00, TOY five
  // times: Friday, then a lone trade and a line, bright.
  const ez = dayAt("live-2026-10-05", "ez")
  const sundayNight = d => d.points.filter(p => p.t >= at("2026-10-04", "20:00"))
  expect([sundayNight(ez.day).map(p => p.t), ez.day.litFrom]).toEqual([[at("2026-10-04", "22:40")], at("2026-10-04", "22:40")])
  expect(stripAt(ez, at("2026-10-05", "00:36"))).toMatchObject({ label: "OVERNIGHT", time: "22:40", price: "19.71", changeText: "\u22123.71%" })
  expect(sundayNight(dayAt("live-2026-10-05", "toy").day).length).toBe(5)
  // Wednesday 06:00: Tuesday from its 05:55 with the night and the
  // pre-market joined, read past Tuesday's bell from Tuesday's close.
  const six = dayAt("2026-10-07-0600", "nest").day
  expect(M.chartSpan(six).start).toBe(at("2026-10-06", "05:55"))
  expect(M.scrubBaselineText(six, M.lastTradeTime(six), M.exchangeDay(six, at("2026-10-07", "06:00")), calendars)).toBe("TUE CLOSE 249.87")
})

test("on 1M at night the line ends on the night's price, the one on top", () => {
  const set = "live-2026-10-05"
  const asked = fixture(`moments/${set}/robinhood-day.json`).results.map(r => r.symbol)
  const trades = traded(set, asked)
  const quotes = { NEST: savedDay(set, "nest") }
  const history = M.parseHistory(fixture(`moments/${set}/nest-1m.json`), "1M", cents)
  const chart = M.viewChart("NEST", "1M", quotes, {}, { "NEST|1M": { status: "ok", history } }, { NEST: { status: "ok", ...trades.NEST } }, calendars)
  expect(chart.history.bars.slice(0, -1)).toEqual(history.bars)
  expect(chart.history.bars.at(-1)).toMatchObject({ c: 245.47, newest: "overnight" })
  expect(M.historyRowModel(chart.history, chart.quote, 0)).toMatchObject({ priceText: "245.47", periodLabel: "1M" })
})

test("after the close a scrub to the bell reads the close at 16:00, an index's and a stock's, and the after-hours its own trade", () => {
  const now = at("2026-10-01", "23:00")
  const gspc = savedDay("night", "gspc")
  const end = M.timeAtFraction(gspc, 1)
  expect(marketStatus(gspc, now, end, calendars)).toBe("At 16:00 · Closing bell")
  expect(M.rowModel(gspc, end, "pct").priceText).toBe(M.rowModel(gspc, 0, "pct").priceText)
  // SILK's Thursday, as Yahoo answered it, its after hours after the bell.
  const silk = savedDay("night", "silk")
  const rest = M.rowModel(silk, 0, "pct").priceText
  // The session's last trade is its closing trade's, stamped at the bell.
  const bell = silk.points.findLastIndex(p => M.pointSession(silk, p) === "reg")
  expect(silk.points[bell].t).toBe(silk.session.regular.end)
  expect(marketStatus(silk, now, silk.points[bell].t, calendars)).toBe("At 16:00 · Closing bell")
  expect(M.rowModel(silk, silk.points[bell].t, "pct").priceText).toBe(rest)
  let off = bell + 1
  while (M.money(silk.points[off].p, silk.priceDigits) === rest) off++
  expect(marketStatus(silk, now, silk.points[off].t, calendars)).toMatch(/^At \d\d:\d\d · After hours$/)
  expect(M.rowModel(silk, silk.points[off].t, "pct").priceText).toBe(M.money(silk.points[off].p, silk.priceDigits))
  // An index at 01:00 has no flat tail of its close after the bell.
  const night = savedDay("listings-2026-10-07-0100", "gspc")
  expect(night.points.at(-1).t).toBeLessThan(night.session.regular.end)
})

test("since the open the change is the move from the OPEN the day line shows", () => {
  const q = savedDay("listings-2026-10-07-0100", "nest")
  const open = dayLineAt(q, at("2026-10-07", "01:00")).facts[0]
  expect(open.label).toBe("OPEN")
  const price = Number(M.rowModel(q, 0, "open").priceText.replace(/,/g, ""))
  const from = Number(open.value.replace(/,/g, ""))
  expect(M.rowModel(q, 0, "open").changeText).toBe(M.pct((price - from) / from * 100))
})

test("a scrub in Nasdaq's day after Tokyo's close leaves Tokyo's row on its close", () => {
  const tokyo = savedDay("listings-2026-10-07-1455", "7203.t")
  expect(M.rowModel(tokyo, at("2026-10-07", "12:00"), "pct").priceText).toBe(M.rowModel(tokyo, 0, "pct").priceText)
})

test("after midnight the answer is still Friday's: its date, its open, its trades, and its rows' day lines", () => {
  // Saved Monday 5 October at 00:36 New York. Yahoo's current period is
  // already Monday's; the bars, the high, low, and volume, and the trading
  // periods are Friday's.
  const now = at("2026-10-05", "00:36")
  const live = name => M.parseChart(fixture(`moments/live-2026-10-05/${name}.json`))
  const nest = live("nest")
  expect(said(dayLineAt(nest, now))).toBe("FRI · 235.34–248.34 @242.81 · OPEN 235.81 · VOL 12.3M")
  for (const name of ["nest", "ez", "toy"]) {
    const quote = live(name)
    // Friday's 19:59 trade is after hours, never Monday's pre-market.
    expect(M.extendedStack(quote, null, now).label).toBe("AFTER HOURS")
    // A row's day line runs the full width: Friday's pre-market to its last trade.
    const points = M.chartGeometry(quote).points
    expect([points[0].x, points[points.length - 1].x]).toEqual([0, 1])
    // The next open comes from the calendar.
    expect(marketStatus(quote, now, 0, calendars)).toBe("Closed · opens Mon 09:30")
  }
  // A daytime answer reads as it did: Friday 2 October at 13:40.
  const day = savedDay("day", "nest")
  expect(said(dayLineAt(day, at("2026-10-02", "13:40")))).toBe("1D · 235.34–248.34 @241.72 · OPEN 235.81 · VOL 9.5M")
  expect(marketStatus(day, at("2026-10-02", "13:40"), 0, calendars)).toBe("Market closes in 2h 20m")
})

test("a quote held past its bars' session takes the phase and the bell from Yahoo's current period", () => {
  // The saved Monday 00:36 NEST answer, still held at 04:30: its current
  // period's pre-market has begun, so the header turns, and so does the
  // cadence, at the boundary itself, not at the next fetch.
  const nest = M.parseChart(fixture("moments/live-2026-10-05/nest.json"))
  const dawn = at("2026-10-05", "04:30")
  expect(marketStatus(nest, dawn, 0, calendars)).toBe("Pre-market · opens in 5h")
  expect([quoteCadence(nest, dawn, 60, true), quoteCadence(nest, dawn, 60, false)]).toEqual([60, 300])
  // The chart, the open, and the info line stay the bars' Friday.
  expect(said(dayLineAt(nest, dawn))).toBe("FRI · 235.34–248.34 @242.81 · OPEN 235.81 · VOL 12.3M")
  expect(M.extendedStack(nest, null, dawn).label).toBe("AFTER HOURS")
  // London's answer, saved before Friday's session with Thursday's bars,
  // still held at 08:30 London: Friday's session is open.
  const london = M.parseChart(fixture("shel-l-day.json"))
  const morning = M.epochAt(calendars.calendars.LSE, "2026-10-02", "08:30")
  expect(marketStatus(london, morning, 0, calendars)).toBe("Market closes in 8h")
  expect([M.inRegularSession(london, morning, calendars), quoteCadence(london, morning, 60, false)]).toEqual([true, 60])
})

test("a quote held from an earlier day trades by its calendar, and one answered after its close waits for its market's next session", () => {
  // NEST's answer of Wednesday 7 October at 14:55, held into Thursday.
  const nest = M.parseChart(fixture("moments/listings-2026-10-07-1455/nest.json"))
  const thursday = at("2026-10-08", "11:00")
  const quiet = (q, receivedAt, now) => M.quietUntil(q, receivedAt, now, M.calendarFor(calendars, q), M.tradingDays())
  expect(M.sessionPhase(nest, thursday)).toBe("closed")
  expect([M.inRegularSession(nest, thursday, calendars), quoteCadence(nest, thursday, 60, false)]).toEqual([true, 60])
  // Answered in its session, it may still move: asked again on its cadence.
  expect(quiet(nest, at("2026-10-07", "14:55"), at("2026-10-07", "22:00"))).toBe(0)
  // Answered after its after-hours, it waits for Thursday's pre-market; by
  // Saturday Thursday and Friday have traded, and it is asked again.
  expect(quiet(nest, at("2026-10-07", "20:30"), at("2026-10-07", "22:00"))).toBe(at("2026-10-08", "04:00"))
  expect(quiet(nest, at("2026-10-07", "20:30"), at("2026-10-10", "12:00"))).toBe(0)
  // A half day's after-hours end at 17:00: answered at 17:20 on the Friday
  // after Thanksgiving, it waits for Monday's pre-market, not until 20:15.
  const halfDay = clock => at("2026-11-27", clock)
  const half = { pre: { start: halfDay("04:00"), end: halfDay("09:30") }, regular: { start: halfDay("09:30"), end: halfDay("13:00") },
    post: { start: halfDay("13:00"), end: halfDay("17:00") } }
  expect(quiet({ ...nest, session: half, current: half }, halfDay("17:20"), halfDay("18:00"))).toBe(at("2026-11-30", "04:00"))
  // The S&P 500 is on the US calendar (S&P is one of its exchanges), at the
  // refresh interval through Thursday's session. Its periods stay the last
  // session's until its open, so its calendar's hours say whether it may
  // move: answered Wednesday at 20:30, it waits for Thursday; answered just
  // after Thursday's open, still with Wednesday's periods, it is asked
  // again.
  const gspc = M.parseChart(fixture("moments/listings-2026-10-07-1455/gspc.json"))
  expect([M.inRegularSession(gspc, thursday, calendars), quoteCadence(gspc, thursday, 60, false)]).toEqual([true, 60])
  expect(quiet(gspc, at("2026-10-07", "20:30"), at("2026-10-07", "22:00"))).toBe(at("2026-10-08", "04:00"))
  expect(quiet(gspc, at("2026-10-08", "09:30") + 5, at("2026-10-08", "09:31"))).toBe(0)
  // An index whose exchange has no calendar (Russell's, Yahoo's WCB): once
  // its periods are past, nothing says when it trades next, so it is asked
  // on the slow clock to learn of it.
  const russell = { ...gspc, exchange: "WCB" }
  expect(quoteCadence(russell, thursday, 60, false)).toBe(900)
  expect(quiet(russell, at("2026-10-07", "20:30"), at("2026-10-07", "22:00"))).toBe(0)
  // Answered within 15 minutes of its close, its late trades may still land, though Yahoo's next period is a day off.
  const russellClose = gspc.session.regular.end
  const russellNext = { ...russell, current: { pre: null, regular: { start: gspc.session.regular.start + DAY, end: russellClose + DAY }, post: null } }
  expect([quiet(russellNext, russellClose + 300, russellClose + 600), quiet(russellNext, russellClose + 1200, russellClose + 1500)])
    .toEqual([0, russellNext.current.regular.start])
  // London's calendar has no pre-market, but Yahoo's period for it does:
  // answered at 03:50 on Monday 26 October, in that pre-market, SHEL.L may
  // still move, and is asked on its cadence.
  const shelPre = M.parseChart(fixture("moments/watch-2026-10-26-0350/shel.l.json"))
  expect(quiet(shelPre, at("2026-10-26", "03:50"), at("2026-10-26", "03:56"))).toBe(0)
  // A cryptocurrency always trades.
  expect(quiet(btc, btc.session.regular.end + 3600, btc.session.regular.end + 7200)).toBe(0)
  // Whatever period Yahoo says comes next for it.
  const btcNext = { ...btc, current: { pre: null, regular: { start: btc.session.regular.end + DAY, end: btc.session.regular.end + 2 * DAY }, post: null } }
  expect(quiet(btcNext, btc.session.regular.end + 3600, btc.session.regular.end + 7200)).toBe(0)
})

test("the header's animal sleeps while its market does: by phase and calendar, never by the data's age", () => {
  // The sweep's listings at each saved moment, each from its own answer at
  // that moment, and whether it trades at night from Robinhood's trades at
  // 01:00.
  const sweep = ["nest", "kiln", "spy", "bolt", "gspc", "btc-usd", "shel.l", "7203.t"]
  const nights = traded("listings-2026-10-07-0100", fixture("moments/listings-2026-10-07-0100/robinhood-day.json").results.map(r => r.symbol))
  const asleep = (quote, t) => M.marketAsleep(quote, M.tradesAtNight(nights[quote.symbol], M.overnightMarket(calendars)), t, calendars)
  const row = (set, t) => sweep.filter(name => asleep(savedDay(set, name), t)).join(" ")
  // Wednesday 01:00: NEST's and SPY's night trades, and so does the thin
  // KILN's and BOLT's, which Robinhood's 24 Hour Market takes no orders
  // for; an index's and London's don't; Tokyo is in its afternoon.
  expect(row("listings-2026-10-07-0100", at("2026-10-07", "01:00"))).toBe("gspc shel.l")
  // Thursday 29 October at 21:55: Berkshire's A shares made no night
  // trade, so they sleep; Nebius's trade.
  const october = traded("thu-2026-10-29-2155", fixture("moments/thu-2026-10-29-2155/robinhood-day.json").results.map(r => r.symbol))
  const asleepAt2155 = (name, symbol) => M.marketAsleep(savedDay("thu-2026-10-29-2155", name), M.tradesAtNight(october[symbol], M.overnightMarket(calendars)),
    at("2026-10-29", "21:55"), calendars)
  expect([asleepAt2155("brk-a", "BRK.A"), asleepAt2155("nbis", "NBIS")]).toEqual([true, false])
  // 06:00, pre-market: every US stock and ETF is awake, the thin ones
  // too; an index has no pre-market; London trades; Tokyo has closed.
  expect(row("listings-2026-10-07-0600", at("2026-10-07", "06:00"))).toBe("gspc 7203.t")
  // 14:55, the session; London and Tokyo have closed.
  expect(row("listings-2026-10-07-1455", at("2026-10-07", "14:55"))).toBe("shel.l 7203.t")
  // Thursday 10:54, the session, London's too.
  expect(row("listings-2026-10-08-1054", M.epochAt(US, "2026-10-08", "10:54") + 24)).toBe("7203.t")
  // Saturday noon: all but the cryptocurrency, which never sleeps.
  expect(row("listings-2026-10-03-1200", at("2026-10-03", "12:00"))).toBe("nest kiln spy bolt gspc shel.l 7203.t")
  // After hours, the 14:55 answers held to 17:00: a thin stock is awake
  // with nothing trading; an index has closed.
  expect(row("listings-2026-10-07-1455", at("2026-10-07", "17:00"))).toBe("gspc shel.l 7203.t")
  // Sunday 22:30: Monday's night trades for NEST; the index sleeps.
  const sunday = at("2026-09-27", "22:30")
  expect([asleep(savedDay("sunday", "nest"), sunday), asleep(savedDay("sunday", "gspc"), sunday)]).toEqual([false, true])
  // Tokyo's lunch, 11:45 JST, sleeps; its morning, 10:00, is awake.
  const tokyo = M.parseChart(fixture("7203-t-day.json"))
  expect([asleep(tokyo, Date.UTC(2026, 9, 2, 2, 45) / 1000), asleep(tokyo, Date.UTC(2026, 9, 2, 1, 0) / 1000)]).toEqual([true, false])
  // A holiday sleeps, whatever Yahoo's periods still say: Labor Day, with
  // a response that describes a session; and Thanksgiving, NEST's held
  // answer, with no night before it.
  const labor = 1788793200
  const fakeOpen = { ...sep4, session: { pre: null, post: null, regular: { start: labor - 3600, end: labor + 3600 } } }
  expect(asleep(fakeOpen, labor)).toBe(true)
  const nest = savedDay("listings-2026-10-07-1455", "nest")
  expect([asleep(nest, at("2026-11-26", "12:00")), asleep(nest, at("2026-11-25", "22:00"))]).toEqual([true, true])
  // The data's age never sends it to sleep: Wednesday's answers held into
  // Thursday are awake by the calendar through its pre-market, session, and
  // after hours, NEST, whose nights trade, awake in the nights around them,
  // and KILN, read as a stock with no night trade, asleep; the index has
  // no pre-market.
  const thursday = ["03:00", "06:00", "11:00", "17:00", "21:00"].map(clock => at("2026-10-08", clock))
  const kiln = savedDay("listings-2026-10-07-1455", "kiln")
  expect([[nest, true], [kiln, false]].map(([q, atNight]) => thursday.map(t => M.marketAsleep(q, atNight, t, calendars))))
    .toEqual([[false, false, false, false, false], [true, false, false, false, true]])
  const gspc = savedDay("listings-2026-10-07-1455", "gspc")
  expect([asleep(gspc, at("2026-10-08", "06:00")), asleep(gspc, at("2026-10-08", "11:00"))]).toEqual([true, false])
  // An early close's own periods rule its day: the day after Thanksgiving,
  // KILN's after hours ends at 17:00, so it sleeps at 18:00, not at 20:00,
  // whether they are its bars' periods, only Yahoo's current ones over
  // Wednesday's bars, or none of that day's at all, Wednesday's answer held
  // there: its after hours runs as long after the early close as after a
  // normal one.
  const early = clock => at("2026-11-27", clock)
  const periods = {
    pre: { start: early("04:00"), end: early("09:30") },
    regular: { start: early("09:30"), end: early("13:00") },
    post: { start: early("13:00"), end: early("17:00") } }
  for (const friday of [{ ...kiln, session: periods }, { ...kiln, current: periods }, kiln])
    expect(["16:00", "18:00"].map(clock => asleep(friday, early(clock)))).toEqual([false, true])
  // A listing's own extended hours, whatever day its periods describe:
  // London's Wednesday answer held into Thursday is awake in its pre-market
  // (07:15 to 08:00) and after hours (16:30 to 17:15), as Thursday's own
  // answer is; Toronto's, from 2 September, the next day in its pre-market
  // (08:00 to 09:30) and after hours (16:00 to 17:00); each asleep outside.
  const london = clock => M.epochAt(calendars.calendars.LSE, "2026-10-08", clock)
  const toronto = clock => M.epochAt(calendars.calendars.TSX, "2026-09-03", clock)
  const awakeAt = (quote, times) => times.map(t => !asleep(quote, t))
  for (const set of ["listings-2026-10-07-1455", "listings-2026-10-08-1054"])
    expect(awakeAt(savedDay(set, "shel.l"), ["07:00", "07:20", "16:40", "17:30"].map(london))).toEqual([false, true, true, false])
  expect(awakeAt(shop, ["07:30", "08:30", "16:10", "17:30"].map(toronto))).toEqual([false, true, true, false])
})

// The screenshot's foot says when the price on top is from, its date, time
// and zone, since the picture outlives the reader's clock: Bitcoin's in
// UTC, the time it has no calendar for, while its file and the footer keep
// the dash; a scrubbed moment's, the session's or not; a close's as CLOSE;
// a range at rest its newest price's. An index's level isn't money: no
// currency.
test("a screenshot's foot says when its price is from, a close as the close, and an index's level has no currency", () => {
  const Share = load("Share.js")
  const words = Share.words({ quote: btc, day: M.dayChart(btc, null, calendars).day, history: null, scrubT: 0, calendars })
  expect(words.foot).toBe("SAT 12 SEP 2026 · 18:32 UTC")
  // A chart spanning days names the weekday on both ends; one inside a single
  // day names neither.
  expect([words.start, words.end]).toEqual(["00:00", "18:32"])
  expect([Share.subject("BTC-USD", "1D", words.said), Share.fileSymbol("BTC-USD")]).toEqual(["BTC-USD at 18:32 UTC", "btc-usd"])
  const scrubbed = (day, quote, t) => Share.words({ quote, day, history: null, scrubT: t, calendars }).foot
  const spy = M.parseChart(fixture("spy-2026-09-11-day-prepost.json"))
  const spyWords = Share.words({ quote: spy, day: spy, history: null, scrubT: 0, calendars })
  expect([spyWords.start, spyWords.end]).toEqual(["04:00", "19:59"])
  const sunNight = topsAt("watch-2026-10-25-2335")
  const sunWords = Share.words({ quote: sunNight.quotes.NBIS, day: dayAt("watch-2026-10-25-2335", "nbis").day, history: null,
    newest: sunNight.newest.NBIS, scrubT: 0, calendars })
  expect([sunWords.start, sunWords.end]).toEqual(["FRI 04:00", "SUN 23:30"])
  const coinDay = M.dayChart(M.parseChart(fixture("moments/coin-2026-10-25-2005/btc-usd.json"), cents), null, calendars).day
  const coinWords = Share.words({ quote: coinDay, day: coinDay, history: null, scrubT: 0, calendars })
  expect([coinWords.start, coinWords.end]).toEqual(["SUN 00:05", "MON 00:05"])
  expect(["07:30", "12:00", "18:10"].map(clock => scrubbed(spy, spy, at("2026-09-11", clock))))
    .toEqual(["FRI 11 SEP 2026 · 07:30 EDT", "FRI 11 SEP 2026 · 12:00 EDT", "FRI 11 SEP 2026 · 18:10 EDT"])
  const night = dayAt("night", "nest")
  expect(scrubbed(night.day, night.quote, at("2026-10-01", "21:30"))).toBe("THU 1 OCT 2026 · 21:30 EDT")
  const ranged = (file, range, q) => Share.words({ quote: q, day: q, history: M.parseHistory(fixture("history/" + file + ".json"), range),
    latest: null, scrubT: 0, calendars })
  const year = ranged("aapl-1y", "1Y", quote)
  expect([year.foot, year.start, year.end]).toEqual(["TUE 1 SEP 2026 · CLOSE 16:00 EDT", "", ""])
  // Longer-range scrubbed notifications read like plain English: natural month
  // casing and the right preposition for days, weeks, months, quarters, starts
  // and IPO prices, while the card footer keeps its uppercase form.
  const yHist = M.parseHistory(fixture("history/aapl-1y.json"), "1Y")
  const yBar = yHist.bars[10]
  const yScrub = Share.words({ quote, day: quote, history: yHist, latest: null, scrubT: yBar.t, calendars })
  expect(yScrub.said).toBe("on 26 Sep 2025")
  const wHist = Object.assign({}, yHist, { range: "5Y", interval: "1wk" })
  expect(Share.words({ quote, day: quote, history: wHist, latest: null, scrubT: yBar.t, calendars }).said)
    .toBe("for the week of 26 Sep 2025")
  const mHist = Object.assign({}, yHist, { range: "All", interval: "1mo" })
  expect(Share.words({ quote, day: quote, history: mHist, latest: null, scrubT: yBar.t, calendars }).said)
    .toBe("for Sep 2025")
  const qHist = Object.assign({}, yHist, { range: "All", interval: "3mo" })
  expect(Share.words({ quote, day: quote, history: qHist, latest: null, scrubT: yBar.t, calendars }).said)
    .toBe("for Sep–Nov 2025")
  const closeBefore = Object.assign({}, yHist, { start: { t: yHist.bars[0].t - 1, c: yHist.baseline, clock: null, listed: false } })
  expect(Share.words({ quote, day: quote, history: closeBefore, latest: null, scrubT: closeBefore.start.t, calendars }).said)
    .toBe("at the close before 12 Sep 2025")
  const ipoStart = Object.assign({}, yHist, { offered: true, start: { t: yHist.bars[0].t - 1, c: yHist.baseline, clock: null, listed: true } })
  expect(Share.words({ quote, day: quote, history: ipoStart, latest: null, scrubT: ipoStart.start.t, calendars }).said)
    .toBe("at the IPO price")
  const fiveDay = M.parseHistory(fixture("history/nbis-2026-10-26-2005-5d.json"), "1W")
  const fiveBar = fiveDay.bars[5]
  expect(Share.words({ quote, day: quote, history: fiveDay, latest: null, scrubT: fiveBar.t, calendars }).said)
    .toMatch(/^on \d+ [A-Z][a-z]{2} at \d{2}:\d{2} [A-Z]+$/)
  const gspc = savedDay("listings-2026-10-07-1455", "gspc")
  expect([gspc, spy, savedDay("listings-2026-10-07-1455", "shel.l")].map(q => Share.words({ quote: q, day: q,
    history: null, latest: null, scrubT: 0, calendars }).currency))
    .toEqual(["", "USD", "PENCE"])
  // NBIS at 17:58 on Monday 26 October, after hours, on 1D and on 1W: the
  // after-hours trade on top.
  const tops = topsAt("watch-2026-10-26-1800")
  const nbis = dayAt("watch-2026-10-26-1800", "nbis")
  const weekHistory = M.parseHistory(fixture("history/nbis-2026-10-26-2005-5d.json"), "1W")
  expect([null, weekHistory].map(history => Share.words({ quote: tops.quotes.NBIS, day: nbis.day, history,
    newest: tops.newest.NBIS, scrubT: 0, calendars }).foot)).toEqual(["MON 26 OCT 2026 · 17:58 EDT", "MON 26 OCT 2026 · 17:58 EDT"])
  // Since the open, the picture at rest says the open its move counts from,
  // which the panel says under its ranges; not where the move counts from a
  // close, nor at night, where the day ahead hasn't opened and the move is a
  // dash. Scrubbed into the session, the panel's legend and the picture's
  // name that open, where from a close they name the dashed line.
  const openOf = (at, built, s, mode, scrubT = 0) => Share.words({ quote: at.quotes[s], day: built.day, history: null,
    newest: at.newest[s] || null, scrubT, changeMode: mode, calendars }).open
  const noon = at("2026-10-26", "12:00")
  expect([openOf(tops, nbis, "NBIS", "open"), openOf(tops, nbis, "NBIS", "open", noon), openOf(tops, nbis, "NBIS", "pct")])
    .toEqual([{ label: "OPEN", price: "153.97" }, null, null])
  const legend = mode => M.scrubLegend(nbis.day, noon, M.exchangeDay(nbis.day, at("2026-10-26", "18:00")), calendars, mode, tops.newest.NBIS || null)
  expect([legend("open"), legend("pct")]).toEqual(["OPEN 153.97", "┄ FRI CLOSE 158.74"])
  expect(openOf(topsAt("watch-2026-10-27-0350"), dayAt("watch-2026-10-27-0350", "nbis"), "NBIS", "open")).toBeNull()
})
