import { test, expect, describe } from "bun:test"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { load, rules } from "./load.js"

// The pure rules: tests that read no saved answer, so they run on any
// clone. Those that read Yahoo's and Robinhood's saved answers are in
// saved.test.js.
const root = join(import.meta.dir, "..")
// The reader is in New York: an exchange's time is named
// with its zone only where that clock differs from the reader's.
process.env.TZ = "America/New_York"
// Every rule file's names, under one name. A name two files define is read
// from its file (test/load.js).
const M = rules(["Format", "Fetch", "Quote", "Calendar", "Market", "CarriedClose", "Overnight", "Day", "History", "Fundamentals", "Figures", "Freshness",
  "Chart", "Tones", "Settings", "Rows", "KeySheet", "Search", "Cells", "Share", "Asks", "Gate", "Release", "Undo", "Layout"])

const calendars = JSON.parse(readFileSync(join(root, "calendars.json"), "utf8"))
// The header's status at full width, the first of its forms.
const marketStatus = (...args) => M.statusForms(...args)[0]
const US = calendars.calendars.US
const JPX = calendars.calendars.JPX
const DAY = 24 * 3600
const keptBars = bars => M.filterStrayCloses(bars).bars
const at = (date, clock) => M.epochAt(US, date, clock)
// A listing's cadence, by its calendar's reading, as askDue reads it.
const quoteCadence = (q, now, interval, charted) => M.quoteCadence(q, now, interval, charted, M.calendarNow(M.calendarFor(calendars, q), now))

test("a stray run is the one the series carries on past", () => {
  // The bar after opens back at the level, not from the stray close.
  const stray = [
    { t: 0, o: 100, c: 100 }, { t: 300, o: 100, c: 90 }, { t: 600, o: 100, c: 101 }
  ]
  expect(keptBars(stray).map(bar => bar.c)).toEqual([100, 101])
  // Two in a row, MSFT's shape: the second opens from the first, so no single
  // bar breaks continuity — only the bar after the pair does.
  const pair = [
    { t: 0, o: 100, c: 100 }, { t: 300, o: 100, c: 115 }, { t: 600, o: 114, c: 110 },
    { t: 900, o: 100, c: 100.1 }
  ]
  expect(keptBars(pair).map(bar => bar.c)).toEqual([100, 100.1])
  // A real move: the next bar opens from where this one closed.
  const real = [
    { t: 0, o: 100, c: 100 }, { t: 300, o: 100, c: 90 }, { t: 600, o: 90, c: 100 }
  ]
  expect(keptBars(real)).toEqual(real)
  // A real move that stays away is never a run at all.
  const stayed = [
    { t: 0, o: 100, c: 100 }, { t: 300, o: 100, c: 104 }, { t: 600, o: 104, c: 104.2 },
    { t: 900, o: 104.2, c: 103.9 }
  ]
  expect(keptBars(stayed)).toEqual(stayed)
  // Small enough that price shape alone could not tell it from trading.
  const small = [
    { t: 0, o: 100, c: 100 }, { t: 300, o: 100, c: 99.2 }, { t: 600, o: 99.2, c: 100 }
  ]
  expect(keptBars(small)).toEqual(small)

  // Yahoo, 23 Dec 2026. SPY's next bar opened at the stray low,
  // printed even lower and closed back among the surrounding prices.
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
  // REED trades sparsely at both prices. One print back proves little.
  expect(dropped([
    { t: 300, o: 22.2, c: 22.2, v: 0 }, { t: 1200, o: 22.5, c: 22.5, v: 0 }, { t: 3000, o: 22.2, c: 22.2, v: 0 }
  ])).toEqual([])
  // BRK-B missed two buckets before the pair. SNOW missed one
  // before each single print, and three after the second.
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
  // The last hourly bar of a day: the next bar is tomorrow's open.
  const overnight = [{ t: 0, o: 100, c: 100 }, { t: 300, o: 100, c: 90 }, { t: 900, o: 100, c: 101 }]
  const noOpens = [{ t: 0, c: 100 }, { t: 300, c: 90 }, { t: 600, c: 100 }]
  // A run longer than Yahoo has ever sent is a real move, not corruption.
  const long = [
    { t: 0, o: 100, c: 100 }, { t: 300, o: 100, c: 90 }, { t: 600, o: 90, c: 91 },
    { t: 900, o: 91, c: 90 }, { t: 1200, o: 90, c: 91 }, { t: 1500, o: 100, c: 100 }
  ]
  expect(keptBars(newest)).toEqual(newest)
  expect(keptBars(overnight)).toEqual(overnight)
  expect(keptBars(noOpens)).toEqual(noOpens)
  expect(keptBars(long)).toEqual(long)
  // An hourly history across a weekend: every bar opens at 100, Friday's
  // last and Monday's first close at 98. A history has no sessions to say a
  // gap lies inside one, so none is bridged.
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
  // Yahoo revises a middle bar: the ends, the count, and the figures stay.
  expect(M.sameQuote(quote(day), moved(2, 102.5))).toBe(false)
  // Three middle bars shuffle: the plain and weighted sums of the prices
  // both stay.
  expect(M.sameQuote(quote(day), quote([day[0], { t: 300, p: 101 }, { t: 600, p: 100 }, { t: 900, p: 102 }, day[4]]))).toBe(false)
  expect(M.sameQuote(quote(day), Object.assign(quote(day), { price: 101.5 }))).toBe(false)
  // The same answer from Yahoo, come 15 seconds later, is the same quote.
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

// A day whose post session runs an hour past its last trade, five minutes old.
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
  // One trade draws, and a day nobody traded draws its baseline alone; with
  // no previous close there is no baseline.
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
  // 11:00: the morning ends at the 11:30 break, not at the 15:30 close.
  expect(M.statusForms(jpx, morning, 0, calendars)).toEqual(["Lunch break in 30m", "Lunch break in 30m"])
  expect(marketStatus(jpx, M.epochAt(JPX, "2026-09-08", "11:26"), 0, calendars)).toBe("Lunch break in 4m")
  // Tokyo's clock is named for a reader in New York.
  expect(marketStatus(jpx, lunch, 0, calendars)).toBe("Lunch break · reopens 12:30 JST · in 30m")
  // Asked every minute through the morning, on the slow clock at lunch.
  expect(quoteCadence(jpx, morning, 60, true)).toBe(60)
  expect(quoteCadence(jpx, lunch, 60, true)).toBe(900)
  expect(M.inRegularSession(jpx, lunch, calendars)).toBe(false)
  // A lunch break without its countdown, then when it reopens.
  expect(M.statusForms(jpx, lunch, 0, calendars))
    .toEqual(["Lunch break · reopens 12:30 JST · in 30m", "Lunch break · reopens 12:30 JST", "Reopens 12:30 JST"])
  // The bell rings at 09:00 and 15:30, not around lunch.
  const tokyo = hm => M.epochAt(JPX, "2026-09-08", hm)
  expect(["09:00", "11:30", "12:30", "15:30"].map(hm => M.bellBetween(jpx, tokyo(hm) - 60, tokyo(hm) + 1, calendars)))
    .toEqual(["open", "", "", "close"])
})

test("Toronto and London close early when their exchanges say, and London's 2028 holidays are named", () => {
  // A listing held from the day before, so only the calendar knows when
  // today ends: asked for at the trading interval until the early close,
  // then on the slow clock.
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
  // In the exchange's own wording, less its "(substitute)", its zone named
  // for a reader in New York. Toronto's "In Lieu of Boxing Day" reads as
  // London's Boxing Day does.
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
  // SHOP.TO as Yahoo sends it in summer: EDT, the reader's own clock, so
  // no zone is named.
  const shop = { symbol: "SHOP.TO", exchange: "TSX", crypto: false, gmtoffset: -14400, zoneName: "EDT",
    clocks: [], session: { pre: null, post: null, regular: null }, points: [] }
  const july2027 = Date.UTC(2027, 6, 14, 20) / 1000
  const july2028 = Date.UTC(2028, 6, 14, 20) / 1000
  expect([M.tradeTime(shop, july2027, calendars), M.tradeTime(shop, july2028, calendars)]).toEqual(["16:00", "16:00"])
  // A trade from before the calendars' first day, as a halted listing's last:
  // August 2025 was summer time, which no calendar lists.
  const august2025 = Date.UTC(2025, 7, 14, 19, 59) / 1000
  expect([M.tradeTime(shop, august2025, calendars), load("Share.js").clockOf(shop, august2025, calendars)]).toEqual(["15:59", "15:59 EDT"])
  // A calendar that has run out, here Toronto's cut short at 31 December
  // 2026: its times come from Yahoo's offset, never its standard time.
  const ran = JSON.parse(JSON.stringify(calendars))
  ran.calendars.TSX.validThrough = "2026-12-31"
  ran.calendars.TSX.utcOffsets = ran.calendars.TSX.utcOffsets.slice(0, 1)
  expect([M.tradeTime(shop, july2027, ran), load("Share.js").clockOf(shop, july2027, ran), M.dateOf(shop, july2027, ran)])
    .toEqual(["16:00", "16:00 EDT", "WED 14 JUL 2027"])
  // Inside the calendar, its clock still decides, whatever offset the quote
  // holds: December's close is 16:00 EST, not 17:00 EDT.
  expect(M.tradeTime(shop, M.epochAt(TSX, "2026-12-30", "16:00"), ran)).toBe("16:00")
  // The years' holidays and Christmas Eve's early close, by TSX's rules.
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
  // Thanksgiving's evening trades for Friday, for a listing that trades at
  // night; the evening before it, nothing.
  expect([night("2026-11-26", true), night("2026-11-26", false), night("2026-11-25", true)]).toEqual([true, false, false])
  const thursday = at("2026-11-26", "21:00")
  expect(marketStatus(nest, thursday, 0, calendars, true)).toBe("Overnight · opens Fri 09:30")
  expect(marketStatus(nest, thursday, 0, calendars, false)).toBe("Thanksgiving Day · opens Fri 09:30")
})

// The clock of the exchange at `t`, as "HH:MM".
const clockAt = (cal, t) => load("Calendar.js").clockOf(M.localDate(t, cal))
// A listing held from the day before, so only its calendar knows today.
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
  // The morning counts to the break; at lunch Stonks waits on the slow clock
  // for 13:00, and the bell rings only at the open and the close.
  expect(marketStatus(tencent, hk("2026-11-26", "11:00"), 0, calendars)).toBe("Lunch break in 1h")
  expect(marketStatus(tencent, hk("2026-11-26", "12:30"), 0, calendars)).toBe("Lunch break · reopens 13:00 HKT · in 30m")
  expect([quoteCadence(tencent, hk("2026-11-26", "11:00"), 60, true), quoteCadence(tencent, hk("2026-11-26", "12:30"), 60, true)]).toEqual([60, 900])
  expect(["09:30", "12:00", "13:00", "16:10"].map(clock => M.bellBetween(tencent, hk("2026-11-26", clock) - 60, hk("2026-11-26", clock) + 1, calendars)))
    .toEqual(["open", "", "", "close"])
  // The 1D chart breaks its line over lunch alone.
  const traded = { ...tencent, prevClose: 100, points: ["09:30", "11:55", "13:00", "16:05"].map((clock, i) => ({ t: hk("2026-11-26", clock), p: 100 + i })) }
  expect(M.chartGeometry(traded, calendars).points.map(p => p.brk)).toEqual([false, false, true, false])
  // Christmas Eve trades the morning and its closing auction, to 12:10, and
  // no afternoon; Christmas Day is closed, and Boxing Day a Saturday.
  const eve = heldListing("0700.HK", "HKEX", HKEX, "2026-12-23", "09:30", "16:10")
  expect(M.segmentsOn(HKEX, "2026-12-24").map(seg => clockAt(HKEX, seg.start) + "-" + clockAt(HKEX, seg.end))).toEqual(["09:30-12:10"])
  expect(marketStatus(eve, hk("2026-12-24", "11:00"), 0, calendars)).toBe("Market closes in 1h 10m")
  expect([quoteCadence(eve, hk("2026-12-24", "12:05"), 60, false), quoteCadence(eve, hk("2026-12-24", "13:30"), 60, false)]).toEqual([60, 900])
  expect(marketStatus(eve, hk("2026-12-25", "11:00"), 0, calendars)).toBe("Christmas Day · opens Mon 09:30 HKT")
  // No change of clocks: the close is 16:10 HKT in July as in December.
  expect([M.tradeTime(tencent, hk("2026-07-14", "16:10"), calendars), M.tradeTime(tencent, hk("2026-12-14", "16:10"), calendars)]).toEqual(["16:10 HKT", "16:10 HKT"])
  // 2028's derived Lunar New Year: its eve a half day, then three days closed.
  expect(["2028-01-25", "2028-01-26", "2028-01-27", "2028-01-28", "2028-01-31"].map(day => M.segmentsOn(HKEX, day).length)).toEqual([1, 0, 0, 0, 2])
})

test("Sydney closes on ASX's holidays and early on its eves, and reads AEDT or AEST as Sydney's clock changes", () => {
  const ASX = calendars.calendars.ASX
  const sydney = (day, clock) => M.epochAt(ASX, day, clock)
  // Easter, as the clocks go back on Sunday 5 April 2026: Thursday's close
  // is AEDT, and Good Friday says Tuesday's open, AEST, after Easter Monday.
  const bhp = heldListing("BHP.AX", "ASX", ASX, "2026-04-02", "10:00", "16:12")
  expect(M.tradeTime(bhp, sydney("2026-04-02", "16:12"), calendars)).toBe("16:12 AEDT")
  expect(marketStatus(bhp, sydney("2026-04-03", "12:00"), 0, calendars)).toBe("Good Friday · opens Tue 10:00 AEST")
  expect(sydney("2026-04-07", "10:00") - sydney("2026-04-02", "10:00")).toBe(5 * 86400 + 3600)
  // Australia Day on a Tuesday, and Christmas Eve's close at 14:12, a minute
  // after its closing auction.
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
  // The year's last trading day ends at 14:00 on both.
  expect([quoteCadence(sapDe, berlin("2026-12-30", "13:55"), 60, false), quoteCadence(sapDe, berlin("2026-12-30", "14:05"), 60, false),
    quoteCadence(sapF, berlin("2026-12-30", "13:55"), 60, false), quoteCadence(sapF, berlin("2026-12-30", "14:05"), 60, false)]).toEqual([60, 900, 60, 900])
  // Christmas Eve is closed, and the next open is after Christmas Day.
  expect(marketStatus(sapDe, berlin("2026-12-24", "12:00"), 0, calendars)).toBe("Christmas Eve · opens Mon 09:00 CET")
  expect(marketStatus(sapF, berlin("2026-12-24", "12:00"), 0, calendars)).toBe("Christmas Eve · opens Mon 08:00 CET")
  // Ascension Day trades, Börse Frankfurt only until 20:00.
  const day = (cal, date) => M.segmentsOn(cal, date).map(seg => clockAt(cal, seg.start) + "-" + clockAt(cal, seg.end))
  expect([day(XETRA, "2026-05-14"), day(FRA, "2026-05-14"), day(FRA, "2026-05-13")]).toEqual([["09:00-17:30"], ["08:00-20:00"], ["08:00-22:00"]])
  // The clocks go forward on Sunday 29 March 2026: Good Friday's eve closes
  // in summer time, and the Friday before in winter time.
  expect([M.tradeTime(sapDe, berlin("2026-03-27", "17:30"), calendars), M.tradeTime(sapDe, berlin("2026-04-02", "17:30"), calendars)])
    .toEqual(["17:30 CET", "17:30 CEST"])
  expect(marketStatus(sapDe, berlin("2026-04-03", "12:00"), 0, calendars)).toBe("Good Friday · opens Tue 09:00 CEST")
})

test("a US over-the-counter stock closes on OTC Markets' holidays and early on its half days, reads New York's clock, and trades no night", () => {
  const OTC = calendars.calendars.OTC
  const tcehy = { ...heldListing("TCEHY", "OTC", OTC, "2026-11-25", "09:30", "16:00"), timezoneName: "America/New_York" }
  // Yahoo names an OTCID stock's market "OID": it reads OTC, and keeps OTC
  // Markets' calendar.
  expect(M.exchangeOf({ exchangeName: "OID", fullExchangeName: "OTC Markets OTCID" })).toBe("OTC")
  expect(marketStatus(tcehy, at("2026-11-26", "12:00"), 0, calendars)).toBe("Thanksgiving Day · opens Fri 09:30")
  expect([quoteCadence(tcehy, at("2026-11-27", "12:55"), 60, false), quoteCadence(tcehy, at("2026-11-27", "13:05"), 60, false)]).toEqual([60, 900])
  // A change of clocks: 16:00 EDT on Friday 30 October, 16:00 EST on Monday
  // 2 November, each the reader's own.
  const ny = (day, clock) => M.epochAt(OTC, day, clock)
  expect(ny("2026-11-02", "16:00") - ny("2026-10-30", "16:00")).toBe(3 * 86400 + 3600)
  expect([M.tradeTime(tcehy, ny("2026-10-30", "16:00"), calendars), M.tradeTime(tcehy, ny("2026-11-02", "16:00"), calendars)]).toEqual(["16:00", "16:00"])
  // Robinhood isn't asked its nights, and a night's trades wouldn't wake it.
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
  // Yahoo sends exchangeName "TEX" (and in search, only the code "TEX").
  const found = M.parseSearch({ quotes: [{ symbol: "ET", quoteType: "EQUITY", exchange: "TEX", longname: "Energy Transfer LP" }] })
  expect(found.results[0].exchange).toBe("TXSE")
  const et = M.parseChart(answer("TXSE"), cents, at("2026-11-25", "16:20"))
  const etCodeOnly = M.parseChart(answer(undefined), cents, at("2026-11-25", "16:20"))
  expect([et.exchange, etCodeOnly.exchange]).toEqual(["TXSE", "TXSE"])
  // US calendar, holidays, early closes, Reg NMS whole-cent rounding from $1,
  // and Robinhood overnight trading all apply.
  expect(M.calendarFor(calendars, et)).toBe(US)
  expect(M.calendarLookup(calendars)(et)).toBe(US)
  expect(cents).toContain("TXSE")
  expect(et.priceDigits).toBe(2)
  expect(M.priceDigits(et.price, 4, cents.indexOf(et.exchange) >= 0)).toBe(2)
  expect(marketStatus(et, at("2026-11-26", "12:00"), 0, calendars)).toBe("Thanksgiving Day · opens Fri 09:30")
  expect(marketStatus(et, at("2026-11-27", "12:00"), 0, calendars)).toBe("Power hour · closes in 1h")
  expect(M.hasOvernight(et, calendars)).toBe(true)
  expect([M.nightTrades(et, true, at("2026-11-24", "21:00"), calendars), M.nightTrades(et, true, at("2026-11-25", "21:00"), calendars)]).toEqual([true, false])
  // ^VIX on CBOE INDICES still has no US calendar, and OTC stays out of US overnight.
  expect(M.calendarFor(calendars, { symbol: "^VIX", exchange: "CBOE INDICES", instrumentType: "INDEX" })).toBeNull()
})

test("benchmarks lead on their own words, keeping a matching stock and appearing once", () => {
  const words = {
    "GC=F": ["gold"], "CL=F": ["oil", "wti"], "SI=F": ["silver"],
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

test("search keeps currency pairs and continuous futures and explains dated contracts", () => {
  const found = M.parseSearch({ quotes: [
    { symbol: "GCZ27.CMX", quoteType: "FUTURE" }, { symbol: "GC=F", quoteType: "FUTURE", exchange: "CMX" },
    { symbol: "M6EH27.CME", quoteType: "FUTURE" }, { symbol: "USDJPY=X", quoteType: "CURRENCY", exchange: "CCY" },
    { symbol: "ZB=F", quoteType: "FUTURE", exchange: "CBT" }, { symbol: "DX-Y.NYB", quoteType: "INDEX", exchange: "NYB" },
    { symbol: "GC270115C00001000", quoteType: "OPTION" }, { symbol: "VFIAX", quoteType: "MUTUALFUND" }
  ] })
  expect(found.results.map(r => [r.symbol, r.exchange])).toEqual([["GC=F", "COMEX"], ["USDJPY=X", "FX"], ["ZB=F", "CBOT"], ["DX-Y.NYB", "ICE"]])
  expect(found.topLeftOut).toBe(true)
  expect(found.note).toBe("Stonks doesn't show dated futures, options, or mutual funds")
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
  for (const symbol of ["YM=F", "M6E=F"]) {
    data.chart.result[0].meta.symbol = symbol
    const micro = M.parseChart(data)
    expect(micro.points[0].t).toBe(start)
    expect(quoteCadence(micro, end + 60, 60, true)).toBe(900)
  }
})

test("a full calendar day from Yahoo gives neither an opening price nor a bell", () => {
  const start = at("2026-12-22", "00:00")
  const end = start + DAY - 60
  for (const [symbol, instrumentType] of [["DX-Y.NYB", "INDEX"], ["ZC=F", "FUTURE"]]) {
    const q = M.parseChart(chartAnswer(r => {
      Object.assign(r.meta, { symbol, instrumentType, exchangeTimezoneName: "America/New_York",
        gmtoffset: -18000, regularMarketTime: start + 600, regularMarketDayHigh: 11, regularMarketDayLow: 9 })
      r.timestamp = [start, start + 300, start + 600]
    }, [[{ start, end, gmtoffset: -18000 }]]))
    expect(q.dayOpen).toBeNull()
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
  expect(M.duration(4200)).toBe("1h 10m")
  expect(M.duration(300)).toBe("5m")
  expect(M.duration(39 * 3600 + 1200)).toBe("1d 15h")
  // A countdown rounds up: its last minute reads 1m, never 0m.
  expect(M.duration(59)).toBe("1m")
  expect(M.duration(1)).toBe("1m")
  expect(M.duration(3570)).toBe("1h")
  expect(M.duration(4141)).toBe("1h 10m")
  expect(M.money(1234.5)).toBe("1,234.50")
  expect(M.money(118204)).toBe("118,204")
  expect(M.money(undefined)).toBe("—")
  // A half-cent rounds up, as other apps show it: Nebius's 31 December close,
  // sent as 83.705, which a double holds as 83.70499…; and a move of 1.005.
  expect([M.money(83.705), M.money(-83.705), M.changeText({ abs: 1.005, pct: 0.5 }, "abs")]).toEqual(["83.71", "\u221283.71", "+1.01"])
  expect(M.pct(-1.137)).toBe("\u22121.14%")
  expect(M.pct(1267.16)).toBe("+1,267%")
  expect(M.pct(71789.6)).toBe("+71,790%")
  expect(M.pct(-999.99)).toBe("\u2212999.99%")
  // A figure that rounds up to where decimals stop drops them too, as the
  // figure it rounds to does: never +1,000.00% or 10,000.00.
  expect([M.pct(999.996), M.money(9999.996), M.changeText({ abs: -9999.996, pct: -50 }, "abs")])
    .toEqual(["+1,000%", "10,000", "\u221210,000"])
  // A listing's own decimals too: its price a hair under 10,000 reads as
  // 10,000 does, and one that still rounds under it keeps its cents.
  expect([9999.996, 10000, 9999.99].map(p => M.money(p, M.priceDigits(p, 2, true)))).toEqual(["10,000", "10,000", "9,999.99"])
  // A side bar's pill stacks the move in lines of four characters at most:
  // one decimal under 10%, none from 10% up, thousands as K%; a move that
  // shows as none has no sign.
  const pctLines = v => M.stackedPct(v).lines.join(" ")
  expect([-1.56, 0.04, 9.94, 9.96, -12.34, 123.4, 999.4, 1234.5, 9960, 54321].map(pctLines))
    .toEqual(["\u22121.6 %", "0.0 %", "+9.9 %", "+10 %", "\u221212 %", "+123 %", "+999 %", "+1.2 K%", "+10 K%", "+54 K%"])
  // It rounds what the rows show, never the float behind it, so the two
  // agree whatever prices made the move: 20 to 21.99 is 9.94999…%, which
  // the rows show as +9.95% and the pill must not show as +9.9% while 100
  // to 109.95 reads +10%: around 9.95%, 0.05%, and 99.95%.
  const shown = [[20, 21.99], [20, 18.01], [100, 109.95], [100, 90.05], [20, 21.988], [20, 20.01], [20, 19.99],
    [100, 100.05], [100, 99.95], [20, 39.99], [100, 199.95], [20, 0.01], [100, 0.05]]
    .map(([prevClose, price]) => {
      const move = M.change({ prevClose }, price).pct
      return M.pct(move) + " " + M.stackedPct(move).lines[0]
    })
  expect(shown).toEqual(["+9.95% +10", "\u22129.95% \u221210", "+9.95% +10", "\u22129.95% \u221210", "+9.94% +9.9",
    "+0.05% +0.1", "\u22120.05% \u22120.1", "+0.05% +0.1", "\u22120.05% \u22120.1",
    "+99.95% +100", "+99.95% +100", "\u221299.95% \u2212100", "\u221299.95% \u2212100"])
  // In money, split at its point with its sign kept; a coin's long fraction
  // broken after four characters; from a thousand in its unit, a figure that
  // rounds to 1,000 of one being one of the next. Where a price shows no
  // decimals, its move in money shows none either.
  const moneyLines = ([v, digits]) => M.stackedMoney(v, digits).lines.join(" ")
  expect([[-3.84, 2], [0.004, 2], [-0.67, 2], [999.994, 2], [999.996, 2], [8940, 2], [850, 0], [0.4, 0], [-12345, 0], [999600, 0], [-0.000000123, 9]]
    .map(moneyLines))
    .toEqual(["\u22123 .84", "0 .00", "\u22120 .67", "+999 .99", "+1.0 K", "+8.9 K", "+850", "0", "\u221212 K", "+1.0 M", "\u22120 .000 0001 23"])
  expect([M.stackedMoney(0.004, 2).sign, M.stackedMoney(-0.67, 2).sign, M.stackedMoney(0.4, 0).sign, M.stackedPct(0.04).sign]).toEqual([0, -1, 0, 0])
  expect([M.signedMoney(1254, 0), M.signedMoney(-2105.766, 0), M.signedMoney(0.4, 0), M.changeTone({ abs: 0.4, pct: 0.001 }, "abs", 0)])
    .toEqual(["+1,254", "\u22122,106", "0", "flat"])
  expect(M.change({ prevClose: 60429.6 }, 61684.31, 0).abs).toBe(1254)
  // A symbol: an index without its ^, a longer one split at its dot or
  // dash, and what is still longer broken after its fourth character.
  expect(["AAPL", "^GSPC", "^DJI", "SHEL.L", "BTC-USD", "SHIB-USD", "BRK-B", "GOOGL", "RELIANCE.NS", "^STOXX50E"]
    .map(s => M.stackedSymbol(s).join(" ")))
    .toEqual(["AAPL", "GSPC", "DJI", "SHEL .L", "BTC -USD", "SHIB -USD", "BRK -B", "GOOG L", "RELI ANCE .NS", "STOX X50E"])
  expect(M.changeText({ abs: 0.91, pct: 0.52 }, "abs")).toBe("+0.91")
  expect(M.changeText({ abs: -1234.5, pct: -2 }, "abs")).toBe("\u22121,234.50")
  expect(M.nextChangeMode("pct")).toBe("abs")
  expect(M.nextChangeMode("abs")).toBe("pct")
  expect(M.compactNumber(52432411)).toBe("52.4M")
  expect(M.compactNumber(1234)).toBe("1K")
  expect(M.compactNumber(2.5e9)).toBe("2.5B")
  // A figure that rounds up to 1,000 of its unit is one of the next, and
  // trillions take fewer decimals as they grow, so no count draws wider
  // than 999.9M.
  expect([999499, 999500, 999.9e6, 999.96e6, 999.9e9, 999.96e9, 4.9e12, 33.82e12, 99.996e12, 400.11e12, 999.96e12, 12345.6e12]
    .map(M.compactNumber))
    .toEqual(["999K", "1.0M", "999.9M", "1.0B", "999.9B", "1T", "4.9T", "33.82T", "100T", "400.1T", "1000T", "12346T"])
})

test("the change arrow points with the day's move and stays flat at zero", () => {
  expect(M.arrowAngle(2.5)).toBeGreaterThan(0)
  expect(M.arrowAngle(-2.5)).toBeLessThan(0)
  expect(M.arrowAngle(0)).toBe(0)
})

test("each look has one sign language", () => {
  expect(M.lookSigns("+2.55%", false)).toBe("+2.55%")
  expect(M.lookSigns("\u22120.59%", false)).toBe("\u22120.59%")
  expect(M.lookSigns("+2.55%", true)).toBe("▲2.55%")
  expect(M.lookSigns("\u22120.59%", true)).toBe("▼0.59%")
  expect(M.lookSigns("—", true)).toBe("—")
})

test("an unknown chart direction stays unset, and a flat day draws no animal", () => {
  const unknown = M.rowModel(openDay(100, null), 0, "pct")
  expect(unknown.dayUp).toBeNull()
  expect(M.animalKind(unknown)).toBe("")
  const flat = M.rowModel(openDay(100.001, 100), 0, "pct")
  expect(flat.tone).toBe("flat")
  expect(M.animalKind(flat)).toBe("")
  expect(M.animalKind(M.rowModel(openDay(110, 100), 0, "pct"))).toBe("bull")
})

test("a run's output splits into its answers, each said by what came back", () => {
  const trailer = (i, status, exit, retry = "") => `\n@@stonks ${i} ${status} ${exit} ${retry}\n`
  const text = '{"chart":1}' + trailer(0, 200, 0)
    + '{"e":"Not Found"}' + trailer(1, 404, 0)
    + "Too Many Requests" + trailer(2, 429, 0, "30")
    + trailer(3, "000", 6)
    + '{"x":"aaa' + trailer(4, 200, 63)
    + "<html>" + trailer(5, 502, 0)
    + '{"chart":2}' + trailer(7, 200, 0)
  const got = M.answers(text).map(a => [a.index, a.kind, a.body, a.retryAfter])
  expect(got).toEqual([
    [0, "ok", '{"chart":1}', 0],
    [1, "missing", '{"e":"Not Found"}', 0],
    [2, "refused", "Too Many Requests", 30],
    [3, "none", "", 0],
    [4, "bad", '{"x":"aaa', 0],
    [5, "bad", "<html>", 0],
    // The run never reached 6: it has no answer.
    [7, "ok", '{"chart":2}', 0]
  ])
  expect(M.answerKind(503, 0)).toBe("refused")
  // A run stopped mid-answer: the cut answer has no trailer, so none.
  expect(M.answers('{"a":1}' + trailer(0, 200, 0) + '{"b":').length).toBe(1)
  // Read as it comes, each answer once: what arrived first, then the rest
  // from where that read left off, gives the run's answers.
  const half = text.indexOf("Too Many")
  const early = M.answers(text.slice(0, half + 3))
  const rest = M.answers(text, early[early.length - 1].end)
  expect(early.concat(rest).map(a => [a.index, a.kind, a.body, a.retryAfter])).toEqual(got)
  // A Retry-After may be a date, as HTTP allows: the seconds until then,
  // none once it's past, and none for words that are neither.
  const date = Date.parse("Wed, 21 Oct 2026 07:28:00 GMT") / 1000
  const dated = retry => M.answers(trailer(0, 429, 0, retry), 0, date - 90)[0].retryAfter
  expect([dated("Wed, 21 Oct 2026 07:28:00 GMT"), dated("Wed, 21 Oct 2026 07:20:00 GMT"), dated("soon")]).toEqual([90, 0, 0])
  // A line that starts like a mark and runs on in digits, as a broken host
  // could send, holds no answer until it ends, and reads at once.
  const began = performance.now()
  expect(M.answers("\n@@stonks 0 200 " + "1".repeat(100000))).toEqual([])
  expect(performance.now() - began).toBeLessThan(500)
  // Line-by-line streaming (`parseMarkLine` + `makeAnswer`, as SplitParser
  // feeds FetchRun) matches `answers()` on single-line, multi-line, trailing
  // newline, empty-body, and adjacent-blank-line payloads.
  const stream = raw => {
    // Emulate Quickshell SplitParser's "\n" splitting: folds consecutive "\n"
    // after the first into leading "\n"s on the next line.
    const lines = []
    let pos = 0
    while (pos < raw.length) {
      let nl = raw.indexOf("\n", pos)
      if (nl < 0) { lines.push(raw.slice(pos)); break }
      let piece = raw.slice(pos, nl)
      if (piece === "" && lines.length > 0) {
        let extra = "\n"
        pos = nl + 1
        while (pos < raw.length && raw[pos] === "\n") { extra += "\n"; pos++ }
        const nextNl = raw.indexOf("\n", pos)
        if (nextNl < 0) { lines.push(extra + raw.slice(pos)); break }
        lines.push(extra + raw.slice(pos, nextNl))
        pos = nextNl + 1
      } else {
        lines.push(piece)
        pos = nl + 1
      }
    }
    const out = []
    let chunks = []
    for (const line of lines) {
      const mark = M.parseMarkLine(line)
      if (!mark) { chunks.push(line); continue }
      const body = chunks.length > 0
        ? chunks.join("\n") + (mark.leading > 0 ? "\n".repeat(mark.leading) : "")
        : (mark.leading > 1 ? "\n".repeat(mark.leading - 1) : "")
      chunks = []
      const a = M.makeAnswer(body, mark, 0)
      out.push([a.index, a.kind, a.body, a.retryAfter])
    }
    return out
  }
  const complex = trailer(0, 429, 0, "60")
    + '{"a":1}\n' + trailer(1, 200, 0)
    + '{\n\n"b":2}\n' + trailer(2, 200, 0)
    + trailer(3, "000", 6)
    + '{"c":3}' + trailer(4, 200, 0) + "truncated"
  expect(stream(text)).toEqual(got)
  expect(stream(complex)).toEqual(M.answers(complex).map(a => [a.index, a.kind, a.body, a.retryAfter]))
})

test("a spark day keeps the last chart's verdict, and a jump past it waits for a chart", () => {
  const t0 = 1791386400
  // A day of bars at 100 with a stray at the sixth: it closes at 103 and
  // the next bar opens back at 100.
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
  // The same day from spark, no opens: the chart's stray stays out, and
  // with no new bar since, nothing waits.
  const same = M.sparkQuote(answer(closes, false), chart.verdict, [])
  expect([same.unjudged, same.quote.droppedTimes, same.quote.points.length]).toEqual([false, [t0 + 5 * 300], 11])
  // Never judged: the jump waits for a chart.
  expect(M.sparkQuote(answer(closes, false), null, []).unjudged).toBe(true)
  // Five quiet bars on, the old jump is settled; a new one is not.
  const later = closes.concat([100.1, 100, 100.1, 100, 100.1])
  const settled = M.parseChart({ chart: { result: [answer(later, true)] } }, []).verdict
  expect(M.sparkQuote(answer(later.concat([100, 100.1]), false), settled, []).unjudged).toBe(false)
  expect(M.sparkQuote(answer(later.concat([104, 100.1]), false), settled, []).unjudged).toBe(true)
  // The newest bar is never judged, so a jump there waits for nothing.
  expect(M.sparkQuote(answer(later.concat([104]), false), settled, []).unjudged).toBe(false)
  // A whole bar Yahoo changes waits for a chart, new bar or not: an old bar
  // turned into a spike, the stray it dropped corrected back to the level,
  // a smaller move than a level, and a bar of the last few, not yet
  // settled.
  const revised = (at, price) => later.map((c, i) => i === at ? price : c)
  expect(M.sparkQuote(answer(revised(3, 103), false), settled, []).unjudged).toBe(true)
  expect(M.sparkQuote(answer(revised(5, 100), false), settled, []).unjudged).toBe(true)
  expect(M.sparkQuote(answer(revised(4, 100.3), false), settled, []).unjudged).toBe(true)
  expect(M.sparkQuote(answer(revised(14, 100.4), false), settled, []).unjudged).toBe(true)
  // Spark's own rounding of a close is no change.
  expect(M.sparkQuote(answer(revised(3, 100.1004), false), settled, []).unjudged).toBe(false)
  // A bar the chart had none for, filled in since, waits for a chart too.
  const gap = answer(later, true)
  gap.indicators.quote[0].close = later.map((c, i) => i === 9 ? null : c)
  const holed = M.parseChart({ chart: { result: [gap] } }, []).verdict
  expect(M.sparkQuote(answer(later, false), holed, []).unjudged).toBe(true)
  // Yahoo leaves a symbol it doesn't know out of a spark answer.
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
  // Spark, no opens: the same session's day keeps the chart's open.
  const same = M.sparkQuote(day(monday, [100, 100.1, 100.2, 100.1], false), chart.verdict, [])
  expect([same.unjudged, same.quote.dayOpen]).toEqual([false, 99])
  // A new session alone needs no extra request for the opening price.
  const tuesday = M.sparkQuote(day(monday + 86400, [104, 105], false), chart.verdict, [])
  expect([tuesday.unjudged, tuesday.quote.dayOpen]).toEqual([false, null])
  const quiet = M.sparkQuote(day(monday + 86400, [104, 104.1, 104.2], false), chart.verdict, [], undefined, undefined, false)
  expect([quiet.unjudged, quiet.quote.dayOpen]).toEqual([false, null])
  // A jump still waits for a chart.
  const jumped = M.sparkQuote(day(monday + 86400, [104, 106, 106.1], false), chart.verdict, [], undefined, undefined, false)
  expect(jumped.unjudged).toBe(true)
  // A real >0.5% move with volume settles immediately on the chart's verdict,
  // so the next quiet bar doesn't re-trigger judging through MIXED_RUN.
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
  // Yahoo sends none today; from 6 December 2026 its answers may. Monday
  // 30 November: a pre-market from 04:00, a session, an after hours whose
  // last bar, 19:55's, the night's first opens back from, then the night's
  // bars from 20:00 to 03:55, and Tuesday's pre-market from 04:00.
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
  // At 21:05 the day is Yahoo's to 19:55, its last after-hours price kept,
  // and the night Robinhood's alone: one price a slot.
  const evening = M.parseChart({ chart: { result: [answer(mon("21:00"), [mon])] } }, [], mon("21:05"), nightOf)
  expect(times(evening)).toEqual(monday)
  const robinhood = [{ t: mon("20:00"), p: 100.1, s: "overnight" }, { t: mon("20:05"), p: 100.3, s: "overnight" }]
  const { day: drawn, latest } = M.dayChart(evening, { bars: robinhood, through: mon("20:05") }, calendars, mon("21:05"))
  expect(drawn.points.filter(p => p.t >= mon("19:55")).map(p => [p.t, p.p, p.s])).toEqual([[mon("19:55"), 101, "post"]].concat(robinhood.map(b => [b.t, b.p, b.s])))
  // The newest price is Robinhood's night trade, joined to Monday's day.
  const newest = M.newestTrade(evening, latest, calendars, drawn)
  expect([newest.p, newest.phase, newest.joined]).toEqual([100.3, "overnight", true])
  // The rows' spark answer reads the same.
  const spark = M.sparkQuote(answer(mon("21:00"), [mon], "NMS", false), evening.verdict, [], mon("21:05"), nightOf)
  expect(times(spark.quote)).toEqual(monday)
  // At 05:00 the two-day answer keeps Tuesday's pre-market from 04:00.
  const dawn = M.parseChart({ chart: { result: [answer(tue("04:05"), [mon, tue])] } }, [], tue("05:00"), nightOf)
  expect(times(dawn)).toEqual(monday.concat([tue("04:00"), tue("04:05")]))
  // A stock abroad has no night here, so nothing is set aside.
  const london = M.parseChart({ chart: { result: [answer(mon("21:00"), [mon], "LSE")] } }, [], mon("21:05"), nightOf)
  expect(times(london)).toContain(mon("21:00"))
})

test("a screenshot's file name carries only its symbol's letters, digits, dots, and dashes, so no symbol names another folder", () => {
  expect(M.fileSymbol("AAPL")).toBe("aapl")
  expect(M.fileSymbol("^GSPC")).toBe("gspc")
  expect(M.fileSymbol("BRK-B")).toBe("brk-b")
  expect(M.fileSymbol("7203.T")).toBe("7203.t")
  // A symbol a hostile answer could send: no slash survives, so "..", left
  // between "stonks-" and the date, is no step out of the folder.
  for (const symbol of ["../../.ssh/id_rsa", "a/../../b", "/etc/passwd", "..", "$(rm -rf ~)", "x\ny", "AAPL;ls *"]) {
    const name = "stonks-" + M.fileSymbol(symbol) + "-2026-10-21_15-11-03.png"
    expect([symbol, /^[a-z0-9.-]+$/.test(M.fileSymbol(symbol)), name.includes("/")]).toEqual([symbol, true, false])
  }
  expect(M.fileSymbol("../../.ssh/id_rsa")).toBe(".....sshidrsa")
  // Nothing left, and no symbol runs long.
  expect(M.fileSymbol("^/")).toBe("chart")
  expect(M.fileSymbol("A".repeat(500)).length).toBe(32)
})

test("a shared quarter dates the price and counts the move to its last month", () => {
  const quote = { priceDigits: 2, currency: "USD" }
  const times = ["1986-03", "2008-12", "2026-09"].map(m => Date.parse(m + "-01T05:00Z") / 1000)
  const history = M.parseHistory(historyBody({ meta: { dataGranularity: "3mo" }, timestamp: times }), "All")
  const share = load("Share.js")
  const words = share.words({ quote, history, scrubT: times[1] })
  expect(words).toMatchObject({ when: "Dec 2008–Feb 2009", pin: "Feb 2009", start: "Mar–May 1986", end: "Sep–Nov 2026" })
  expect(share.span("ALL", history, words.pin)).toBe("By Feb 2009")
  expect(share.span("ALL", history, "")).toBe("Since 1986")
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

  // Yahoo's S&P 500 starts in 1927 but the quarters begin in 1984.
  const first = Date.parse("1984-12-01T05:00Z") / 1000
  const quarters = historyBody({
    meta: { symbol: "^GSPC", chartPreviousClose: 17.66, firstTradeDate: Date.parse("1927-12-30T14:30Z") / 1000, dataGranularity: "3mo" },
    timestamp: [first, first + 90 * DAY], quote: { close: [181.17999267578125, 189.5500030517578] }
  })
  const all = M.withStart(M.parseHistory(quarters, "All"))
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
  // A bar without a close counts only beside a bar drawn.
  const closeless = { ...empty, unclosed: [{ t: 1, o: null, h: 12, l: 9, c: null, v: 100 }] }
  expect([M.periodStats(closeless).high, M.periodStats(closeless).low, M.rangeVolume(closeless)]).toEqual([null, null, ""])
  expect(M.historyGeometry(empty).points).toEqual([])
  expect([M.drawable(M.historyGeometry(empty)), M.hasBaseline(M.historyGeometry(empty))]).toEqual([false, false])
  // Nor does a chart still on its way, which has no geometry yet.
  expect([M.drawable(null), M.hasBaseline(null)]).toEqual([false, false])
  // On a log scale, a close before the range below zero has no place.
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
  // The day: its quote, or its first fetch failed; nothing while it is out.
  expect(M.viewChart("A", "1D", { A: quote }, {}, {})).toEqual({ symbol: "A", range: "1D", quote, day: quote, latest: null, history: null, failed: false, tradesAtNight: false })
  expect(M.viewChart("A", "1D", {}, { A: { status: "loading" } }, {})).toBeNull()
  expect(M.viewChart("A", "1D", {}, { A: { status: "failed" } }, {})).toMatchObject({ quote: null, failed: false })
  // A failed first quote is the answer on a range too: no headline from the
  // history's last bar.
  expect(M.viewChart("A", "1M", {}, { A: { status: "failed" } }, { "A|1M": { status: "ok", history } }))
    .toMatchObject({ quote: null, history: null, failed: false })
  // A range needs its history and the symbol's quote: the headline is never
  // the last bar. Nothing while the history's first answer is out.
  expect(M.viewChart("A", "1M", {}, ok, { "A|1M": { status: "ok", history } })).toBeNull()
  expect(M.viewChart("A", "1M", { A: quote }, ok, {})).toBeNull()
  expect(M.viewChart("A", "1M", { A: quote }, ok, { "A|1M": { status: "ok", history } })).toMatchObject({ history, failed: false })
  // History in hand stays drawn after a refetch fails.
  expect(M.viewChart("A", "1M", { A: quote }, ok, { "A|1M": { status: "failed", history } })).toMatchObject({ history, failed: false })
  // A first fetch that failed has the day stand in (through its retry: the
  // answer stays until another lands).
  expect(M.viewChart("A", "1M", { A: quote }, ok, { "A|1M": { status: "failed", history: null } })).toMatchObject({ history: null, failed: true })
})

// Named lists. All is the library, stored as the version-1
// `symbols`; named lists are subsets with their own order.
const library = (extra = {}) => M.fileSettings({
  symbols: ["NEST", "BO", "IRIS", "SPY"], featured: "NEST", order: "pct",
  lists: [
    { name: "My Watchlist", symbols: ["NEST", "BO"], order: "manual" },
    { name: "Growth", symbols: ["BO", "IRIS"], order: "name" }
  ],
  ...extra
})

// Each edit in a text field, from the text, selection and cursor before it
// and the cursor after, and the undo steps they make, as Omarchy's own
// field makes them.
test("a text field's edits fall into undo steps as in Omarchy's own field", () => {
  const steps = edits => {
    let run = "", count = 0
    for (const [old, now, start, end, cursor, after, moved] of edits) {
      if (moved) run = ""
      const kind = M.editKind(old, now, start, end, cursor, after)
      if (!M.joins(kind, run)) count++
      run = M.runAfter(kind)
    }
    return count
  }
  expect(M.editKind("ab", "abc", 2, 2, 2, 3)).toBe("insert")
  expect(M.editKind("ad", "abcd", 1, 1, 1, 3)).toBe("insert")
  expect(M.editKind("abc", "ac", 2, 2, 2, 1)).toBe("back")
  expect(M.editKind("abc", "ac", 1, 1, 1, 1)).toBe("del")
  expect(M.editKind("aa", "a", 1, 1, 1, 1)).toBe("del")
  expect(M.editKind("aa", "a", 1, 1, 1, 0)).toBe("back")
  expect(M.editKind("abc def", "abc ", 7, 7, 7, 4)).toBe("other")
  expect(M.editKind("abcd", "aXd", 1, 3, 3, 2)).toBe("selection")
  // Typing, then Backspace: two steps; typing on after moving: a third.
  expect(steps([["", "a", 0, 0, 0, 1], ["a", "ab", 1, 1, 1, 2], ["ab", "a", 2, 2, 2, 1], ["a", "ax", 1, 1, 1, 2, true]])).toBe(3)
  // A selection taken, then typing and Backspace: the typing joins it.
  expect(steps([["tech", "", 0, 4, 4, 0], ["", "z", 0, 0, 0, 1], ["z", "zz", 1, 1, 1, 2], ["zz", "z", 2, 2, 2, 1]])).toBe(2)
  // A word taken by Ctrl+Backspace, then typing: one step.
  expect(steps([["abc def", "abc ", 7, 7, 7, 4], ["abc ", "abc x", 4, 4, 4, 5]])).toBe(1)
})

test("the data file reads as written and repairs hand edits", () => {
  const v1 = { version: 1, symbols: ["NEST", "SILK"], featured: "SILK", order: "pct", changeMode: "pct", style: "retro", refreshIntervalSec: 60 }
  const read = M.fileSettings(v1)
  expect(M.readListsFile("  " + JSON.stringify(v1, null, 2) + "\n")).toEqual(read)
  // A file that holds anything but one object can't be read, and is never
  // written over.
  expect(["", "null", "[]", '["NEST"]', "7", '"NEST"', '{"symbols": ['].map(M.readListsFile)).toEqual([null, null, null, null, null, null, null])
  // A save is weighed in the bytes the file holds, as Stonks reads it back:
  // names in any script count as UTF-8 does.
  for (const name of ["Tech", "Énergie", "日本株", "Rockets 🚀", "x".repeat(4096)])
    expect(load("Commands.js").fileBytes(JSON.stringify({ name }))).toBe(Buffer.byteLength(JSON.stringify({ name })))
  // Sounds start off, in a new install and in a file from before them, and
  // only a saved true turns them on; the version check stays on unless a
  // saved false turns it off. Newer settings may add other defaults.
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
  // The version-1 keys keep their meaning, so an older build reads the same All.
  const withLists = library({ list: "Growth" })
  expect(withLists.symbols).toEqual(["NEST", "BO", "IRIS", "SPY"])
  expect(withLists.order).toBe("pct")
  // No file: the default library and cadence, in smooth; a file that chose
  // retro keeps it, as does every file a release before 1.2.0 wrote, since
  // each wrote its look.
  const original = ["NVDA", "AAPL", "MSFT", "SPY", "TSLA"]
  const starter = original.concat("BTC-USD")
  expect(M.fileSettings(null).symbols).toEqual(starter)
  expect(M.fileSettings({ symbols: [] }).symbols).toEqual(starter)
  expect(M.readListsFile(JSON.stringify({ symbols: original })).symbols).toEqual(original)
  expect(M.fileSettings(null).refreshIntervalSec).toBe(60)
  expect([M.fileSettings(null).style, M.fileSettings({ style: "retro" }).style, M.fileSettings({ style: "smooth" }).style]).toEqual(["smooth", "retro", "smooth"])
  // A saved range comes back; one Stonks doesn't draw is the day.
  expect([M.fileSettings({ range: "1M" }).range, M.fileSettings({ range: "2D" }).range]).toEqual(["1M", "1D"])
  // Symbols are upper-cased, trimmed, and kept once, from a string or a list.
  expect(M.fileSettings({ symbols: "nvda, aapl AAPL" }).symbols).toEqual(["NVDA", "AAPL"])
  expect(M.fileSettings({ symbols: ["spy", " tsla ", "SPY"] }).symbols).toEqual(["SPY", "TSLA"])
  // Only a list is read as one: a hand edit's object with a length, as
  // {"length": 1e12}, would hold the shell's thread for each index it names.
  const posing = M.fileSettings({ symbols: { length: 2, 0: "NEST", 1: "SILK" }, lists: { length: 1, 0: { name: "Growth", symbols: ["BO"] } } })
  expect([posing.symbols, posing.lists]).toEqual([starter, []])
  // A symbol holding half a UTF-16 pair can't go in a URL, so it is left
  // out, in All and in a list.
  const halved = M.fileSettings({ symbols: ["NEST", "\ud800X"], lists: [{ name: "Growth", symbols: ["BO", "Y\udc00"] }] })
  expect([halved.symbols, halved.lists[0].symbols]).toEqual([["NEST", "BO"], ["BO"]])
  // The cadence stays between 30 seconds and 15 minutes.
  for (const [given, kept] of [[15, 30], [1000, 900], [120, 120], ["nope", 60]])
    expect([given, M.fileSettings({ refreshIntervalSec: given }).refreshIntervalSec]).toEqual([given, kept])
  // A symbol only a named list holds joins All; an unknown current list is
  // All, and a change of case is not unknown.
  const orphan = M.fileSettings({ symbols: ["NEST"], lists: [{ name: "Growth", symbols: ["BO"] }], list: "Gone" })
  expect(orphan.symbols).toEqual(["NEST", "BO"])
  expect(orphan.list).toBe("")
  expect(M.fileSettings({ symbols: ["NEST"], lists: [{ name: "Growth" }], list: "growth" }).list).toBe("Growth")
  // A hand edit's unknown order is manual, manual is never reversed, and
  // list names are trimmed. A list named as another in another case, All, or
  // nothing keeps what it holds under a free name.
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
  // Thousands of lists of one name, as a hand edit or a sync could leave
  // them, read at once and stop at the list cap, each under its own free name.
  const began = performance.now()
  const many = M.readListsFile(JSON.stringify({ lists: Array.from({ length: 2000 }, () => ({ name: "a" })) }))
  expect(performance.now() - began).toBeLessThan(1000)
  expect([many.lists.length, many.lists[1].name, many.lists[many.lists.length - 1].name, new Set(many.lists.map(l => l.name)).size])
    .toEqual([M.MOST_LISTS, "a 2", "a " + M.MOST_LISTS, M.MOST_LISTS])
  // Huge watchlists, oversized tickers and long list names are capped so a
  // hand edit can't freeze sorting, blow past curl's argument limit, or
  // crash first-run migration on non-string entries.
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
  // Asks.quoteRequests stays fast even on a large watchlist (O(N log N)).
  const askMap = Object.fromEntries(hugeSyms.map(s => [s, 1]))
  const sortStart = performance.now()
  const reqs = M.quoteRequests(hugeSyms, askMap, hugeSyms, hugeSyms[0], [], true, {})
  expect(performance.now() - sortStart).toBeLessThan(200)
  expect(reqs.length).toBeGreaterThan(0)
  // Search URL bounds long queries.
  expect(M.searchUrl("Q".repeat(500)).length).toBeLessThan(350)
  // Non-string entries with broken toString/valueOf never throw in settingsFromBar.
  const hostileBar = { bar: { layout: { right: [{ id: "grvc.stonks", symbols: [{ toString: null }, "aapl"], featured: { toString: null }, refreshIntervalSec: { valueOf: null, toString: null } }] } } }
  expect(() => M.settingsFromBar(hostileBar, "grvc.stonks")).not.toThrow()
  expect(M.settingsFromBar(hostileBar, "grvc.stonks").symbols).toEqual(["AAPL"])
  expect(M.settingsFromBar(hostileBar, "grvc.stonks").refreshIntervalSec).toBe(60)
  // An order an older build saved by the amount reads as % change, on All
  // and on a list, each keeping its direction and members.
  expect(M.fileSettings({ symbols: ["SPY"], changeMode: "open", order: "name", reversed: true }))
    .toMatchObject({ changeMode: "pct", order: "symbol", reversed: true })
  const byAmount = M.fileSettings({ symbols: ["AAPL", "MSFT"], order: "abs", reversed: true,
    lists: [{ name: "Yen", symbols: ["MSFT"], order: "abs" }] })
  expect([byAmount.order, byAmount.reversed]).toEqual(["pct", true])
  expect(byAmount.lists).toEqual([{ name: "Yen", symbols: ["MSFT"], order: "pct", reversed: false }])
  // Before the data file, the plugin's bar entry held the settings: they
  // move over without the pill's own keys, and an entry with no symbols
  // moves none.
  const fromBar = entry => M.settingsFromBar({ bar: { layout: { right: [{ id: "grvc.stonks", ...entry }] } } }, "grvc.stonks")
  const moved = fromBar({ symbols: ["nvda", "spy"], order: "name", barStyle: "icon" })
  expect([moved.symbols, moved.order, "barStyle" in moved]).toEqual([["NVDA", "SPY"], "symbol", false])
  expect(fromBar({ barStyle: "icon" })).toBeNull()
  const tray = { tray: [{ id: "grvc.stonks", symbols: ["SPY"] }] }
  expect(M.settingsFromBar({ bar: { layout: tray } }, "grvc.stonks").symbols).toEqual(["SPY"])
  // A section a hand edit made an object with a length is no list.
  expect(M.settingsFromBar({ bar: { layout: { right: { length: 1, 0: { id: "grvc.stonks", symbols: ["NEST"] } } } } }, "grvc.stonks")).toBeNull()
})

// Each data file a release wrote (test/data-files/VERSION.json; data-files.sh
// write makes the next), read as the Service reads it. What the user made is
// written out here, not read from the file, so a reader that loses something
// can't lose it from what the check expects too: All in an order made by
// hand, a list in manual order arranged by hand, one sorted, one sorted the
// other way, and one empty; the current list a named one, a featured symbol
// off the top, and every view setting off its default. Neither 1.0.0 nor
// 1.0.4 knew sounds or the version check, so their files read sounds off and
// the check on, their defaults; from 1.1.0 the file has sounds on and the
// check off.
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
  // A switch to a list, as the Service persists it.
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
  // After a downgrade, or on a machine sharing the file: the other machine's
  // file is on US; this one switches back to World and sorts it, and writes.
  // A key a hand edit named "__proto__" stays too.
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

// The keys and mouse walks add, remove, name and order through the real
// Service, on a library where no symbol is in two named lists. These are
// the cases they cannot reach.
test("membership across several lists", () => {
  // A new symbol added on a named list joins All; one added on All joins no list.
  const onGrowth = M.withSymbolAdded(library({ list: "Growth" }), "fslr")
  expect(onGrowth.symbols).toEqual(["NEST", "BO", "IRIS", "SPY", "FSLR"])
  expect(M.listSymbols(onGrowth)).toEqual(["BO", "IRIS", "FSLR"])
  expect(onGrowth.featured).toBe("NEST")
  const onAll = M.withSymbolAdded(library(), "FSLR")
  expect(onAll.symbols).toContain("FSLR")
  expect(onAll.lists.every(list => list.symbols.indexOf("FSLR") < 0)).toBe(true)
  // BO is in both named lists: leaving Growth keeps it in My Watchlist and All;
  // leaving All takes it out of both.
  const offGrowth = M.withMembership(library({ list: "Growth" }), "BO", "Growth", false, ["BO", "IRIS"])
  expect([offGrowth.symbols, offGrowth.lists.map(list => list.symbols)])
    .toEqual([["NEST", "BO", "IRIS", "SPY"], [["NEST", "BO"], ["IRIS"]]])
  // The stock on the chart leaving the list shown hands the chart to the
  // next row there, as in All; leaving another list keeps it on the chart.
  expect(M.withMembership(library({ list: "Growth", featured: "BO" }), "BO", "Growth", false, ["BO", "IRIS"]).featured).toBe("IRIS")
  expect(M.withMembership(library({ list: "My Watchlist", featured: "BO" }), "BO", "Growth", false, ["NEST", "BO"]).featured).toBe("BO")
  const offAll = M.withMembership(library(), "BO", "", false, ["BO", "NEST", "IRIS", "SPY"])
  expect([offAll.symbols, offAll.lists.map(list => list.symbols)])
    .toEqual([["NEST", "IRIS", "SPY"], [["NEST"], ["IRIS"]]])
  // The featured symbol leaving All from the last row shown hands the hero
  // to the row above it; All keeps its last symbol.
  expect(M.withMembership(library(), "NEST", "", false, ["BO", "IRIS", "SPY", "NEST"]).featured).toBe("SPY")
  const one = M.fileSettings({ symbols: ["NEST"] })
  expect(M.withMembership(one, "NEST", "", false, ["NEST"]).symbols).toEqual(["NEST"])
  // Each list keeps its own order and manual arrangement, apart from All's.
  const growth = M.withListOrder(library({ list: "Growth" }), "symbol")
  expect([M.listOrder(growth), growth.order, growth.lists[0].order]).toEqual(["symbol", "pct", "manual"])
  const all = M.withListOrder(library(), "symbol")
  expect([all.order, all.lists[1].order]).toEqual(["symbol", "symbol"])
  const moved = M.withManualOrder(library({ list: "Growth" }), ["IRIS", "BO"])
  expect([M.listSymbols(moved), M.listOrder(moved), moved.symbols])
    .toEqual([["IRIS", "BO"], "manual", ["NEST", "BO", "IRIS", "SPY"]])
  // A reorder that does not hold the list's symbols is refused.
  expect(M.listSymbols(M.withManualOrder(library({ list: "Growth" }), ["IRIS"]))).toEqual(["BO", "IRIS"])
  // A list's direction is its own, survives a change of its members, and
  // goes with a new order or a hand arrangement.
  const losers = M.withListOrder(library({ list: "Growth" }), "pct", "Growth", true)
  expect([M.listReversed(losers), losers.reversed, losers.lists[0].reversed]).toEqual([true, false, false])
  expect(M.listReversed(M.withSymbolAdded(losers, "FSLR"))).toBe(true)
  expect(M.listReversed(M.withMembership(losers, "BO", "Growth", false, ["IRIS", "BO"]))).toBe(true)
  expect(M.listReversed(M.withListOrder(losers, "pct"))).toBe(false)
  expect(M.listReversed(M.withManualOrder(losers, ["IRIS", "BO"]))).toBe(false)
})

test("the order label names the sort and its direction, including change and symbol in either direction", () => {
  expect(["manual", "symbol", "pct"].map(order => M.orderLabel(order, false)))
    .toEqual(["↑↓ Manual", "↓ A to Z", "↓ Change"])
  expect([M.orderLabel("symbol", true), M.orderLabel("pct", true)]).toEqual(["↑ Z to A", "↑ Change"])
})

test("a list's name is refused empty, as All, or taken in any case or padding; a new list is made current and empty, its name trimmed, or made from a stock's lists, holds it and leaves the list on show", () => {
  const s = library()
  expect([M.listNameProblem("  ", s.lists), M.listNameProblem(" growth ", s.lists), M.listNameProblem("all", s.lists)])
    .toEqual(["Name the list", "growth already exists", "All already exists"])
  const made = M.withListCreated(s, "  Wins ")
  expect([made.list, M.listSymbols(made), made.lists.map(list => list.name)]).toEqual(["Wins", [], ["My Watchlist", "Growth", "Wins"]])
  expect(M.withListCreated(s, "GROWTH")).toBe(s)
  const symbol = s.symbols[0]
  const holding = M.withListCreated(s, "Wins", symbol)
  expect([holding.list, holding.lists.find(list => list.name === "Wins").symbols]).toEqual([s.list, [symbol]])
  // A rename meets the same rules against the other lists, so a change of
  // case alone renames, and the current list follows its new name.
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
  // The hero removed hands on to the next row, and comes back with its
  // row, unless another hero was chosen since.
  const heroOut = M.withMembership(before, "NEST", "", false, shown)
  expect(heroOut.featured).toBe("BO")
  expect(M.withRemovalUndone(heroOut, before, "NEST", heroOut.featured).featured).toBe("NEST")
  expect(M.withRemovalUndone(M.fileSettings({ ...heroOut, featured: "SPY" }), before, "NEST", heroOut.featured).featured).toBe("SPY")
  // Out of one list only, it goes back into that list at its place, and to
  // the chart if it was there.
  const growth = library({ list: "Growth", featured: "BO", pinned: "BO" })
  const offGrowth = M.withMembership(growth, "BO", "Growth", false, ["BO", "IRIS"])
  expect(offGrowth.pinned).toBe("BO")
  const growthBack = M.withRemovalUndone(offGrowth, growth, "BO", offGrowth.featured)
  expect([growthBack.lists[1].symbols, growthBack.featured]).toEqual([["BO", "IRIS"], "BO"])
})

// What ends the undo on offer: a data file, hand-edited or another
// build's, that changes what the lists hold, and none that changes only the
// view.
test("only a change to what the lists hold ends the undo", () => {
  const s = library()
  expect(M.listsHeld(Object.assign({}, s, { range: "1Y", featured: "SPY", order: "symbol", list: "Growth" }))).toBe(M.listsHeld(s))
  expect(M.listsHeld(Object.assign({}, s, { lists: s.lists.concat([{ name: "Made elsewhere", symbols: [] }]) }))).not.toBe(M.listsHeld(s))
  const growth = library({ list: "Growth" })
  expect(M.listsHeld(M.withListOrder(growth, "symbol"))).toBe(M.listsHeld(growth))
})

// Rows 40 high with a gap of 2, in a view 200 high: four rows whole and a
// part of the fifth. A list menu's lines are 26 high with no gap.
const tall = { pitch: 42, height: 40 }
const lines = { pitch: 26, height: 26 }
const ten = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"]

test("retro draws each column at the price its last trade ended on, holds it across columns the line joins, leaves a break dark, and lights the newest trade's column", () => {
  // 100 by 32 in 3-pixel cells a pixel apart: 25 columns of 10 whole rows,
  // the two pixels over making none.
  const point = (x, y, more = {}) => ({ x, y, ...more })
  const grid = points => M.retroGrid({ points, baselineY: 0.5 }, 100, 32, 3, 1)
  const g = grid([point(0, 0), point(0.02, 1), point(0.2, 0.5), point(0.4, 1, { brk: true })])
  expect([g.columns, g.rows, g.pitch]).toEqual([25, 10, 4])
  // Two trades in column 0: the second wins. Columns 1 to 4 hold column 0's
  // price until column 5's trade; columns 6 to 9 stay dark before the break.
  expect(g.levels.slice(0, 11)).toEqual([9, 9, 9, 9, 9, 5, undefined, undefined, undefined, undefined, 9])
  expect(g.newest).toBe(10)
  // A newest trade that is dim still holds the light: the price on top shows it.
  expect(grid([point(0, 0), point(0.2, 0.5, { dim: true })]).newest).toBe(5)
  // Columns a trade's price holds across are as dim as that trade.
  expect(grid([point(0, 0, { dim: true }), point(0.2, 0.5, { dim: true })]).dim.slice(0, 6).map(Boolean)).toEqual([true, true, true, true, true, true])
  expect(grid([point(0, 0), point(0.2, 0.5, { dim: true })]).dim.slice(0, 6).map(Boolean)).toEqual([false, false, false, false, false, true])
  // The baseline: a known close's row; none known, the floor. The stretch
  // set aside takes the columns up to the bell's, or from it to the end.
  expect([g.baseRow, M.retroGrid({ points: [point(0, 0)] }, 100, 30, 3, 1).baseRow]).toEqual([5, 9])
  const before = M.retroGrid({ points: [point(0, 0)], baselineY: 0, aside: { from: 0, to: 0.5 } }, 100, 30, 3, 1)
  const after = M.retroGrid({ points: [point(0, 0)], baselineY: 0, aside: { from: 0.5, to: 1 } }, 100, 30, 3, 1)
  expect([before.asideFrom, before.asideTo, after.asideFrom, after.asideTo]).toEqual([0, 12, 12, 25])
  // A column's side is its own price's against the close, and a price at
  // the close is up.
  const sided = M.retroGrid({ points: [point(0, 0.5), point(0.2, 0.52), point(0.6, 0.1), point(0.8, 0.12)], baselineY: 0.1 }, 100, 32, 3, 1)
  expect([sided.above[0], sided.above[15], sided.above[20]]).toEqual([false, true, false])
})

test("keys act on the row you chose while any of it shows, else the stock you last looked at while it shows whole, else the first row whole in sight", () => {
  const row = (own, featured, top, lifted = false) => M.cursorRow(ten, own, lifted, featured, tall, top, 200)
  // C runs from 84 to 124: scrolled to 123 its last pixel shows, and it
  // counts; a pixel on it doesn't, and keys go to D, the first row whole.
  expect([row("C", "", 123), row("C", "", 124), row("B", "", 123)]).toEqual(["C", "D", "D"])
  // Off the foot, as the list scrolls up.
  expect([row("F", "", 0), row("E", "", 0)]).toEqual(["A", "E"])
  // A row you hold up counts wherever it is.
  expect(row("J", "", 0, true)).toBe("J")
  // The featured row only while whole: here D is, a fifth of E isn't.
  expect([row("", "D", 0), row("", "E", 0)]).toEqual(["D", "A"])
  // The first whole row, half a pixel either way; none past the last.
  expect([row("", "", 41.5), row("", "", 43), row("", "", 9999)]).toEqual(["B", "C", "J"])
  expect(M.cursorRow([], "", false, "", tall, 0, 200)).toBe("")
})

test("a key scrolls the list just far enough to show its row whole, and the rows rest on a row's edge, never past the list's end", () => {
  // Above: its top at the top. Below: its foot at the foot. In sight: as is.
  expect([M.topShowing(1, tall, 100, 200), M.topShowing(6, tall, 0, 200), M.topShowing(3, tall, 30, 200)]).toEqual([42, 92, 30])
  // Resting, the scroll down rounds up to a row's edge, so the row shows
  // whole and the top row isn't cut, and the list never scrolls past its
  // last row, 418 long.
  expect([M.restingTop(6, tall, 0, 200, 418), M.restingTop(9, tall, 0, 200, 418), M.restingTop(3, tall, 30, 200, 418)]).toEqual([126, 218, 30])
  // The rows any part of which shows, for fetching ahead: from 43, B's last
  // pixel to F's first; from 83, in the gap under B, C to G.
  expect([M.rowsSeen(tall, 43, 200), M.rowsSeen(tall, 0, 200), M.rowsSeen(tall, 83, 200)])
    .toEqual([{ first: 1, last: 5 }, { first: 0, last: 4 }, { first: 2, last: 6 }])
})

test("after a scroll by hand, a menu's cursor stays on its line while it shows whole, else takes the nearest whole line, else the line across the middle", () => {
  const kept = (cursor, top, sight = 78) => M.cursorKeptInSight(cursor, 8, lines, top, sight)
  // Three lines show from 52: lines 2 to 4.
  expect([kept(3, 52), kept(0, 52), kept(7, 52)]).toEqual([3, 2, 4])
  // A line a fraction of a pixel short still reads whole.
  expect(kept(4, 51.7)).toBe(4)
  // A view too short for one line: the one across its middle, not its top.
  expect([kept(0, 70, 20), kept(7, 0, 20)]).toEqual([3, 0])
})

test("a dragged row takes the next slot only 0.6 of a row past its own, and a pointer jittering near the edge never swaps it back and forth", () => {
  // Down from slot 2: half a row past stays, 0.6 takes slot 3.
  expect(M.dragSlot(2.5, 2, 6)).toBe(2)
  expect(M.dragSlot(2.6, 2, 6)).toBe(3)
  // Held at 3, back to 2.45 stays at 3; only 2.4 gives it back.
  expect(M.dragSlot(2.45, 3, 6)).toBe(3)
  expect(M.dragSlot(2.4, 3, 6)).toBe(2)
  // A pointer at the edge between slots 2 and 3, jittering a few pixels.
  let held = 2
  const seen = new Set()
  for (const rows of [2.48, 2.52, 2.47, 2.53, 2.5, 2.55, 2.45]) seen.add(held = M.dragSlot(rows, held, 6))
  expect([...seen]).toEqual([2])
  // A fast drag lands where the row is, and never past the list's ends.
  expect(M.dragSlot(4.2, 1, 6)).toBe(4)
  expect(M.dragSlot(7.9, 4, 6)).toBe(5)
  expect(M.dragSlot(-1, 0, 6)).toBe(0)
  // The rows it passes each give up a place toward the one it left; the
  // rest stay, and so does every row with nothing held.
  const rows = ["A", "B", "C", "D", "E"]
  const places = (dragged, slot) => rows.map(symbol => M.slotOf(rows, symbol, dragged, slot))
  expect(places("B", 3)).toEqual([0, 1, 1, 2, 4])
  expect(places("D", 0)).toEqual([1, 2, 3, 3, 4])
  expect(places("C", 2)).toEqual([0, 1, 2, 3, 4])
  expect(places("", -1)).toEqual([0, 1, 2, 3, 4])
})

test("the rows keep one row per key as keys come and go, never moving or rebuilding a row that stays, so it slides to its new place", () => {
  // A ListModel's calls, over a plain array of rows.
  const model = { rows: [], get count() { return this.rows.length }, get(i) { return this.rows[i] },
    remove(i) { this.rows.splice(i, 1) }, append(row) { this.rows.push(row) } }
  const names = () => model.rows.map(row => row.name)
  M.syncModel(model, "name", ["", "Tech", "Wins"])
  expect(names()).toEqual(["", "Tech", "Wins"])
  const all = model.rows[0], tech = model.rows[1]
  // Wins moved above Tech, and Losses made: the rows stay as they were.
  M.syncModel(model, "name", ["", "Wins", "Losses", "Tech"])
  expect(names()).toEqual(["", "Tech", "Wins", "Losses"])
  expect(model.rows[0]).toBe(all)
  expect(model.rows[1]).toBe(tech)
  // Wins deleted, and Tech renamed Growth: their rows go, and Growth's comes.
  M.syncModel(model, "name", ["", "Losses", "Growth"])
  expect(names()).toEqual(["", "Losses", "Growth"])
  expect(model.rows[0]).toBe(all)
  M.syncModel(model, "name", [])
  expect(model.rows).toEqual([])
})

test("sorting ranks the rows as a view over the manual list", () => {
  const q = (symbol, name, prevClose, price) => ({ symbol, name, prevClose, price, marketTime: 1, points: [], session: { regular: null } })
  // Names that sort unlike the symbols, so each order is its own.
  const quotes = { UP: q("UP", "Alpha Inc", 100, 110), DN: q("DN", "Mid Co", 100, 95), FL: q("FL", "Zeta Corp", 100, 100) }
  const manual = ["FL", "DN", "UP", "NEW"]
  expect(M.sortedSymbols(manual, quotes, "manual")).toEqual(manual)
  expect(M.sortedSymbols(manual, quotes, "symbol")).toEqual(["DN", "FL", "UP", "NEW"])
  expect(M.sortedSymbols(manual, quotes, "pct")).toEqual(["UP", "FL", "DN", "NEW"])
  // Both symbol and change sorts reverse. A symbol without a quote stays last.
  expect(M.sortedSymbols(manual, quotes, "symbol", true)).toEqual(["UP", "FL", "DN", "NEW"])
  expect(M.sortedSymbols(manual, quotes, "pct", true)).toEqual(["DN", "FL", "UP", "NEW"])
  expect(M.sortedSymbols(manual, quotes, "manual", true)).toEqual(manual)
  // A tie keeps the manual order, whichever way the sort runs.
  const tie = { FL2: { ...quotes.FL, symbol: "FL2" }, FL: quotes.FL }
  expect(M.sortedSymbols(["FL2", "FL"], tie, "pct")).toEqual(["FL2", "FL"])
  expect(M.sortedSymbols(["FL2", "FL"], tie, "pct", true)).toEqual(["FL2", "FL"])
  // Lumen is up 10% (+1.00), NVIDIA 2% (+3.60): Percent puts Lumen first,
  // and Amount puts NVIDIA first so the column on screen stays in order.
  const pair = { LUMA: q("LUMA", "Lumen", 10, 11), NVDA: q("NVDA", "NVIDIA", 180, 183.6) }
  expect(M.sortedSymbols(["LUMA", "NVDA"], pair, "pct")).toEqual(["LUMA", "NVDA"])
  expect(M.sortedSymbols(["LUMA", "NVDA"], pair, "pct", false, null, "abs")).toEqual(["NVDA", "LUMA"])
  expect(M.sortedSymbols(["LUMA", "NVDA"], pair, "pct", true, null, "abs")).toEqual(["LUMA", "NVDA"])
  // While an open's prices come in, the rows keep the order they opened in,
  // then move once; a row added or gone meanwhile ends the wait.
  const sorted = M.sortedSymbols(manual, quotes, "pct")
  expect(M.shownOrder(["DN", "FL", "UP", "NEW"], sorted)).toEqual(["DN", "FL", "UP", "NEW"])
  expect(M.shownOrder(null, sorted)).toEqual(sorted)
  expect(M.shownOrder(["DN", "FL", "UP"], sorted)).toEqual(sorted)
  expect(M.shownOrder(["DN", "FL", "UP", "OLD"], sorted)).toEqual(sorted)
})

// The keys a sheet or README label names, in one spelling: a capital as
// Shift and it, ⇧ as Shift, the sheet's "Del ⌫" as Delete and Backspace,
// and its "PgUp PgDn" as the README's "Page Up" and "Page Down".
const keyTokens = label => label.replace(/`/g, "").replace(/Page (Up|Down)/g, "Page$1").split(/\s+/)
  .filter(t => t !== "" && t !== "or")
  .map(t => ({ "Del": "Delete", "⌫": "Backspace", "PgUp": "PageUp", "PgDn": "PageDown", "Enter": "⏎" })[t] || t.replace(/^⇧/, "Shift+"))
  .map(t => /^[A-Z]$/.test(t) ? "Shift+" + t : t)
const sortedKeys = labels => labels.flatMap(keyTokens).sort()

// The keys harness proves each README key does what its row says, so a key
// on the sheet that the README lacks is unproven.
test("every key on the key sheet, and every key the README's prose says to press, is one the README's table documents", () => {
  const lines = readFileSync(join(root, "README.md"), "utf8").split("\n")
  const start = lines.indexOf("| Key | Does |")
  expect(start).toBeGreaterThan(0)
  const table = []
  for (let i = start + 2; lines[i] && lines[i][0] === "|"; i++) table.push(lines[i].split("|").map(c => c.trim()))
  const documented = sortedKeys(table.map(c => c[1]))
  const drawn = sortedKeys(M.sheet().groups.flatMap(g => g.rows.map(r => r.key)))
  expect(drawn.filter(k => !documented.includes(k))).toEqual([])
  // A key the README's prose tells you to press is one its table lists, as
  // the table spells it.
  const listed = new Set(table.flatMap(c => c[1].match(/`[^`]+`/g) || []))
  const pressed = lines.slice(0, start).concat(lines.slice(start + 2 + table.length)).join("\n")
    .match(/press (`[^`]+`(?: `[^`]+`)*)/gi).flatMap(m => m.match(/`[^`]+`/g))
  expect(pressed.length).toBeGreaterThan(3)
  expect(pressed.filter(k => !listed.has(k))).toEqual([])
})

test("a letter says its key and Shift, never its text's case, and no key says anything held with Ctrl or Alt", () => {
  const { typed } = load("KeyText.js")
  const SHIFT = 0x02000000, CTRL = 0x04000000, ALT = 0x08000000, META = 0x10000000, KEYPAD = 0x20000000
  // Caps Lock sends "O" with no Shift, and "o" with it.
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
  // Qt gives Alt+/ and Alt+[ their own text, and Ctrl+Shift+/ a "?".
  expect([typed({ key: 47, modifiers: ALT, text: "/" }), typed({ key: 91, modifiers: ALT, text: "[" }),
    typed({ key: 63, modifiers: CTRL | SHIFT, text: "?" })]).toEqual(["", "", ""])
  // AltGr, which some layouts type [ and ] with, may come as Qt's group switch.
  expect([91, 93].map(key => typed({ key, modifiers: 0x40000000, text: String.fromCharCode(key) }))).toEqual(["[", "]"])
})

test("a stock's day is asked for two days from its pre-market until its third bar, and past the bell until it trades, when Yahoo's day no longer holds the last session", () => {
  const stock = { symbol: "X", exchange: "NASDAQ", instrumentType: "EQUITY", crypto: false, points: [{ t: at("2026-10-23", "04:05"), p: 1 }] }
  const two = (q, date, clock) => M.twoDays(q, at(date, clock), calendars)
  // Friday 23 October: one day through the night, which still holds
  // Thursday; two from the pre-market's open, and past the bell until the
  // session trades; one after the post-market.
  expect(["03:59", "04:00", "06:22", "09:29", "09:30", "20:00"].map(c => two(stock, "2026-10-23", c)))
    .toEqual([false, true, true, true, true, false])
  // Once the session trades, two days on until its third five-minute bar,
  // while the chart holds Thursday, as abroad; a stock that trades less,
  // until an hour after the open.
  const usSession = { regular: { start: at("2026-10-23", "09:30"), end: at("2026-10-23", "16:00") } }
  const usTraded = (...clocks) => ({ ...stock, session: usSession, points: clocks.map(c => ({ t: at("2026-10-23", c), p: 1 })) })
  expect([two(usTraded("09:30", "09:35"), "2026-10-23", "09:40"), two(usTraded("09:30", "09:35", "09:40"), "2026-10-23", "09:45"),
    two(usTraded("09:30"), "2026-10-23", "10:29"), two(usTraded("09:30"), "2026-10-23", "10:30")]).toEqual([true, false, true, false])
  // A stock that hasn't traded since Thursday stays on two days past the
  // bell, so its chart keeps Thursday until it trades, to the post-market's
  // close.
  const quiet = { ...stock, points: [{ t: at("2026-10-22", "15:35"), p: 1 }] }
  expect(["09:30", "13:00", "19:59", "20:00"].map(c => two(quiet, "2026-10-23", c))).toEqual([true, true, true, false])
  // No session to wait for: a Saturday, Thanksgiving.
  expect([two(stock, "2026-10-24", "06:00"), two(stock, "2026-11-26", "06:00")]).toEqual([false, false])
  // An index's answer stays the last session's until its open. A coin's is
  // always two days, for its last 24 hours.
  expect(two({ ...stock, symbol: "^GSPC", exchange: "S&P", instrumentType: "INDEX" }, "2026-10-23", "06:00")).toBe(false)
  expect(two({ ...stock, symbol: "BTC-USD", exchange: "CRYPTO", instrumentType: "CRYPTOCURRENCY", crypto: true }, "2026-10-24", "03:00")).toBe(true)
  // London has no pre-market: two days from its open, Monday 26 October at
  // 08:00 GMT, 04:00 New York, until the quote holds a trade of the session,
  // which Yahoo sends a quarter of an hour late, and on until it has three
  // five-minute bars, while the chart holds Friday; a listing that trades
  // less, until an hour after the open.
  const london = { ...stock, symbol: "SHEL.L", exchange: "LSE", points: [{ t: at("2026-10-23", "11:30"), p: 1 }] }
  expect(["03:59", "04:00", "04:15", "12:30"].map(c => two(london, "2026-10-26", c))).toEqual([false, true, true, false])
  const session = { regular: { start: at("2026-10-26", "04:00"), end: at("2026-10-26", "12:30") } }
  const traded = (...clocks) => ({ ...london, session, points: clocks.map(c => ({ t: at("2026-10-26", c), p: 1 })) })
  expect([two(traded("04:00", "04:05"), "2026-10-26", "04:20"), two(traded("04:00", "04:05", "04:10"), "2026-10-26", "04:20"),
    two(traded("04:00"), "2026-10-26", "04:59"), two(traded("04:00"), "2026-10-26", "05:00")]).toEqual([true, false, true, false])
  // Yahoo's echo of London's close at 07:20, in a pre-market period Yahoo
  // gives it, is no bar of the session: two bars still hold Friday.
  const echoed = { ...traded("03:20", "04:00", "04:05"), session: { ...session, pre: { start: at("2026-10-26", "03:15"), end: at("2026-10-26", "04:00") } } }
  expect(two(echoed, "2026-10-26", "04:20")).toBe(true)
  // Sydney has no calendar: Yahoo's current period says when it opens.
  const sydney = { ...stock, symbol: "BHP.AX", exchange: "ASX", points: [], current: { regular: { start: at("2026-10-25", "19:00"), end: at("2026-10-26", "01:00") } } }
  expect(["18:59", "20:05"].map(c => two(sydney, "2026-10-25", c))).toEqual([false, true])
  // A listing not yet answered: its market and hour aren't known.
  expect(two(null, "2026-10-23", "12:00")).toBe(true)
})

test("a range left on show is asked again every 15 minutes of its session, every hour for daily bars, a failed refresh at the same pace, and once after the close for its last bars", () => {
  const close = at("2026-10-07", "16:00")
  const day = { session: { regular: { start: at("2026-10-07", "09:30"), end: close } } }
  const due = (range, entry, now, trading) => M.historyDue(range, entry, day, now, trading)
  const answered = t => ({ answeredAt: t, receivedAt: t })
  const three = at("2026-10-07", "15:00")
  // While New York trades: a week's 15-minute bars every 15 minutes, a
  // year's daily bars every hour.
  expect([due("1W", answered(three), three + 15 * 60 - 1, true), due("1W", answered(three), three + 15 * 60, true)]).toEqual([false, true])
  expect([due("1Y", answered(three), three + 60 * 60 - 1, true), due("1Y", answered(three), three + 60 * 60, true)]).toEqual([false, true])
  // A failed refresh counts from when it failed, not from the last good
  // answer, so it is tried again at the same pace.
  const failed = { answeredAt: three, receivedAt: three - 60 * 60 }
  expect([due("1W", failed, three + 15 * 60 - 1, true), due("1W", failed, three + 15 * 60, true)]).toEqual([false, true])
  // After the close: once while its last good answer came before the close,
  // a failed one included; then not again.
  const tenTo = at("2026-10-07", "15:50")
  expect(due("1W", answered(tenTo), at("2026-10-07", "16:05"), false)).toBe(true)
  expect(due("1W", { answeredAt: at("2026-10-07", "16:05"), receivedAt: tenTo }, at("2026-10-07", "16:20"), false)).toBe(true)
  expect(due("1W", answered(at("2026-10-07", "16:05")), at("2026-10-07", "19:00"), false)).toBe(false)
  // Before the session, nothing new: closed and not yet past its end.
  expect(due("1W", answered(at("2026-10-07", "08:00")), at("2026-10-07", "09:00"), false)).toBe(false)
})

test("an open surface asks Robinhood again every five minutes of a night, and once after it", () => {
  const due = (asked, now) => M.overnightDue(asked, now, calendars)
  expect(due(0, at("2026-10-02", "13:00"))).toBe(true)
  expect(due(at("2026-10-01", "22:56"), at("2026-10-01", "23:00"))).toBe(false)
  expect(due(at("2026-10-01", "22:55"), at("2026-10-01", "23:00"))).toBe(true)
  // The night's last bars are in ten minutes after 04:00.
  expect(due(at("2026-10-02", "03:58"), at("2026-10-02", "04:05"))).toBe(false)
  expect(due(at("2026-10-02", "03:58"), at("2026-10-02", "04:11"))).toBe(true)
  // Nothing new comes between then and the next night, nor at the weekend.
  expect(due(at("2026-10-02", "04:11"), at("2026-10-02", "19:59"))).toBe(false)
  expect(due(at("2026-10-02", "13:00"), at("2026-10-03", "12:00"))).toBe(false)
  expect(due(at("2026-10-03", "12:00"), at("2026-10-04", "20:05"))).toBe(true)
  // A failed answer is asked again five minutes on, whatever the hour, and
  // immediately once a new night opens if it failed before tonight started.
  const asked = at("2026-10-02", "04:11")
  expect(M.overnightDue(asked, at("2026-10-02", "04:15"), calendars, true)).toBe(false)
  expect(M.overnightDue(asked, at("2026-10-02", "04:16"), calendars, true)).toBe(true)
  expect(M.overnightDue(asked, at("2026-10-02", "08:00"), calendars, false)).toBe(false)
  expect(M.overnightDue(at("2026-10-01", "19:58"), at("2026-10-01", "20:00"), calendars, true)).toBe(true)
  // A failure from before tonight opened (19:58) never bleeds into 20:00.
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
  // A small list's first open at night, the pill's stock already in hand:
  // one day for all three, not a day and an hour.
  expect(M.overnightBatches(["AAPL", "MSFT", "SPY"], { AAPL: warm }, now))
    .toEqual([{ span: "day", symbols: ["MSFT", "SPY", "AAPL"] }])
  // A long list's first open: the pill's stock fills the last day's room.
  const long = names(115)
  expect(spans(M.overnightBatches(long, { S0: warm }, now))).toBe("day 25, day 25, day 25, day 25, day 15")
  // Its refreshes through the night: the last hour, two requests, not five.
  const inHand = Object.fromEntries(long.map(s => [s, warm]))
  expect(spans(M.overnightBatches(long, inHand, now))).toBe("hour 75, hour 40")
  // Three added to it meanwhile: their days, and the rest's hour.
  expect(spans(M.overnightBatches(long.concat(["N1", "N2", "N3"]), inHand, now))).toBe("day 3, hour 75, hour 40")
  // A stock Robinhood doesn't carry, answered with its placeholder, no slot
  // at all, among 14 in hand: the 14's hour, and a day of its own, never
  // the 14 drawn into a day; with a day going anyway, it rides in that.
  const fourteen = names(14)
  const uncarried = { ...Object.fromEntries(fourteen.map(s => [s, warm])), P: { status: "ok", bars: [], through: null } }
  expect(spans(M.overnightBatches(fourteen.concat(["P"]), uncarried, now))).toBe("day 1, hour 14")
  expect(spans(M.overnightBatches(["N1"].concat(fourteen, ["P"]), uncarried, now))).toBe("day 16")
})

test("the close the day's move counts from is named by the trading day before, across a weekend and a holiday", () => {
  // Tuesday 8 September 2026, after Labor Day: the close before is
  // Friday's, named by its weekday within the week and by its date beyond.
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
  // A move in money names its currency beside the percent, so it never
  // reads as one; London's pence as the listing's line names them.
  expect(lines(at("2026-09-08", "12:00"))).toEqual({ close: { label: "FRI CLOSE", time: "", price: "100.00", changeText: "", tone: "flat", stale: false },
    caption: { label: "TODAY", changeText: "+2.50 USD", tone: "up" }, move: "+2.50%" })
  expect(lines(at("2026-09-08", "12:00"), "abs")).toMatchObject({ caption: { label: "TODAY", changeText: "+2.50%", tone: "up" }, move: "+2.50 USD" })
  expect(M.heroLines({ ...quote, currency: "GBp" }, M.rowModel(quote, 0, "pct"), null, at("2026-09-08", "12:00"), null, calendars, "pct", false).caption.changeText)
    .toBe("+2.50 PENCE")
  // A week on, every line names the day by its date: SEP alone reads as the
  // month. The day's move, the close above a night's price, and the rows.
  expect(lines(at("2026-09-15", "12:00"))).toMatchObject({ close: { label: "4 SEP CLOSE" }, caption: { label: "8 SEP" } })
  const night = { t: at("2026-09-08", "20:30"), p: 103, phase: "overnight", base: 100, closed: true, dayStart: at("2026-09-08", "09:30") }
  expect(M.heroLines(quote, M.rowModel(quote, 0, "pct", night), null, at("2026-09-15", "12:00"), null, calendars, "pct", false).close.label).toBe("8 SEP CLOSE")
  // A scrub rests the line under the price, whose place the dashed line's
  // legend takes; the moment's move keeps its amount.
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
  // An unknown move is left out, with its day; the close it would count from stays.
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
  // Yahoo sometimes stamps a trade a few seconds past the end.
  const late = quote("09:30", "20:00")
  late.points[1].t += 5
  expect(M.newestPoint(M.chartGeometry(M.sessionDay(late))).x).toBe(1)
})

test("each trade says its own time across a change of clocks, the 1D's day keeps its hours across it, and the day marks an early close", () => {
  // Friday's first London trade was still Thursday in UTC. By Monday
  // Yahoo's current offset no longer includes the hour of summer time.
  const fridayStart = Date.parse("2026-10-22T23:00:00Z") / 1000
  const fx = { gmtoffset: 0, clocks: [{ start: fridayStart, until: fridayStart + DAY, offset: 3600 }],
    instrumentType: "CURRENCY", exchange: "FX", price: 1.07, marketTime: fridayStart, figuresDay: fridayStart, points: [] }
  expect(M.exchangeDay(fx, fridayStart)).toBe(M.exchangeDay(fx, fridayStart + 3600))
  const londonMonday = fridayStart + 3 * DAY + 3600
  expect(M.nextSession(fx, fridayStart, londonMonday, null)).toBe(true)
  expect(M.pastDayName(fx, fridayStart, M.exchangeDay(fx, londonMonday))).toBe("FRI")
  expect(M.dayNote({ ...fx, price: null, session: { regular: { start: fridayStart, end: fridayStart + DAY - 60 } } }, londonMonday)).toBe("No trades on Fri")
  // Summer time ends Sunday 1 November 2026. On Sunday night Yahoo's response
  // is still Friday's, in summer time; the night's trade is not.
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
  // Before the chart has its day, the trade's time is read on the
  // calendars all the same: Sunday night is in winter time, not in the
  // summer time of Friday's quote.
  expect(M.extendedStack(quote, sunday.latest, at("2026-11-01", "21:05"), null, "pct", calendars)).toMatchObject({ time: "21:00" })
  // Friday's only trade, at 19:55, sits on the right edge once the day
  // ends. Sunday night joins Friday at 20:00, skipping the 49 hours shut
  // across the change of clocks. Only Friday's close and the night's open
  // fall inside the chart.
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
  // At 01:30 the night is still joined to Friday, and so is Monday's
  // pre-market from its first trade at 04:00, until Monday's open: from
  // Friday's 09:30 to the newest slot, 04:00, ticked at Friday's
  // close, the night's open and midnight, the pre-market bright, dashed at
  // Friday's close from its bell, which the pre-market's move counts from.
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
  // Monday's first trade of the session alone, with Yahoo still on Friday,
  // joins Friday, held as it will be once Yahoo's answer turns; with its
  // third bar, the chart is Monday's, from 04:00 to its 16:00, the hours to
  // come empty. Robinhood's pre-market bar doesn't count: the chart draws
  // those only where Yahoo has none for a while.
  const bar = c => ({ t: at("2026-11-02", c), p: 101, s: "reg" })
  const first = chart([sundayTrade, late, premarket, bar("09:30")])
  expect([M.chartSpan(first).start, M.chartSpan(first).end, M.nightBell(first)])
    .toEqual([at("2026-10-30", "09:30"), at("2026-11-02", "09:30"), at("2026-10-30", "16:00")])
  const opened = chart([sundayTrade, late, premarket, bar("09:30"), bar("09:35"), bar("09:40")])
  expect(M.chartSpan(opened)).toMatchObject({ start: at("2026-11-02", "04:00"), end: at("2026-11-02", "16:00") })
  expect(opened.points.map(p => p.s)).toEqual(["pre", "reg", "reg", "reg"])
  // Once Yahoo's answer has turned, its own pre-market counts from 04:00:
  // three of its bars and the first of the session, and Monday shows from
  // the open; one, and Friday is held. Abroad only the session counts.
  const mondayPeriods = { pre: { start: at("2026-11-02", "04:00"), end: at("2026-11-02", "09:30") },
    regular: { start: at("2026-11-02", "09:30"), end: at("2026-11-02", "16:00") }, post: { start: at("2026-11-02", "16:00"), end: at("2026-11-02", "20:00") } }
  const turnedTo = clocks => ({ ...quote, session: mondayPeriods, next: null, points: clocks.map(c => ({ t: at("2026-11-02", c), p: 101 })),
    before: { session: quote.session, points: quote.points, base: 99, dayOpen: null, openSession: null, dayLow: null, dayHigh: null } })
  expect([M.heldDay(turnedTo(["04:00", "04:05", "04:10", "09:30"]), null, true), M.heldDay(turnedTo(["04:00", "09:30"]), null, true) !== null,
    M.heldDay(turnedTo(["04:00", "04:05", "04:10", "09:30"]), null, false) !== null]).toEqual([null, true, true])
  // The day after Thanksgiving closes at 13:00, and its tick says so, by
  // the clock between the 12:55 trade and the 15:00 one. Its after hours
  // end at 17:00, as Robinhood's hours for it say, and so does its chart,
  // from 09:30. Thanksgiving's 22:00 trade, before the open, still
  // counts in the day's low and high.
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
  // Wednesday before it runs from 09:30 to its own 20:00, no night
  // trading before the holiday; it stays on through Thanksgiving.
  // Thanksgiving's night joins it, the holiday taking no room, dashed at
  // Tuesday's close, and so does Friday's pre-market from its first trade
  // at 04:00, counting from Wednesday's close, where the line steps.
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
  // Yahoo stamps each at its first day's midnight by that day's offset (a
  // London week in summer time at 23:00 UTC the Sunday before, one in GMT
  // at 00:00), and sends the answer's offset as the day it is sent's.
  const stamp = iso => Date.parse(iso) / 1000
  const cases = [
    ["1wk", [3600, 0], ["2026-10-18T23:00:00Z", "2026-10-26T00:00:00Z"], ["WEEK OF 19 OCT", "WEEK OF 26 OCT"]],
    ["1wk", [-14400, -18000], ["2026-10-26T04:00:00Z", "2026-11-02T05:00:00Z"], ["WEEK OF 26 OCT", "WEEK OF 2 NOV"]],
    ["1mo", [3600, 0], ["2026-09-30T23:00:00Z", "2026-11-01T00:00:00Z"], ["OCT", "NOV"]],
    // Midnight of 1 November is still summer time in New York.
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
  // The live moment Yahoo appends keeps today's date, even at a whole hour
  // of a coin's day, where no clock changes: Saturday 31 October's 23:00
  // UTC is not the week of 1 November.
  const live = stamp("2026-10-31T23:00:00Z")
  const coin = { range: "5Y", interval: "1wk", gmtoffset: 0, liveAt: live,
    bars: [{ t: stamp("2026-10-26T00:00:00Z"), c: 100 }, { t: live, c: 101 }] }
  expect(coin.bars.map(bar => M.historyScrubForms(coin, bar)[1])).toEqual(["WEEK OF 26 OCT", "WEEK OF 31 OCT"])
})

test("a session's one bar says nothing until its day is over", () => {
  // An index's opening bar at the 09:30 bell, read from 09:33 on, is the
  // first of the day's bars, not its only one: "Traded only at 09:30" waits
  // for the close.
  const bell = at("2026-10-20", "09:30")
  const day = { symbol: "^GSPC", exchange: "S&P", instrumentType: "INDEX", gmtoffset: -14400,
    session: { pre: null, regular: { start: bell, end: at("2026-10-20", "16:00") }, post: null },
    points: [{ t: bell, p: 100 }] }
  expect(["09:33", "09:35", "15:59"].map(c => M.dayNote(day, at("2026-10-20", c), calendars))).toEqual(["", "", ""])
  expect(M.dayNote(day, at("2026-10-20", "16:00"), calendars)).toBe("Traded only at 09:30")
  // A reader on another clock is told the bar's zone.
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
  // Settled list dates schedule no overnightNext wakeup.
  expect(M.overnightNext({
    open: true, pill: true, now: t, calendars, featured: "AAPL", preview: "", previewShown: false, previewQuote: null,
    allSymbols: ["AAPL"], overnightSymbols: ["AAPL"], inSight: ["AAPL"], nights: {},
    listDates: { AAPL: { status: "ok", listDate: "1990-01-02", at: t } }, rawYahooHole: null
  })).toBe(0)
})

// What the service and the quote feed ask for, and when (Asks.js), on
// Wednesday 21 October: a US stock, whose pre-market, session and after
// hours are Yahoo's; London's, which closes at 11:30 in New York; a coin.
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
  // Both markets trading or not, no row is kept fresh for a surface no
  // screen shows.
  expect(M.watchedSymbols(all, "AAPL", false)).toEqual(["AAPL"])
  expect(M.watchedSymbols(all, "BTC-USD", false)).toEqual(["BTC-USD"])
  expect(M.watchedSymbols(all, "", false)).toEqual([])
  expect(M.watchedSymbols(all, "AAPL", true)).toEqual(all)
})

test("an open asks for the stock at the top, then the rows in sight from the top down, then the list, then the rest of All", () => {
  const library = ["A", "B", "C", "D", "E", "F", "G"]
  // The panel shows D and E, scrolled to the stock on show; the window
  // shows B.
  const sights = [{ surface: "panel", symbols: ["D", "E"] }, { surface: "window", symbols: ["B"] }]
  const order = M.readingOrder("E", sights, ["C", "B", "D", "E", "A"], library)
  expect(order).toEqual(["E", "D", "B", "C", "A", "F", "G"])
  // Asked together, the rows go in that order: those in sight lead the
  // first batch.
  const asked = Object.fromEntries(library.map(s => [s, 100]))
  expect(M.quoteRequests(library, asked, order, "E", ["E"], true))
    .toEqual([{ symbols: ["E"], spark: false }, { symbols: ["D", "B", "C", "A", "F", "G"], spark: true }])
})

test("a quote run takes every quote due within half a minute of one due, and names the second the next falls due", () => {
  const now = at(WED, "12:00")
  const calNow = M.calendarsAt(calendars, now)
  const quotes = { A: coin("A"), B: coin("B"), C: coin("C"), D: coin("D") }
  const due = (entries, asked = {}) => M.quotesDue(Object.keys(quotes), entries, asked, quotes, [], "", now, 60, calNow)
  // A is a minute old: B, due in 20 s, goes with it; C, due in 40 s, waits
  // and wakes the clock.
  expect(due({ A: answered(now - 60), B: answered(now - 40), C: answered(now - 20) })).toEqual({ due: ["A", "B"], next: now + 40 })
  // With none due, nothing goes early.
  expect(due({ A: answered(now - 50), B: answered(now - 40) })).toEqual({ due: [], next: now + 10 })
  // A failed answer is due on the same clock; one stamped ahead of the
  // clock, set back since, is due at once.
  expect(due({ A: { status: "failed", receivedAt: 0, answeredAt: now - 60 }, B: answered(now + 300) }).due).toEqual(["A", "B"])
  // A first answer, a quote kept from an earlier session, and one already
  // asked for are the feed's to ask.
  expect(due({ B: { status: "saved", receivedAt: now - 3600, answeredAt: 0 }, C: answered(now - 60) }, { C: now - 5 }))
    .toEqual({ due: [], next: 0 })
  // After hours an open surface's hero is asked on the interval, the rest
  // every 5 minutes.
  const late = at(WED, "17:00")
  const stocks = { AAPL: usStock("AAPL"), MSFT: usStock("MSFT") }
  expect(M.quotesDue(["AAPL", "MSFT"], { AAPL: answered(late - 60), MSFT: answered(late - 60) }, {}, stocks, ["AAPL"], "AAPL", late, 60,
    M.calendarsAt(calendars, late))).toEqual({ due: ["AAPL"], next: late + 240 })
  // Early-close half day (Black Friday 2026-11-27, regular closes 13:00, post 17:00):
  // memoized calendar lookups agree with Exchange hours across regular, early post,
  // and settled evening for multiple symbols sharing one calendar plus other markets.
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
  // Saturday 24 October at noon, the panel open. Each row's quote is the
  // day it was last answered.
  const SAT = at("2026-10-24", "12:00")
  const MON = "2026-10-26"
  const calNow = M.calendarsAt(calendars, SAT)
  const quotes = {
    // Answered at 20:30 on Friday, after the after-hours: waits for
    // Monday's pre-market.
    DONE: usStock("DONE", "2026-10-23"),
    // Answered at 19:00 on Friday, in the after-hours: its last price may
    // have moved since.
    LATE: usStock("LATE", "2026-10-23"),
    // Answered at 21:00 on Thursday, with the panel closed through Friday's
    // session: Friday traded since.
    THU: usStock("THU", "2026-10-22"),
    // The pill's, answered with DONE: kept on its 15 minutes.
    PILL: usStock("PILL", "2026-10-23"),
    // Answered after Friday's close in London, which has no pre-market:
    // waits for Monday's open, 03:00 in New York.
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
  // Monday at 04:00 the pre-market opens, and DONE is due.
  expect(M.quotesDue(["DONE"], entries, {}, quotes, [], "PILL", at(MON, "04:00"), 60, M.calendarsAt(calendars, at(MON, "04:00"))).due)
    .toEqual(["DONE"])
  // A failed answer is asked again on its cadence: it may answer next time.
  const failed = { DONE: { status: "failed", receivedAt: friday("20:30"), answeredAt: SAT - 900 } }
  expect(M.quotesDue(["DONE"], failed, {}, quotes, [], "PILL", SAT, 60, calNow).due).toEqual(["DONE"])
})

test("a refresh asks again only for quotes answered more than 10 s ago, and for Robinhood's trades only on charts it trades all day", () => {
  const now = at(WED, "12:00")
  const entries = { OLD: answered(now - 11), NEW: answered(now - 10), KEPT: { status: "saved", receivedAt: 1, answeredAt: 0 } }
  expect(M.refreshQuotes(["OLD", "NEW", "KEPT", "NONE"], entries, now)).toEqual(["OLD"])
  expect(M.refreshTrades(["AAPL", "SHEL.L"], ["AAPL"], now - 11, now)).toEqual(["AAPL"])
  expect(M.refreshTrades(["AAPL"], ["AAPL"], now - 10, now)).toEqual([])
  // Failed visible US rows are retried on r even inside the 10 s cooldown.
  expect(M.refreshTrades(["AAPL"], ["AAPL", "MSFT", "NVDA"], now - 5, now, ["MSFT", "NVDA", "SHEL.L"],
    { AAPL: { status: "ok" }, MSFT: { status: "failed" }, NVDA: { status: "ok" } })).toEqual(["MSFT"])
})

test("a quote run charts the featured stock's quote first and the other charted stocks next, then the rest in spark batches of 20 in the order asked", () => {
  const symbols = Array.from({ length: 23 }, (_, i) => "S" + i)
  // S22 was asked a second before the rest: the budget held it back.
  const asked = Object.fromEntries(symbols.map(s => [s, s === "S22" ? 99 : 100]))
  const slots = M.quoteRequests(symbols, asked, symbols, "S5", ["S9", "S5"], true)
  const batch = ["S22", "S0", "S1", "S2", "S3", "S4", "S6", "S7", "S8"].concat(symbols.slice(10, 21))
  // The one left over is one request either way, and a chart's has opens.
  expect(slots).toEqual([
    { symbols: ["S5"], spark: false }, { symbols: ["S9"], spark: false },
    { symbols: batch, spark: true }, { symbols: ["S21"], spark: false }
  ])
  // The featured stock's chart leads the other charts, wherever it stands in the list.
  expect(M.quoteRequests(symbols, asked, symbols, "S9", ["S5", "S9"], true)[0]).toEqual({ symbols: ["S9"], spark: false })
  // The preview's feed asks only charts.
  expect(M.quoteRequests(["P", "Q"], { P: 1, Q: 1 }, ["P", "Q"], "", [], false))
    .toEqual([{ symbols: ["P"], spark: false }, { symbols: ["Q"], spark: false }])
  // A coin, asked for two days, goes in a spark request of its own, alone
  // too, so the stocks' batch stays one day; asked before them, the budget
  // having held it, it goes first.
  expect(M.quoteRequests(["A", "BTC-USD", "B", "C"], { A: 1, "BTC-USD": 1, B: 1, C: 1 }, ["A", "BTC-USD", "B", "C"], "", [], true, { "BTC-USD": coin("BTC-USD") }))
    .toEqual([{ symbols: ["A", "B", "C"], spark: true }, { symbols: ["BTC-USD"], spark: true }])
  expect(M.quoteRequests(["A", "BTC-USD", "B", "C"], { A: 2, "BTC-USD": 1, B: 2, C: 2 }, ["A", "BTC-USD", "B", "C"], "", [], true, { "BTC-USD": coin("BTC-USD") }))
    .toEqual([{ symbols: ["BTC-USD"], spark: true }, { symbols: ["A", "B", "C"], spark: true }])
  const mixed = ["A", "GC=F", "B"]
  expect(M.quoteRequests(mixed, { A: 1, "GC=F": 1, B: 1 }, mixed, "", [], true, { "GC=F": { instrumentType: "FUTURE" } }))
    .toEqual([{ symbols: ["A", "B"], spark: true }, { symbols: ["GC=F"], spark: false }])
  // Each run asks its own kind, a first answer (none yet, or a quote kept
  // from an earlier session) or a refresh, never one waiting after a bad
  // answer or out on a run; a day waiting to be judged goes only when its
  // own refresh isn't asked anyway, and only for a stock a screen shows.
  const entries = { R: answered(1), C: answered(1), K: { status: "saved", receivedAt: 1, answeredAt: 0 } }
  const waiting = { N: 1, K: 1, R: 1, C: 1 }
  expect(M.runWaiting(["N", "K", "R", "C", "X"], waiting, entries, true, [])).toEqual(["N", "K"])
  expect(M.runWaiting(["N", "K", "R", "C", "X"], waiting, entries, false, ["C"])).toEqual(["R"])
  expect(M.runJudging(["R", "J", "H", "U"], waiting, ["H"], ["R", "J", "H"])).toEqual(["J"])
  // A charted stock whose quote came from spark, with no opens, is asked for its
  // chart, but not again at once after its chart failed.
  const sparked = { H: { closesOnly: true }, C: {} }
  expect(M.sparkCharted(["H", "C"], sparked, {}, false)).toEqual(["H"])
  expect(M.sparkCharted(["H"], sparked, { H: { status: "failed" } }, true)).toEqual([])
  expect(M.sparkCharted(["H"], sparked, { H: { status: "failed" } }, false)).toEqual(["H"])
})

test("a refresh for a quote no longer watched leaves the queue unless its run is out, and a first answer always stays", () => {
  const entries = { GONE: answered(1), OUT: answered(1), KEPT: answered(1) }
  expect(M.keptAsks({ NEW: 5, GONE: 5, OUT: 5, KEPT: 5 }, ["KEPT"], entries, ["OUT"])).toEqual({ NEW: 5, OUT: 5, KEPT: 5 })
})

test("a bad quote answer is tried three times in all, a missing symbol fails at once, and a refusal waits for its host", () => {
  const read = { quote: { symbol: "A" }, unjudged: false }
  expect(M.answerVerdict("ok", read, 2, false)).toBe("show")
  expect([0, 1, 2].map(tries => M.answerVerdict("bad", null, tries, false))).toEqual(["retry", "retry", "fail"])
  // A whole answer that doesn't read is a bad one; a spark answer without
  // the symbol, a missing one.
  expect(M.answerVerdict("ok", null, 0, false)).toBe("retry")
  expect([M.answerVerdict("missing", null, 0, false), M.answerVerdict("ok", "missing", 0, false)]).toEqual(["fail", "fail"])
  expect([M.answerVerdict("refused", null, 2, false), M.answerVerdict("none", null, 2, false)]).toEqual(["host", "host"])
  // A chart asked only to judge a day already shown changes nothing when
  // it brings no quote.
  expect([M.answerVerdict("bad", null, 0, true), M.answerVerdict("ok", read, 0, true)]).toEqual(["unchanged", "show"])
})

// A host's gate, with Yahoo's limits. Each pause is said at the middle of
// its ±20%, so its seconds read whole.
const yahoo = { capacity: 80, perMinute: 40, reserve: 10 }
const heard = (gate, kinds, now, retryAfter = 0, sentUnder = gate.pauses) => M.gateAfterAnswers(gate, kinds, retryAfter, sentUnder, now, 0.5)
const letThrough = (gate, count, now, bulk = true) => M.takenFromGate(gate, yahoo, count, bulk, now).granted

test("a host's budget gives a run of quotes all but its reserve, fills by the minute to its capacity, and says once how many it held back", () => {
  const run = M.takenFromGate(M.openGate(80), yahoo, 100, true, 1000)
  expect([run.granted, run.heldBack]).toEqual([70, 30])
  // The reserve is there for a history, a search or a P/E.
  const single = M.takenFromGate(run.gate, yahoo, 1, false, 1000)
  expect(single.granted).toBe(1)
  // Held back again, it says nothing more.
  const again = M.takenFromGate(single.gate, yahoo, 20, true, 1000)
  expect([again.granted, again.heldBack]).toEqual([0, 0])
  // Half a minute on 20 more have come, and however long it rests it holds 80.
  expect(letThrough(again.gate, 30, 1030, false)).toBe(29)
  expect(letThrough(again.gate, 200, 99999, false)).toBe(80)
  // A chart fetched ahead of a click waits unless half the budget is left.
  expect([M.gateHasSpare(M.openGate(80), yahoo), M.gateHasSpare(run.gate, yahoo)]).toEqual([true, false])
})

test("a host that gives no answer is left alone 2 s, doubling to a minute; then one request goes alone, and its answer reopens the host", () => {
  var gate = heard(M.openGate(80), ["none"], 1000).gate
  expect([gate.pause, gate.pausedUntil]).toEqual(["none", 1002])
  // Nothing goes while it lasts; then one alone, and no second beside it.
  expect(letThrough(gate, 5, 1001)).toBe(0)
  const lone = M.takenFromGate(gate, yahoo, 5, true, 1002)
  expect([lone.granted, letThrough(lone.gate, 5, 1003)]).toEqual([1, 0])
  // Any answer to it but a refusal reopens the host, and a whole run goes.
  const back = heard(lone.gate, ["missing"], 1003)
  expect([back.reopened, back.gate.pause, letThrough(back.gate, 5, 1003)]).toEqual([true, "", 5])
  // And the next silence is the first again.
  expect(heard(back.gate, ["none"], 1010).gate.pausedUntil).toBe(1012)
  // Unanswered again and again, the pauses double to a minute.
  const waits = []
  for (var i = 0; i < 6; i++) {
    gate = heard(M.takenFromGate(gate, yahoo, 1, false, gate.pausedUntil).gate, ["none"], gate.pausedUntil).gate
    waits.push(gate.pausedUntil - gate.filledAt)
  }
  expect(waits).toEqual([4, 8, 16, 32, 60, 60])
  // r ends such a pause now: the network may be back.
  expect(letThrough(M.gateRetriedNow(gate, gate.filledAt + 1), 5, gate.filledAt + 1)).toBe(1)
})

test("a host that refuses is left alone as long as it asks or up to a fifth longer, else a minute, doubling until it answers again, and never over 36 minutes; r doesn't hurry it", () => {
  const refused = (gate, now, retryAfter, spread = 0.5) => M.gateAfterAnswers(gate, ["ok", "refused"], retryAfter, gate.pauses, now, spread).gate
  const open = M.openGate(80)
  // Never sooner than it asks, and a fifth longer at most, so installs don't
  // all come back at once.
  expect([0, 1].map(spread => [120, 7 * 86400].map(asks => refused(open, 1000, asks, spread).pausedUntil - 1000))).toEqual([[120, 1800], [144, 2160]])
  // Each refusal of the lone request doubles the minute.
  const lone = gate => M.takenFromGate(gate, yahoo, 1, false, gate.pausedUntil).gate
  var gate = refused(open, 1000, 0)
  const waits = []
  for (var i = 0; i < 6; i++) {
    gate = refused(lone(gate), gate.pausedUntil, 0)
    waits.push(gate.pausedUntil - gate.filledAt)
  }
  expect(waits).toEqual([120, 240, 480, 960, 1800, 1800])
  // Its own minute, a fifth either way.
  expect([0, 1].map(spread => refused(open, 1000, 0, spread).pausedUntil - 1000)).toEqual([48, 72])
  // No answer between refusals pauses 2 s and keeps their count; only an
  // answer starts it again.
  const twice = refused(lone(refused(open, 1000, 0)), 1060, 0)
  const silent = heard(lone(twice), ["none"], twice.pausedUntil).gate
  expect(silent.pausedUntil - twice.pausedUntil).toBe(2)
  expect(refused(lone(silent), silent.pausedUntil, 0).pausedUntil - silent.pausedUntil).toBe(240)
  const answered = heard(lone(silent), ["ok"], silent.pausedUntil).gate
  expect(refused(answered, silent.pausedUntil + 10, 0).pausedUntil - silent.pausedUntil - 10).toBe(60)
  // The host asked for fewer requests: r leaves its pause alone.
  expect(M.gateRetriedNow(gate, gate.filledAt + 1)).toEqual(gate)
})

test("only the request sent alone after a pause speaks for the host: answers to a run sent before the pause neither reopen it nor lengthen it", () => {
  const open = M.openGate(80)
  const paused = heard(open, ["refused"], 1000).gate
  // The rest of the run that began the pause: an answer, a refusal, no answer.
  const late = kinds => heard(paused, kinds, 1001, 0, open.pauses)
  expect(late(["ok"])).toEqual({ gate: paused, reopened: false })
  expect(late(["refused"])).toEqual({ gate: paused, reopened: false })
  expect(late(["none"])).toEqual({ gate: paused, reopened: false })
  // With the lone request out, such an answer lets no second one through.
  const lone = M.takenFromGate(paused, yahoo, 1, false, paused.pausedUntil).gate
  expect(letThrough(heard(lone, ["ok"], paused.pausedUntil, 0, open.pauses).gate, 1, paused.pausedUntil)).toBe(0)
  // A refusal after no answer is the first refusal.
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
  // Nothing open by day: the pill's stock alone, once Yahoo has answered it
  // live or from a fresh cached quote; what Robinhood has answered for it is
  // enough, failed or not. Stale or unquoted saved entries still wait for Yahoo.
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
  // A check of its listing date that failed is asked again 5 minutes on,
  // with only the pill by day too; its trades that failed with it wait for
  // the night.
  const failedFirst = at => ({ listDates: { AAPL: M.listDateEntry(null, "AAPL", undefined, at) },
    nights: { AAPL: { status: "failed", bars: [], through: null, at } } })
  expect([asks({ now: noon, ...failedFirst(noon - 60) }), asks({ now: noon, ...failedFirst(noon - 5 * 60) })])
    .toEqual([null, { listDates: ["AAPL"], trades: [] }])
  // Nothing open while a night trades: the pill's stock alone, each 5
  // minutes, so its newest price stays current; All's rows wait for a
  // surface to open, asked or not.
  expect(asks({})).toEqual({ listDates: ["AAPL"], trades: ["AAPL"] })
  const pillAnsweredAgo = ago => ({ listDates: { AAPL: { status: "ok", listDate: null, at: now - 60 } },
    nights: { AAPL: { status: "ok", at: now - ago } } })
  expect(asks(pillAnsweredAgo(60))).toBe(null)
  expect(asks(pillAnsweredAgo(5 * 60))).toEqual({ listDates: [], trades: ["AAPL"] })
  // The pill on an index, answered live: with nothing open, by day or while
  // a night trades, Robinhood is never asked about it.
  const index = { featured: "^GSPC", quoteEntries: { "^GSPC": answered(now) } }
  expect([asks({ ...index, now: noon }), asks(index)]).toEqual([null, null])
  // A surface open: small visible-row batches go together with the stock on
  // show in one request; larger batches (>10) still send the waited chart
  // alone first; a row out of sight waits.
  expect(asks({ open: true, inSight: ["MSFT"] })).toEqual({ listDates: ["AAPL", "MSFT"], trades: ["AAPL", "MSFT"] })
  const many = Array.from({ length: 12 }, (_, i) => "S" + i)
  expect(asks({ open: true, featured: "S0", overnightSymbols: many, allSymbols: many, inSight: many.slice(1) }))
    .toEqual({ listDates: ["S0"], trades: ["S0"] })
  const pillAnswered = ago => ({ open: true, inSight: ["MSFT"], listDates: { AAPL: { status: "ok", listDate: null, at: now - 60 } }, nights: { AAPL: { status: "ok", at: now - ago } } })
  expect(asks(pillAnswered(60))).toEqual({ listDates: ["MSFT"], trades: ["MSFT"] })
  expect(asks({ ...pillAnswered(60), inSight: [] })).toBe(null)
  // Trades asked 3 minutes ago go with those due, within half of a night's
  // 5 minutes.
  expect(asks(pillAnswered(180)).trades).toEqual(["AAPL", "MSFT"])
  // A stock whose trades show no night trade is asked as often, since its
  // trades say whether it trades tonight.
  const quiet = { status: "ok", bars: [], through: now - 10 * 60, at: now - 5 * 60 }
  const listed = { AAPL: { status: "ok", listDate: null, at: now - 60 }, MSFT: { status: "ok", listDate: null, at: now - 60 } }
  expect(asks({ ...pillAnswered(60), listDates: listed, nights: { ...pillAnswered(60).nights, MSFT: quiet } })).toEqual({ listDates: [], trades: ["MSFT"] })
  // One Robinhood doesn't carry answers its placeholder, no slot at all: it
  // is asked again a day on, as its listing date is, and not with each of
  // the night's 5 minutes.
  const uncarried = ago => ({ ...pillAnswered(60), listDates: listed, nights: { ...pillAnswered(60).nights, MSFT: { status: "ok", bars: [], through: null, at: now - ago } } })
  expect([asks(uncarried(5 * 60)), asks(uncarried(DAY - 60)), asks(uncarried(DAY))]).toEqual([null, null, { listDates: [], trades: ["MSFT"] }])
  // A preview outside All on view, a US stock by search's result before its
  // quote, goes with a small visible batch and alone ahead of a large one;
  // off view, it waits.
  const nvda = { preview: "NVDA", previewShown: true, previewQuote: { symbol: "NVDA", exchange: "NASDAQ", instrumentType: "EQUITY" } }
  expect(asks({ ...pillAnswered(60), ...nvda })).toEqual({ listDates: ["MSFT", "NVDA"], trades: ["MSFT", "NVDA"] })
  expect(asks({ open: true, featured: "S0", overnightSymbols: many, allSymbols: many, inSight: many, ...nvda }))
    .toEqual({ listDates: ["NVDA"], trades: ["NVDA"] })
  expect(asks({ ...pillAnswered(60), ...nvda, previewShown: false })).toEqual({ listDates: ["MSFT"], trades: ["MSFT"] })
  // A preview already in All is asked as its row, in sight or not, not
  // first; Toronto's never.
  const inAll = { ...pillAnswered(60), ...nvda, allSymbols: [...base.allSymbols, "NVDA"], overnightSymbols: ["AAPL", "MSFT", "NVDA"] }
  expect(asks(inAll)).toEqual({ listDates: ["MSFT", "NVDA"], trades: ["MSFT", "NVDA"] })
  expect(asks({ ...inAll, inSight: [] })).toEqual({ listDates: ["NVDA"], trades: ["NVDA"] })
  const toronto = { preview: "SHOP.TO", previewShown: true, previewQuote: { symbol: "SHOP.TO", exchange: "TOR", instrumentType: "EQUITY" } }
  expect(asks({ ...pillAnswered(60), ...toronto })).toEqual({ listDates: ["MSFT"], trades: ["MSFT"] })
})

test("Robinhood's quote is asked each minute while a night trades, for the pill's stock with nothing open and the whole list on show with a surface open, skipping those whose trades show no night trade, and again whenever their trades are asked after it", () => {
  const now = at(WED, "21:00")
  // Trades with one at 20:55, tonight's; and trades with none tonight or
  // last night.
  const nightly = { status: "ok", bars: [{ t: now - 300, p: 10, s: "overnight" }], through: now - 300, at: now - 60 }
  const quiet = { status: "ok", bars: [{ t: now - 3600, p: 10, s: "post" }], through: now - 300, at: now - 60 }
  const base = {
    open: false, pill: true, featured: "AAPL", overnightSymbols: ["AAPL", "MSFT", "NVDA"], listSymbols: ["AAPL", "MSFT", "NVDA", "SHEL.L"],
    allSymbols: ["AAPL", "MSFT", "NVDA", "SHEL.L"], inSight: [],
    preview: "", previewShown: false, previewQuote: null, nights: { AAPL: nightly, MSFT: nightly, NVDA: nightly }, lastTrades: {}, interval: 60, now, calendars
  }
  const asks = (changes, alongside = []) => M.lastTradeAsks({ ...base, ...changes }, alongside)
  const askedAgo = (ago, symbols = ["AAPL"]) => Object.fromEntries(symbols.map(s => [s, { status: "ok", trade: null, at: now - ago }]))
  // Nothing open: the pill's stock alone, each minute, never off-screen rows;
  // with no pill, nothing.
  expect([asks({}), asks({ lastTrades: askedAgo(30) }), asks({ lastTrades: askedAgo(60) }), asks({ pill: false })]).toEqual([["AAPL"], [], ["AAPL"], []])
  // The clock wakes when it falls due, not at the next whole minute: asked
  // at 20:59:05, at 21:00:05; every 30 s where that is the setting.
  expect([M.lastTradeNext({ ...base, lastTrades: askedAgo(55) }), M.lastTradeNext({ ...base, lastTrades: askedAgo(10), interval: 30 }), M.lastTradeNext(base)])
    .toEqual([now + 5, now + 20, 0])
  // By day, and on a Saturday night, nothing.
  expect([asks({ now: at(WED, "14:00") }), asks({ now: at("2026-10-24", "21:00") })]).toEqual([[], []])
  // A surface open: the whole list on show (even rows out of sight with no
  // trades fetched yet), skipping any whose trades already show no night
  // trade. Unasked list symbols go at once even if the featured stock was
  // just asked; once all are asked, due symbols bring those within half an
  // interval.
  const open = { open: true, inSight: ["AAPL"] }
  expect(asks(open)).toEqual(["AAPL", "MSFT", "NVDA"])
  expect(asks({ ...open, nights: { AAPL: nightly, MSFT: quiet } })).toEqual(["AAPL", "NVDA"])
  expect(asks({ ...open, listSymbols: ["AAPL", "MSFT"] })).toEqual(["AAPL", "MSFT"])
  expect(asks({ ...open, lastTrades: askedAgo(10) })).toEqual(["MSFT", "NVDA"])
  expect(asks({ ...open, lastTrades: { ...askedAgo(60), ...askedAgo(30, ["MSFT"]), ...askedAgo(10, ["NVDA"]) } })).toEqual(["AAPL", "MSFT"])
  expect(asks({ ...open, lastTrades: { ...askedAgo(60), ...askedAgo(10, ["MSFT"]) } })).toEqual(["AAPL", "NVDA"])
  // A quote asked before its trades can't say whether its trade is newer
  // than their last bar, so it goes again with trades asked now, and once
  // trades asked since are in, though not a minute old.
  const asked = askedAgo(10, ["AAPL", "MSFT", "NVDA"])
  expect(asks({ ...open, lastTrades: asked }, ["NVDA"])).toEqual(["NVDA"])
  expect(asks({ ...open, lastTrades: asked, nights: { AAPL: nightly, MSFT: { ...nightly, at: now - 5 }, NVDA: { ...nightly, at: now - 10 } } }))
    .toEqual(["MSFT"])
})

test("a refresh's chart is owed until a new answer replaces the one it had, then a chart with no answer is asked, and the day asks none", () => {
  // The window previews NVDA while the panel shows AAPL; the window alone
  // charts only its preview, once it rests.
  const charts = M.chartsOnShow(["popup", "window"], "AAPL", "NVDA", "window", true)
  expect(charts).toEqual(["AAPL", "NVDA"])
  expect(M.chartsOnShow(["window"], "AAPL", "NVDA", "window", true)).toEqual(["NVDA"])
  expect(M.chartsOnShow(["window"], "AAPL", "NVDA", "window", false)).toEqual([])
  expect(M.chartsOnShow([], "AAPL", "", null, false)).toEqual([])
  expect(M.historyCharts(charts, "1D")).toEqual([])
  const both = { "AAPL|1W": { status: "ok", history: {}, answeredAt: 0 }, "NVDA|1W": { status: "ok", history: {}, answeredAt: 0 } }
  expect(M.nextHistory(charts, "1W", both, {})).toBe(null)
  expect(M.nextHistory(charts, "1W", { "AAPL|1W": both["AAPL|1W"] }, {})).toEqual({ symbol: "NVDA", force: false })
  // A failed answer is an answer: only a refresh asks for it again.
  expect(M.nextHistory(charts, "1W", { "AAPL|1W": { status: "failed" }, "NVDA|1W": both["NVDA|1W"] }, {})).toBe(null)
  // A refresh owes both, fetched fresh in turn; a failed answer settles one
  // as a good one does.
  const owing = M.historyOwing(charts, "1W", both, 60)
  expect(M.nextHistory(charts, "1W", both, owing)).toEqual({ symbol: "AAPL", force: true })
  expect(M.nextHistory(charts, "1W", { ...both, "AAPL|1W": { status: "failed" } }, owing)).toEqual({ symbol: "NVDA", force: true })
  // A second refresh owes nothing for a chart answered under 10 s ago.
  expect(M.historyOwing(charts, "1W", { ...both, "AAPL|1W": { ...both["AAPL|1W"], answeredAt: 55 } }, 60)).toEqual({ "NVDA|1W": both["NVDA|1W"] })
  // Left on show, the first hero whose range has grown old is asked again,
  // by the preview's quote where only it has one.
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
  // One answered or missed ahead on this range is not asked again on it.
  expect(M.aheadCharts(["A", "B", "C"], "1W", { "A|1W": {} }, { "B|1W": true })).toEqual(["C"])
  expect(M.aheadCharts(["A"], "1M", { "A|1W": {} }, {})).toEqual(["A"])
})

test("a range's chart answered under a quarter hour ago is shown as is, stays fresh while its market stays closed, and the 40 charts held let the oldest or least recently used go first, never one in use", () => {
  const now = 100000
  const fresh = (status, receivedAt) => M.historyFresh({ status, receivedAt }, now)
  expect([fresh("ok", now - 899), fresh("ok", now - 900), fresh("failed", now - 10), M.historyFresh(null, now)]).toEqual([true, false, false, false])
  // Closed market: answered once settled (15 min after regular close) stays
  // fresh past 15 min; answered right after close re-checks once; trading
  // expires at 15 min.
  const q = { session: { regular: { start: now - 30000, end: now - 3600 } } }
  expect(M.historyFresh({ status: "ok", receivedAt: now - 2700 }, now, q, "1Y", false)).toBe(true)
  expect(M.historyFresh({ status: "ok", receivedAt: now - 3540 }, now, q, "1Y", false)).toBe(false)
  expect(M.historyFresh({ status: "ok", receivedAt: now - 2700 }, now, q, "1Y", true)).toBe(false)
  // Forty held, oldest first; a forty-first lands.
  const held = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`S${i}|1M`, { status: "ok", receivedAt: i }]))
  const landed = M.historiesKept(held, { "NEW|1M": { status: "ok", history: [], receivedAt: 50 } }, [], 40)
  expect([Object.keys(landed).length, "S0|1M" in landed, "S1|1M" in landed, landed["NEW|1M"].receivedAt]).toEqual([40, false, true, 50])
  // With LRU touch stamps, a recently read oldest entry stays while the least
  // recently used entry goes.
  const usedAt = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`S${i}|1M`, i + 1]))
  usedAt["S0|1M"] = 100
  const lru = M.historiesKept(held, { "NEW|1M": { status: "ok", history: [], receivedAt: 50 } }, [], 40, usedAt)
  expect(["S0|1M" in lru, "S1|1M" in lru]).toEqual([true, false])
  // The oldest is on show: the next oldest goes in its place.
  const shown = M.historiesKept(held, { "NEW|1M": { status: "ok" } }, ["S0|1M"], 40)
  expect(["S0|1M" in shown, "S1|1M" in shown]).toEqual([true, false])
  // A chart answered again keeps what the new answer doesn't say.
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

test("cookie and crumb parsing keep only valid HTTP headers and safe tokens", () => {
  const fc = "HTTP/2 404 \r\ndate: Thu, 10 Dec 2026 18:00:00 GMT\r\nset-cookie: A3=d=AQABBKT0_a-b&S=1; Expires=Fri, 10 Dec 2027 18:00:00 GMT; Path=/; Secure; HttpOnly\r\n\r\n<!doctype html>Set-Cookie: EVIL=body"
  expect(M.parseCookie(fc)).toBe("A3=d=AQABBKT0_a-b&S=1")
  // Multiple Set-Cookie headers combine; duplicate names keep the latest; body headers are ignored.
  const multi = "HTTP/1.1 200 OK\nSet-Cookie: A3=old; Path=/\nSet-Cookie: B=two\nSet-Cookie: A3=new; Secure\n\nSet-Cookie: BODY=nope\n"
  expect(M.parseCookie(multi)).toBe("A3=new; B=two")
  // Non-HTTP text, empty deletions, quotes, backslashes, spaces, and control chars are rejected.
  expect(M.parseCookie("set-cookie: A3=no-status-line\r\n\r\n")).toBe("")
  expect(M.parseCookie("HTTP/2 404\r\nset-cookie: A3=; Max-Age=0\r\n\r\n")).toBe("")
  expect(M.parseCookie('HTTP/2 404\r\nset-cookie: A3=a"b; Path=/\r\n\r\n')).toBe("")
  expect(M.parseCookie("HTTP/2 404\r\nset-cookie: A3=a\\b; Path=/\r\n\r\n")).toBe("")
  expect(M.parseCookie("HTTP/2 404\r\nset-cookie: A3=a b; Path=/\r\n\r\n")).toBe("")
  expect(M.parseCookie("HTTP/2 404\r\nset-cookie: A3=a\x00b; Path=/\r\n\r\n")).toBe("")
  expect(M.parseCookie("HTTP/2 404\r\n" + "x-pad: " + "a".repeat(17000) + "\r\nset-cookie: A3=ok\r\n\r\n")).toBe("")
  // Crumb parsing trims valid tokens and rejects errors, JSON, HTML, and curl metacharacters.
  expect([M.parseCrumb("98CA7ksr9d5\n"), M.parseCrumb("ab/CD.1-2_3+4=")]).toEqual(["98CA7ksr9d5", "ab/CD.1-2_3+4="])
  for (const bad of ["", "   ", "Too Many Requests", '{"finance":{"error":"Unauthorized"}}', "<html>401</html>", 'a"b', "a\\b", "a\nb", "a".repeat(129)])
    expect(M.parseCrumb(bad), bad).toBe("")
})

test("the 52-week prices agree with the year chart at a half-cent", () => {
  const q = { symbol: "FIG", price: 20, priceDigits: 2, fiftyTwoWeekLow: 13.855, fiftyTwoWeekHigh: 23.855 }
  const ends = { low: { t: 100, p: 13.8549995 }, high: { t: 200, p: 23.8549995 } }
  for (const range of [M.yearLine(q).range, M.yearLine(q, null, ends).range])
    expect(range).toMatchObject({ lowText: "13.86", highText: "23.86" })
  const year = M.parseHistory(historyBody({}), "1Y")
  expect(M.rangeMarks(year, ends, q)).toMatchObject({ low: { price: "13.86" }, high: { price: "23.86" } })
})

test("sub-unit currencies show their whole code on Mkt cap and accurate P/E", () => {
  const equity = (symbol, currency, price) => ({
    symbol, instrumentType: "EQUITY", exchange: "TEST", currency, price, marketTime: 1796900000, points: [], session: {}
  })
  const factMap = line => Object.fromEntries(line.facts.map(f => [f.label, f]))
  // GBp -> GBP, ZAc -> ZAR, ILA/ILa -> ILS, KWF -> KWD.
  for (const [sub, whole] of [["GBp", "GBP"], ["ZAc", "ZAR"], ["ILA", "ILS"], ["ILa", "ILS"], ["KWF", "KWD"]]) {
    expect(M.wholeCurrency(sub)).toBe(whole)
  }
  // Trailing P/E anchored at regularMarketPrice scales cleanly in sub-units (never off by 100x or 1000x).
  const shelParsed = M.parseFundamentals({ quoteResponse: { result: [{
    symbol: "SHEL.L", quoteType: "EQUITY", currency: "GBp", regularMarketPrice: 3778, marketCap: 212229849088, trailingPE: 8.786046, epsTrailingTwelveMonths: 4.3
  }] } }, "SHEL.L")
  expect(factMap(M.yearLine(equity("SHEL.L", "GBp", 3778), shelParsed))["MKT CAP"].value).toBe("GBP 212.2B")
  expect(factMap(M.yearLine(equity("SHEL.L", "GBp", 3778), shelParsed))["P/E"].value).toBe("8.8")
  expect(factMap(M.yearLine(equity("SHEL.L", "GBp", 4000), shelParsed))["P/E"].value).toBe("9.3")
  for (const [sym, sub, whole, price, pe, wantPe] of [
    ["SBK.JO", "ZAc", "ZAR", 28549, 9.068933, "9.1"],
    ["LUMI.TA", "ILA", "ILS", 7389, 10.4217205, "10.4"],
    ["TEVA.TA", "ILa", "ILS", 12620, 94.887215, "94.9"],
    ["NBK.KW", "KWF", "KWD", 902, 15.033334, "15.0"]
  ]) {
    const parsed = M.parseFundamentals({ quoteResponse: { result: [{
      symbol: sym, quoteType: "EQUITY", currency: sub, regularMarketPrice: price, marketCap: 100e9, trailingPE: pe
    }] } }, sym)
    const facts = factMap(M.yearLine(equity(sym, sub, price), parsed))
    expect([sym, facts["MKT CAP"].value, facts["P/E"].value]).toEqual([sym, whole + " 100.0B", wantPe])
  }
  // Unprofitable equity (EPS <= 0) keeps Mkt cap and leaves P/E out, even if trailingPE were present.
  const loss = M.parseFundamentals({ quoteResponse: { result: [{
    symbol: "OKLO", quoteType: "EQUITY", currency: "USD", regularMarketPrice: 18.4, marketCap: 3.6e9, epsTrailingTwelveMonths: -0.96, trailingPE: 99,
    revenue: 3071000, financialCurrency: "USD"
  }] } }, "OKLO")
  expect([loss.cap.value, loss.pe, loss.sales]).toEqual([3.6e9, null, { value: 3071000, currency: "USD" }])
  expect(factMap(M.yearLine(equity("OKLO", "USD", 18.4), loss))["P/S"]).toEqual({ label: "P/S", value: "1,172" })
  // Sub-unit same-currency loss-maker (GBp/GBP) shows P/S; cross-currency (USD/CNY) or non-positive revenue stays blank.
  const ocdo = M.parseFundamentals({ quoteResponse: { result: [{
    symbol: "OCDO.L", quoteType: "EQUITY", currency: "GBp", regularMarketPrice: 296, marketCap: 2479997696, epsTrailingTwelveMonths: -0.3,
    revenue: 1744700030, financialCurrency: "GBP"
  }] } }, "OCDO.L")
  expect(factMap(M.yearLine(equity("OCDO.L", "GBp", 296), ocdo))["P/S"].value).toBe("1.4")
  // Without a matching price unit, 2.96 pounds could be mistaken for 2.96 pence.
  for (const currency of ["GBP", ""]) {
    const facts = factMap(M.yearLine(equity("OCDO.L", currency, 2.96), ocdo))
    expect(facts["P/S"]).toBeUndefined()
    expect(facts["P/E"].value).toBe("")
    expect(facts["MKT CAP"].value).toBe("")
  }
  expect(factMap(M.yearLine(equity("SHEL.L", "", 37.78), shelParsed))["P/E"].value).toBe("")
  const crossLoss = M.parseFundamentals({ quoteResponse: { result: [{
    symbol: "NIO", quoteType: "EQUITY", currency: "USD", regularMarketPrice: 2.48, marketCap: 6.21e9, epsTrailingTwelveMonths: -0.05,
    revenue: 1.26e11, financialCurrency: "CNY"
  }] } }, "NIO")
  expect(crossLoss.sales).toBeNull()
  expect(factMap(M.yearLine(equity("NIO", "USD", 2.48), crossLoss))["P/E"].value).toBe("")
  const zeroRev = M.parseFundamentals({ quoteResponse: { result: [{
    symbol: "QS", quoteType: "EQUITY", currency: "USD", regularMarketPrice: 2.75, marketCap: 1.71e9, epsTrailingTwelveMonths: -0.61,
    revenue: 0, financialCurrency: "USD"
  }] } }, "QS")
  expect(zeroRev.sales).toBeNull()
  // P/S formatting: two decimals below 1 (with boundary at 0.995), one from 1 under 99.95, grouped whole above.
  expect([M.psText(0.03), M.psText(0.7539), M.psText(0.994), M.psText(0.996), M.psText(12.0689), M.psText(99.94), M.psText(99.96), M.psText(1170.08)])
    .toEqual(["0.03", "0.75", "0.99", "1.0", "12.1", "99.9", "100", "1,170"])
  // Profitable equity with same-currency revenue still shows P/E, never P/S.
  const prof = M.parseFundamentals({ quoteResponse: { result: [{
    symbol: "AAPL", quoteType: "EQUITY", currency: "USD", regularMarketPrice: 341.43, marketCap: 4.96e12, epsTrailingTwelveMonths: 8.93, trailingPE: 38.234,
    revenue: 4.78e11, financialCurrency: "USD"
  }] } }, "AAPL")
  expect(factMap(M.yearLine(equity("AAPL", "USD", 341.43), prof))["P/E"].value).toBe("38.2")
  expect(factMap(M.yearLine(equity("AAPL", "USD", 341.43), prof))["P/S"]).toBeUndefined()
  // Unit-currency mismatch between quote and fundamentals (e.g. GBp vs GBP) refuses to scale by 100x.
  expect(factMap(M.yearLine(equity("SHEL.L", "GBP", 37.78), shelParsed))["MKT CAP"].value).toBe("")
  expect(factMap(M.yearLine(equity("SHEL.L", "GBP", 37.78), shelParsed))["P/E"].value).toBe("")
  // Empty 200 OK or stripped equity payload (including revenue alone without cap or P/E) returns null so cached figures are never overwritten.
  expect(M.parseFundamentals({ quoteResponse: { result: [], error: null } }, "AAPL")).toBeNull()
  expect(M.parseFundamentals({ quoteResponse: { result: [{ symbol: "AAPL", quoteType: "EQUITY", currency: "USD", regularMarketPrice: 343, revenue: 1e9, financialCurrency: "USD" }], error: null } }, "AAPL")).toBeNull()
  // ETF / crypto / index return null even if Yahoo sends trailingPE or marketCap.
  expect(M.parseFundamentals({ quoteResponse: { result: [{ symbol: "SPY", quoteType: "ETF", currency: "USD", regularMarketPrice: 706, trailingPE: 21.4, epsTrailingTwelveMonths: 32.9 }] } }, "SPY")).toBeNull()
  expect(M.parseFundamentals({ quoteResponse: { result: [{ symbol: "BTC-USD", quoteType: "CRYPTOCURRENCY", currency: "USD", regularMarketPrice: 47000, marketCap: 950e9 }] } }, "BTC-USD")).toBeNull()
})

test("the caps and P/Es wanted are the charted stocks', the featured one first, each once its quote is in, and only an equity's", () => {
  const quotes = { MSFT: { ...usStock("MSFT"), currency: "USD" }, "BTC-USD": coin("BTC-USD") }
  const preview = { "SHOP.TO": { ...usStock("SHOP.TO"), exchange: "TOR", currency: "CAD" } }
  // SHOP.TO, search's preview, before its quote and after.
  expect(M.fundamentalsWanted(["MSFT", "SHOP.TO"], quotes, {})).toEqual(["MSFT"])
  expect(M.fundamentalsWanted(["MSFT", "SHOP.TO"], quotes, preview)).toEqual(["MSFT", "SHOP.TO"])
  expect(M.fundamentalsWanted(["MSFT", "MSFT"], quotes, {})).toEqual(["MSFT"])
  expect(M.fundamentalsWanted(["BTC-USD"], quotes, {})).toEqual([])
  expect(M.fundamentalsWanted([], quotes, preview)).toEqual([])
})

test("the clock steps just past each minute whether open or closed, sooner for a quote due, a Robinhood ask, a pause ending or a refresh turning overdue", () => {
  const now = at(WED, "12:00")
  const ms = now * 1000 + 250
  expect(M.clockWait(true, ms, now, [])).toBe(59755)
  expect(M.clockWait(false, ms, now, [])).toBe(59755)
  // Only a deadline after the service's second and before the next minute
  // counts; one the wall clock has passed already is at once.
  expect(M.clockWait(true, ms, now, [now + 20, now - 5, now + 600, 0])).toBe(19755)
  expect(M.clockWait(false, ms, now, [now + 20, now - 5, now + 600, 0])).toBe(19755)
  expect(M.clockWait(false, ms, now - 3, [now - 1])).toBe(5)
  // The pill's and panel's "!" comes as the first refresh owed turns
  // overdue, not at the next minute; one overdue already wakes nothing.
  const overdue = owed => M.clockWait(false, ms, now, [M.overdueAt(owed, now)])
  expect(overdue({ AAPL: now - 60, MSFT: now - 30 })).toBe(29755)
  expect(overdue({ AAPL: now - 100 })).toBe(59755)
  expect(overdue({})).toBe(59755)
  // Robinhood's overnight bars and failed retries schedule their exact second
  // so an open surface without a 1 Hz clock still re-asks on time.
  const nightNow = at(WED, "22:00") + 17
  const nextOver = M.overnightNext({
    open: true, pill: true, featured: "AAPL", overnightSymbols: ["AAPL", "MSFT"],
    allSymbols: ["AAPL", "MSFT"], inSight: ["AAPL", "MSFT"], preview: "", previewShown: false,
    previewQuote: null, listDates: {}, nights: { AAPL: { status: "ok", at: nightNow - 280, through: nightNow - 280, bars: [] } },
    rawYahooHole: null, now: nightNow, calendars
  })
  expect(nextOver).toBe(nightNow + 20)
})

test("community themes that one hue, a faint colour, or a tinted light ground would trip", () => {
  // Palettes from Omarchy's community themes, as the shell resolves them:
  // the green, the red (the shell's urgent), and the surface's ground.
  const colour = c => typeof c === "string" ? M.hexColor(c) : c
  // Green and red judged by their channels, not by the code's own hexes,
  // which a retune may change.
  const greenAndRed = pair => {
    const [up, down] = [colour(pair.up), colour(pair.down)]
    expect([up.g >= 1.25 * Math.max(up.r, up.b), down.r >= 1.25 * Math.max(down.g, down.b)]).toEqual([true, true])
  }
  const cases = [
    { name: "Clear light", green: "#008000", red: "#b00000", ground: "#ffffff", want: "theme" },
    // One hue, or a grey, that a gap in a and b alone takes for a pair.
    { name: "CpUnk", link: "https://github.com/stannorbvb-cmd/cpunk", green: "#D1D2D1", red: "#f82a2a", ground: "#040303", want: "dark" },
    { name: "Mars", link: "https://github.com/steve-lohmeyer/omarchy-mars-theme", green: "#7b534e", red: "#e07b5f", ground: "#000000", want: "dark" },
    { name: "Sakura", link: "https://github.com/bjarneo/omarchy-sakura-theme", green: "#f29b9a", red: "#e85f6f", ground: "#0d0509", want: "dark" },
    // Two vivid neighbours, orange and red, are a pair by hue and keep it.
    { name: "Waveform Dark", link: "https://github.com/hipsterusername/omarchy-waveform-dark-theme", green: "#ff6600", red: "#ff3333", ground: "#0a0a0a", want: "theme" },
    // A pair whose fainter colour is under 3:1: a dark red on a dark ground,
    // a mid green on a light one.
    { name: "Naysayer", link: "https://github.com/brianblakely/omarchy-naysayer-theme", green: "#90ee90", red: "#800000", ground: "#072626", want: "dark" },
    { name: "Solarized Light", link: "https://github.com/dfrico/omarchy-solarized-light-theme", green: "#859900", red: "#dc322f", ground: "#fdf6e3", want: "light" },
    // Tinted light grounds, where GitHub's light text colours fall under
    // 4.5:1 (4.04:1 and 3.48:1).
    { name: "Gruvbox Light", link: "https://github.com/Kushal0924/omarchy-gruvbox-light-theme", green: "#98971a", red: "#cc241d", ground: "#f2e5bc", want: "light" },
    { name: "Map Quest", link: "https://github.com/ItsABigIgloo/omarchy-mapquest-theme", green: "#3a443d", red: "#4f351e", ground: "#ecd3a1", want: "light" }
  ]
  for (const c of cases) {
    const [red, ground] = [M.hexColor(c.red), M.hexColor(c.ground)]
    const got = M.trend(c.green, red, ground)
    if (c.want === "theme") expect([c.name, got]).toEqual([c.name, { up: c.green, down: red }])
    else greenAndRed(got)
    // Stonks' own reads at 4.5:1 on a light ground and 6:1 on a dark one,
    // where a colour at 4.5:1 is dark enough to look muddy.
    const floor = { theme: 3, light: 4.5, dark: 6 }[c.want]
    expect([c.name, M.paired(M.hexOf(colour(got.up)), colour(got.down))]).toEqual([c.name, true])
    expect([c.name, M.contrast(colour(got.up), ground) >= floor, M.contrast(colour(got.down), ground) >= floor]).toEqual([c.name, true, true])
  }
  // The floor is each surface's own: Ferrari F1's red bar takes Stonks'
  // pair, where the theme's red is at 1.66:1, while its dark panel keeps the
  // theme's (https://github.com/hueilost/omarchy-theme-ferrari-f1).
  const red = M.hexColor("#ff2800")
  greenAndRed(M.trend("#3ddc84", red, M.hexColor("#c40000")))
  expect(M.trend("#3ddc84", red, M.hexColor("#0d0d0f"))).toEqual({ up: "#3ddc84", down: red })
  // A light bar under a dark panel takes the other pair: White's on black.
  greenAndRed(M.trend("#3a3a3a", M.hexColor("#2a2a2a"), M.hexColor("#000000")))
  // On a mid-grey ground no green reads at 4.5:1, and the darkest rounds to
  // black, which reads but says nothing: there, up is a green at the 3:1
  // floor.
  const mid = M.hexColor("#808080"), greyPair = M.trend("#777777", M.hexColor("#555555"), mid)
  greenAndRed(greyPair)
  const chroma = c => Math.hypot(M.oklab(c).a, M.oklab(c).b)
  expect([greyPair.up, chroma(colour(greyPair.up)) >= 0.07, M.contrast(colour(greyPair.up), mid) >= 3]).toEqual([greyPair.up, true, true])
  // On a #bb0022 bar a light green reads at 6:1 only within 0.003 of
  // lightness, which a search in steps passes over for the 3:1 floor.
  const bar = M.hexColor("#bb0022"), barPair = M.trend("#777777", M.hexColor("#555555"), bar)
  expect([M.contrast(colour(barPair.up), bar) >= 6, chroma(colour(barPair.up)) >= 0.063]).toEqual([true, true])
  // On a dark grey, a light red reads at 6:1 only in a narrow band of
  // lightness, which a coarse search passes over for the 3:1 floor.
  for (const grey of ["#454545", "#484848"]) {
    const ground = M.hexColor(grey), pair = M.trend("#777777", M.hexColor("#555555"), ground)
    greenAndRed(pair)
    expect([grey, M.contrast(colour(pair.up), ground) >= 6, M.contrast(colour(pair.down), ground) >= 6]).toEqual([grey, true, true])
  }
})

test("on a clear bar over a light wallpaper the pill's colours are judged on the light ground its text was chosen for", () => {
  const barText = M.hexColor("#c0caf5"), themeBackground = M.hexColor("#1a1b26"), barBackground = M.hexColor("#1a1b26")
  const colour = c => typeof c === "string" ? M.hexColor(c) : c
  // The shell turned the clear bar's text to the theme's background: the
  // ground is like the theme's bar text, and up and down read on it.
  const light = M.barGround(true, themeBackground, barText, barBackground)
  expect(light).toBe("#c0caf5")
  const pair = M.trend("#9ece6a", M.hexColor("#f7768e"), M.hexColor(light))
  expect([M.contrast(colour(pair.up), M.hexColor(light)) >= 3, M.contrast(colour(pair.down), M.hexColor(light)) >= 3]).toEqual([true, true])
  // A clear bar over a dark wallpaper keeps the theme's bar text, and an
  // opaque bar draws its background: the bar's background is the ground.
  expect(M.barGround(true, barText, barText, barBackground)).toBe("#1a1b26")
  expect(M.barGround(false, themeBackground, barText, barBackground)).toBe("#1a1b26")
})

// Each parser fed hostile answers, in a child process with a time limit: a
// loop without end in a parser holds the shell's one thread, and with it
// the bar, the launcher, and every other plugin, and the test's own timeout
// can't stop a synchronous one. At each place a parser reads a list, an
// object posing as one with a length of 1e300, and a list one past its
// budget; and bar times no Date can hold. Each must come back at once with
// nothing read from it. An answer goes as text, read with JSON.parse, as
// curl's is. `call` is run on it as `json`; its value comes back as JSON,
// "threw" and the error's name, or "no answer in 10 s".
async function hostile(cases) {
  const rules = ["Format", "Quote", "History", "Fundamentals", "Search", "Overnight"]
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
// `n` bar times five minutes apart, or `n` of anything else.
const T0 = 1791386400
const times = n => Array.from({ length: n }, (_, i) => T0 + 300 * i)
const period = (start, end) => ({ start, end, gmtoffset: -14400, timezone: "EDT" })
// A day answer whose three bars read, and a range's, its periods one list
// of days; `edit` changes the result, or the answer, before it is sent.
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
  // The cache's quote, read back as Stonks starts.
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
    // A spark day that throws as it is read leaves its feed asking nothing
    // more until Stonks restarts.
    { name: "a day's period null", call: read, answer: chartAnswer(r => { r.meta.tradingPeriods.pre = [[null]] }) },
    { name: "a spark day with a period null", call: "M.sparkQuote(json, null, [])",
      answer: chartAnswer(r => { r.meta.tradingPeriods.pre = [[null]] }).chart.result[0] },
    // A day's one period ending at an object throws where a bar is compared
    // with it; one no bar is compared with stays in the quote, where every
    // look for what is due throws.
    { name: "a spark day whose period ends at an object", call: "M.sparkQuote(json, null, [])",
      answer: chartAnswer(null, [[period(T0, { toString: null })]]).chart.result[0] },
    { name: "a current period ending at an object", call: read,
      answer: chartAnswer(r => { r.meta.currentTradingPeriod = { regular: period(T0, { toString: null }) } }) },
    { name: "a period's start as text", call: read, answer: chartAnswer(r => { r.meta.tradingPeriods.regular[0][0].start = String(T0) }) },
    { name: "a period's offset an object", call: read, answer: chartAnswer(r => { r.meta.tradingPeriods.post[0][0].gmtoffset = { toString: null } }) },
    // A pre-market spanning centuries, with bars as far apart, would walk
    // billions of five-minute slots on the shell's one thread.
    { name: "a current pre-market spanning centuries", call: read, answer: chartAnswer(r => {
      delete r.meta.tradingPeriods
      r.meta.currentTradingPeriod = { pre: period(T0, 1e12 + 300), regular: period(1e12 + 300, 1e12 + 23700) }
      r.timestamp = [T0, T0 + 300, 1e12]
    }) },
    { name: "a day's periods spanning centuries", call: read,
      answer: chartAnswer(r => { r.meta.tradingPeriods.pre = [[period(T0 - 3600, T0 - 3000), period(1e12, 1e12 + 300)]] }) },
    { name: "a saved quote, as kept", call: kept, answer: saved(), want: "read" },
    // 1.1.0 read and kept such a pre-market.
    { name: "a saved quote whose pre-market spans centuries", call: kept,
      answer: saved(q => { q.session.pre = { start: T0 - 3600, end: 1e12 } }) },
    { name: "a saved quote whose points pose as an array", call: kept,
      answer: saved(q => { q.points = POSING }) },
    { name: "a saved quote whose clocks pose as an array", call: kept,
      answer: saved(q => { q.clocks = POSING }) },
    { name: "a saved quote whose day before has points posing as an array", call: kept,
      answer: saved(q => { q.before = { session: q.session, points: POSING } }) },
    // A day with no session throws where the chart, or a refresh, reads it,
    // and every refresh waits on that answer until Stonks restarts.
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
    // A 322-byte answer whose retro chart would fill 222 billion columns from
    // its middle trade back to its last.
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
  const read = "M.parseFundamentals(json, 'AAPL')"
  const figures = {
    cap: { value: 4e12, price: 250, currency: "USD", quoteCurrency: "USD" },
    pe: { ratio: 35, price: 250, quoteCurrency: "USD" },
    sales: null
  }
  const cases = [
    { name: "an answer, as sent", call: read, answer: quoteAnswer(), want: figures },
    { name: "the result list posing", call: read, answer: quoteAnswer(r => { r.result = POSING }) },
    { name: "the result list over budget", call: read, answer: quoteAnswer(r => { r.result = times(M.MOST_FUNDAMENTALS + 1).map(() => item()) }) },
    { name: "an error in the response", call: read, answer: quoteAnswer(r => { r.error = { code: "Unauthorized" } }) },
    { name: "empty result", call: read, answer: quoteAnswer(r => { r.result = [] }) },
    { name: "another symbol's quote", call: read, answer: quoteAnswer(r => { r.result = [item(q => { q.symbol = "MSFT" })] }) },
    { name: "a non-equity quote", call: read, answer: quoteAnswer(r => { r.result = [item(q => { q.quoteType = "ETF" })] }) },
    { name: "regularMarketPrice posing", call: read, answer: quoteAnswer(r => { r.result = [item(q => { q.regularMarketPrice = POSING })] }) },
    { name: "marketCap and trailingPE posing", call: read,
      answer: quoteAnswer(r => { r.result = [item(q => { q.marketCap = POSING; q.trailingPE = POSING; q.epsTrailingTwelveMonths = POSING; q.revenue = POSING; q.financialCurrency = POSING })] }) },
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

// Half a UTF-16 pair can't go in a URL: the quote feed would take its
// first-answer slot, encodeURIComponent would throw before any request
// started, and no new symbol's quote would come until the shell restarts.
test("the footer says a save that didn't land ahead of the update, says what to do with a file it can't read, and offers the update and the restart only when no change would be lost", () => {
  const file = "~/.config/omarchy/grvc.stonks.json"
  const says = state => M.footerNotice(state, file)
  expect(says({})).toMatchObject({ text: "", actions: [], updateOffer: "", restartable: true })
  // A newer Stonks out: offered, and its update may restart the shell.
  expect(says({ releasedTo: "1.3.0" })).toMatchObject({ text: "", updateOffer: "1.3.0", restartable: true })
  // Updated: the restart is offered, and no newer one beside it.
  expect(says({ updatedTo: "1.2.0", releasedTo: "1.2.0" })).toMatchObject({ text: "Updated to 1.2.0 · click to restart the shell", updateOffer: "" })
  // A save that didn't land comes first, and holds the restart back.
  expect(says({ saveFailed: true, updatedTo: "1.2.0" }))
    .toMatchObject({ text: "Your changes aren't saved", actions: ["click to try again"], restartable: false })
  // A file it can't read: what to do, in a long and a short form; once a
  // change waits on it, that comes first.
  expect(says({ unreadable: true, releasedTo: "1.3.0" }))
    .toMatchObject({ text: "Couldn't load your lists", actions: ["fix or remove " + file, "fix " + file], updateOffer: "1.3.0", restartable: false })
  expect(says({ unreadable: true, editsUnsaved: true }).text).toBe("Your changes aren't saved")
  // While the file can't be read, only a change made meanwhile is unsaved.
  expect(says({ unreadable: true, saveFailed: true }).text).toBe("Couldn't load your lists")
})

test("search keeps each answer by the words it answers until it closes: two words get their own, any words at all, and words that failed or are asked again aren't kept", () => {
  const apple = { results: [{ symbol: "AAPL" }] }
  const pineapple = { results: [{ symbol: "PINE" }] }
  var kept = new Map()
  for (const [words, found] of [["app", apple], ["apple", pineapple], ["constructor", apple], ["__proto__", pineapple], ["App", pineapple]]) kept = M.withAnswer(kept, words, found)
  expect(["app", "apple", "constructor", "__proto__", "App", "ap"].map(words => M.keptAnswer(kept, words)))
    .toEqual([apple, pineapple, apple, pineapple, pineapple, null])
  // A failed lookup keeps nothing, and leaves what was kept.
  expect(M.withAnswer(kept, "ap", null)).toBe(kept)
  // Asked again, those words alone are let go; the rest still answer.
  const again = M.withoutAnswer(kept, "app")
  expect([M.keptAnswer(again, "app"), M.keptAnswer(again, "apple"), M.keptAnswer(kept, "app")]).toEqual([null, pineapple, apple])
  // The last 64 words answered are kept: the 65th lets the oldest go, and
  // words answered again count as the newest.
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
    // Yahoo's short name stops at 31 characters; the long name is whole.
    { symbol: "TSLT", shortname: "T-REX 2X Long Tesla Daily Targe", longname: "T-REX 2X Long Tesla Daily Target ETF", exchange: "BTS", quoteType: "ETF" },
    // A German listing pads its share class onto the short name.
    { symbol: "VUAA.DE", shortname: "Vanguard S&P 500 UCITS ETF    R", longname: null, exchange: "GER", quoteType: "ETF" },
    { symbol: "MTX.F", shortname: "MTU Aero Engines AG           N", exchange: "FRA", quoteType: "EQUITY" },
    // Neither an option nor a row without a symbol is something to add.
    { symbol: "TSLA260918C00400000", shortname: "TSLA Sep 2026 400 call", exchange: "OPR", quoteType: "OPTION" },
    { shortname: "No symbol", exchange: "NMS", quoteType: "EQUITY" },
    { symbol: "BARE", exchange: "NMS", quoteType: "EQUITY" }
  ] }).results
  expect(rows.map(r => r.name)).toEqual([
    "T-REX 2X Long Tesla Daily Target ETF", "Vanguard S&P 500 UCITS ETF", "MTU Aero Engines AG", "BARE"
  ])
})

// An object in a close cell throws where its price is drawn or written, and
// an overflowing number reads Infinity. Each is a gap in the chart, as a
// missing close is.
test("a close that isn't a finite number is a missing bar, in the day and in a range", () => {
  for (const bad of [{ toString: null }, JSON.parse("1e309"), "10"]) for (const at of [1, 2]) {
    const sent = close => r => { bars(r).close[at] = close }
    expect(M.parseChart(chartAnswer(sent(bad)), [])).toEqual(M.parseChart(chartAnswer(sent(null)), []))
    expect(M.parseHistory(rangeAnswer(sent(bad)), "1M", [])).toEqual(M.parseHistory(rangeAnswer(sent(null)), "1M", []))
  }
})

// An answer's offset is the clock a trade outside its periods is read by:
// an object there throws wherever a time is worked out, every look for
// what is due among them. One that isn't an offset is none.
test("an answer's offset that isn't one is none, in the day and in a range", () => {
  for (const bad of [{ toString: null }, "-14400", 1e13]) {
    const sent = offset => r => { r.meta.gmtoffset = offset }
    expect(M.parseChart(chartAnswer(sent(bad)), []).gmtoffset).toBe(0)
    expect(M.parseHistory(rangeAnswer(sent(bad)), "1M", []).gmtoffset).toBe(0)
  }
})

// A Robinhood whose hour answers each run five minutes on would have the
// shell keep 150 more trades at every one, 15,000 after a hundred, and with
// their times ahead of the clock, ask for an hour again for ever.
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

// A time of 1e300 kept as the quote's throws in the words that say how
// fresh it is, and the screenshot's. One a Date holds only at UTC's clock
// throws at Tokyo's.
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

// The reader acts on when Stonks tries again, so each time said, in every
// form, is one the gate keeps: a no-answer pause runs past a minute only at
// its 72 s most.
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

// The "!" and "Can't get prices" count the stocks whose freshness warns.
// Counted again from the clock only as a refresh owed turns overdue, the
// count is the one each stock's own freshness gives, at every second.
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
  // A symbol Yahoo explicitly answered as missing (404 / omitted) is its own
  // trouble, not Yahoo being down; when all non-missing symbols go overdue or
  // fail, sourceDown still turns on even with a delisted symbol in the list.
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
  expect(line({})).toEqual(said(market))
  expect(line({ hasService: false, yahooDown: true, warnings: 3 })).toEqual(said(["No data"]))
  expect(line({ quoted: false })).toEqual(said(["No data"]))
  // Yahoo's pause is said only where a stock warns, and short in the panel.
  expect(line({ pause })).toEqual(said(market))
  expect(line({ pause, warnings: 1 })).toEqual(said(pause.forms, true))
  expect(line({ pause, warnings: 1, compact: true })).toEqual(said(pause.forms.slice(1), true))
  expect(line({ pause, warnings: 4, yahooDown: true, featuredFailed: true })).toEqual(said(pause.forms, true))
  expect(line({ yahooDown: true, warnings: 4, featuredFailed: true })).toEqual(cantGet)
  expect(line({ yahooDown: true, warnings: 4, quoted: false })).toEqual(cantGet)
  expect(line({ featuredFailed: true })).toEqual(failed)
  expect(line({ featuredFailed: true, quoted: false })).toEqual(said(["No data"]))
  // Trouble is said over a chart loading; a chart loading over a refresh.
  expect(line({ featuredFailed: true, loading: true })).toEqual(failed)
  expect(line({ loading: true, refreshing: true })).toEqual(said(["Loading NVDA 1Y"]))
  expect(line({ loading: true, hasChart: false })).toEqual(said([""]))
  // A refresh asked for, a range that failed, or a scrub hides trouble.
  expect(line({ refreshing: true, featuredFailed: true })).toEqual(said(["Refreshing"]))
  expect(line({ rangeFailed: true, yahooDown: true, warnings: 4 })).toEqual(said(["1Y unavailable"], false, true))
  expect(line({ rangeFailed: true, refreshing: true })).toEqual(said(["Refreshing"]))
  expect(line({ scrubbed: true, featuredFailed: true })).toEqual(said(market))
  // A scrub reads its moment, even while a refresh is out.
  const scrub = ["12 MAR 2026 · 101.00", "12 MAR · 101.00"]
  expect(line({ scrubForms: scrub })).toEqual(said(scrub))
  expect(line({ scrubbed: true, refreshing: true, scrubForms: scrub })).toEqual(said(scrub))
  expect(line({ scrubbed: true, refreshing: true })).toEqual(said(market))
})

// What the pieces measure at text size 12 and on a short screen at 16,
// and in the window at 20. The band contributes its four fixed blocks.
const panelSizes = { screenRoom: 0, margins: 0, groupGap: 8, bandGap: 12, listMenuGap: 4, rowHeight: 40, rowGap: 2, chartHeight: 172, minChartHeight: 0,
  headerTitledHeight: 57, headerBareHeight: 28, bandBlocks: 123, footerBarHeight: 36, named: false, symbolCount: 20 }
const windowSizes20 = { screenRoom: 0, margins: 27, groupGap: 13, bandGap: 20, listMenuGap: 7, rowHeight: 67, rowGap: 3, chartHeight: 367, minChartHeight: 227,
  headerTitledHeight: 92, headerBareHeight: 47, bandBlocks: 213, footerBarHeight: 57, named: false, symbolCount: 7 }
const placed = (sizes, windowHeight) => {
  const m = M.measure(sizes)
  return M.place(m, windowHeight, m.bandBesideChart + M.chartHeight(m, windowHeight))
}

test("on a short screen the chart shrinks and the header takes one line to keep three rows", () => {
  const panel = screenRoom => placed({ ...panelSizes, screenRoom }, 0)
  expect(panel(614)).toMatchObject({ headerTitled: true, drawnChartHeight: 172 })
  expect(panel(584)).toMatchObject({ headerTitled: true, drawnChartHeight: 172 })
  expect(panel(564)).toMatchObject({ headerTitled: true, drawnChartHeight: 152 })
  expect(panel(446)).toMatchObject({ headerTitled: true, drawnChartHeight: 34 })
  expect(panel(445)).toMatchObject({ headerTitled: false, headerHeight: 28 })
  for (const room of [614, 584, 564, 446, 445, 404]) expect(M.rows(panel(room), room, room).listHeight).toBe(124)
  // At 16, even a notice with an action and Undo must leave a chart and three rows.
  for (const footerBarHeight of [45, 51]) {
    const small = placed({ ...panelSizes, screenRoom: 530, groupGap: 11, bandGap: 16, rowHeight: 53, rowGap: 3,
      chartHeight: 229, headerTitledHeight: 75, headerBareHeight: 37, bandBlocks: 162, footerBarHeight }, 0)
    expect(small.headerTitled).toBe(false)
    expect(small.drawnChartHeight).toBeGreaterThan(0)
    expect(M.rows(small, 530, 530).listHeight).toBe(165)
  }
})

test("the panel fits six whole rows in 742 pixels and the menu leaves the search bar clear", () => {
  const panel = placed(panelSizes, 0)
  const height = 742 - 32
  expect(M.rows(panel, height, height)).toMatchObject({ listHeight: 250, sightHeight: 250, listMenuRoom: height - panel.listMenuTop - 44 })
  expect(M.rows(panel, height - 1, height)).toMatchObject({ listHeight: 208, sightHeight: 250 })
})

test("at text size 20 the smallest window shows three whole rows beside the least chart, and a taller one gives the chart its spare height past whole rows", () => {
  const sizes = M.measure(windowSizes20)
  const pitch = 67 + 3
  expect(sizes.smallestHeight).toBe(969)
  const resizing = { ...windowSizes20, chartHeight: 220 }
  const during = M.measure(resizing).smallestHeight
  expect(M.rows(placed(resizing, during), during, 0).sightHeight).toBe(3 * pitch - 3)
  const smallest = placed(windowSizes20, 969)
  expect(smallest.drawnChartHeight).toBe(227)
  expect(M.rows(smallest, 969, 0).listHeight).toBe(3 * pitch - 3)
  for (let height = 969; height <= 1600; height++) {
    const window = placed(windowSizes20, height)
    const rows = M.rows(placed({ ...windowSizes20, symbolCount: 40 }, height), height, 0).listHeight
    expect((rows + 3) % pitch).toBe(0)
    expect(window.drawnChartHeight).toBeGreaterThanOrEqual(227)
    expect(window.chromeHeight + rows).toBe(height)
    // A list switch moves nothing.
    expect(placed({ ...windowSizes20, symbolCount: 2, named: true }, height).drawnChartHeight).toBe(window.drawnChartHeight)
  }
})

test("a fetched name or code past its length reads as not sent", () => {
  const long = n => "N".repeat(n)
  const day = edit => M.parseChart(chartAnswer(r => edit(r.meta)), [])
  // A name past MOST_NAME gives way to the next one Yahoo sent, then the
  // symbol; one at the limit is kept whole.
  expect(day(m => { m.longName = long(M.MOST_NAME + 1); m.shortName = "Short" }).name).toBe("Short")
  expect(day(m => { m.longName = long(M.MOST_NAME) }).name).toBe(long(M.MOST_NAME))
  expect(day(m => { m.longName = long(1e6); m.shortName = long(1e6) }).name).toBe("X")
  // A code past MOST_CODE is no code, and the exchange's full name past
  // MOST_NAME no name: no currency named, no zone, no exchange.
  const codes = day(m => {
    m.currency = m.exchangeTimezoneName = m.timezone = m.exchangeName = m.instrumentType = long(M.MOST_CODE + 1)
    m.fullExchangeName = long(M.MOST_NAME + 1)
  })
  expect([codes.currency, codes.timezoneName, codes.zoneName, codes.exchange, codes.instrumentType]).toEqual(["", "", "", "", ""])
  expect(day(m => { m.symbol = long(1e5) }).symbol).toBe("")
  const range = M.parseHistory(rangeAnswer(r => { r.meta.symbol = r.meta.timezone = long(1e5) }), "1M", [])
  expect([range.symbol, range.zoneName]).toEqual(["", ""])
  // Search leaves out a result with no symbol it can keep, and names a kind
  // it leaves out by its own code when Yahoo's word for it runs on.
  const found = M.parseSearch({ quotes: [
    { symbol: long(1e5), quoteType: "EQUITY", longname: "Lost" },
    { symbol: "SHOP", quoteType: "EQUITY", exchange: long(1e5), longname: long(1e5), shortname: "Shopify" },
    { symbol: "VFIAX", quoteType: "MUTUALFUND", typeDisp: long(1e5) },
    { symbol: "OTHER", quoteType: "WARRANT", typeDisp: long(1e5) }
  ] })
  expect(found).toEqual({ results: [{ symbol: "SHOP", name: "Shopify", exchange: "", instrumentType: "EQUITY" }], note: "Stonks doesn't show mutual funds or warrants", topLeftOut: false })
  expect(M.parseFundamentals({ quoteResponse: { result: [{
    symbol: "AAPL", quoteType: "EQUITY", currency: long(1e5), regularMarketPrice: 250, marketCap: 4e12
  }] } }, "AAPL").cap.currency).toBe("")
  // A spark listing under a symbol past its length is one Yahoo didn't send.
  const spark = symbol => M.sparkResults({ spark: { result: [{ symbol, response: [chartAnswer().chart.result[0]] }] } })
  expect([Object.keys(spark("X")), Object.keys(spark(long(1e5)))]).toEqual([["X"], []])
})

// Every open the calendars hold, minute by minute, from 20 minutes before
// each session's bell to 40 after: what a row says as Yahoo's answers come
// in, for a Stonks that has run all along, and for one started at each of
// those minutes, holding no close, through every refresh after.
// Yahoo's one-day answers are modeled on its captures at Tokyo's and
// London's opens (saved.test.js): until the day's first trade, the last
// session's quote, its last trade at Yahoo's day end, or five minutes
// before it where the close comes earlier, in Hong Kong's and Sydney's
// closing auctions and on Börse Frankfurt; from it the day's, counting
// from the close before last for six minutes on a calendar with no
// pre-market. The first trade comes up to 14 minutes after the bell, and no
// two closes in a row are the same.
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
    // Yahoo's answer at `now` on day `i`: one trade a minute in each session
    // from the first, in five-minute bars.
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
        // `from`: when the shell started, or null for the one that ran all along.
        const check = (m, shown, from) => {
          const row = M.rowModel(shown, 0, "pct")
          const where = () => `${name} ${days[i].date} ${clock(m.now)} ${from === null ? "running" : "started " + clock(from)}`
          if (row.pct === null) {
            // Left out only for a Stonks that holds no close, and only
            // until Yahoo has caught up.
            if (from === null || !m.traded || m.now >= first + 20 * 60 || cal.pre) failures.push(`${where()}: left out`)
          } else if (Math.abs(row.pct - (m.price - m.base) / m.base * 100) > 1e-9 || (m.traded && M.dayBase(shown) !== m.base)) {
            failures.push(`${where()}: ${row.changeText} from ${M.dayBase(shown)}, not from ${m.base}`)
          }
        }
        for (const m of minutes) check(m, held = M.carryClose(held, m.quote, calendars, m.now), null)
        // A shell started before the bell holds the last close once it has
        // seen it; after 20 minutes of trades each refresh reads as a fresh
        // start's, so a shell is followed from its start to then.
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

// The update check offers main's version only when it comes after the
// running one, number by number.
test("a version is newer number by number, a manifest names one only whole, and main's is offered only to a clone of this repo", () => {
  const R = load("Release.js")
  expect(R.isNewer("1.0.10", "1.0.9")).toBe(true)
  expect([["1.0.8", "1.0.9"], ["1.0.9", "1.0.9"], ["x", "1.0.9"]].map(([a, b]) => R.isNewer(a, b))).toEqual([false, false, false])
  // Nothing is offered over a running version not read yet, nor for a main version that isn't one.
  expect([R.isNewer("1.0.10", ""), R.isNewer("2.x", "1.0.9")]).toEqual([false, false])
  expect(R.manifestVersion('{ "version": "9.9.9" }')).toBe("9.9.9")
  expect([R.manifestVersion('{\n  "id": "grvc.st'), R.manifestVersion('{ "id": "grvc.stonks" }')]).toEqual(["", ""])
  // `omarchy plugin update` updates a clone from its origin: a clone made by
  // any URL of this repo is offered main's version, a fork's never.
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
  // An exact symbol before those it starts, those before names; SNOW,
  // still loading, by its symbol alone.
  expect(M.localMatches("S ", list, quotes)).toEqual(["S", "SPY", "SHOP.TO", "SNOW", "^GSPC", "VOO"])
  // "ph" starts no word: Alphabet isn't found inside one.
  expect(M.localMatches("ph", list, quotes)).toEqual([])
  expect(M.localMatches(" ", list, quotes)).toEqual([])
  // No more than Yahoo is asked for, so its answers stay in reach below.
  const long = Array.from({ length: 20 }, (_, i) => "A" + i)
  expect(M.localMatches("a", long, {}).length).toBe(8)
})

test("Fidget greets each open once the panel has faded in, then fidgets ever more rarely, down to once a minute", () => {
  // Each move: when it starts, ms since the open, its steps, and when it ends.
  const moves = []
  for (let n = 0, end = 0; end < 3600 * 1000; n++) {
    const move = M.fidgetMove(n)
    const start = end + move.wait
    end = start + move.steps.reduce((sum, step) => sum + step.ms, 0)
    moves.push({ start, steps: move.steps, end })
  }
  // Quick, then slowing: two pricks and a blink after the 180 ms fade, each
  // gap longer than the one before, and still by 0.85 s.
  const greeting = moves[0]
  const gaps = greeting.steps.slice(0, -1).map(step => step.ms)
  expect(greeting.start).toBeGreaterThanOrEqual(180)
  expect(greeting.steps.filter(step => step.pricked).length).toBe(2)
  expect(greeting.steps.filter(step => step.blink).length).toBe(1)
  expect(gaps.every((ms, i) => i === 0 || ms > gaps[i - 1])).toBe(true)
  expect(greeting.end).toBeLessThanOrEqual(850)
  // Rests of 4, 8, 16 and 32 s, then a minute each.
  const rests = moves.slice(1).map((move, i) => move.start - moves[i].end)
  expect(rests.slice(0, 6)).toEqual([4000, 8000, 16000, 32000, 60000, 60000])
  expect(Math.max(...rests)).toBe(60000)
  // Light on the shell: an hour open wakes its clock once a step and once a
  // move, a few hundred times, where a loop every 2.4 s woke it 7,500.
  const wakes = moves.reduce((sum, move) => sum + 1 + move.steps.length, 0)
  expect(wakes).toBeLessThan(300)
})

describe("another stock's chart bends out of the one before", () => {
  const Morph = load("Morph.js")
  const Paint = load("SmoothPaint.js")
  const Chart = load("Chart.js")
  const wobble = i => 0.5 + 0.3 * Math.sin(i * 1.7) * Math.cos(i * 0.3)
  const pt = (x, y, more) => Object.assign({ x, y, ext: false, dim: false, faint: false, brk: false, untraded: false }, more)
  // A US stock at night: the closed day set apart, tonight's trades after
  // it, one stretch of them with no trade.
  const night = {
    day: true, baselineY: 0.42, aside: { from: 0, to: 0.6 }, ticks: [0.6, 0.9],
    points: Array.from({ length: 60 }, (_, i) => pt(i * 0.01, wobble(i), { dim: true, faint: true }))
      .concat(Array.from({ length: 20 }, (_, i) => pt(0.62 + i * 0.012, wobble(i + 60), { ext: true, untraded: i === 8 })))
  }
  // Tokyo at lunch: its morning, the break, an afternoon begun.
  const lunch = {
    day: true, baselineY: 0.58, aside: null, ticks: [0.8],
    points: Array.from({ length: 30 }, (_, i) => pt(0.05 + i * 0.012, wobble(i * 3), { ext: i < 4, dim: i < 4, faint: i < 4 }))
      .concat(Array.from({ length: 15 }, (_, i) => pt(0.55 + i * 0.01, wobble(i * 5), { brk: i === 0 })))
  }
  // Where the line is at `x`, and whether it draws at full ink there: null
  // past its ends and in a break.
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
    for (let k = 0; k < 997; k++) {
      const x = (k + 0.5) / 997
      const got = lineAt(frame, x), want = lineAt(chart, x)
      if (want === null) expect(got).toBe(null)
      else {
        expect(got).not.toBe(null)
        expect(Math.abs(got.y - want.y)).toBeLessThan(1e-6)
        expect(got.full).toBe(want.full)
      }
    }
    expect(Math.abs(frame.baselineY - chart.baselineY)).toBeLessThan(1e-6)
    expect(Chart.newestPoint(frame).x).toBeCloseTo(Chart.newestPoint(chart).x, 6)
  }

  test("each way, it starts as the old chart and ends as the new one, with no jump at either end", () => {
    for (const [from, to] of [[night, lunch], [lunch, night]]) {
      const plan = Morph.plan(from, to)
      expect(Morph.frame(plan, 0)).toBe(from)
      expect(Morph.frame(plan, 1)).toBe(to)
      drawsAs(Morph.frame(plan, 1e-9), from)
      drawsAs(Morph.frame(plan, 1 - 1e-9), to)
      const end = Morph.frame(plan, 1 - 1e-9).aside
      if (to.aside) {
        expect(end.from).toBeCloseTo(to.aside.from, 6)
        expect(end.to).toBeCloseTo(to.aside.to, 6)
      } else expect(end.to - end.from).toBeLessThan(1e-6)
    }
  })

  test("a break both charts have stays open the whole way", () => {
    const later = Object.assign({}, lunch, { baselineY: 0.3, points: lunch.points.map((p, i) => Object.assign({}, p, { y: wobble(i + 7) })) })
    const plan = Morph.plan(lunch, later)
    for (let t = 0.05; t < 1; t += 0.05) expect(lineAt(Morph.frame(plan, t), 0.5)).toBe(null)
  })

  // The dashed line a frame draws, and every line its ink splits its
  // colours on, from what the painter asks of the canvas.
  const painted = g => {
    const s = { width: 400, height: 200, pad: 3, weight: 1, dashUnit: 1, hasBaseline: true, hoursAlpha: 0.6, asideAlpha: 0.4,
      baselineColor: { r: 0.5, g: 0.5, b: 0.5, a: 1 }, aboveColor: { r: 0, g: 1, b: 0 }, belowColor: { r: 1, g: 0, b: 0 },
      aboveWash: 0.16, belowWash: 0.16, aboveFade: 0.34, belowFade: 0.34, rgba: (r, g, b, a) => ({ r, g, b, a }) }
    const splits = []
    let dashed = null, dashing = false
    const ctx = new Proxy({}, {
      get: (_, name) => name === "createLinearGradient" ? (x0, y0, x1, y1) => {
        const stops = []
        splits.push({ y0, y1, stops })
        return { addColorStop: (at, color) => stops.push({ at, color }) }
      } : name === "setLineDash" ? dash => { dashing = dash.length > 0 }
        : name === "moveTo" ? (x, y) => { if (dashing && dashed === null) dashed = y }
        : () => {},
      set: () => true
    })
    Paint.paintBase(ctx, g, s)
    Paint.paintInk(ctx, g, s)
    // A split ink's first stop, and a fade's clear one, are where the colours meet.
    return { dashed, meets: splits.map(({ y0, y1, stops }) => {
      const clear = stops.find(stop => stop.color.a === 0) || stops[0]
      return y0 + clear.at * (y1 - y0)
    }) }
  }

  test("every frame colours its line against the dashed line it draws", () => {
    for (const [from, to] of [[night, lunch], [lunch, night]]) {
      const plan = Morph.plan(from, to)
      for (let t = 0.1; t < 1; t += 0.1) {
        const { dashed, meets } = painted(Morph.frame(plan, t))
        expect(meets.length).toBeGreaterThan(0)
        for (const y of meets) expect(Math.abs(y - dashed)).toBeLessThan(0.05)
      }
    }
  })

  test("while moving, smooth ink uses plain joins and strokes non-faint stretches once; at rest it draws exact round joins", () => {
    const strokeLog = (g, moving) => {
      const s = { width: 400, height: 200, pad: 3, weight: 1, dashUnit: 1, hasBaseline: true, hoursAlpha: 0.6, asideAlpha: 0.4,
        moving, baselineColor: { r: 0.5, g: 0.5, b: 0.5, a: 1 }, aboveColor: { r: 0, g: 1, b: 0 }, belowColor: { r: 1, g: 0, b: 0 },
        aboveWash: 0.16, belowWash: 0.16, aboveFade: 0.34, belowFade: 0.34, rgba: (r, g, b, a) => ({ r, g, b, a }) }
      const state = { lineJoin: "", lineCap: "", strokes: 0, lineTos: 0 }
      const ctx = new Proxy(state, {
        get: (t, name) => name in t ? t[name]
          : name === "createLinearGradient" ? () => ({ addColorStop: () => {} })
          : name === "lineTo" ? () => { t.lineTos++ }
          : name === "stroke" ? () => { t.strokes++ }
          : () => {},
        set: (t, name, val) => { t[name] = val; return true }
      })
      Paint.paintInk(ctx, g, s)
      return state
    }
    const allFull = { day: false, baselineY: 0.5, aside: null, ticks: [], points: Array.from({ length: 40 }, (_, i) => pt(i / 39, wobble(i))) }
    const mFull = strokeLog(allFull, true)
    const rFull = strokeLog(allFull, false)
    expect([mFull.lineJoin, mFull.lineCap]).toEqual(["bevel", "round"])
    expect([rFull.lineJoin, rFull.lineCap]).toEqual(["round", "round"])
    expect(mFull.strokes).toBe(1)
    expect(rFull.strokes).toBe(2)

    const mLunch = strokeLog(lunch, true)
    const rLunch = strokeLog(lunch, false)
    expect(mLunch.lineTos).toBeLessThan(rLunch.lineTos)
    // Faint stretches join to adjacent full point and never cross a break.
    const faint = Paint.faintRuns(lunch.points)
    expect(faint.length).toBe(1)
    expect(faint[0].length).toBe(5) // 4 faint points + 1 adjacent full point
  })

  test("intermediate morph simplification trims redundant vertices while keeping endpoints, breaks, untraded steps, flag edges, and sub-pixel handover accuracy", () => {
    const denseYear = {
      day: false, baselineY: 0.5, aside: null, ticks: [],
      points: Array.from({ length: 260 }, (_, i) => pt(i / 259, 0.5 + 0.35 * Math.sin(i * 0.08) + 0.05 * Math.sin(i * 0.7)))
    }
    const plan = Morph.plan(night, denseYear)
    expect(Morph.frame(plan, 0, 630, 184)).toBe(night)
    expect(Morph.frame(plan, 1, 630, 184)).toBe(denseYear)
    const full = Morph.frame(plan, 0.5)
    const slim = Morph.frame(plan, 0.5, 630, 184)
    expect(full.points.length).toBeGreaterThan(250)
    expect(slim.points.length).toBeLessThan(full.points.length)
    expect(slim.points[0]).toEqual(full.points[0])
    expect(slim.points[slim.points.length - 1]).toEqual(full.points[full.points.length - 1])
    // Near the end of an OutCubic 260 ms morph (one 120 Hz frame left),
    // every point of the resting target lies within 0.1 logical px of the moving stroke.
    const lastT = 1 - Math.pow(8.33 / 260, 3)
    const nearEnd = Morph.frame(plan, lastT, 630, 184)
    const segDist = (p, a, b) => {
      const dx = (b.x - a.x) * 630, dy = (b.y - a.y) * 184
      const px = (p.x - a.x) * 630, py = (p.y - a.y) * 184
      const l2 = dx * dx + dy * dy
      const f = l2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / l2)) : 0
      return Math.hypot(px - dx * f, py - dy * f)
    }
    let worst = 0
    for (const p of denseYear.points) {
      let best = Infinity
      for (let i = 1; i < nearEnd.points.length; i++) {
        if (!nearEnd.points[i].brk) best = Math.min(best, segDist(p, nearEnd.points[i - 1], nearEnd.points[i]))
      }
      if (best > worst) worst = best
    }
    expect(worst).toBeLessThan(0.1)
    // Untraded steps and breaks survive simplification.
    const lunchPlan = Morph.plan(lunch, denseYear)
    const slimLunch = Morph.frame(lunchPlan, 0.25, 630, 184)
    expect(slimLunch.points.some(p => p.brk)).toBe(true)
    expect(slim.points.some(p => p.untraded)).toBe(true)
    // Scalar settings fast path matches full fileSettings and keeps unchanged list arrays intact.
    const Settings = load("Settings.js")
    const base = Settings.fileSettings({ symbols: ["AAPL", "MSFT"], lists: [{ name: "Core", symbols: ["AAPL"] }], extra: "kept" })
    const same = Settings.withValues(base, { range: "1D", style: "smooth", list: "" })
    expect(same).toBe(base)
    const changed = Settings.withValues(base, { list: "core", range: "1Y", style: "retro", featured: "MSFT" })
    expect(changed).toEqual(Settings.fileSettings(Settings.copyWith(base, { list: "core", range: "1Y", style: "retro", featured: "MSFT" })))
    expect(changed.lists).toBe(base.lists)
    expect(changed.symbols).toBe(base.symbols)
    expect(changed.extra).toBe("kept")
  })

  test("retro's wave stands each column on its own chart's dashed row, and lights the newest cell once it has passed", () => {
    const grid = g => Chart.retroGrid(g, 300, 120, 5, 1)
    const from = grid(night), to = grid(lunch)
    expect(from.baseRow).not.toBe(to.baseRow)
    for (let front = 1; front < to.columns; front += 7) {
      const g = Morph.wave(from, to, front)
      for (let c = 0; c < to.columns; c++) {
        const own = c < front ? to : from
        expect([g.levels[c], g.above[c], g.baseRows[c]]).toEqual([own.levels[c], own.above[c], own.baseRow])
      }
      expect(g.newest).toBe(to.newest < front ? to.newest : -1)
    }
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
  const Morph = load("Morph.js")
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
  const Morph = load("Morph.js")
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

test("row pool assignment keeps wanted and pinned symbols on their slots, reuses freed slots, and grows only when needed", () => {
  const Rows = load("Rows.js")
  const first = Rows.assignPool([], ["A", "B", "C", "D"], {})
  expect(first).toEqual({ slots: ["A", "B", "C", "D"], grew: 4, changed: true })
  // Unchanged wanted set is a no-op.
  expect(Rows.assignPool(first.slots, ["A", "B", "C", "D"], {}).changed).toBe(false)
  // Scrolling down keeps C and D sticky on slots 2 and 3, recycling slots 0 and 1 for E and F.
  const scrolled = Rows.assignPool(first.slots, ["C", "D", "E", "F"], {})
  expect(scrolled).toEqual({ slots: ["E", "F", "C", "D"], grew: 0, changed: true })
  // Pinning a lifted or folding row (E) keeps it on slot 0 even when off-screen, growing by 1.
  const pinned = Rows.assignPool(scrolled.slots, ["C", "D", "G", "H"], { E: true })
  expect(pinned).toEqual({ slots: ["E", "G", "C", "D", "H"], grew: 1, changed: true })
  // Switching to a shorter list frees unused slots without shrinking the pool.
  const shorter = Rows.assignPool(pinned.slots, ["X", "Y"], {})
  expect(shorter).toEqual({ slots: ["X", "Y", "", "", ""], grew: 0, changed: true })
})

test("prototype keys like __proto__, constructor, and toString do not collide in quote, search, or row maps", () => {
  const Rows = load("Rows.js")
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
      { symbol: "AAPL", quoteType: "EQUITY", exchange: "toString", shortname: "Apple" },
      { symbol: "BAD", quoteType: "constructor", exchange: "NMS", shortname: "Bad" }
    ]
  })
  expect(search.results[0].exchange).toBe("TOSTRING")
  expect(search.note).toBe("Stonks doesn't show constructors")

  const fakeModel = {
    rows: [],
    get count() { return this.rows.length },
    get(i) { return this.rows[i] },
    append(r) { this.rows.push(r) },
    remove(i) { this.rows.splice(i, 1) }
  }
  Rows.syncModel(fakeModel, "name", ["__proto__", "toString", "constructor"])
  expect(fakeModel.rows.map(r => r.name)).toEqual(["__proto__", "toString", "constructor"])
  const pool = Rows.assignPool([], ["__proto__", "toString", "constructor"], Object.create(null))
  expect(pool.slots).toEqual(["__proto__", "toString", "constructor"])
})

test("large morph frames stay linear in chart points and simplify without deep recursion", () => {
  const Morph = load("Morph.js")
  const make = (n, phase) => {
    const points = []
    for (let i = 0; i < n; i++) {
      points.push({
        x: i / (n - 1),
        y: 0.2 + 0.6 * ((i % 7) / 6),
        ext: i % 2 === phase,
        dim: i % 3 === phase,
        faint: i % 5 === phase,
        brk: false,
        untraded: i > 0 && i % 2 === phase
      })
    }
    return { day: true, baselineY: 0.5, aside: null, ticks: [], points }
  }
  // Verify exact touching-interval semantics (open inner intervals must not
  // merge across a touching boundary; half-open holds cover their right edge).
  const smallA = make(60, 0)
  const smallB = make(60, 1)
  const smallPlan = Morph.plan(smallA, smallB)
  const smallFrame = Morph.frame(smallPlan, 0.5)
  expect(smallFrame.points.length).toBeGreaterThan(60)
  expect(smallFrame.points.some(p => p.untraded)).toBe(true)
  expect(smallFrame.points.some(p => !p.untraded)).toBe(true)

  // 5,000-point alternating untraded/flagged charts must build a frame quickly.
  const bigPlan = Morph.plan(make(5000, 0), make(5000, 1))
  const t0 = performance.now()
  const bigFrame = Morph.frame(bigPlan, 0.5)
  const elapsed = performance.now() - t0
  expect(bigFrame.points.length).toBeGreaterThan(5000)
  expect(elapsed).toBeLessThan(80)

  // Steep monotonic curve that forces O(N) depth in recursive Douglas-Peucker.
  const steep = []
  const m = 12000
  for (let i = 0; i < m; i++) {
    steep.push({ x: i / (m - 1), y: Math.pow(0.998, i), ext: false, dim: false, faint: false, brk: false, untraded: false })
  }
  const simplified = Morph.simplify(steep, 10000, 10000, 0.0001)
  expect(simplified.length).toBeGreaterThan(100)
  expect(simplified[0]).toBe(steep[0])
  expect(simplified[simplified.length - 1]).toBe(steep[m - 1])
})

test("remote input validation rejects bad volumes, traversal/control symbols, huge versions, control/BIDI text, and non-finite/out-of-range dates", () => {
  const R = load("Release.js")
  const S = load("Settings.js")
  const O = load("Overnight.js")

  // 1. Non-finite / object regularMarketVolume becomes null.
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

  // 2. Traversal, pipe, whitespace, control/BIDI, and >32-char symbols rejected in both Settings and Search.
  const badSyms = [".", "..", "A|B", "BAD SYM", "A\x1b[31mB", "A\u202eB", "X".repeat(33)]
  expect(S.normalizeSymbols(badSyms.concat(["AAPL", "BRK-B", "^GSPC", "7203.T"]))).toEqual(["AAPL", "BRK-B", "^GSPC", "7203.T"])
  const search = M.parseSearch({
    quotes: badSyms.concat(["AAPL"]).map(sym => ({ symbol: sym, quoteType: "EQUITY", exchange: "NMS", shortname: "Test" }))
  })
  expect(search.results.map(r => r.symbol)).toEqual(["AAPL"])

  // 3. Oversized manifest version rejected.
  const hugeVer = "9." + "9".repeat(15800)
  expect(R.manifestVersion(JSON.stringify({ version: hugeVer }))).toBe("")
  expect(R.isNewer(hugeVer, "1.4.0")).toBe(false)

  // 4. Control and BIDI formatting characters stripped from fetched text.
  expect(M.fetchedText("Apple\x1b[31m\n\r\u202e\u2066\u200f\u061c Inc.", 200)).toBe("Apple[31m Inc.")

  // 5. Fundamentals rejects infinite cap/P/E/P/S and invalid anchor prices.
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
  expect(M.yearLine(zeroAnchorQuote, badCap).facts[0].value).toBe("")

  // 6. Overnight timestamps must satisfy isMoment (not just isFiniteNumber).
  const edgeTime = "+275760-09-13T00:00:00.000Z"
  const rhHist = O.overnightAnswer([{ symbol: "AAPL", historicals: [{ begins_at: edgeTime, close_price: "100", session: "overnight", interpolated: false }] }], ["AAPL"], 0)
  expect(rhHist.bars).toEqual([])
  expect(rhHist.from).toBeNull()
  const rhLast = O.lastTrades({ results: [{ symbol: "AAPL", venue_last_non_reg_trade_time: edgeTime, last_non_reg_trade_price: "100" }] }, ["AAPL"])
  expect(rhLast.AAPL).toBeNull()
})

test("the bar widget is listed under stocks, stonks and ticker", () => {
  const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"))
  expect(manifest.barWidget.aliases).toEqual(["stocks", "stonks", "ticker"])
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
  const bad = [
    ...[-1, 1.5, 21, "2", null].map(priceDigits => ({ priceDigits })),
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
