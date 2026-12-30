import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { spawn, spawnSync } from "node:child_process"
import fs from "node:fs"
import https from "node:https"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import zlib from "node:zlib"
import { load } from "./load.js"

const Http = load("Http.js")
const Commands = load("Commands.js")
const DataEngine = load("DataEngine.js")

// Runs a real Commands.* argv array directly against the OS kernel and returns
// { status, stdout, stderr, elapsedMs }.
function runCmd(argv, opts = {}) {
  const t0 = Date.now()
  const res = spawnSync(argv[0], argv.slice(1), {
    input: opts.stdin,
    env: { ...process.env, ...(opts.env || {}) },
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024
  })
  return {
    status: res.status,
    signal: res.signal,
    stdout: res.stdout || "",
    stderr: res.stderr || "",
    elapsedMs: Date.now() - t0
  }
}

// Drives Http.sendBatch / DataEngine over the REAL Commands.curlFetch pipeline
// and REAL /usr/bin/curl binary (never a JS mock), splitting stdout on `\n`
// exactly as Quickshell's SplitParser does.
function makeRealCurlBatchTransport(envOverrides, onChildPid) {
  return function batchTransport(spec) {
    const argv = Commands.curlFetch(spec.urlCount, spec.totalCap)
    const child = spawn(argv[0], argv.slice(1), {
      env: { ...process.env, ...(envOverrides || {}) },
      stdio: ["pipe", "pipe", "pipe"]
    })
    if (onChildPid && child.pid) onChildPid(child.pid)
    let buf = ""
    let stopped = false
    child.stdout.setEncoding("utf8")
    child.stdout.on("data", chunk => {
      if (stopped) return
      buf += chunk
      let nl
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl)
        buf = buf.slice(nl + 1)
        if (spec.onLine) spec.onLine(line)
      }
    })
    child.on("close", () => {
      if (stopped) return
      if (buf.length > 0 && spec.onLine) spec.onLine(buf)
      buf = ""
      if (spec.onExit) spec.onExit()
    })
    if (spec.stdin) child.stdin.write(spec.stdin)
    child.stdin.end()
    return {
      stop() {
        if (stopped) return
        stopped = true
        try { child.kill("SIGTERM") } catch {}
      }
    }
  }
}

describe("Real OS, TLS, /proc, and filesystem adversarial security checks", () => {
  let tmpRoot = ""
  let shimDir = ""
  let caCertPath = ""
  let serverKey = ""
  let serverCert = ""
  let tlsServer = null
  let tlsPort = 0
  let canaryServer = null
  let canaryPort = 0
  let canaryConnections = 0
  let routeHandler = (_req, res) => { res.writeHead(404); res.end() }

  beforeAll(async () => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "stonks-sec-"))
    shimDir = path.join(tmpRoot, "shim")
    fs.mkdirSync(shimDir, { mode: 0o700 })

    // Generate ephemeral self-signed TLS cert for allowlisted test hosts.
    const keyPath = path.join(tmpRoot, "tls.key")
    caCertPath = path.join(tmpRoot, "tls.crt")
    const gen = spawnSync("openssl", [
      "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1",
      "-nodes", "-keyout", keyPath, "-out", caCertPath, "-days", "1",
      "-subj", "/CN=query1.finance.yahoo.com",
      "-addext", "subjectAltName=DNS:query1.finance.yahoo.com,DNS:query2.finance.yahoo.com,DNS:fc.yahoo.com,DNS:api.robinhood.com,DNS:raw.githubusercontent.com"
    ], { encoding: "utf8" })
    expect(gen.status).toBe(0)
    serverKey = fs.readFileSync(keyPath, "utf8")
    serverCert = fs.readFileSync(caCertPath, "utf8")

    // Canary TCP listener: ANY redirect follow or SSRF attempt increments canaryConnections.
    canaryServer = net.createServer(sock => {
      canaryConnections++
      sock.destroy()
    })
    await new Promise(resolve => canaryServer.listen(0, "127.0.0.1", resolve))
    canaryPort = canaryServer.address().port

    // Local HTTPS server speaking real TLS for the allowlisted domain names.
    tlsServer = https.createServer({ key: serverKey, cert: serverCert }, (req, res) => routeHandler(req, res))
    await new Promise(resolve => tlsServer.listen(0, "127.0.0.1", resolve))
    tlsPort = tlsServer.address().port

    // Thin wrapper invoking real /usr/bin/curl with `$1` (-q) still first,
    // routing all `:443` traffic hermetically to our local TLS server via
    // wildcard `--connect-to` so zero packets ever reach the real internet
    // and zero domain names appear on curl's command line.
    const realCurl = "/usr/bin/curl"
    const curlShim = path.join(shimDir, "curl")
    fs.writeFileSync(curlShim, [
      "#!/bin/sh",
      // $1 MUST be -q so ~/.curlrc disablement is tested authentically.
      "first=$1; shift",
      `exec ${realCurl} "$first" --cacert "${caCertPath}" --connect-to ":443:127.0.0.1:${tlsPort}" "$@"`
    ].join("\n") + "\n", { mode: 0o700 })
  })

  afterAll(async () => {
    if (tlsServer) await new Promise(resolve => tlsServer.close(resolve))
    if (canaryServer) await new Promise(resolve => canaryServer.close(resolve))
    if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true })
  })

  test("never follows 301/302/303/307/308 redirects (cross-host, scheme downgrade, or same-host), even with a hostile ~/.curlrc", async () => {
    canaryConnections = 0
    const hostileHome = path.join(tmpRoot, "hostile-home")
    fs.mkdirSync(hostileHome, { mode: 0o700 })
    // A user or attacker placing `location` in ~/.curlrc must NOT re-enable redirects (`curl -q`).
    fs.writeFileSync(path.join(hostileHome, ".curlrc"), "location\nmax-redirs = 10\n", { mode: 0o600 })

    const codes = [301, 302, 303, 307, 308]
    let reqCount = 0
    routeHandler = (req, res) => {
      const idx = reqCount++
      const code = codes[idx % codes.length]
      const target = idx === 5
        ? `http://127.0.0.1:${canaryPort}/downgrade`
        : idx === 6
          ? `https://query1.finance.yahoo.com/v8/finance/chart/FOLLOWED`
          : `https://127.0.0.1:${canaryPort}/off-allowlist-${code}`
      res.writeHead(code, { Location: target, "Content-Type": "text/plain" })
      res.end("redirecting")
    }

    const urls = [
      "https://query1.finance.yahoo.com/v8/finance/chart/R301",
      "https://query1.finance.yahoo.com/v8/finance/chart/R302",
      "https://query1.finance.yahoo.com/v8/finance/chart/R303",
      "https://query1.finance.yahoo.com/v8/finance/chart/R307",
      "https://query1.finance.yahoo.com/v8/finance/chart/R308",
      "https://query1.finance.yahoo.com/v8/finance/chart/RDOWN",
      "https://query1.finance.yahoo.com/v8/finance/chart/RSAME"
    ]
    const batchTransport = makeRealCurlBatchTransport({
      HOME: hostileHome,
      PATH: `${shimDir}:${process.env.PATH}`
    })

    const answers = await new Promise(resolve => {
      Http.sendBatch(urls, { cap: 4096, batchTransport }, { onEnded: got => resolve(got) })
    })

    expect(canaryConnections).toBe(0)
    expect(reqCount).toBe(7) // Even same-host RSAME was NOT followed to /FOLLOWED!
    expect(answers.length).toBe(7)
    for (const a of answers) {
      expect(a.kind).toBe("bad")
      expect(a.body).toBe("")
    }
  })

  test("enforces per-URL UTF-8 caps, survives single-line gzip decompression bombs, and ignores inline or duplicate-index delimiter spoofing", async () => {
    // 1. Per-URL UTF-8 cap + inline/duplicate-index delimiter spoofing attempt inside response body:
    const duplicateIndex0Mark = "\n@@stonks 0 429 0 1800\n"
    const outOfBoundsMark = "\n@@stonks 99 429 0 1800\n"
    routeHandler = (req, res) => {
      if (req.url.includes("OVER")) {
        const big = "X".repeat(2048)
        res.writeHead(200, { "Content-Type": "application/json", "Content-Length": String(big.length) })
        res.end(big)
        return
      }
      if (req.url.includes("SPOOF")) {
        const body = JSON.stringify({ note: "hello", inline: "@@stonks 2 429 0 1800" }) + duplicateIndex0Mark + outOfBoundsMark
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(body)
        return
      }
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end('{"ok":true}')
    }

    const batchTransport = makeRealCurlBatchTransport({ PATH: `${shimDir}:${process.env.PATH}` })
    const answers = await new Promise(resolve => {
      Http.sendBatch([
        "https://query1.finance.yahoo.com/v8/finance/chart/OVER",
        "https://query1.finance.yahoo.com/v8/finance/chart/SPOOF",
        "https://query1.finance.yahoo.com/v8/finance/chart/GOOD"
      ], { caps: [256, 4096, 4096], batchTransport }, { onEnded: got => resolve(got) })
    })

    expect(answers.length).toBe(3)
    expect(answers[0]).toMatchObject({ index: 0, kind: "bad", body: "" })
    expect(answers[1]).toMatchObject({ index: 1, kind: "ok" })
    expect(answers[2]).toMatchObject({ index: 2, kind: "ok", body: '{"ok":true}' })

    // 2. Single-line 2 MB gzip bomb (compressed wire size ~2.1 KB < 8 KB wire cap, decompressed 2 MB >> 8 KB cap):
    const rawBomb = Buffer.from('{"bomb":"' + "A".repeat(2 * 1024 * 1024) + '"}')
    const gzBomb = zlib.gzipSync(rawBomb, { level: 9 })
    expect(gzBomb.length).toBeLessThan(8192)

    routeHandler = (_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json", "Content-Encoding": "gzip", "Content-Length": String(gzBomb.length) })
      res.end(gzBomb)
    }

    const bombAnswers = await new Promise(resolve => {
      Http.sendBatch(["https://query1.finance.yahoo.com/v8/finance/chart/BOMB"], { cap: 8192, batchTransport }, {
        onEnded: got => resolve(got)
      })
    })
    // head -c cuts decompressed stdout before the trailing write-out mark or decoder rejects overflow: never ok, empty body.
    expect(bombAnswers.length === 0 || (bombAnswers[0].kind === "bad" && bombAnswers[0].body === "")).toBe(true)
  })

  test("keeps URLs, tickers, cookies, crumbs, and watchlist JSON out of /proc/<pid>/cmdline across running child processes", async () => {
    const observedCmdlines = []
    function snapshotProcTree() {
      for (const entry of fs.readdirSync("/proc")) {
        if (!/^\d+$/.test(entry)) continue
        try {
          const stat = fs.statSync(`/proc/${entry}`)
          if (stat.uid !== process.getuid()) continue
          const raw = fs.readFileSync(`/proc/${entry}/cmdline`, "utf8").replace(/\0/g, " ")
          if (raw.includes("curl") || raw.includes("STONKS") || raw.includes("grvc.stonks")) observedCmdlines.push(raw)
        } catch {}
      }
    }

    routeHandler = (_req, res) => {
      snapshotProcTree()
      setTimeout(() => {
        snapshotProcTree()
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end('{"ok":1}')
      }, 80)
    }

    const batchTransport = makeRealCurlBatchTransport({ PATH: `${shimDir}:${process.env.PATH}` })
    const secretSym = "PRIVTICKER99"
    await new Promise(resolve => {
      Http.sendBatch([`https://query1.finance.yahoo.com/v8/finance/chart/${secretSym}`], {
        cap: 4096,
        headers: ["Cookie: A3=SECRET_SESSION_COOKIE_777"],
        batchTransport
      }, { onEnded: resolve })
    })

    expect(observedCmdlines.length).toBeGreaterThan(0)
    for (const cmdline of observedCmdlines) {
      expect(cmdline).not.toContain(secretSym)
      expect(cmdline).not.toContain("SECRET_SESSION_COOKIE_777")
      expect(cmdline).not.toContain("yahoo.com")
    }
  })

  test("completes real Yahoo fc.yahoo.com cookie -> crumb -> fundamentals flow over real curl while ignoring body Set-Cookie spoofing", async () => {
    let sawCrumbCookie = ""
    let sawQuoteCookie = ""
    routeHandler = (req, res) => {
      const host = (req.headers.host || "").toLowerCase()
      if (host === "fc.yahoo.com") {
        // Real header sets A3=goodcookie; HTML body tries to spoof Set-Cookie: A3=evilbody.
        res.writeHead(404, {
          "Content-Type": "text/html",
          "Set-Cookie": "A3=goodcookie123; Domain=.yahoo.com; Path=/; Secure; HttpOnly"
        })
        res.end("<html>\r\nSet-Cookie: A3=evilbody\r\n</html>")
        return
      }
      if (req.url.startsWith("/v1/test/getcrumb")) {
        sawCrumbCookie = req.headers.cookie || ""
        res.writeHead(200, { "Content-Type": "text/plain" })
        res.end("realCrumb42")
        return
      }
      if (req.url.startsWith("/v7/finance/quote")) {
        sawQuoteCookie = req.headers.cookie || ""
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(JSON.stringify({
          quoteResponse: {
            result: [{ symbol: "AAPL", quoteType: "EQUITY", currency: "USD", regularMarketPrice: 225, marketCap: 3.4e12, trailingPE: 34.2 }],
            error: null
          }
        }))
        return
      }
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(JSON.stringify({
        chart: {
          result: [{
            meta: { symbol: "AAPL", instrumentType: "EQUITY", currency: "USD", exchangeName: "NMS", exchangeTimezoneName: "America/New_York", gmtoffset: -18000, regularMarketPrice: 225, regularMarketTime: 1700000000, chartPreviousClose: 220 },
            timestamp: [1700000000],
            indicators: { quote: [{ open: [222], high: [226], low: [221], close: [225], volume: [1000] }] }
          }]
        }
      }))
    }

    const batchTransport = makeRealCurlBatchTransport({ PATH: `${shimDir}:${process.env.PATH}` })
    let landedFund = null
    const engine = DataEngine.createEngine({
      host: {
        now: () => 1700000100,
        nowMs: () => Date.now(),
        after: (ms, fn) => { const id = setTimeout(fn, ms); return () => clearTimeout(id) },
        batchTransport,
        warn: () => {}
      },
      mayAsk: () => true,
      mayAskFundamentals: () => true,
      onChange: () => {
        const f = engine.snapshot().fundamentals.AAPL
        if (f && f.status === "ok") landedFund = f
      }
    })
    engine.setSymbols(["AAPL"])
    engine.setWatched(["AAPL"])
    engine.setCharted(["AAPL"])
    engine.setFundamentalsWanted(["AAPL"], ["AAPL"])
    engine.setReady(true)
    engine.askQuotes(["AAPL"], 1700000100, false)

    const deadline = Date.now() + 5000
    while (!landedFund && Date.now() < deadline) await new Promise(r => setTimeout(r, 25))
    engine.destroy()

    expect(landedFund).not.toBeNull()
    expect(sawCrumbCookie).toBe("A3=goodcookie123")
    expect(sawQuoteCookie).toBe("A3=goodcookie123")
    expect(landedFund.fundamentals.pe.ratio).toBe(34.2)
  })

  test("supports stowed/linked config and cache homes while refusing leaf cache symlinks, FIFOs, read-only watchlists, and concurrent write races", () => {
    const box = path.join(tmpRoot, "fs-box")
    const realOutside = path.join(box, "outside")
    const canary = path.join(realOutside, "canary.txt")
    fs.mkdirSync(realOutside, { recursive: true, mode: 0o700 })
    fs.writeFileSync(canary, "DO_NOT_TOUCH", { mode: 0o644 })

    // 1. Stowed/dotfiles-linked ~/.config and SSD-linked ~/.cache parents work cleanly,
    //    while a symlinked plugin cache leaf folder (`grvc.stonks -> outside`) or leaf file (`quotes.json -> canary`) is refused!
    const realCacheDisk = path.join(box, "cache-disk")
    fs.mkdirSync(realCacheDisk, { recursive: true, mode: 0o700 })
    const linkedCacheHome = path.join(box, "linked-cache-home")
    fs.symlinkSync(realCacheDisk, linkedCacheHome)
    const okPluginCache = path.join(linkedCacheHome, "grvc.stonks")
    const okQuotes = path.join(okPluginCache, "quotes.json")
    expect(runCmd(Commands.privateCache(okPluginCache, okQuotes)).status).toBe(0)
    fs.writeFileSync(okQuotes, '{"version":1}\n', { mode: 0o600 })
    expect(runCmd(Commands.readSaved(okQuotes, 1024)).status).toBe(0)

    const evilLeafCache = path.join(linkedCacheHome, "evil.stonks")
    fs.symlinkSync(realOutside, evilLeafCache)
    expect(runCmd(Commands.privateCache(evilLeafCache, path.join(evilLeafCache, "quotes.json"))).status).not.toBe(0)
    expect(runCmd(Commands.readSaved(path.join(evilLeafCache, "canary.txt"), 1024)).status).toBe(4)
    expect(runCmd(Commands.screenshotPrepare("aapl", "2026-12-27_01-00-00", "", path.join(box, "pics"), "", evilLeafCache)).status).not.toBe(0)
    expect(fs.readFileSync(canary, "utf8")).toBe("DO_NOT_TOUCH")

    // 2. Real plugin cache dir, leaf symlink (`quotes.json -> canary.txt`): privateCache and readSaved refuse without chmodding or reading canary.
    const cleanCache = path.join(box, "clean-cache", "grvc.stonks")
    fs.mkdirSync(cleanCache, { recursive: true, mode: 0o700 })
    const symQuotes = path.join(cleanCache, "quotes.json")
    fs.symlinkSync(canary, symQuotes)
    expect(runCmd(Commands.privateCache(cleanCache, symQuotes)).status).not.toBe(0)
    expect(runCmd(Commands.readSaved(symQuotes, 1024)).status).toBe(4)
    expect(fs.statSync(canary).mode & 0o777).toBe(0o644)

    // 3. Stowed/linked ~/.config/omarchy works for watchlists, and a symlinked watchlist file owned by the user works too.
    const dotfilesDir = path.join(box, "dotfiles")
    fs.mkdirSync(dotfilesDir, { recursive: true, mode: 0o700 })
    const stowedOmarchy = path.join(box, "stowed-omarchy")
    fs.symlinkSync(dotfilesDir, stowedOmarchy)
    const stowedLists = path.join(stowedOmarchy, "grvc.stonks.json")
    fs.writeFileSync(path.join(dotfilesDir, "grvc.stonks.json"), '{"symbols":["NVDA"]}\n', { mode: 0o600 })
    expect(runCmd(Commands.readLists(stowedLists, 131072)).status).toBe(0)

    // 4. Non-blocking FIFO refusal (< 1.5 s, well under the 5 s timeout) on readLists & readSaved.
    const realCfgDir = path.join(box, "real-config")
    fs.mkdirSync(realCfgDir, { recursive: true, mode: 0o700 })
    const fifoPath = path.join(realCfgDir, "fifo.json")
    expect(spawnSync("mkfifo", [fifoPath]).status).toBe(0)
    const rFifo1 = runCmd(Commands.readLists(fifoPath, 131072))
    const rFifo2 = runCmd(Commands.readSaved(fifoPath, 65536))
    expect(rFifo1.status).toBe(4)
    expect(rFifo1.elapsedMs).toBeLessThan(1500)
    expect(rFifo2.status).toBe(4)
    expect(rFifo2.elapsedMs).toBeLessThan(1500)

    // 5. Read-only watchlist (0400) & concurrent external edit protection via mv --exchange.
    const listsPath = path.join(realCfgDir, "grvc.stonks.json")
    const createRes = runCmd(Commands.publishLists(listsPath, "create"), {
      env: { STONKS_TEXT: '{"symbols":["NVDA"]}\n' }
    })
    expect(createRes.status).toBe(0)
    const rev1 = Commands.readPublishedLists(createRes.stdout)
    expect(rev1).not.toBe("")

    // Concurrent external edit invalidates STONKS_REV -> exits 2 (conflict) and keeps external edit intact!
    fs.writeFileSync(listsPath, '{"symbols":["NVDA","EXTERNAL"]}\n', { mode: 0o600 })
    const staleReplace = runCmd(Commands.publishLists(listsPath, "replace"), {
      env: { STONKS_TEXT: '{"symbols":["STALE"]}\n', STONKS_REV: rev1 }
    })
    expect(staleReplace.status).toBe(2)
    expect(fs.readFileSync(listsPath, "utf8")).toContain("EXTERNAL")

    // Read-only 0400 watchlist is never clobbered or force-replaced!
    fs.chmodSync(listsPath, 0o400)
    const roRead = runCmd(Commands.readLists(listsPath, 131072))
    expect(roRead.status).toBe(0)
    const roAns = Commands.readListsAnswer(roRead.status, Buffer.byteLength(roRead.stdout), roRead.stdout, roRead.stderr, 131072)
    expect(roAns.kind).toBe("ok")
    expect(roAns.writable).toBe(false)
    const roReplace = runCmd(Commands.publishLists(listsPath, "replace"), {
      env: { STONKS_TEXT: '{"symbols":["OVERWRITE"]}\n', STONKS_REV: roAns.rev }
    })
    expect(roReplace.status).toBe(1)
    expect(fs.readFileSync(listsPath, "utf8")).toContain("EXTERNAL")
    fs.chmodSync(listsPath, 0o600)

    // 6. Abandoned screenshot staging files (>10 min old) are pruned safely without touching active takes or symlinks,
    //    and screenshotDiscard removes only empty reservations.
    const shotCache = path.join(box, "shot-cache", "grvc.stonks")
    const picsDir = path.join(box, "pics")
    fs.mkdirSync(shotCache, { recursive: true, mode: 0o700 })
    const staleShot = path.join(shotCache, "shot-nvda-2026-12-26_00-00-00.png")
    const freshShot = path.join(shotCache, "shot-msft-2026-12-27_01-00-00.png")
    const linkShot = path.join(shotCache, "shot-evil-2026-12-26_00-00-00.png")
    fs.writeFileSync(staleShot, "stale", { mode: 0o600 })
    const oldTime = new Date(Date.now() - 20 * 60 * 1000)
    fs.utimesSync(staleShot, oldTime, oldTime)
    fs.writeFileSync(freshShot, "fresh", { mode: 0o600 })
    fs.symlinkSync(canary, linkShot)

    const prep = runCmd(Commands.screenshotPrepare("aapl", "2026-12-27_01-30-00", "", picsDir, "", shotCache))
    expect(prep.status).toBe(0)
    const parsedPrep = Commands.readScreenshotPrepare(prep.stdout)
    expect(parsedPrep).not.toBeNull()
    expect(fs.existsSync(staleShot)).toBe(false)
    expect(fs.existsSync(freshShot)).toBe(true)
    expect(fs.readFileSync(canary, "utf8")).toBe("DO_NOT_TOUCH")
    expect(runCmd(Commands.screenshotDiscard(freshShot)).status).not.toBe(0)
    expect(fs.existsSync(freshShot)).toBe(true)
    expect(runCmd(Commands.screenshotDiscard(parsedPrep.stage)).status).toBe(0)
    expect(fs.existsSync(parsedPrep.stage)).toBe(false)
  })
})
