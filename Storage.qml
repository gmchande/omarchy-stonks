import QtQuick
import Quickshell
import Quickshell.Io
import "Commands.js" as Commands
import "Overnight.js" as Overnight
import "Quote.js" as Quote
import "Settings.js" as Settings

// The lists file (~/.config/omarchy/<id>.json), watched via FileView and
// read/published off the shell's thread (`Commands.readLists`,
// `Commands.publishLists`) with byte-bounded non-blocking reads, read-only
// `[ -w ]` protection, and atomic `mv --exchange` revision swaps so concurrent
// external saves or malformed files are never clobbered. Spawns zero processes
// at idle or during price refreshes.
Item {
  id: root

  property string pluginId: ""
  property var fileSettings: Settings.fileSettings(null)
  signal started()
  signal saveChecked(bool saved)

  function absEnv(name) {
    var v = String(Quickshell.env(name) || "")
    return v.charAt(0) === "/" ? v : ""
  }

  readonly property string homeDir: absEnv("HOME")
  readonly property string path: pluginId && homeDir ? homeDir + "/" + Settings.listsFile(pluginId) : ""
  readonly property string shellPath: homeDir ? homeDir + "/.config/omarchy/shell.json" : ""
  readonly property int cap: 131072
  readonly property int saveCap: cap - 128
  readonly property int maxPending: 256
  property bool ready: false
  property bool unreadable: false
  property bool editsUnsaved: false
  onUnreadableChanged: if (!unreadable) editsUnsaved = false
  property bool saveFailed: false
  readonly property bool saving: pending.length > 0 || inFlight.length > 0

  property var disk: ({ status: "unknown", text: "", settings: null, rev: "", writable: true })
  property string lastGoodText: ""
  property var pending: []
  property var inFlight: []
  property var pubJob: null
  property string pubMode: ""
  property int readCode: -1
  property int shellCode: -1
  property int pubCode: -1

  // "idle" | "reading" | "shell" | "writing"
  property string busy: "idle"
  property bool watchDirty: false
  property bool needRead: false
  property bool savePaused: false
  property bool userRetry: false
  property bool recheckedWritable: false
  property int conflicts: 0
  property int deferred: 0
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
    root.conflicts = 0
    root.deferred = 0
    retryTimer.stop()
    if (settles) { settleWrite.restart(); return }
    settleWrite.stop()
    root.step()
  }

  Timer { id: settleWrite; interval: 400; onTriggered: root.step() }
  Timer { id: retryTimer; interval: 500; onTriggered: { root.needRead = true; root.step() } }

  function flush() {
    if (!settleWrite.running) return
    settleWrite.stop()
    root.step()
  }

  function saveAgain() {
    settleWrite.stop()
    retryTimer.stop()
    root.conflicts = 0
    root.deferred = 0
    root.savePaused = false
    root.userRetry = true
    root.recheckedWritable = false
    root.needRead = true
    root.step()
  }

  Component.onDestruction: {
    root.destroying = true
    settleWrite.stop()
    retryTimer.stop()
    if (readerProc.running) readerProc.running = false
    if (shellProc.running) shellProc.running = false
  }

  onPathChanged: {
    root.conflicts = 0
    root.deferred = 0
    root.watchDirty = true
    root.needRead = false
    root.recheckedWritable = false
    if (root.path !== "" && root.busy === "idle") root.scheduleStep()
  }

  function scheduleStep() {
    if (root.stepScheduled || root.destroying) return
    root.stepScheduled = true
    Qt.callLater(function() { root.stepScheduled = false; root.step() })
  }

  function tooLarge(settings) {
    return Commands.fileBytes(JSON.stringify(settings, null, 2) + "\n") > root.saveCap
  }

  function step() {
    if (root.destroying || root.path === "" || root.busy !== "idle") return
    if (!root.ready || root.watchDirty || root.needRead) {
      root.watchDirty = false
      root.needRead = false
      root.readCode = -1
      root.busy = "reading"
      readerProc.running = true
      return
    }
    if (root.unreadable || root.pending.length === 0 || settleWrite.running || retryTimer.running) return
    if (root.savePaused && !root.userRetry) return
    var base = root.disk.status === "ok" ? root.disk.settings : Settings.fileSettings(null)
    var merged = root.replayOps(base, root.pending)
    var body = JSON.stringify(merged, null, 2) + "\n"
    if (Commands.fileBytes(body) > root.saveCap) { root.failSave(); return }
    if (root.disk.status === "ok" && body === root.disk.text) {
      root.pending = []
      root.conflicts = 0
      root.deferred = 0
      root.saveFailed = false
      root.savePaused = false
      if (root.userRetry) { root.userRetry = false; root.saveChecked(true) }
      return
    }
    if ((root.disk.status === "ok" || root.disk.status === "empty") && !root.disk.writable) {
      if (root.userRetry && !root.recheckedWritable) {
        root.recheckedWritable = true
        root.needRead = true
        root.scheduleStep()
        return
      }
      root.recheckedWritable = false
      console.warn("stonks: failed to write " + root.path)
      root.failSave()
      return
    }
    root.recheckedWritable = false
    root.startPublish(root.disk.status === "missing" ? "create" : "replace", body, merged)
  }

  function failSave() {
    var notify = root.userRetry || !root.saveFailed || root.inFlight.length === 0
    root.saveFailed = true
    root.savePaused = true
    root.userRetry = false
    if (notify) root.saveChecked(false)
  }

  function deferRetry() {
    root.conflicts = 0
    if (root.pending.length === 0) {
      if (!retryTimer.running) { retryTimer.interval = 500; retryTimer.start() }
      return
    }
    if (root.deferred < 2) {
      root.deferred += 1
      retryTimer.interval = root.deferred * 500
      retryTimer.restart()
      return
    }
    console.warn("stonks: " + root.path + " kept changing; keeping your changes until a save can land")
    root.failSave()
  }

  function adopt(settings) {
    root.fileSettings = Settings.fileSettings(settings)
    if (!root.ready) { root.ready = true; root.started() }
  }

  function takeUnreadable() {
    if (!root.unreadable) console.warn("stonks: " + root.path + " can't be read; saving nothing until it can")
    var keepingOverCap = root.saveFailed && root.tooLarge(root.fileSettings)
    if (settleWrite.running) { settleWrite.stop(); root.editsUnsaved = true }
    retryTimer.stop()
    if (!keepingOverCap) {
      if (root.pending.length > 0 && !root.savePaused) root.editsUnsaved = true
      root.pending = []
      root.saveFailed = false
      root.savePaused = false
    }
    root.userRetry = false
    root.unreadable = true
    if (!root.ready) root.adopt(root.fileSettings)
  }

  FileView {
    id: fileWatcher
    path: root.path
    watchChanges: true
    preload: false
    printErrors: false
    onFileChanged: {
      if (root.destroying) return
      root.watchDirty = true
      if (root.busy === "idle" && !retryTimer.running) root.scheduleStep()
    }
  }

  Process {
    id: readerProc
    command: Commands.readLists(root.path, root.cap)
    stdout: StdioCollector { id: readOut }
    stderr: StdioCollector { id: readMeta }
    onExited: function(code) { root.readCode = code }
    onRunningChanged: {
      if (running || root.destroying) return
      var answer = Commands.readListsAnswer(root.readCode, readOut.data.byteLength, readOut.text, readMeta.text, root.cap)
      root.busy = "idle"
      root.onReadDone(answer)
    }
  }

  function onReadDone(answer) {
    if (answer.kind === "changed" || root.watchDirty) {
      root.watchDirty = false
      if (root.savePaused && !root.userRetry) { retryTimer.interval = 1000; retryTimer.restart(); return }
      if (root.conflicts < 3) { root.conflicts += 1; root.needRead = true; root.scheduleStep(); return }
      root.deferRetry()
      return
    }
    if (answer.kind === "refused") {
      root.disk = { status: "unreadable", text: "", settings: null, rev: "", writable: false }
      root.takeUnreadable()
      return
    }
    if (answer.kind === "missing") {
      root.disk = { status: "missing", text: "", settings: null, rev: "", writable: true }
      root.unreadable = false
      if (!root.ready) {
        if (root.shellPath === "") root.takeShell("")
        else { root.busy = "shell"; root.shellCode = -1; shellProc.running = true }
        return
      }
      if (root.pending.length > 0) {
        if (root.saveFailed && root.tooLarge(root.fileSettings)) {
          root.pending = []
          root.saveFailed = false
          root.savePaused = false
          root.adopt(Settings.fileSettings(null))
          return
        }
        var mergedMissing = root.replayOps(Settings.fileSettings(null), root.pending)
        if (!Settings.settingsEqual(mergedMissing, root.fileSettings)) root.adopt(mergedMissing)
        root.scheduleStep()
        return
      }
      root.saveFailed = false
      root.savePaused = false
      root.conflicts = 0
      root.deferred = 0
      if (root.userRetry) { root.userRetry = false; root.saveChecked(true) }
      root.adopt(Settings.fileSettings(null))
      return
    }
    if (answer.text === "") {
      root.disk = { status: "empty", text: "", settings: null, rev: answer.rev, writable: answer.writable }
      root.unreadable = false
      if (root.pending.length > 0) {
        if (root.saveFailed && root.tooLarge(root.fileSettings)) {
          root.pending = []
          root.saveFailed = false
          root.savePaused = false
          root.adopt(Settings.fileSettings(null))
          return
        }
        var mergedEmpty = root.replayOps(Settings.fileSettings(null), root.pending)
        if (!root.ready || !Settings.settingsEqual(mergedEmpty, root.fileSettings)) root.adopt(mergedEmpty)
        root.scheduleStep()
        return
      }
      root.saveFailed = false
      root.savePaused = false
      root.conflicts = 0
      root.deferred = 0
      if (root.userRetry) { root.userRetry = false; root.saveChecked(true) }
      root.adopt(Settings.fileSettings(null))
      return
    }
    if (root.ready && root.disk.status === "ok" && answer.rev === root.disk.rev
        && answer.text === root.disk.text && answer.writable === root.disk.writable && root.pending.length === 0) {
      root.conflicts = 0
      root.deferred = 0
      if (root.userRetry) { root.userRetry = false; root.saveChecked(true) }
      return
    }
    var parsed = Settings.readListsFile(answer.text)
    if (!parsed) {
      root.disk = { status: "unreadable", text: "", settings: null, rev: "", writable: false }
      root.takeUnreadable()
      return
    }
    var sameAsGood = answer.text === root.lastGoodText
    root.disk = { status: "ok", text: answer.text, settings: parsed, rev: answer.rev, writable: answer.writable }
    root.lastGoodText = answer.text
    root.unreadable = false
    if (root.pending.some(function(op) { return !!op.init }))
      root.pending = root.pending.filter(function(op) { return !op.init })
    if (root.pending.length > 0) {
      if (root.saveFailed && root.tooLarge(root.fileSettings)) {
        if (sameAsGood) { if (root.userRetry) root.failSave(); return }
        root.pending = []
        root.saveFailed = false
        root.savePaused = false
        root.userRetry = false
        root.adopt(parsed)
        return
      }
      var merged = root.replayOps(parsed, root.pending)
      if (!root.ready || !Settings.settingsEqual(merged, root.fileSettings)) root.adopt(merged)
      root.scheduleStep()
      return
    }
    root.saveFailed = false
    root.savePaused = false
    root.conflicts = 0
    root.deferred = 0
    if (root.userRetry) { root.userRetry = false; root.saveChecked(true) }
    if (!root.ready || !Settings.settingsEqual(parsed, root.fileSettings)) root.adopt(parsed)
  }

  // First-run migration from an older Stonks' bar entry in shell.json.
  Process {
    id: shellProc
    command: Commands.readSaved(root.shellPath, 1048576)
    stdout: StdioCollector { id: shellOut }
    onExited: function(code) { root.shellCode = code }
    onRunningChanged: {
      if (running || root.destroying) return
      root.busy = "idle"
      var ans = Commands.readSavedFile(root.shellCode, shellOut.data.byteLength, shellOut.text, 1048576)
      root.takeShell(ans && ans.text ? ans.text : "")
      if (root.watchDirty && root.busy === "idle") root.scheduleStep()
    }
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

  readonly property var pubEnv: root.pubJob ? ({ STONKS_TEXT: root.pubJob.body, STONKS_REV: root.pubJob.rev || "" }) : ({})
  function startPublish(mode, body, settings) {
    root.busy = "writing"
    root.inFlight = root.pending
    root.pending = []
    root.pubCode = -1
    root.pubMode = mode
    root.pubJob = { mode: mode, body: body, settings: settings, rev: root.disk.rev || "" }
    pubProc.running = true
  }

  Process {
    id: pubProc
    command: Commands.publishLists(root.path, root.pubMode)
    environment: root.pubEnv
    stdout: StdioCollector { id: pubOut }
    stderr: StdioCollector { id: pubErr }
    onExited: function(code) { root.pubCode = code }
    onRunningChanged: {
      if (running || root.destroying) return
      root.busy = "idle"
      var sent = root.inFlight
      var job = root.pubJob
      root.inFlight = []
      root.pubJob = null
      if (root.pubCode === 0 && job) {
        var rev = Commands.readPublishedLists(pubOut.text)
        root.disk = { status: "ok", text: job.body, settings: job.settings, rev: rev, writable: true }
        root.lastGoodText = job.body
        if (rev === "") root.needRead = true
        root.conflicts = 0
        root.deferred = 0
        root.saveFailed = false
        root.savePaused = false
        root.userRetry = false
        root.saveChecked(true)
        root.scheduleStep()
        return
      }
      root.pending = root.concatOps(sent, root.pending).ops
      if (root.pubCode === 2) {
        if (root.conflicts < 3) { root.conflicts += 1; root.needRead = true; root.scheduleStep(); return }
        root.deferRetry()
        return
      }
      var note = String(pubErr.text || "").trim()
      if (note !== "") console.warn(note)
      console.warn("stonks: failed to write " + root.path)
      root.failSave()
    }
  }

  Component.onCompleted: if (root.path !== "") root.step()

  component QuotesCache: Item {
    id: quotesCache

    property string pluginId: ""
    property var engine: null
    property var clock: null
    property bool listsReady: false
    property bool opening: false
    property bool answering: true

    function absEnv(name) {
      var v = String(Quickshell.env(name) || "")
      return v.charAt(0) === "/" ? v : ""
    }

    readonly property string cacheBase: absEnv("XDG_CACHE_HOME") || (absEnv("HOME") ? absEnv("HOME") + "/.cache" : "")
    readonly property string folder: pluginId && cacheBase ? cacheBase + "/" + pluginId : ""
    readonly property string path: folder ? folder + "/quotes.json" : ""
    readonly property int cap: 16777216

    // Shared async-write surface (also used by `Sounds` as `service.files`).
    property bool failed: false
    property bool dirOk: false
    property var preparedPaths: Object.create(null)
    property bool asyncWriting: false
    property var asyncQueued: Object.create(null)
    property var activeWrite: null
    property string activeWritePath: ""
    property int asyncGen: 0
    property bool destroying: false

    onFolderChanged: preparedPaths = Object.create(null)

    property var savedAnswer: null
    property bool seeded: false
    property var persisted: Object.create(null)
    property var persistedFundamentals: Object.create(null)
    property int cacheReadCode: -1
    property bool readingCache: false

    Component.onDestruction: {
      quotesCache.destroying = true
      if (cacheReader.running) cacheReader.running = false
      if (dirProc.running) dirProc.running = false
      textStep.stop()
      dirProbe.path = ""
    }

    // ---- Boot seed read (byte-capped, non-blocking regular-file read refusing symlinks)

    Process {
      id: cacheReader
      command: Commands.readSaved(quotesCache.path, quotesCache.cap)
      stdout: StdioCollector { id: cacheReadOut }
      onExited: function(code) { quotesCache.cacheReadCode = code }
      onRunningChanged: {
        if (running || quotesCache.destroying) return
        quotesCache.readingCache = false
        var ans = Commands.readSavedFile(quotesCache.cacheReadCode, cacheReadOut.data.byteLength, cacheReadOut.text, quotesCache.cap)
        quotesCache.savedAnswer = { text: ans && ans.text ? ans.text : "" }
        quotesCache.seed()
      }
    }

    onListsReadyChanged: if (listsReady) seed()

    function seed() {
      if (!quotesCache.listsReady || quotesCache.seeded) return
      if (quotesCache.path === "") {
        quotesCache.unsaved = false
        quotesCache.seeded = true
        return
      }
      if (quotesCache.savedAnswer === null) {
        if (!quotesCache.readingCache) {
          quotesCache.readingCache = true
          quotesCache.cacheReadCode = -1
          cacheReader.running = true
        }
        return
      }
      if (!quotesCache.engine) return
      var text = quotesCache.savedAnswer.text || ""
      quotesCache.savedAnswer = null
      var saved = quotesCache.parseSaved(text)
      var seen = Object.create(null)
      var seenFunds = Object.create(null)
      for (var s in saved) {
        seen[s] = true
        if (saved[s].fundamentals) seenFunds[s] = saved[s].fundamentals.checkedAt
      }
      quotesCache.persisted = seen
      quotesCache.persistedFundamentals = seenFunds
      quotesCache.engine.seed(saved)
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

    // ---- Serialized async FileView writer (zero boot spawns and zero routine 10-min forks)

    function writeAsync(filePath, data, done) {
      if (quotesCache.destroying || quotesCache.folder === "" || !filePath
          || filePath.indexOf(quotesCache.folder + "/") !== 0) {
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
      quotesCache.activeWritePath = filePath
      quotesCache.activeWrite = { path: filePath, data: data, callbacks: callbacks.slice(), retried: false }
      if (quotesCache.preparedPaths[filePath] === true) {
        // Zero-spawn in-process existence probe: detects external cache folder
        // removal (where FileView would otherwise recreate it 0755) without
        // spawning a shell process on routine 10-minute quote flushes.
        dirProbe.path = ""
        dirProbe.path = quotesCache.folder
      } else {
        quotesCache.prepareActive()
      }
    }

    function prepareActive() {
      quotesCache.dirOk = false
      dirProc.running = true
    }

    function writeActive() {
      var job = quotesCache.activeWrite
      if (!job) return
      asyncFile.path = ""
      asyncFile.path = job.path
      if (typeof job.data === "string") asyncFile.setText(job.data)
      else asyncFile.setData(job.data)
    }

    function completeWrite(ok) {
      if (quotesCache.destroying) return
      var gen = quotesCache.asyncGen
      var callbacks = quotesCache.activeWrite ? quotesCache.activeWrite.callbacks : []
      quotesCache.activeWrite = null
      quotesCache.activeWritePath = ""
      quotesCache.failed = !ok
      try {
        for (var i = 0; i < callbacks.length; i++) callbacks[i](ok)
      } finally {
        Qt.callLater(function() { if (quotesCache) quotesCache.finishAsync(gen) })
      }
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
      id: dirProbe
      path: ""
      preload: true
      blockLoading: false
      printErrors: false
      onLoaded: {
        // Folder path resolved to a regular file: re-verify via privateCache.
        if (quotesCache.destroying || !quotesCache.activeWrite) return
        dirProbe.path = ""
        quotesCache.preparedPaths = Object.create(null)
        quotesCache.prepareActive()
      }
      onLoadFailed: function(error) {
        if (quotesCache.destroying || !quotesCache.activeWrite) return
        dirProbe.path = ""
        if (error === FileViewError.FileNotFound) {
          quotesCache.preparedPaths = Object.create(null)
          quotesCache.prepareActive()
        } else {
          quotesCache.writeActive()
        }
      }
    }

    FileView {
      id: asyncFile
      preload: false
      blockWrites: false
      atomicWrites: true
      onSaved: quotesCache.completeWrite(true)
      onSaveFailed: {
        if (quotesCache.destroying) return
        quotesCache.preparedPaths = Object.create(null)
        if (quotesCache.activeWrite && !quotesCache.activeWrite.retried) {
          quotesCache.activeWrite.retried = true
          quotesCache.prepareActive()
          return
        }
        quotesCache.completeWrite(false)
      }
    }

    // Runs lazily on the first write to each cache path in a session (never at
    // cold boot and never on routine 10-minute flushes) and on missing-folder
    // recovery (`onSaveFailed`).
    Process {
      id: dirProc
      command: Commands.privateCache(quotesCache.folder, quotesCache.activeWritePath)
      running: false
      onExited: function(code) { quotesCache.dirOk = code === 0 }
      onRunningChanged: {
        if (running || quotesCache.destroying || !quotesCache.activeWrite) return
        if (quotesCache.dirOk) {
          quotesCache.preparedPaths[quotesCache.activeWrite.path] = true
          quotesCache.writeActive()
        } else {
          quotesCache.completeWrite(false)
        }
      }
    }

    // ---- Periodic quote cache serialization (4 ms chunks)

    property bool unsaved: false
    property int savedAt: 0
    property var waitsFor: null
    property bool answeredOnce: false

    function noteQuotesChanged() {
      quotesCache.unsaved = true
      noteEntriesChanged()
    }

    function noteUnsaved() {
      quotesCache.unsaved = true
    }

    function noteEntriesChanged() {
      if (quotesCache.answeredOnce || !quotesCache.engine) return
      var entries = quotesCache.engine.snapshot().entries
      for (var s in entries) {
        if (entries[s].status === "ok") { quotesCache.answeredOnce = true; return }
      }
    }

    onOpeningChanged: if (quotesCache.opening) quotesCache.waitsFor = null

    function clockNow() {
      return quotesCache.clock ? (typeof quotesCache.clock.wallSecond === "function" ? quotesCache.clock.wallSecond() : quotesCache.clock.now) : 0
    }

    function flush() {
      var eng = quotesCache.engine
      var now = quotesCache.clockNow()
      if (!eng || !quotesCache.unsaved) return
      var snap = eng.snapshot()
      var hasUnpersisted = false
      for (var i = 0; i < snap.symbols.length; i++) {
        var sym = snap.symbols[i]
        var entry = snap.entries[sym]
        if (snap.quotes[sym] && entry && entry.status === "ok" && quotesCache.persisted[sym] !== true) {
          hasUnpersisted = true
          break
        }
        var fund = Quote.savedFundamentals(snap.fundamentals[sym], now)
        if (snap.quotes[sym] && fund && quotesCache.persistedFundamentals[sym] !== fund.checkedAt) {
          hasUnpersisted = true
          break
        }
      }
      // Routine refreshes of already-persisted symbols stay on the 10-minute
      // throttle; symbols never yet written to quotes.json persist promptly
      // once their landing batch finishes.
      if (!hasUnpersisted && quotesCache.savedAt && now - quotesCache.savedAt < 10 * 60) return
      if (!quotesCache.answeredOnce || quotesCache.opening || snap.holding) return
      if (!quotesCache.waitsFor) quotesCache.waitsFor = { runs: snap.landing.slice(), asked: Object.assign({}, snap.asked) }
      var waits = quotesCache.waitsFor
      if (waits.runs.some(function(run) { return snap.landing.indexOf(run) >= 0 })
        || (quotesCache.answering && Object.keys(waits.asked).some(function(s) { return snap.asked[s] === waits.asked[s] }))) return
      quotesCache.waitsFor = null
      quotesCache.unsaved = false
      quotesCache.savedAt = now
      quotesCache.write()
    }

    readonly property var quoteTexts: ({ by: Object.create(null) })
    Timer { id: textStep; interval: 0; onTriggered: quotesCache.write() }

    function write() {
      if (quotesCache.destroying || !quotesCache.engine || quotesCache.path === "") return
      var until = Date.now() + 4
      var by = quotesCache.quoteTexts.by
      var snap = quotesCache.engine.snapshot()
      var quotes = snap.quotes
      var entries = snap.entries
      var listDates = snap.listDateEntries
      var now = quotesCache.clockNow()
      var held = snap.symbols.filter(function(s) { return !!quotes[s] })
      var stale = held.filter(function(s) { return !by[s] || by[s].quote !== quotes[s] })
      if (stale.length > 0) {
        for (var i = 0; i < stale.length && Date.now() < until; i++) {
          var q = quotes[stale[i]]
          by[stale[i]] = { quote: q, text: JSON.stringify(Quote.packQuote(q)) }
        }
        textStep.start()
        return
      }
      var kept = Object.create(null)
      var seen = Object.create(null)
      var seenFunds = Object.create(null)
      var saved = held.map(function(s) {
        kept[s] = by[s]
        seen[s] = true
        var listed = Overnight.listDateSettled(listDates[s], now)
        var figures = Quote.savedFundamentals(snap.fundamentals[s], now)
        if (figures) seenFunds[s] = figures.checkedAt
        return JSON.stringify(s) + ':{"quote":' + by[s].text + ',"receivedAt":' + JSON.stringify((entries[s] || {}).receivedAt || 0)
          + (listed ? ',"listed":true' : "") + (figures ? ',"fundamentals":' + JSON.stringify(figures) : "") + "}"
      })
      quotesCache.quoteTexts.by = kept
      quotesCache.persisted = seen
      quotesCache.persistedFundamentals = seenFunds
      quotesCache.writeAsync(quotesCache.path, '{"version":1,"quotes":{' + saved.join(",") + "}}\n")
    }
  }
}
