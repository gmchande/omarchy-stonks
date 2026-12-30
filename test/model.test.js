import { test, expect, describe } from "bun:test"
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { load, rules } from "./load.js"

// The pure rules: tests that read no saved answer, so they run on any
// clone. Those that read Yahoo's and Robinhood's saved answers are in
// saved.test.js.
const root = join(import.meta.dir, "..")
// The reader is in New York: an exchange's time is named
// with its zone only where that clock differs from the reader's.
process.env.TZ = "America/New_York"
const M = rules(["Format", "Http", "Quote", "Search", "Calendar", "Market", "Overnight", "History", "Figures", "Chart", "Settings", "Cells", "Asks", "Layout"])

const calendars = JSON.parse(readFileSync(join(root, "calendars.json"), "utf8"))
const marketStatus = (...args) => M.statusForms(...args)[0]
const US = calendars.calendars.US
const JPX = calendars.calendars.JPX
const DAY = 24 * 3600
const keptBars = bars => M.filterStrayCloses(bars).bars
const at = (date, clock) => M.epochAt(US, date, clock)
const quoteCadence = (q, now, interval, charted) => M.quoteCadence(q, now, interval, charted, M.calendarNow(M.calendarFor(calendars, q), now))

test("a stray run is the one the series carries on past", () => {
  const stray = [
    { t: 0, o: 100, c: 100 }, { t: 300, o: 100, c: 90 }, { t: 600, o: 100, c: 101 }
  ]
  expect(keptBars(stray).map(bar => bar.c)).toEqual([100, 101])
  const pair = [
    { t: 0, o: 100, c: 100 }, { t: 300, o: 100, c: 115 }, { t: 600, o: 114, c: 110 },
    { t: 900, o: 100, c: 100.1 }
  ]
  expect(keptBars(pair).map(bar => bar.c)).toEqual([100, 100.1])
  const real = [
    { t: 0, o: 100, c: 100 }, { t: 300, o: 100, c: 90 }, { t: 600, o: 90, c: 100 }
  ]
  expect(keptBars(real)).toEqual(real)
  const stayed = [
    { t: 0, o: 100, c: 100 }, { t: 300, o: 100, c: 104 }, { t: 600, o: 104, c: 104.2 },
    { t: 900, o: 104.2, c: 103.9 }
  ]
  expect(keptBars(stayed)).toEqual(stayed)
  const small = [
    { t: 0, o: 100, c: 100 }, { t: 300, o: 100, c: 99.2 }, { t: 600, o: 99.2, c: 100 }
  ]
  expect(keptBars(small)).toEqual(small)

  const post = { post: { start: 0, end: 4 * 3600 } }
  const dropped = bars => M.filterStrayCloses(bars, post, 0.01).droppedTimes
  const spy = [
    { t: 3900, o: 735.52, c: 735.48, h: 735.54, l: 735.45, v: 0 },
    { t: 4200, o: 735.46, c: 711.4601, h: 735.65, l: 711.4601, v: 0 },
    { t: 4500, o: 711.4601, c: 735.61, h: 735.77, l: 695.2401, v: 0 }
  ]
  expect(dropped(spy)).toEqual([4200])
  expect(dropped(spy.slice(0, 2))).toEqual([])
  expect(dropped([spy[0], { ...spy[1], v: 100 }, spy[2]])).toEqual([])
  expect(dropped(real.map(b => ({ ...b, l: Math.min(b.o, b.c), v: 0 })))).toEqual([])
  expect(dropped([
    { t: 300, o: 22.2, c: 22.2, v: 0 }, { t: 1200, o: 22.5, c: 22.5, v: 0 }, { t: 3000, o: 22.2, c: 22.2, v: 0 }
  ])).toEqual([])
  expect(dropped([
    { t: 3300, o: 585.0114, c: 585.0114, v: 0 },
    { t: 4200, o: 547.8319, c: 547.8319, v: 0 },
    { t: 4500, o: 547.8319, c: 547.8319, v: 0 },
    { t: 4800, o: 585.8, c: 585.6625, v: 0 }
  ])).toEqual([4200, 4500])
  expect(dropped([
    { t: 2700, o: 293.1232, c: 293.1232, v: 0 },
    { t: 3300, o: 279.737, c: 279.737, v: 0 },
    { t: 3600, o: 293.14, c: 293.01, v: 0 },
    { t: 3900, o: 293.2, c: 293.2, v: 0 },
    { t: 4500, o: 279.737, c: 279.737, v: 0 },
    { t: 5700, o: 293.5, c: 293.74, v: 0 }
  ])).toEqual([3300, 4500])
})

test("stray filtering never judges the newest bar or an uneven gap", () => {
  const newest = [{ t: 0, o: 100, c: 100 }, { t: 300, o: 100, c: 100 }, { t: 600, o: 100, c: 90 }]
  const overnight = [{ t: 0, o: 100, c: 100 }, { t: 300, o: 100, c: 90 }, { t: 900, o: 100, c: 101 }]
  const noOpens = [{ t: 0, c: 100 }, { t: 300, c: 90 }, { t: 600, c: 100 }]
  const long = [
    { t: 0, o: 100, c: 100 }, { t: 300, o: 100, c: 90 }, { t: 600, o: 90, c: 91 },
    { t: 900, o: 91, c: 90 }, { t: 1200, o: 90, c: 91 }, { t: 1500, o: 100, c: 100 }
  ]
  expect(keptBars(newest)).toEqual(newest)
  expect(keptBars(overnight)).toEqual(overnight)
  expect(keptBars(noOpens)).toEqual(noOpens)
  expect(keptBars(long)).toEqual(long)
  const weekend = [
    { t: 0, o: 100, c: 100 }, { t: 3600, o: 100, c: 98 }, { t: 3600 + 66 * 3600, o: 100, c: 98 },
    { t: 3600 + 67 * 3600, o: 100, c: 100 }
  ]
  expect(keptBars(weekend)).toEqual(weekend)
  expect(keptBars([])).toEqual([])
})

test("an answer is new when any bar moves, mid-day ones too, and the same when nothing does", () => {
  const quote = points => ({ symbol: "NEST", price: 101, marketTime: 900, points })
  const day = [{ t: 0, p: 99 }, { t: 300, p: 100 }, { t: 600, p: 102 }, { t: 900, p: 101 }, { t: 1200, p: 103 }]
  const moved = (i, p) => quote(day.map((pt, j) => j === i ? { t: pt.t, p: p } : pt))
  expect(M.sameQuote(quote(day), quote(day.map(pt => Object.assign({}, pt))))).toBe(true)
  expect(M.sameQuote(quote(day), moved(2, 102.5))).toBe(false)
  expect(M.sameQuote(quote(day), quote([day[0], { t: 300, p: 101 }, { t: 600, p: 100 }, { t: 900, p: 102 }, day[4]]))).toBe(false)
  expect(M.sameQuote(quote(day), Object.assign(quote(day), { price: 101.5 }))).toBe(false)
  expect(M.sameQuote(M.parseChart(chartAnswer(), [], T0 + 900), M.parseChart(chartAnswer(), [], T0 + 915))).toBe(true)
})

test("yAt interpolates a polyline and is null past the line", () => {
  const pts = [{ x: 0, y: 0 }, { x: 1, y: 1 }]
  expect(M.yAt(pts, 0.5)).toBe(0.5)
  expect(M.yAt(pts, 0)).toBe(0)
  expect(M.yAt(pts, 1)).toBe(1)
  expect(M.yAt(pts, -0.1)).toBeNull()
  expect(M.yAt(pts, 1.1)).toBeNull()
  expect(M.yAt([], 0.5)).toBeNull()
})

test("an extended-hours trade extends the day range as far as it reaches", () => {
  const q = {
    prevClose: 100,
    session: { regular: { start: 0, end: 900 } },
    points: [{ t: 0, p: 100 }, { t: 300, p: 110 }, { t: 900, p: 50 }]
  }
  const geometry = M.chartGeometry(q)
  expect(geometry.lo).toBeLessThan(50)
  expect(geometry.hi).toBeGreaterThan(110)
  expect(geometry.points[2].ext).toBe(true)
  for (const p of geometry.points) {
    expect(p.y).toBeGreaterThan(0)
    expect(p.y).toBeLessThan(1)
  }
})

const openDay = (price, prevClose) => {
  const now = 1789669200
  return {
    symbol: "DAY", name: "Day", currency: "USD", exchange: "NASDAQ", timezoneName: "America/New_York",
    gmtoffset: -14400, instrumentType: "EQUITY", crypto: false, price, prevClose, marketTime: now,
    session: {
      pre: { start: now - 25200, end: now - 19800 },
      regular: { start: now - 19800, end: now + 3600 },
      post: { start: now + 3600, end: now + 18000 }
    },
    points: [{ t: now - 19800, p: prevClose ?? price }, { t: now - 300, p: price }]
  }
}

test("the day's axis runs past its last trade, and key scrubbing stops at the last trade", () => {
  const day = openDay(110, 100)
  const last = day.points.at(-1).t
  expect(M.chartGeometry(day).end).toBeGreaterThan(last)
  expect(M.stepTime(day, last, 50, last)).toBe(last)
})

test("a quiet trading span joins its trades; Tokyo's scheduled lunch alone breaks the line", () => {
  const us = {
    symbol: "THIN", exchange: "NYQ", crypto: false, prevClose: 100,
    session: {regular: {start: at("2026-10-21", "09:30"), end: at("2026-10-21", "16:00")}},
    axis: {start:at("2026-10-21", "00:00"),end:at("2026-10-22", "00:00"),ticks:[]},
    points: ["00:05", "02:10", "06:45", "09:35"].map((t,i)=>({t:at("2026-10-21",t),p:100+i}))
  }
  const line=M.chartGeometry(us,calendars)
  expect(line.points.map(p=>p.brk)).toEqual([false,false,false,false])
  expect(us.points.map((p,i)=>M.timeAtFraction(us,line.points[i].x))).toEqual(us.points.map(p=>p.t))
  const tokyo={symbol:"7203.T",exchange:"TSE",crypto:false,gmtoffset:32400,prevClose:100,
    session:{regular:{start:M.epochAt(JPX,"2026-10-21","09:00"),end:M.epochAt(JPX,"2026-10-21","15:30")}},
    points:["09:00","11:30","12:30","15:25"].map((t,i)=>({t:M.epochAt(JPX,"2026-10-21",t),p:100+i}))}
  expect(M.chartGeometry(tokyo,calendars).points.map(p=>p.brk)).toEqual([false,false,true,false])
  const one={...us,points:[us.points[0]]}
  expect(M.chartGeometry(one,calendars).points).toHaveLength(1)
  expect(M.timeAtFraction(one,M.chartGeometry(one,calendars).points[0].x)).toBe(us.points[0].t)
  const drawn = q => [M.drawable(M.chartGeometry(q,calendars)), M.hasBaseline(M.chartGeometry(q,calendars))]
  expect(drawn(one)).toEqual([true, true])
  expect(drawn({...us, points: []})).toEqual([false, true])
  expect(drawn({...one, prevClose: null})).toEqual([true, false])
})

test("Tokyo's lunch break comes from the calendar; the morning session stays on Yahoo, counting to the break", () => {
  const morning = 1788832800
  const lunch = 1788836400
  const jpx = {
    symbol: "7203.T",
    exchange: "TSE",
    timezoneName: "Asia/Tokyo",
    gmtoffset: 32400,
    crypto: false,
    session: { pre: null, post: null, regular: { start: M.epochAt(JPX, "2026-09-08", "09:00"), end: M.epochAt(JPX, "2026-09-08", "15:30") } },
    points: []
  }
  expect(M.statusForms(jpx, morning, 0, calendars)).toEqual(["Lunch break in 30m", "Lunch break in 30m"])
  expect(marketStatus(jpx, M.epochAt(JPX, "2026-09-08", "11:26"), 0, calendars)).toBe("Lunch break in 4m")
  expect(marketStatus(jpx, lunch, 0, calendars)).toBe("Lunch break · reopens 12:30 JST · in 30m")
  expect(quoteCadence(jpx, morning, 60, true)).toBe(60)
  expect(quoteCadence(jpx, lunch, 60, true)).toBe(900)
  expect(M.inRegularSession(jpx, lunch, calendars)).toBe(false)
  expect(M.statusForms(jpx, lunch, 0, calendars))
    .toEqual(["Lunch break · reopens 12:30 JST · in 30m", "Lunch break · reopens 12:30 JST", "Reopens 12:30 JST"])
  const tokyo = hm => M.epochAt(JPX, "2026-09-08", hm)
  expect(["09:00", "11:30", "12:30", "15:30"].map(hm => M.bellBetween(jpx, tokyo(hm) - 60, tokyo(hm) + 1, calendars)))
    .toEqual(["open", "", "", "close"])
})

test("Toronto and London close early when their exchanges say, and London's 2028 holidays are named", () => {
  const held = (symbol, exchange, cal, day, open, close) => ({
    symbol, exchange, crypto: false, gmtoffset: M.offsetForDate(cal, day),
    session: { pre: null, post: null, regular: { start: M.epochAt(cal, day, open), end: M.epochAt(cal, day, close) } },
    points: []
  })
  const TSX = calendars.calendars.TSX
  const LSE = calendars.calendars.LSE
  const shop = held("SHOP.TO", "TSX", TSX, "2026-12-23", "09:30", "16:00")
  const cadence = (quote, cal, day, clock) => quoteCadence(quote, M.epochAt(cal, day, clock), 60, false)
  expect([cadence(shop, TSX, "2026-12-24", "12:00"), cadence(shop, TSX, "2026-12-24", "14:00")]).toEqual([60, 900])
  const shel = held("SHEL.L", "LSE", LSE, "2027-12-23", "08:00", "16:30")
  expect([cadence(shel, LSE, "2027-12-24", "12:00"), cadence(shel, LSE, "2027-12-24", "13:00")]).toEqual([60, 900])
  const status = (quote, day) => marketStatus(quote, M.epochAt(LSE, day, "12:00"), 0, calendars)
  const late = held("SHEL.L", "LSE", LSE, "2027-12-31", "08:00", "12:30")
  expect(status(late, "2028-01-03")).toBe("New Year's Day · opens Tue 08:00 GMT")
  const easter = held("SHEL.L", "LSE", LSE, "2028-04-13", "08:00", "16:30")
  expect(status(easter, "2028-04-14")).toBe("Good Friday · opens Tue 08:00 BST")
  const boxing = held("SHOP.TO", "TSX", TSX, "2026-12-24", "09:30", "13:00")
  expect(marketStatus(boxing, M.epochAt(TSX, "2026-12-28", "12:00"), 0, calendars)).toBe("Boxing Day · opens Tue 09:30")
})

test("a Toronto time in 2027 and 2028 reads by Toronto's clock, and before any calendar's first day or past its last by the clock Yahoo sends", () => {
  const TSX = calendars.calendars.TSX
  const shop = { symbol: "SHOP.TO", exchange: "TSX", crypto: false, gmtoffset: -14400, zoneName: "EDT",
    clocks: [], session: { pre: null, post: null, regular: null }, points: [] }
  const july2027 = Date.UTC(2027, 6, 14, 20) / 1000
  const july2028 = Date.UTC(2028, 6, 14, 20) / 1000
  expect([M.tradeTime(shop, july2027, calendars), M.tradeTime(shop, july2028, calendars)]).toEqual(["16:00", "16:00"])
  const august2025 = Date.UTC(2025, 7, 14, 19, 59) / 1000
  expect([M.tradeTime(shop, august2025, calendars), load("Figures.js").clockOf(shop, august2025, calendars)]).toEqual(["15:59", "15:59 EDT"])
  const ran = JSON.parse(JSON.stringify(calendars))
  ran.calendars.TSX.validThrough = "2026-12-31"
  ran.calendars.TSX.utcOffsets = ran.calendars.TSX.utcOffsets.slice(0, 1)
  expect([M.tradeTime(shop, july2027, ran), load("Figures.js").clockOf(shop, july2027, ran), M.dateOf(shop, july2027, ran)])
    .toEqual(["16:00", "16:00 EDT", "WED 14 JUL 2027"])
  expect(M.tradeTime(shop, M.epochAt(TSX, "2026-12-30", "16:00"), ran)).toBe("16:00")
  const kinds = ["2027-05-24", "2027-12-24", "2027-12-27", "2027-12-28", "2028-01-03", "2028-07-03", "2028-12-26", "2028-12-29"]
    .map(day => M.dayKind(TSX, day).kind)
  expect(kinds).toEqual(["closure", "open", "closure", "closure", "closure", "closure", "closure", "open"])
  expect(M.segmentsOn(TSX, "2027-12-24").map(seg => seg.end)).toEqual([M.epochAt(TSX, "2027-12-24", "13:00")])
})

test("a listing's overnight session is named so, a holiday's evening too, and the night before a holiday trades none", () => {
  const nest = {
    symbol: "NEST", exchange: "NASDAQ", crypto: false, gmtoffset: M.offsetForDate(US, "2026-11-25"),
    session: {
      pre: { start: at("2026-11-25", "04:00"), end: at("2026-11-25", "09:30") },
      regular: { start: at("2026-11-25", "09:30"), end: at("2026-11-25", "16:00") },
      post: { start: at("2026-11-25", "16:00"), end: at("2026-11-25", "20:00") }
    },
    points: []
  }
  const night = (date, atNight) => M.nightTrades(nest, atNight, at(date, "21:00"), calendars)
  expect([night("2026-11-26", true), night("2026-11-26", false), night("2026-11-25", true)]).toEqual([true, false, false])
  const thursday = at("2026-11-26", "21:00")
  expect(marketStatus(nest, thursday, 0, calendars, true)).toBe("Overnight · opens Fri 09:30")
  expect(marketStatus(nest, thursday, 0, calendars, false)).toBe("Thanksgiving Day · opens Fri 09:30")
})

const clockAt = (cal, t) => load("Calendar.js").clockOf(M.localDate(t, cal))
const heldListing = (symbol, exchange, cal, day, open, close) => ({
  symbol, exchange, crypto: false, gmtoffset: M.offsetForDate(cal, day),
  session: { pre: null, post: null, regular: { start: M.epochAt(cal, day, open), end: M.epochAt(cal, day, close) } },
  points: []
})

test("the four first calendars keep their early closes, one session each, and Tokyo its lunch", () => {
  const day = (id, date) => {
    const cal = calendars.calendars[id]
    return M.segmentsOn(cal, date).map(seg => clockAt(cal, seg.start) + "-" + clockAt(cal, seg.end))
  }
  expect([day("US", "2026-11-27"), day("US", "2028-07-03"), day("TSX", "2026-12-24"), day("LSE", "2027-12-31"), day("JPX", "2026-12-30")])
    .toEqual([["09:30-13:00"], ["09:30-13:00"], ["09:30-13:00"], ["08:00-12:30"], ["09:00-11:30", "12:30-15:30"]])
})

test("Hong Kong breaks for lunch, trades its eves' mornings alone, closes on HKEX's holidays, and reads HKT all year", () => {
  const HKEX = calendars.calendars.HKEX
  const hk = (day, clock) => M.epochAt(HKEX, day, clock)
  const tencent = { ...heldListing("0700.HK", "HKEX", HKEX, "2026-11-26", "09:30", "16:10"), timezoneName: "Asia/Hong_Kong" }
  expect(marketStatus(tencent, hk("2026-11-26", "11:00"), 0, calendars)).toBe("Lunch break in 1h")
  expect(marketStatus(tencent, hk("2026-11-26", "12:30"), 0, calendars)).toBe("Lunch break · reopens 13:00 HKT · in 30m")
  expect([quoteCadence(tencent, hk("2026-11-26", "11:00"), 60, true), quoteCadence(tencent, hk("2026-11-26", "12:30"), 60, true)]).toEqual([60, 900])
  expect(["09:30", "12:00", "13:00", "16:10"].map(clock => M.bellBetween(tencent, hk("2026-11-26", clock) - 60, hk("2026-11-26", clock) + 1, calendars)))
    .toEqual(["open", "", "", "close"])
  const traded = { ...tencent, prevClose: 100, points: ["09:30", "11:55", "13:00", "16:05"].map((clock, i) => ({ t: hk("2026-11-26", clock), p: 100 + i })) }
  expect(M.chartGeometry(traded, calendars).points.map(p => p.brk)).toEqual([false, false, true, false])
  const eve = heldListing("0700.HK", "HKEX", HKEX, "2026-12-23", "09:30", "16:10")
  expect(M.segmentsOn(HKEX, "2026-12-24").map(seg => clockAt(HKEX, seg.start) + "-" + clockAt(HKEX, seg.end))).toEqual(["09:30-12:10"])
  expect(marketStatus(eve, hk("2026-12-24", "11:00"), 0, calendars)).toBe("Market closes in 1h 10m")
  expect([quoteCadence(eve, hk("2026-12-24", "12:05"), 60, false), quoteCadence(eve, hk("2026-12-24", "13:30"), 60, false)]).toEqual([60, 900])
  expect(marketStatus(eve, hk("2026-12-25", "11:00"), 0, calendars)).toBe("Christmas Day · opens Mon 09:30 HKT")
  expect([M.tradeTime(tencent, hk("2026-07-14", "16:10"), calendars), M.tradeTime(tencent, hk("2026-12-14", "16:10"), calendars)]).toEqual(["16:10 HKT", "16:10 HKT"])
  expect(["2028-01-25", "2028-01-26", "2028-01-27", "2028-01-28", "2028-01-31"].map(day => M.segmentsOn(HKEX, day).length)).toEqual([1, 0, 0, 0, 2])
})

test("Sydney closes on ASX's holidays and early on its eves, and reads AEDT or AEST as Sydney's clock changes", () => {
  const ASX = calendars.calendars.ASX
  const sydney = (day, clock) => M.epochAt(ASX, day, clock)
  const bhp = heldListing("BHP.AX", "ASX", ASX, "2026-04-02", "10:00", "16:12")
  expect(M.tradeTime(bhp, sydney("2026-04-02", "16:12"), calendars)).toBe("16:12 AEDT")
  expect(marketStatus(bhp, sydney("2026-04-03", "12:00"), 0, calendars)).toBe("Good Friday · opens Tue 10:00 AEST")
  expect(sydney("2026-04-07", "10:00") - sydney("2026-04-02", "10:00")).toBe(5 * 86400 + 3600)
  expect(marketStatus(heldListing("BHP.AX", "ASX", ASX, "2027-01-25", "10:00", "16:12"), sydney("2027-01-26", "12:00"), 0, calendars))
    .toBe("Australia Day · opens Wed 10:00 AEDT")
  const eve = heldListing("BHP.AX", "ASX", ASX, "2026-12-23", "10:00", "16:12")
  expect([quoteCadence(eve, sydney("2026-12-24", "14:00"), 60, false), quoteCadence(eve, sydney("2026-12-24", "14:30"), 60, false)]).toEqual([60, 900])
})

test("Frankfurt's two markets close on Deutsche Börse's holidays, each at its own hour, and read CET or CEST", () => {
  const XETRA = calendars.calendars.XETRA
  const FRA = calendars.calendars.FRA
  const sapDe = heldListing("SAP.DE", "XETRA", XETRA, "2026-12-29", "09:00", "17:30")
  const sapF = heldListing("SAP.F", "FRA", FRA, "2026-12-29", "08:00", "22:00")
  const berlin = (day, clock) => M.epochAt(XETRA, day, clock)
  expect([quoteCadence(sapDe, berlin("2026-12-30", "13:55"), 60, false), quoteCadence(sapDe, berlin("2026-12-30", "14:05"), 60, false),
    quoteCadence(sapF, berlin("2026-12-30", "13:55"), 60, false), quoteCadence(sapF, berlin("2026-12-30", "14:05"), 60, false)]).toEqual([60, 900, 60, 900])
  expect(marketStatus(sapDe, berlin("2026-12-24", "12:00"), 0, calendars)).toBe("Christmas Eve · opens Mon 09:00 CET")
  expect(marketStatus(sapF, berlin("2026-12-24", "12:00"), 0, calendars)).toBe("Christmas Eve · opens Mon 08:00 CET")
  const day = (cal, date) => M.segmentsOn(cal, date).map(seg => clockAt(cal, seg.start) + "-" + clockAt(cal, seg.end))
  expect([day(XETRA, "2026-05-14"), day(FRA, "2026-05-14"), day(FRA, "2026-05-13")]).toEqual([["09:00-17:30"], ["08:00-20:00"], ["08:00-22:00"]])
  expect([M.tradeTime(sapDe, berlin("2026-03-27", "17:30"), calendars), M.tradeTime(sapDe, berlin("2026-04-02", "17:30"), calendars)])
    .toEqual(["17:30 CET", "17:30 CEST"])
  expect(marketStatus(sapDe, berlin("2026-04-03", "12:00"), 0, calendars)).toBe("Good Friday · opens Tue 09:00 CEST")
})

test("a US over-the-counter stock closes on OTC Markets' holidays and early on its half days, reads New York's clock, and trades no night", () => {
  const OTC = calendars.calendars.OTC
  const tcehy = { ...heldListing("TCEHY", "OTC", OTC, "2026-11-25", "09:30", "16:00"), timezoneName: "America/New_York" }
  expect(M.exchangeOf({ exchangeName: "OID", fullExchangeName: "OTC Markets OTCID" })).toBe("OTC")
  expect(marketStatus(tcehy, at("2026-11-26", "12:00"), 0, calendars)).toBe("Thanksgiving Day · opens Fri 09:30")
  expect([quoteCadence(tcehy, at("2026-11-27", "12:55"), 60, false), quoteCadence(tcehy, at("2026-11-27", "13:05"), 60, false)]).toEqual([60, 900])
  const ny = (day, clock) => M.epochAt(OTC, day, clock)
  expect(ny("2026-11-02", "16:00") - ny("2026-10-30", "16:00")).toBe(3 * 86400 + 3600)
  expect([M.tradeTime(tcehy, ny("2026-10-30", "16:00"), calendars), M.tradeTime(tcehy, ny("2026-11-02", "16:00"), calendars)]).toEqual(["16:00", "16:00"])
  const night = { through: at("2026-11-25", "21:00"), bars: [{ t: at("2026-11-25", "20:30"), p: 1, s: "overnight" }] }
  expect([M.hasOvernight(tcehy, calendars), M.tradesAtNight(night, OTC), M.nightTrades(tcehy, true, at("2026-11-25", "21:00"), calendars)])
    .toEqual([false, false, false])
})

test("a Texas Stock Exchange listing reads TXSE, uses the US calendar and cent rounding, and trades at night", () => {
  const est = (start, end) => ({ start, end, gmtoffset: -18000, timezone: "EST" })
  const day = {
    pre: est(at("2026-11-25", "04:00"), at("2026-11-25", "09:30")),
    regular: est(at("2026-11-25", "09:30"), at("2026-11-25", "16:00")),
    post: est(at("2026-11-25", "16:00"), at("2026-11-25", "20:00"))
  }
  const cents = M.centExchanges(calendars)
  const answer = (fullExchangeName) => ({
    chart: {
      result: [{
        meta: {
          symbol: "ET", longName: "Energy Transfer LP", instrumentType: "EQUITY",
          exchangeName: "TEX", fullExchangeName, exchangeTimezoneName: "America/New_York",
          currency: "USD", priceHint: 4, gmtoffset: -18000, timezone: "EST",
          regularMarketPrice: 18.45, regularMarketTime: at("2026-11-25", "16:00"),
          chartPreviousClose: 18.2, previousClose: 18.2,
          regularMarketDayHigh: 18.6, regularMarketDayLow: 18.1,
          currentTradingPeriod: day,
          tradingPeriods: { pre: [[day.pre]], regular: [[day.regular]], post: [[day.post]] }
        },
        timestamp: [at("2026-11-25", "09:30"), at("2026-11-25", "15:55")],
        indicators: { quote: [{ open: [18.25, 18.4], high: [18.6, 18.5], low: [18.1, 18.35], close: [18.3, 18.45], volume: [1000, 2000] }] }
      }]
    }
  })
  const found = M.parseSearch({ quotes: [{ symbol: "ET", quoteType: "EQUITY", exchange: "TEX", longname: "Energy Transfer LP" }] })
  expect(found.results[0].exchange).toBe("TXSE")
  const et = M.parseChart(answer("TXSE"), cents, at("2026-11-25", "16:20"))
  const etCodeOnly = M.parseChart(answer(undefined), cents, at("2026-11-25", "16:20"))
  expect([et.exchange, etCodeOnly.exchange]).toEqual(["TXSE", "TXSE"])
  expect(M.calendarFor(calendars, et)).toBe(US)
  expect(M.calendarLookup(calendars)(et)).toBe(US)
  expect(cents).toContain("TXSE")
  expect(et.priceDigits).toBe(2)
  expect(M.priceDigits(et.price, 4, cents.indexOf(et.exchange) >= 0)).toBe(2)
  expect(marketStatus(et, at("2026-11-26", "12:00"), 0, calendars)).toBe("Thanksgiving Day · opens Fri 09:30")
  expect(marketStatus(et, at("2026-11-27", "12:00"), 0, calendars)).toBe("Power hour · closes in 1h")
  expect(M.hasOvernight(et, calendars)).toBe(true)
  expect([M.nightTrades(et, true, at("2026-11-24", "21:00"), calendars), M.nightTrades(et, true, at("2026-11-25", "21:00"), calendars)]).toEqual([true, false])
  expect(M.calendarFor(calendars, { symbol: "^VIX", exchange: "CBOE INDICES", instrumentType: "INDEX" })).toBeNull()
})

test("a half day's after hours end at 17:00 by the calendar, whether Yahoo still sends the full day or has moved the close and left the evening", () => {
  const day = "2026-12-24"
  const session = regularEnd => ({
    pre: { start: at(day, "04:00"), end: at(day, "09:30") },
    regular: { start: at(day, "09:30"), end: at(day, regularEnd) },
    post: { start: at(day, regularEnd), end: at(day, "20:00") }
  })
  const quote = regularEnd => ({
    symbol: "AAPL", exchange: "NASDAQ", instrumentType: "EQUITY", timezoneName: "America/New_York", gmtoffset: -18000, zoneName: "EST",
    clocks: [], crypto: false, price: 345.67, marketTime: at(day, "13:00"), prevClose: 342.43, points: [],
    session: session(regularEnd), current: session(regularEnd)
  })
  // As Yahoo sent 24 December 2026: the close moved to 13:00, the after hours still to 20:00.
  const moved = quote("13:00")
  const full = quote("16:00")
  for (const q of [moved, full]) {
    const clamped = M.clampedSession(q.session, US)
    expect([clamped.regular.end, clamped.post.start, clamped.post.end]).toEqual([at(day, "13:00"), at(day, "13:00"), at(day, "17:00")])
    expect(clamped.pre).toBe(q.session.pre)
    expect([marketStatus(q, at(day, "14:00"), 0, calendars), marketStatus(q, at(day, "16:59"), 0, calendars)])
      .toEqual(["After hours · closed at 13:00", "After hours · closed at 13:00"])
    expect(marketStatus(q, at(day, "17:30"), 0, calendars)).toBe("Closed · opens Mon 09:30")
    expect([M.inExtendedHours(q, at(day, "16:59"), calendars), M.inExtendedHours(q, at(day, "17:30"), calendars)]).toEqual([true, false])
    expect([quoteCadence(q, at(day, "16:00"), 60, true), quoteCadence(q, at(day, "17:30"), 60, true), quoteCadence(q, at(day, "19:30"), 60, true)])
      .toEqual([60, 900, 900])
  }
  expect(M.clampedSession(moved.session, US).regular).toBe(moved.session.regular)
  // A full day, and a half day whose after hours Yahoo already ends in time, stay Yahoo's own.
  const wednesday = { pre: { start: at("2026-12-23", "04:00"), end: at("2026-12-23", "09:30") },
    regular: { start: at("2026-12-23", "09:30"), end: at("2026-12-23", "16:00") },
    post: { start: at("2026-12-23", "16:00"), end: at("2026-12-23", "20:00") } }
  expect(M.clampedSession(wednesday, US)).toBe(wednesday)
  const inTime = Object.assign(session("13:00"), { post: { start: at(day, "13:00"), end: at(day, "17:00") } })
  expect(M.clampedSession(inTime, US)).toBe(inTime)
  // Toronto has no after hours for the calendar to end: Yahoo's stand.
  const toronto = { pre: null, regular: { start: at(day, "09:30"), end: at(day, "13:00") }, post: { start: at(day, "13:00"), end: at(day, "16:30") } }
  expect(M.clampedSession(toronto, calendars.calendars.TSX)).toBe(toronto)
})

test("the very symbol typed leads the list's own longer matches, and a benchmark's words keep the benchmark first", () => {
  const rows = (query, own, found) => M.shownResults(M.leadingSymbol(query, own, found), own, found).map(r => r.symbol)
  const shell = [{ symbol: "SHEL" }, { symbol: "SHEL.L" }, { symbol: "SHELL.AS" }]
  // SHEL.L is in the list: typing SHEL asks for New York's SHEL, which leads it.
  expect(M.leadingSymbol(" shel ", [{ symbol: "SHEL.L" }], shell)).toBe("SHEL")
  expect(rows("shel", [{ symbol: "SHEL.L" }], shell)).toEqual(["SHEL", "SHEL.L", "SHELL.AS"])
  expect(rows("T", [{ symbol: "TSLA" }, { symbol: "TSM" }], [{ symbol: "TM" }, { symbol: "T" }])).toEqual(["T", "TSLA", "TSM", "TM"])
  // The list's own rows lead as before where it holds the symbol itself, where nothing matches it exactly,
  // and where the list has no match, when Yahoo's own order stands.
  expect(rows("shel.l", [{ symbol: "SHEL.L" }], shell)).toEqual(["SHEL.L", "SHEL", "SHELL.AS"])
  expect(rows("shel", [{ symbol: "SHEL" }, { symbol: "SHEL.L" }], shell)).toEqual(["SHEL", "SHEL.L", "SHELL.AS"])
  expect(rows("she", [{ symbol: "SHEL.L" }], shell)).toEqual(["SHEL.L", "SHEL", "SHELL.AS"])
  expect(rows("shel", [], [{ symbol: "SHELL.AS" }, { symbol: "SHEL" }])).toEqual(["SHELL.AS", "SHEL"])
  expect(M.leadingSymbol("", [{ symbol: "SHEL.L" }], shell)).toBe("")
  // "gold" asks for the gold future, not the company whose symbol is GOLD.
  expect(rows("gold", [{ symbol: "GC=F" }], [{ symbol: "GOLD" }, { symbol: "GLD" }])).toEqual(["GC=F", "GOLD", "GLD"])
})

test("search from All offers four examples it doesn't hold yet, and fewer once most are in it", () => {
  const offered = listed => M.examples(listed).map(b => b.symbol)
  expect(offered(["AAPL"])).toEqual(["^GSPC", "GC=F", "EURUSD=X", "^TNX"])
  expect(offered(["AAPL", "GC=F"])).toEqual(["^GSPC", "EURUSD=X", "^TNX", "CL=F"])
  const all = M.BENCHMARKS.map(b => b.symbol)
  expect(offered(all.slice(0, 10))).toEqual(all.slice(10))
  expect(offered(all)).toEqual([])
})

test("benchmarks lead on their own words, keeping a matching stock and appearing once", () => {
  const words = {
    "GC=F": ["gold"], "SI=F": ["silver"],
    "CL=F": ["oil", "wti", "wti crude", "crude", "crude oil"],
    "BZ=F": ["brent", "brent crude", "brent oil"], "NG=F": ["natural gas", "natgas", "henry hub"],
    "TTF=F": ["ttf", "dutch ttf"],
    "^TNX": ["us 10y", "10y", "10y yield", "treasury"], "^GSPC": ["s&p", "S&P 500"],
    "^NDX": ["nasdaq 100"], "DX-Y.NYB": ["dxy"],
    "EURUSD=X": ["eur/usd", "eurusd", "euro"], "USDJPY=X": ["usd/jpy", "usdjpy", "yen"]
  }
  for (const [symbol, names] of Object.entries(words)) {
    for (const name of names) expect(M.localMatches(name, [], {})).toEqual([symbol])
  }
  expect(M.localMatches(" Gold ", ["GOLD", "GC=F"], {})).toEqual(["GC=F", "GOLD"])
  expect(M.localMatches("gold mining", ["GOLD"], { GOLD: { name: "Gold Mining" } })).toEqual(["GOLD"])
})

test("a listed stock's chart opens as its symbol is typed, never on its company's name", () => {
  expect(["a", "AAP", " aapl ", "apple", "ple"].map(typed => M.symbolMatches(typed, "AAPL"))).toEqual([true, true, true, false, false])
  expect([M.symbolMatches("gold", "GC=F"), M.symbolMatches("gold", "NEM")]).toEqual([true, false])
})

test("search keeps currency pairs and continuous futures and explains dated contracts", () => {
  const found = M.parseSearch({ quotes: [
    { symbol: "GCZ27.CMX", quoteType: "FUTURE" }, { symbol: "GC=F", quoteType: "FUTURE", exchange: "CMX" },
    { symbol: "M6EH27.CME", quoteType: "FUTURE" }, { symbol: "USDJPY=X", quoteType: "CURRENCY", exchange: "CCY" },
    { symbol: "ZB=F", quoteType: "FUTURE", exchange: "CBT" }, { symbol: "DX-Y.NYB", quoteType: "INDEX", exchange: "NYB" },
    { symbol: "GC270115C00001000", quoteType: "OPTION" }, { symbol: "VFIAX", quoteType: "MUTUALFUND" }
  ] })
  expect(found.results.map(r => [r.symbol, r.exchange])).toEqual([["GC=F", "COMEX"], ["USDJPY=X", "FX"], ["ZB=F", "CBOT"], ["DX-Y.NYB", "ICE"]])
  expect(found.note).toBe("Stonks doesn't show dated futures")
})

test("indexes have no currency and keep the hours of the market they track", () => {
  for (const [symbol, exchange, currency, cal] of [
    ["^GSPC", "S&P", "USD", US], ["^FTSE", "FTSE", "GBP", calendars.calendars.LSE],
    ["^HSI", "HANG SENG", "HKD", calendars.calendars.HKEX], ["^GDAXI", "DAX", "EUR", calendars.calendars.XETRA],
    ["^VIX", "CBOE", "USD", null], ["^TNX", "CBOE", "USD", null]
  ]) {
    const q = { symbol, exchange, currency, instrumentType: "INDEX" }
    expect(M.listingMeta(q)).toBe(exchange)
    expect(M.calendarFor(calendars, q)).toBe(cal)
    expect(M.calendarLookup(calendars)(q)).toBe(cal)
  }
})

test("the four Treasury yields show thousandths of a percent and move in points", () => {
  for (const [symbol, priceHint, price, text] of [["^IRX", 4, 4.33, "4.330%"], ["^FVX", 4, 4.853, "4.853%"],
    ["^TNX", 2, 5.011, "5.011%"], ["^TYX", 2, 5.41, "5.410%"], ["^VIX", 2, 14.32, "14.32"]]) {
    const answer = chartAnswer(r => Object.assign(r.meta, { symbol, priceHint, regularMarketPrice: price, chartPreviousClose: 5,
      exchangeName: symbol === "^VIX" ? "CXI" : "CGI", instrumentType: "INDEX" }))
    const quote = M.parseChart(answer, M.centExchanges(calendars))
    const row = M.rowModel(quote, 0, "abs")
    expect(row.priceText).toBe(text)
    expect(M.shownNumber(text)).toBe(price)
    expect(M.pillPrice(quote, row)).toBe(text)
    expect(row.changeLine.endsWith(" PTS")).toBe(symbol !== "^VIX")
  }
  expect(M.blockCells("4.186%").columns).toBeGreaterThan(M.blockCells("4.186").columns)
})

test("silhouettePath merges sprites into closed, seam-free vector loops", () => {
  for (const pixels of [M.barSpriteFor(true), M.barSpriteFor(false), M.spriteFor(true, 0), M.spriteFor(false, 0),
      M.spriteFor(true, 1), M.spritePixels(M.PIN_SPRITE), M.spritePixels(M.REMOVE_SPRITE)]) {
    const path = M.silhouettePath(pixels, 1, 0, 0)
    expect(path.startsWith("M")).toBe(true)
    expect(path.endsWith("Z")).toBe(true)
    const loops = path.split("Z").filter(Boolean)
    expect(loops.length).toBeGreaterThanOrEqual(1)
    expect(loops.length).toBeLessThanOrEqual(pixels.length)
  }
  expect(M.silhouettePath(M.barSpriteFor(true), 1, 0, 0).split("Z").filter(Boolean).length).toBeLessThanOrEqual(10)
  expect(M.silhouettePath(M.barSpriteFor(false), 1, 0, 0).split("Z").filter(Boolean).length).toBe(4)
})

test("FX trades across London midnight without a bell and rests over the New York weekend", () => {
  const start = Date.parse("2026-12-22T00:00:00Z") / 1000
  const end = start + DAY - 60
  const pair = { symbol: "EURUSD=X", instrumentType: "CURRENCY", exchange: "FX", gmtoffset: 0,
    session: { regular: { start, end } }, price: 1.07, marketTime: end - 60, points: [] }
  for (const t of [end - 1800, end - 1, end, end + 60, end + 600]) {
    expect(marketStatus(pair, t, 0, calendars)).toBe("Market open")
    expect(M.bellBetween(pair, t - 1, t, calendars)).toBe("")
    expect(quoteCadence(pair, t, 60, true)).toBe(60)
  }
  expect(M.freshness({ status: "ok" }, pair, end + 61, 0, false, null, false, calendars).state).toBe("aged")
  for (const [date, clock, trading] of [["2026-12-18", "17:01", false], ["2026-12-19", "12:00", false],
    ["2026-12-20", "17:01", true], ["2026-03-15", "17:01", true]]) {
    const t = at(date, clock)
    expect(M.tradingNow(pair, t, calendars)).toBe(trading)
    expect(M.quoteCadence(pair, t, 60, false, M.calendarsAt(calendars, t)(pair))).toBe(trading ? 60 : 900)
  }
})

test("futures skip equity phases, keep the evening open across midnight and pause between sessions", () => {
  const start = at("2026-12-21", "18:00")
  const end = at("2026-12-22", "17:00")
  const midnight = at("2026-12-22", "00:00")
  const data = chartAnswer(r => {
    Object.assign(r.meta, { symbol: "ES=F", instrumentType: "FUTURE", exchangeName: "CME", exchangeTimezoneName: "America/New_York",
      gmtoffset: -18000, range: "2d", previousClose: 9, regularMarketTime: midnight + 900 })
    r.timestamp = [start, midnight, midnight + 900]
  }, [midnight - DAY, midnight].map(t => [{ start: t, end: t + DAY - 60, gmtoffset: -18000 }]))
  const q = M.parseChart(data)
  expect(M.twoDays(q, midnight + 900, calendars)).toBe(true)
  expect(q.points.map(p => p.t)).toEqual([start, midnight, midnight + 900])
  const now = midnight + 960
  expect(M.heroLines(q, M.rowModel(q, 0, "pct"), null, now, q, calendars, "pct", false).caption.label).toBe("TODAY")
  expect(M.stripLabel(M.heroLines(q, M.rowModel(q, 0, "pct"), null, now + DAY, q, calendars, "pct", false).caption.label)).toBe("Tue")
  expect(M.bellBetween(q, midnight - 1, midnight, calendars)).toBe("")
  for (const t of [midnight, at("2026-12-22", "12:30"), end - 1800]) {
    expect(marketStatus(q, t, 0, calendars)).not.toMatch(/Lunch|Power|bell/i)
    expect(quoteCadence(q, t, 60, true)).toBe(60)
  }
  expect(quoteCadence(q, end + 60, 60, true)).toBe(900)
  expect(quoteCadence(q, end + 3600, 60, true)).toBe(60)
  for (const symbol of ["YM=F", "M6E=F", "CL=F", "BZ=F", "NG=F", "HH=F", "RB=F", "HO=F"]) {
    data.chart.result[0].meta.symbol = symbol
    const micro = M.parseChart(data)
    expect(micro.points[0].t).toBe(start)
    expect(quoteCadence(micro, end + 60, 60, true)).toBe(900)
  }
})

test("futures respect a short holiday session without equity phases or bells", () => {
  const open = at("2026-12-24", "09:30")
  const close = at("2026-12-24", "13:00")
  const periods = { pre: period(open - 3600, open), regular: period(open, close), post: period(close, close + 7200) }
  for (const symbol of ["CL=F", "TTF=F"]) {
    const q = M.parseChart(chartAnswer(r => {
      delete r.meta.tradingPeriods
      Object.assign(r.meta, { symbol, instrumentType: "FUTURE", exchangeName: "NYM", exchangeTimezoneName: "America/New_York",
        gmtoffset: -18000, regularMarketTime: close, currentTradingPeriod: periods })
      r.timestamp = [open, close - 300, close]
    }), [], close + 300)
    expect([open - 60, open, close - 1, close + 60].map(t => M.sessionPhase(q, t))).toEqual(["closed", "open", "open", "closed"])
    expect(marketStatus(q, close + 60, 0, calendars)).toBe("Closed")
    expect([q.session.pre, q.session.post, q.current.pre, q.current.post, q.wholeDay]).toEqual([null, null, null, null, true])
    for (const t of [open, close]) expect(M.bellBetween(q, t - 1, t, calendars)).toBe("")
    for (const pt of [{ t: open - 60 }, { t: close + 60 }, { t: close, s: "post" }]) expect(M.pointSession(q, pt)).toBe("reg")
    const cached = { ...q, session: periods, current: periods }
    expect(marketStatus(cached, close + 60, 0, calendars)).toBe("Closed")
  }
})

test("a full calendar day from Yahoo gives neither an opening price nor a bell", () => {
  const start = at("2026-12-22", "00:00")
  const end = start + DAY - 60
  for (const [symbol, instrumentType] of [["DX-Y.NYB", "INDEX"], ["ZC=F", "FUTURE"], ["TTF=F", "FUTURE"]]) {
    const q = M.parseChart(chartAnswer(r => {
      Object.assign(r.meta, { symbol, instrumentType, exchangeTimezoneName: "America/New_York",
        gmtoffset: -18000, regularMarketTime: start + 600, regularMarketDayHigh: 11, regularMarketDayLow: 9 })
      r.timestamp = [start, start + 300, start + 600]
    }, [[{ start, end, gmtoffset: -18000 }]]))
    expect(q.dayOpen).toBeNull()
    if (symbol === "TTF=F") expect(marketStatus(q, start + 45000, 0, calendars)).toBe("Market hours unknown")
    for (const t of [start + 60, start + 45000, end - 1800, end - 60]) {
      expect(marketStatus(q, t, 0, calendars)).not.toMatch(/Lunch|Power|bell|closes in/i)
    }
    expect(M.bellBetween(q, end - 1, end, calendars)).toBe("")
    expect(quoteCadence(q, at("2026-12-25", "19:00"), 60, false)).toBe(900)
  }
})

test("log charts leave nonpositive oil prices out of the scale", () => {
  const oil = rangeAnswer(r => {
    Object.assign(r.meta, { symbol: "CL=F", instrumentType: "FUTURE", chartPreviousClose: -1 })
    r.timestamp = times(4)
    bars(r).close = [0, -2, 15, 30]
  })
  for (const range of ["5Y", "All"]) {
    const g = M.historyGeometry(M.parseHistory(oil, range))
    expect(g.points.map(p => p.p)).toEqual([15, 30])
    expect(g.points.every(p => Number.isFinite(p.y))).toBe(true)
  }
})

test("formatting", () => {
  expect(load("Format.js").duration(4200)).toBe("1h 10m")
  expect(load("Format.js").duration(300)).toBe("5m")
  expect(load("Format.js").duration(39 * 3600 + 1200)).toBe("1d 15h")
  expect(load("Format.js").duration(59)).toBe("1m")
  expect(load("Format.js").duration(1)).toBe("1m")
  expect(load("Format.js").duration(3570)).toBe("1h")
  expect(load("Format.js").duration(4141)).toBe("1h 10m")
  expect(M.money(1234.5)).toBe("1,234.50")
  expect(M.money(118204)).toBe("118,204")
  expect(M.money(undefined)).toBe("—")
  expect([M.money(83.705), M.money(-83.705), M.changeText({ abs: 1.005, pct: 0.5 }, "abs")]).toEqual(["83.71", "\u221283.71", "+1.01"])
  expect(M.pct(-1.137)).toBe("\u22121.14%")
  expect(M.pct(1267.16)).toBe("+1,267%")
  expect(M.pct(71789.6)).toBe("+71,790%")
  expect(M.pct(-999.99)).toBe("\u2212999.99%")
  expect([M.pct(999.996), M.money(9999.996), M.changeText({ abs: -9999.996, pct: -50 }, "abs")])
    .toEqual(["+1,000%", "10,000", "\u221210,000"])
  expect([9999.996, 10000, 9999.99].map(p => M.money(p, M.priceDigits(p, 2, true)))).toEqual(["10,000", "10,000", "9,999.99"])
  const pctLines = v => M.stackedPct(v).lines.join(" ")
  expect([-1.56, 0.04, 9.94, 9.96, -12.34, 123.4, 999.4, 1234.5, 9960, 54321].map(pctLines))
    .toEqual(["\u22121.6 %", "0.0 %", "+9.9 %", "+10 %", "\u221212 %", "+123 %", "+999 %", "+1.2 K%", "+10 K%", "+54 K%"])
  const shown = [[20, 21.99], [20, 18.01], [100, 109.95], [100, 90.05], [20, 21.988], [20, 20.01], [20, 19.99],
    [100, 100.05], [100, 99.95], [20, 39.99], [100, 199.95], [20, 0.01], [100, 0.05]]
    .map(([prevClose, price]) => {
      const move = M.change({ prevClose }, price).pct
      return M.pct(move) + " " + M.stackedPct(move).lines[0]
    })
  expect(shown).toEqual(["+9.95% +10", "\u22129.95% \u221210", "+9.95% +10", "\u22129.95% \u221210", "+9.94% +9.9",
    "+0.05% +0.1", "\u22120.05% \u22120.1", "+0.05% +0.1", "\u22120.05% \u22120.1",
    "+99.95% +100", "+99.95% +100", "\u221299.95% \u2212100", "\u221299.95% \u2212100"])
  const moneyLines = ([v, digits]) => M.stackedMoney(v, digits).lines.join(" ")
  expect([[-3.84, 2], [0.004, 2], [-0.67, 2], [999.994, 2], [999.996, 2], [8940, 2], [850, 0], [0.4, 0], [-12345, 0], [999600, 0], [-0.000000123, 9]]
    .map(moneyLines))
    .toEqual(["\u22123 .84", "0 .00", "\u22120 .67", "+999 .99", "+1.0 K", "+8.9 K", "+850", "0", "\u221212 K", "+1.0 M", "\u22120 .000 0001 23"])
  expect([M.stackedMoney(0.004, 2).sign, M.stackedMoney(-0.67, 2).sign, M.stackedMoney(0.4, 0).sign, M.stackedPct(0.04).sign]).toEqual([0, -1, 0, 0])
  expect([M.signedMoney(1254, 0), M.signedMoney(-2105.766, 0), M.signedMoney(0.4, 0), M.changeTone({ abs: 0.4, pct: 0.001 }, "abs", 0)])
    .toEqual(["+1,254", "\u22122,106", "0", "flat"])
  expect(M.change({ prevClose: 60429.6 }, 61684.31, 0).abs).toBe(1254)
  expect(["AAPL", "^GSPC", "^DJI", "SHEL.L", "BTC-USD", "SHIB-USD", "BRK-B", "GOOGL", "RELIANCE.NS", "^STOXX50E"]
    .map(s => M.stackedSymbol(s).join(" ")))
    .toEqual(["AAPL", "GSPC", "DJI", "SHEL .L", "BTC -USD", "SHIB -USD", "BRK -B", "GOOG L", "RELI ANCE .NS", "STOX X50E"])
  // A currency pair stacks as its two currencies; a future keeps its =F.
  expect(["EURUSD=X", "USDJPY=X", "GBPUSD=X", "CL=F"].map(s => M.stackedSymbol(s).join(" ")))
    .toEqual(["EUR USD", "USD JPY", "GBP USD", "CL=F"])
  expect(M.changeText({ abs: 0.91, pct: 0.52 }, "abs")).toBe("+0.91")
  expect(M.changeText({ abs: -1234.5, pct: -2 }, "abs")).toBe("\u22121,234.50")
  expect(M.nextChangeMode("pct")).toBe("abs")
  expect(M.nextChangeMode("abs")).toBe("pct")
  expect(M.compactNumber(52432411)).toBe("52.4M")
  expect(M.compactNumber(1234)).toBe("1K")
  expect(M.compactNumber(2.5e9)).toBe("2.5B")
  expect([999499, 999500, 999.9e6, 999.96e6, 999.9e9, 999.96e9, 4.9e12, 33.82e12, 99.996e12, 400.11e12, 999.96e12, 12345.6e12]
    .map(M.compactNumber))
    .toEqual(["999K", "1.0M", "999.9M", "1.0B", "999.9B", "1T", "4.9T", "33.82T", "100T", "400.1T", "1,000T", "12,346T"])
})

test("the change arrow tilts plainly on any move, fully at 3%, and lies level beside 0.00%", () => {
  expect([0, 0.004, null].map(M.arrowAngle)).toEqual([0, 0, 0])
  expect(M.arrowAngle(0.01)).toBeGreaterThan(25)
  expect(M.arrowAngle(-0.01)).toBeLessThan(-25)
  expect([1, 2].map(M.arrowAngle).every(angle => angle < 45)).toBe(true)
  expect([3, 12, -3, -12].map(M.arrowAngle)).toEqual([45, 45, -45, -45])
})

test("each look has one sign language", () => {
  expect(M.lookSigns("+2.55%", false)).toBe("+2.55%")
  expect(M.lookSigns("\u22120.59%", false)).toBe("\u22120.59%")
  expect(M.lookSigns("+2.55%", true)).toBe("▲2.55%")
  expect(M.lookSigns("\u22120.59%", true)).toBe("▼0.59%")
  expect(M.lookSigns("—", true)).toBe("—")
})

test("an unknown chart direction stays unset, and a flat day draws the plain bull", () => {
  const unknown = M.rowModel(openDay(100, null), 0, "pct")
  expect(unknown.dayUp).toBeNull()
  expect(M.animalKind(unknown)).toBe("")
  const flat = M.rowModel(openDay(100.001, 100), 0, "pct")
  expect(flat.tone).toBe("flat")
  expect([M.animalKind(flat), M.headerAnimal(flat), M.headerAnimal(unknown)]).toEqual(["plain", "plain", "plain"])
  expect(M.animalKind(M.rowModel(openDay(110, 100), 0, "pct"))).toBe("bull")
})

test("HTTP status codes and Retry-After headers classify into Stonks answer kinds", () => {
  expect([
    M.answerKind(200, false),
    M.answerKind(404, false),
    M.answerKind(401, false),
    M.answerKind(429, false),
    M.answerKind(503, false),
    M.answerKind(502, false),
    M.answerKind(0, false),
    M.answerKind(200, true)
  ]).toEqual(["ok", "missing", "missing", "refused", "refused", "bad", "none", "bad"])
  const date = Date.parse("Wed, 21 Oct 2026 07:28:00 GMT") / 1000
  expect([
    M.retrySeconds("30", date),
    M.retrySeconds("Wed, 21 Oct 2026 07:28:00 GMT", date - 90),
    M.retrySeconds("Wed, 21 Oct 2026 07:20:00 GMT", date - 90),
    M.retrySeconds("soon", date)
  ]).toEqual([30, 90, 0, 0])
})

test("a settled future never reads flat on Yahoo's moved-on previous close: it keeps the close held while its day traded, else shows no move", () => {
  const cents = M.centExchanges(calendars)
  const p = (start, end) => ({ timezone: "EST", start, end, gmtoffset: -18000 })
  // Thursday 24 December 2026, a half day: Yahoo's session 09:30 to 13:00 New York, after a calendar day of bars.
  const OPEN = 1798122600, CLOSE = 1798135200
  const answer = (meta, bars) => ({ chart: { result: [{
    meta: Object.assign({ instrumentType: "FUTURE", exchangeTimezoneName: "America/New_York", timezone: "EST", gmtoffset: -18000,
      currency: "USD", priceHint: 2, range: "2d", dataGranularity: "5m", firstTradeDate: 969249600,
      currentTradingPeriod: { pre: p(1798088400, OPEN), regular: p(OPEN, CLOSE), post: p(CLOSE, 1798174740) },
      tradingPeriods: [[p(1798002000, 1798088340)], [p(OPEN, CLOSE)]] }, meta),
    timestamp: bars.map(b => b[0]),
    indicators: { quote: [{ open: bars.map(b => b[1]), close: bars.map(b => b[2]), high: bars.map(b => Math.max(b[1], b[2])),
      low: bars.map(b => Math.min(b[1], b[2])), volume: bars.map(b => b[3]) }] }
  }] } })
  // As Yahoo answered on Friday 25 December, a holiday: each future's price, its time, the chart previous close
  // beside it, and bars of the day before and of the session. `base` is the close the session counted from.
  const futures = [
    { symbol: "ES=F", exchangeName: "CME", price: 7494.25, time: 1798136099, chartPreviousClose: 7441.5, base: 7441.5, move: "+0.71%",
      bars: [[1798087800, 7453.75, 7454.5, 158], [1798088100, 7454.5, 7454.75, 260], [OPEN, 7461.5, 7468.25, 23658], [OPEN + 300, 7468.5, 7476.75, 15070],
        [1798128900, 7494.75, 7494.25, 5351], [CLOSE - 300, 7490.25, 7496.5, 45517], [CLOSE, 7496.5, 7493.5, 23229]] },
    { symbol: "CL=F", exchangeName: "NYM", price: 80.93, time: 1798137899, chartPreviousClose: 81.29, base: 81.29, move: "\u22120.44%",
      bars: [[1798087800, 80.86, 80.85, 145], [1798088100, 80.85, 80.84, 26], [OPEN, 80.36, 80.63, 1295], [OPEN + 300, 80.63, 80.58, 1211],
        [1798128900, 80.91, 81, 796], [CLOSE - 300, 80.7, 80.53, 807], [CLOSE, 80.52, 80.58, 1074]] },
    { symbol: "GC=F", exchangeName: "CMX", price: 3646.7, time: 1798137897, chartPreviousClose: 3618.6, base: 3618.6, move: "+0.78%",
      bars: [[1798087800, 3654.6, 3656.6, 295], [1798088100, 3657.1, 3657.5, 163], [OPEN, 3651.8, 3646.5, 562], [OPEN + 300, 3646.5, 3649, 304],
        [1798128900, 3647.7, 3650.4, 262], [CLOSE - 300, 3643.2, 3644.8, 258], [CLOSE, 3645.2, 3646.1, 327]] },
    // Its chart previous close, 90.65, was no close of the day before, whose bars ended near 88.5.
    { symbol: "BZ=F", exchangeName: "NYM", price: 88.22, time: 1798137817, chartPreviousClose: 90.65, base: 88.47, move: "\u22120.28%",
      bars: [[1798087800, 87.79, 87.82, 13], [1798088100, 87.79, 87.79, 1], [OPEN, 87.6, 87.8, 490], [OPEN + 300, 87.8, 87.75, 378],
        [1798128900, 88.12, 88.17, 158], [CLOSE - 300, 87.84, 87.73, 88], [CLOSE, 87.7, 87.78, 191]] }
  ]
  const holiday = 1798234200 // Friday 25 December, 16:30 New York
  const shown = quote => {
    const row = M.rowModel(quote, 0, "pct", null)
    return [row.priceText, row.changeText, M.heroLines(quote, row, null, holiday, quote, calendars, "pct", false).caption.label]
  }
  for (const f of futures) {
    const meta = { symbol: f.symbol, exchangeName: f.exchangeName, regularMarketPrice: f.price, regularMarketTime: f.time,
      previousClose: f.price, chartPreviousClose: f.chartPreviousClose }
    const settled = () => M.parseChart(answer(meta, f.bars), cents, holiday, null, f.symbol)
    const priceText = M.money(f.price, 2)

    // Read cold, with no close held: no move, never flat, never the chart previous close.
    const cold = M.carryClose(null, settled(), calendars, holiday)
    expect([cold.price, cold.prevClose, cold.wholeDay]).toEqual([f.price, null, true])
    expect(shown(cold)).toEqual([priceText, "—", ""])
    expect(marketStatus(cold, holiday, 0, calendars)).toBe("Closed")
    // With no close known, the chart draws no dashed line, and no legend names one.
    expect([M.hasBaseline(M.chartGeometry(cold, calendars)), M.scrubLegend(cold, 0, M.exchangeDay(cold, holiday, calendars), calendars)]).toEqual([false, ""])
    // Still none on the next answer, and none from a quote held from before, flat on the moved-on close.
    expect(M.carryClose(cold, settled(), calendars, holiday + 900).prevClose).toBeNull()
    const before = Object.assign({}, cold, { prevClose: f.price })
    expect(M.carryClose(before, settled(), calendars, holiday).prevClose).toBeNull()

    // Held from the session: an answer while it traded named the close it counted from.
    const midday = OPEN + 6300
    const trading = M.carryClose(null, M.parseChart(answer(Object.assign({}, meta, { regularMarketPrice: f.bars[4][2], regularMarketTime: midday,
      previousClose: f.base }), f.bars.slice(0, 5)), cents, midday + 5, null, f.symbol), calendars, midday + 5)
    expect([trading.prevClose, trading.wholeDay]).toEqual([f.base, false])
    const kept = M.carryClose(trading, settled(), calendars, holiday)
    expect([kept.price, kept.prevClose]).toEqual([f.price, f.base])
    expect(shown(kept)).toEqual([priceText, f.move, "THU"])
    expect(M.scrubLegend(kept, 0, M.exchangeDay(kept, holiday, calendars), calendars)).toBe("┄ PREV CLOSE " + M.money(f.base, 2))
    // The answers after it keep it too, as the same quote.
    const again = M.carryClose(kept, settled(), calendars, holiday + 900)
    expect(again.prevClose).toBe(f.base)
    expect(M.sameQuote(again, kept)).toBe(true)

    // The next session counts from Yahoo's own previous close again: this day's settle.
    const reopen = 1798498800 // Sunday 27 December, 18:00 New York
    const next = M.carryClose(kept, M.parseChart(answer(Object.assign({}, meta, { regularMarketPrice: f.price * 1.01, regularMarketTime: reopen + 600,
      currentTradingPeriod: { regular: p(1798434000, 1798520340) }, tradingPeriods: [[p(OPEN, CLOSE)], [p(1798434000, 1798520340)]] }),
      f.bars.concat([[reopen, f.price, f.price * 1.005, 10], [reopen + 300, f.price * 1.005, f.price * 1.01, 12]])), cents, reopen + 660, null, f.symbol),
      calendars, reopen + 660)
    expect([next.prevClose, next.wholeDay]).toEqual([f.price, false])
  }

  const es = futures[0]
  const esMeta = { symbol: "ES=F", exchangeName: "CME", regularMarketPrice: es.price, regularMarketTime: es.time, previousClose: es.price, chartPreviousClose: 7441.5 }
  // While the session trades, a price back at the previous close is flat, and says so.
  const touching = M.parseChart(answer(Object.assign({}, esMeta, { regularMarketTime: OPEN + 6300 }), es.bars.slice(0, 5)), cents, OPEN + 6305, null, "ES=F")
  expect([touching.prevClose, touching.wholeDay, M.rowModel(touching, 0, "pct", null).changeText]).toEqual([es.price, false, "0.00%"])
  // A settled day that traded at one price alone was flat.
  const still = es.bars.map(b => [b[0], es.price, es.price, b[3]])
  expect(M.rowModel(M.parseChart(answer(esMeta, still), cents, holiday, null, "ES=F"), 0, "pct", null).changeText).toBe("0.00%")
  // A stock's close is its exchange's, which Yahoo's previous close stays before: its flat day stands.
  const stock = M.parseChart(answer(Object.assign({}, esMeta, { symbol: "SPY", instrumentType: "ETF", exchangeName: "PCX" }), es.bars), cents, holiday, null, "SPY")
  expect([stock.prevClose, M.rowModel(stock, 0, "pct", null).changeText]).toEqual([es.price, "0.00%"])

  // A weekend, in the shape Yahoo sends an ordinary Globex day: a calendar day of bars, read from the evening open.
  const friday = Date.parse("2026-12-18T05:00:00Z") / 1000
  const lastTrade = Date.parse("2026-12-18T21:59:00Z") / 1000
  const week = (price, prev, time, received) => M.parseChart(answer({ symbol: "ES=F", exchangeName: "CME", regularMarketPrice: price, regularMarketTime: time,
    previousClose: prev, chartPreviousClose: 7300, currentTradingPeriod: { regular: p(friday, friday + DAY - 60) },
    tradingPeriods: [[p(friday - DAY, friday - 60)], [p(friday, friday + DAY - 60)]] },
    [[friday + 36000, 7400, 7410, 900], [friday + 36300, 7410, 7405, 800], [lastTrade - 240, 7405, 7420, 700]]), cents, received, null, "ES=F")
  const saturday = Date.parse("2026-12-19T15:00:00Z") / 1000
  const duringFriday = M.carryClose(null, week(7405, 7380, friday + 36400, friday + 36405), calendars, friday + 36405)
  const overWeekend = week(7420, 7420, lastTrade, saturday)
  expect([duringFriday.prevClose, overWeekend.prevClose, overWeekend.wholeDay]).toEqual([7380, null, true])
  expect(M.carryClose(duringFriday, overWeekend, calendars, saturday).prevClose).toBe(7380)
  expect(M.rowModel(M.carryClose(null, overWeekend, calendars, saturday), 0, "pct", null).changeText).toBe("—")
})

test("on a US holiday FX and Globex are open only while they trade, and rest once they stop", () => {
  const weekDay = (start) => ({ regular: { start, end: start + DAY - 60 } })
  const pair = lastTrade => ({ symbol: "EURUSD=X", instrumentType: "CURRENCY", exchange: "FX", gmtoffset: 0, zoneName: "GMT",
    session: weekDay(Date.parse("2026-12-25T00:00:00Z") / 1000), price: 1.0716, marketTime: lastTrade, points: [] })
  const future = lastTrade => ({ symbol: "ES=F", instrumentType: "FUTURE", exchange: "CME", gmtoffset: -18000, timezoneName: "America/New_York",
    session: { regular: { start: at("2026-11-25", "18:00"), end: at("2026-11-26", "17:00") } }, price: 7494.25, marketTime: lastTrade, points: [] })
  const cadence = (q, now) => M.quoteCadence(q, now, 60, true, M.calendarsAt(calendars, now)(q))
  const reads = (q, now) => [marketStatus(q, now, 0, calendars), M.tradingNow(q, now, calendars), cadence(q, now)]
  const open = ["Market open", true, 60]

  // Christmas Day 2026, a Friday: EUR/USD last traded at 02:49 New York time.
  const christmas = pair(at("2026-12-25", "02:49"))
  expect(reads(christmas, at("2026-12-25", "02:55"))).toEqual(open)
  expect(reads(christmas, at("2026-12-25", "03:04"))).toEqual(open)
  expect(reads(christmas, at("2026-12-25", "03:05"))).toEqual(["Christmas Day", false, 900])
  expect(reads(christmas, at("2026-12-25", "16:30"))).toEqual(["Christmas Day", false, 900])
  expect(M.statusForms(christmas, at("2026-12-25", "16:30"), 0, calendars)).toEqual(["Christmas Day", "Closed"])
  expect(reads(christmas, at("2026-12-25", "17:30"))).toEqual(["Weekend", false, 900])
  // Its price keeps its own time while it still counts as trading, and none once it rests.
  const said = now => M.freshnessText(M.freshness({ status: "ok", receivedAt: now, answeredAt: now }, christmas, now, 0, false, null, false, calendars), christmas, calendars)
  expect([said(at("2026-12-25", "03:00")), said(at("2026-12-25", "16:30"))]).toEqual(["AS OF 07:49 GMT", ""])
  // The day begins the evening before: Christmas Eve's evening is Christmas Day's.
  expect(reads(pair(at("2026-12-24", "16:59")), at("2026-12-24", "17:10"))).toEqual(open)
  expect(reads(pair(at("2026-12-24", "16:59")), at("2026-12-24", "19:00"))).toEqual(["Christmas Day", false, 900])
  expect(reads(pair(at("2026-12-24", "18:55")), at("2026-12-24", "19:00"))).toEqual(open)
  // New Year's Day 2027, a Friday.
  expect(reads(pair(at("2026-12-31", "16:58")), at("2027-01-01", "12:00"))).toEqual(["New Year's Day", false, 900])

  // Thanksgiving: a pair trades all day, and Globex halts at 13:00.
  expect(reads(pair(at("2026-11-26", "11:59")), at("2026-11-26", "12:00"))).toEqual(open)
  const es = future(at("2026-11-26", "13:00"))
  expect(reads(future(at("2026-11-26", "11:59")), at("2026-11-26", "12:00"))).toEqual(open)
  expect(reads(es, at("2026-11-26", "13:14"))).toEqual(open)
  expect(reads(es, at("2026-11-26", "13:16"))).toEqual(["Thanksgiving Day", false, 900])
  expect(reads(es, at("2026-11-26", "17:30"))).toEqual(["Closed", false, 900])
  // Its evening is Friday's day, which trades by the clock again.
  expect(reads(es, at("2026-11-26", "18:05"))).toEqual(open)

  // A week that opens on a Monday holiday starts by the clock, as any Sunday evening does, then waits for a trade.
  const friday = at("2027-01-15", "16:59")
  expect(reads(pair(friday), at("2027-01-17", "17:05"))).toEqual(open)
  expect(reads(pair(friday), at("2027-01-17", "17:16"))).toEqual(["Martin Luther King, Jr. Day", false, 900])
  expect(reads(pair(at("2027-01-17", "17:12")), at("2027-01-17", "17:16"))).toEqual(open)
  expect(reads(pair(at("2027-01-18", "09:58")), at("2027-01-18", "10:00"))).toEqual(open)
  // An ordinary Sunday evening and weekday read the clock alone, however old the price.
  expect(reads(pair(at("2026-12-18", "16:59")), at("2026-12-20", "17:30"))).toEqual(open)
  expect(reads(pair(at("2026-12-18", "16:59")), at("2026-12-22", "12:00"))).toEqual(open)
  expect(reads(future(at("2026-12-18", "16:59")), at("2026-12-22", "12:00"))).toEqual(open)

  // A future whose hours Stonks doesn't know says so on a holiday too.
  const ttf = { symbol: "TTF=F", instrumentType: "FUTURE", exchange: "NYMEX", gmtoffset: -18000,
    session: weekDay(at("2026-12-25", "00:00")), price: 63.871, marketTime: at("2026-12-24", "07:10"), points: [] }
  expect(marketStatus(ttf, at("2026-12-25", "12:00"), 0, calendars)).toBe("Market hours unknown")
})

test("settled FX and Globex rows wait for Sunday's New York open across both clock changes", () => {
  const fx = { symbol: "EURUSD=X", instrumentType: "CURRENCY", exchange: "FX" }
  const gold = { symbol: "GC=F", instrumentType: "FUTURE", exchange: "COMEX" }
  const es = { symbol: "ES=F", instrumentType: "FUTURE", exchange: "CME" }
  const utc = time => Date.parse(time + ":00Z") / 1000
  const quiet = (quote, receivedAt, now) => M.quietUntil(quote, receivedAt, now, M.calendarsAt(calendars, now)(quote))
  for (const [close, sunday] of [
    [utc("2026-03-06T22:00"), utc("2026-03-08T21:00")],
    [utc("2026-10-30T21:00"), utc("2026-11-01T22:00")]
  ]) {
    const settled = close + M.SETTLED
    for (const [quote, open] of [[fx, sunday], [gold, sunday + 3600], [es, sunday + 3600]]) {
      for (const now of [settled, close + 86400, open - 1]) {
        expect(quiet(quote, settled - 1, now)).toBe(0)
        expect(quiet(quote, settled, now)).toBe(open)
      }
      expect(quiet(quote, settled, open)).toBe(0)
    }
  }
})

test("a clock change on Sunday leaves the 18:00 Globex open and midnight trading intact", () => {
  for (const [date, before, after] of [["2026-03-08", -5, -4], ["2026-11-01", -4, -5]]) {
    const midnight = Date.parse(date + "T00:00:00Z") / 1000
    const open = midnight + (18 - after) * 3600
    const end = open + 6 * 3600 - 60
    const day = { start: midnight - before * 3600, end, gmtoffset: before * 3600 }
    for (const symbol of ["CL=F", "TTF=F"]) {
      const q = M.parseChart(chartAnswer(r => {
        Object.assign(r.meta, { symbol, instrumentType: "FUTURE", exchangeName: "NYM", exchangeTimezoneName: "America/New_York",
          gmtoffset: after * 3600, regularMarketTime: open + 600 })
        r.timestamp = [open, open + 300, open + 600]
      }, [[day]]))
      const status = symbol === "CL=F" ? "Market open" : "Market hours unknown"
      expect(marketStatus(q, open + 600, 0, calendars)).toBe(status)
      expect(marketStatus(q, end + 10, 0, calendars)).toBe(status)
      expect(quoteCadence(q, end + 10, 60, true)).toBe(60)
      if (symbol === "CL=F") {
        expect(q.session.regular.start).toBe(open)
        expect(load("Quote.js").clockAt(q, open).offset).toBe(after * 3600)
        const short = { start: open, end: open + 23 * 3600 - 60 }
        expect(M.weekly({ ...q, session: { regular: short } })).toBe(false)
      }
    }
  }
})

test("Globex rests after the settled close until 18:00, while FX keeps trading", () => {
  const fx = { symbol: "EURUSD=X", instrumentType: "CURRENCY", exchange: "FX" }
  const es = { symbol: "ES=F", instrumentType: "FUTURE", exchange: "CME" }
  const utc = time => Date.parse(time + ":00Z") / 1000
  const quiet = (quote, receivedAt, now) => M.quietUntil(quote, receivedAt, now, M.calendarsAt(calendars, now)(quote))
  const answered = t => ({ status: "ok", receivedAt: t, answeredAt: t })
  const close = utc("2026-12-22T22:00")
  const open = close + 3600
  const settled = close + M.SETTLED
  const rows = { fx, es }
  const due = (now, last) => M.quotesDue(["fx", "es"], { fx: answered(now - 60), es: answered(last) },
    {}, rows, [], "", now, 60, M.calendarsAt(calendars, now))
  expect(due(close - 1, close - 61).due).toEqual(["fx", "es"])
  expect(due(settled, close).due).toEqual(["fx", "es"])
  expect(quiet(es, settled - 1, open - 1)).toBe(0)
  expect(quiet(es, settled, settled)).toBe(open)
  expect(due(open - 1, settled)).toEqual({ due: ["fx"], next: open })
  expect(due(open, settled).due).toEqual(["fx", "es"])
  expect(due(open + 60, open).due).toEqual(["fx", "es"])
})

test("a spark day keeps the last chart's verdict, and a jump past it waits for a chart", () => {
  const t0 = 1791386400
  const closes = [100, 100.1, 100, 100.1, 100, 103, 100.1, 100, 100.1, 100, 100.1, 100]
  const answer = (cs, withOpens) => {
    const ts = cs.map((c, i) => t0 + i * 300)
    const quote = { close: cs }
    if (withOpens) quote.open = cs.map((c, i) => i === 6 ? 100 : i > 0 ? cs[i - 1] : c)
    return { meta: { symbol: "AAA", instrumentType: "EQUITY", exchangeName: "NMS", priceHint: 2,
      regularMarketPrice: cs[cs.length - 1], regularMarketTime: ts[ts.length - 1], chartPreviousClose: 100,
      currentTradingPeriod: { regular: { start: t0, end: t0 + 23400 } } },
      timestamp: ts, indicators: { quote: [quote] } }
  }
  const chart = M.parseChart({ chart: { result: [answer(closes, true)] } }, [])
  expect(chart.droppedTimes).toEqual([t0 + 5 * 300])
  const same = M.sparkQuote(answer(closes, false), chart.verdict, [])
  expect([same.unjudged, same.quote.droppedTimes, same.quote.points.length]).toEqual([false, [t0 + 5 * 300], 11])
  expect(M.sparkQuote(answer(closes, false), null, []).unjudged).toBe(true)
  const later = closes.concat([100.1, 100, 100.1, 100, 100.1])
  const settled = M.parseChart({ chart: { result: [answer(later, true)] } }, []).verdict
  expect(M.sparkQuote(answer(later.concat([100, 100.1]), false), settled, []).unjudged).toBe(false)
  expect(M.sparkQuote(answer(later.concat([104, 100.1]), false), settled, []).unjudged).toBe(true)
  expect(M.sparkQuote(answer(later.concat([104]), false), settled, []).unjudged).toBe(false)
  const revised = (at, price) => later.map((c, i) => i === at ? price : c)
  expect(M.sparkQuote(answer(revised(3, 103), false), settled, []).unjudged).toBe(true)
  expect(M.sparkQuote(answer(revised(5, 100), false), settled, []).unjudged).toBe(true)
  expect(M.sparkQuote(answer(revised(4, 100.3), false), settled, []).unjudged).toBe(true)
  expect(M.sparkQuote(answer(revised(14, 100.4), false), settled, []).unjudged).toBe(true)
  expect(M.sparkQuote(answer(revised(3, 100.1004), false), settled, []).unjudged).toBe(false)
  const gap = answer(later, true)
  gap.indicators.quote[0].close = later.map((c, i) => i === 9 ? null : c)
  const holed = M.parseChart({ chart: { result: [gap] } }, []).verdict
  expect(M.sparkQuote(answer(later, false), holed, []).unjudged).toBe(true)
  const days = M.sparkResults({ spark: { result: [{ symbol: "AAA", response: [answer(closes, false)] }] } })
  expect(Object.keys(days)).toEqual(["AAA"])
})

test("a spark day takes its open from the chart of the same session, and waits for a chart once its session opens", () => {
  const day = (start, cs, withOpens) => {
    const ts = cs.map((c, i) => start + i * 300)
    const quote = { close: cs }
    if (withOpens) quote.open = cs.map(c => c - 1)
    return { meta: { symbol: "AAA", instrumentType: "EQUITY", exchangeName: "NMS", priceHint: 2,
      regularMarketPrice: cs[cs.length - 1], regularMarketTime: ts[ts.length - 1], chartPreviousClose: 90,
      regularMarketDayHigh: 200, regularMarketDayLow: 50,
      currentTradingPeriod: { regular: { start: start, end: start + 23400 } } },
      timestamp: ts, indicators: { quote: [quote] } }
  }
  const monday = 1791386400
  const chart = M.parseChart({ chart: { result: [day(monday, [100, 100.1, 100.2], true)] } }, [])
  expect(chart.dayOpen).toBe(99)
  const same = M.sparkQuote(day(monday, [100, 100.1, 100.2, 100.1], false), chart.verdict, [])
  expect([same.unjudged, same.quote.dayOpen]).toEqual([false, 99])
  const tuesday = M.sparkQuote(day(monday + 86400, [104, 105], false), chart.verdict, [])
  expect([tuesday.unjudged, tuesday.quote.dayOpen]).toEqual([false, null])
  const quiet = M.sparkQuote(day(monday + 86400, [104, 104.1, 104.2], false), chart.verdict, [], undefined, undefined, false)
  expect([quiet.unjudged, quiet.quote.dayOpen]).toEqual([false, null])
  const jumped = M.sparkQuote(day(monday + 86400, [104, 106, 106.1], false), chart.verdict, [], undefined, undefined, false)
  expect(jumped.unjudged).toBe(true)
  const volDay = (cs, withOpens) => {
    const d = day(monday, cs, withOpens)
    if (withOpens) d.indicators.quote[0].volume = cs.map(() => 5000)
    return d
  }
  const tradedVerdict = M.parseChart({ chart: { result: [volDay([100, 102, 102.1], true)] } }, []).verdict
  expect(tradedVerdict.settled).toBe(monday + 300)
  expect(M.sparkQuote(volDay([100, 102, 102.1, 102.2], false), tradedVerdict, [], undefined, undefined, false).unjudged).toBe(false)
})

test("a price Yahoo stamps in a US stock's night is set aside as its answer is read, so the night stays Robinhood's and the pill keeps the day", () => {
  const mon = c => at("2026-11-30", c)
  const tue = c => at("2026-12-01", c)
  const est = (start, end) => ({ start, end, gmtoffset: -18000, timezone: "EST" })
  const day = d => ({ pre: est(d("04:00"), d("09:30")), regular: est(d("09:30"), d("16:00")), post: est(d("16:00"), d("20:00")) })
  const sent = [[mon("04:00"), 99.5], [mon("09:30"), 100.2], [mon("09:35"), 100.4], [mon("15:55"), 100], [mon("19:50"), 100], [mon("19:55"), 101],
    [mon("20:00"), 100], [mon("20:05"), 100.6], [mon("21:00"), 100.8], [mon("23:55"), 101.2], [tue("03:55"), 101.4], [tue("04:00"), 101.5], [tue("04:05"), 101.6]]
  const answer = (until, days, exchangeName = "NMS", withOpens = true) => {
    const bars = sent.filter(([t]) => t <= until)
    const quote = { close: bars.map(([, p]) => p) }
    if (withOpens) quote.open = bars.map(([t, p], i) => t === mon("20:00") ? 100 : i > 0 ? bars[i - 1][1] : p)
    const list = name => days.map(d => [day(d)[name]])
    return { meta: { symbol: "NITE", instrumentType: "EQUITY", exchangeName, priceHint: 2, gmtoffset: -18000, range: days.length > 1 ? "2d" : "1d",
      regularMarketPrice: 100, regularMarketTime: mon("16:00"), chartPreviousClose: 99, previousClose: 99, regularMarketDayHigh: 100.6, regularMarketDayLow: 99.8,
      currentTradingPeriod: day(days.at(-1)), tradingPeriods: { pre: list("pre"), regular: list("regular"), post: list("post") } },
      timestamp: bars.map(([t]) => t), indicators: { quote: [quote] } }
  }
  const nightOf = listing => M.yahooNight(listing, calendars)
  const times = q => q.points.map(p => p.t)
  const monday = [mon("04:00"), mon("09:30"), mon("09:35"), mon("15:55"), mon("19:50"), mon("19:55")]
  const evening = M.parseChart({ chart: { result: [answer(mon("21:00"), [mon])] } }, [], mon("21:05"), nightOf)
  expect(times(evening)).toEqual(monday)
  const robinhood = [{ t: mon("20:00"), p: 100.1, s: "overnight" }, { t: mon("20:05"), p: 100.3, s: "overnight" }]
  const { day: drawn, latest } = M.dayChart(evening, { bars: robinhood, through: mon("20:05") }, calendars, mon("21:05"))
  expect(drawn.points.filter(p => p.t >= mon("19:55")).map(p => [p.t, p.p, p.s])).toEqual([[mon("19:55"), 101, "post"]].concat(robinhood.map(b => [b.t, b.p, b.s])))
  const newest = M.newestTrade(evening, latest, calendars, drawn)
  expect([newest.p, newest.phase, newest.joined]).toEqual([100.3, "overnight", true])
  const spark = M.sparkQuote(answer(mon("21:00"), [mon], "NMS", false), evening.verdict, [], mon("21:05"), nightOf)
  expect(times(spark.quote)).toEqual(monday)
  const dawn = M.parseChart({ chart: { result: [answer(tue("04:05"), [mon, tue])] } }, [], tue("05:00"), nightOf)
  expect(times(dawn)).toEqual(monday.concat([tue("04:00"), tue("04:05")]))
  const london = M.parseChart({ chart: { result: [answer(mon("21:00"), [mon], "LSE")] } }, [], mon("21:05"), nightOf)
  expect(times(london)).toContain(mon("21:00"))
})

test("a screenshot's file name carries only its symbol's letters, digits, dots, and dashes, so no symbol names another folder", () => {
  expect(M.fileSymbol("AAPL")).toBe("aapl")
  expect(M.fileSymbol("^GSPC")).toBe("gspc")
  expect(M.fileSymbol("BRK-B")).toBe("brk-b")
  expect(M.fileSymbol("7203.T")).toBe("7203.t")
  for (const symbol of ["../../.ssh/id_rsa", "a/../../b", "/etc/passwd", "..", "$(rm -rf ~)", "x\ny", "AAPL;ls *"]) {
    const name = "stonks-" + M.fileSymbol(symbol) + "-2026-10-21_15-11-03.png"
    expect([symbol, /^[a-z0-9.-]+$/.test(M.fileSymbol(symbol)), name.includes("/")]).toEqual([symbol, true, false])
  }
  expect(M.fileSymbol("../../.ssh/id_rsa")).toBe(".....sshidrsa")
  expect(M.fileSymbol("^/")).toBe("chart")
  expect(M.fileSymbol("A".repeat(500)).length).toBe(32)
})

test("a shared quarter dates the price, and ALL counts the move from its first year", () => {
  const quote = { priceDigits: 2, currency: "USD" }
  const times = ["1986-03", "2008-12", "2026-09"].map(m => Date.parse(m + "-01T05:00Z") / 1000)
  const history = M.parseHistory(historyBody({ meta: { dataGranularity: "3mo" }, timestamp: times }), "All")
  const share = load("Figures.js")
  const words = share.words({ quote, history, scrubT: times[1] })
  expect(words.when).toBe("Dec 2008–Feb 2009")
  expect(share.span("ALL", history)).toBe("Since 1986")
})

function historyBody(overrides) {
  const meta = { symbol: "AAPL", currency: "USD", gmtoffset: -14400, chartPreviousClose: 200, firstTradeDate: 345459600, ...(overrides.meta || {}) }
  const quote = {
    open: [1, 2, 3],
    high: [1.1, 2.1, 3.1],
    low: [0.9, 1.9, 2.9],
    close: [1, 2, 3],
    volume: [10, 20, 30],
    ...(overrides.quote || {})
  }
  return {
    chart: {
      result: [{
        meta,
        timestamp: overrides.timestamp || [100, 200, 300],
        indicators: { quote: [quote] }
      }]
    }
  }
}

test("parseHistory filters intraday trades but leaves daily reversals untouched", () => {
  const common = {
    timestamp: [100, 200, 300],
    quote: { open: [100, 100, 100], close: [100, 96, 100], high: [101, 97, 101], low: [95, 95, 99], volume: [10, 0, 10] }
  }
  const intraday = M.parseHistory(historyBody({ ...common, meta: { dataGranularity: "15m" } }), "1W")
  const daily = M.parseHistory(historyBody({ ...common, meta: { dataGranularity: "1d" } }), "1M")
  expect(intraday.bars.map(bar => bar.c)).toEqual([100, 100])
  expect(daily.bars.map(bar => bar.c)).toEqual([100, 96, 100])
})

test("parseHistory drops null closes, and without a previous close the first close is the baseline", () => {
  const hist = M.parseHistory(historyBody({
    meta: { chartPreviousClose: "nope" },
    quote: { close: [1, null, 3] }
  }), "1Y")
  expect(hist.bars.map(b => b.t)).toEqual([100, 300])
  expect(hist.bars.map(b => b.c)).toEqual([1, 3])
  expect(hist.baseline).toBe(1)

  const first = Date.parse("1984-12-01T05:00Z") / 1000
  const quarters = historyBody({
    meta: { symbol: "^GSPC", chartPreviousClose: 17.66, firstTradeDate: Date.parse("1927-12-30T14:30Z") / 1000, dataGranularity: "3mo" },
    timestamp: [first, first + 90 * DAY], quote: { close: [181.17999267578125, 189.5500030517578] }
  })
  const all = M.parseHistory(quarters, "All")
  expect(all.baseline).toBe(all.bars[0].c)
  expect(M.historyBarAt(all, 0)).toEqual(all.bars[0])
  expect(M.parseHistory(quarters, "5Y").baseline).toBe(17.66)
  quarters.chart.result[0].meta.firstTradeDate = first - 90 * DAY
  expect(M.parseHistory(quarters, "All").baseline).toBe(17.66)
})

test("parseHistory drops a duplicate of the last bar", () => {
  const hist = M.parseHistory(historyBody({
    timestamp: [100, 200, 200],
    quote: {
      open: [1, 2, 2],
      high: [1.1, 2.1, 2.2],
      low: [0.9, 1.9, 1.8],
      close: [1, 2, 2.05],
      volume: [10, 20, 21]
    }
  }), "1Y")
  expect(hist.bars).toEqual([
    { t: 100, o: 1, h: 1.1, l: 0.9, c: 1, v: 10 },
    { t: 200, o: 2, h: 2.2, l: 1.8, c: 2.05, v: 21 }
  ])
})

test("coverage is short only when the response begins within one interval of listing", () => {
  const base = { interval: "1d", baseline: 10, firstTradeDate: 100, bars: [{ t: 100, h: 11, l: 9, c: 10 }] }
  expect(M.periodStats(base).coverage.short).toBe(true)
  expect(M.periodStats({ ...base, bars: [{ ...base.bars[0], t: 100 + DAY }] }).coverage.short).toBe(true)
  expect(M.periodStats({ ...base, bars: [{ ...base.bars[0], t: 101 + DAY }] }).coverage.short).toBe(false)
  expect(M.periodStats({ ...base, interval: "1wk", bars: [{ ...base.bars[0], t: 100 - 3 * DAY }] }).coverage.short).toBe(true)
  expect(M.periodStats({ ...base, interval: "1wk", bars: [{ ...base.bars[0], t: 100 - 8 * DAY }] }).coverage.short).toBe(false)
  expect(M.periodStats({ ...base, firstTradeDate: null }).coverage.short).toBe(false)
})

test("a response with no bars draws nothing and claims nothing", () => {
  const empty = M.parseHistory({ chart: { result: [{ meta: { symbol: "NEW", chartPreviousClose: 10 }, indicators: { quote: [{}] } }] } }, "1Y")
  expect(M.periodStats(empty)).toMatchObject({ last: null, high: null, low: null, coverage: { short: false } })
  const closeless = { ...empty, unclosed: [{ t: 1, o: null, h: 12, l: 9, c: null, v: 100 }] }
  expect([M.periodStats(closeless).high, M.periodStats(closeless).low]).toEqual([null, null])
  expect(M.historyGeometry(empty).points).toEqual([])
  expect([M.drawable(M.historyGeometry(empty)), M.hasBaseline(M.historyGeometry(empty))]).toEqual([false, false])
  expect([M.drawable(null), M.hasBaseline(null)]).toEqual([false, false])
  expect(M.hasBaseline(M.historyGeometry({ range: "5Y", baseline: -5, bars: [{ t: 1, c: 20 }, { t: 2, c: 30 }] }))).toBe(false)
  expect(M.historyBarAt(empty, 0.5)).toBeNull()
  expect(M.historyFraction(empty, 1)).toBe(-1)
  expect(M.historyBarAt({ bars: [{ t: 1, c: 2 }] }, NaN)).toBeNull()
  expect(M.historyFraction({ bars: [{ t: 1, c: 2 }] }, 1)).toBe(0)
})

test("the view's chart can be drawn once its data is in, or its first fetch has failed", () => {
  const quote = { symbol: "A" }
  const history = { bars: [] }
  const ok = { A: { status: "ok" } }
  expect(M.viewChart("A", "1D", { A: quote }, {}, {})).toEqual({ symbol: "A", range: "1D", quote, day: quote, latest: null, history: null, failed: false, tradesAtNight: false })
  expect(M.viewChart("A", "1D", {}, { A: { status: "loading" } }, {})).toBeNull()
  expect(M.viewChart("A", "1D", {}, { A: { status: "failed" } }, {})).toMatchObject({ quote: null, failed: false })
  expect(M.viewChart("A", "1M", {}, { A: { status: "failed" } }, { "A|1M": { status: "ok", history } }))
    .toMatchObject({ quote: null, history: null, failed: false })
  expect(M.viewChart("A", "1M", {}, ok, { "A|1M": { status: "ok", history } })).toBeNull()
  expect(M.viewChart("A", "1M", { A: quote }, ok, {})).toBeNull()
  expect(M.viewChart("A", "1M", { A: quote }, ok, { "A|1M": { status: "ok", history } })).toMatchObject({ history, failed: false })
  expect(M.viewChart("A", "1M", { A: quote }, ok, { "A|1M": { status: "failed", history } })).toMatchObject({ history, failed: false })
  expect(M.viewChart("A", "1M", { A: quote }, ok, { "A|1M": { status: "failed", history: null } })).toMatchObject({ history: null, failed: true })
})

const library = (extra = {}) => M.fileSettings({
  symbols: ["NEST", "BO", "IRIS", "SPY"], featured: "NEST", order: "pct",
  lists: [
    { name: "My Watchlist", symbols: ["NEST", "BO"], order: "manual" },
    { name: "Growth", symbols: ["BO", "IRIS"], order: "name" }
  ],
  ...extra
})

test("syncOrderedModel and syncModelInPlace keep ListModel keys exact without corrupting prototype names", () => {
  const makeModel = (init = []) => {
    const items = init.map(k => ({ name: k }))
    return {
      get count() { return items.length },
      get(i) { return items[i] },
      clear() { items.length = 0 },
      remove(i, n = 1) { items.splice(i, n) },
      move(from, to, n) { const cut = items.splice(from, n); items.splice(to, 0, ...cut) },
      insert(i, row) { items.splice(i, 0, row) },
      append(row) { items.push(row) },
      setProperty(i, role, v) { items[i] = { ...items[i], [role]: v } },
      keys() { return items.map(r => r.name) }
    }
  }
  const ordered = makeModel(["AAPL", "MSFT", "NVDA"])
  M.syncOrderedModel(ordered, "name", ["NVDA", "__proto__", "AAPL", "toString", "constructor"])
  expect(ordered.keys()).toEqual(["NVDA", "__proto__", "AAPL", "toString", "constructor"])
  M.syncOrderedModel(ordered, "name", [])
  expect(ordered.keys()).toEqual([])

  const inPlace = makeModel(["AAPL", "MSFT", "NVDA"])
  M.syncModelInPlace(inPlace, "name", ["NVDA", "AAPL"])
  expect(inPlace.keys()).toEqual(["NVDA", "AAPL"])
  M.syncModelInPlace(inPlace, "name", ["NVDA", "AAPL", "__proto__", "toString"])
  expect(inPlace.keys()).toEqual(["NVDA", "AAPL", "__proto__", "toString"])
  M.syncModelInPlace(inPlace, "name", [])
  expect(inPlace.keys()).toEqual([])
})

test("the data file reads as written and repairs hand edits", () => {
  const v1 = { version: 1, symbols: ["NEST", "SILK"], featured: "SILK", order: "pct", changeMode: "pct", style: "retro", refreshIntervalSec: 60 }
  const read = M.fileSettings(v1)
  expect(M.readListsFile("  " + JSON.stringify(v1, null, 2) + "\n")).toEqual(read)
  expect(["", "null", "[]", '["NEST"]', "7", '"NEST"', '{"symbols": ['].map(M.readListsFile)).toEqual([null, null, null, null, null, null, null])
  for (const name of ["Tech", "Énergie", "日本株", "Rockets 🚀", "x".repeat(4096)])
    expect(M.utf8Bytes(JSON.stringify({ name }))).toBe(Buffer.byteLength(JSON.stringify({ name })))
  expect(read).toMatchObject({ ...v1, reversed: false, lists: [], list: "", range: "1D", hinted: false, sounds: false, updateCheck: true })
  for (const [old, range] of [["2Y", "1Y"], ["10Y", "5Y"]]) {
    const saved = { ...v1, range: old, lists: [{ name: "Tech", symbols: ["SILK"] }], extra: { keep: true } }
    const migrated = M.readListsFile(JSON.stringify(saved))
    expect(migrated).toMatchObject({ ...saved, range })
    expect(M.readListsFile(JSON.stringify(migrated))).toEqual(migrated)
    expect(M.withValues(read, { range: old }).range).toBe(range)
  }
  expect(M.fileSettings(null).sounds).toBe(false)
  expect([true, "yes", 1].map(v => M.fileSettings({ sounds: v }).sounds)).toEqual([true, false, false])
  expect([false, "no", 0].map(v => M.fileSettings({ updateCheck: v }).updateCheck)).toEqual([false, true, true])
  expect(M.listSymbols(read)).toEqual(["NEST", "SILK"])
  expect(M.listOrder(read)).toBe("pct")
  const withLists = library({ list: "Growth" })
  expect(withLists.symbols).toEqual(["NEST", "BO", "IRIS", "SPY"])
  expect(withLists.order).toBe("pct")
  const original = ["NVDA", "AAPL", "MSFT", "SPY", "TSLA"]
  const starter = ["NVDA", "GOOGL", "MSFT", "SPY", "SPCX", "BTC-USD"]
  expect(M.fileSettings(null).symbols).toEqual(starter)
  expect(M.fileSettings({ symbols: [] }).symbols).toEqual(starter)
  expect(M.readListsFile(JSON.stringify({ symbols: original })).symbols).toEqual(original)
  expect(M.fileSettings(null).refreshIntervalSec).toBe(60)
  expect([M.fileSettings(null).style, M.fileSettings({ style: "retro" }).style, M.fileSettings({ style: "smooth" }).style]).toEqual(["smooth", "retro", "smooth"])
  expect([M.fileSettings({ range: "1M" }).range, M.fileSettings({ range: "2D" }).range]).toEqual(["1M", "1D"])
  expect(M.fileSettings({ symbols: "nvda, aapl AAPL" }).symbols).toEqual(["NVDA", "AAPL"])
  expect(M.fileSettings({ symbols: ["spy", " tsla ", "SPY"] }).symbols).toEqual(["SPY", "TSLA"])
  const posing = M.fileSettings({ symbols: { length: 2, 0: "NEST", 1: "SILK" }, lists: { length: 1, 0: { name: "Growth", symbols: ["BO"] } } })
  expect([posing.symbols, posing.lists]).toEqual([starter, []])
  const halved = M.fileSettings({ symbols: ["NEST", "\ud800X"], lists: [{ name: "Growth", symbols: ["BO", "Y\udc00"] }] })
  expect([halved.symbols, halved.lists[0].symbols]).toEqual([["NEST", "BO"], ["BO"]])
  for (const [given, kept] of [[15, 30], [1000, 900], [120, 120], ["nope", 60]])
    expect([given, M.fileSettings({ refreshIntervalSec: given }).refreshIntervalSec]).toEqual([given, kept])
  const orphan = M.fileSettings({ symbols: ["NEST"], lists: [{ name: "Growth", symbols: ["BO"] }], list: "Gone" })
  expect(orphan.symbols).toEqual(["NEST", "BO"])
  expect(orphan.list).toBe("")
  expect(M.fileSettings({ symbols: ["NEST"], lists: [{ name: "Growth" }], list: "growth" }).list).toBe("Growth")
  const edited = M.fileSettings({ symbols: ["BO"], order: "bogus", reversed: true, lists: [
    { name: "  Growth  ", symbols: ["bo", "BO"], reversed: true }, { name: "growth", symbols: ["X"] },
    { name: "All", symbols: [] }, { name: "", symbols: [] }, { name: "Wins", order: "bogus" },
    { name: "Losers", order: "pct", reversed: true }
  ] })
  expect([edited.order, edited.reversed, edited.symbols]).toEqual(["manual", false, ["BO", "X"]])
  expect(edited.lists).toEqual([
    { name: "Growth", symbols: ["BO"], order: "manual", reversed: false },
    { name: "growth 2", symbols: ["X"], order: "manual", reversed: false },
    { name: "All 2", symbols: [], order: "manual", reversed: false },
    { name: "List", symbols: [], order: "manual", reversed: false },
    { name: "Wins", symbols: [], order: "manual", reversed: false },
    { name: "Losers", symbols: [], order: "pct", reversed: true }
  ])
  const began = performance.now()
  const many = M.readListsFile(JSON.stringify({ lists: Array.from({ length: 2000 }, () => ({ name: "a" })) }))
  expect(performance.now() - began).toBeLessThan(1000)
  expect([many.lists.length, many.lists[1].name, many.lists[many.lists.length - 1].name, new Set(many.lists.map(l => l.name)).size])
    .toEqual([M.MOST_LISTS, "a 2", "a " + M.MOST_LISTS, M.MOST_LISTS])
  const hugeSyms = Array.from({ length: 2500 }, (_, i) => "S" + i.toString(36).toUpperCase())
  const capped = M.readListsFile(JSON.stringify({
    symbols: hugeSyms.concat(["A".repeat(40)]),
    featured: "F".repeat(40),
    lists: [{ name: "L".repeat(200), symbols: ["EXTRA", "B".repeat(40)] }]
  }))
  expect([capped.symbols.length, capped.symbols.includes("A".repeat(40)), capped.featured]).toEqual([M.MOST_SYMBOLS, false, ""])
  expect([capped.lists[0].name.length, capped.lists[0].symbols]).toEqual([M.MOST_LIST_NAME, []])
  expect(M.listNameProblem("N".repeat(M.MOST_LIST_NAME + 1), [])).not.toBe("")
  expect(M.listNameProblem("One more", Array.from({ length: M.MOST_LISTS }, (_, i) => ({ name: "L" + i })))).not.toBe("")
  expect(M.renameProblem({ lists: Array.from({ length: M.MOST_LISTS }, (_, i) => ({ name: "L" + i })) }, "L0", "Renamed")).toBe("")
  expect(M.withSymbolAdded({ symbols: ["AAPL"], lists: [], list: "" }, "A".repeat(M.MOST_SYMBOL + 1)).symbols).toEqual(["AAPL"])
  const askMap = Object.fromEntries(hugeSyms.map(s => [s, 1]))
  const sortStart = performance.now()
  const reqs = M.quoteRequests(hugeSyms, askMap, hugeSyms, hugeSyms[0], [], true, {})
  expect(performance.now() - sortStart).toBeLessThan(200)
  expect(reqs.length).toBeGreaterThan(0)
  expect(M.searchUrl("Q".repeat(500)).length).toBeLessThan(350)
  const hostileBar = { bar: { layout: { right: [{ id: "grvc.stonks", symbols: [{ toString: null }, "aapl"], featured: { toString: null }, refreshIntervalSec: { valueOf: null, toString: null } }] } } }
  expect(() => M.settingsFromBar(hostileBar, "grvc.stonks")).not.toThrow()
  expect(M.settingsFromBar(hostileBar, "grvc.stonks").symbols).toEqual(["AAPL"])
  expect(M.settingsFromBar(hostileBar, "grvc.stonks").refreshIntervalSec).toBe(60)
  expect(M.fileSettings({ symbols: ["SPY"], changeMode: "open", order: "name", reversed: true }))
    .toMatchObject({ changeMode: "pct", order: "symbol", reversed: true })
  const byAmount = M.fileSettings({ symbols: ["AAPL", "MSFT"], order: "abs", reversed: true,
    lists: [{ name: "Yen", symbols: ["MSFT"], order: "abs" }] })
  expect([byAmount.order, byAmount.reversed]).toEqual(["pct", true])
  expect(byAmount.lists).toEqual([{ name: "Yen", symbols: ["MSFT"], order: "pct", reversed: false }])
  const fromBar = entry => M.settingsFromBar({ bar: { layout: { right: [{ id: "grvc.stonks", ...entry }] } } }, "grvc.stonks")
  const moved = fromBar({ symbols: ["nvda", "spy"], order: "name", barStyle: "icon" })
  expect([moved.symbols, moved.order, "barStyle" in moved]).toEqual([["NVDA", "SPY"], "symbol", false])
  expect(fromBar({ barStyle: "icon" })).toBeNull()
  const tray = { tray: [{ id: "grvc.stonks", symbols: ["SPY"] }] }
  expect(M.settingsFromBar({ bar: { layout: tray } }, "grvc.stonks").symbols).toEqual(["SPY"])
  expect(M.settingsFromBar({ bar: { layout: { right: { length: 1, 0: { id: "grvc.stonks", symbols: ["NEST"] } } } } }, "grvc.stonks")).toBeNull()
})

const dataFiles = join(import.meta.dir, "data-files")
for (const file of readdirSync(dataFiles).filter(name => name.endsWith(".json"))) describe(file.replace(/\.json$/, ""), () => {
  const old = Bun.semver.order(file.replace(/\.json$/, ""), "1.1.0") < 0
  const made = {
    lists: [
      { name: "", symbols: ["SPY", "AAPL", "7203.T", "BTC-USD", "^GSPC", "SHEL.L", "JNJ"], order: "manual", reversed: false },
      { name: "US", symbols: ["SPY", "JNJ", "AAPL", "^GSPC"], order: "manual", reversed: false },
      { name: "World", symbols: ["SHEL.L", "7203.T", "AAPL"], order: "symbol", reversed: false },
      { name: "Movers", symbols: ["BTC-USD", "JNJ", "7203.T"], order: "pct", reversed: true },
      { name: "Later", symbols: [], order: "manual", reversed: false }
    ],
    list: "World", featured: "7203.T", range: "1Y", style: "retro", changeMode: "abs", refreshIntervalSec: 300, hinted: true,
    sounds: !old, updateCheck: old
  }
  const text = readFileSync(join(dataFiles, file), "utf8")
  const read = M.readListsFile(text)
  const label = list => (list.name || "All") + ": " + (list.symbols.join(", ") || "empty") + ", " + list.order + (list.reversed ? " reversed" : "")
  const shown = s => ({ name: s.list, symbols: M.listSymbols(s), order: M.listOrder(s), reversed: M.listReversed(s) })
  const switched = (s, name) => M.fileSettings(M.copyWith(s, { list: name }))
  const names = lists => lists.map(list => list.name)
  const current = made.lists.find(list => list.name === made.list)
  test("the file reads", () => expect(read).not.toBeNull())
  test("All, then " + names(made.lists.slice(1)).join(", ") + ", in that order", () => expect(names(M.listChoices(read))).toEqual(names(made.lists)))
  test("the current list is " + label(current), () => expect(label(shown(read))).toBe(label(current)))
  test("featured " + made.featured, () => expect([read.featured, read.symbols.includes(read.featured)]).toEqual([made.featured, true]))
  test("on " + made.range, () => expect(read.range).toBe(made.range))
  test("in " + made.style, () => expect(read.style).toBe(made.style))
  test("the change as " + made.changeMode, () => expect(read.changeMode).toBe(made.changeMode))
  test("refreshed every " + made.refreshIntervalSec + " s", () => expect(read.refreshIntervalSec).toBe(made.refreshIntervalSec))
  test("the old first-run flag survives", () => expect(read.hinted).toBe(made.hinted))
  test("sounds " + (made.sounds ? "on" : "off"), () => expect(read.sounds).toBe(made.sounds))
  test("the version check " + (made.updateCheck ? "on" : "off"), () => expect(read.updateCheck).toBe(made.updateCheck))
  for (const list of made.lists) test(label(list), () => expect(label(shown(switched(read, list.name)))).toBe(label(list)))
  test("a later version's keys, and a hand edit's, stay through a write: one at the top, one in a list", () => {
    const later = JSON.parse(text)
    later.alerts = [{ symbol: "AAPL", above: 400 }]
    later.lists[1].pinned = true
    later.list = "US"
    const proto = { value: { mine: true }, enumerable: true, writable: true, configurable: true }
    Object.defineProperty(later, "__proto__", proto)
    Object.defineProperty(later.lists[1], "__proto__", proto)
    const written = JSON.parse(JSON.stringify(M.withListOrder(switched(M.fileSettings(later), made.list), "pct")))
    const own = object => Object.getOwnPropertyDescriptor(object, "__proto__")?.value
    expect([written.list, written.lists[1].name, written.lists[1].order]).toEqual([made.list, "World", "pct"])
    expect([written.alerts, written.lists[1].pinned, own(written), own(written.lists[1])]).toEqual([later.alerts, true, { mine: true }, { mine: true }])
  })
})

test("membership across several lists", () => {
  const onGrowth = M.withSymbolAdded(library({ list: "Growth" }), "fslr")
  expect(onGrowth.symbols).toEqual(["NEST", "BO", "IRIS", "SPY", "FSLR"])
  expect(M.listSymbols(onGrowth)).toEqual(["BO", "IRIS", "FSLR"])
  expect(onGrowth.featured).toBe("NEST")
  const onAll = M.withSymbolAdded(library(), "FSLR")
  expect(onAll.symbols).toContain("FSLR")
  expect(onAll.lists.every(list => list.symbols.indexOf("FSLR") < 0)).toBe(true)
  const offGrowth = M.withMembership(library({ list: "Growth" }), "BO", "Growth", false, ["BO", "IRIS"])
  expect([offGrowth.symbols, offGrowth.lists.map(list => list.symbols)])
    .toEqual([["NEST", "BO", "IRIS", "SPY"], [["NEST", "BO"], ["IRIS"]]])
  expect(M.withMembership(library({ list: "Growth", featured: "BO" }), "BO", "Growth", false, ["BO", "IRIS"]).featured).toBe("IRIS")
  expect(M.withMembership(library({ list: "My Watchlist", featured: "BO" }), "BO", "Growth", false, ["NEST", "BO"]).featured).toBe("BO")
  const offAll = M.withMembership(library(), "BO", "", false, ["BO", "NEST", "IRIS", "SPY"])
  expect([offAll.symbols, offAll.lists.map(list => list.symbols)])
    .toEqual([["NEST", "IRIS", "SPY"], [["NEST"], ["IRIS"]]])
  expect(M.withMembership(library(), "NEST", "", false, ["BO", "IRIS", "SPY", "NEST"]).featured).toBe("SPY")
  const one = M.fileSettings({ symbols: ["NEST"] })
  expect(M.withMembership(one, "NEST", "", false, ["NEST"]).symbols).toEqual(["NEST"])
  const growth = M.withListOrder(library({ list: "Growth" }), "symbol")
  expect([M.listOrder(growth), growth.order, growth.lists[0].order]).toEqual(["symbol", "pct", "manual"])
  const all = M.withListOrder(library(), "symbol")
  expect([all.order, all.lists[1].order]).toEqual(["symbol", "symbol"])
  const moved = M.withManualOrder(library({ list: "Growth" }), ["IRIS", "BO"])
  expect([M.listSymbols(moved), M.listOrder(moved), moved.symbols])
    .toEqual([["IRIS", "BO"], "manual", ["NEST", "BO", "IRIS", "SPY"]])
  expect(M.listSymbols(M.withManualOrder(library({ list: "Growth" }), ["IRIS"]))).toEqual(["BO", "IRIS"])
  const losers = M.withListOrder(library({ list: "Growth" }), "pct", "Growth", true)
  expect([M.listReversed(losers), losers.reversed, losers.lists[0].reversed]).toEqual([true, false, false])
  expect(M.listReversed(M.withSymbolAdded(losers, "FSLR"))).toBe(true)
  expect(M.listReversed(M.withMembership(losers, "BO", "Growth", false, ["IRIS", "BO"]))).toBe(true)
  expect(M.listReversed(M.withListOrder(losers, "pct"))).toBe(false)
  expect(M.listReversed(M.withManualOrder(losers, ["IRIS", "BO"]))).toBe(false)
})

test("the order label names the sort and its direction, including change and symbol in either direction", () => {
  expect(["manual", "symbol", "pct"].map(order => M.orderLabel(order, false)))
    .toEqual(["↑↓ Manual", "↓ A to Z", "↓ % change"])
  expect([M.orderLabel("symbol", true), M.orderLabel("pct", true)]).toEqual(["↑ Z to A", "↑ % change"])
})

test("a list's name is refused empty, as All, or taken in any case or padding; a new list is made current and empty, its name trimmed, or made from a stock's lists, holds it and leaves the list on show", () => {
  const s = library()
  expect([M.listNameProblem("  ", s.lists), M.listNameProblem(" growth ", s.lists), M.listNameProblem("all", s.lists)])
    .toEqual(["Name the watchlist", "growth already exists", "All already exists"])
  const made = M.withListCreated(s, "  Wins ")
  expect([made.list, M.listSymbols(made), made.lists.map(list => list.name)]).toEqual(["Wins", [], ["My Watchlist", "Growth", "Wins"]])
  expect(M.withListCreated(s, "GROWTH")).toBe(s)
  const symbol = s.symbols[0]
  const holding = M.withListCreated(s, "Wins", symbol)
  expect([holding.list, holding.lists.find(list => list.name === "Wins").symbols]).toEqual([s.list, [symbol]])
  expect([M.renameProblem(s, "Growth", "my watchlist"), M.renameProblem(s, "Growth", "GROWTH")]).toEqual(["my watchlist already exists", ""])
  const renamed = M.withListRenamed(library({ list: "Growth" }), "Growth", "GROWTH")
  expect([renamed.list, renamed.lists.map(list => list.name)]).toEqual(["GROWTH", ["My Watchlist", "GROWTH"]])
  expect(M.withListRenamed(library({ list: "Growth" }), "Growth", "Wins").list).toBe("Wins")
})

test("All can't be renamed, moved, or deleted, a list moves only between the named lists, and deleting one leaves the rest as they were", () => {
  const s = library({ list: "Growth" })
  for (const same of [M.withListRenamed(s, "", "Mine"), M.withListMoved(s, "", 1), M.withListDeleted(s, ""),
    M.withListMoved(s, "My Watchlist", -1), M.withListMoved(s, "Growth", 1)]) expect(same).toEqual(s)
  expect(M.withListMoved(s, "Growth", -1).lists.map(list => list.name)).toEqual(["Growth", "My Watchlist"])
  const other = M.withListDeleted(s, "My Watchlist")
  expect([other.list, other.symbols, other.lists]).toEqual(["Growth", s.symbols, [s.lists[1]]])
  const current = M.withListDeleted(s, "Growth")
  expect([current.list, current.symbols, current.lists]).toEqual(["", s.symbols, [s.lists[0]]])
})

test("undo puts a removed stock back at its place in All and in each list that held it, and the hero only if the removal moved it", () => {
  const before = library({ pinned: "BO" })
  const shown = ["NEST", "BO", "IRIS", "SPY"]
  expect([library().pinned, library({ pinned: "GONE" }).pinned]).toEqual(["", ""])
  const out = M.withMembership(before, "BO", "", false, shown)
  const back = M.withRemovalUndone(out, before, "BO", out.featured)
  expect([out.pinned, back.pinned]).toEqual(["", "BO"])
  const repinned = M.withValues(out, { pinned: "IRIS" })
  expect(M.withRemovalUndone(repinned, before, "BO", out.featured).pinned).toBe("IRIS")
  expect([back.symbols, back.lists.map(list => list.symbols), back.featured])
    .toEqual([before.symbols, before.lists.map(list => list.symbols), "NEST"])
  const heroOut = M.withMembership(before, "NEST", "", false, shown)
  expect(heroOut.featured).toBe("BO")
  expect(M.withRemovalUndone(heroOut, before, "NEST", heroOut.featured).featured).toBe("NEST")
  expect(M.withRemovalUndone(M.fileSettings({ ...heroOut, featured: "SPY" }), before, "NEST", heroOut.featured).featured).toBe("SPY")
  const growth = library({ list: "Growth", featured: "BO", pinned: "BO" })
  const offGrowth = M.withMembership(growth, "BO", "Growth", false, ["BO", "IRIS"])
  expect(offGrowth.pinned).toBe("BO")
  const growthBack = M.withRemovalUndone(offGrowth, growth, "BO", offGrowth.featured)
  expect([growthBack.lists[1].symbols, growthBack.featured]).toEqual([["BO", "IRIS"], "BO"])
})

test("only a change to what the lists hold ends the undo", () => {
  const s = library()
  expect(M.listsHeld(Object.assign({}, s, { range: "1Y", featured: "SPY", order: "symbol", list: "Growth" }))).toBe(M.listsHeld(s))
  expect(M.listsHeld(Object.assign({}, s, { lists: s.lists.concat([{ name: "Made elsewhere", symbols: [] }]) }))).not.toBe(M.listsHeld(s))
  const growth = library({ list: "Growth" })
  expect(M.listsHeld(M.withListOrder(growth, "symbol"))).toBe(M.listsHeld(growth))
})

test("retro draws each column at the price its last trade ended on, holds it across columns the line joins, leaves a break dark, and lights the newest trade's column", () => {
  const point = (x, y, more = {}) => ({ x, y, ...more })
  const grid = points => M.retroGrid({ points, baselineY: 0.5 }, 100, 32, 3, 1)
  const g = grid([point(0, 0), point(0.02, 1), point(0.2, 0.5), point(0.4, 1, { brk: true })])
  expect([g.columns, g.rows, g.pitch]).toEqual([25, 10, 4])
  expect(g.levels.slice(0, 11)).toEqual([9, 9, 9, 9, 9, 5, undefined, undefined, undefined, undefined, 9])
  expect(g.newest).toBe(10)
  expect(grid([point(0, 0), point(0.2, 0.5, { dim: true })]).newest).toBe(5)
  expect(grid([point(0, 0, { dim: true }), point(0.2, 0.5, { dim: true })]).dim.slice(0, 6).map(Boolean)).toEqual([true, true, true, true, true, true])
  expect(grid([point(0, 0), point(0.2, 0.5, { dim: true })]).dim.slice(0, 6).map(Boolean)).toEqual([false, false, false, false, false, true])
  expect([g.baseRow, M.retroGrid({ points: [point(0, 0)] }, 100, 30, 3, 1).baseRow]).toEqual([5, 9])
  const before = M.retroGrid({ points: [point(0, 0)], baselineY: 0, aside: { from: 0, to: 0.5 } }, 100, 30, 3, 1)
  const after = M.retroGrid({ points: [point(0, 0)], baselineY: 0, aside: { from: 0.5, to: 1 } }, 100, 30, 3, 1)
  expect([before.asideFrom, before.asideTo, after.asideFrom, after.asideTo]).toEqual([0, 12, 12, 25])
  const sided = M.retroGrid({ points: [point(0, 0.5), point(0.2, 0.52), point(0.6, 0.1), point(0.8, 0.12)], baselineY: 0.1 }, 100, 32, 3, 1)
  expect([sided.above[0], sided.above[15], sided.above[20]]).toEqual([false, true, false])
})

test("sorting ranks the rows as a view over the manual list", () => {
  const q = (symbol, name, prevClose, price) => ({ symbol, name, prevClose, price, marketTime: 1, points: [], session: { regular: null } })
  const quotes = { UP: q("UP", "Alpha Inc", 100, 110), DN: q("DN", "Mid Co", 100, 95), FL: q("FL", "Zeta Corp", 100, 100) }
  const manual = ["FL", "DN", "UP", "NEW"]
  expect(M.sortedSymbols(manual, quotes, "manual")).toEqual(manual)
  expect(M.sortedSymbols(manual, quotes, "symbol")).toEqual(["DN", "FL", "UP", "NEW"])
  expect(M.sortedSymbols(manual, quotes, "pct")).toEqual(["UP", "FL", "DN", "NEW"])
  expect(M.sortedSymbols(manual, quotes, "symbol", true)).toEqual(["UP", "FL", "DN", "NEW"])
  expect(M.sortedSymbols(manual, quotes, "pct", true)).toEqual(["DN", "FL", "UP", "NEW"])
  expect(M.sortedSymbols(manual, quotes, "manual", true)).toEqual(manual)
  const tie = { FL2: { ...quotes.FL, symbol: "FL2" }, FL: quotes.FL }
  expect(M.sortedSymbols(["FL2", "FL"], tie, "pct")).toEqual(["FL2", "FL"])
  expect(M.sortedSymbols(["FL2", "FL"], tie, "pct", true)).toEqual(["FL2", "FL"])
  const pair = { LUMA: q("LUMA", "Lumen", 10, 11), NVDA: q("NVDA", "NVIDIA", 180, 183.6) }
  expect(M.sortedSymbols(["LUMA", "NVDA"], pair, "pct")).toEqual(["LUMA", "NVDA"])
  const sorted = M.sortedSymbols(manual, quotes, "pct")
  expect(M.shownOrder(["DN", "FL", "UP", "NEW"], sorted)).toEqual(["DN", "FL", "UP", "NEW"])
  expect(M.shownOrder(null, sorted)).toEqual(sorted)
  expect(M.shownOrder(["DN", "FL", "UP"], sorted)).toEqual(sorted)
  expect(M.shownOrder(["DN", "FL", "UP", "OLD"], sorted)).toEqual(sorted)
})

test("a letter says its key and Shift, never its text's case, and no key says anything held with Ctrl or Alt", () => {
  const typed = M.typedKey
  const SHIFT = 0x02000000, CTRL = 0x04000000, ALT = 0x08000000, META = 0x10000000, KEYPAD = 0x20000000
  expect(["o", "l", "m"].map(l => typed({ key: l.toUpperCase().charCodeAt(0), modifiers: 0, text: l.toUpperCase() })))
    .toEqual(["o", "l", "m"])
  expect(typed({ key: 79, modifiers: SHIFT, text: "o" })).toBe("O")
  expect(typed({ key: 79, modifiers: SHIFT | KEYPAD, text: "o" })).toBe("O")
  expect(typed({ key: 80, modifiers: 0, text: "p" })).toBe("p")
  expect(typed({ key: 80, modifiers: CTRL, text: "\u0010" })).toBe("")
  expect(typed({ key: 80, modifiers: ALT, text: "p" })).toBe("")
  expect(typed({ key: 80, modifiers: META, text: "p" })).toBe("")
  expect(typed({ key: 63, modifiers: SHIFT, text: "?" })).toBe("?")
  expect(typed({ key: 47, modifiers: KEYPAD, text: "/" })).toBe("/")
  expect([typed({ key: 47, modifiers: ALT, text: "/" }), typed({ key: 91, modifiers: ALT, text: "[" }),
    typed({ key: 63, modifiers: CTRL | SHIFT, text: "?" })]).toEqual(["", "", ""])
  expect([91, 93].map(key => typed({ key, modifiers: 0x40000000, text: String.fromCharCode(key) }))).toEqual(["[", "]"])
})

test("a stock's day is asked for two days from its pre-market until its third bar, and past the bell until it trades, when Yahoo's day no longer holds the last session", () => {
  const stock = { symbol: "X", exchange: "NASDAQ", instrumentType: "EQUITY", crypto: false, points: [{ t: at("2026-10-23", "04:05"), p: 1 }] }
  const two = (q, date, clock) => M.twoDays(q, at(date, clock), calendars)
  expect(["03:59", "04:00", "06:22", "09:29", "09:30", "20:00"].map(c => two(stock, "2026-10-23", c)))
    .toEqual([false, true, true, true, true, false])
  const usSession = { regular: { start: at("2026-10-23", "09:30"), end: at("2026-10-23", "16:00") } }
  const usTraded = (...clocks) => ({ ...stock, session: usSession, points: clocks.map(c => ({ t: at("2026-10-23", c), p: 1 })) })
  expect([two(usTraded("09:30", "09:35"), "2026-10-23", "09:40"), two(usTraded("09:30", "09:35", "09:40"), "2026-10-23", "09:45"),
    two(usTraded("09:30"), "2026-10-23", "10:29"), two(usTraded("09:30"), "2026-10-23", "10:30")]).toEqual([true, false, true, false])
  const quiet = { ...stock, points: [{ t: at("2026-10-22", "15:35"), p: 1 }] }
  expect(["09:30", "13:00", "19:59", "20:00"].map(c => two(quiet, "2026-10-23", c))).toEqual([true, true, true, false])
  expect([two(stock, "2026-10-24", "06:00"), two(stock, "2026-11-26", "06:00")]).toEqual([false, false])
  expect(two({ ...stock, symbol: "^GSPC", exchange: "S&P", instrumentType: "INDEX" }, "2026-10-23", "06:00")).toBe(false)
  expect(two({ ...stock, symbol: "BTC-USD", exchange: "CRYPTO", instrumentType: "CRYPTOCURRENCY", crypto: true }, "2026-10-24", "03:00")).toBe(true)
  const london = { ...stock, symbol: "SHEL.L", exchange: "LSE", points: [{ t: at("2026-10-23", "11:30"), p: 1 }] }
  expect(["03:59", "04:00", "04:15", "12:30"].map(c => two(london, "2026-10-26", c))).toEqual([false, true, true, false])
  const session = { regular: { start: at("2026-10-26", "04:00"), end: at("2026-10-26", "12:30") } }
  const traded = (...clocks) => ({ ...london, session, points: clocks.map(c => ({ t: at("2026-10-26", c), p: 1 })) })
  expect([two(traded("04:00", "04:05"), "2026-10-26", "04:20"), two(traded("04:00", "04:05", "04:10"), "2026-10-26", "04:20"),
    two(traded("04:00"), "2026-10-26", "04:59"), two(traded("04:00"), "2026-10-26", "05:00")]).toEqual([true, false, true, false])
  const echoed = { ...traded("03:20", "04:00", "04:05"), session: { ...session, pre: { start: at("2026-10-26", "03:15"), end: at("2026-10-26", "04:00") } } }
  expect(two(echoed, "2026-10-26", "04:20")).toBe(true)
  const sydney = { ...stock, symbol: "BHP.AX", exchange: "ASX", points: [], current: { regular: { start: at("2026-10-25", "19:00"), end: at("2026-10-26", "01:00") } } }
  expect(["18:59", "20:05"].map(c => two(sydney, "2026-10-25", c))).toEqual([false, true])
  expect(two(null, "2026-10-23", "12:00")).toBe(true)
})

test("a range left on show is asked again every 15 minutes of its session, every hour for daily bars, a failed refresh at the same pace, and once after the close for its last bars", () => {
  const close = at("2026-10-07", "16:00")
  const day = { session: { regular: { start: at("2026-10-07", "09:30"), end: close } } }
  const due = (range, entry, now, trading) => M.historyDue(range, entry, day, now, trading)
  const answered = t => ({ answeredAt: t, receivedAt: t })
  const three = at("2026-10-07", "15:00")
  expect([due("1W", answered(three), three + 15 * 60 - 1, true), due("1W", answered(three), three + 15 * 60, true)]).toEqual([false, true])
  expect([due("1Y", answered(three), three + 60 * 60 - 1, true), due("1Y", answered(three), three + 60 * 60, true)]).toEqual([false, true])
  const failed = { answeredAt: three, receivedAt: three - 60 * 60 }
  expect([due("1W", failed, three + 15 * 60 - 1, true), due("1W", failed, three + 15 * 60, true)]).toEqual([false, true])
  const tenTo = at("2026-10-07", "15:50")
  expect(due("1W", answered(tenTo), at("2026-10-07", "16:05"), false)).toBe(true)
  expect(due("1W", { answeredAt: at("2026-10-07", "16:05"), receivedAt: tenTo }, at("2026-10-07", "16:20"), false)).toBe(true)
  expect(due("1W", answered(at("2026-10-07", "16:05")), at("2026-10-07", "19:00"), false)).toBe(false)
  expect(due("1W", answered(at("2026-10-07", "08:00")), at("2026-10-07", "09:00"), false)).toBe(false)
})

test("an open surface asks Robinhood again every five minutes of a night, and once after it", () => {
  const due = (asked, now) => M.overnightDue(asked, now, calendars)
  expect(due(0, at("2026-10-02", "13:00"))).toBe(true)
  expect(due(at("2026-10-01", "22:56"), at("2026-10-01", "23:00"))).toBe(false)
  expect(due(at("2026-10-01", "22:55"), at("2026-10-01", "23:00"))).toBe(true)
  expect(due(at("2026-10-02", "03:58"), at("2026-10-02", "04:05"))).toBe(false)
  expect(due(at("2026-10-02", "03:58"), at("2026-10-02", "04:11"))).toBe(true)
  expect(due(at("2026-10-02", "04:11"), at("2026-10-02", "19:59"))).toBe(false)
  expect(due(at("2026-10-02", "13:00"), at("2026-10-03", "12:00"))).toBe(false)
  expect(due(at("2026-10-03", "12:00"), at("2026-10-04", "20:05"))).toBe(true)
  const asked = at("2026-10-02", "04:11")
  expect(M.overnightDue(asked, at("2026-10-02", "04:15"), calendars, true)).toBe(false)
  expect(M.overnightDue(asked, at("2026-10-02", "04:16"), calendars, true)).toBe(true)
  expect(M.overnightDue(asked, at("2026-10-02", "08:00"), calendars, false)).toBe(false)
  expect(M.overnightDue(at("2026-10-01", "19:58"), at("2026-10-01", "20:00"), calendars, true)).toBe(true)
  const cal = M.overnightMarket(calendars)
  const nightStart = at("2026-10-01", "20:00")
  expect(M.nightFailures(
    { AAPL: { status: "failed", bars: [], through: null, at: at("2026-10-01", "19:58") },
      NVDA: { status: "failed", bars: [], through: null, at: nightStart } },
    {}, true, cal, nightStart)).toEqual({ NVDA: true })
})

test("a run of Robinhood's trades never takes more requests than a day for all would", () => {
  const now = 1791000000
  const warm = { through: now - 10 * 60 }
  const names = n => Array.from({ length: n }, (_, i) => "S" + i)
  const spans = batches => batches.map(b => b.span + " " + b.symbols.length).join(", ")
  expect(M.overnightBatches(["AAPL", "MSFT", "SPY"], { AAPL: warm }, now))
    .toEqual([{ span: "day", symbols: ["MSFT", "SPY", "AAPL"] }])
  const long = names(115)
  expect(spans(M.overnightBatches(long, { S0: warm }, now))).toBe(Array(9).fill("day 12").concat(["day 7"]).join(", "))
  const inHand = Object.fromEntries(long.map(s => [s, warm]))
  expect(spans(M.overnightBatches(long, inHand, now))).toBe("hour 75, hour 40")
  expect(spans(M.overnightBatches(long.concat(["N1", "N2", "N3"]), inHand, now))).toBe("day 3, hour 75, hour 40")
  const six = names(6)
  const uncarried = { ...Object.fromEntries(six.map(s => [s, warm])), P: { status: "ok", bars: [], through: null } }
  expect(spans(M.overnightBatches(six.concat(["P"]), uncarried, now))).toBe("day 1, hour 6")
  expect(spans(M.overnightBatches(["N1"].concat(six, ["P"]), uncarried, now))).toBe("day 8")
})

test("the close the day's move counts from is named by the trading day before, across a weekend and a holiday", () => {
  expect(M.dayKind(US, "2026-09-07").kind).toBe("closure")
  expect(M.closeBeforeDate(US, at("2026-09-08", "09:30"))).toBe("2026-09-04")
  expect(M.closeBeforeDate(null, at("2026-09-08", "09:30"))).toBeNull()
  const quote = {
    symbol: "X", instrumentType: "EQUITY", exchange: "NASDAQ", currency: "USD", gmtoffset: -14400, prevClose: 100, price: 102.5,
    priceDigits: 2, marketTime: at("2026-09-08", "12:00"),
    session: {
      pre: { start: at("2026-09-08", "04:00"), end: at("2026-09-08", "09:30") },
      regular: { start: at("2026-09-08", "09:30"), end: at("2026-09-08", "16:00") },
      post: { start: at("2026-09-08", "16:00"), end: at("2026-09-08", "20:00") }
    },
    points: [{ t: at("2026-09-08", "09:30"), p: 101 }, { t: at("2026-09-08", "11:55"), p: 102.5 }]
  }
  const lines = (now, mode = "pct", scrubbing = false) => M.heroLines(quote, M.rowModel(quote, 0, mode), null, now, null, calendars, mode, scrubbing)
  expect(lines(at("2026-09-08", "12:00"))).toEqual({ close: { label: "FRI CLOSE", time: "", price: "100.00", changeText: "", tone: "flat", stale: false },
    caption: { label: "TODAY", changeText: "+2.50 USD", tone: "up" }, move: "+2.50%" })
  expect(lines(at("2026-09-08", "12:00"), "abs")).toMatchObject({ caption: { label: "TODAY", changeText: "+2.50%", tone: "up" }, move: "+2.50 USD" })
  expect(M.heroLines({ ...quote, currency: "GBp" }, M.rowModel(quote, 0, "pct"), null, at("2026-09-08", "12:00"), null, calendars, "pct", false).caption.changeText)
    .toBe("+2.50 PENCE")
  expect(lines(at("2026-09-15", "12:00"))).toMatchObject({ close: { label: "4 SEP CLOSE" }, caption: { label: "8 SEP" } })
  const night = { t: at("2026-09-08", "20:30"), p: 103, phase: "overnight", base: 100, closed: true, dayStart: at("2026-09-08", "09:30") }
  expect(M.heroLines(quote, M.rowModel(quote, 0, "pct", night), null, at("2026-09-15", "12:00"), null, calendars, "pct", false).close.label).toBe("8 SEP CLOSE")
  expect(lines(at("2026-09-08", "12:00"), "pct", true)).toEqual({ close: null, caption: { label: "", changeText: "+2.50 USD", tone: "up" }, move: "+2.50%" })
  const after = (p, mode, periodLabel = "") => {
    const q = { ...quote, price: 342.43, prevClose: 341.54, marketTime: quote.session.regular.end }
    const newest = { t: q.marketTime + 300, phase: "post", base: q.prevClose, closed: true, p }
    const view = { ...M.rowModel(q, 0, mode, newest), periodLabel }
    return M.heroLines(q, view, null, newest.t, q, calendars, mode, false).close
  }
  expect(after(342.42, "pct")).toMatchObject({ price: "342.43", changeText: "",
    since: { label: "AFTER HOURS", changeText: "0.00%", tone: "flat" } })
  expect(after(342.43, "abs").since).toEqual({ label: "AFTER HOURS", changeText: "0.00 USD", tone: "flat" })
  expect(after(342.42, "pct", "1M")).toBeNull()
  const unpriced = { ...quote, price: null, marketTime: null, points: [] }
  expect(M.heroLines(unpriced, M.rowModel(unpriced, 0, "pct"), null, at("2026-09-08", "12:00"), null, calendars, "pct", false))
    .toEqual({ close: { label: "FRI CLOSE", time: "", price: "100.00", changeText: "", tone: "flat", stale: false }, caption: { label: "", changeText: "", tone: "flat" }, move: "—" })
})

test("when one row trades overnight the other rows name their own day until scrubbed back before the night", () => {
  const quote = (symbol, date) => ({
    symbol, instrumentType: "EQUITY", exchange: "NASDAQ", currency: "USD", gmtoffset: -14400, prevClose: 100, price: 101,
    priceDigits: 2, marketTime: at(date, "12:00"),
    session: {
      pre: { start: at(date, "04:00"), end: at(date, "09:30") },
      regular: { start: at(date, "09:30"), end: at(date, "16:00") },
      post: { start: at(date, "16:00"), end: at(date, "20:00") }
    },
    points: [{ t: at(date, "09:30"), p: 100.5 }, { t: at(date, "11:55"), p: 101 }]
  })
  const quotes = {
    A: quote("A", "2026-09-08"),
    B: quote("B", "2026-09-08"),
    C: quote("C", "2026-09-04"),
    L: { ...quote("SHEL.L", "2026-09-08"), exchange: "LSE", currency: "GBp", gmtoffset: 3600 },
    L2: { ...quote("AZN.L", "2026-09-04"), exchange: "LSE", currency: "GBp", gmtoffset: 3600 },
    T: { ...quote("7203.T", "2026-09-08"), exchange: "JPX", currency: "JPY", gmtoffset: 32400, marketTime: Date.UTC(2026, 8, 8, 6, 0) / 1000 },
    I: { ...quote("^GSPC", "2026-09-08"), instrumentType: "INDEX", exchange: "SNP" },
    O: { ...quote("TCEHY", "2026-09-08"), exchange: "PNK" },
    K: { ...quote("BTC-USD", "2026-09-08"), instrumentType: "CRYPTOCURRENCY", exchange: "CCC", rolling: true, crypto: true, gmtoffset: 0 }
  }
  const tonight = { t: at("2026-09-08", "21:00"), p: 102, phase: "overnight", base: 101, closed: true, joined: true, dayStart: at("2026-09-08", "09:30") }
  const start = M.rowsNightStart(["A", "L", "I", "K"], { A: tonight }, calendars)
  expect([0, at("2026-09-08", "15:00"), at("2026-09-08", "20:00"), at("2026-09-08", "21:30")]
    .map(t => M.rowsOvernight(start, t))).toEqual([true, false, true, true])
  expect(M.rowsOvernight(M.rowsNightStart(["L", "I"], { A: tonight }, calendars))).toBe(false)
  const note = (s, now, overnightList, nt = null) => M.rowNote(quotes[s], M.rowModel(quotes[s], 0, "pct", nt), overnightList, now)
  expect([note("A", at("2026-09-09", "01:00"), true, tonight), note("I", at("2026-09-09", "01:00"), true),
    note("I", at("2026-09-08", "21:00"), true), note("I", at("2026-09-15", "01:00"), true),
    note("K", at("2026-09-09", "01:00"), true), note("I", at("2026-09-09", "01:00"), false)])
    .toEqual(["", "Tue", "Today", "8 Sep", "24h", ""])
  expect(M.rowsOvernight(M.rowsNightStart(["A"], { A: { ...tonight, joined: false } }, calendars))).toBe(false)
})

test("US 1D keeps the regular session and makes room for extended hours when they trade", () => {
  const time = clock => at("2026-10-30", clock)
  const session = {
    pre: { start: time("04:00"), end: time("09:30") },
    regular: { start: time("09:30"), end: time("16:00") },
    post: { start: time("16:00"), end: time("20:00") }
  }
  const quote = (...clocks) => ({ symbol: "X", instrumentType: "EQUITY", exchange: "NASDAQ", session,
    points: clocks.map(c => ({ t: time(c), p: 100 })) })
  for (const draw of [q => M.sessionDay(q), q => M.dayChart(q, { bars: [], through: null }, calendars).day]) {
    const regular = { start: time("09:30"), end: time("16:00") }
    expect(M.chartSpan(draw(quote()))).toMatchObject(regular)
    const thin = draw(quote("13:10"))
    expect(M.chartSpan(thin)).toMatchObject(regular)
    expect(M.dayNote(thin, time("19:59"), calendars)).toBe("")
    expect(M.dayNote(thin, time("20:00"), calendars)).toBe("Traded only at 13:10")
    const morning = draw(quote("07:05", "09:30", "16:00"))
    const line = M.chartGeometry(morning)
    expect(line.points[0]).toMatchObject({ x: 0, faint: true })
    expect(line.ticks.map(x => M.timeAtFraction(morning, x))).toEqual([time("09:30")])
    expect(line.points[1]).toMatchObject({ x: line.ticks[0], faint: false })
    expect(line.points[2].x).toBe(1)
    const post = quote("04:00", "16:00", "16:05")
    const running = draw(post)
    expect(M.chartSpan(running)).toMatchObject({ start: time("04:00"), end: time("20:00") })
    expect(M.chartGeometry(running).ticks.map(x => M.timeAtFraction(running, x))).toEqual([time("09:30"), time("16:00")])
    expect(M.chartSpan(draw({ ...post, wholeDay: true })).end).toBe(time("16:05"))
  }
  const late = quote("09:30", "20:00")
  late.points[1].t += 5
  expect(M.newestPoint(M.chartGeometry(M.sessionDay(late))).x).toBe(1)
})

test("each trade says its own time across a change of clocks, the 1D's day keeps its hours across it, and the day marks an early close", () => {
  const fridayStart = Date.parse("2026-10-22T23:00:00Z") / 1000
  const fx = { gmtoffset: 0, clocks: [{ start: fridayStart, until: fridayStart + DAY, offset: 3600 }],
    instrumentType: "CURRENCY", exchange: "FX", price: 1.07, marketTime: fridayStart, figuresDay: fridayStart, points: [] }
  expect(M.exchangeDay(fx, fridayStart)).toBe(M.exchangeDay(fx, fridayStart + 3600))
  const londonMonday = fridayStart + 3 * DAY + 3600
  expect(M.nextSession(fx, fridayStart, londonMonday, null)).toBe(true)
  expect(M.pastDayName(fx, fridayStart, M.exchangeDay(fx, londonMonday))).toBe("FRI")
  expect(M.dayNote({ ...fx, price: null, session: { regular: { start: fridayStart, end: fridayStart + DAY - 60 } } }, londonMonday)).toBe("No trades on Fri")
  const quote = {
    symbol: "X", instrumentType: "EQUITY", exchange: "NASDAQ", gmtoffset: -14400, prevClose: 100, price: 100,
    marketTime: at("2026-10-30", "16:00"),
    session: {
      pre: { start: at("2026-10-30", "04:00"), end: at("2026-10-30", "09:30") },
      regular: { start: at("2026-10-30", "09:30"), end: at("2026-10-30", "16:00") },
      post: { start: at("2026-10-30", "16:00"), end: at("2026-10-30", "20:00") }
    },
    points: [{ t: at("2026-10-30", "19:55"), p: 100 }]
  }
  const sundayTrade = { t: at("2026-11-01", "21:00"), p: 100.5, s: "overnight" }
  const newest = { ...sundayTrade, phase: "overnight" }
  for (const [age, note, dim] of [[120, "", false], [121, "AS OF 21:00", false], [900, "AS OF 21:00", false], [901, "AS OF 21:00", true]]) {
    const now = newest.t + age
    expect([M.staleNightNote(quote, newest, now, calendars), M.newestStale(newest, now)]).toEqual([note, dim])
  }
  const sunday = M.dayChart(quote, { bars: [sundayTrade], through: sundayTrade.t }, calendars)
  expect(M.extendedStack(quote, sunday.latest, at("2026-11-01", "21:05"), sunday.day)).toMatchObject({ label: "OVERNIGHT", time: "21:00" })
  expect(M.extendedStack(quote, sunday.latest, at("2026-11-01", "21:05"), null, "pct", calendars)).toMatchObject({ time: "21:00" })
  const chart = bars => M.dayChart(quote, { bars, through: bars.at(-1).t }, calendars).day
  const friday = M.dayChart(quote, { bars: [], through: at("2026-10-30", "19:55") }, calendars).day
  expect(M.chartSpan(friday)).toMatchObject({ start: at("2026-10-30", "09:30"), end: at("2026-10-30", "19:55") })
  expect(M.chartGeometry(friday).points.at(-1).x).toBe(1)
  expect(M.chartSpan(sunday.day)).toMatchObject({ start: at("2026-10-30", "09:30"), end: at("2026-11-01", "21:00"),
    skip: { from: at("2026-10-30", "20:00"), to: at("2026-11-01", "20:00") } })
  expect(at("2026-11-01", "20:00") - at("2026-10-30", "20:00")).toBe(49 * 3600)
  expect(M.chartGeometry(sunday.day).ticks).toEqual([6.5, 10.5].map(h => h / 11.5))
  expect(M.dayBase(sunday.day)).toBe(100)
  expect(M.newestPoint(M.chartGeometry(sunday.day))).toMatchObject({ x: 1 })
  const late = { t: at("2026-11-02", "01:30"), p: 100.7, s: "overnight" }
  expect(M.chartSpan(chart([sundayTrade, late]))).toMatchObject({ start: at("2026-10-30", "09:30"), end: late.t })
  const premarket = { t: at("2026-11-02", "04:00"), p: 100.9, s: "pre" }
  const monday = chart([sundayTrade, late, premarket])
  expect(M.chartSpan(monday)).toMatchObject({ start: at("2026-10-30", "09:30"), end: premarket.t,
    skip: { from: at("2026-10-30", "20:00"), to: at("2026-11-01", "20:00") } })
  expect(M.chartGeometry(monday).ticks).toEqual([6.5, 10.5, 14.5].map(h => h / 18.5))
  expect(M.chartGeometry(monday).points.map(p => p.dim)).toEqual([true, true, true, false])
  expect([M.nightBell(monday), M.newestTrade(quote, premarket, calendars, monday)])
    .toEqual([at("2026-10-30", "16:00"), expect.objectContaining({ base: 100, joined: false, closed: false })])
  const bar = c => ({ t: at("2026-11-02", c), p: 101, s: "reg" })
  const first = chart([sundayTrade, late, premarket, bar("09:30")])
  expect([M.chartSpan(first).start, M.chartSpan(first).end, M.nightBell(first)])
    .toEqual([at("2026-10-30", "09:30"), at("2026-11-02", "09:30"), at("2026-10-30", "16:00")])
  const opened = chart([sundayTrade, late, premarket, bar("09:30"), bar("09:35"), bar("09:40")])
  expect(M.chartSpan(opened)).toMatchObject({ start: at("2026-11-02", "04:00"), end: at("2026-11-02", "16:00") })
  expect(opened.points.map(p => p.s)).toEqual(["pre", "reg", "reg", "reg"])
  const mondayPeriods = { pre: { start: at("2026-11-02", "04:00"), end: at("2026-11-02", "09:30") },
    regular: { start: at("2026-11-02", "09:30"), end: at("2026-11-02", "16:00") }, post: { start: at("2026-11-02", "16:00"), end: at("2026-11-02", "20:00") } }
  const turnedTo = clocks => ({ ...quote, session: mondayPeriods, next: null, points: clocks.map(c => ({ t: at("2026-11-02", c), p: 101 })),
    before: { session: quote.session, points: quote.points, base: 99, dayOpen: null, openSession: null, dayLow: null, dayHigh: null } })
  expect([M.heldDay(turnedTo(["04:00", "04:05", "04:10", "09:30"]), null, true), M.heldDay(turnedTo(["04:00", "09:30"]), null, true) !== null,
    M.heldDay(turnedTo(["04:00", "04:05", "04:10", "09:30"]), null, false) !== null]).toEqual([null, true, true])
  const early = {
    ...quote, gmtoffset: -18000, marketTime: at("2026-11-27", "13:00"),
    session: {
      pre: { start: at("2026-11-27", "04:00"), end: at("2026-11-27", "09:30") },
      regular: { start: at("2026-11-27", "09:30"), end: at("2026-11-27", "13:00") },
      post: { start: at("2026-11-27", "13:00"), end: at("2026-11-27", "17:00") }
    },
    points: [{ t: at("2026-11-27", "12:55"), p: 101 }, { t: at("2026-11-27", "15:00"), p: 101.5 }]
  }
  const thursdayTrade = { t: at("2026-11-26", "22:00"), p: 100.2, s: "overnight" }
  const friday27 = M.dayChart(early, { bars: [thursdayTrade], through: thursdayTrade.t }, calendars).day
  const geometry = M.chartGeometry(friday27)
  const [noon, afternoon] = geometry.points.map(p => p.x)
  expect(geometry.ticks.filter(x => x > noon && x < afternoon).map(x => M.timeAtFraction(friday27, x))).toEqual([at("2026-11-27", "13:00")])
  expect(M.chartSpan(friday27)).toMatchObject({ start: at("2026-11-27", "09:30"), end: at("2026-11-27", "17:00") })
  const beforePost = { ...early, points: early.points.slice(0, 1) }
  expect(M.chartSpan(M.sessionDay(beforePost)).end).toBe(at("2026-11-27", "13:00"))
  expect(M.chartSpan(M.sessionDay(early)).end).toBe(at("2026-11-27", "17:00"))
  expect(friday27.trades[0]).toEqual(thursdayTrade)
  const wednesday = { ...early, marketTime: at("2026-11-25", "16:00"), price: 99,
    session: { pre: { start: at("2026-11-25", "04:00"), end: at("2026-11-25", "09:30") },
      regular: { start: at("2026-11-25", "09:30"), end: at("2026-11-25", "16:00") },
      post: { start: at("2026-11-25", "16:00"), end: at("2026-11-25", "20:00") } },
    points: [{ t: at("2026-11-25", "19:55"), p: 99 }] }
  expect(M.chartSpan(M.dayChart(wednesday, { bars: [], through: null }, calendars).day))
    .toMatchObject({ start: at("2026-11-25", "09:30"), end: at("2026-11-25", "20:00") })
  const thanksgiving = M.dayChart(wednesday, { bars: [thursdayTrade], through: thursdayTrade.t }, calendars).day
  expect(M.chartSpan(thanksgiving)).toMatchObject({ start: at("2026-11-25", "09:30"), end: at("2026-11-26", "22:00"),
    skip: { from: at("2026-11-25", "20:00"), to: at("2026-11-26", "20:00") } })
  expect(M.dayBase(thanksgiving)).toBe(100)
  const fridayPre = { t: at("2026-11-27", "04:00"), p: 99.5, s: "pre" }
  const turned = M.dayChart(wednesday, { bars: [thursdayTrade, fridayPre], through: fridayPre.t }, calendars).day
  expect(M.chartSpan(turned)).toMatchObject({ start: at("2026-11-25", "09:30"), end: fridayPre.t })
  expect([M.dayBase(turned), M.nightBell(turned), M.newestTrade(wednesday, fridayPre, calendars, turned).base])
    .toEqual([100, at("2026-11-25", "16:00"), 99])
})

test("weeks and months either side of 25 October and 1 November keep their dates, from either side's answer, for every reader", () => {
  const stamp = iso => Date.parse(iso) / 1000
  const cases = [
    ["1wk", [3600, 0], ["2026-10-18T23:00:00Z", "2026-10-26T00:00:00Z"], ["WEEK OF 19 OCT", "WEEK OF 26 OCT"]],
    ["1wk", [-14400, -18000], ["2026-10-26T04:00:00Z", "2026-11-02T05:00:00Z"], ["WEEK OF 26 OCT", "WEEK OF 2 NOV"]],
    ["1mo", [3600, 0], ["2026-09-30T23:00:00Z", "2026-11-01T00:00:00Z"], ["OCT", "NOV"]],
    ["1mo", [-14400, -18000], ["2026-10-01T04:00:00Z", "2026-11-01T04:00:00Z", "2026-12-01T05:00:00Z"], ["OCT", "NOV", "DEC"]]
  ]
  for (const reader of ["America/New_York", "Europe/London", "Asia/Tokyo", "Asia/Kolkata"]) {
    process.env.TZ = reader
    try {
      for (const [interval, offsets, stamps, dates] of cases) {
        for (const gmtoffset of offsets) {
          const history = { range: "5Y", interval, gmtoffset, bars: stamps.map(iso => ({ t: stamp(iso), c: 100 })) }
          expect([reader, gmtoffset, history.bars.map(bar => M.historyScrubForms(history, bar)[1])])
            .toEqual([reader, gmtoffset, dates])
        }
      }
    } finally { process.env.TZ = "America/New_York" }
  }
  const live = stamp("2026-10-31T23:00:00Z")
  const coin = { range: "5Y", interval: "1wk", gmtoffset: 0, liveAt: live,
    bars: [{ t: stamp("2026-10-26T00:00:00Z"), c: 100 }, { t: live, c: 101 }] }
  expect(coin.bars.map(bar => M.historyScrubForms(coin, bar)[1])).toEqual(["WEEK OF 26 OCT", "WEEK OF 31 OCT"])
})

test("a session's one bar says nothing until its day is over", () => {
  const bell = at("2026-10-20", "09:30")
  const day = { symbol: "^GSPC", exchange: "S&P", instrumentType: "INDEX", gmtoffset: -14400,
    session: { pre: null, regular: { start: bell, end: at("2026-10-20", "16:00") }, post: null },
    points: [{ t: bell, p: 100 }] }
  expect(["09:33", "09:35", "15:59"].map(c => M.dayNote(day, at("2026-10-20", c), calendars))).toEqual(["", "", ""])
  expect(M.dayNote(day, at("2026-10-20", "16:00"), calendars)).toBe("Traded only at 09:30")
  process.env.TZ = "Europe/London"
  try { expect(M.dayNote(day, at("2026-10-20", "16:00"), calendars)).toBe("Traded only at 09:30 EDT") } finally { process.env.TZ = "America/New_York" }
})

test("Robinhood's listing date is asked once, stays settled once over a month old, or retries daily when recent/unknown and in five minutes after a failure", () => {
  const t = at("2026-10-07", "01:00")
  expect(M.listDateDue(null, t)).toBe(true)
  expect(M.listDateDue({ status: "ok", listDate: "1990-01-02", at: t }, t + 24 * 3600 - 1)).toBe(false)
  expect(M.listDateDue({ status: "ok", listDate: "1990-01-02", at: t }, t + 10 * 24 * 3600)).toBe(false)
  expect(M.listDateDue({ status: "ok", listDate: "2026-10-01", at: t }, t + 24 * 3600)).toBe(true)
  expect(M.listDateDue({ status: "ok", listDate: null, at: t }, t + 24 * 3600)).toBe(true)
  expect(M.listDateDue({ status: "failed", listDate: null, at: t }, t + 5 * 60 - 1)).toBe(false)
  expect(M.listDateDue({ status: "failed", listDate: null, at: t }, t + 5 * 60)).toBe(true)
  expect(M.overnightNext({
    open: true, pill: true, now: t, calendars, featured: "AAPL", preview: "", previewShown: false, previewQuote: null,
    allSymbols: ["AAPL"], overnightSymbols: ["AAPL"], inSight: ["AAPL"], nights: {},
    listDates: { AAPL: { status: "ok", listDate: "1990-01-02", at: t } }, yahooHole: null
  })).toBe(0)
})

const WED = "2026-10-21"
const usStock = (symbol, day = WED) => ({
  symbol, exchange: "NASDAQ", instrumentType: "EQUITY", crypto: false, points: [],
  session: {
    pre: { start: at(day, "04:00"), end: at(day, "09:30") },
    regular: { start: at(day, "09:30"), end: at(day, "16:00") },
    post: { start: at(day, "16:00"), end: at(day, "20:00") }
  }
})
const shel = {
  symbol: "SHEL.L", exchange: "LSE", instrumentType: "EQUITY", crypto: false, points: [],
  session: { pre: null, post: null, regular: { start: M.epochAt(calendars.calendars.LSE, WED, "08:00"), end: M.epochAt(calendars.calendars.LSE, WED, "16:30") } }
}
const coin = symbol => ({ symbol, exchange: "CCC", instrumentType: "CRYPTOCURRENCY", crypto: true, points: [] })
const answered = t => ({ status: "ok", receivedAt: t, answeredAt: t })

test("with nothing open, only the pill's quote is kept fresh, and all of All while a surface is open", () => {
  const all = ["AAPL", "SHEL.L", "BTC-USD"]
  expect(M.watchedSymbols(all, "AAPL", false)).toEqual(["AAPL"])
  expect(M.watchedSymbols(all, "BTC-USD", false)).toEqual(["BTC-USD"])
  expect(M.watchedSymbols(all, "", false)).toEqual([])
  expect(M.watchedSymbols(all, "AAPL", true)).toEqual(all)
})

test("an open asks for the stock at the top, then the rows in sight from the top down, then the list, then the rest of All", () => {
  const library = ["A", "B", "C", "D", "E", "F", "G"]
  const sights = [{ surface: "panel", symbols: ["D", "E"] }, { surface: "window", symbols: ["B"] }]
  const order = M.readingOrder("E", sights, ["C", "B", "D", "E", "A"], library)
  expect(order).toEqual(["E", "D", "B", "C", "A", "F", "G"])
  const asked = Object.fromEntries(library.map(s => [s, 100]))
  expect(M.quoteRequests(library, asked, order, "E", ["E"], true))
    .toEqual([{ symbols: ["E"], spark: false }, { symbols: ["D", "B", "C", "A", "F", "G"], spark: true }])
})

test("a quote run takes every quote due within half a minute of one due, and names the second the next falls due", () => {
  const now = at(WED, "12:00")
  const calNow = M.calendarsAt(calendars, now)
  const quotes = { A: coin("A"), B: coin("B"), C: coin("C"), D: coin("D") }
  const due = (entries, asked = {}) => M.quotesDue(Object.keys(quotes), entries, asked, quotes, [], "", now, 60, calNow)
  expect(due({ A: answered(now - 60), B: answered(now - 40), C: answered(now - 20) })).toEqual({ due: ["A", "B"], next: now + 40 })
  expect(due({ A: answered(now - 50), B: answered(now - 40) })).toEqual({ due: [], next: now + 10 })
  expect(due({ A: { status: "failed", receivedAt: 0, answeredAt: now - 60 }, B: answered(now + 300) }).due).toEqual(["A", "B"])
  expect(due({ B: { status: "saved", receivedAt: now - 3600, answeredAt: 0 }, C: answered(now - 60) }, { C: now - 5 }))
    .toEqual({ due: [], next: 0 })
  const late = at(WED, "17:00")
  const stocks = { AAPL: usStock("AAPL"), MSFT: usStock("MSFT") }
  expect(M.quotesDue(["AAPL", "MSFT"], { AAPL: answered(late - 60), MSFT: answered(late - 60) }, {}, stocks, ["AAPL"], "AAPL", late, 60,
    M.calendarsAt(calendars, late))).toEqual({ due: ["AAPL"], next: late + 240 })
  const BF = "2026-11-27"
  const bfStock = sym => ({
    ...usStock(sym, BF),
    session: {
      pre: { start: at(BF, "04:00"), end: at(BF, "09:30") },
      regular: { start: at(BF, "09:30"), end: at(BF, "16:00") }, // Yahoo full-day end, clamped to 13:00
      post: { start: at(BF, "16:00"), end: at(BF, "20:00") }
    }
  })
  const bfQuotes = { AAPL: bfStock("AAPL"), MSFT: bfStock("MSFT"), NVDA: bfStock("NVDA"), "BTC-USD": coin("BTC-USD") }
  const bfPost = at(BF, "14:00") // after 13:00 early close, inside clamped 13:00-17:00 post
  const bfPostEntries = { AAPL: answered(bfPost - 60), MSFT: answered(bfPost - 60), NVDA: answered(bfPost - 300), "BTC-USD": answered(bfPost - 60) }
  expect(M.quotesDue(Object.keys(bfQuotes), bfPostEntries, {}, bfQuotes, ["AAPL"], "AAPL", bfPost, 60, M.calendarsAt(calendars, bfPost)))
    .toEqual({ due: ["AAPL", "NVDA", "BTC-USD"], next: bfPost + 240 })
  const bfNight = at(BF, "18:00") // past clamped 17:00 post close + SETTLED: non-featured waits for Mon 04:00
  const bfNightEntries = { AAPL: answered(at(BF, "17:20")), MSFT: answered(at(BF, "17:20")) }
  expect(M.quotesDue(["AAPL", "MSFT"], bfNightEntries, {}, bfQuotes, ["AAPL"], "AAPL", bfNight, 60, M.calendarsAt(calendars, bfNight)))
    .toEqual({ due: ["AAPL"], next: at("2026-11-30", "04:00") })
})

test("a row whose market hasn't traded since its last price isn't asked for until it trades again, but the pill's is", () => {
  const SAT = at("2026-10-24", "12:00")
  const MON = "2026-10-26"
  const calNow = M.calendarsAt(calendars, SAT)
  const quotes = {
    DONE: usStock("DONE", "2026-10-23"),
    LATE: usStock("LATE", "2026-10-23"),
    THU: usStock("THU", "2026-10-22"),
    PILL: usStock("PILL", "2026-10-23"),
    "SHEL.L": { ...shel, session: { pre: null, post: null, regular: {
      start: M.epochAt(calendars.calendars.LSE, "2026-10-23", "08:00"), end: M.epochAt(calendars.calendars.LSE, "2026-10-23", "16:30") } } },
    "BTC-USD": coin("BTC-USD")
  }
  const friday = clock => at("2026-10-23", clock)
  const entries = {
    DONE: answered(friday("20:30")), LATE: answered(friday("19:00")), THU: answered(at("2026-10-22", "21:00")),
    PILL: answered(friday("20:30")), "SHEL.L": answered(friday("12:00")), "BTC-USD": answered(SAT - 120)
  }
  const got = M.quotesDue(Object.keys(quotes), entries, {}, quotes, ["PILL"], "PILL", SAT, 60, calNow)
  expect(got.due.sort()).toEqual(["BTC-USD", "LATE", "PILL", "THU"])
  expect(got.next).toBe(M.epochAt(calendars.calendars.LSE, MON, "08:00"))
  expect(M.quotesDue(["DONE"], entries, {}, quotes, [], "PILL", SAT, 60, calNow).next).toBe(at(MON, "04:00"))
  expect(M.quotesDue(["DONE"], entries, {}, quotes, [], "PILL", at(MON, "04:00"), 60, M.calendarsAt(calendars, at(MON, "04:00"))).due)
    .toEqual(["DONE"])
  const failed = { DONE: { status: "failed", receivedAt: friday("20:30"), answeredAt: SAT - 900 } }
  expect(M.quotesDue(["DONE"], failed, {}, quotes, [], "PILL", SAT, 60, calNow).due).toEqual(["DONE"])
})

test("a refresh asks again only for quotes answered more than 10 s ago, and for Robinhood's trades only on charts it trades all day", () => {
  const now = at(WED, "12:00")
  const entries = { OLD: answered(now - 11), NEW: answered(now - 10), KEPT: { status: "saved", receivedAt: 1, answeredAt: 0 } }
  expect(M.refreshQuotes(["OLD", "NEW", "KEPT", "NONE"], entries, now)).toEqual(["OLD"])
  expect(M.refreshTrades(["AAPL", "SHEL.L"], ["AAPL"], now - 11, now)).toEqual(["AAPL"])
  expect(M.refreshTrades(["AAPL"], ["AAPL"], now - 10, now)).toEqual([])
  expect(M.refreshTrades(["AAPL"], ["AAPL", "MSFT", "NVDA"], now - 5, now, ["MSFT", "NVDA", "SHEL.L"],
    { AAPL: { status: "ok" }, MSFT: { status: "failed" }, NVDA: { status: "ok" } })).toEqual(["MSFT"])
})

test("a quote run charts the featured stock's quote first and the other charted stocks next, then the rest in spark batches of 20 in the order asked", () => {
  const symbols = Array.from({ length: 23 }, (_, i) => "S" + i)
  const asked = Object.fromEntries(symbols.map(s => [s, s === "S22" ? 99 : 100]))
  const slots = M.quoteRequests(symbols, asked, symbols, "S5", ["S9", "S5"], true)
  const batch = ["S22", "S0", "S1", "S2", "S3", "S4", "S6", "S7", "S8"].concat(symbols.slice(10, 21))
  expect(slots).toEqual([
    { symbols: ["S5"], spark: false }, { symbols: ["S9"], spark: false },
    { symbols: batch, spark: true }, { symbols: ["S21"], spark: false }
  ])
  expect(M.quoteRequests(symbols, asked, symbols, "S9", ["S5", "S9"], true)[0]).toEqual({ symbols: ["S9"], spark: false })
  expect(M.quoteRequests(["P", "Q"], { P: 1, Q: 1 }, ["P", "Q"], "", [], false))
    .toEqual([{ symbols: ["P"], spark: false }, { symbols: ["Q"], spark: false }])
  expect(M.quoteRequests(["A", "BTC-USD", "B", "C"], { A: 1, "BTC-USD": 1, B: 1, C: 1 }, ["A", "BTC-USD", "B", "C"], "", [], true, { "BTC-USD": coin("BTC-USD") }))
    .toEqual([{ symbols: ["A", "B", "C"], spark: true }, { symbols: ["BTC-USD"], spark: true }])
  expect(M.quoteRequests(["A", "BTC-USD", "B", "C"], { A: 2, "BTC-USD": 1, B: 2, C: 2 }, ["A", "BTC-USD", "B", "C"], "", [], true, { "BTC-USD": coin("BTC-USD") }))
    .toEqual([{ symbols: ["BTC-USD"], spark: true }, { symbols: ["A", "B", "C"], spark: true }])
  const mixed = ["A", "GC=F", "B"]
  expect(M.quoteRequests(mixed, { A: 1, "GC=F": 1, B: 1 }, mixed, "", [], true, { "GC=F": { instrumentType: "FUTURE" } }))
    .toEqual([{ symbols: ["A", "B"], spark: true }, { symbols: ["GC=F"], spark: false }])
  const entries = { R: answered(1), C: answered(1), K: { status: "saved", receivedAt: 1, answeredAt: 0 } }
  const waiting = { N: 1, K: 1, R: 1, C: 1 }
  expect(M.runWaiting(["N", "K", "R", "C", "X"], waiting, entries, true, [])).toEqual(["N", "K"])
  expect(M.runWaiting(["N", "K", "R", "C", "X"], waiting, entries, false, ["C"])).toEqual(["R"])
  expect(M.runJudging(["R", "J", "H", "U"], waiting, ["H"], ["R", "J", "H"])).toEqual(["J"])
  const sparked = { H: { closesOnly: true }, C: {} }
  expect(M.sparkCharted(["H", "C"], sparked, {}, false)).toEqual(["H"])
  expect(M.sparkCharted(["H"], sparked, { H: { status: "failed" } }, true)).toEqual([])
  expect(M.sparkCharted(["H"], sparked, { H: { status: "failed" } }, false)).toEqual(["H"])
})

test("a refresh for a quote no longer watched leaves the queue unless its run is out", () => {
  const entries = { GONE: answered(1), OUT: answered(1), KEPT: answered(1) }
  expect(M.keptAsks({ NEW: 5, GONE: 5, OUT: 5, KEPT: 5 }, ["KEPT"], entries, ["OUT"])).toEqual({ NEW: 5, OUT: 5, KEPT: 5 })
  expect(M.keptAsks({ NEW: 5, GONE: 5, OUT: 5, KEPT: 5 }, [], entries, [])).toEqual({})
})

test("a bad quote answer is tried three times in all, a missing symbol fails at once, and a refusal waits for its host", () => {
  const read = { quote: { symbol: "A" }, unjudged: false }
  expect(M.answerVerdict("ok", read, 2, false)).toBe("show")
  expect([0, 1, 2].map(tries => M.answerVerdict("bad", null, tries, false))).toEqual(["retry", "retry", "fail"])
  expect(M.answerVerdict("ok", null, 0, false)).toBe("retry")
  expect([M.answerVerdict("missing", null, 0, false), M.answerVerdict("ok", "missing", 0, false)]).toEqual(["fail", "fail"])
  expect([M.answerVerdict("refused", null, 2, false), M.answerVerdict("none", null, 2, false)]).toEqual(["host", "host"])
  expect([M.answerVerdict("bad", null, 0, true), M.answerVerdict("ok", read, 0, true)]).toEqual(["unchanged", "show"])
})

const yahoo = { capacity: 80, perMinute: 40, reserve: 10 }
const heard = (gate, kinds, now, retryAfter = 0, sentUnder = gate.pauses) => M.gateAfterAnswers(gate, kinds, retryAfter, sentUnder, now, 0.5)
const letThrough = (gate, count, now, bulk = true) => M.takenFromGate(gate, yahoo, count, bulk, now).granted

test("a host's budget gives a run of quotes all but its reserve, fills by the minute to its capacity, and says once how many it held back", () => {
  const run = M.takenFromGate(M.openGate(80), yahoo, 100, true, 1000)
  expect([run.granted, run.heldBack]).toEqual([70, 30])
  const single = M.takenFromGate(run.gate, yahoo, 1, false, 1000)
  expect(single.granted).toBe(1)
  const again = M.takenFromGate(single.gate, yahoo, 20, true, 1000)
  expect([again.granted, again.heldBack]).toEqual([0, 0])
  expect(letThrough(again.gate, 30, 1030, false)).toBe(29)
  expect(letThrough(again.gate, 200, 99999, false)).toBe(80)
  expect([M.gateHasSpare(M.openGate(80), yahoo), M.gateHasSpare(run.gate, yahoo)]).toEqual([true, false])
})

test("a host that gives no answer is left alone 2 s, doubling to a minute; then one request goes alone, and its answer reopens the host", () => {
  var gate = heard(M.openGate(80), ["none"], 1000).gate
  expect([gate.pause, gate.pausedUntil]).toEqual(["none", 1002])
  expect(letThrough(gate, 5, 1001)).toBe(0)
  const lone = M.takenFromGate(gate, yahoo, 5, true, 1002)
  expect([lone.granted, letThrough(lone.gate, 5, 1003)]).toEqual([1, 0])
  const back = heard(lone.gate, ["missing"], 1003)
  expect([back.reopened, back.gate.pause, letThrough(back.gate, 5, 1003)]).toEqual([true, "", 5])
  expect(heard(back.gate, ["none"], 1010).gate.pausedUntil).toBe(1012)
  const waits = []
  for (var i = 0; i < 6; i++) {
    gate = heard(M.takenFromGate(gate, yahoo, 1, false, gate.pausedUntil).gate, ["none"], gate.pausedUntil).gate
    waits.push(gate.pausedUntil - gate.filledAt)
  }
  expect(waits).toEqual([4, 8, 16, 32, 60, 60])
  expect(letThrough(M.gateRetriedNow(gate, gate.filledAt + 1), 5, gate.filledAt + 1)).toBe(1)
})

test("a host that refuses is left alone as long as it asks or up to a fifth longer, else a minute, doubling until it answers again, and never over 36 minutes; r doesn't hurry it", () => {
  const refused = (gate, now, retryAfter, spread = 0.5) => M.gateAfterAnswers(gate, ["ok", "refused"], retryAfter, gate.pauses, now, spread).gate
  const open = M.openGate(80)
  expect([0, 1].map(spread => [120, 7 * 86400].map(asks => refused(open, 1000, asks, spread).pausedUntil - 1000))).toEqual([[120, 1800], [144, 2160]])
  const lone = gate => M.takenFromGate(gate, yahoo, 1, false, gate.pausedUntil).gate
  var gate = refused(open, 1000, 0)
  const waits = []
  for (var i = 0; i < 6; i++) {
    gate = refused(lone(gate), gate.pausedUntil, 0)
    waits.push(gate.pausedUntil - gate.filledAt)
  }
  expect(waits).toEqual([120, 240, 480, 960, 1800, 1800])
  expect([0, 1].map(spread => refused(open, 1000, 0, spread).pausedUntil - 1000)).toEqual([48, 72])
  const twice = refused(lone(refused(open, 1000, 0)), 1060, 0)
  const silent = heard(lone(twice), ["none"], twice.pausedUntil).gate
  expect(silent.pausedUntil - twice.pausedUntil).toBe(2)
  expect(refused(lone(silent), silent.pausedUntil, 0).pausedUntil - silent.pausedUntil).toBe(240)
  const answered = heard(lone(silent), ["ok"], silent.pausedUntil).gate
  expect(refused(answered, silent.pausedUntil + 10, 0).pausedUntil - silent.pausedUntil - 10).toBe(60)
  expect(M.gateRetriedNow(gate, gate.filledAt + 1)).toEqual(gate)
})

test("only the request sent alone after a pause speaks for the host: answers to a run sent before the pause neither reopen it nor lengthen it", () => {
  const open = M.openGate(80)
  const paused = heard(open, ["refused"], 1000).gate
  const late = kinds => heard(paused, kinds, 1001, 0, open.pauses)
  expect(late(["ok"])).toEqual({ gate: paused, reopened: false })
  expect(late(["refused"])).toEqual({ gate: paused, reopened: false })
  expect(late(["none"])).toEqual({ gate: paused, reopened: false })
  const lone = M.takenFromGate(paused, yahoo, 1, false, paused.pausedUntil).gate
  expect(letThrough(heard(lone, ["ok"], paused.pausedUntil, 0, open.pauses).gate, 1, paused.pausedUntil)).toBe(0)
  const silent = heard(open, ["none"], 1000).gate
  expect(heard(M.takenFromGate(silent, yahoo, 1, false, 1002).gate, ["refused"], 1002).gate.pausedUntil - 1002).toBe(60)
})

test("Robinhood is asked once for each stock the pill shows with nothing open by day (live or fresh cached quote), for it alone each 5 minutes while a night trades, and while a surface is open for the stock on show, a preview and the US rows in sight, batching small runs and sending the waited chart alone ahead of large runs", () => {
  const now = at(WED, "21:00")
  const base = {
    open: false, pill: true, featured: "AAPL", quoteEntries: { AAPL: answered(now) }, quotes: {}, overnightSymbols: ["AAPL", "MSFT"],
    allSymbols: ["AAPL", "MSFT", "SHEL.L"], inSight: [], preview: "", previewShown: false, previewQuote: null, listDates: {}, nights: {}, now, calendars
  }
  const asks = changes => M.overnightAsks({ ...base, ...changes })
  const noon = at(WED, "14:00")
  expect([asks({ now: noon, pill: false }), asks({ pill: false })]).toEqual([null, null])
  expect(asks({ now: noon })).toEqual({ listDates: ["AAPL"], trades: ["AAPL"] })
  expect(asks({ now: noon, quoteEntries: { AAPL: { status: "saved", receivedAt: 1, answeredAt: 0 } } })).toBe(null)
  expect(asks({ now: noon, quoteEntries: { AAPL: { status: "saved", receivedAt: noon - 3600, answeredAt: 0 } } })).toBe(null)
  expect(asks({ now: noon, quotes: { AAPL: usStock("AAPL") }, quoteEntries: { AAPL: { status: "saved", receivedAt: noon - 3600, answeredAt: 0 } } }))
    .toEqual({ listDates: ["AAPL"], trades: ["AAPL"] })
  expect(asks({ now: noon, quotes: { AAPL: usStock("AAPL") }, quoteEntries: { AAPL: { status: "saved", receivedAt: noon - 10 * DAY, answeredAt: 0 } } }))
    .toBe(null)
  const answeredNoon = status => ({ listDates: { AAPL: { status: "ok", listDate: null, at: noon - DAY - 60 } }, nights: { AAPL: { status, bars: [], at: noon - 3600 } } })
  expect(asks({ now: noon, ...answeredNoon("ok") })).toBe(null)
  expect(asks({ now: noon, ...answeredNoon("failed") })).toBe(null)
  expect(asks({ now: noon, ...answeredNoon("ok"), featured: "MSFT", quoteEntries: { MSFT: answered(noon) } }))
    .toEqual({ listDates: ["MSFT"], trades: ["MSFT"] })
  const failedFirst = at => ({ listDates: { AAPL: M.listDateEntry(null, "AAPL", undefined, at) },
    nights: { AAPL: { status: "failed", bars: [], through: null, at } } })
  expect([asks({ now: noon, ...failedFirst(noon - 60) }), asks({ now: noon, ...failedFirst(noon - 5 * 60) })])
    .toEqual([null, { listDates: ["AAPL"], trades: [] }])
  expect(asks({})).toEqual({ listDates: ["AAPL"], trades: ["AAPL"] })
  const pillAnsweredAgo = ago => ({ listDates: { AAPL: { status: "ok", listDate: null, at: now - 60 } },
    nights: { AAPL: { status: "ok", at: now - ago } } })
  expect(asks(pillAnsweredAgo(60))).toBe(null)
  expect(asks(pillAnsweredAgo(5 * 60))).toEqual({ listDates: [], trades: ["AAPL"] })
  const index = { featured: "^GSPC", quoteEntries: { "^GSPC": answered(now) } }
  expect([asks({ ...index, now: noon }), asks(index)]).toEqual([null, null])
  expect(asks({ open: true, inSight: ["MSFT"] })).toEqual({ listDates: ["AAPL", "MSFT"], trades: ["AAPL", "MSFT"] })
  const many = Array.from({ length: 12 }, (_, i) => "S" + i)
  expect(asks({ open: true, featured: "S0", overnightSymbols: many, allSymbols: many, inSight: many.slice(1) }))
    .toEqual({ listDates: ["S0"], trades: ["S0"] })
  const pillAnswered = ago => ({ open: true, inSight: ["MSFT"], listDates: { AAPL: { status: "ok", listDate: null, at: now - 60 } }, nights: { AAPL: { status: "ok", at: now - ago } } })
  expect(asks(pillAnswered(60))).toEqual({ listDates: ["MSFT"], trades: ["MSFT"] })
  expect(asks({ ...pillAnswered(60), inSight: [] })).toBe(null)
  expect(asks(pillAnswered(180)).trades).toEqual(["AAPL", "MSFT"])
  const quiet = { status: "ok", bars: [], through: now - 10 * 60, at: now - 5 * 60 }
  const listed = { AAPL: { status: "ok", listDate: null, at: now - 60 }, MSFT: { status: "ok", listDate: null, at: now - 60 } }
  expect(asks({ ...pillAnswered(60), listDates: listed, nights: { ...pillAnswered(60).nights, MSFT: quiet } })).toEqual({ listDates: [], trades: ["MSFT"] })
  const uncarried = ago => ({ ...pillAnswered(60), listDates: listed, nights: { ...pillAnswered(60).nights, MSFT: { status: "ok", bars: [], through: null, at: now - ago } } })
  expect([asks(uncarried(5 * 60)), asks(uncarried(DAY - 60)), asks(uncarried(DAY))]).toEqual([null, null, { listDates: [], trades: ["MSFT"] }])
  const nvda = { preview: "NVDA", previewShown: true, previewQuote: { symbol: "NVDA", exchange: "NASDAQ", instrumentType: "EQUITY" } }
  expect(asks({ ...pillAnswered(60), ...nvda })).toEqual({ listDates: ["MSFT", "NVDA"], trades: ["MSFT", "NVDA"] })
  expect(asks({ open: true, featured: "S0", overnightSymbols: many, allSymbols: many, inSight: many, ...nvda }))
    .toEqual({ listDates: ["NVDA"], trades: ["NVDA"] })
  expect(asks({ ...pillAnswered(60), ...nvda, previewShown: false })).toEqual({ listDates: ["MSFT"], trades: ["MSFT"] })
  const inAll = { ...pillAnswered(60), ...nvda, allSymbols: [...base.allSymbols, "NVDA"], overnightSymbols: ["AAPL", "MSFT", "NVDA"] }
  expect(asks(inAll)).toEqual({ listDates: ["MSFT", "NVDA"], trades: ["MSFT", "NVDA"] })
  expect(asks({ ...inAll, inSight: [] })).toEqual({ listDates: ["NVDA"], trades: ["NVDA"] })
  const toronto = { preview: "SHOP.TO", previewShown: true, previewQuote: { symbol: "SHOP.TO", exchange: "TOR", instrumentType: "EQUITY" } }
  expect(asks({ ...pillAnswered(60), ...toronto })).toEqual({ listDates: ["MSFT"], trades: ["MSFT"] })
  // One-shot cold-boot warm for the closed panel's active stock when another stock or crypto is pinned in the bar.
  expect(asks({ now: noon, featured: "BTC-USD", warm: "MSFT", quoteEntries: { "BTC-USD": answered(noon), MSFT: answered(noon) } }))
    .toEqual({ listDates: ["MSFT"], trades: ["MSFT"] })
  expect(asks({
    now, featured: "BTC-USD", warm: "MSFT", quoteEntries: { "BTC-USD": answered(now), MSFT: answered(now) },
    listDates: { MSFT: { status: "ok", listDate: null, at: now - 60 } },
    nights: { MSFT: { status: "ok", bars: [{ t: now - 300, p: 10, s: "overnight" }], through: now - 300, at: now - 10 * 60 } }
  })).toBe(null)
})

test("Robinhood's quote is asked each minute while a night trades, for the pill's stock with nothing open and the whole list on show with a surface open, skipping those whose trades show no night trade, and again whenever their trades are asked after it", () => {
  const now = at(WED, "21:00")
  const nightly = { status: "ok", bars: [{ t: now - 300, p: 10, s: "overnight" }], through: now - 300, at: now - 60 }
  const quiet = { status: "ok", bars: [{ t: now - 3600, p: 10, s: "post" }], through: now - 300, at: now - 60 }
  const base = {
    open: false, pill: true, featured: "AAPL", overnightSymbols: ["AAPL", "MSFT", "NVDA"], listSymbols: ["AAPL", "MSFT", "NVDA", "SHEL.L"],
    allSymbols: ["AAPL", "MSFT", "NVDA", "SHEL.L"], inSight: [],
    preview: "", previewShown: false, previewQuote: null, nights: { AAPL: nightly, MSFT: nightly, NVDA: nightly }, lastTrades: {}, interval: 60, now, calendars
  }
  const asks = (changes, alongside = []) => M.lastTradeAsks({ ...base, ...changes }, alongside)
  const askedAgo = (ago, symbols = ["AAPL"]) => Object.fromEntries(symbols.map(s => [s, { status: "ok", trade: null, at: now - ago }]))
  expect([asks({}), asks({ lastTrades: askedAgo(30) }), asks({ lastTrades: askedAgo(60) }), asks({ pill: false })]).toEqual([["AAPL"], [], ["AAPL"], []])
  expect([M.lastTradeNext({ ...base, lastTrades: askedAgo(55) }), M.lastTradeNext({ ...base, lastTrades: askedAgo(10), interval: 30 }), M.lastTradeNext(base)])
    .toEqual([now + 5, now + 20, 0])
  expect([asks({ now: at(WED, "14:00") }), asks({ now: at("2026-10-24", "21:00") })]).toEqual([[], []])
  const open = { open: true, inSight: ["AAPL"] }
  expect(asks(open)).toEqual(["AAPL", "MSFT", "NVDA"])
  expect(asks({ ...open, nights: { AAPL: nightly, MSFT: quiet } })).toEqual(["AAPL", "NVDA"])
  expect(asks({ ...open, listSymbols: ["AAPL", "MSFT"] })).toEqual(["AAPL", "MSFT"])
  expect(asks({ ...open, lastTrades: askedAgo(10) })).toEqual(["MSFT", "NVDA"])
  expect(asks({ ...open, lastTrades: { ...askedAgo(60), ...askedAgo(30, ["MSFT"]), ...askedAgo(10, ["NVDA"]) } })).toEqual(["AAPL", "MSFT"])
  expect(asks({ ...open, lastTrades: { ...askedAgo(60), ...askedAgo(10, ["MSFT"]) } })).toEqual(["AAPL", "NVDA"])
  const asked = askedAgo(10, ["AAPL", "MSFT", "NVDA"])
  expect(asks({ ...open, lastTrades: asked }, ["NVDA"])).toEqual(["NVDA"])
  expect(asks({ ...open, lastTrades: asked, nights: { AAPL: nightly, MSFT: { ...nightly, at: now - 5 }, NVDA: { ...nightly, at: now - 10 } } }))
    .toEqual(["MSFT"])
})

test("a refresh's chart is owed until a new answer replaces the one it had, then a chart with no answer is asked, and the day asks none", () => {
  const charts = M.chartsOnShow(["popup", "window"], "AAPL", "NVDA", "window", true)
  expect(charts).toEqual(["AAPL", "NVDA"])
  expect(M.chartsOnShow(["window"], "AAPL", "NVDA", "window", true)).toEqual(["NVDA"])
  expect(M.chartsOnShow(["window"], "AAPL", "NVDA", "window", false)).toEqual([])
  expect(M.chartsOnShow([], "AAPL", "", null, false)).toEqual([])
  expect(M.historyCharts(charts, "1D")).toEqual([])
  const both = { "AAPL|1W": { status: "ok", history: {}, answeredAt: 0 }, "NVDA|1W": { status: "ok", history: {}, answeredAt: 0 } }
  expect(M.nextHistory(charts, "1W", both, {})).toBe(null)
  expect(M.nextHistory(charts, "1W", { "AAPL|1W": both["AAPL|1W"] }, {})).toEqual({ symbol: "NVDA", force: false })
  expect(M.nextHistory(charts, "1W", { "AAPL|1W": { status: "failed" }, "NVDA|1W": both["NVDA|1W"] }, {})).toBe(null)
  const owing = M.historyOwing(charts, "1W", both, 60)
  expect(M.nextHistory(charts, "1W", both, owing)).toEqual({ symbol: "AAPL", force: true })
  expect(M.nextHistory(charts, "1W", { ...both, "AAPL|1W": { status: "failed" } }, owing)).toEqual({ symbol: "NVDA", force: true })
  expect(M.historyOwing(charts, "1W", { ...both, "AAPL|1W": { ...both["AAPL|1W"], answeredAt: 55 } }, 60)).toEqual({ "NVDA|1W": both["NVDA|1W"] })
  const noon = at(WED, "12:00")
  const aged = { "NVDA|1W": { history: {}, answeredAt: noon - 60 }, "AAPL|1W": { history: {}, answeredAt: noon - 15 * 60 } }
  expect(M.staleHistory(["NVDA", "AAPL"], "1W", aged, {}, { AAPL: usStock("AAPL"), NVDA: usStock("NVDA") }, noon, calendars)).toBe("AAPL")
  expect(M.staleHistory(["NVDA"], "1W", aged, {}, { NVDA: usStock("NVDA") }, noon, calendars)).toBe("")
})

test("the rows in sight have their charts fetched ahead, the charted stocks' aside, as many as the cache keeps beside them, and none on the day", () => {
  const sights = [{ surface: "popup", symbols: ["A", "B", "HERO"] }, { surface: "window", symbols: ["B", "C", "D"] }]
  expect(M.aheadRows(true, "1W", ["HERO"], sights, 40)).toEqual(["A", "B", "C", "D"])
  expect(M.aheadRows(true, "1W", ["HERO"], sights, 4)).toEqual(["A", "B", "C"])
  expect(M.aheadRows(true, "1D", [], sights, 40)).toEqual([])
  expect(M.aheadRows(false, "1W", [], sights, 40)).toEqual([])
  expect(M.aheadCharts(["A", "B", "C"], "1W", { "A|1W": {} }, { "B|1W": true })).toEqual(["C"])
  expect(M.aheadCharts(["A"], "1M", { "A|1W": {} }, {})).toEqual(["A"])
})

test("a range's chart answered under a quarter hour ago is shown as is, stays fresh while its market stays closed, and the 40 charts held let the oldest or least recently used go first, never one in use", () => {
  const now = 100000
  const fresh = (status, receivedAt) => M.historyFresh({ status, receivedAt }, now)
  expect([fresh("ok", now - 899), fresh("ok", now - 900), fresh("failed", now - 10), M.historyFresh(null, now)]).toEqual([true, false, false, false])
  const q = { session: { regular: { start: now - 30000, end: now - 3600 } } }
  expect(M.historyFresh({ status: "ok", receivedAt: now - 2700 }, now, q, "1Y", false)).toBe(true)
  expect(M.historyFresh({ status: "ok", receivedAt: now - 3540 }, now, q, "1Y", false)).toBe(false)
  expect(M.historyFresh({ status: "ok", receivedAt: now - 2700 }, now, q, "1Y", true)).toBe(false)
  const held = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`S${i}|1M`, { status: "ok", receivedAt: i }]))
  const landed = M.historiesKept(held, { "NEW|1M": { status: "ok", history: [], receivedAt: 50 } }, [], 40)
  expect([Object.keys(landed).length, "S0|1M" in landed, "S1|1M" in landed, landed["NEW|1M"].receivedAt]).toEqual([40, false, true, 50])
  const usedAt = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`S${i}|1M`, i + 1]))
  usedAt["S0|1M"] = 100
  const lru = M.historiesKept(held, { "NEW|1M": { status: "ok", history: [], receivedAt: 50 } }, [], 40, usedAt)
  expect(["S0|1M" in lru, "S1|1M" in lru]).toEqual([true, false])
  const shown = M.historiesKept(held, { "NEW|1M": { status: "ok" } }, ["S0|1M"], 40)
  expect(["S0|1M" in shown, "S1|1M" in shown]).toEqual([true, false])
  expect(M.historiesKept(held, { "S3|1M": { status: "failed" } }, [], 40)["S3|1M"]).toEqual({ history: null, status: "failed", receivedAt: 3 })
})

test("a listing's cap and P/E are asked for once a day, and at once after a failure", () => {
  const now = 1000000
  const ok = checkedAt => ({ status: "ok", checkedAt, fundamentals: { cap: { value: 1e12, price: 100, currency: "USD", quoteCurrency: "USD" }, pe: null } })
  const due = entry => M.fundamentalsDue(entry, now)
  expect([due(ok(now - 86399)), due(ok(now - 86400)), due(undefined), due({ status: "failed", checkedAt: now })])
    .toEqual([false, true, true, true])
  expect([M.freshFundamentals(ok(now - 60), now), M.freshFundamentals(ok(now - 86400), now)]).toEqual([ok(now - 60), null])
})

test("crumb parsing keeps only valid safe tokens", () => {
  expect([M.parseCrumb("98CA7ksr9d5\n"), M.parseCrumb("ab/CD.1-2_3+4=")]).toEqual(["98CA7ksr9d5", "ab/CD.1-2_3+4="])
  for (const bad of ["", "   ", "Too Many Requests", '{"finance":{"error":"Unauthorized"}}', "<html>401</html>", 'a"b', "a\\b", "a\nb", "a".repeat(129)])
    expect(M.parseCrumb(bad), bad).toBe("")
})

test("the 52-week prices agree with the year chart at a half-cent", () => {
  const q = { symbol: "FIG", price: 20, priceDigits: 2, fiftyTwoWeekLow: 13.855, fiftyTwoWeekHigh: 23.855 }
  expect(M.yearRange(q)).toMatchObject({ lowText: "13.86", highText: "23.86" })
  const history = M.parseHistory(historyBody({ quote: { open: [20, 20, 20], close: [20, 20, 20], high: [21, 23.8549995, 21], low: [13.8549995, 19, 19] } }), "1Y")
  const day = { ...usStock("FIG"), ...q }
  const ends = M.viewEnds({ range: "1Y", quote: day, day, latest: null, history }, calendars)
  expect([ends.low.text, ends.high.text]).toEqual(["13.86", "23.86"])
})

// One listing's figures from an answer.
const figuresOf = (json, symbol) => (M.parseFundamentals(json, [symbol]) || {})[symbol] || null

test("sub-unit currencies show their whole code on the cap and an accurate P/E", () => {
  const equity = (symbol, currency, price) => ({
    symbol, instrumentType: "EQUITY", exchange: "TEST", currency, price, marketTime: 1796900000, points: [], session: {}
  })
  const factMap = figures => Object.fromEntries(figures.map(f => [f.label, f.value]))
  for (const [sub, whole] of [["GBp", "GBP"], ["ZAc", "ZAR"], ["ILA", "ILS"], ["ILa", "ILS"], ["KWF", "KWD"]]) {
    expect(M.wholeCurrency(sub)).toBe(whole)
  }
  const shelParsed = figuresOf({ quoteResponse: { result: [{
    symbol: "SHEL.L", quoteType: "EQUITY", currency: "GBp", regularMarketPrice: 3778, marketCap: 212229849088, trailingPE: 8.786046, epsTrailingTwelveMonths: 4.3
  }] } }, "SHEL.L")
  expect(factMap(M.listingFigures(equity("SHEL.L", "GBp", 3778), shelParsed))["Mkt cap"]).toBe("GBP 212.2B")
  expect(factMap(M.listingFigures(equity("SHEL.L", "GBp", 3778), shelParsed))["P/E"]).toBe("8.8")
  expect(factMap(M.listingFigures(equity("SHEL.L", "GBp", 4000), shelParsed))["P/E"]).toBe("9.3")
  for (const [sym, sub, whole, price, pe, wantPe] of [
    ["SBK.JO", "ZAc", "ZAR", 28549, 9.068933, "9.1"],
    ["LUMI.TA", "ILA", "ILS", 7389, 10.4217205, "10.4"],
    ["TEVA.TA", "ILa", "ILS", 12620, 94.887215, "94.9"],
    ["NBK.KW", "KWF", "KWD", 902, 15.033334, "15.0"]
  ]) {
    const parsed = figuresOf({ quoteResponse: { result: [{
      symbol: sym, quoteType: "EQUITY", currency: sub, regularMarketPrice: price, marketCap: 100e9, trailingPE: pe
    }] } }, sym)
    const facts = factMap(M.listingFigures(equity(sym, sub, price), parsed))
    expect([sym, facts["Mkt cap"], facts["P/E"]]).toEqual([sym, whole + " 100.0B", wantPe])
  }
  const loss = figuresOf({ quoteResponse: { result: [{
    symbol: "OKLO", quoteType: "EQUITY", currency: "USD", regularMarketPrice: 18.4, marketCap: 3.6e9, epsTrailingTwelveMonths: -0.96, trailingPE: 99,
    revenue: 3071000, financialCurrency: "USD"
  }] } }, "OKLO")
  expect([loss.cap.value, loss.pe, loss.sales]).toEqual([3.6e9, null, { value: 3071000, currency: "USD" }])
  expect(factMap(M.listingFigures(equity("OKLO", "USD", 18.4), loss))["P/S"]).toBe("1,172")
  const ocdo = figuresOf({ quoteResponse: { result: [{
    symbol: "OCDO.L", quoteType: "EQUITY", currency: "GBp", regularMarketPrice: 296, marketCap: 2479997696, epsTrailingTwelveMonths: -0.3,
    revenue: 1744700030, financialCurrency: "GBP"
  }] } }, "OCDO.L")
  expect(factMap(M.listingFigures(equity("OCDO.L", "GBp", 296), ocdo))["P/S"]).toBe("1.4")
  for (const currency of ["GBP", ""]) {
    const facts = factMap(M.listingFigures(equity("OCDO.L", currency, 2.96), ocdo))
    expect(facts["P/S"]).toBeUndefined()
    expect(facts["P/E"]).toBeUndefined()
    expect(facts["Mkt cap"]).toBeUndefined()
  }
  expect(factMap(M.listingFigures(equity("SHEL.L", "", 37.78), shelParsed))["P/E"]).toBeUndefined()
  const crossLoss = figuresOf({ quoteResponse: { result: [{
    symbol: "NIO", quoteType: "EQUITY", currency: "USD", regularMarketPrice: 2.48, marketCap: 6.21e9, epsTrailingTwelveMonths: -0.05,
    revenue: 1.26e11, financialCurrency: "CNY"
  }] } }, "NIO")
  expect(crossLoss.sales).toBeNull()
  expect(factMap(M.listingFigures(equity("NIO", "USD", 2.48), crossLoss))["P/E"]).toBeUndefined()
  const zeroRev = figuresOf({ quoteResponse: { result: [{
    symbol: "QS", quoteType: "EQUITY", currency: "USD", regularMarketPrice: 2.75, marketCap: 1.71e9, epsTrailingTwelveMonths: -0.61,
    revenue: 0, financialCurrency: "USD"
  }] } }, "QS")
  expect(zeroRev.sales).toBeNull()
  expect([M.psText(0.03), M.psText(0.7539), M.psText(0.994), M.psText(0.996), M.psText(12.0689), M.psText(99.94), M.psText(99.96), M.psText(1170.08)])
    .toEqual(["0.03", "0.75", "0.99", "1.0", "12.1", "99.9", "100", "1,170"])
  const prof = figuresOf({ quoteResponse: { result: [{
    symbol: "AAPL", quoteType: "EQUITY", currency: "USD", regularMarketPrice: 341.43, marketCap: 4.96e12, epsTrailingTwelveMonths: 8.93, trailingPE: 38.234,
    revenue: 4.78e11, financialCurrency: "USD"
  }] } }, "AAPL")
  expect(factMap(M.listingFigures(equity("AAPL", "USD", 341.43), prof))["P/E"]).toBe("38.2")
  expect(factMap(M.listingFigures(equity("AAPL", "USD", 341.43), prof))["P/S"]).toBeUndefined()
  expect(factMap(M.listingFigures(equity("SHEL.L", "GBP", 37.78), shelParsed))["Mkt cap"]).toBeUndefined()
  expect(factMap(M.listingFigures(equity("SHEL.L", "GBP", 37.78), shelParsed))["P/E"]).toBeUndefined()
  expect(figuresOf({ quoteResponse: { result: [], error: null } }, "AAPL")).toBeNull()
  expect(figuresOf({ quoteResponse: { result: [{ symbol: "AAPL", quoteType: "EQUITY", currency: "USD", regularMarketPrice: 343, revenue: 1e9, financialCurrency: "USD" }], error: null } }, "AAPL")).toBeNull()
  expect(figuresOf({ quoteResponse: { result: [{ symbol: "VFIAX", quoteType: "MUTUALFUND", currency: "USD", regularMarketPrice: 706, trailingPE: 21.4 }] } }, "VFIAX")).toBeNull()
})

const HOUR = 3600

// A listing's once-a-day figures as Yahoo sends them, with what the case needs.
const figuresSent = (symbol, quoteType, sent) => figuresOf({ quoteResponse: { result: [{
  symbol, quoteType, currency: "USD", regularMarketPrice: 100, ...sent
}] } }, symbol)
const listing = (symbol, instrumentType, more = {}) => ({ symbol, instrumentType, exchange: "TEST", currency: "USD", price: 100, priceDigits: 2,
  crypto: instrumentType === "CRYPTOCURRENCY", marketTime: 1796900000, points: [], session: {}, ...more })
const figureText = figures => figures.map(f => f.label + " " + f.value)

const cells = columns => columns.map(pair => figureText(pair.filter(f => f)))
// Every listing below has been between 80 and 120 in its year.
const YEAR = { highText: "120.00", highTone: "", lowText: "80.00", lowTone: "" }
const YEAR_CELLS = ["52W high 120.00", "52W low 80.00"]
const columnsOf = (quote, sent, more = {}) => cells(M.figureColumns({ quote, day: null, history: null, price: 100, scrubT: 0, year: YEAR, now: 0, roomy: false,
  fundamentals: sent && figuresSent(quote.symbol, quote.instrumentType, sent), ...more }))
const AVERAGES = { fiftyDayAverage: 101.5, twoHundredDayAverage: 95.25 }

test("each kind of listing shows its own six figures, and two more in a wide window", () => {
  const both = (quote, sent) => [columnsOf(quote, sent), columnsOf(quote, sent, { roomy: true })]
  const company = listing("KO", "EQUITY", { volume: 10.9e6 })
  // The trailing yield divides pounds by pence, so only Yahoo's own is read.
  expect(both(company, { ...AVERAGES, averageDailyVolume3Month: 25e6, marketCap: 3e11, trailingPE: 24, dividendYield: 2.82, trailingAnnualDividendYield: 0.0003 })).toEqual([
    [["Volume 10.9M", "Avg vol 25.0M"], ["Mkt cap 300.0B", "P/E 24.0"], YEAR_CELLS],
    [["Volume 10.9M", "Avg vol 25.0M"], ["Mkt cap 300.0B", "P/E 24.0"], ["Yield 2.82%", "200D avg 95.25"], YEAR_CELLS]])
  const fund = { ...AVERAGES, averageDailyVolume3Month: 5e7, netExpenseRatio: 0.0945, dividendYield: 1.03, netAssets: 7.8e11, financialCurrency: "USD" }
  expect(both(listing("SPY", "ETF", { volume: 3e7 }), fund)).toEqual([
    [["Volume 30.0M", "Avg vol 50.0M"], ["Expense 0.0945%", "Yield 1.03%"], YEAR_CELLS],
    [["Volume 30.0M", "Avg vol 50.0M"], ["Expense 0.0945%", "Yield 1.03%"], ["Assets 780.0B", "200D avg 95.25"], YEAR_CELLS]])
  // A coin's volume is money, and says whose. One short of its limit never reads as all out.
  const coins = listing("BTC-USD", "CRYPTOCURRENCY", { volume: 19.9e9 })
  expect(both(coins, { ...AVERAGES, averageDailyVolume3Month: 31.1e9, marketCap: 2e12, circulatingSupply: 20_999_999, maxSupply: 21e6 })).toEqual([
    [["24h vol USD 19.9B", "Avg vol USD 31.1B"], ["Mkt cap 2T", "Supply 20.9M"], YEAR_CELLS],
    [["24h vol USD 19.9B", "Avg vol USD 31.1B"], ["Mkt cap 2T", "Supply 20.9M"], ["Max supply 21M", "200D avg 95.25"], YEAR_CELLS]])
  expect(columnsOf(coins, { marketCap: 2e11, circulatingSupply: 122.3e6, maxSupply: 0, ...AVERAGES }, { roomy: true })[2]).toEqual(["Max supply No cap", "200D avg 95.25"])
  // Max supply strips only a trailing .0 before its suffix (10.01T stays 10.01T, not 101T).
  expect(columnsOf(coins, { marketCap: 2e11, circulatingSupply: 9e12, maxSupply: 10.01e12, ...AVERAGES }, { roomy: true })[2][0]).toBe("Max supply 10.01T")
  // Crypto average volume in a different currency than the chart is left out, never relabeled.
  const cadCoin = listing("BTC-CAD", "CRYPTOCURRENCY", { currency: "CAD", volume: 19.9e9 })
  expect(columnsOf(cadCoin, { averageDailyVolume3Month: 123e6, currency: "USD", ...AVERAGES })[0]).toEqual(["24h vol CAD 19.9B"])
  expect(both(listing("GC=F", "FUTURE", { volume: 1e5 }), { ...AVERAGES, averageDailyVolume3Month: 158e3, expireDate: 1803427200, openInterest: 262000 })).toEqual([
    [["Volume 100K", "Avg vol 158K"], ["Expires 24 Feb", "Open int 262K"], YEAR_CELLS],
    [["Volume 100K", "Avg vol 158K"], ["Expires 24 Feb", "Open int 262K"], ["50D avg 101.50", "200D avg 95.25"], YEAR_CELLS]])
  // An index's volume is its members', and a yield or a currency has none.
  for (const quote of [listing("^VIX", "INDEX", { currency: "", volume: 1.8e9 }), listing("EURUSD=X", "CURRENCY")])
    expect(both(quote, { ...AVERAGES, averageDailyVolume3Month: 5e9 })).toEqual(Array(2).fill([["50D avg 101.50", "200D avg 95.25"], YEAR_CELLS]))
})

test("the averages stand in for what Yahoo doesn't send, and the columns close up over the rest", () => {
  const company = listing("KO", "EQUITY", { volume: 10.9e6 })
  const usual = { averageDailyVolume3Month: 25e6 }
  // Zero is no yield, and assets in a currency Yahoo doesn't name are left out.
  expect(columnsOf(company, { ...AVERAGES, ...usual, marketCap: 3e10, dividendYield: 0 })[1]).toEqual(["Mkt cap 30.0B", "200D avg 95.25"])
  expect(columnsOf(listing("SCHD", "ETF"), { ...AVERAGES, ...usual, netExpenseRatio: 0.06, netAssets: 7e10 })[1]).toEqual(["Expense 0.06%", "200D avg 95.25"])
  expect(columnsOf(listing("VWCE.DE", "ETF"), { ...AVERAGES, ...usual })[1]).toEqual(["50D avg 101.50", "200D avg 95.25"])
  expect(columnsOf(company, { ...AVERAGES, marketCap: 3e10, trailingPE: 24 })[0]).toEqual(["Volume 10.9M", "200D avg 95.25"])
  expect(columnsOf(company, usual)).toEqual([["Volume 10.9M", "Avg vol 25.0M"], YEAR_CELLS])
  expect(columnsOf(company, usual, { history: { range: "1Y", bars: [] } })[0]).toEqual(["1D vol 10.9M", "Avg vol 25.0M"])
  expect(columnsOf(company, null)).toEqual([["Volume 10.9M"], YEAR_CELLS])
  expect(columnsOf(company, null, { year: null })).toEqual([["Volume 10.9M"]])
  // An average in pence never stands beside a price in pounds.
  expect(columnsOf(listing("SHEL.L", "EQUITY", { currency: "GBP" }), { ...AVERAGES, currency: "GBp" })).toEqual([YEAR_CELLS])
  expect(M.figureColumns({ quote: null })).toEqual([])
})

test("until Yahoo answers, each kind's usual figures hold their places with an ellipsis, and none moves when they come", () => {
  const waits = (quote, roomy) => columnsOf(quote, undefined, { roomy })
  const company = listing("KO", "EQUITY", { volume: 10.9e6 })
  expect(waits(company, false)).toEqual([["Volume 10.9M", "Avg vol …"], ["Mkt cap …", "P/E …"], YEAR_CELLS])
  expect(waits(company, true)).toEqual([["Volume 10.9M", "Avg vol …"], ["Mkt cap …", "P/E …"], ["Yield …", "200D avg …"], YEAR_CELLS])
  expect(waits(listing("SPY", "ETF", { volume: 3e7 }), true).slice(1, 3)).toEqual([["Expense …", "Yield …"], ["Assets …", "200D avg …"]])
  expect(waits(listing("BTC-USD", "CRYPTOCURRENCY", { volume: 19.9e9 }), false)).toEqual([["24h vol USD 19.9B", "Avg vol …"], ["Mkt cap …", "Supply …"], YEAR_CELLS])
  expect(waits(listing("GC=F", "FUTURE", { volume: 1e5 }), true).slice(1, 3)).toEqual([["Expires …", "Open int …"], ["50D avg …", "200D avg …"]])
  expect(waits(listing("^VIX", "INDEX"), true)).toEqual([["50D avg …", "200D avg …"], YEAR_CELLS])
  // Nothing is asked for a kind with no figures, so nothing is on its way.
  expect(waits(listing("AAPL270115C00200000", "OPTION"), false)).toEqual([YEAR_CELLS])

  const label = text => text.split(" ").slice(0, -1).join(" ")
  const sent = { ...AVERAGES, averageDailyVolume3Month: 25e6, marketCap: 3e11, trailingPE: 24, dividendYield: 2.82 }
  for (const roomy of [false, true]) for (const quote of [company, listing("KO", "EQUITY"), listing("^VIX", "INDEX")]) {
    const before = waits(quote, roomy), after = columnsOf(quote, sent, { roomy })
    expect(before.map(pair => pair.map(label))).toEqual(after.map(pair => pair.map(label)))
    before.forEach((pair, c) => pair.forEach((text, r) => { if (!text.endsWith("…")) expect(after[c][r]).toBe(text) }))
  }
})

test("one answer holds every listing's figures: null for one Yahoo leaves out, and nothing said of one it sent broken", () => {
  const sent = (symbol, more) => ({ symbol, quoteType: "EQUITY", currency: "USD", regularMarketPrice: 100, marketCap: 1e12, ...more })
  const read = (result, symbols) => M.parseFundamentals({ quoteResponse: { result, error: null } }, symbols)
  const both = read([sent("msft", { marketCap: 4e12 }), sent("MSFT"), sent("AAPL"), sent("EVIL")], ["AAPL", "MSFT", "GONE"])
  expect(Object.keys(both).sort()).toEqual(["AAPL", "GONE", "MSFT"])
  expect([both.AAPL.cap.value, both.MSFT.cap.value, both.GONE]).toEqual([1e12, 4e12, null])
  // A price or every figure missing says nothing, so what was kept stays.
  const broken = read([sent("AAPL"), sent("MSFT", { regularMarketPrice: 0 }), sent("KO", { marketCap: null })], ["AAPL", "MSFT", "KO"])
  expect(Object.keys(broken)).toEqual(["AAPL"])
  // So does one that names no kind; a kind Stonks doesn't chart has none.
  const kinds = read([sent("AAPL", { quoteType: undefined }), sent("MSFT", { quoteType: 5 }), sent("KO", { quoteType: "" }), sent("OPT", { quoteType: "OPTION" })], ["AAPL", "MSFT", "KO", "OPT"])
  expect(kinds).toEqual({ OPT: null })
  expect([read([], ["AAPL"]), read([sent("EVIL")], ["AAPL", "MSFT"]), read({ length: 1 }, ["AAPL"])]).toEqual([null, null, null])
  expect(M.quoteUrl(["^GSPC", "EURUSD=X", "BRK-B"], "c/1")).toContain("?symbols=%5EGSPC,EURUSD%3DX,BRK-B&fields=")
  expect([M.quoteUrl([], "c"), M.quoteUrl(["AAPL", "A/B"], "c"), M.quoteUrl(["AAPL"], "")]).toEqual(["", "", ""])
})

test("the once-a-day figures come back from the cache as they were, a day at most, and never from a damaged one", () => {
  const now = 1.8e9
  const entry = sent => ({ status: "ok", checkedAt: now - 3600, fundamentals: figuresSent("KO", "EQUITY", sent) })
  const company = entry({ ...AVERAGES, averageDailyVolume3Month: 25e6, marketCap: 3e11, trailingPE: 24, dividendYield: 2.82, revenue: 4e10, financialCurrency: "USD" })
  const coins = entry({ marketCap: 2e12, circulatingSupply: 2e7, maxSupply: 0 })
  const future = entry({ expireDate: 1803427200, openInterest: 262000, netExpenseRatio: 0.1, netAssets: 1e9, financialCurrency: "USD" })
  const none = { status: "ok", checkedAt: now - 3600, fundamentals: null }
  const kept = saved => M.keptFundamentals(JSON.parse(JSON.stringify(saved)))
  for (const each of [company, coins, future, none]) expect(kept(M.savedFundamentals(each, now))).toEqual(each)
  // A day old, from a clock since put back, or failed: asked for again.
  for (const old of [{ ...company, checkedAt: now - DAY }, { ...company, checkedAt: now + 60 }, { ...company, status: "failed" }, undefined])
    expect(M.savedFundamentals(old, now)).toBeNull()

  const whole = M.savedFundamentals(company, now)
  const wrong = [undefined, null, 5, "x", [], {}, { ...whole, checkedAt: "now" }, { ...whole, figures: undefined }, { ...whole, figures: [] }, { ...whole, figures: "none" }]
  for (const name of Object.keys(whole.figures)) {
    const { [name]: gone, ...rest } = whole.figures
    wrong.push({ ...whole, figures: rest })
    for (const bad of [-1, "12", true, [], {}, { value: 1 }, { price: "9", quoteCurrency: "USD" }]) wrong.push({ ...whole, figures: { ...whole.figures, [name]: bad } })
  }
  for (const [part, bad] of [["value", 1e30], ["price", null], ["currency", 5], ["quoteCurrency", "U".repeat(65)], ["currency", "US\u202eD"]])
    wrong.push({ ...whole, figures: { ...whole.figures, cap: { ...whole.figures.cap, [part]: bad } } })
  wrong.push({ ...whole, figures: { ...whole.figures, supply: { value: 1, most: "all", uncapped: false } } })
  // A cap in another currency than its price's, or an amount in none.
  for (const cap of [{ currency: "GBP" }, { quoteCurrency: "GBp" }, { currency: "GBp", quoteCurrency: "GBp" }])
    wrong.push({ ...whole, figures: { ...whole.figures, cap: { ...whole.figures.cap, ...cap } } })
  for (const name of ["assets", "sales"]) wrong.push({ ...whole, figures: { ...whole.figures, [name]: { value: 1e9, currency: "" } } })
  const pence = { ...whole, figures: { ...whole.figures, cap: { ...whole.figures.cap, currency: "GBP", quoteCurrency: "GBp" } } }
  expect(kept(pence).fundamentals.cap).toEqual(pence.figures.cap)
  for (const saved of wrong) expect(M.keptFundamentals(saved), JSON.stringify(saved)).toBeNull()
  // Only what Stonks reads is taken.
  const extra = kept({ ...whole, more: 1, figures: { ...whole.figures, note: "x", cap: { ...whole.figures.cap, note: "x" } } })
  expect(extra).toEqual(company)
})

test("a saved quote reads the same with its once-a-day figures, without them, and with damaged ones", () => {
  const quote = M.parseChart(chartAnswer())
  const figures = M.savedFundamentals({ status: "ok", checkedAt: T0, fundamentals: figuresSent("KO", "EQUITY", { marketCap: 3e11 }) }, T0 + 60)
  const read = more => M.keptQuotes({ KO: { quote, receivedAt: T0, ...more } }).KO
  expect([read({}), read({ fundamentals: figures }), read({ fundamentals: { checkedAt: 1, figures: { cap: 5 } } })].map(e => [e.quote.price, e.fundamentals && e.fundamentals.fundamentals.cap.value]))
    .toEqual([[quote.price, null], [quote.price, 3e11], [quote.price, null]])
})

test("a future past its contract's last day shows neither that day nor its open interest", () => {
  const last = Date.UTC(2027, 1, 24) / 1000
  const on = now => columnsOf(listing("GC=F", "FUTURE", { volume: 1e5 }), { ...AVERAGES, averageDailyVolume3Month: 158e3, expireDate: last, openInterest: 262000 }, { now })[1]
  expect(on(last + 20 * HOUR)).toEqual(["Expires 24 Feb", "Open int 262K"])
  expect(on(last + 24 * HOUR)).toEqual(["50D avg 101.50", "200D avg 95.25"])
})

const dailyBars = (count, range, bar) => M.parseHistory(historyBody({
  meta: { dataGranularity: range === "5Y" ? "1wk" : "1d", chartPreviousClose: 50 },
  timestamp: Array.from({ length: count }, (_, i) => 1.6e9 + i * (range === "5Y" ? 7 : 1) * DAY),
  quote: Object.fromEntries(["open", "high", "low", "close", "volume"].map(name =>
    [name, Array.from({ length: count }, (_, i) => ({ open: 100, high: 101, low: 99, close: 100, volume: 2e6, ...bar(i) })[name])]))
}), range)

test("a scrub turns the first figures to what has happened since, with that bar's volume where Yahoo counts it honestly, and holds the rest still", () => {
  const t = at(WED, "10:00")
  const day = { ...usStock("KO"), points: [{ t: t - 3 * HOUR, p: 80 }, { t, p: 100, v: 5e5 }, { t: t + 300, p: 104 }] }
  const sent = { ...AVERAGES, averageDailyVolume3Month: 25e6, marketCap: 3e11, trailingPE: 24 }
  const company = listing("KO", "EQUITY", { volume: 10.9e6 })
  const since = (scrubT, more) => columnsOf(company, sent, { day, price: 110, scrubT, ...more })
  const rest = since(0)
  expect(since(t)).toEqual([["Since then +10.00%", "5 min vol 500K"], ...rest.slice(1)])
  // Before the bell Yahoo counts none.
  expect(since(t - 3 * HOUR)).toEqual([["Since then +37.50%"], ...rest.slice(1)])
  const year = dailyBars(60, "1Y", i => ({ volume: i === 3 ? 0 : 2e6 }))
  const on = i => since(year.bars[i].t, { history: year })[0]
  expect([on(2), on(3)]).toEqual([["Since then +10.00%", "Day vol 2.0M"], ["Since then +10.00%"]])
  expect(columnsOf(listing("^VIX", "INDEX"), sent, { day, price: 90, scrubT: t - 3 * HOUR })).toEqual([["Since then +12.50%"], YEAR_CELLS])
  expect(columnsOf(listing("^GSPC", "INDEX"), sent, { day, price: 90, scrubT: t })).toEqual([["Since then \u221210.00%"], YEAR_CELLS])
  expect(columnsOf(listing("^GSPC", "INDEX"), sent, { day, history: year, price: 90, scrubT: year.bars[2].t })).toEqual([["Since then \u221210.00%"], YEAR_CELLS])
  const tone = M.figureColumns({ quote: company, day, history: null, price: 90, scrubT: t, fundamentals: null, year: null })[0][0].tone
  expect(tone).toBe("down")
})

test("a low in another unit never sets a range's scale, and a sharp spike that may have traded does", () => {
  const low = l => dailyBars(8, "All", i => i === 4 ? { low: l } : {}).bars[4].l
  expect([low(1), low(5)]).toEqual([null, 5])
  const pounds = dailyBars(8, "All", i => i === 4 ? { low: 1, high: 10000 } : {})
  expect([M.periodStats(pounds).low.p, M.periodStats(pounds).high.p]).toEqual([99, 101])
  // A corrupt FX wick more than 2x off a quiet bar (USD/CNY June 2014: 6.194/6.161 with low 2.2015) is dropped,
  // while a genuine move where close falls too stays.
  const fxBar = (o, h, l, c) => M.parseHistory(historyBody({
    meta: { symbol: "CNY=X", instrumentType: "CURRENCY", dataGranularity: "1mo" },
    timestamp: [1.4e9], quote: { open: [o], high: [h], low: [l], close: [c], volume: [0] }
  }), "All").bars[0]
  expect(fxBar(6.194, 6.26, 2.2015, 6.161).l).toBeNull()
  expect(fxBar(6.194, 6.26, 2.5, 3.0).l).toBe(2.5)
})

test("a bar not yet over shows no volume, but a stock's day shows its own so far, and a coin's bars within a day none", () => {
  const start = Date.UTC(2026, 11, 14) / 1000
  const volumes = (symbol, instrumentType, interval, range, times, liveAt) => {
    const history = M.parseHistory(historyBody({ meta: { symbol, instrumentType, dataGranularity: interval, regularMarketTime: liveAt }, timestamp: times }), range)
    return history.bars.map(bar => M.barVolume(history, bar))
  }
  const days = [start, start + DAY, start + 2 * DAY]
  const midday = days[2] + 12 * HOUR
  expect(volumes("KO", "EQUITY", "1d", "1Y", days, midday)).toEqual([10, 20, 30])
  // Yahoo stamps a coin's last 24 hours with its UTC day.
  expect(volumes("BTC-USD", "CRYPTOCURRENCY", "1d", "1Y", days, midday)).toEqual([10, 20, null])
  // The week's own bar leaves out today, which Yahoo sends as a bar of its own.
  const weeks = [start - 7 * DAY, start, midday]
  for (const [symbol, kind] of [["KO", "EQUITY"], ["BTC-USD", "CRYPTOCURRENCY"]])
    expect(volumes(symbol, kind, "1wk", "5Y", weeks, midday)).toEqual([10, null, null])
  const quarters = [start, start + 900, start + 1800]
  expect(volumes("KO", "EQUITY", "15m", "1W", quarters, start + 2000)).toEqual([10, 20, null])
  expect(volumes("KO", "EQUITY", "15m", "1W", quarters, start + 2700)).toEqual([10, 20, 30])
  expect(volumes("BTC-USD", "CRYPTOCURRENCY", "15m", "1W", quarters, start + 2700)).toEqual([null, null, null])
})

// A day of `bars` ([minutes past the open, close, high, low]), its figures
// the furthest they went unless `more` says otherwise.
const barDay = (bars, more) => {
  const open = at(WED, "09:30")
  const points = bars.map(([min, p]) => ({ t: open + min * 60, p, v: 5 }))
  const far = (i, pick) => pick(...bars.map(bar => bar[i]))
  const barAt = (i, p) => ({ p, t: open + bars.find(bar => bar[i] === p)[0] * 60 })
  const high = far(2, Math.max), low = far(3, Math.min)
  return { ...usStock("KO"), price: points.at(-1).p, priceDigits: 2, marketTime: points.at(-1).t, prevClose: 100, figuresDay: open, points,
    dayHigh: high, dayLow: low, highBar: barAt(2, high), lowBar: barAt(3, low), ...more }
}
const laid = (day, room) => M.heroGeometry({ symbol: day.symbol, range: "1D", quote: day, day, latest: null, history: null }, calendars, room || null)
const minute = min => at(WED, "09:30") + min * 60

test("the day's line runs through its highest and lowest trades, each at its own bar", () => {
  const g = laid(barDay([[0, 100, 100.5, 99.5], [5, 101, 110, 100.2], [10, 99, 100, 90], [15, 100, 100.4, 99.8]]))
  expect([g.ends.high, g.ends.low].map(end => [end.text, end.t, end.taken])).toEqual([["110.00", minute(5), true], ["90.00", minute(10), true]])
  expect(g.points.length).toBe(4)
  for (const [i, end] of [[1, g.ends.high], [2, g.ends.low]]) expect([g.points[i].x, g.points[i].y]).toEqual([end.x, end.y])
  // Nothing on the line is past either.
  for (const p of g.points) expect(p.y >= g.ends.high.y && p.y <= g.ends.low.y).toBe(true)
})

test("a peak in the newest bar, or two ends in one bar, keep that bar's close and its real time", () => {
  const newest = laid(barDay([[0, 100, 100.5, 99], [5, 101, 101.2, 100.2], [10, 102, 105, 101]]))
  expect([newest.ends.high.t, newest.ends.high.text, newest.ends.high.taken, newest.ends.high.live]).toEqual([minute(10), "105.00", false, true])
  expect([newest.points.length, newest.points.at(-2).y, newest.points.at(-1).t]).toEqual([4, newest.ends.high.y, minute(10)])
  expect(newest.points.at(-1).y).toBeGreaterThan(newest.ends.high.y)

  const both = laid(barDay([[0, 100, 120, 80], [5, 101, 102, 100], [10, 102, 103, 101]]))
  expect([both.ends.high.t, both.ends.low.t]).toEqual([minute(0), minute(0)])
  expect(both.points.slice(1, 3).map(p => p.y)).toEqual([both.ends.high.y, both.ends.low.y])
  // The line still starts at the first bar's close, on the chart.
  expect([both.points[0].x, both.points[0].t]).toEqual([both.ends.high.x, minute(0)])
  // Never out of order, or a bend would fold back.
  for (const g of [newest, both]) for (let i = 1; i < g.points.length; i++)
    expect(g.points[i].x > g.points[i - 1].x && g.points[i].t > g.points[i - 1].t).toBe(true)

  // The newest price at the day's high needs no second point.
  const top = laid(barDay([[0, 100, 100.5, 99], [5, 101, 101.2, 100.2], [10, 105, 105, 101]]))
  expect([top.points.length, top.ends.high.taken, top.ends.high.t]).toEqual([3, true, minute(10)])
})

test("a price standing on the line is the one a scrub reads there, with the move from it", () => {
  const day = barDay([[0, 100, 100.5, 99.5], [5, 101, 110, 100.2], [10, 99, 100, 90], [15, 100, 100.4, 99.8]])
  const high = laid(day).ends.high
  expect(M.rowModel(day, high.t, "pct", null, high)).toMatchObject({ priceText: "110.00", changeText: "+10.00%" })
  expect(M.rowModel(day, high.t, "pct", null).priceText).toBe("101.00")
  const columns = M.figureColumns({ quote: day, day, history: null, fundamentals: null, price: 99, scrubT: high.t, end: high, now: high.t })
  expect(columns[0][0]).toMatchObject({ label: "Since then", value: "\u221210.00%" })
})

test("a high in the session's last bar reads its own price and time, not the close the bar ended on", () => {
  const { session } = usStock("KO"), bell = session.regular.end, last = 385
  const closed = high => barDay([[0, 100, 100.5, 99], [5, 101, 101.2, 100.2], [last, 103, high, 101]], { price: 104, marketTime: bell })
  const said = (day, end) => {
    const t = minute(last), now = bell + 60
    const words = M.words({ quote: day, day, history: null, scrubT: t, end, changeMode: "pct", range: "1D", now, calendars })
    return [M.rowModel(day, t, "pct", null, end).priceText, M.rowModel(day, t, "pct", null, end).asOf,
      M.statusForms(day, now, t, calendars, null, end)[0], words.when.includes("close"), words.said]
  }
  const day = closed(105), high = laid(day).ends.high
  expect([high.p, high.t]).toEqual([105, minute(last)])
  expect(said(day, high)).toEqual(["105.00", minute(last), "At 15:55 \u00b7 Closing bell", false, "at 15:55"])
  // Off the high, the same moment is the close, as it is where the close is the high.
  const close = ["104.00", bell, "At 16:00 \u00b7 Closing bell", true, "at the close"]
  expect(said(day, null)).toEqual(close)
  const top = closed(104)
  expect(said(top, laid(top).ends.high)).toEqual(close)
})

test("the day's ends wait for its bars, and count a trade outside the session only where the line goes", () => {
  const bars = [[0, 100, 100.5, 99.5], [5, 101, 110, 100.2], [10, 99, 100, 90], [15, 100, 100.4, 99.8]]
  // A price-only answer can't say where the day's high was.
  expect(laid(barDay(bars, { highBar: null, closesOnly: true })).ends).toBeNull()
  // One that has it as 1.5.1 saved it can.
  expect(laid(barDay(bars, { highBar: undefined, dayHighAt: minute(5) })).ends.high).toMatchObject({ p: 110, t: minute(5) })
  // Another day's figures say nothing of this one: its own trades do.
  expect(laid(barDay(bars, { figuresDay: minute(0) - DAY })).ends).toMatchObject({ high: { p: 101 }, low: { p: 99 } })
  const early = barDay(bars)
  early.points.unshift({ t: minute(-30), p: 112 })
  expect(laid(early).ends.high).toMatchObject({ p: 112, t: minute(-30) })
  expect(laid(barDay([[0, 100, 101, 99]])).ends).toBeNull()
})

test("the prices keep off the line, the volume and the dot, on every chart height", () => {
  const day = barDay([[0, 100, 100.5, 99.5], [5, 101, 110, 100.2], [10, 99, 100, 90], [15, 100, 100.4, 99.8]])
  const live = barDay([[0, 100, 100.5, 99.5], [5, 101, 102, 90], [10, 104, 110, 100]])
  const width = 448
  // A short screen's, the popup's and the window's.
  for (const height of [101, 172, 220]) for (const quote of [day, live]) {
    const capital = 8, words = 40
    const g = laid(quote, M.chartRoom(height, false, capital, 2))
    const yOf = y => M.PLOT_INSET + y * (height - 2 * M.PLOT_INSET), xOf = x => M.PLOT_INSET + x * (width - 2 * M.PLOT_INSET)
    const [high, low] = ["high", "low"].map(key => M.smoothPrice(key === "high", xOf(g.ends[key].x), yOf(g.ends[key].y), g.ends[key].live, words, capital, width))
    const floor = height - (g.volumes.length ? M.VOLUME_BARS : 0)
    expect([height, high.y >= 0, low.y + capital <= floor]).toEqual([height, true, true])
    expect([high.y + capital < yOf(g.ends.high.y), low.y > yOf(g.ends.low.y)]).toEqual([true, true])
    // The halo reaches 7 px from the dot.
    if (g.ends.high.live) expect(yOf(g.ends.high.y) - high.y - capital).toBeGreaterThan(7)
    for (const label of [high, low]) expect(label.x >= 0 && label.x + words <= width).toBe(true)

    for (const cell of [2, 3]) {
      const r = laid(quote, M.chartRoom(height, true, capital, cell))
      const grid = M.retroGrid(r, width, height, 5, 1)
      const chart = { grid, gridX: 2, pixel: 5, gap: 1 }
      const digits = M.blockCells("110.00").columns
      const [over, under] = ["high", "low"].map(key => M.retroPrice(key === "high", grid.ends[key], digits, cell, chart))
      expect(over.y).toBeGreaterThanOrEqual(5)
      expect(under.y + 5 * cell).toBeLessThanOrEqual((grid.rows - (r.volumes.length ? M.VOLUME_ROWS + 1 : 0)) * 5)
      expect([over.y + 5 * cell <= (grid.ends.high.row) * 5, under.y >= (grid.ends.low.row + 1) * 5]).toEqual([true, true])
      for (const label of [over, under]) {
        // Its ground covers whole cells, seams included.
        expect([(label.gap.x + 1 - 2) % 6, (label.gap.y + 1) % 5]).toEqual([0, 0])
        expect(label.x >= label.gap.x && label.x + digits * cell <= label.gap.x + label.gap.width).toBe(true)
      }
    }
  }
  expect(laid(day, M.chartRoom(101, false, 8, 2)).volumes).toEqual([])
  expect(laid(day, M.chartRoom(172, false, 8, 2)).volumes.length).toBe(4)
})

test("retro lights the high's and the low's rows, and never moves the newest price's", () => {
  const gridOf = bars => M.retroGrid(laid(barDay(bars), M.chartRoom(172, true, 8, 2)), 448, 172, 5, 1)
  const apart = gridOf([[0, 100, 120, 80], [100, 101, 102, 100], [390, 102, 103, 101]])
  expect(apart.ends.high.col).not.toBe(apart.ends.low.col)
  for (const end of [apart.ends.high, apart.ends.low]) expect(apart.levels[end.col]).toBe(end.row)
  expect(Math.min(...apart.levels.filter(row => row !== undefined))).toBe(apart.ends.high.row)
  const now = gridOf([[0, 100, 100.5, 99], [100, 101, 101.2, 100.2], [390, 102, 120, 101]])
  expect(now.ends.high.col).toBe(now.newest - 1)
  expect(now.levels[now.newest]).toBeGreaterThan(now.ends.high.row)
})

test("a range's peak since its last bar is read at its own trade, never at a bar's time", () => {
  const open = at(WED, "09:30")
  const history = { symbol: "KO", range: "1W", interval: "15m", baseline: 100, liveAt: null, gmtoffset: -14400, clocks: [],
    bars: [0, 15, 30, 45].map(min => ({ t: open + min * 60, o: 100, h: 101, l: 99, c: 100 + min / 100, v: 1 })).concat({ t: open + 70 * 60, o: 103, h: 103, l: 103, c: 103, v: null, newest: "reg", clock: { offset: -14400, zone: "EDT" } }) }
  const day = barDay([[0, 100, 100.5, 99.5], [65, 102, 108, 101], [70, 103, 103, 102]])
  const g = M.heroGeometry({ symbol: "KO", range: "1W", quote: day, day, latest: null, history }, calendars, null)
  expect([g.ends.high.text, g.ends.high.t, g.ends.high.taken]).toEqual(["108.00", minute(65), false])
  expect([g.points.length, g.points.at(-2).y, g.points.at(-1).t]).toEqual([6, g.ends.high.y, minute(70)])
  const bar = M.scrubbedBar(history, g.ends.high.t, g.ends.high)
  expect(M.historyScrubForms(history, bar, day)).toEqual([M.historyDateText(history, bar.t, false, "1d") + " 10:35 \u00b7 108.00", M.historyDateText(history, bar.t, false, "1d") + " 10:35"])
  expect(M.historyRowModel(history, day, bar.t, g.ends.high).priceText).toBe("108.00")
})

test("a day's furthest bar is found where Yahoo rounds the day's own figure, and a stray past it is not", () => {
  const start = at(WED, "09:30"), regular = { start, end: at(WED, "16:00") }
  const bars = [[96.1, 95], [96.47860, 95.2], [96.2, 90.37]].map(([h, l], i) => ({ t: start + i * 300, o: 96, c: 96, h, l }))
  // NBIS, 29 December 2026.
  expect(M.furthestBar(bars, regular, "h", 96.479, 0.01)).toEqual({ p: 96.4786, t: start + 300 })
  expect(M.furthestBar(bars, regular, "l", 90.37, 0.01)).toEqual({ p: 90.37, t: start + 600 })
  const stray = bars.concat({ t: start + 900, o: 96, c: 96, h: 99, l: 80 })
  expect([M.furthestBar(stray, regular, "h", 96.479, 0.01).p, M.furthestBar(stray, regular, "l", 90.37, 0.01).p]).toEqual([96.4786, 90.37])
  // Tokyo's bars stop short of its day's low.
  expect(M.furthestBar(bars, regular, "l", 90, 0.01)).toEqual({ p: 90.37, t: start + 600 })
  expect(M.furthestBar(bars.map(bar => ({ ...bar, h: null })), regular, "h", 96.479, 0.01)).toBeNull()
})

test("a currency's price sent upside down is left out, and a real crash never is", () => {
  const read = (instrumentType, [open, high, low, close]) => {
    const bar = M.parseHistory(historyBody({ meta: { symbol: "X", instrumentType, dataGranularity: "1mo" },
      timestamp: [100], quote: { open: [open], high: [high], low: [low], close: [close], volume: [0] } }), "All").bars[0]
    return [bar.h, bar.l]
  }
  // EUR/USD as Yahoo sends January 2012 and December 2023.
  expect(read("CURRENCY", [1.2960923, 1.3233989, 0.76057196, 1.3139569])).toEqual([1.3233989, null])
  expect(read("CURRENCY", [1.089206, 1.1139455, 0.91911757, 1.1055832])).toEqual([1.1139455, null])
  // The other way round, dollars in euros sent as euros in dollars.
  expect(read("CURRENCY", [0.7716, 1 / 0.7606, 0.7556, 0.7611])).toEqual([null, 0.7556])
  // The euro's fall against the franc in January 2015, whose reciprocal also
  // lands inside its bar, and a pair near one, whose own low could be its high.
  expect(read("CURRENCY", [1.2026, 1.2029, 0.8654, 1.0385])).toEqual([1.2029, 0.8654])
  expect(read("CURRENCY", [1.0000, 1.0102, 0.9901, 1.0099])).toEqual([1.0102, 0.9901])
  // Only a currency can be upside down.
  for (const kind of ["EQUITY", "FUTURE", "CRYPTOCURRENCY", "ETF", "INDEX"])
    expect(read(kind, [1.2960923, 1.3233989, 0.76057196, 1.3139569])).toEqual([1.3233989, 0.76057196])
})

test("each stretch of the volume shows its share of the fullest", () => {
  expect(M.volumeColumns([{ x: 0, v: 3 }, { x: 0.1, v: 3 }, { x: 1, v: 12 }], 2, x => x < 0.5 ? 0 : 1)).toEqual([0.5, 1])
})

test("a yield or index counts no volume, whatever Yahoo has on record", () => {
  const body = historyBody({ meta: { symbol: "^TNX" } })
  const yields = M.parseHistory(body, "All")
  expect(yields.bars.map(bar => M.barVolume(yields, bar))).toEqual([null, null, null])
  const sp = M.parseHistory(historyBody({ meta: { symbol: "^GSPC", instrumentType: "INDEX", dataGranularity: "1d" } }), "1Y")
  expect(sp.bars.map(bar => M.barVolume(sp, bar))).toEqual([null, null, null])
  const open = at(WED, "09:30")
  const indexQuote = { ...usStock("^GSPC"), instrumentType: "INDEX", price: 5000, marketTime: open + HOUR, prevClose: 5000,
    points: [{ t: open, p: 5000, v: 4e8 }, { t: open + 300, p: 5010, v: 5e8 }] }
  const g1d = M.heroGeometry({ symbol: "^GSPC", range: "1D", quote: indexQuote, day: indexQuote, latest: null, history: null }, calendars, M.chartRoom(172, false, 8, 2))
  const g1y = M.heroGeometry({ symbol: "^GSPC", range: "1Y", quote: indexQuote, day: indexQuote, latest: null, history: sp }, calendars, M.chartRoom(172, false, 8, 2))
  expect([g1d.volumes, g1y.volumes]).toEqual([[], []])
})

test("a short screen or tiled window tightens gaps and chart so rows never collide with the footer", () => {
  const L = load("Layout.js")
  const spec = screenRoom => ({
    screenRoom, compact: false, margins: 20, groupGap: 7, sectionGaps: [17, 10, 4], footerGap: 15,
    listMenuGap: 5, rowHeight: 49, rowGap: 2, chartHeight: 271, minChartHeight: 167,
    headerTitledHeight: 45, headerBareHeight: 24, bandBlocks: 246, bandGap: 15,
    footerBarHeight: 42, named: false, symbolCount: 7
  })
  // 720p monitor at text size 16: tightens gaps so 3 rows + footer fit inside 668 px.
  const shortScreen = L.measure(spec(656))
  expect(shortScreen.sectionGap).toBe(4)
  expect(shortScreen.smallestHeight).toBeLessThanOrEqual(668)
  const placedShort = L.place(shortScreen, 668, 246 + 3 * shortScreen.bandGap + L.chartHeight(shortScreen, 668))
  const rowsShort = L.rows(placedShort, 668, 0)
  expect(rowsShort.listHeight).toBe(shortScreen.threeRows)
  expect(placedShort.chromeHeight + rowsShort.listHeight).toBeLessThanOrEqual(668)

  // Tall monitor, forced into a short 600 px tiled pane: chart gives way below minChartHeight
  // and absorbs spare sub-row height so rows sit snug above the footer with no dead gap.
  const tallScreen = L.measure(spec(1376))
  expect(tallScreen.sectionGap).toBe(17)
  const chartTiled = L.chartHeight(tallScreen, 600)
  expect(chartTiled).toBeLessThan(tallScreen.minChartHeight)
  expect(chartTiled).toBeGreaterThanOrEqual(tallScreen.leastChart)
  const placedTiled = L.place(tallScreen, 600, 246 + 3 * tallScreen.bandGap + chartTiled)
  const rowsTiled = L.rows(placedTiled, 600, 0)
  expect(placedTiled.chromeHeight + rowsTiled.listHeight).toBe(600)
})

test("the once-a-day figures wanted are the charted listings', then the rows' in sight, each once its quote is in", () => {
  const quotes = { MSFT: { ...usStock("MSFT"), currency: "USD" }, KO: usStock("KO"), "BTC-USD": coin("BTC-USD"), OPT: { ...usStock("OPT"), instrumentType: "OPTION" } }
  const preview = { "SHOP.TO": { ...usStock("SHOP.TO"), exchange: "TOR", currency: "CAD" } }
  expect(M.fundamentalsWanted(["MSFT", "SHOP.TO"], [], quotes, {})).toEqual(["MSFT"])
  expect(M.fundamentalsWanted(["MSFT", "SHOP.TO"], ["KO", "BTC-USD", "MSFT", "OPT", "NEW"], quotes, preview)).toEqual(["MSFT", "SHOP.TO", "KO", "BTC-USD"])
  expect(M.fundamentalsWanted([], [], quotes, preview)).toEqual([])
})

test("the clock steps on the minute while open, wakes only at real deadlines while closed, and stops when closed with no deadline", () => {
  const now = at(WED, "12:00")
  const ms = now * 1000 + 250
  expect(M.clockWait(true, ms, now, [])).toBe(59755)
  expect(M.clockWait(false, ms, now, [])).toBe(0)
  expect(M.clockWait(true, ms, now, [now + 20, now - 5, now + 600, 0])).toBe(19755)
  expect(M.clockWait(false, ms, now, [now + 20, now - 5, now + 600, 0])).toBe(19755)
  expect(M.clockWait(false, ms, now, [now + 600])).toBe(599755)
  expect(M.clockWait(false, ms, now - 3, [now - 1])).toBe(5)
  const overdue = owed => M.clockWait(false, ms, now, [M.overdueAt(owed, now)])
  expect(overdue({ AAPL: now - 60, MSFT: now - 30 })).toBe(29755)
  expect(overdue({ AAPL: now - 100 })).toBe(0)
  expect(overdue({})).toBe(0)
  expect(M.nextBellAt(usStock("AAPL", WED), at(WED, "12:00"), calendars)).toBe(at(WED, "16:00"))
  expect(M.nextBellAt(usStock("AAPL", WED), at(WED, "17:00"), calendars)).toBe(at("2026-10-22", "09:30"))
  const nightNow = at(WED, "22:00") + 17
  const nextOver = M.overnightNext({
    open: true, pill: true, featured: "AAPL", overnightSymbols: ["AAPL", "MSFT"],
    allSymbols: ["AAPL", "MSFT"], inSight: ["AAPL", "MSFT"], preview: "", previewShown: false,
    previewQuote: null, listDates: {}, nights: { AAPL: { status: "ok", at: nightNow - 280, through: nightNow - 280, bars: [] } },
    yahooHole: null, now: nightNow, calendars
  })
  expect(nextOver).toBe(nightNow + 20)
})

test("community themes that one hue, a faint colour, or a tinted light ground would trip", () => {
  const colour = c => typeof c === "string" ? M.hexColor(c) : c
  const greenAndRed = pair => {
    const [up, down] = [colour(pair.up), colour(pair.down)]
    expect([up.g >= 1.25 * Math.max(up.r, up.b), down.r >= 1.25 * Math.max(down.g, down.b)]).toEqual([true, true])
  }
  const cases = [
    { name: "Clear light", green: "#008000", red: "#b00000", ground: "#ffffff", want: "theme" },
    { name: "CpUnk", link: "https://github.com/stannorbvb-cmd/cpunk", green: "#D1D2D1", red: "#f82a2a", ground: "#040303", want: "dark" },
    { name: "Mars", link: "https://github.com/steve-lohmeyer/omarchy-mars-theme", green: "#7b534e", red: "#e07b5f", ground: "#000000", want: "dark" },
    { name: "Sakura", link: "https://github.com/bjarneo/omarchy-sakura-theme", green: "#f29b9a", red: "#e85f6f", ground: "#0d0509", want: "dark" },
    { name: "Waveform Dark", link: "https://github.com/hipsterusername/omarchy-waveform-dark-theme", green: "#ff6600", red: "#ff3333", ground: "#0a0a0a", want: "theme" },
    { name: "Naysayer", link: "https://github.com/brianblakely/omarchy-naysayer-theme", green: "#90ee90", red: "#800000", ground: "#072626", want: "dark" },
    { name: "Solarized Light", link: "https://github.com/dfrico/omarchy-solarized-light-theme", green: "#859900", red: "#dc322f", ground: "#fdf6e3", want: "light" },
    { name: "Gruvbox Light", link: "https://github.com/Kushal0924/omarchy-gruvbox-light-theme", green: "#98971a", red: "#cc241d", ground: "#f2e5bc", want: "light" },
    { name: "Map Quest", link: "https://github.com/ItsABigIgloo/omarchy-mapquest-theme", green: "#3a443d", red: "#4f351e", ground: "#ecd3a1", want: "light" }
  ]
  for (const c of cases) {
    const [red, ground] = [M.hexColor(c.red), M.hexColor(c.ground)]
    const got = M.trend(c.green, red, ground)
    if (c.want === "theme") expect([c.name, got]).toEqual([c.name, { up: c.green, down: red }])
    else greenAndRed(got)
    const floor = { theme: 3, light: 4.5, dark: 6 }[c.want]
    expect([c.name, M.paired(M.hexOf(colour(got.up)), colour(got.down))]).toEqual([c.name, true])
    expect([c.name, M.contrast(colour(got.up), ground) >= floor, M.contrast(colour(got.down), ground) >= floor]).toEqual([c.name, true, true])
  }
  const red = M.hexColor("#ff2800")
  greenAndRed(M.trend("#3ddc84", red, M.hexColor("#c40000")))
  expect(M.trend("#3ddc84", red, M.hexColor("#0d0d0f"))).toEqual({ up: "#3ddc84", down: red })
  greenAndRed(M.trend("#3a3a3a", M.hexColor("#2a2a2a"), M.hexColor("#000000")))
  const mid = M.hexColor("#808080"), greyPair = M.trend("#777777", M.hexColor("#555555"), mid)
  greenAndRed(greyPair)
  const chroma = c => Math.hypot(M.oklab(c).a, M.oklab(c).b)
  expect([greyPair.up, chroma(colour(greyPair.up)) >= 0.07, M.contrast(colour(greyPair.up), mid) >= 3]).toEqual([greyPair.up, true, true])
  const bar = M.hexColor("#bb0022"), barPair = M.trend("#777777", M.hexColor("#555555"), bar)
  expect([M.contrast(colour(barPair.up), bar) >= 6, chroma(colour(barPair.up)) >= 0.063]).toEqual([true, true])
  for (const grey of ["#454545", "#484848"]) {
    const ground = M.hexColor(grey), pair = M.trend("#777777", M.hexColor("#555555"), ground)
    greenAndRed(pair)
    expect([grey, M.contrast(colour(pair.up), ground) >= 6, M.contrast(colour(pair.down), ground) >= 6]).toEqual([grey, true, true])
  }
})

test("on a clear bar over a light wallpaper the pill's colours are judged on the light ground its text was chosen for", () => {
  const barText = M.hexColor("#c0caf5"), themeBackground = M.hexColor("#1a1b26"), barBackground = M.hexColor("#1a1b26")
  const colour = c => typeof c === "string" ? M.hexColor(c) : c
  const light = M.barGround(true, themeBackground, barText, barBackground)
  expect(light).toBe("#c0caf5")
  const pair = M.trend("#9ece6a", M.hexColor("#f7768e"), M.hexColor(light))
  expect([M.contrast(colour(pair.up), M.hexColor(light)) >= 3, M.contrast(colour(pair.down), M.hexColor(light)) >= 3]).toEqual([true, true])
  expect(M.barGround(true, barText, barText, barBackground)).toBe("#1a1b26")
  expect(M.barGround(false, themeBackground, barText, barBackground)).toBe("#1a1b26")
})

async function hostile(cases) {
  const rules = ["Format", "Quote", "Search", "History", "Overnight"]
  return Promise.all(cases.map(async c => {
    const child = Bun.spawn([process.execPath, "-e", `
      import { load } from ${JSON.stringify(join(import.meta.dir, "load.js"))}
      const M = Object.assign({}, ...${JSON.stringify(rules)}.map(name => load(name + ".js")))
      const json = JSON.parse(await Bun.stdin.text())
      let out
      try { out = ${c.call} } catch (e) { out = "threw " + e.name }
      console.log(JSON.stringify(out))`],
      { stdin: new Blob([JSON.stringify(c.answer)]), stdout: "pipe", stderr: "pipe", timeout: 10000 })
    const [text, error, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    return [c.name, child.signalCode ? "no answer in 10 s" : code === 0 ? JSON.parse(text) : "exited " + code + ": " + error.trim()]
  }))
}
const POSING = { length: 1e300 }
const T0 = 1791386400
const times = n => Array.from({ length: n }, (_, i) => T0 + 300 * i)
const period = (start, end) => ({ start, end, gmtoffset: -14400, timezone: "EDT" })
const chartAnswer = (edit, periods) => {
  const answer = { chart: { result: [{
    meta: { symbol: "X", regularMarketPrice: 10, regularMarketTime: T0 + 600, gmtoffset: -14400, tradingPeriods: periods ||
      { pre: [[period(T0 - 3600, T0)]], regular: [[period(T0, T0 + 3600)]], post: [[period(T0 + 3600, T0 + 7200)]] } },
    timestamp: times(3),
    indicators: { quote: [{ open: [10, 10, 10], high: [10, 10, 10], low: [10, 10, 10], close: [10, 10, 10] }] }
  }] } }
  if (edit) edit(answer.chart.result[0], answer)
  return answer
}
const rangeAnswer = edit => chartAnswer(edit, [[period(T0, T0 + 3600)]])
const bars = r => r.indicators.quote[0]

test("a hostile chart or spark answer reads as no answer, at once", async () => {
  const read = "M.parseChart(json, []) && 'read'"
  const spark = "M.sparkResults(json) && 'read'"
  const kept = "M.keptQuotes({ X: { quote: json, receivedAt: 1 } }).X ? 'read' : null"
  const saved = edit => {
    const quote = JSON.parse(JSON.stringify(M.parseChart(chartAnswer(), [])))
    if (edit) edit(quote)
    return quote
  }
  const cases = [
    { name: "a day answer, as sent", call: read, answer: chartAnswer(), want: "read" },
    { name: "a futures symbol sent as an object", call: "M.parseChart(json, []).symbol",
      answer: chartAnswer(r => { r.meta.instrumentType = "FUTURE"; r.meta.symbol = { toString: null } }), want: "" },
    { name: "a future without a usable clock", call: read, answer: chartAnswer(r => {
      delete r.meta.tradingPeriods
      Object.assign(r.meta, { symbol: "GC=F", instrumentType: "FUTURE", gmtoffset: { toString: null },
        exchangeTimezoneName: "America/New_York", currentTradingPeriod: { regular: period(T0, T0 + DAY - 60) } })
    }) },
    { name: "bar times posing", call: read, answer: chartAnswer(r => { r.timestamp = POSING }) },
    { name: "closes posing", call: read, answer: chartAnswer(r => { bars(r).close = POSING }) },
    { name: "opens posing", call: read, answer: chartAnswer(r => { bars(r).open = POSING }) },
    { name: "a session's days posing", call: read, answer: chartAnswer(r => { r.meta.tradingPeriods.regular = POSING }) },
    { name: "a day's periods posing", call: read, answer: chartAnswer(r => { r.meta.tradingPeriods.regular = [POSING] }) },
    { name: "a day's period null", call: read, answer: chartAnswer(r => { r.meta.tradingPeriods.pre = [[null]] }) },
    { name: "a spark day with a period null", call: "M.sparkQuote(json, null, [])",
      answer: chartAnswer(r => { r.meta.tradingPeriods.pre = [[null]] }).chart.result[0] },
    { name: "a spark day whose period ends at an object", call: "M.sparkQuote(json, null, [])",
      answer: chartAnswer(null, [[period(T0, { toString: null })]]).chart.result[0] },
    { name: "a current period ending at an object", call: read,
      answer: chartAnswer(r => { r.meta.currentTradingPeriod = { regular: period(T0, { toString: null }) } }) },
    { name: "a period's start as text", call: read, answer: chartAnswer(r => { r.meta.tradingPeriods.regular[0][0].start = String(T0) }) },
    { name: "a period's offset an object", call: read, answer: chartAnswer(r => { r.meta.tradingPeriods.post[0][0].gmtoffset = { toString: null } }) },
    { name: "a current pre-market spanning centuries", call: read, answer: chartAnswer(r => {
      delete r.meta.tradingPeriods
      r.meta.currentTradingPeriod = { pre: period(T0, 1e12 + 300), regular: period(1e12 + 300, 1e12 + 23700) }
      r.timestamp = [T0, T0 + 300, 1e12]
    }) },
    { name: "a day's periods spanning centuries", call: read,
      answer: chartAnswer(r => { r.meta.tradingPeriods.pre = [[period(T0 - 3600, T0 - 3000), period(1e12, 1e12 + 300)]] }) },
    { name: "a saved quote, as kept", call: kept, answer: saved(), want: "read" },
    { name: "a saved quote whose pre-market spans centuries", call: kept,
      answer: saved(q => { q.session.pre = { start: T0 - 3600, end: 1e12 } }) },
    { name: "a saved quote whose points pose as an array", call: kept,
      answer: saved(q => { q.points = POSING }) },
    { name: "a saved quote whose clocks pose as an array", call: kept,
      answer: saved(q => { q.clocks = POSING }) },
    { name: "a saved quote whose day before has points posing as an array", call: kept,
      answer: saved(q => { q.before = { session: q.session, points: POSING } }) },
    { name: "a day with no session", call: read,
      answer: chartAnswer(r => { r.meta.tradingPeriods.regular = [[]] }) },
    { name: "a two-day answer whose day before has no session", call: read, answer: chartAnswer(r => {
      r.meta.tradingPeriods.pre = [[period(T0 - 90000, T0 - 86400)], [period(T0 - 3600, T0)]]
    }) },
    { name: "a saved quote with no session", call: kept, answer: saved(q => { q.session.regular = null }) },
    { name: "a saved quote whose day before has no session", call: kept,
      answer: saved(q => { q.before = { session: { pre: null, regular: null, post: null }, points: [] } }) },
    { name: "bar times over budget", call: read, answer: chartAnswer(r => { r.timestamp = times(M.MOST_BARS + 1) }) },
    { name: "closes over budget", call: read, answer: chartAnswer(r => { bars(r).close = times(M.MOST_BARS + 1).map(() => 10) }) },
    { name: "a session's days over budget", call: read,
      answer: chartAnswer(r => { r.meta.tradingPeriods.pre = times(M.MOST_DAYS + 1).map(() => [period(T0 - 3600, T0)]) }) },
    { name: "bar times out of order", call: read, answer: chartAnswer(r => { r.timestamp = [T0, -8e12, T0 + 600] }) },
    { name: "a day's periods over budget", call: read,
      answer: chartAnswer(r => { r.meta.tradingPeriods.pre = [times(M.MOST_PERIODS + 1).map(() => period(T0 - 3600, T0))] }) },
    { name: "bar times no Date holds", call: read, answer: chartAnswer(r => { r.timestamp = [0, 1e300, 2e300] }) },
    { name: "a spark day with its bar times posing", call: "M.sparkQuote(json, null, [])",
      answer: chartAnswer(r => { r.timestamp = POSING }).chart.result[0] },
    { name: "a spark answer, as sent", call: spark, answer: { spark: { result: [{ symbol: "X", response: [chartAnswer().chart.result[0]] }] } }, want: "read" },
    { name: "spark listings posing", call: spark, answer: { spark: { result: POSING } } },
    { name: "spark listings over budget", call: spark,
      answer: { spark: { result: times(M.MOST_SPARKS + 1).map(t => ({ symbol: "S" + t, response: [chartAnswer().chart.result[0]] })) } } }
  ]
  expect(await hostile(cases)).toEqual(cases.map(c => [c.name, c.want === undefined ? null : c.want]))
}, 60000)

test("a hostile range answer reads as no answer, at once", async () => {
  const read = "M.parseHistory(json, '1M', []) && 'read'"
  const cases = [
    { name: "a range answer, as sent", call: read, answer: rangeAnswer(), want: "read" },
    { name: "bar times posing", call: read, answer: rangeAnswer(r => { r.timestamp = POSING }) },
    ...["open", "high", "low", "close"].map(list =>
      ({ name: list + "s posing", call: read, answer: rangeAnswer(r => { bars(r)[list] = POSING }) })),
    { name: "a day's periods posing", call: read, answer: rangeAnswer(r => { r.meta.tradingPeriods = [POSING] }) },
    { name: "bar times over budget", call: read, answer: rangeAnswer(r => { r.timestamp = times(M.MOST_BARS + 1) }) },
    { name: "days over budget", call: read,
      answer: rangeAnswer(r => { r.meta.tradingPeriods = times(M.MOST_DAYS + 1).map(() => [period(T0, T0 + 3600)]) }) },
    { name: "bar times no Date holds", call: read, answer: rangeAnswer(r => { r.timestamp = [0, 1e300, 2e300] }) }
  ]
  expect(await hostile(cases)).toEqual(cases.map(c => [c.name, c.want === undefined ? null : c.want]))
}, 60000)

test("a hostile cap and P/E answer leaves the figures it would have fed unknown, at once", async () => {
  const item = edit => {
    const q = { symbol: "AAPL", quoteType: "EQUITY", currency: "USD", regularMarketPrice: 250, marketCap: 4e12, trailingPE: 35, epsTrailingTwelveMonths: 7 }
    if (edit) edit(q)
    return q
  }
  const quoteAnswer = edit => {
    const answer = { quoteResponse: { result: [item()], error: null } }
    if (edit) edit(answer.quoteResponse)
    return answer
  }
  const read = "(M.parseFundamentals(json, ['AAPL']) || {}).AAPL || null"
  const figures = {
    cap: { value: 4e12, price: 250, currency: "USD", quoteCurrency: "USD" },
    pe: { ratio: 35, price: 250, quoteCurrency: "USD" },
    averageVolume: null, average50: null, average200: null, dividendYield: null, fee: null, assets: null, supply: null, openInterest: null, expires: null,
    sales: null
  }
  const posing = Object.fromEntries(["marketCap", "trailingPE", "epsTrailingTwelveMonths", "revenue", "financialCurrency", "averageDailyVolume3Month",
    "fiftyDayAverage", "twoHundredDayAverage", "dividendYield", "netExpenseRatio", "netAssets", "circulatingSupply", "maxSupply", "openInterest", "expireDate"].map(f => [f, POSING]))
  const cases = [
    { name: "an answer, as sent", call: read, answer: quoteAnswer(), want: figures },
    { name: "the result list posing", call: read, answer: quoteAnswer(r => { r.result = POSING }) },
    { name: "the result list over budget", call: read, answer: quoteAnswer(r => { r.result = times(M.MOST_FUNDAMENTALS + 1).map(() => item()) }) },
    { name: "an error in the response", call: read, answer: quoteAnswer(r => { r.error = { code: "Unauthorized" } }) },
    { name: "empty result", call: read, answer: quoteAnswer(r => { r.result = [] }) },
    { name: "another symbol's quote", call: read, answer: quoteAnswer(r => { r.result = [item(q => { q.symbol = "MSFT" })] }) },
    { name: "a kind Stonks doesn't chart", call: read, answer: quoteAnswer(r => { r.result = [item(q => { q.quoteType = "OPTION" })] }) },
    { name: "regularMarketPrice posing", call: read, answer: quoteAnswer(r => { r.result = [item(q => { q.regularMarketPrice = POSING })] }) },
    { name: "every figure posing", call: read, answer: quoteAnswer(r => { r.result = [item(q => { Object.assign(q, posing) })] }) },
    { name: "negative cap and P/E", call: read,
      answer: quoteAnswer(r => { r.result = [item(q => { q.marketCap = -1; q.trailingPE = -5; q.epsTrailingTwelveMonths = -2; q.revenue = -100 })] }) }
  ]
  expect(await hostile(cases)).toEqual(cases.map(c => [c.name, c.want === undefined ? null : c.want]))
}, 60000)

test("a hostile search or Robinhood answer reads as no answer, at once", async () => {
  const quote = { symbol: "SHOP", quoteType: "EQUITY", exchange: "NMS", longname: "Shopify Inc." }
  const result = historicals => ({ symbol: "NEST", historicals })
  const trade = { begins_at: "2026-10-07T00:00:00Z", close_price: "10.00", session: "overnight", interpolated: false }
  const nest = "M.overnightAnswer(json.results, ['NEST'], 0).bars.length"
  const cases = [
    { name: "a search, as sent", call: "M.parseSearch(json).results.length", answer: { quotes: [quote] }, want: 1 },
    { name: "search quotes posing", call: "M.parseSearch(json)", answer: { quotes: POSING } },
    { name: "search quotes over budget", call: "M.parseSearch(json) && 'read'", answer: { quotes: times(M.MOST_QUOTES + 1).map(() => quote) } },
    { name: "trades, as sent", call: nest, answer: { results: [result([trade])] }, want: 1 },
    { name: "Robinhood's results posing", call: "M.overnightResults(json)", answer: { results: POSING } },
    { name: "Robinhood's results over budget", call: "M.overnightResults(json) && 'read'", answer: { results: times(M.MOST_RESULTS + 1).map(() => result([])) } },
    { name: "a listing's trades posing", call: nest, answer: { results: [result(POSING)] }, want: 0 },
    { name: "a listing's trades over budget", call: nest, answer: { results: [result(times(M.MOST_TRADES + 1).map(() => trade))] }, want: 0 },
    { name: "a trade in a session Robinhood never sends", call: nest, answer: { results: [result([{ ...trade, session: "__proto__" }])] }, want: 0 },
    { name: "a listing date, as sent", call: "M.listDates(json, ['NEST'])", answer: { results: [{ symbol: "NEST", list_date: "2026-11-19" }] }, want: { NEST: "2026-11-19" } },
    { name: "listing dates posing", call: "M.listDates(json, ['NEST'])", answer: { results: POSING } },
    { name: "listing dates over budget", call: "M.listDates(json, ['NEST'])", answer: { results: times(3).map(() => ({ symbol: "NEST", list_date: "2026-11-19" })) } },
    { name: "a listing date posing as a list", call: "M.listDates(json, ['NEST'])", answer: { results: [{ symbol: "NEST", list_date: ["2026-11-19"] }] }, want: {} }
  ]
  expect(await hostile(cases)).toEqual(cases.map(c => [c.name, c.want === undefined ? null : c.want]))
}, 60000)

test("the footer says a save that didn't land ahead of the update, says what to do with a file it can't read, and offers the update and the restart only when no change would be lost", () => {
  const file = "~/.config/omarchy/grvc.stonks.json"
  const says = state => M.footerNotice(state, file)
  expect(says({})).toMatchObject({ text: "", actions: [], updateOffer: "", restartable: true })
  expect(says({ releasedTo: "1.3.0" })).toMatchObject({ text: "", updateOffer: "1.3.0", restartable: true })
  expect(says({ updatedTo: "1.2.0", releasedTo: "1.2.0" })).toMatchObject({ text: "Updated to 1.2.0 · click to restart the shell", updateOffer: "" })
  expect(says({ saveFailed: true, updatedTo: "1.2.0" }))
    .toMatchObject({ text: "Your changes aren't saved", actions: ["click to try again"], restartable: false })
  expect(says({ unreadable: true, releasedTo: "1.3.0" }))
    .toMatchObject({ text: "Couldn't load your watchlists", actions: ["fix or remove " + file, "fix " + file], updateOffer: "1.3.0", restartable: false })
  expect(says({ unreadable: true, editsUnsaved: true }).text).toBe("Your changes aren't saved")
  expect(says({ unreadable: true, saveFailed: true }).text).toBe("Couldn't load your watchlists")
})

test("search keeps each answer by the words it answers until it closes: two words get their own, any words at all, and words that failed or are asked again aren't kept", () => {
  const apple = { results: [{ symbol: "AAPL" }] }
  const pineapple = { results: [{ symbol: "PINE" }] }
  var kept = new Map()
  for (const [words, found] of [["app", apple], ["apple", pineapple], ["constructor", apple], ["__proto__", pineapple], ["App", pineapple]]) kept = M.withAnswer(kept, words, found)
  expect(["app", "apple", "constructor", "__proto__", "App", "ap"].map(words => M.keptAnswer(kept, words)))
    .toEqual([apple, pineapple, apple, pineapple, pineapple, null])
  expect(M.withAnswer(kept, "ap", null)).toBe(kept)
  const again = M.withoutAnswer(kept, "app")
  expect([M.keptAnswer(again, "app"), M.keptAnswer(again, "apple"), M.keptAnswer(kept, "app")]).toEqual([null, pineapple, apple])
  let many = new Map()
  for (let i = 0; i < 64; i++) many = M.withAnswer(many, "w" + i, apple)
  many = M.withAnswer(many, "w0", pineapple)
  many = M.withAnswer(many, "w64", apple)
  expect([many.size, M.keptAnswer(many, "w1"), M.keptAnswer(many, "w0"), M.keptAnswer(many, "w64")]).toEqual([64, null, pineapple, apple])
})

test("search leaves out a symbol no request can carry", () => {
  const found = M.parseSearch(JSON.parse('{"quotes":[{"symbol":"\\ud800","quoteType":"EQUITY"},{"symbol":"AAPL","quoteType":"EQUITY"}]}'))
  expect(found.results.map(r => M.chartUrl(r.symbol))).toEqual([M.chartUrl("AAPL")])
})

test("search names are whole, so the row's own ellipsis is the only cut", () => {
  const rows = M.parseSearch({ quotes: [
    { symbol: "TSLT", shortname: "T-REX 2X Long Tesla Daily Targe", longname: "T-REX 2X Long Tesla Daily Target ETF", exchange: "BTS", quoteType: "ETF" },
    { symbol: "VUAA.DE", shortname: "Vanguard S&P 500 UCITS ETF    R", longname: null, exchange: "GER", quoteType: "ETF" },
    { symbol: "MTX.F", shortname: "MTU Aero Engines AG           N", exchange: "FRA", quoteType: "EQUITY" },
    { symbol: "TSLA260918C00400000", shortname: "TSLA Sep 2026 400 call", exchange: "OPR", quoteType: "OPTION" },
    { shortname: "No symbol", exchange: "NMS", quoteType: "EQUITY" },
    { symbol: "BARE", exchange: "NMS", quoteType: "EQUITY" }
  ] }).results
  expect(rows.map(r => r.name)).toEqual([
    "T-REX 2X Long Tesla Daily Target ETF", "Vanguard S&P 500 UCITS ETF", "MTU Aero Engines AG", "BARE"
  ])
})

test("a close that isn't a finite number is a missing bar, in the day and in a range", () => {
  for (const bad of [{ toString: null }, JSON.parse("1e309"), "10"]) for (const at of [1, 2]) {
    const sent = close => r => { bars(r).close[at] = close }
    expect(M.parseChart(chartAnswer(sent(bad)), [])).toEqual(M.parseChart(chartAnswer(sent(null)), []))
    expect(M.parseHistory(rangeAnswer(sent(bad)), "1M", [])).toEqual(M.parseHistory(rangeAnswer(sent(null)), "1M", []))
  }
})

test("an answer's offset that isn't one is none, in the day and in a range", () => {
  for (const bad of [{ toString: null }, "-14400", 1e13]) {
    const sent = offset => r => { r.meta.gmtoffset = offset }
    expect(M.parseChart(chartAnswer(sent(bad)), []).gmtoffset).toBe(0)
    expect(M.parseHistory(rangeAnswer(sent(bad)), "1M", []).gmtoffset).toBe(0)
  }
})

test("a hostile Robinhood's hours keep at most a day's request's trades, and times ahead of the clock ask for a day", () => {
  const hour = k => M.overnightAnswer([{ symbol: "X", historicals: Array.from({ length: 150 }, (_, j) =>
    ({ begins_at: new Date((T0 + k * 300 + j) * 1000).toISOString(), close_price: "10", session: "overnight", interpolated: false })) }], ["X"], 0)
  let kept = hour(0)
  for (let k = 1; k <= 100; k++) kept = M.joinTrades(kept, hour(k))
  expect(kept.bars.length).toBe(M.MOST_TRADES)
  expect(kept.bars.slice(-150)).toEqual(hour(100).bars)
  expect(M.overnightSpan(kept, T0)).toBe("day")
  expect(M.overnightSpan({ through: T0 + 60 }, T0)).toBe("day")
})

test("a quote's time no Date holds is none: its price and chart stay, and its time reads as not sent", () => {
  const sent = time => M.parseChart(chartAnswer(r => { r.meta.regularMarketTime = time; r.meta.gmtoffset = 32400 }), [])
  const none = sent(undefined)
  const said = q => [M.freshnessText(M.freshness({ status: "ok", answeredAt: T0 }, q, T0 + 600, 0, false), q, null),
    M.words({ quote: q, day: q, history: null, scrubT: 0, changeMode: "pct", range: "1D", now: T0 + 600, calendars: null })]
  for (const bad of [1e300, 8.64e12]) {
    expect(sent(bad)).toEqual(none)
    expect(said(sent(bad))).toEqual(said(none))
  }
  expect(none.price).toBe(10)
  expect(none.points.length).toBe(3)
  expect(said(none)[0]).toBe("TIME UNKNOWN")
})

test("a paused host says why prices stopped and when Stonks tries again, on the reader's clock, in every form; an open one says nothing", () => {
  const at = Date.UTC(2026, 9, 27, 20, 0) / 1000
  expect(M.hostPause("", at + 30, at)).toBe(null)
  expect(M.hostPause("none", at + 60, at)).toEqual({ why: "Can't connect. Check your internet.", when: "Retrying in 1 minute.",
    forms: ["Can't connect · Check your internet · Retrying in 1 minute", "Can't connect · Retrying in 1m", "Can't connect · 1m"] })
  expect(M.hostPause("none", at + 72, at).forms).toEqual(["Can't connect · Check your internet · Retrying in 2 minutes",
    "Can't connect · Retrying in 2m", "Can't connect · 2m"])
  expect(M.hostPause("none", at, at).forms[2]).toBe("Can't connect · 1m")
  expect(M.hostPause("refused", at + 12 * 60 + 40, at)).toEqual({ why: "The price server is busy.", when: "Retrying at 16:12.",
    forms: ["The price server is busy · Retrying at 16:12", "Server busy · Retrying at 16:12", "Server busy · 16:12"] })
  expect(M.hostPause("refused", at, at).forms).toEqual(["The price server is busy · Retrying now", "Server busy · Retrying now",
    "Server busy · Retrying"])
})

test("the stocks that warn are those whose own freshness warns, at every second, previews and owed refreshes included", () => {
  const T = at("2026-09-08", "12:00")
  const quote = { symbol: "Q", instrumentType: "EQUITY", exchange: "NASDAQ", currency: "USD", gmtoffset: -14400, prevClose: 100, price: 101,
    priceDigits: 2, marketTime: T - 600,
    session: { regular: { start: at("2026-09-08", "09:30"), end: at("2026-09-08", "16:00") } },
    points: [{ t: at("2026-09-08", "09:30"), p: 100.5 }, { t: T - 600, p: 101 }] }
  const ok = { status: "ok", answeredAt: T - 600 }
  const entries = { A: { status: "failed", answeredAt: T - 60 }, B: ok, C: ok, E: { status: "saved", answeredAt: 0 }, G: ok, H: ok }
  const previewEntries = { D: { status: "failed" }, H: { status: "failed" }, I: ok }
  const quotes = { A: quote, B: quote, C: quote, E: quote, G: quote, H: quote, I: quote }
  const owed = { B: T - 100, C: T - 30, E: T - 89, F: T - 90, I: T + 20, OTHER: T - 50 }
  const asking = { G: true, C: true }
  const lists = [["A", "B", "C", "D", "E", "F", "G", "H", "I"], ["C", "E"], ["G", "H"], []]
  for (let now = T - 120; now <= T + 240; now++) {
    for (const symbols of lists) {
      for (const owing of [owed, {}]) {
        const warns = symbols.filter(s => M.freshnessWarns(M.freshness(entries[s] || previewEntries[s] || null, quotes[s] || null, now,
          owing[s] || 0, !!asking[s]))).length
        expect(M.warningCount(symbols, entries, previewEntries, owing, M.overdueClock(owing, now))).toBe(warns)
      }
    }
  }
  const bad = { status: "failed", missing: true, answeredAt: T }
  expect(M.warningCount(["BAD"], { BAD: bad }, {}, {}, 0)).toBe(0)
  expect(M.sourceDown(["BAD"], { BAD: bad }, {}, {}, 0)).toBe(false)
  expect(M.sourceDown(["A", "B", "BAD"], { A: ok, B: ok, BAD: bad }, {}, { A: T - 100, B: T - 100 }, T)).toBe(true)
  expect(M.sourceDown(["A", "B", "BAD"], { A: ok, B: ok, BAD: bad }, {}, { A: T - 100, B: T - 100, BAD: T - 100 }, T)).toBe(true)
  expect(M.sourceDown(["A", "B", "BAD"], { A: ok, B: ok, BAD: bad }, {}, { A: T - 100 }, T)).toBe(false)
})

test("the header says trouble first, then a chart loading, a refresh asked for, a range that failed, a range's scrub, and the market's words", () => {
  const pause = M.hostPause("none", at("2026-09-08", "12:01"), at("2026-09-08", "12:00"))
  const market = ["Market open · Closes at 16:00", "Open"]
  const base = { hasService: true, whenMissing: "No data", scrubbed: false, refreshing: false, rangeFailed: false, chartRange: "1Y",
    pause: null, warnings: 0, compact: false, yahooDown: false, quoted: true, featuredFailed: false, symbol: "NVDA",
    loading: false, hasChart: true, loadingText: "Loading NVDA 1Y", scrubForms: null, marketForms: market }
  const line = change => M.headerLine({ ...base, ...change })
  const said = (forms, trouble = false, offersRetry = false) => ({ forms, trouble, offersRetry })
  const cantGet = said(["Can't get prices · Stonks keeps trying", "Can't get prices"], true)
  const failed = said(["Refresh failed for NVDA · Retrying", "Refresh failed · Retrying", "Refresh failed"], true)
  const latePrices = said(["Prices late · Retrying", "Prices late"], true)
  expect(line({})).toEqual(said(market))
  expect(line({ warnings: 1 })).toEqual(latePrices)
  expect(line({ hasService: false, yahooDown: true, warnings: 3 })).toEqual(said(["No data"]))
  expect(line({ quoted: false })).toEqual(said(["No data"]))
  expect(line({ pause })).toEqual(said(market))
  expect(line({ pause, warnings: 1 })).toEqual(said(pause.forms, true))
  expect(line({ pause, warnings: 1, compact: true })).toEqual(said(pause.forms.slice(1), true))
  expect(line({ pause, warnings: 4, yahooDown: true, featuredFailed: true })).toEqual(said(pause.forms, true))
  expect(line({ yahooDown: true, warnings: 4, featuredFailed: true })).toEqual(cantGet)
  expect(line({ yahooDown: true, warnings: 4, quoted: false })).toEqual(cantGet)
  expect(line({ featuredFailed: true })).toEqual(failed)
  expect(line({ featuredFailed: true, quoted: false })).toEqual(said(["No data"]))
  expect(line({ featuredFailed: true, loading: true })).toEqual(failed)
  expect(line({ loading: true, refreshing: true })).toEqual(said(["Loading NVDA 1Y"]))
  expect(line({ loading: true, hasChart: false })).toEqual(said([""]))
  expect(line({ refreshing: true, featuredFailed: true })).toEqual(said(["Refreshing"]))
  expect(line({ rangeFailed: true, yahooDown: true, warnings: 4 })).toEqual(said(["1Y unavailable"], false, true))
  expect(line({ rangeFailed: true, refreshing: true })).toEqual(said(["Refreshing"]))
  expect(line({ scrubbed: true, featuredFailed: true })).toEqual(said(market))
  const scrub = ["12 MAR 2026 · 101.00", "12 MAR · 101.00"]
  expect(line({ scrubForms: scrub })).toEqual(said(scrub))
  expect(line({ scrubbed: true, refreshing: true, scrubForms: scrub })).toEqual(said(scrub))
  expect(line({ scrubbed: true, refreshing: true })).toEqual(said(market))
})

test("a fetched name or code past its length reads as not sent", () => {
  const long = n => "N".repeat(n)
  const day = edit => M.parseChart(chartAnswer(r => edit(r.meta)), [])
  expect(day(m => { m.longName = long(M.MOST_NAME + 1); m.shortName = "Short" }).name).toBe("Short")
  expect(day(m => { m.longName = long(M.MOST_NAME) }).name).toBe(long(M.MOST_NAME))
  expect(day(m => { m.longName = long(1e6); m.shortName = long(1e6) }).name).toBe("X")
  const codes = day(m => {
    m.currency = m.exchangeTimezoneName = m.timezone = m.exchangeName = m.instrumentType = long(M.MOST_CODE + 1)
    m.fullExchangeName = long(M.MOST_NAME + 1)
  })
  expect([codes.currency, codes.timezoneName, codes.zoneName, codes.exchange, codes.instrumentType]).toEqual(["", "", "", "", ""])
  expect(day(m => { m.symbol = long(1e5) }).symbol).toBe("")
  const range = M.parseHistory(rangeAnswer(r => { r.meta.symbol = r.meta.timezone = long(1e5) }), "1M", [])
  expect([range.symbol, range.zoneName]).toEqual(["", ""])
  const found = M.parseSearch({ quotes: [
    { symbol: long(1e5), quoteType: "EQUITY", longname: "Lost" },
    { symbol: "SHOP", quoteType: "EQUITY", exchange: long(1e5), longname: long(1e5), shortname: "Shopify" },
    { symbol: "VFIAX", quoteType: "MUTUALFUND", typeDisp: long(1e5) },
    { symbol: "OTHER", quoteType: "WARRANT", typeDisp: long(1e5) }
  ] })
  expect(found).toEqual({ results: [{ symbol: "SHOP", name: "Shopify", exchange: "", instrumentType: "EQUITY" }], note: "" })
  expect(figuresOf({ quoteResponse: { result: [{
    symbol: "AAPL", quoteType: "EQUITY", currency: long(1e5), regularMarketPrice: 250, marketCap: 4e12
  }] } }, "AAPL").cap.currency).toBe("")
  const spark = symbol => M.sparkResults({ spark: { result: [{ symbol, response: [chartAnswer().chart.result[0]] }] } })
  expect([Object.keys(spark("X")), Object.keys(spark(long(1e5)))]).toEqual([["X"], []])
})

test("at every open the calendars hold, a row's move counts from the close before its day, or is left out", () => {
  const STALE = 6 * 60
  const codes = { US: "NMS", TSX: "TOR", LSE: "LSE", JPX: "JPX", HKEX: "HKG", ASX: "ASX", XETRA: "GER", FRA: "FRA", OTC: "PNK" }
  const failures = []
  for (const [name, cal] of Object.entries(calendars.calendars)) {
    const days = []
    for (let d = "2026-01-01"; d <= cal.validThrough; d = M.nextDateString(d)) {
      const segs = M.segmentsOn(cal, d)
      if (segs.length) days.push({ date: d, segs, start: segs[0].start, end: segs[segs.length - 1].end, offset: M.localDate(segs[0].start, cal).offset })
    }
    const close = i => 1000 + 7 * (i % 3)
    const span = (start, end, day) => ({ start, end, gmtoffset: day.offset, timezone: "Z" })
    const periods = day => cal.pre
      ? { pre: span(M.epochAt(cal, day.date, cal.pre.open), day.start, day), regular: span(day.start, day.end, day), post: span(day.end, M.epochAt(cal, day.date, cal.post.close), day) }
      : { pre: span(day.start, day.start, day), regular: span(day.start, day.end, day), post: span(day.end, day.end, day) }
    const answer = (day, current, price, time, prevClose, bars) => {
      const p = periods(day)
      return { chart: { result: [{
        meta: { symbol: "X", exchangeName: codes[name], instrumentType: "EQUITY", gmtoffset: day.offset, range: "1d", priceHint: 2,
          regularMarketPrice: price, regularMarketTime: time, regularMarketDayHigh: price, regularMarketDayLow: price,
          previousClose: prevClose, chartPreviousClose: prevClose, currentTradingPeriod: periods(current),
          tradingPeriods: cal.pre ? { pre: [[p.pre]], regular: [[p.regular]], post: [[p.post]] } : [[p.regular]] },
        timestamp: bars.map(b => b.t),
        indicators: { quote: [{ open: bars.map(b => b.c), high: bars.map(b => b.c), low: bars.map(b => b.c), close: bars.map(b => b.c) }] }
      }] } }
    }
    const yahoo = (i, now) => {
      const day = days[i], last = days[i - 1]
      const first = day.start + 60 * (i % 15)
      const lastTrade = cal.closingAuction || cal.closesOnLastTrade ? last.end - 300 : last.end
      if (now < day.start) return answer(last, day, close(i - 1), lastTrade, close(i - 2), [{ t: last.start, c: close(i - 1) }, { t: last.end - 300, c: close(i - 1) }])
      if (now < first) return answer(day, day, close(i - 1), last.end, close(i - 2), [])
      const trades = []
      for (let t = first; t <= now; t += 60) if (day.segs.some(s => t >= s.start && t < s.end)) trades.push(t)
      const bars = [...new Set(trades.map(t => t - (t - day.start) % 300))].map(t => ({ t, c: close(i) + 1 }))
      const stale = !cal.pre && now < first + STALE
      return answer(day, day, close(i) + 1, trades[trades.length - 1], stale ? close(i - 2) : close(i - 1), bars)
    }
    let held = null
    const clock = t => new Date(t * 1000).toISOString().slice(11, 16) + "Z"
    for (let i = 2; i < days.length; i++) {
      const first = days[i].start + 60 * (i % 15)
      for (const seg of days[i].segs) {
        const minutes = []
        for (let now = seg.start - 20 * 60; now < seg.start + 40 * 60; now += 60) {
          const traded = now >= first
          minutes.push({ now, traded, quote: M.parseChart(yahoo(i, now), [], now),
            base: traded ? close(i - 1) : close(i - 2), price: traded ? close(i) + 1 : close(i - 1) })
        }
        const check = (m, shown, from) => {
          const row = M.rowModel(shown, 0, "pct")
          const where = () => `${name} ${days[i].date} ${clock(m.now)} ${from === null ? "running" : "started " + clock(from)}`
          if (row.pct === null) {
            if (from === null || !m.traded || m.now >= first + 20 * 60 || cal.pre) failures.push(`${where()}: left out`)
          } else if (Math.abs(row.pct - (m.price - m.base) / m.base * 100) > 1e-9 || (m.traded && M.dayBase(shown) !== m.base)) {
            failures.push(`${where()}: ${row.changeText} from ${M.dayBase(shown)}, not from ${m.base}`)
          }
        }
        for (const m of minutes) check(m, held = M.carryClose(held, m.quote, calendars, m.now), null)
        for (let s = 0; s < minutes.length; s++) {
          let started = null
          for (let j = s; j === s || (j < minutes.length && minutes[s].now >= seg.start - 120 && minutes[j].now < first + 20 * 60); j++)
            check(minutes[j], started = M.carryClose(started, minutes[j].quote, calendars, minutes[j].now), minutes[s].now)
        }
      }
    }
  }
  expect(failures.slice(0, 10)).toEqual([])
}, 60000)

test("a version is newer number by number, a manifest names one only whole, and main's is offered only to a clone of this repo", () => {
  const R = load("Settings.js")
  expect(R.isNewer("1.0.10", "1.0.9")).toBe(true)
  expect([["1.0.8", "1.0.9"], ["1.0.9", "1.0.9"], ["x", "1.0.9"]].map(([a, b]) => R.isNewer(a, b))).toEqual([false, false, false])
  expect([R.isNewer("1.0.10", ""), R.isNewer("2.x", "1.0.9")]).toEqual([false, false])
  expect(R.manifestVersion('{ "version": "9.9.9" }')).toBe("9.9.9")
  expect([R.manifestVersion('{\n  "id": "grvc.st'), R.manifestVersion('{ "id": "grvc.stonks" }')]).toEqual(["", ""])
  const config = url => `[core]\n\tbare = false\n[remote "origin"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`
  expect(["https://github.com/gmchande/omarchy-stonks.git", "https://github.com/gmchande/omarchy-stonks", '"https://github.com/gmchande/omarchy-stonks.git"',
    "git@github.com:gmchande/omarchy-stonks.git", "https://github.com/someone/omarchy-stonks.git", "https://github.com/gmchande/omarchy-stonks-fork.git"]
    .map(url => R.updatesFromMain(config(url)))).toEqual([true, true, true, true, false, false])
  expect(R.updatesFromMain('[remote "upstream"]\n\turl = https://github.com/gmchande/omarchy-stonks.git\n[remote "origin"]\n\turl = https://github.com/someone/omarchy-stonks.git\n')).toBe(false)
})

test("search finds the list's own stocks by symbol or by a word of their name, the symbol typed first", () => {
  const quotes = { "^GSPC": { name: "S&P 500" }, SPY: { name: "SPDR S&P 500 ETF Trust" }, VOO: { name: "Vanguard S&P 500 ETF" },
    GOOG: { name: "Alphabet Inc." }, S: { name: "SentinelOne, Inc." }, "SHOP.TO": { name: "Shopify Inc." } }
  const list = ["^GSPC", "SPY", "VOO", "GOOG", "SHOP.TO", "S", "SNOW"]
  expect(M.localMatches("s&p", list, quotes)).toEqual(["^GSPC", "SPY", "VOO"])
  expect(M.localMatches("alph", list, quotes)).toEqual(["GOOG"])
  expect(M.localMatches("S ", list, quotes)).toEqual(["S", "SPY", "SHOP.TO", "SNOW", "^GSPC", "VOO"])
  expect(M.localMatches("ph", list, quotes)).toEqual([])
  expect(M.localMatches(" ", list, quotes)).toEqual([])
  const long = Array.from({ length: 20 }, (_, i) => "A" + i)
  expect(M.localMatches("a", long, {}).length).toBe(8)
})

describe("another stock's chart bends out of the one before", () => {
  const Morph = load("ChartPaint.js")
  const Chart = load("Chart.js")
  const wobble = i => 0.5 + 0.3 * Math.sin(i * 1.7) * Math.cos(i * 0.3)
  const pt = (x, y, more) => Object.assign({ x, y, ext: false, dim: false, faint: false, brk: false, untraded: false }, more)
  const night = {
    day: true, baselineY: 0.42, aside: { from: 0, to: 0.6 }, ticks: [0.6, 0.9],
    points: Array.from({ length: 60 }, (_, i) => pt(i * 0.01, wobble(i), { dim: true, faint: true }))
      .concat(Array.from({ length: 20 }, (_, i) => pt(0.62 + i * 0.012, wobble(i + 60), { ext: true, untraded: i === 8 })))
  }
  const lunch = {
    day: true, baselineY: 0.58, aside: null, ticks: [0.8],
    points: Array.from({ length: 30 }, (_, i) => pt(0.05 + i * 0.012, wobble(i * 3), { ext: i < 4, dim: i < 4, faint: i < 4 }))
      .concat(Array.from({ length: 15 }, (_, i) => pt(0.55 + i * 0.01, wobble(i * 5), { brk: i === 0 })))
  }
  const lineAt = (g, x) => {
    const pts = g.points
    if (x < pts[0].x || x > pts[pts.length - 1].x) return null
    const i = pts.findIndex(p => p.x >= x)
    if (i === 0) return { y: pts[0].y, full: !pts[0].faint }
    const a = pts[i - 1], b = pts[i]
    if (b.brk) return null
    return { y: b.untraded ? a.y : a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x), full: !a.faint && !b.faint }
  }
  const drawsAs = (frame, chart) => {
    for (let k = 0; k < 200; k++) {
      const x = (k + 0.5) / 200
      const got = lineAt(frame, x), want = lineAt(chart, x)
      if (want === null) expect(got).toBe(null)
      else { expect(got).not.toBe(null); expect(Math.abs(got.y - want.y)).toBeLessThan(1e-6); expect(got.full).toBe(want.full) }
    }
    expect(Math.abs(frame.baselineY - chart.baselineY)).toBeLessThan(1e-6)
  }

  test("each way, it starts as the old chart, ends as the new one, keeps shared breaks open, and retro waves stand on each chart's dashed row", () => {
    for (const [from, to] of [[night, lunch], [lunch, night]]) {
      const plan = Morph.plan(from, to)
      expect(Morph.frame(plan, 0)).toBe(from)
      expect(Morph.frame(plan, 1)).toBe(to)
      drawsAs(Morph.frame(plan, 1e-9), from)
      drawsAs(Morph.frame(plan, 1 - 1e-9), to)
    }
    const later = Object.assign({}, lunch, { baselineY: 0.3, points: lunch.points.map((p, i) => Object.assign({}, p, { y: wobble(i + 7) })) })
    const lp = Morph.plan(lunch, later)
    for (let t = 0.1; t < 1; t += 0.2) expect(lineAt(Morph.frame(lp, t), 0.5)).toBe(null)
    const grid = g => Chart.retroGrid(g, 300, 120, 5, 1)
    const from = grid(night), to = grid(lunch)
    for (let front = 1; front < to.columns; front += 10) {
      const g = Morph.wave(from, to, front)
      for (let c = 0; c < to.columns; c++) {
        const own = c < front ? to : from
        expect([g.levels[c], g.above[c], g.baseRows[c]]).toEqual([own.levels[c], own.above[c], own.baseRow])
      }
      expect(g.newest).toBe(to.newest < front ? to.newest : -1)
    }
    const Settings = load("Settings.js")
    const base = Settings.fileSettings({ symbols: ["AAPL", "MSFT"], lists: [{ name: "Core", symbols: ["AAPL"] }], extra: "kept" })
    expect(Settings.withValues(base, { range: "1D", style: "smooth", list: "" })).toBe(base)
    const changed = Settings.withValues(base, { list: "core", range: "1Y", style: "retro", featured: "MSFT" })
    expect(changed.lists).toBe(base.lists)
    expect(changed.extra).toBe("kept")
  })
})

test("a tick rolls only the digits it changed, and a price that grows a digit rolls whole", () => {
  const rolled = (from, to) => M.rolledGlyphs(from, to).arriving.filter(g => g.rolls).map(g => g.glyph).join("")
  expect(rolled("215.38", "216.12")).toBe("612")
  expect(rolled("215.38", "215.39")).toBe("9")
  expect(M.rolledGlyphs("215.38", "216.12").leaving.map(g => g.glyph).join("")).toBe("538")
  expect(rolled("999.99", "1,000.01")).toBe("1,000.01")
})

test("a chart without a known close bends and waves into another with no close line it never had", () => {
  const Morph = load("ChartPaint.js")
  const Chart = load("Chart.js")
  const pt = (x, y) => ({ x, y, ext: false, dim: false, faint: false, brk: false, untraded: false })
  const closed = { day: true, baselineY: 0.4, aside: null, ticks: [], points: [0, 1, 2, 3].map(i => pt(0.1 + i * 0.2, 0.3 + 0.1 * i)) }
  const unknown = { day: true, baselineY: null, aside: null, ticks: [], points: [0, 1, 2, 3].map(i => pt(0.1 + i * 0.2, 0.6 - 0.1 * i)) }
  for (const [from, to] of [[unknown, closed], [closed, unknown]]) {
    const plan = Morph.plan(from, to)
    for (let t = 0.1; t < 1; t += 0.2) expect(Chart.hasBaseline(Morph.frame(plan, t))).toBe(false)
  }
  const grid = g => Chart.retroGrid(g, 300, 120, 5, 1)
  const g = Morph.wave(grid(unknown), grid(closed), 20)
  expect(g.baseds.slice(0, 20).every(b => b === true)).toBe(true)
  expect(g.baseds.slice(20).every(b => b === false)).toBe(true)
})

test("a price on screen reads as its number, so a rise between prices below zero is a rise and a first price is none", () => {
  expect(M.shownNumber("\u221210.03") < M.shownNumber("\u22129.93")).toBe(true)
  expect(M.shownNumber("1,017.26")).toBe(1017.26)
  expect(Number.isNaN(M.shownNumber("…"))).toBe(true)
  expect(Number.isNaN(M.shownNumber("—"))).toBe(true)
})

test("a chart of one trade grows out of the other's line into its own dot, and shrinks back into a line", () => {
  const Morph = load("ChartPaint.js")
  const pt = (x, y) => ({ x, y, ext: false, dim: false, faint: false, brk: false, untraded: false })
  const day = { day: true, baselineY: 0.5, aside: null, ticks: [], points: Array.from({ length: 30 }, (_, i) => pt(0.05 + i * 0.02, 0.5 + 0.3 * Math.sin(i))) }
  const one = { day: true, baselineY: 0.5, aside: null, ticks: [], points: [pt(0.1, 0.3)] }
  const into = Morph.plan(day, one)
  expect(Morph.frame(into, 1)).toBe(one)
  const end = Morph.frame(into, 1 - 1e-9)
  expect(end.points.every(p => Math.abs(p.x - 0.1) < 1e-6 && Math.abs(p.y - 0.3) < 1e-6)).toBe(true)
  expect(end.lone[0].share).toBeCloseTo(1, 6)
  const out = Morph.plan(one, day)
  expect(Morph.frame(out, 0)).toBe(one)
  expect(Morph.frame(out, 1e-9).lone[0].share).toBeCloseTo(1, 6)
  expect(Morph.frame(out, 1 - 1e-9).lone[0].share).toBeCloseTo(0, 6)
})

describe("new data for the chart on screen bends by trade time without folding or shifting shared trades", () => {
  const Morph = load("ChartPaint.js")
  const Chart = load("Chart.js")
  const History = load("History.js")
  const open = at(WED, "09:30"), close = at(WED, "16:00"), postEnd = at(WED, "20:00")
  const makeQuote = (bars, regEnd = close) => ({
    symbol: "NVDA", currency: "USD", exchange: "NASDAQ", instrumentType: "EQUITY", crypto: false,
    prevClose: 140, price: bars.at(-1).p, marketTime: bars.at(-1).t, priceDigits: 2,
    gmtoffset: -14400, zoneName: "EDT", clocks: [{ start: open - 86400, end: postEnd + 86400, offset: -14400, zone: "EDT" }],
    session: { pre: { start: at(WED, "04:00"), end: open }, regular: { start: open, end: regEnd }, post: { start: regEnd, end: postEnd } },
    current: { pre: { start: at(WED, "04:00"), end: open }, regular: { start: open, end: regEnd }, post: { start: regEnd, end: postEnd } },
    points: bars
  })
  const nonDecreasingX = pts => pts.every((p, i) => i === 0 || p.x >= pts[i - 1].x - 1e-12)

  test("adding 1, 2, or 15 bars at the same axis and scale keeps earlier trades still and never folds backwards", () => {
    const baseBars = Array.from({ length: 20 }, (_, i) => ({ t: open + i * 300, p: 138 + (i % 5) * 1.1 + (i === 0 ? -2 : i === 4 ? 4 : 0) }))
    for (const add of [1, 2, 15]) {
      const moreBars = baseBars.concat(Array.from({ length: add }, (_, k) => ({ t: open + (20 + k) * 300, p: 139 + (k % 3) * 0.6 })))
      const g1 = Chart.chartGeometry(makeQuote(baseBars), calendars)
      const g2 = Chart.chartGeometry(makeQuote(moreBars), calendars)
      expect([g1.start, g1.end, g1.lo, g1.hi]).toEqual([g2.start, g2.end, g2.lo, g2.hi])
      const p = Morph.plan(g1, g2, true)
      expect(p.timed).toBe(true)
      for (const frac of [0.05, 0.25, 0.5, 0.8, 0.99]) {
        const f = Morph.frame(p, frac)
        expect(nonDecreasingX(f.points)).toBe(true)
        for (const orig of g1.points) {
          const match = f.points.find(pt => Math.abs(pt.t - orig.t) < 1e-6)
          expect(match).toBeDefined()
          expect(Math.abs(match.x - orig.x)).toBeLessThan(1e-12)
          expect(Math.abs(match.y - orig.y)).toBeLessThan(1e-12)
        }
      }
    }
  })

  test("16:00 to 20:00 close compression, dropped strays, mid-refresh re-anchoring, ranges, and retro refresh waves stay monotonic and keep flags", () => {
    const regBars = Array.from({ length: 79 }, (_, i) => ({ t: open + i * 300, p: 140 + Math.sin(i * 0.3) * 2 }))
    const postBars = regBars.concat([
      { t: close + 300, p: 141.2 },
      { t: close + 600, p: 141.6 }
    ])
    const preClose = Chart.chartGeometry(Chart.sessionDay(makeQuote(regBars), close - 30, calendars.calendars.US), calendars)
    const afterClose = Chart.chartGeometry(Chart.sessionDay(makeQuote(postBars), close + 600, calendars.calendars.US), calendars)
    expect([preClose.end, afterClose.end]).toEqual([close, postEnd])
    const closePlan = Morph.plan(preClose, afterClose, true)
    expect(Morph.frame(closePlan, 0)).toBe(preClose)
    expect(Morph.frame(closePlan, 1)).toBe(afterClose)
    for (const frac of [1e-6, 0.2, 0.5, 0.85, 1 - 1e-6]) {
      const f = Morph.frame(closePlan, frac)
      expect(nonDecreasingX(f.points)).toBe(true)
      // Regular trades stay bright; unfolding after-hours trades stay faint/ext from frame 1.
      const regSample = f.points.find(pt => Math.abs(pt.t - (open + 1800)) < 1e-3)
      const postSample = f.points.find(pt => pt.t > close + 60)
      expect([regSample.faint, regSample.ext]).toEqual([false, false])
      expect([postSample.faint, postSample.ext]).toEqual([true, true])
    }
    // Mid-refresh re-anchor preserves timestamps and starts from the exact mid-bend frame.
    const mid = Morph.frame(closePlan, 0.4)
    const laterClose = Chart.chartGeometry(Chart.sessionDay(makeQuote(postBars.concat([{ t: close + 900, p: 142.8 }])), close + 900, calendars.calendars.US), calendars)
    const reanchored = Morph.plan(mid, laterClose, true)
    expect(reanchored.timed).toBe(true)
    expect(Morph.frame(reanchored, 0)).toBe(mid)
    expect(nonDecreasingX(Morph.frame(reanchored, 0.3).points)).toBe(true)

    // Dropped stray bar melts smoothly into the line without moving neighbors' x.
    const withStray = Chart.chartGeometry(makeQuote([
      { t: open, p: 140 }, { t: open + 300, p: 140.5 }, { t: open + 600, p: 149 }, { t: open + 900, p: 140.7 }
    ]), calendars)
    const clean = Chart.chartGeometry(makeQuote([
      { t: open, p: 140 }, { t: open + 300, p: 140.5 }, { t: open + 900, p: 140.7 }
    ]), calendars)
    const strayMid = Morph.frame(Morph.plan(withStray, clean, true), 0.5)
    expect(nonDecreasingX(strayMid.points)).toBe(true)

    // Range gaining a bar bends smoothly by time.
    const hBars = Array.from({ length: 6 }, (_, i) => ({ t: open - (6 - i) * 86400, o: 130 + i, h: 132 + i, l: 129 + i, c: 131 + i, v: 100 }))
    const hg1 = History.historyGeometry({ range: "1W", interval: "1d", baseline: 130, bars: hBars })
    const hg2 = History.historyGeometry({ range: "1W", interval: "1d", baseline: 130, bars: hBars.concat([{ t: open, o: 137, h: 139, l: 136, c: 138, v: 100 }]) })
    const hp = Morph.plan(hg1, hg2, true)
    expect(hp.timed).toBe(true)
    expect(nonDecreasingX(Morph.frame(hp, 0.5).points)).toBe(true)

    // Retro refresh wave keeps cap lit, preserves per-column evenness, and keeps tick rows across an interrupted wave.
    const gridA = Chart.retroGrid(preClose, 300, 120, 5, 1)
    const gridB = Chart.retroGrid(Object.assign({}, afterClose, { baselineY: 0.2, aside: { from: 0, to: 0.6 } }), 300, 120, 5, 1)
    const midWave = Morph.wave(gridA, gridB, 25, true)
    expect(midWave.newest).toBeGreaterThanOrEqual(0)
    expect(midWave.evens[10]).toBe(false)
    expect(midWave.evens[40]).toBe(true)
    const gridC = Chart.retroGrid(Object.assign({}, afterClose, { baselineY: 0.8 }), 300, 120, 5, 1)
    const cutWave = Morph.wave(midWave, gridC, 10, false)
    for (const tc of cutWave.tickCols) expect(tc.row).toBe(cutWave.baseRows[tc.col])
  })
})

test("rows answered before a slowing bell take one normal-pace post-bell ask, and two-day batches strip unwanted before days on landing", () => {
  const closeAt = at(WED, "16:00")
  const stocks = { AAPL: usStock("AAPL"), NVDA: usStock("NVDA") }
  // Answered at 15:59:30 (regular 60s pace): due once at 16:00:30, then 5 min (16:05:30) after answering in post-market.
  const firstPost = M.quotesDue(["AAPL", "NVDA"], { AAPL: answered(closeAt - 30), NVDA: answered(closeAt - 30) }, {},
    stocks, ["AAPL"], "AAPL", closeAt + 30, 60, M.calendarsAt(calendars, closeAt + 30))
  expect(firstPost.due.sort()).toEqual(["AAPL", "NVDA"])
  const secondPost = M.quotesDue(["AAPL", "NVDA"], { AAPL: answered(closeAt + 30), NVDA: answered(closeAt + 30) }, {},
    stocks, ["AAPL"], "AAPL", closeAt + 90, 60, M.calendarsAt(calendars, closeAt + 90))
  expect(secondPost).toEqual({ due: ["AAPL"], next: closeAt + 330 })

  // Tokyo morning close into lunch (11:30 JST): answered 30s before lunch takes one 60s poll at 11:30:30, then 15m lunch pace.
  const tse = calendars.calendars.JPX
  const lunchStart = M.epochAt(tse, WED, "11:30")
  const toyota = {
    symbol: "7203.T", currency: "JPY", exchange: "TSE", instrumentType: "EQUITY", crypto: false,
    prevClose: 2500, price: 2510, marketTime: lunchStart - 30,
    session: { pre: null, regular: { start: M.epochAt(tse, WED, "09:00"), end: M.epochAt(tse, WED, "15:30") }, post: null },
    current: { pre: null, regular: { start: M.epochAt(tse, WED, "09:00"), end: M.epochAt(tse, WED, "15:30") }, post: null },
    points: [{ t: lunchStart - 300, p: 2510 }]
  }
  expect(M.quotesDue(["7203.T"], { "7203.T": answered(lunchStart - 30) }, {}, { "7203.T": toyota }, [], "",
    lunchStart + 30, 60, M.calendarsAt(calendars, lunchStart + 30)).due).toEqual(["7203.T"])
  expect(M.quotesDue(["7203.T"], { "7203.T": answered(lunchStart + 30) }, {}, { "7203.T": toyota }, [], "",
    lunchStart + 90, 60, M.calendarsAt(calendars, lunchStart + 90))).toEqual({ due: [], next: lunchStart + 930 })

  // Shared 2-day spark batch drops `before` for an INDEX (^GSPC at 09:35) and for a quiet 1-bar equity past HOLD_LIMIT (SPCX at 11:00).
  const openAt = at(WED, "09:30")
  const yesterday = {
    session: { pre: null, regular: { start: openAt - 86400, end: closeAt - 86400 }, post: null },
    points: [{ t: openAt - 86400, p: 99 }, { t: closeAt - 86400, p: 100 }],
    dayOpen: 99, openSession: openAt - 86400, dayLow: 99, dayHigh: 100
  }
  const gspc2d = {
    ...usStock("^GSPC"), symbol: "^GSPC", instrumentType: "INDEX",
    session: { pre: null, regular: { start: openAt, end: closeAt }, post: null },
    points: [{ t: openAt, p: 5800 }], before: yesterday
  }
  const spcx2d = {
    ...usStock("SPCX"), symbol: "SPCX",
    points: [{ t: openAt + 300, p: 25 }], before: yesterday
  }
  const active2d = {
    ...usStock("NVDA"), symbol: "NVDA",
    points: [{ t: openAt, p: 140 }], before: yesterday
  }
  const reqs = [{ symbols: ["^GSPC", "NVDA"], spark: true }]
  const morningLand = M.quotesLanded({ quotes: {}, entries: {}, asked: { "^GSPC": openAt, NVDA: openAt }, tries: {}, toJudge: [] },
    reqs, [{ index: 0, kind: "ok", outcomes: { "^GSPC": { quote: gspc2d, unjudged: false }, NVDA: { quote: active2d, unjudged: false } } }],
    ["^GSPC", "NVDA"], calendars, openAt + 300)
  expect(morningLand.quotes["^GSPC"].before).toBeNull()
  expect(morningLand.quotes.NVDA.before).not.toBeNull()

  const elevenLand = M.quotesLanded({ quotes: {}, entries: {}, asked: { SPCX: openAt + 5400 }, tries: {}, toJudge: [] },
    [{ symbols: ["SPCX"], spark: true }], [{ index: 0, kind: "ok", outcomes: { SPCX: { quote: spcx2d, unjudged: false } } }],
    ["SPCX"], calendars, openAt + 5400)
  expect(elevenLand.quotes.SPCX.before).toBeNull()
})

test("prototype keys like __proto__, constructor, and toString do not collide in quote, search, or row maps", () => {
  const Rows = load("Layout.js")
  const chart = M.parseChart({
    chart: {
      result: [{
        meta: {
          symbol: "TEST", exchangeName: "constructor", regularMarketPrice: 10, currency: "USD",
          currentTradingPeriod: { regular: { start: 1700000000, end: 1700020000 } }
        },
        timestamp: [1700000000],
        indicators: { quote: [{ open: [10], high: [10], low: [10], close: [10], volume: [1] }] }
      }]
    }
  })
  expect(typeof chart.exchange).toBe("string")
  expect(chart.exchange).toBe("CONSTRUCTOR")

  const spark = M.sparkResults({
    spark: { result: [{ symbol: "__proto__", response: [{ meta: { symbol: "__proto__" } }] }] }
  })
  expect(Object.getPrototypeOf(spark)).toBe(null)
  expect("meta" in spark).toBe(false)

  const search = M.parseSearch({
    quotes: [
      { symbol: "BAD", quoteType: "constructor", exchange: "NMS", shortname: "Bad" },
      { symbol: "AAPL", quoteType: "EQUITY", exchange: "toString", shortname: "Apple" }
    ]
  })
  expect(search.results[0].exchange).toBe("TOSTRING")
  expect(search.note).toBe("Stonks doesn't show constructors")
})

test("extreme prices stay off charts, history, overnight trades and percentage labels", () => {
  const flat = rangeAnswer(r => {
    r.meta.regularMarketPrice = 1e20
    for (const field of ["open", "high", "low", "close"]) bars(r)[field].fill(1e20)
  })
  const q = M.parseChart(flat)
  const time = "2026-12-22T02:00:00Z"
  const historicals = [{ begins_at: time, close_price: "1e20", session: "overnight" }]
  const last = { symbol: "X", venue_last_non_reg_trade_time: time, last_non_reg_trade_price: "1e20" }
  expect([q.price, q.points, M.parseHistory(flat, "1Y").bars, M.overnightAnswer([{ symbol: "X", historicals }], ["X"], 0).bars,
    M.lastTrades({ results: [last] }, ["X"]).X, M.change({ prevClose: Number.MIN_VALUE }, 10).pct])
    .toEqual([null, [], [], [], null, null])
  expect(M.knownPrice(1e15)).toBe(1e15)
})

test("remote input validation rejects bad volumes, traversal/control symbols, huge versions, control/BIDI text, and non-finite/out-of-range dates", () => {
  const R = load("Settings.js")
  const S = load("Settings.js")
  const O = load("Overnight.js")

  const badVol = M.parseChart({
    chart: {
      result: [{
        meta: {
          symbol: "TEST", exchangeName: "NMS", regularMarketPrice: 10, currency: "USD",
          regularMarketVolume: { nested: "x".repeat(1000) },
          currentTradingPeriod: { regular: { start: 1700000000, end: 1700020000 } }
        },
        timestamp: [1700000000],
        indicators: { quote: [{ open: [10], high: [10], low: [10], close: [10], volume: [1] }] }
      }]
    }
  })
  expect(badVol.volume).toBeNull()

  const badSyms = [".", "..", "A|B", "BAD SYM", "A\x1b[31mB", "A\u202eB", "A\x85B", "A\x9fB", "A\u2028B", "A\u2029B", "X".repeat(33)]
  expect(S.normalizeSymbols(badSyms.concat(["AAPL", "BRK-B", "^GSPC", "7203.T"]))).toEqual(["AAPL", "BRK-B", "^GSPC", "7203.T"])
  const search = M.parseSearch({
    quotes: badSyms.concat(["AAPL"]).map(sym => ({ symbol: sym, quoteType: "EQUITY", exchange: "NMS", shortname: "Test" }))
  })
  expect(search.results.map(r => r.symbol)).toEqual(["AAPL"])

  const hugeVer = "9." + "9".repeat(15800)
  expect(R.manifestVersion(JSON.stringify({ version: hugeVer }))).toBe("")
  expect(R.isNewer(hugeVer, "1.4.0")).toBe(false)

  expect(M.fetchedText("Apple\x1b[31m\n\r\u202e\u2066\u200f\u061c\x80\x85\x9f\u2028\u2029 Inc.", 200)).toBe("Apple[31m Inc.")

  expect(M.peRatio({ pe: { ratio: 1e300, price: 1e-100, quoteCurrency: "USD" } }, 1e100, "USD")).toBeNull()
  expect(M.capValue({ cap: { value: 1e300, price: 1e-100, currency: "USD", quoteCurrency: "USD" } }, 1e100, "USD")).toBeNull()
  expect(M.psRatio({ cap: { value: 1e300, price: 100, currency: "USD", quoteCurrency: "USD" }, sales: { value: 1e-100, currency: "USD" } }, 100, "USD")).toBeNull()
  expect(M.money(Infinity)).toBe("—")
  expect(M.money(-Infinity)).toBe("—")
  expect(M.compactNumber(Infinity)).toBe("—")
  const zeroAnchorQuote = {
    symbol: "AAPL", instrumentType: "EQUITY", exchange: "NASDAQ", currency: "USD",
    price: 100, marketTime: null, points: [], session: {}
  }
  const badCap = { cap: { value: 1e12, price: 0, currency: "USD", quoteCurrency: "USD" }, pe: null }
  expect(M.listingFigures(zeroAnchorQuote, badCap)).toEqual([])

  const edgeTime = "+275760-09-13T00:00:00.000Z"
  const rhHist = O.overnightAnswer([{ symbol: "AAPL", historicals: [{ begins_at: edgeTime, close_price: "100", session: "overnight", interpolated: false }] }], ["AAPL"], 0)
  expect(rhHist.bars).toEqual([])
  expect(rhHist.from).toBeNull()
  const rhLast = O.lastTrades({ results: [{ symbol: "AAPL", venue_last_non_reg_trade_time: edgeTime, last_non_reg_trade_price: "100" }] }, ["AAPL"])
  expect(rhLast.AAPL).toBeNull()
})

const globexAnswer = regularMarketTime => chartAnswer(r => {
  Object.assign(r.meta, { symbol: "GC=F", instrumentType: "FUTURE", exchangeTimezoneName: "America/New_York", regularMarketTime })
}, [[period(T0, T0 + DAY - 60)]])

test("an out-of-range quote time leaves the Globex bars intact", () => {
  const q = M.parseChart(globexAnswer(1e300))
  expect(q.marketTime).toBeNull()
  expect(q.points.map(p => p.t)).toEqual(times(3))
  expect(M.keptQuotes({ gold: { quote: q, receivedAt: T0 } }).gold.quote).toEqual(q)
})

test("a Globex session cannot end beyond the last usable date", () => {
  expect(M.parseChart(globexAnswer(8.64e12 - DAY))).toBeNull()
})

test("one corrupt saved quote leaves the other prices and their carried closes intact", () => {
  const q = M.parseChart(chartAnswer())
  const clock = q.clocks[0]
  const closeSeen = { day: T0 - DAY, close: 10, before: 9 }
  const before = { session: q.session, points: q.points }
  const saved = fields => ({ quote: { ...q, ...fields }, receivedAt: T0 + 900 })
  const good = { X: saved({ priceDigits: 20, closeSeen, before, droppedTimes: [T0] }), Y: saved({ priceDigits: 0 }) }
  delete good.Y.quote.clocks // 1.0.0
  const bySymbol = M.keptQuotes({ ...good, ["__proto__"]: good.X, "A|B": good.X, "..": good.Y })
  expect(Object.keys(bySymbol)).toEqual(["X", "Y", "__proto__"])
  expect(bySymbol.constructor).toBeUndefined()
  const bad = [
    ...[-1, 1.5, 21, "2", null].map(priceDigits => ({ priceDigits })),
    { symbol: "A|B" }, { price: 1e20 }, { prevClose: 1e20 }, { points: [{ t: T0, p: 1e20 }] },
    ...["name", "currency", "exchange", "timezoneName", "zoneName", "instrumentType", "listDate"].flatMap(key => [
      { [key]: "A\u202eB" }, { [key]: "X".repeat(key === "name" || key === "exchange" ? 201 : 65) }
    ]),
    { clocks: [{ ...clock, zone: "EST\x85" }] }, { clocks: [{ ...clock, zone: "X".repeat(65) }] },
    { gmtoffset: DAY }, { gmtoffset: { toString: null } },
    { points: [null] }, { points: [{ t: 1e300, p: 10 }] }, { points: [{ t: T0, p: 0 }] },
    { before: { ...before, points: [null] } },
    { clocks: [null] }, { clocks: [{ ...clock, start: "0" }] }, { clocks: [{ ...clock, until: 1e300 }] },
    { clocks: [{ ...clock, offset: DAY }] }, { clocks: [{ ...clock, zone: {} }] },
    { droppedTimes: POSING }, { droppedTimes: [1e300] },
    { closeSeen: { ...closeSeen, day: {} } }, { closeSeen: { ...closeSeen, close: 0 } }, { closeSeen: { ...closeSeen, before: null } }
  ]
  for (const fields of bad) {
    const kept = M.keptQuotes({ ...good, Z: saved(fields) })
    expect(Object.keys(kept), JSON.stringify(fields)).toEqual(["X", "Y"])
    expect(kept.X.quote.closeSeen).toEqual(closeSeen)
  }
})

test("a damaged cache entry cannot interrupt the next refresh or the pill's session label", () => {
  const quote = M.parseChart(chartAnswer())
  const bad = { toString: null }
  const entry = (fields, receivedAt = T0) => ({ quote: { ...quote, ...fields }, receivedAt })
  const saved = {
    good: entry({ points: ["pre", "reg", "post"].map((s, i) => ({ ...quote.points[i], s })) }),
    receipt: entry({}, bad),
    phase: entry({ points: [{ t: T0, p: 10, s: "toString" }] }),
    exchange: entry({ exchange: bad }),
    figure: entry({ dayHigh: bad }),
    time: entry({ marketTime: 1e300 }),
    flag: entry({ crypto: "false" }),
    before: entry({ before: { session: quote.session, points: quote.points, dayOpen: bad } }),
    axis: entry({ axis: true }),
    lit: entry({ litFrom: bad }),
    trades: entry({ trades: POSING }),
    night: entry({ tonight: bad })
  }
  expect(Object.keys(M.keptQuotes(saved))).toEqual(["good"])
})

test("keptQuotes bounds entry count and quoteUrl bounds batch size", () => {
  const quote = M.parseChart(chartAnswer())
  const many = {}
  for (let i = 0; i < 1050; i++) many["S" + i] = { quote, receivedAt: T0 }
  expect(Object.keys(M.keptQuotes(many)).length).toBe(1000)
  const batch = Array.from({ length: 41 }, (_, i) => "S" + i)
  expect(M.quoteUrl(batch, "crumb123")).toBe("")
  expect(M.quoteUrl(batch.slice(0, 40), "crumb123")).not.toBe("")
})

test("a damaged chart verdict cannot poison the next spark refresh", () => {
  const quote = M.parseChart(chartAnswer())
  const invalid = [
    { newest: { toString: null } }, { settled: 1e300 }, { times: POSING }, { times: [T0, null] },
    { closes: [10] }, { closes: [10, "10"] }, { dropped: null }, { dropped: [1e300] },
    { open: {} }, { openSession: "0" }
  ]
  for (const fields of invalid) {
    const verdict = { ...quote.verdict, ...fields }
    expect(M.keptQuotes({ X: { quote: { ...quote, verdict }, receivedAt: T0 } }), JSON.stringify(fields)).toEqual({})
  }
})

test("older quotes without clocks, dropped times or a recorded open still seed a spark refresh", () => {
  const answer = chartAnswer()
  const quote = M.parseChart(answer)
  delete quote.clocks
  delete quote.droppedTimes
  delete quote.openSession
  delete quote.verdict.open
  delete quote.verdict.openSession
  const kept = M.keptQuotes({ X: { quote, receivedAt: 0 } })
  expect(kept.X).toBeDefined()
  expect(M.sparkQuote(answer.chart.result[0], kept.X.quote.verdict).quote.points).toEqual(quote.points)
})

test("two cameras stage in private 0700 cache and commit distinct 0600 files without following links or overwriting a shot", async () => {
  const C = load("Commands.js")
  const folder = mkdtempSync(join(tmpdir(), "stonks shots-"))
  const cache = mkdtempSync(join(tmpdir(), "stonks cache-"))
  const binDir = join(folder, "bin")
  mkdirSync(binDir, { recursive: true })
  const clipLog = join(folder, "wl-copy.log")
  writeFileSync(join(binDir, "wl-copy"), "#!/bin/sh\ncat >> \"$STONKS_CLIP_LOG\"\n")
  chmodSync(join(binDir, "wl-copy"), 0o755)
  const stamp = "2026-11-11_13-00-00"
  const base = join(folder, "stonks-x-" + stamp)
  try {
    symlinkSync(join(folder, "missing"), base + ".png")
    writeFileSync(base + "-2.png", "keep")
    const shoot = async (tag) => {
      const env = { ...process.env, PATH: binDir + ":" + (process.env.PATH || ""), STONKS_CLIP_LOG: clipLog,
        OMASNAP_SCREENSHOT_DIR: folder, OMARCHY_SCREENSHOT_DIR: folder }
      const prep = Bun.spawn(C.screenshotPrepare("x", stamp, "", "", "", cache), { env })
      const prepText = await new Response(prep.stdout).text()
      expect(await prep.exited).toBe(0)
      const named = C.readScreenshotPrepare(prepText)
      expect(named).not.toBeNull()
      expect(named.stage.startsWith(cache + "/")).toBe(true)
      expect(statSync(named.stage).mode & 0o777).toBe(0o600)
      writeFileSync(named.stage, "PNG-" + tag)
      const commit = Bun.spawn(C.screenshotCommit(named.stage, named.dir, "x", stamp), { env })
      const out = await new Response(commit.stdout).text()
      const rc = await commit.exited
      expect(rc).toBe(0)
      return C.readScreenshotCommit(out)
    }
    const files = await Promise.all([shoot("a"), shoot("b")])
    expect(files.sort()).toEqual([base + "-3.png", base + "-4.png"])
    for (const file of files) expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(readFileSync(base + "-2.png", "utf8")).toBe("keep")
    expect(readFileSync(clipLog, "utf8").length).toBe(10)
    expect(statSync(cache).mode & 0o777).toBe(0o700)
  } finally {
    rmSync(folder, { recursive: true })
    rmSync(cache, { recursive: true })
  }
})

test("Commands parsers, screenshot symbol/stamp/editor validation, silence stream, pluginPath, and update pluginId safety", () => {
  const C = load("Commands.js")
  expect(C.omasnapFolder("[colors]\ndirectory = /colors\n[output]\n# note\ndirectory = ~/Captures ; end\n[later]\ndirectory = /later\n")).toBe("~/Captures")
  expect(C.omasnapFolder('[output]\ndirectory = "  /a b  "\n')).toBe("/a b")
  expect(C.omasnapFolder("[output]\ndirectory = @String(/str)\n")).toBe("/str")
  expect([C.omasnapFolder("[output]\ndirectory = /a,/b\n"), C.omasnapFolder("[output]\ndirectory = @ByteArray(/b)\n"), C.omasnapFolder("[Output]\ndirectory = /no\n")]).toEqual(["", "", ""])
  expect(C.userDirsPictures('XDG_DESKTOP_DIR="$HOME/Desktop"\nXDG_PICTURES_DIR="$HOME/Shots"\n')).toBe("$HOME/Shots")
  expect(C.screenshotPrepare("aapl", "bad;stamp", "", "/p", "", "/c")).toEqual([])
  for (const badSym of ["", "AAPL", "../x", "a..b", "-a", "a/b", "a".repeat(33)])
    expect(C.screenshotPrepare(badSym, "2026-11-11_13-00-00", "", "/p", "", "/c")).toEqual([])
  expect(C.screenshotPrepare("aapl", "2026-11-11_13-00-00", "", "/p", "", "rel/cache")).toEqual([])
  expect(C.screenshotPrepare("aapl", "2026-11-11_13-00-00", "", "/p", "", "/c").slice(0, 8))
    .toEqual(["timeout", "-k", "1", "5", "setpriv", "--pdeathsig", "USR1", "--"])
  expect(C.readScreenshotPrepare("omasnap\n/c/shot.png\n/tmp\n")).toEqual({ editor: "omasnap", stage: "/c/shot.png", dir: "/tmp" })
  expect([C.readScreenshotPrepare("-bad\n/c/a.png\n/tmp\n"), C.readScreenshotPrepare("omasnap\nrel.png\n/tmp\n"), C.readScreenshotPrepare("omasnap\n/c/a.png\n"), C.readScreenshotPrepare("")]).toEqual([null, null, null, null])
  expect(C.screenshotNotify("/tmp/a.png", "omasnap")).toEqual(["timeout", "-k", "1", "5", "omarchy-notification-send", "Screenshot saved to clipboard and file", "Click to edit", "--image", "/tmp/a.png", "--exec", "omasnap", "/tmp/a.png"])
  expect(C.screenshotNotify("/tmp/a.png", "/usr/bin/satty").slice(-2)).toEqual(["/usr/bin/satty", "/tmp/a.png"])
  for (const badEd of ["--evil", "../bin/satty", "rel/satty", "/usr/bin/", "satty; id"])
    expect(C.screenshotNotify("/tmp/a.png", badEd)).toEqual([])
  expect(C.play("/tmp/a.wav").slice(-2)).toEqual(["--", "/tmp/a.wav"])
  expect(C.silence().slice(0, 5)).toEqual(["setpriv", "--pdeathsig", "TERM", "--", "pw-play"])
  expect(C.silence().slice(-2)).toEqual(["--", "/dev/zero"])
  expect(C.pluginPath("qs:///home/me/My%20Plugins/grvc.stonks/a.wav", "/sh")).toBe("/home/me/My Plugins/grvc.stonks/a.wav")
  expect(C.pluginPath("qs:@/qs/plugin/a.wav", "/sh")).toBe("/sh/plugin/a.wav")
  for (const bad of ["", "../etc", "grvc..stonks", "grvc.stonks; id", "-dash", "a".repeat(65)]) expect(C.update(bad, true)).toEqual([])
  expect(C.update("grvc.stonks", true).at(-1)).toContain("' bash 'grvc.stonks'")
})

test("the footer's update ends on Done when it is turned down or already current, restarts only once the plugin moved, and fails only when the update did", () => {
  const C = load("Commands.js")
  const dir = mkdtempSync(join(tmpdir(), "stonks-update-"))
  try {
    const bin = join(dir, "bin")
    const home = join(dir, "home")
    mkdirSync(bin)
    mkdirSync(join(home, ".config/omarchy/plugins/grvc.stonks"), { recursive: true })
    const stub = (name, body) => { writeFileSync(join(bin, name), "#!/bin/sh\n" + body + "\n"); chmodSync(join(bin, name), 0o755) }
    // `git rev-parse HEAD` answers the commit in $dir/head; the update moves
    // it when told to, and says what it was asked.
    stub("git", `cat "${dir}/head"`)
    stub("omarchy", `echo "update $*" >> "${dir}/log"; [ ! -f "${dir}/moves" ] || echo new > "${dir}/head"; exit "$(cat "${dir}/code")"`)
    stub("omarchy-shell", `echo "shell $*" >> "${dir}/log"`)
    const script = C.update("grvc.stonks", true).at(-1)
    const run = (code, moves) => {
      writeFileSync(join(dir, "head"), "old\n")
      writeFileSync(join(dir, "code"), String(code))
      writeFileSync(join(dir, "log"), "")
      rmSync(join(dir, "moves"), { force: true })
      if (moves) writeFileSync(join(dir, "moves"), "")
      const done = Bun.spawnSync(["bash", "-c", script], { env: { HOME: home, PATH: bin + ":/usr/bin:/bin" } })
      return [done.exitCode, readFileSync(join(dir, "log"), "utf8").trim().split("\n")]
    }
    expect(run(0, false)).toEqual([0, ["update plugin update grvc.stonks"]])
    expect(run(0, true)).toEqual([0, ["update plugin update grvc.stonks", "shell grvc.stonks restartIfSaved"]])
    expect(run(3, false)).toEqual([3, ["update plugin update grvc.stonks"]])
    expect(run(3, true)).toEqual([3, ["update plugin update grvc.stonks"]])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("ChartSound waking lead-in matches rate and timing rules", () => {
  const CS = load("ChartSound.js")
  const woke = { wokeAt: 0, awakeAt: -1, asleepAfter: 4000, silenceRunning: false }
  expect([CS.leadInAt(0, woke), CS.leadInAt(500, woke), CS.leadInAt(1000, woke)]).toEqual([150, 150, 0])
  const heard = { ...woke, awakeAt: 200, silenceRunning: true }
  expect([CS.outputAwake(349, heard), CS.outputAwake(350, heard), CS.outputAwake(4000, heard)]).toEqual([false, true, false])
  const wav = new ArrayBuffer(52)
  const d = new DataView(wav)
  d.setUint32(4, 44, true); d.setUint32(24, 24000, true); d.setUint32(40, 8, true)
  new Uint8Array(wav, 44).set([1, 2, 3, 4, 5, 6, 7, 8])
  const led = CS.withLeadIn(wav, 150)
  expect(led.byteLength).toBe(44 + 7200 + 8)
  expect([...new Uint8Array(led, 44 + 7200)]).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
})

test("UTF-8 validation, compact verdict cache round-trip, holiday overnight pruning, DST exchangeDay, and tightened bounds", () => {
  // Truncated 3-byte prefix of a 4-byte UTF-8 sequence decodes to a 3-byte U+FFFD under
  // maximal-subpart rules; strict byte validation catches it where byte-count equality misses.
  expect(M.validUtf8(new Uint8Array([0xf0, 0x90, 0x80, 0x22]))).toBe(false)
  expect(M.validUtf8(new Uint8Array([0xc0, 0xaf]))).toBe(false)
  expect(M.validUtf8(new Uint8Array([0xed, 0xa0, 0x80]))).toBe(false)
  expect(M.validUtf8(new Uint8Array([0xf4, 0x90, 0x80, 0x80]))).toBe(false)
  expect(M.validUtf8(Buffer.from('{"name":"Café 📈"}', "utf8"))).toBe(true)
  expect(M.validUtf8(new ArrayBuffer(0))).toBe(true)
  expect(M.validUtf8(new Uint8Array(0))).toBe(true)

  // Tightened symbol, listName, updatesFromMain, period, and fundamentals bounds.
  for (const bad of ["<img/src=x>", "a/b", "a\\b", "a..b", "日本語", "A".repeat(33)]) expect(M.validSymbol(bad), bad).toBe(false)
  for (const ok of ["AAPL", "BRK-B", "BRK.B", "^GSPC", "GC=F", "BTC-USD", "$SPX", "NSE:RELIANCE", "M&M.NS", "BAC+A"]) expect(M.validSymbol(ok), ok).toBe(true)
  const mmSaved = M.readListsFile(JSON.stringify({
    symbols: ["AAPL", "M&M.NS"], lists: [{ name: "India", symbols: ["M&M.NS"] }],
    featured: "M&M.NS", pinned: "M&M.NS", extra: { ok: true }
  }))
  const mmRetro = M.withValues(mmSaved, { style: "retro" })
  expect([mmRetro.symbols, mmRetro.lists[0].symbols, mmRetro.featured, mmRetro.pinned, mmRetro.extra])
    .toEqual([["AAPL", "M&M.NS"], ["M&M.NS"], "M&M.NS", "M&M.NS", { ok: true }])
  expect(load("Http.js").allowedUrl(M.chartUrl("M&M.NS", false))).toBe(true)
  expect(M.parseSearch({ quotes: [{ symbol: "M&M.NS", shortname: "Mahindra & Mahindra", quoteType: "EQUITY", exchDisp: "NSE" }] }).results[0].symbol)
    .toBe("M&M.NS")
  // keptAsks drops abandoned non-watchlist previews while retaining saved cold-boot warmup symbols.
  expect(M.keptAsks({ AAPL: 1, PREV: 1, RUNNING: 1 }, ["AAPL"], {}, ["RUNNING"], ["AAPL", "MSFT"]))
    .toEqual({ AAPL: 1, RUNNING: 1 })
  expect(M.keptAsks({ AAPL: 1, MSFT: 1, PREV: 1 }, ["AAPL"], {}, [], ["AAPL", "MSFT"]))
    .toEqual({ AAPL: 1, MSFT: 1 })
  // Closed-shell clockWait waking directly on open/close bells rings both on current-day and yesterday-cached quotes,
  // while still suppressing late wakes (>30 s past the bell).
  const aapl = usStock("AAPL", "2026-10-21")
  const prevAapl = usStock("AAPL", "2026-10-20")
  for (const [q, before, expected] of [
    [aapl, at("2026-10-21", "09:25"), "open"],
    [aapl, at("2026-10-21", "15:55"), "close"],
    [prevAapl, at("2026-10-21", "09:25"), "open"],
    [prevAapl, at("2026-10-21", "15:55"), "close"]
  ]) {
    const bellAt = M.nextBellAt(q, before, calendars)
    const waitMs = M.clockWait(false, before * 1000, before, [bellAt])
    expect(waitMs).toBe(300005)
    const wokeAt = Math.floor((before * 1000 + waitMs) / 1000)
    expect(M.bellBetween(q, before, wokeAt, calendars)).toBe(expected)
    expect(M.bellBetween(q, before, wokeAt + 60, calendars)).toBe("")
  }
  // Closed bar-pill wakes right on session/cadence boundaries (09:30, 04:00, 16:00, 20:00) instead of sleeping past the bell.
  const preOpenAt = at("2026-10-21", "09:27")
  const preOpenDue = M.quotesDue(["AAPL"], { AAPL: answered(preOpenAt) }, {}, { AAPL: aapl }, [], "AAPL", preOpenAt, 60, M.calendarsAt(calendars, preOpenAt))
  expect(preOpenDue).toEqual({ due: [], next: at("2026-10-21", "09:30") })
  const atOpen = at("2026-10-21", "09:30")
  expect(M.quotesDue(["AAPL"], { AAPL: answered(preOpenAt) }, {}, { AAPL: aapl }, [], "AAPL", atOpen, 60, M.calendarsAt(calendars, atOpen)).due).toEqual(["AAPL"])
  const preDawnAt = at("2026-10-21", "03:55")
  expect(M.quotesDue(["AAPL"], { AAPL: answered(preDawnAt) }, {}, { AAPL: prevAapl }, [], "AAPL", preDawnAt, 60, M.calendarsAt(calendars, preDawnAt)).next)
    .toBe(at("2026-10-21", "04:00"))
  const stalePeriodAt = at("2026-10-21", "09:20")
  expect(M.quotesDue(["AAPL"], { AAPL: answered(stalePeriodAt) }, {}, { AAPL: prevAapl }, [], "AAPL", stalePeriodAt, 60, M.calendarsAt(calendars, stalePeriodAt)).next)
    .toBe(at("2026-10-21", "09:30"))
  expect(M.clockDeadlines({ open: false, now: preOpenAt, dueAt: preOpenDue.next, quotes: { AAPL: aapl }, visible: ["AAPL"], soundsOn: true, featured: "AAPL", calendars }))
    .toContain(at("2026-10-21", "09:30"))
  expect(M.listName("Watch\u202elist\x07  one")).toBe("Watchlist one")
  expect(M.updatesFromMain('[remote "origin"]\n\turl = https://evil-github.com/gmchande/omarchy-stonks.git\n')).toBe(false)
  expect(M.parseChart(chartAnswer(null, [[period(T0 + 300, T0)]]))).toBeNull()
  expect(M.parseChart(chartAnswer(r => { r.meta.symbol = "OTHER" }), [], undefined, undefined, "AAPL")).toBeNull()
  // Yahoo answers short USD currency pairs (CNY=X, CAD=X, CHF=X) under either XXX=X or USDXXX=X per backend node.
  const cnyAsUsdCny = M.parseChart(chartAnswer(r => {
    r.meta.symbol = "USDCNY=X"
    r.meta.instrumentType = "CURRENCY"
  }), [], undefined, undefined, "CNY=X")
  expect(cnyAsUsdCny?.symbol).toBe("CNY=X")
  const sparkCny = M.sparkQuote(chartAnswer(r => {
    r.meta.symbol = "USDCNY=X"
    r.meta.instrumentType = "CURRENCY"
  }).chart.result[0], null, [], undefined, undefined, "CNY=X")
  expect(sparkCny?.quote.symbol).toBe("CNY=X")
  const usdCnyAsCny = M.parseChart(chartAnswer(r => {
    r.meta.symbol = "CNY=X"
    r.meta.instrumentType = "CURRENCY"
  }), [], undefined, undefined, "USDCNY=X")
  expect(usdCnyAsCny?.symbol).toBe("USDCNY=X")
  expect(M.parseChart(chartAnswer(r => {
    r.meta.symbol = "USDCNY=X"
    r.meta.instrumentType = "EQUITY"
  }), [], undefined, undefined, "CNY=X")).toBeNull()
  expect(M.parseChart(chartAnswer(r => {
    r.meta.symbol = "EURUSD=X"
    r.meta.instrumentType = "CURRENCY"
  }), [], undefined, undefined, "CNY=X")).toBeNull()
  // Large-unit currencies (KRW/VND/IDR) legitimately exceed 1e15 (Samsung Electronics > 1,000T KRW), while garbage >1e21 is rejected.
  const samsung = figuresOf({ quoteResponse: { result: [{
    symbol: "005930.KS", quoteType: "EQUITY", currency: "KRW", financialCurrency: "KRW",
    regularMarketPrice: 170000, marketCap: 1.02e15, trailingPE: 28, revenue: 3.3e14
  }] } }, "005930.KS")
  expect([samsung.cap.value, samsung.sales.value, samsung.pe.ratio]).toEqual([1.02e15, 3.3e14, 28])
  expect(figuresOf({ quoteResponse: { result: [{
    symbol: "AAPL", quoteType: "EQUITY", currency: "USD", regularMarketPrice: 100, marketCap: 1e22
  }] } }, "AAPL")).toBeNull()

  // Calendar.nextOpen rejects dates before validFrom without walking decades.
  expect(M.nextOpen(US, 0)).toBeNull()
  expect(M.nextOpen(US, Date.UTC(2020, 0, 1) / 1000)).toBeNull()

  // History.parseHistory rejects non-moment timestamps.
  const histBad = M.parseHistory(rangeAnswer(r => { r.meta.firstTradeDate = 1e300; r.meta.regularMarketTime = 1e300 }), "1M", [])
  expect([histBad.firstTradeDate, histBad.liveAt]).toEqual([null, null])

  // Compact verdict packs without duplicating points and round-trips losslessly through keptQuotes.
  const chart = M.parseChart(chartAnswer(r => {
    r.timestamp = times(5)
    r.indicators.quote[0] = { open: [10, 10, 12, 10, 10], high: [10, 10, 12, 10, 10], low: [10, 10, 10, 10, 10], close: [10, 10, 12, 10, 10.1] }
  }))
  const packed = M.packQuote(chart)
  expect(packed.verdict.times).toBeUndefined()
  expect(packed.verdict.closes).toBeUndefined()
  const unpacked = M.keptQuotes({ X: { quote: packed, receivedAt: T0, listed: true } })
  expect(unpacked.X.listed).toBe(true)
  expect(unpacked.X.quote.verdict).toEqual(chart.verdict)

  // Holiday weekend pruning keeps bars back to the second-most-recent open night (Good Friday 2026-04-03).
  const old = at("2026-03-30", "21:00"), wedNight = at("2026-04-01", "21:00"), sunNight = at("2026-04-05", "21:00")
  const pruned = M.joinTrades(
    { bars: [{ t: old, p: 99, s: "overnight" }, { t: wedNight, p: 100, s: "overnight" }], through: wedNight },
    { bars: [{ t: sunNight, p: 101, s: "overnight" }], from: sunNight, through: sunNight },
    US
  )
  expect(pruned.bars.map(b => b.t)).toEqual([wedNight, sunNight])

  // Calendar-aware exchangeDay tracks DST boundary across a US spring-forward weekend.
  const winterQ = { symbol: "AAPL", exchange: "NASDAQ", gmtoffset: -18000, zoneName: "EST", clocks: [] }
  const afterSpring = Date.UTC(2026, 2, 9, 4, 30) / 1000 // 00:30 EDT on Mon Mar 9, 2026 (23:30 EST on Sun Mar 8)
  expect(M.exchangeDay(winterQ, afterSpring, calendars) - M.exchangeDay(winterQ, afterSpring)).toBe(1)
})

test("Commands.screenshotCommit never diverts into a directory symlink, allows symlinked screenshot dirs and /usr/bin/satty, and readLists/publishLists/readSaved/pastedText enforce byte caps, read-only watchlists, mv --exchange conflict rollback, and dotfiles link rules", async () => {
  const C = load("Commands.js")
  const dir = mkdtempSync(join(tmpdir(), "stonks-sec-"))
  try {
    // Stub wl-copy and wl-paste first on PATH so unit tests never touch the developer's Wayland clipboard.
    const binDir = join(dir, "bin"), clipOut = join(dir, "clip.png"), pasteFile = join(dir, "paste.txt")
    mkdirSync(binDir, { recursive: true })
    writeFileSync(join(binDir, "wl-copy"), "#!/bin/sh\ncat > \"$STONKS_CLIP_OUT\"\n")
    chmodSync(join(binDir, "wl-copy"), 0o755)
    writeFileSync(join(binDir, "wl-paste"), "#!/bin/sh\ncat -- \"$STONKS_PASTE_IN\"\n")
    chmodSync(join(binDir, "wl-paste"), 0o755)
    const testEnv = { ...process.env, PATH: binDir + ":" + (process.env.PATH || ""), STONKS_CLIP_OUT: clipOut, STONKS_PASTE_IN: pasteFile }

    // 1. screenshotCommit with proposed PNG name symlinked to a directory skips to -2.png and leaves the directory empty.
    const outDir = join(dir, "out"), otherDir = join(dir, "other"), stage = join(dir, "shot.png")
    mkdirSync(outDir, { recursive: true }); mkdirSync(otherDir, { recursive: true })
    writeFileSync(stage, "PNGDATA")
    const stamp = "2026-12-24_10-00-00"
    symlinkSync(otherDir, join(outDir, "stonks-aapl-" + stamp + ".png"))
    const commit = Bun.spawn(C.screenshotCommit(stage, outDir, "aapl", stamp), { env: testEnv })
    const committed = C.readScreenshotCommit(await new Response(commit.stdout).text())
    expect(await commit.exited).toBe(0)
    expect(committed).toBe(join(outDir, "stonks-aapl-" + stamp + "-2.png"))
    expect(readFileSync(committed, "utf8")).toBe("PNGDATA")
    expect(readFileSync(clipOut, "utf8")).toBe("PNGDATA")
    expect(readdirSync(otherDir)).toEqual([])

    // 1b. Symlinked screenshots folder and full-path 4.0.6 OMARCHY_SCREENSHOT_EDITOR=/usr/bin/satty both succeed.
    const realShots = join(dir, "drive-shots"), linkShots = join(dir, "linked-shots"), shotCache = join(dir, "cache")
    mkdirSync(realShots, { recursive: true })
    symlinkSync(realShots, linkShots)
    const legacyEnv = { ...testEnv, PATH: binDir + ":/usr/bin:/bin",
      OMARCHY_SCREENSHOT_DIR: linkShots, OMARCHY_SCREENSHOT_EDITOR: "/usr/bin/satty" }
    // Ensure `omasnap` is shadowed absent in PATH so the 4.0.6 OMARCHY_SCREENSHOT_EDITOR branch executes.
    const prepBin = join(dir, "no-omasnap-bin")
    mkdirSync(prepBin, { recursive: true })
    for (const tool of ["sh", "timeout", "setpriv", "mkdir", "chmod", "ln", "rm", "cat", "stat", "wl-copy"]) {
      const p = tool === "wl-copy" ? join(binDir, "wl-copy") : Bun.which(tool)
      if (p) symlinkSync(p, join(prepBin, tool))
    }
    const prep = Bun.spawn(C.screenshotPrepare("aapl", stamp, "", "", "", shotCache),
      { env: { ...legacyEnv, PATH: prepBin } })
    const prepText = await new Response(prep.stdout).text()
    expect(await prep.exited).toBe(0)
    const prepped = C.readScreenshotPrepare(prepText)
    expect(prepped).not.toBeNull()
    expect(prepped.editor).toBe("/usr/bin/satty")
    expect(prepped.dir).toBe(linkShots)
    writeFileSync(prepped.stage, "LINKPNG")
    const commitLink = Bun.spawn(C.screenshotCommit(prepped.stage, prepped.dir, "aapl", stamp), { env: testEnv })
    const linkDest = C.readScreenshotCommit(await new Response(commitLink.stdout).text())
    expect(await commitLink.exited).toBe(0)
    expect(readFileSync(linkDest, "utf8")).toBe("LINKPNG")
    expect(readFileSync(join(realShots, "stonks-aapl-" + stamp + ".png"), "utf8")).toBe("LINKPNG")

    const mode = path => statSync(path).mode & 0o777
    const readL = (path, cap = 131072) => {
      const r = Bun.spawnSync(C.readLists(path, cap))
      return C.readListsAnswer(r.exitCode, r.stdout.byteLength, r.stdout.toString(), r.stderr.toString(), cap)
    }
    const pubL = (path, pubMode, body, rev = "") => Bun.spawnSync(C.publishLists(path, pubMode), {
      env: { ...process.env, STONKS_TEXT: body, STONKS_REV: rev }
    })

    // 2. readLists leaves 0644 untouched on read; publishLists swaps in 0600 inside a dotfiles-symlinked config dir,
    //    detects external concurrent edits via STONKS_REV (exit 2 without overwriting), and respects read-only 0444 files (exit 1).
    const realCfg = join(dir, "dotfiles-omarchy"), linkCfg = join(dir, "config-omarchy")
    mkdirSync(realCfg, { recursive: true })
    symlinkSync(realCfg, linkCfg)
    const listsPath = join(linkCfg, "grvc.stonks.json")
    writeFileSync(listsPath, '{"symbols":["AAPL"]}\n', { mode: 0o644 })
    chmodSync(listsPath, 0o644)
    const r1 = readL(listsPath)
    expect([r1.kind, r1.writable, mode(listsPath)]).toEqual(["ok", true, 0o644])
    const p1 = pubL(listsPath, "replace", '{"symbols":["NVDA"]}\n', r1.rev)
    expect([p1.exitCode, mode(listsPath), readFileSync(listsPath, "utf8")]).toEqual([0, 0o600, '{"symbols":["NVDA"]}\n'])
    // Stale STONKS_REV fails with conflict (exit 2) and leaves the newer bytes untouched.
    expect(pubL(listsPath, "replace", '{"symbols":["OLD"]}\n', r1.rev).exitCode).toBe(2)
    expect(readFileSync(listsPath, "utf8")).toBe('{"symbols":["NVDA"]}\n')
    // Read-only watchlist (0444) is readable (writable: false) and refuses replacement (exit 1) without altering 0444 or bytes.
    chmodSync(listsPath, 0o444)
    const rRo = readL(listsPath)
    expect([rRo.kind, rRo.writable, mode(listsPath)]).toEqual(["ok", false, 0o444])
    expect(pubL(listsPath, "replace", '{"symbols":["OVERWRITE"]}\n', rRo.rev).exitCode).toBe(1)
    expect([mode(listsPath), readFileSync(listsPath, "utf8")]).toEqual([0o444, '{"symbols":["NVDA"]}\n'])
    chmodSync(listsPath, 0o600)

    // 3. publishLists("create") creates a missing file at 0600, and returns exit 2 on an unexpected collision without touching bytes;
    //    a 0-byte file reads ok ("") and replaces cleanly to 0600.
    const createdPath = join(realCfg, "created.json")
    expect(readL(createdPath).kind).toBe("missing")
    expect(pubL(createdPath, "create", '{"symbols":["MSFT"]}\n').exitCode).toBe(0)
    expect([mode(createdPath), readFileSync(createdPath, "utf8")]).toEqual([0o600, '{"symbols":["MSFT"]}\n'])
    const rawBad = Buffer.from([0x7b, 0xff, 0x7d])
    const colPath = join(realCfg, "collide.json")
    writeFileSync(colPath, rawBad)
    expect(pubL(colPath, "create", '{"symbols":["MSFT"]}\n').exitCode).toBe(2)
    expect(readFileSync(colPath).equals(rawBad)).toBe(true)
    expect(readL(colPath).kind).toBe("refused")
    const emptyPath = join(realCfg, "empty.json")
    writeFileSync(emptyPath, "", { mode: 0o644 })
    chmodSync(emptyPath, 0o644)
    const rEmpty = readL(emptyPath)
    expect([rEmpty.kind, rEmpty.text]).toEqual(["ok", ""])
    expect(pubL(emptyPath, "replace", '{"symbols":["SPY"]}\n', rEmpty.rev).exitCode).toBe(0)
    expect([mode(emptyPath), readFileSync(emptyPath, "utf8")]).toEqual([0o600, '{"symbols":["SPY"]}\n'])

    // 4. A lists file kept as a dotfiles link (relative stow link or chained link) leaves 0644 on read and swaps target to 0600 on save.
    const dotfiles = join(dir, "dotfiles", "stonks")
    mkdirSync(dotfiles, { recursive: true })
    const target = join(dotfiles, "grvc.stonks.json"), stowed = join(realCfg, "stowed.json"), twice = join(realCfg, "twice.json")
    writeFileSync(target, "keep", { mode: 0o644 })
    chmodSync(target, 0o644)
    symlinkSync("../dotfiles/stonks/grvc.stonks.json", stowed)
    symlinkSync("stowed.json", twice)
    const rStow = readL(stowed)
    expect([rStow.kind, mode(target)]).toEqual(["ok", 0o644])
    expect(pubL(stowed, "replace", '{"symbols":["AAPL"]}\n', rStow.rev).exitCode).toBe(0)
    expect([mode(target), readFileSync(target, "utf8"), lstatSync(stowed).isSymbolicLink()]).toEqual([0o600, '{"symbols":["AAPL"]}\n', true])
    chmodSync(target, 0o644)
    const rTwice = readL(twice)
    expect(pubL(twice, "replace", '{"symbols":["GOOGL"]}\n', rTwice.rev).exitCode).toBe(0)
    expect([mode(target), lstatSync(twice).isSymbolicLink(), lstatSync(stowed).isSymbolicLink()]).toEqual([0o600, true, true])
    const emptyTarget = join(dotfiles, "empty.json"), emptyLink = join(realCfg, "empty-link.json")
    writeFileSync(emptyTarget, "", { mode: 0o644 })
    chmodSync(emptyTarget, 0o644)
    symlinkSync(emptyTarget, emptyLink)
    const rEmptyLink = readL(emptyLink)
    expect(pubL(emptyLink, "replace", '{"symbols":["NVDA"]}\n', rEmptyLink.rev).exitCode).toBe(0)
    expect([mode(emptyTarget), lstatSync(emptyLink).isSymbolicLink()]).toEqual([0o600, true])

    // 5. Every other link is refused on both read and publish, and nothing it points at is touched or made:
    //    a dangling link, a loop, a folder, a pipe (non-blocking!), a device, someone else's file, and /tmp.
    const refused = name => join(realCfg, name)
    symlinkSync(join(dotfiles, "gone.json"), refused("dangling.json"))
    symlinkSync("loop.json", refused("loop.json"))
    mkdirSync(join(dotfiles, "folder"))
    symlinkSync(join(dotfiles, "folder"), refused("folder.json"))
    expect(Bun.spawnSync(["mkfifo", join(dotfiles, "pipe")]).exitCode).toBe(0)
    symlinkSync(join(dotfiles, "pipe"), refused("pipe.json"))
    symlinkSync("/dev/null", refused("device.json"))
    symlinkSync("/etc/passwd", refused("theirs.json"))
    const nullMode = mode("/dev/null"), passwdMode = mode("/etc/passwd")
    for (const name of ["dangling.json", "loop.json", "folder.json", "pipe.json", "device.json", "theirs.json"]) {
      expect([name, readL(refused(name)).kind]).toEqual([name, "refused"])
      expect(pubL(refused(name), "replace", "{}", "1:0").exitCode).toBe(1)
      expect(pubL(refused(name), "create", "{}").exitCode).toBe(2)
      expect(lstatSync(refused(name)).isSymbolicLink()).toBe(true)
    }
    // Over-cap read is capped at `cap + 1` bytes on the read itself and refused.
    const hugePath = join(realCfg, "huge.json")
    writeFileSync(hugePath, "x".repeat(200))
    expect(readL(hugePath, 100).kind).toBe("refused")
    expect([existsSync(join(dotfiles, "gone.json")), mode("/dev/null"), mode("/etc/passwd"), mode(join(dotfiles, "folder"))])
      .toEqual([false, nullMode, passwdMode, statSync(join(dotfiles, "folder")).mode & 0o777])
    if (statSync("/tmp").uid !== process.getuid()) {
      const shared = join("/tmp", "stonks-shared-" + process.pid + ".json")
      writeFileSync(shared, "keep", { mode: 0o644 })
      try {
        chmodSync(shared, 0o644)
        symlinkSync(shared, refused("shared.json"))
        expect([readL(refused("shared.json")).kind, pubL(refused("shared.json"), "replace", "{}", "1:0").exitCode, mode(shared)])
          .toEqual(["refused", 1, 0o644])
      } finally {
        rmSync(shared, { force: true })
      }
    }

    // 6. The quotes cache follows no link at all (neither readSaved nor privateCache), and pastedText caps bytes off-thread.
    const cacheReal = join(dir, "cache-real"), cacheLink = join(dir, "cache-link")
    mkdirSync(cacheReal)
    symlinkSync(cacheReal, cacheLink)
    expect(Bun.spawnSync(C.privateCache(cacheLink, join(cacheLink, "quotes.json"))).exitCode).not.toBe(0)
    expect(Bun.spawnSync(C.readSaved(join(cacheLink, "quotes.json"), 1024)).exitCode).toBe(4)
    const cacheDir = join(dir, "cache-own"), cacheTarget = join(dir, "cache-target.json")
    mkdirSync(cacheDir)
    writeFileSync(cacheTarget, "{}", { mode: 0o644 })
    chmodSync(cacheTarget, 0o644)
    symlinkSync(cacheTarget, join(cacheDir, "quotes.json"))
    expect(Bun.spawnSync(C.privateCache(cacheDir, join(cacheDir, "quotes.json"))).exitCode).not.toBe(0)
    expect(Bun.spawnSync(C.readSaved(join(cacheDir, "quotes.json"), 1024)).exitCode).toBe(4)
    expect([mode(cacheTarget), readFileSync(cacheTarget, "utf8")]).toEqual([0o644, "{}"])

    writeFileSync(pasteFile, "NVDA\nGOOGL")
    const pasteOk = Bun.spawnSync(C.pastedText(false, 64), { env: testEnv })
    expect(C.readPastedText(pasteOk.exitCode, pasteOk.stdout.byteLength, pasteOk.stdout.toString(), 64)).toBe("NVDA GOOGL")
    writeFileSync(pasteFile, "A".repeat(100))
    const pasteBig = Bun.spawnSync(C.pastedText(false, 64), { env: testEnv })
    expect(pasteBig.stdout.byteLength).toBe(65)
    expect(C.readPastedText(pasteBig.exitCode, pasteBig.stdout.byteLength, pasteBig.stdout.toString(), 64)).toBeNull()
  } finally {
    rmSync(dir, { recursive: true })
  }
})
