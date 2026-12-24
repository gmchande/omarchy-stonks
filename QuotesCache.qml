pragma ComponentBehavior: Bound

import QtQuick
import Quickshell
import Quickshell.Io
import "Commands.js" as Commands
import "Quote.js" as Quote

// Cached quotes (quotes.json) and owner-only async cache file writer over
// native Quickshell FileView. Zero subprocess forks at boot: reads quotes.json
// directly via async FileView, checks non-symlink 0700 folder + non-symlink
// target file lazily before the first write to each path, and skips chmod when
// an existing 0600 file is atomically replaced in place.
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

  // Cache-folder & async-write state (also consumed by `Sounds` as `service.files`).
  property bool made: false
  property bool ready: true
  property bool failed: false
  readonly property var secured: ({})
  readonly property var verified: ({})
  property var prepQueue: []
  property string prepPath: ""
  property var heldAsync: Object.create(null)
  property bool asyncWriting: false
  property var asyncQueued: Object.create(null)
  property var asyncCallbacks: []
  property int asyncGen: 0
  property var chmodQueue: []
  property var chmodActive: []
  property bool destroying: false

  property var savedAnswer: null
  property bool seeded: false

  Component.onDestruction: {
    root.destroying = true
    textStep.stop()
  }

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

  // ---- Serialized async FileView writer (shared with Sounds)

  function queueAsync(map, filePath, data, callbacks) {
    var entry = map[filePath]
    if (entry) {
      entry.data = data
      entry.callbacks = entry.callbacks.concat(callbacks)
    } else {
      map[filePath] = { data: data, callbacks: callbacks.slice() }
    }
  }

  function writeAsync(filePath, data, done) {
    if (root.destroying || root.folder === "" || !filePath) {
      if (done) done(false)
      return
    }
    startOrQueueAsync(filePath, data, done ? [done] : [])
  }

  function startOrQueueAsync(filePath, data, callbacks) {
    if (!root.made || !root.verified[filePath]) {
      queueAsync(root.heldAsync, filePath, data, callbacks)
      if (root.prepQueue.indexOf(filePath) < 0 && root.prepPath !== filePath) {
        root.prepQueue = root.prepQueue.concat([filePath])
      }
      nextPrep()
      return
    }
    if (root.asyncWriting) {
      queueAsync(root.asyncQueued, filePath, data, callbacks)
      return
    }
    root.asyncWriting = true
    root.asyncGen++
    root.failed = false
    root.asyncCallbacks = callbacks.slice()
    asyncFile.path = ""
    asyncFile.path = filePath
    if (typeof data === "string") asyncFile.setText(data)
    else asyncFile.setData(data)
  }

  function finishAsync(gen) {
    if (root.destroying || root.asyncGen !== gen) return
    root.asyncWriting = false
    var queued = Object.keys(root.asyncQueued)
    if (queued.length === 0) {
      asyncFile.path = ""
      return
    }
    var nextPath = queued[0]
    var nextEntry = root.asyncQueued[nextPath]
    delete root.asyncQueued[nextPath]
    startOrQueueAsync(nextPath, nextEntry.data, nextEntry.callbacks)
  }

  function ensurePrivate(filePath) {
    if (!filePath || root.secured[filePath] || root.chmodQueue.indexOf(filePath) >= 0) return
    root.chmodQueue = root.chmodQueue.concat([filePath])
    nextChmod()
  }

  function nextChmod() {
    if (chmodProc.running || root.chmodQueue.length === 0) return
    root.chmodActive = root.chmodQueue
    root.chmodQueue = []
    chmodProc.code = -1
    chmodProc.running = true
  }

  function makeFolder() {
    if (root.folder === "" || root.made) return
    if (root.prepQueue.indexOf("") < 0 && root.prepPath !== "" && !prepProc.running) {
      root.prepQueue = root.prepQueue.concat([""])
      nextPrep()
    } else if (!prepProc.running && root.prepQueue.length === 0) {
      root.prepQueue = [""]
      nextPrep()
    }
  }

  function nextPrep() {
    if (prepProc.running || root.folder === "" || root.prepQueue.length === 0) return
    root.prepPath = root.prepQueue[0]
    root.prepQueue = root.prepQueue.slice(1)
    prepProc.code = -1
    prepProc.running = true
  }

  FileView {
    id: asyncFile
    preload: false
    blockWrites: false
    atomicWrites: true
    onSaved: {
      var savedPath = asyncFile.path
      var gen = root.asyncGen
      var cbs = root.asyncCallbacks
      root.asyncCallbacks = []
      if (savedPath) root.ensurePrivate(savedPath)
      for (var i = 0; i < cbs.length; i++) cbs[i](true)
      Qt.callLater(function() { if (root) root.finishAsync(gen) })
    }
    onSaveFailed: {
      var failedPath = asyncFile.path
      var gen = root.asyncGen
      var cbs = root.asyncCallbacks
      root.asyncCallbacks = []
      if (failedPath) {
        delete root.secured[failedPath]
        delete root.verified[failedPath]
      }
      root.failed = true
      for (var i = 0; i < cbs.length; i++) cbs[i](false)
      Qt.callLater(function() { if (root) root.finishAsync(gen) })
    }
  }

  Process {
    id: prepProc
    property int code: -1
    command: root.folder !== "" ? Commands.cachePrepare(root.folder, root.prepPath) : []
    stdout: StdioCollector { id: prepOut }
    onExited: function(code) { prepProc.code = code }
    onRunningChanged: {
      if (running || root.destroying) return
      var target = root.prepPath
      root.prepPath = ""
      if (prepProc.code === 0) {
        root.made = true
        if (target !== "") {
          root.verified[target] = true
          if (String(prepOut.text || "").trim() === "600") root.secured[target] = true
          var entry = root.heldAsync[target]
          delete root.heldAsync[target]
          if (entry) root.startOrQueueAsync(target, entry.data, entry.callbacks)
        }
      } else {
        if (target === "") {
          root.made = false
          console.warn("stonks: can't make " + root.folder + " yours alone; writing nothing there")
        } else {
          root.failed = true
          console.warn("stonks: refusing to write " + target + " through an unsafe cache path")
          var failedEntry = root.heldAsync[target]
          delete root.heldAsync[target]
          if (failedEntry) {
            for (var i = 0; i < failedEntry.callbacks.length; i++) failedEntry.callbacks[i](false)
          }
        }
      }
      root.nextPrep()
    }
  }

  Process {
    id: chmodProc
    property int code: -1
    command: root.chmodActive.length > 0 ? Commands.cacheChmod(root.chmodActive) : []
    onExited: function(code) { chmodProc.code = code }
    onRunningChanged: {
      if (running || root.destroying) return
      if (chmodProc.code === 0) {
        for (var i = 0; i < root.chmodActive.length; i++) root.secured[root.chmodActive[i]] = true
      }
      root.nextChmod()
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
  Timer {
    id: textStep
    interval: 0
    onTriggered: root.write()
  }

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
