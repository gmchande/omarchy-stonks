import QtQuick
import "Fetch.js" as Fetch
import "Fundamentals.js" as Fundamentals
// Yahoo's market cap and P/E for the equities on screen, one at a time, kept
// for the day using an anonymous in-memory session cookie and crumb.
Item {
  id: root

  property var entries: ({})
  property var gate: null
  property var mayAsk: null
  // `Service.fundamentalsWanted`, in order (equity symbols).
  property var wanted: []
  // `now` wakes the feed; it reads `clock.wallSecond()`.
  property int now: 0
  property var clock: null
  // Kept strictly in memory: never saved, logged, or passed in argv.
  property string cookie: ""
  property string crumb: ""
  // Wall second until which fresh auth acquisition backs off after an auth
  // failure; cleared on refresh or when Yahoo answers again.
  property int authBlockedUntil: 0
  property var job: null
  property bool waitingForScreen: false
  property bool waitingForBudget: false
  // These wait for `retry` or to be wanted anew, so they aren't asked again
  // every second.
  property var failed: []

  readonly property bool busy: job !== null || wanted.some(root.due)

  onWantedChanged: look()
  onNowChanged: {
    if (waitingForBudget) sendWaiting()
    else look()
  }

  function wants(symbol) {
    return wanted.indexOf(symbol) >= 0
  }

  function due(symbol) {
    if (failed.indexOf(symbol) >= 0) return false
    var at = clock.wallSecond()
    if ((!cookie || !crumb) && at < authBlockedUntil) return false
    return Fundamentals.fundamentalsDue(entries[symbol], at)
  }

  function miss(symbol) {
    if (root.wants(symbol) && failed.indexOf(symbol) < 0) root.failed = failed.concat([symbol])
  }

  // A reader's refresh, or Yahoo answering again after a pause.
  function retry() {
    if (failed.length) root.failed = []
    root.authBlockedUntil = 0
    root.look()
  }

  // A parked request for a symbol no longer wanted goes without touching its
  // cache; an in-flight request finishes cleanly.
  function look() {
    var still = failed.filter(root.wants)
    if (still.length !== failed.length) root.failed = still
    if (job) {
      if ((waitingForScreen || waitingForBudget) && !root.wants(job.symbol)) root.done()
      return
    }
    var next = wanted.filter(root.due)[0]
    if (!next) return
    var needAuth = !cookie || !crumb
    root.job = { symbol: next, step: needAuth ? "cookie" : "quote", refreshedAuth: needAuth }
    root.run()
  }

  function run() {
    if (!job) return
    if (!root.wants(job.symbol)) {
      root.done()
      return
    }
    if (mayAsk && !mayAsk()) {
      root.waitingForScreen = true
      root.waitingForBudget = false
      return
    }
    root.waitingForScreen = false
    root.waitingForBudget = false
    if (gate && gate.take(1) === 0) {
      if (gate.paused) root.fail(job.symbol)
      else root.waitingForBudget = true
      return
    }
    if (job.step === "cookie") {
      fetchRun.send([Fundamentals.COOKIE_URL], Fetch.FUNDAMENTALS_CAP, { includeHeaders: true })
    } else if (job.step === "crumb") {
      fetchRun.send([Fundamentals.CRUMB_URL], Fetch.FUNDAMENTALS_CAP, { headers: ["Cookie: " + root.cookie] })
    } else {
      fetchRun.send([Fundamentals.quoteUrl(job.symbol, root.crumb)], Fetch.FUNDAMENTALS_CAP, { headers: ["Cookie: " + root.cookie] })
    }
  }

  function sendWaiting() {
    if (job && (waitingForScreen || waitingForBudget)) root.run()
  }

  function clearAuth(block) {
    root.cookie = ""
    root.crumb = ""
    if (block) root.authBlockedUntil = clock.wallSecond() + Fundamentals.AUTH_COOLDOWN
  }

  // A throw escaping here would leave the fetch under way, and no cap or P/E
  // would be asked for again until Stonks restarts.
  function receive(got) {
    if (!job) return
    var answer = got.length ? got[0] : null
    var step = job.step
    if (step === "cookie") {
      var ck = answer && (answer.kind === "ok" || answer.kind === "missing")
        ? Fundamentals.parseCookie(answer.body) : ""
      if (!ck) {
        root.clearAuth(!answer || (answer.kind !== "refused" && answer.kind !== "none"))
        root.fail(job.symbol)
        return
      }
      root.cookie = ck
      if (!root.wants(job.symbol)) { root.done(); return }
      root.job = Object.assign({}, job, { step: "crumb" })
      root.run()
      return
    }
    if (step === "crumb") {
      var cr = answer && answer.kind === "ok" ? Fundamentals.parseCrumb(answer.body) : ""
      if (!cr) {
        root.clearAuth(!answer || (answer.kind !== "refused" && answer.kind !== "none"))
        root.fail(job.symbol)
        return
      }
      root.crumb = cr
      if (!root.wants(job.symbol)) { root.done(); return }
      root.job = Object.assign({}, job, { step: "quote" })
      root.run()
      return
    }
    if (answer && (answer.status === 401 || answer.status === 403)) {
      root.clearAuth(job.refreshedAuth)
      if (!job.refreshedAuth) {
        if (root.wants(job.symbol)) {
          root.job = { symbol: job.symbol, step: "cookie", refreshedAuth: true }
          root.run()
        } else {
          root.done()
        }
        return
      }
      root.fail(job.symbol)
      return
    }
    var read = null
    try {
      var json = answer && answer.kind === "ok" ? JSON.parse(answer.body) : null
      read = Fundamentals.parseFundamentals(json, job.symbol)
    } catch (e) {
      read = null
    }
    if (!read) {
      root.fail(job.symbol)
      return
    }
    root.keep(job.symbol, { status: "ok", fundamentals: read, checkedAt: clock.wallSecond() })
    root.done()
  }

  // A failed fetch or empty 200 OK keeps any previously cached good cap and P/E.
  function fail(symbol) {
    root.miss(symbol)
    var prev = entries[symbol]
    if (prev && prev.fundamentals)
      root.keep(symbol, Object.assign({}, prev, { status: "failed" }))
    else
      root.keep(symbol, { status: "failed", fundamentals: null, checkedAt: 0 })
    root.done()
  }

  function keep(symbol, entry) {
    var next = Object.assign({}, entries)
    next[symbol] = entry
    root.entries = next
  }

  function done() {
    root.waitingForScreen = false
    root.waitingForBudget = false
    root.job = null
    root.look()
  }

  Connections {
    target: root.gate
    function onPausedChanged() {
      if (root.gate && root.gate.paused && root.waitingForBudget) root.sendWaiting()
    }
  }

  FetchRun {
    id: fetchRun
    gate: root.gate
    onEnded: function(got) { root.receive(got) }
  }
}
