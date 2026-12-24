pragma ComponentBehavior: Bound

import QtQuick
import Quickshell
import Quickshell.Io
import "Commands.js" as Commands
import "Quote.js" as Quote

// Cached quotes (quotes.json) and serialized async cache file writer over
// native Quickshell FileView. Zero subprocess forks at boot or on steady-state
// writes; sets the cache directory to 0700 once when newly created.
Item {
  id: root

  property string pluginId: ""
  property var quoteFeed: null
  property var clock: null
  property bool listsReady: false
  property bool opening: false
  property bool answering: true

  readonly property string folder: pluginId ? (Quickshell.env("XDG_CACHE_HOME") || Quickshell.env("HOME") + "/.cache") + "/" + pluginId : ""
  readonly property string path: folder ? folder + "/quotes.json" : ""
  readonly property int cap: 16777216

  // Shared async-write surface (also used by `Sounds` as `service.files`).
  property bool made: true
  property bool failed: false
  property bool dirPrivate: false
  property bool dirRetried: false
  property bool asyncWriting: false
  property var asyncQueued: Object.create(null)
  property var activeWrite: null
  property int asyncGen: 0
  property bool destroying: false

  property var savedAnswer: null
  property bool seeded: false

  Component.onDestruction: { root.destroying = true; textStep.stop() }
  function makeFolder() {}

  // ---- Boot seed read (zero OS forks)

  FileView {
    id: reader
    path: root.path
    preload: true
    blockLoading: false
    printErrors: false
    onLoaded: {
      if (root.destroying) return
      var bytes = reader.data().byteLength
      var text = bytes <= root.cap ? String(reader.text() || "") : ""
      root.dirPrivate = true
      root.dirRetried = true
      root.savedAnswer = { text: text }
      reader.path = ""
      root.seed()
    }
    onLoadFailed: {
      if (root.destroying) return
      root.savedAnswer = { text: "" }
      reader.path = ""
      root.seed()
    }
  }

  function seed() {
    if (!root.listsReady || root.savedAnswer === null || root.seeded || !root.quoteFeed) return
    var text = root.savedAnswer.text || ""
    root.savedAnswer = null
    root.quoteFeed.seed(root.parseSaved(text))
    root.unsaved = false
    root.seeded = true
  }

  function parseSaved(text) {
    try {
      var parsed = JSON.parse(text)
      return parsed && parsed.version === 1 && parsed.quotes ? Quote.keptQuotes(parsed.quotes) : {}
    } catch (e) {
      return {}
    }
  }

  // ---- Serialized async FileView writer (0 forks when cache folder exists)

  function writeAsync(filePath, data, done) {
    if (root.destroying || root.folder === "" || !filePath) {
      if (done) done(false)
      return
    }
    startOrQueueAsync(filePath, data, done ? [done] : [])
  }

  function startOrQueueAsync(filePath, data, callbacks) {
    if (root.asyncWriting) {
      var entry = root.asyncQueued[filePath]
      if (entry) { entry.data = data; entry.callbacks = entry.callbacks.concat(callbacks) }
      else root.asyncQueued[filePath] = { data: data, callbacks: callbacks.slice() }
      return
    }
    root.asyncWriting = true
    root.asyncGen++
    root.failed = false
    root.activeWrite = { path: filePath, data: data, callbacks: callbacks.slice() }
    asyncFile.path = ""
    asyncFile.path = filePath
    if (typeof data === "string") asyncFile.setText(data)
    else asyncFile.setData(data)
  }

  function finishAsync(gen) {
    if (!root || root.destroying || root.asyncGen !== gen) return
    root.asyncWriting = false
    var queued = Object.keys(root.asyncQueued)
    if (queued.length === 0) { asyncFile.path = ""; return }
    var nextPath = queued[0]
    var nextEntry = root.asyncQueued[nextPath]
    delete root.asyncQueued[nextPath]
    startOrQueueAsync(nextPath, nextEntry.data, nextEntry.callbacks)
  }

  FileView {
    id: asyncFile
    preload: false
    blockWrites: false
    atomicWrites: true
    onSaved: {
      if (root.destroying) return
      var gen = root.asyncGen
      var cbs = root.activeWrite ? root.activeWrite.callbacks : []
      root.activeWrite = null
      if (!root.dirPrivate && !dirProc.running) {
        root.dirPrivate = true
        dirProc.retrying = false
        dirProc.running = true
      }
      root.dirRetried = true
      for (var i = 0; i < cbs.length; i++) cbs[i](true)
      Qt.callLater(function() { if (root) root.finishAsync(gen) })
    }
    onSaveFailed: {
      if (root.destroying) return
      if (!root.dirRetried && root.activeWrite && !dirProc.running) {
        root.dirRetried = true
        root.dirPrivate = true
        dirProc.retrying = true
        dirProc.running = true
        return
      }
      var gen = root.asyncGen
      var cbs = root.activeWrite ? root.activeWrite.callbacks : []
      root.activeWrite = null
      root.failed = true
      for (var i = 0; i < cbs.length; i++) cbs[i](false)
      Qt.callLater(function() { if (root) root.finishAsync(gen) })
    }
  }

  // Ensures 0700 once when creating a new cache dir (or on first write failure).
  Process {
    id: dirProc
    property bool retrying: false
    property int code: -1
    command: root.folder !== "" ? Commands.bounded(5, ["sh", "-c", "mkdir -p -m 700 -- \"$1\" && chmod 700 -- \"$1\"", "sh", root.folder]) : []
    onExited: function(code) { dirProc.code = code }
    onRunningChanged: {
      if (running || root.destroying || !dirProc.retrying) return
      dirProc.retrying = false
      var job = root.activeWrite
      if (dirProc.code === 0 && job) {
        asyncFile.path = ""
        asyncFile.path = job.path
        if (typeof job.data === "string") asyncFile.setText(job.data)
        else asyncFile.setData(job.data)
        return
      }
      var gen = root.asyncGen
      var cbs = job ? job.callbacks : []
      root.activeWrite = null
      root.failed = true
      for (var i = 0; i < cbs.length; i++) cbs[i](false)
      Qt.callLater(function() { if (root) root.finishAsync(gen) })
    }
  }

  // ---- Periodic quote cache serialization (4 ms chunks)

  property bool unsaved: false
  property int savedAt: 0
  property var waitsFor: null
  property bool answeredOnce: false

  Connections {
    target: root.quoteFeed
    function onQuotesChanged() { root.unsaved = true }
    function onEntriesChanged() {
      if (!root.answeredOnce) {
        root.answeredOnce = Object.keys(root.quoteFeed.entries).some(function(s) {
          return root.quoteFeed.entries[s].status === "ok"
        })
      }
    }
  }
  onOpeningChanged: if (root.opening) root.waitsFor = null

  function flush() {
    var feed = root.quoteFeed
    var now = root.clock ? root.clock.now : 0
    if (!feed || !root.unsaved || (root.savedAt && now - root.savedAt < 10 * 60)) return
    if (!root.answeredOnce || root.opening || feed.holding) return
    if (!root.waitsFor) root.waitsFor = { runs: feed.landing.slice(), asked: Object.assign({}, feed.asked) }
    var waits = root.waitsFor
    if (waits.runs.some(function(run) { return feed.landing.indexOf(run) >= 0 })
      || (root.answering && Object.keys(waits.asked).some(function(s) { return feed.asked[s] === waits.asked[s] }))) return
    root.waitsFor = null
    root.unsaved = false
    root.savedAt = now
    root.write()
  }

  readonly property var quoteTexts: ({ by: {} })
  Timer { id: textStep; interval: 0; onTriggered: root.write() }

  function write() {
    if (root.destroying || !root.quoteFeed || root.path === "") return
    var until = Date.now() + 4
    var by = root.quoteTexts.by
    var quotes = root.quoteFeed.quotes
    var held = root.quoteFeed.symbols.filter(function(s) { return !!quotes[s] })
    var stale = held.filter(function(s) { return !by[s] || by[s].quote !== quotes[s] })
    if (stale.length > 0) {
      for (var i = 0; i < stale.length && Date.now() < until; i++)
        by[stale[i]] = { quote: quotes[stale[i]], text: JSON.stringify(quotes[stale[i]]) }
      textStep.start()
      return
    }
    var entries = root.quoteFeed.entries
    var kept = {}
    var saved = held.map(function(s) {
      kept[s] = by[s]
      return JSON.stringify(s) + ':{"quote":' + by[s].text + ',"receivedAt":' + JSON.stringify((entries[s] || {}).receivedAt || 0) + "}"
    })
    root.quoteTexts.by = kept
    root.writeAsync(root.path, '{"version":1,"quotes":{' + saved.join(",") + "}}\n")
  }
}
