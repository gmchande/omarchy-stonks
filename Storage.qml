import QtQuick
import Quickshell
import Quickshell.Io
import "Commands.js" as Commands
import "Settings.js" as Settings
import "Quote.js" as Quote

// The lists file (~/.config/omarchy/<id>.json), read, watched, and atomically
// written asynchronously via native Quickshell FileView (0 forks on boot or
// steady-state saves). Reloads before writing so unheard external edits or
// malformed JSON are preserved, and sets 0600 once on first write.
Item {
  id: root

  property string pluginId: ""
  property var fileSettings: Settings.fileSettings(null)
  signal started()
  signal saveChecked(bool saved)

  readonly property string path: pluginId ? Quickshell.env("HOME") + "/" + Settings.listsFile(pluginId) : ""
  readonly property int cap: 131072
  readonly property int maxPending: 256
  property bool ready: false
  property bool unreadable: false
  property bool editsUnsaved: false
  onUnreadableChanged: if (!unreadable) editsUnsaved = false
  property bool saveFailed: false
  readonly property bool saving: pending.length > 0 || inFlight.length > 0

  property var disk: ({ status: "unknown", text: "", settings: null })
  property var pending: []
  property var inFlight: []
  property var writeJob: null

  // "idle" | "reading" | "precheck" | "writing"
  property string busy: "idle"
  property bool prechecked: false
  property bool watchDirty: false
  property bool needRead: false
  property bool savePaused: false
  property bool userRetry: false
  property bool chmodDone: false
  property bool destroying: false
  property bool stepScheduled: false

  function appendOp(list, op) {
    if (!op) return { ops: list, overflow: false }
    var out = list.slice()
    if (op.patch && out.length > 0 && out[out.length - 1].patch) {
      out[out.length - 1] = { patch: Object.assign({}, out[out.length - 1].patch, op.patch) }
      return { ops: out, overflow: false }
    }
    if (out.length >= root.maxPending) return { ops: list, overflow: true }
    out.push(op)
    return { ops: out, overflow: false }
  }

  function concatOps(first, second) {
    var out = first ? first.slice() : []
    var overflow = false
    for (var i = 0; i < (second ? second.length : 0); i++) {
      var res = appendOp(out, second[i])
      out = res.ops
      if (res.overflow) overflow = true
    }
    return { ops: out, overflow: overflow }
  }

  function replayOps(base, ops) {
    var cur = base
    for (var i = 0; i < ops.length; i++) {
      var op = ops[i]
      if (op.init) cur = root.disk.status === "missing" ? op.init : cur
      else cur = op.patch ? Settings.withValues(cur, op.patch) : op.apply(cur)
    }
    return cur
  }

  function persist(values, settles) {
    var patch = Object.assign({}, values)
    var next = Settings.withValues(root.fileSettings, patch)
    root.store(next, { patch: patch }, settles, next !== root.fileSettings)
  }

  function save(fn) {
    var next = fn(root.fileSettings)
    if (!Settings.settingsEqual(next, root.fileSettings)) root.store(next, { apply: fn }, false, true)
  }

  function store(next, op, settles, changed) {
    if (!root.ready) { root.fileSettings = next; return }
    if (root.unreadable) {
      root.fileSettings = next
      if (changed) root.editsUnsaved = true
      return
    }
    if (!changed && !root.saveFailed) return
    if (changed) {
      if (root.appendOp(root.concatOps(root.inFlight, root.pending).ops, op).overflow) {
        root.saveFailed = true; root.savePaused = true; return
      }
      var res = root.appendOp(root.pending, op)
      if (res.overflow) { root.saveFailed = true; root.savePaused = true; return }
      root.pending = res.ops
      root.fileSettings = next
    }
    root.savePaused = false
    if (settles) { settleWrite.restart(); return }
    settleWrite.stop()
    root.step()
  }

  Timer { id: settleWrite; interval: 400; onTriggered: root.step() }

  function flush() {
    if (!settleWrite.running) return
    settleWrite.stop()
    root.step()
  }

  function saveAgain() {
    settleWrite.stop()
    root.savePaused = false
    root.userRetry = true
    root.needRead = true
    root.step()
  }

  Component.onDestruction: { root.destroying = true; settleWrite.stop() }

  onPathChanged: {
    root.chmodDone = false
    root.prechecked = false
    root.watchDirty = false
    root.needRead = false
    root.busy = root.path !== "" ? "reading" : "idle"
  }

  function scheduleStep() {
    if (root.stepScheduled || root.destroying) return
    root.stepScheduled = true
    Qt.callLater(function() { root.stepScheduled = false; root.step() })
  }

  function step() {
    if (root.destroying || root.path === "" || root.busy !== "idle") return
    if (!root.ready || root.watchDirty || root.needRead) {
      root.prechecked = false
      root.watchDirty = false
      root.needRead = false
      root.busy = "reading"
      fileView.reload()
      return
    }
    if (root.unreadable || root.pending.length === 0 || settleWrite.running) return
    if (root.savePaused && !root.userRetry) return
    if (!root.prechecked) {
      root.busy = "precheck"
      fileView.reload()
      return
    }
    root.prechecked = false
    var base = root.disk.status === "ok" ? root.disk.settings : Settings.fileSettings(null)
    var merged = root.replayOps(base, root.pending)
    var body = JSON.stringify(merged, null, 2) + "\n"
    if (root.disk.status === "ok" && body === root.disk.text) {
      root.pending = []
      root.saveFailed = false
      root.savePaused = false
      if (root.userRetry) { root.userRetry = false; root.saveChecked(true) }
      return
    }
    root.busy = "writing"
    root.inFlight = root.pending
    root.pending = []
    root.writeJob = { body: body, settings: merged, created: root.disk.status === "missing" }
    fileView.setText(body)
  }

  function failSave() {
    var notify = root.userRetry || !root.saveFailed || root.inFlight.length === 0
    root.saveFailed = true
    root.savePaused = true
    root.userRetry = false
    if (notify) root.saveChecked(false)
  }

  function adopt(settings) {
    root.fileSettings = Settings.fileSettings(settings)
    if (!root.ready) { root.ready = true; root.started() }
  }

  function takeUnreadable() {
    if (!root.unreadable) console.warn("stonks: " + root.path + " can't be read; saving nothing until it can")
    if (settleWrite.running) { settleWrite.stop(); root.editsUnsaved = true }
    if (root.pending.length > 0 && !root.savePaused) root.editsUnsaved = true
    root.pending = []
    root.saveFailed = false
    root.savePaused = false
    root.userRetry = false
    root.unreadable = true
    if (!root.ready) root.adopt(root.fileSettings)
  }

  function onReadText(text, bytes, isPrecheck) {
    if (bytes > root.cap || !Commands.wholeText(text, bytes)) {
      root.disk = { status: "unreadable", text: "", settings: null }
      root.takeUnreadable()
      return
    }
    if (!isPrecheck && root.ready && root.disk.status === "ok" && text === root.disk.text && root.pending.length === 0) {
      if (root.userRetry) { root.userRetry = false; root.saveChecked(true) }
      return
    }
    var parsed = Settings.readListsFile(text)
    if (!parsed) {
      root.disk = { status: "unreadable", text: "", settings: null }
      root.takeUnreadable()
      return
    }
    root.disk = { status: "ok", text: text, settings: parsed }
    root.unreadable = false
    if (root.pending.some(function(op) { return !!op.init }))
      root.pending = root.pending.filter(function(op) { return !op.init })
    if (root.pending.length > 0) {
      var merged = root.replayOps(parsed, root.pending)
      if (!root.ready || !Settings.settingsEqual(merged, root.fileSettings)) root.adopt(merged)
      if (isPrecheck) root.prechecked = true
      root.scheduleStep()
      return
    }
    root.saveFailed = false
    root.savePaused = false
    if (root.userRetry) { root.userRetry = false; root.saveChecked(true) }
    if (!root.ready || !Settings.settingsEqual(parsed, root.fileSettings)) root.adopt(parsed)
  }

  function onReadMissing(isPrecheck) {
    root.disk = { status: "missing", text: "", settings: null }
    root.unreadable = false
    if (!root.ready) {
      shellView.path = Quickshell.env("HOME") + "/.config/omarchy/shell.json"
      return
    }
    if (root.pending.length > 0) {
      var merged = root.replayOps(Settings.fileSettings(null), root.pending)
      if (!Settings.settingsEqual(merged, root.fileSettings)) root.adopt(merged)
      if (isPrecheck) root.prechecked = true
      root.scheduleStep()
      return
    }
    root.saveFailed = false
    root.savePaused = false
    if (root.userRetry) { root.userRetry = false; root.saveChecked(true) }
    root.adopt(Settings.fileSettings(null))
  }

  FileView {
    id: fileView
    path: root.path
    preload: true
    blockLoading: false
    blockWrites: false
    atomicWrites: true
    watchChanges: true
    printErrors: false
    onLoaded: {
      if (root.destroying) return
      var wasPrecheck = root.busy === "precheck"
      var text = String(fileView.text() || "")
      var bytes = fileView.data().byteLength
      root.busy = "idle"
      root.onReadText(text, bytes, wasPrecheck)
      if (root.watchDirty && root.busy === "idle") root.scheduleStep()
    }
    onLoadFailed: function(error) {
      if (root.destroying) return
      var wasPrecheck = root.busy === "precheck"
      root.busy = "idle"
      if (error === FileViewError.FileNotFound) {
        root.onReadMissing(wasPrecheck)
      } else {
        root.disk = { status: "unreadable", text: "", settings: null }
        root.takeUnreadable()
      }
      if (root.watchDirty && root.busy === "idle") root.scheduleStep()
    }
    onFileChanged: {
      if (root.destroying) return
      root.watchDirty = true
      if (root.busy === "idle") root.scheduleStep()
    }
    onSaved: {
      if (root.destroying) return
      root.busy = "idle"
      var job = root.writeJob
      root.inFlight = []
      root.writeJob = null
      if (job) {
        root.disk = { status: "ok", text: job.body, settings: job.settings }
        if ((job.created || !root.chmodDone) && !chmodProc.running) {
          root.chmodDone = true
          chmodProc.running = true
        }
      }
      root.saveFailed = false
      root.savePaused = false
      root.userRetry = false
      root.saveChecked(true)
      root.scheduleStep()
    }
    onSaveFailed: {
      if (root.destroying) return
      root.busy = "idle"
      var sent = root.inFlight
      root.inFlight = []
      root.writeJob = null
      root.pending = root.concatOps(sent, root.pending).ops
      console.warn("stonks: failed to write " + root.path)
      root.failSave()
    }
  }

  // First-run migration from an older Stonks' bar entry in shell.json.
  FileView {
    id: shellView
    path: ""
    preload: true
    blockLoading: false
    printErrors: false
    onLoaded: {
      var text = shellView.data().byteLength <= 1048576 ? String(shellView.text() || "") : ""
      shellView.path = ""
      root.takeShell(text)
    }
    onLoadFailed: { shellView.path = ""; root.takeShell("") }
  }

  function takeShell(text) {
    if (root.ready || root.disk.status !== "missing") return
    var shell = null
    try { shell = JSON.parse(text) } catch (e) {}
    var fromBar = Settings.settingsFromBar(shell, root.pluginId)
    if (!fromBar) {
      console.warn("stonks: lists file missing; using defaults")
      root.adopt(Settings.fileSettings(null))
      return
    }
    root.adopt(fromBar)
    root.pending = [{ init: fromBar }]
    root.scheduleStep()
  }

  // Sets 0600 once on brand-new creation or first write; atomicWrites keeps 0600 thereafter.
  Process {
    id: chmodProc
    command: root.path !== "" ? Commands.bounded(5, ["chmod", "600", "--", root.path]) : []
  }

  Component.onCompleted: if (root.path !== "") root.busy = "reading"

  component QuotesCache: Item {
    id: quotesCache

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

    Component.onDestruction: { quotesCache.destroying = true; textStep.stop() }
    function makeFolder() {}

    // ---- Boot seed read (zero OS forks)

    FileView {
      id: reader
      path: quotesCache.path
      preload: true
      blockLoading: false
      printErrors: false
      onLoaded: {
        if (quotesCache.destroying) return
        var bytes = reader.data().byteLength
        var text = bytes <= quotesCache.cap ? String(reader.text() || "") : ""
        quotesCache.dirPrivate = true
        quotesCache.dirRetried = true
        quotesCache.savedAnswer = { text: text }
        reader.path = ""
        quotesCache.seed()
      }
      onLoadFailed: {
        if (quotesCache.destroying) return
        quotesCache.savedAnswer = { text: "" }
        reader.path = ""
        quotesCache.seed()
      }
    }

    function seed() {
      if (!quotesCache.listsReady || quotesCache.savedAnswer === null || quotesCache.seeded || !quotesCache.quoteFeed) return
      var text = quotesCache.savedAnswer.text || ""
      quotesCache.savedAnswer = null
      quotesCache.quoteFeed.seed(quotesCache.parseSaved(text))
      quotesCache.unsaved = false
      quotesCache.seeded = true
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
      if (quotesCache.destroying || quotesCache.folder === "" || !filePath) {
        if (done) done(false)
        return
      }
      startOrQueueAsync(filePath, data, done ? [done] : [])
    }

    function startOrQueueAsync(filePath, data, callbacks) {
      if (quotesCache.asyncWriting) {
        var entry = quotesCache.asyncQueued[filePath]
        if (entry) { entry.data = data; entry.callbacks = entry.callbacks.concat(callbacks) }
        else quotesCache.asyncQueued[filePath] = { data: data, callbacks: callbacks.slice() }
        return
      }
      quotesCache.asyncWriting = true
      quotesCache.asyncGen++
      quotesCache.failed = false
      quotesCache.activeWrite = { path: filePath, data: data, callbacks: callbacks.slice() }
      asyncFile.path = ""
      asyncFile.path = filePath
      if (typeof data === "string") asyncFile.setText(data)
      else asyncFile.setData(data)
    }

    function finishAsync(gen) {
      if (!quotesCache || quotesCache.destroying || quotesCache.asyncGen !== gen) return
      quotesCache.asyncWriting = false
      var queued = Object.keys(quotesCache.asyncQueued)
      if (queued.length === 0) { asyncFile.path = ""; return }
      var nextPath = queued[0]
      var nextEntry = quotesCache.asyncQueued[nextPath]
      delete quotesCache.asyncQueued[nextPath]
      startOrQueueAsync(nextPath, nextEntry.data, nextEntry.callbacks)
    }

    FileView {
      id: asyncFile
      preload: false
      blockWrites: false
      atomicWrites: true
      onSaved: {
        if (quotesCache.destroying) return
        var gen = quotesCache.asyncGen
        var cbs = quotesCache.activeWrite ? quotesCache.activeWrite.callbacks : []
        quotesCache.activeWrite = null
        if (!quotesCache.dirPrivate && !dirProc.running) {
          quotesCache.dirPrivate = true
          dirProc.retrying = false
          dirProc.running = true
        }
        quotesCache.dirRetried = true
        for (var i = 0; i < cbs.length; i++) cbs[i](true)
        Qt.callLater(function() { if (quotesCache) quotesCache.finishAsync(gen) })
      }
      onSaveFailed: {
        if (quotesCache.destroying) return
        if (!quotesCache.dirRetried && quotesCache.activeWrite && !dirProc.running) {
          quotesCache.dirRetried = true
          quotesCache.dirPrivate = true
          dirProc.retrying = true
          dirProc.running = true
          return
        }
        var gen = quotesCache.asyncGen
        var cbs = quotesCache.activeWrite ? quotesCache.activeWrite.callbacks : []
        quotesCache.activeWrite = null
        quotesCache.failed = true
        for (var i = 0; i < cbs.length; i++) cbs[i](false)
        Qt.callLater(function() { if (quotesCache) quotesCache.finishAsync(gen) })
      }
    }

    // Ensures 0700 once when creating a new cache dir (or on first write failure).
    Process {
      id: dirProc
      property bool retrying: false
      property int code: -1
      command: quotesCache.folder !== "" ? Commands.bounded(5, ["sh", "-c", "mkdir -p -m 700 -- \"$1\" && chmod 700 -- \"$1\" && { [ ! -f \"$2\" ] || chmod 600 -- \"$2\"; }", "sh", quotesCache.folder, quotesCache.path]) : []
      onExited: function(code) { dirProc.code = code }
      onRunningChanged: {
        if (running || quotesCache.destroying || !dirProc.retrying) return
        dirProc.retrying = false
        var job = quotesCache.activeWrite
        if (dirProc.code === 0 && job) {
          asyncFile.path = ""
          asyncFile.path = job.path
          if (typeof job.data === "string") asyncFile.setText(job.data)
          else asyncFile.setData(job.data)
          return
        }
        var gen = quotesCache.asyncGen
        var cbs = job ? job.callbacks : []
        quotesCache.activeWrite = null
        quotesCache.failed = true
        for (var i = 0; i < cbs.length; i++) cbs[i](false)
        Qt.callLater(function() { if (quotesCache) quotesCache.finishAsync(gen) })
      }
    }

    // ---- Periodic quote cache serialization (4 ms chunks)

    property bool unsaved: false
    property int savedAt: 0
    property var waitsFor: null
    property bool answeredOnce: false

    Connections {
      target: quotesCache.quoteFeed
      function onQuotesChanged() { quotesCache.unsaved = true }
      function onEntriesChanged() {
        if (!quotesCache.answeredOnce) {
          quotesCache.answeredOnce = Object.keys(quotesCache.quoteFeed.entries).some(function(s) {
            return quotesCache.quoteFeed.entries[s].status === "ok"
          })
        }
      }
    }
    onOpeningChanged: if (quotesCache.opening) quotesCache.waitsFor = null

    function flush() {
      var feed = quotesCache.quoteFeed
      var now = quotesCache.clock ? quotesCache.clock.now : 0
      if (!feed || !quotesCache.unsaved || (quotesCache.savedAt && now - quotesCache.savedAt < 10 * 60)) return
      if (!quotesCache.answeredOnce || quotesCache.opening || feed.holding) return
      if (!quotesCache.waitsFor) quotesCache.waitsFor = { runs: feed.landing.slice(), asked: Object.assign({}, feed.asked) }
      var waits = quotesCache.waitsFor
      if (waits.runs.some(function(run) { return feed.landing.indexOf(run) >= 0 })
        || (quotesCache.answering && Object.keys(waits.asked).some(function(s) { return feed.asked[s] === waits.asked[s] }))) return
      quotesCache.waitsFor = null
      quotesCache.unsaved = false
      quotesCache.savedAt = now
      quotesCache.write()
    }

    readonly property var quoteTexts: ({ by: {} })
    Timer { id: textStep; interval: 0; onTriggered: quotesCache.write() }

    function write() {
      if (quotesCache.destroying || !quotesCache.quoteFeed || quotesCache.path === "") return
      var until = Date.now() + 4
      var by = quotesCache.quoteTexts.by
      var quotes = quotesCache.quoteFeed.quotes
      var held = quotesCache.quoteFeed.symbols.filter(function(s) { return !!quotes[s] })
      var stale = held.filter(function(s) { return !by[s] || by[s].quote !== quotes[s] })
      if (stale.length > 0) {
        for (var i = 0; i < stale.length && Date.now() < until; i++)
          by[stale[i]] = { quote: quotes[stale[i]], text: JSON.stringify(quotes[stale[i]]) }
        textStep.start()
        return
      }
      var entries = quotesCache.quoteFeed.entries
      var kept = {}
      var saved = held.map(function(s) {
        kept[s] = by[s]
        return JSON.stringify(s) + ':{"quote":' + by[s].text + ',"receivedAt":' + JSON.stringify((entries[s] || {}).receivedAt || 0) + "}"
      })
      quotesCache.quoteTexts.by = kept
      quotesCache.writeAsync(quotesCache.path, '{"version":1,"quotes":{' + saved.join(",") + "}}\n")
    }
  }
}
