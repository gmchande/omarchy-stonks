import {test, expect} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync, chmodSync, existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {load} from './load.js'

const Asks = load("Asks.js")
const Quote = load("Quote.js")
const calendars = JSON.parse(readFileSync(join(import.meta.dir, "../calendars.json"), "utf8"))
const fx = { symbol: "EURUSD=X", instrumentType: "CURRENCY", exchange: "FX" }
const gold = { symbol: "GC=F", instrumentType: "FUTURE", exchange: "COMEX" }
const es = { symbol: "ES=F", instrumentType: "FUTURE", exchange: "CME" }
const utc = time => Date.parse(time + ":00Z") / 1000
const quiet = (quote, receivedAt, now) => Asks.quietUntil(quote, receivedAt, now, Asks.calendarsAt(calendars, now)(quote))
const answered = t => ({ status: "ok", receivedAt: t, answeredAt: t })

test("settled FX and Globex rows wait for Sunday's New York open across both clock changes", () => {
  for (const [close, sunday] of [
    [utc("2026-03-06T22:00"), utc("2026-03-08T21:00")],
    [utc("2026-10-30T21:00"), utc("2026-11-01T22:00")]
  ]) {
    const settled = close + Quote.SETTLED
    for (const [quote, open] of [[fx, sunday], [gold, sunday + 3600], [es, sunday + 3600]]) {
      for (const now of [settled, close + 86400, open - 1]) {
        expect(quiet(quote, settled - 1, now)).toBe(0)
        expect(quiet(quote, settled, now)).toBe(open)
      }
      expect(quiet(quote, settled, open)).toBe(0)
    }
  }
})

test("Globex rests after the settled close until 18:00, while FX keeps trading", () => {
  const close = utc("2026-12-22T22:00")
  const open = close + 3600
  const settled = close + Quote.SETTLED
  const rows = { fx, es }
  const due = (now, last) => Asks.quotesDue(["fx", "es"], { fx: answered(now - 60), es: answered(last) },
    {}, rows, [], "", now, 60, Asks.calendarsAt(calendars, now))
  expect(due(close - 1, close - 61).due).toEqual(["fx", "es"])
  expect(due(settled, close).due).toEqual(["fx", "es"])
  expect(quiet(es, settled - 1, open - 1)).toBe(0)
  expect(quiet(es, settled, settled)).toBe(open)
  expect(due(open - 1, settled)).toEqual({ due: ["fx"], next: open })
  expect(due(open, settled).due).toEqual(["fx", "es"])
  expect(due(open + 60, open).due).toEqual(["fx", "es"])
})

// Invoke the actual fake executable: a helper that validates addresses but
// is never called by curl would leave the harnesses blind.
test('fake curl rejects a wrong host, route or vendor query and records it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stonks-url-'))
  try {
    const state = join(dir,'state'), fixtures = join(dir,'fixtures')
    mkdirSync(state); mkdirSync(join(fixtures,'fundamentals'), { recursive: true })
    writeFileSync(join(fixtures,'aapl.json'), '{"chart":{"result":[{"meta":{"symbol":"AAPL"}}]}}')
    writeFileSync(join(fixtures,'fundamentals/quote-aapl.json'), '{"quoteResponse":{"result":[{"symbol":"AAPL","quoteType":"EQUITY","marketCap":4e12}],"error":null}}')
    const call = (url, env = {}, args = [], stdin = undefined) => Bun.spawnSync(['bash',join(import.meta.dir,'qml/bin/curl'),...args,...(url ? [url] : [])], {
      env:{...process.env,STONKS_FAKE_STATE:state,STONKS_FIXTURES:fixtures,...env}, stdout:'pipe',stderr:'pipe',
      ...(stdin !== undefined ? { stdin: new Blob([stdin]) } : {})
    })
    const correct = 'https://query1.finance.yahoo.com/v8/finance/chart/AAPL?range=1d&interval=5m&includePrePost=true'
    const got = call(correct)
    expect(got.exitCode).toBe(0)
    expect(JSON.parse(got.stdout.toString()).chart.result[0].meta.symbol).toBe('AAPL')
    expect(call(correct.replace('range=1d&interval=5m','interval=5m&range=1d')).stdout.toString()).toBe(got.stdout.toString())
    // Cookie, crumb, and v7/finance/quote routes pass validation and enforce auth via -K -.
    const fields = 'symbol,quoteType,currency,regularMarketPrice,marketCap,epsTrailingTwelveMonths,trailingPE,revenue,financialCurrency'
    const cookieRes = call(null, {}, ['-K', '-'], 'include\nurl = "https://fc.yahoo.com"\n')
    expect(cookieRes.exitCode).toBe(0)
    expect(cookieRes.stdout.toString()).toContain('set-cookie: A3=fake-cookie-1;')
    const crumbRes = call(null, {}, ['-K', '-'], 'header = "Cookie: A3=fake-cookie-1"\nurl = "https://query1.finance.yahoo.com/v1/test/getcrumb"\n')
    expect(crumbRes.exitCode).toBe(0)
    expect(crumbRes.stdout.toString()).toBe('fake-crumb-1')
    const quoteUrl = `https://query1.finance.yahoo.com/v7/finance/quote?symbols=AAPL&fields=${fields}&crumb=fake-crumb-1`
    const quoteRes = call(null, {}, ['-K', '-'], `header = "Cookie: A3=fake-cookie-1"\nurl = "${quoteUrl}"\n`)
    expect(quoteRes.exitCode).toBe(0)
    expect(JSON.parse(quoteRes.stdout.toString()).quoteResponse.result[0].symbol).toBe('AAPL')
    // Missing/wrong cookie on quote returns 401 (Unauthorized) rather than 200.
    const unauth = call(null, {}, ['-w', '\n@@stonks %{urlnum} %{http_code} %{exitcode} \n', '-K', '-'], `url = "${quoteUrl}"\n`)
    expect(unauth.stdout.toString()).toContain('@@stonks 0 401 0 ')
    for (const bad of [correct.replace('query1.finance.yahoo.com','not-yahoo.invalid'), correct.replace('/v8/','/v9/'),
      correct.replace('range=1d','range=nonsense'),correct.replace('interval=5m','interval=1h'),correct.replace('includePrePost=true','includePrePost=false'),
      correct+'&range=1d',correct+'&unknown=true',
      'https://fc.yahoo.com/extra',
      'https://query1.finance.yahoo.com/v1/test/getcrumb?extra=1',
      `https://query1.finance.yahoo.com/v7/finance/quote?symbols=AAPL&crumb=abc`,
      `https://query1.finance.yahoo.com/v7/finance/quote?symbols=AAPL&fields=marketCap&crumb=abc`,
      `https://query1.finance.yahoo.com/v7/finance/quote?symbols=AAPL,MSFT&fields=${fields}&crumb=abc`,
      'https://query1.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/AAPL?type=trailingMarketCap&period1=1&period2=2',
      'https://query1.finance.yahoo.com/v8/finance/chart/USDCAD%3DX?range=1d&interval=1d',
      'https://query1.finance.yahoo.com/v8/finance/chart/AAPL?interval=1d&period1=1&period2=2']) {
      expect(call(bad).exitCode, bad).not.toBe(0)
      expect(existsSync(join(state,'unexpected.requests'))).toBe(true)
      expect(readFileSync(join(state,'unexpected.requests'),'utf8')).toContain(bad)
    }
    rmSync(join(state,'unexpected.requests'))
    const bin=join(dir,'bin'); mkdirSync(bin)
    writeFileSync(join(bin,'bun'),'#!/usr/bin/env bash\nexit 2\n'); chmodSync(join(bin,'bun'),0o755)
    expect(call(correct,{PATH:bin+':'+process.env.PATH}).exitCode).not.toBe(0)
    expect(existsSync(join(state,'unexpected.requests'))).toBe(true)
    expect(readFileSync(join(state,'unexpected.requests'),'utf8')).toContain('validator failed: '+correct)
  } finally { rmSync(dir,{recursive:true,force:true}) }
})
