import QtQuick
import "Fetch.js" as Fetch
import "History.js" as History
import "Market.js" as Market
import "Quote.js" as Quote
// History for the charts on show and those fetched ahead of a click.
// Charts fetched ahead go as one curl run, so a slow network makes them
// wait once, not once each. `entries` holds answers only; what is on its
// way is `wanted`, so asking changes nothing a reader sees until one lands.
Item {
  id: root

  property var entries: ({})
  property var gate: null
  property var mayAsk: null
  // The service's wall clock, so answers age by its time.
  property var clock: null
  function stamp() { return clock ? clock.wallSecond() : Math.floor(Date.now() / 1000) }
  // Exchanges whose listings trade in whole cents from $1.
  property var centExchanges: []
  property var wanted: null
  // Launched and not yet answered, its retry pause included.
  property var job: null
  property int attempts: 0
  // The job's curl was stopped; only the answers it got whole are kept.
  property bool stopped: false
  property bool waitingForScreen: false
  property bool waitingForBudget: false

  readonly property bool busy: job !== null || wanted !== null

  signal idle()
  // A chart asked for ahead got no good answer, and keeps none.
  signal missed(string key)

  function keyFor(symbol, range) {
    return History.historyKey(symbol, range)
  }

  function holds(request, key) {
    return !!request && request.charts.some(function(c) { return c.key === key })
  }
  function covers(request, next) {
    return !!request && !!next && next.ahead === request.ahead && next.range === request.range
      && next.charts.every(function(c) { return root.holds(request, c.key) })
  }

  // How many charts it holds, and those in use (`History.historiesKept`).
  readonly property int keep: 40
  property var inUse: []
  property var quoteFor: null
  property var calendars: null
  // Non-reactive LRU counter: mutated in place on hits so reads fire no signals.
  property var lru: ({ seq: 0, at: {} })
  function touch(key) { lru.at[key] = ++lru.seq }
  function setEntries(values) {
    for (var k in values) touch(k)
    var next = History.historiesKept(entries, values, inUse, keep, lru.at)
    for (var old in lru.at) if (!(old in next)) delete lru.at[old]
    root.entries = next
  }

  // `force` is a user's refresh.
  function request(symbol, range, force) {
    var normalizedSymbol = String(symbol || "").toUpperCase()
    if (!History.historyUrl(normalizedSymbol, range)) {
      root.clear()
      return
    }
    var key = keyFor(normalizedSymbol, range)
    if (wanted && !wanted.ahead && wanted.charts[0].key === key) return
    var now = root.stamp()
    var quote = quoteFor ? quoteFor(normalizedSymbol) : null
    var trading = !!quote && (quote.crypto || Market.inRegularSession(quote, now, calendars))
    if (!force && History.historyFresh(entries[key], now, quote, range, trading)) {
      touch(key)
      if (!wanted || !wanted.ahead || wanted.range !== range) root.want(null)
      return
    }
    root.want({ range: range, ahead: false, charts: [{ key: key, symbol: normalizedSymbol }] })
  }

  function requestAhead(symbols, range) {
    var charts = symbols.map(function(s) { return String(s || "").toUpperCase() })
      .filter(function(s) { return !!History.historyUrl(s, range) })
      .map(function(s) { return { key: keyFor(s, range), symbol: s } })
    if (charts.length > 0) root.want({ range: range, ahead: true, charts: charts })
  }

  // The day needs no history.
  function clear() {
    root.want(null)
  }

  function want(next) {
    root.wanted = next
    if (job && !covers(job, next)) {
      if (waitingForScreen || waitingForBudget || retryTimer.running || heldTimer.running) {
        retryTimer.stop()
        heldTimer.stop()
        root.endJob()
      } else if (!stopped) {
        // Its stream ends at once, and receive keeps what came whole.
        root.stopped = true
        fetchRun.stop()
      }
      return
    }
    root.sendNext()
  }

  function sendNext() {
    if (job) return
    if (!wanted) {
      root.idle()
      return
    }
    root.job = wanted
    root.attempts = 0
    root.run()
  }

  // While the gate holds the host, a chart to show fails a turn later: the
  // change that asked for it is still being told.
  function run() {
    if (mayAsk && !mayAsk()) { root.waitingForScreen = true; return }
    root.waitingForScreen = false
    root.waitingForBudget = false
    if (job.ahead) {
      var limit = Math.min(job.charts.length, Fetch.MOST_URLS)
      var granted = limit
      if (gate) {
        granted = 0
        while (granted < limit && gate.spare() && gate.take(1) === 1) granted++
      }
      if (granted === 0) {
        root.wanted = null
        root.endJob()
        return
      }
      if (granted < job.charts.length) {
        var cut = Object.assign({}, job, { charts: job.charts.slice(0, granted) })
        root.wanted = cut
        root.job = cut
      }
    } else if (gate && gate.take(1) === 0) {
      if (gate.paused) heldTimer.restart()
      else root.waitingForBudget = true
      return
    }
    root.attempts = attempts + 1
    var range = job.range
    fetchRun.send(job.charts.map(function(c) { return History.historyUrl(c.symbol, range) }), Fetch.HISTORY_CAP)
  }

  function sendWaiting() {
    if (job && (waitingForScreen || waitingForBudget)) root.run()
  }

  function endJob() {
    root.waitingForScreen = false
    root.waitingForBudget = false
    root.job = null
    root.attempts = 0
    root.stopped = false
    root.sendNext()
  }

  Connections {
    target: root.gate
    function onPausedChanged() {
      if (root.gate && root.gate.paused && root.waitingForBudget) root.run()
    }
  }

  function parse(answer, range) {
    if (!answer || answer.kind !== "ok") return null
    var body = answer.body
    answer.body = null
    try { return History.parseHistory(JSON.parse(body), range, root.centExchanges) } catch (e) { return null }
  }

  // Answers are read about 8 ms a turn, a two-year chart's in under 1 ms,
  // so a tall list's run ahead never holds the shell's thread for long.
  // While a chart draws itself in, charts fetched ahead wait.
  property bool holding: false
  onHoldingChanged: if (!holding && landing) landTimer.start()
  property var landing: null
  function receive(got) {
    var request = job
    root.landing = {
      request: request,
      answers: request.charts.map(function(c, i) { return got.filter(function(a) { return a.index === i })[0] || null }),
      histories: []
    }
    landTimer.start()
  }

  function landStep() {
    var job = landing
    if (holding && job.request.ahead) return
    var until = Date.now() + 8
    while (job.histories.length < job.answers.length && Date.now() < until)
      job.histories.push(root.parse(job.answers[job.histories.length], job.request.range))
    if (job.histories.length < job.answers.length) {
      landTimer.start()
      return
    }
    root.landing = null
    root.land(job.request, job.answers, job.histories)
  }

  function land(request, answers, histories) {
    if (stopped || !covers(request, wanted)) {
      // A click that stops a run ahead finds its chart here if it came.
      var kept = root.goodEntries(request, histories)
      if (wanted && !wanted.ahead && wanted.charts[0].key in kept) root.wanted = null
      if (Object.keys(kept).length > 0) root.setEntries(kept)
      root.endJob()
      return
    }
    var answer = answers[0]
    if (!request.ahead && !histories[0] && attempts < 2 && answer && (answer.kind === "bad" || answer.kind === "ok")) {
      retryTimer.restart()
      return
    }
    root.settle(histories)
  }

  function goodEntries(request, histories) {
    var now = root.stamp()
    var values = {}
    request.charts.forEach(function(chart, i) {
      var history = histories[i]
      if (!history) return
      var dropped = Quote.bucketTimes(history.droppedTimes)
      var previous = entries[chart.key]
      var previousDropped = Quote.bucketTimes(previous && previous.history
        ? previous.history.droppedTimes : null)
      if (dropped && dropped !== previousDropped)
        console.warn("stonks: " + chart.symbol + " " + request.range
          + " dropped stray buckets " + dropped)
      values[chart.key] = { status: "ok", history: history, receivedAt: now, answeredAt: now }
    })
    return values
  }

  function settle(histories) {
    var request = job
    // Cleared before `entries` changes: a reader may want the next chart at
    // once, and that want must stand.
    root.wanted = null
    var now = root.stamp()
    var values = root.goodEntries(request, histories)
    request.charts.forEach(function(chart, i) {
      if (histories[i]) return
      if (request.ahead) root.missed(chart.key)
      else values[chart.key] = { status: "failed", answeredAt: now }
    })
    if (Object.keys(values).length > 0) root.setEntries(values)
    root.endJob()
  }

  Timer {
    id: retryTimer
    interval: 2500
    onTriggered: root.run()
  }

  Timer {
    id: landTimer
    interval: 0
    onTriggered: root.landStep()
  }

  Timer {
    id: heldTimer
    interval: 0
    onTriggered: root.settle([null])
  }

  FetchRun {
    id: fetchRun
    gate: root.gate
    onEnded: function(got) { root.receive(got) }
  }
}
