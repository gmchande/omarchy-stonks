import QtQuick
import Quickshell
import Quickshell.Io
import "Commands.js" as Commands
import "Format.js" as Format
import "Overnight.js" as Overnight
import "Quote.js" as Quote
import "Settings.js" as Settings

// The lists file (~/.config/omarchy/<id>.json), read, watched, and atomically
// written asynchronously via native Quickshell FileView. Reloads before
// writing so unheard external edits or malformed JSON are preserved, and
// spawns no processes at cold boot or idle.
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

  // "idle" | "reading" | "securing" | "precheck" | "reserving" | "writing"
  property string busy: "idle"
  property bool prechecked: false
  property bool watchDirty: false
  property bool needRead: false
  property bool savePaused: false
  property bool userRetry: false
  property bool secured: false
  property bool chmodCreate: false
  property int chmodCode: -1
  property int reserveRetries: 0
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
    root.reserveRetries = 0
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
    root.reserveRetries = 0
    root.secured = false
    root.needRead = true
    root.step()
  }

  Component.onDestruction: { root.destroying = true; settleWrite.stop() }

  onPathChanged: {
    root.secured = false
    root.chmodCreate = false
    root.chmodCode = -1
    root.reserveRetries = 0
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

  function commitWrite() {
    var job = root.writeJob
    if (!job) { root.busy = "idle"; return }
    root.busy = "writing"
    fileView.setText(job.body)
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
    if (root.unreadable || root.pending.length === 0 || settleWrite.running || chmodProc.running) return
    if (root.savePaused && !root.userRetry) return
    // For an existing file, verify it is the reader's own, a dotfiles link's
    // target included (`Commands.privateLists`), and tighten it to 0600 BEFORE
    // the final precheck read so invalid bytes placed before securing are
    // caught by precheck and never overwritten.
    if (root.disk.status === "ok" && !root.secured) {
      root.prechecked = false
      root.chmodCreate = false
      root.chmodCode = -1
      root.busy = "securing"
      chmodProc.running = true
      return
    }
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
      root.reserveRetries = 0
      if (root.userRetry) { root.userRetry = false; root.saveChecked(true) }
      return
    }
    root.inFlight = root.pending
    root.pending = []
    var created = root.disk.status === "missing"
    root.writeJob = { body: body, settings: merged, created: created }
    // When missing on disk, reserve an empty 0600 file exclusively before
    // writing so FileView preserves 0600 from the first byte written and a
    // colliding file is reloaded and validated instead of overwritten.
    if (created) {
      root.chmodCreate = true
      root.chmodCode = -1
      root.busy = "reserving"
      chmodProc.running = true
      return
    }
    root.commitWrite()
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
    root.secured = false
    root.unreadable = true
    if (!root.ready) root.adopt(root.fileSettings)
  }

  function onReadText(text, valid, isPrecheck) {
    if (!valid) {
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
    if (root.ready && (root.disk.status !== "ok" || text !== root.disk.text)) root.secured = false
    root.disk = { status: "ok", text: text, settings: parsed }
    root.unreadable = false
    if (root.pending.some(function(op) { return !!op.init }))
      root.pending = root.pending.filter(function(op) { return !op.init })
    if (root.pending.length > 0) {
      var merged = root.replayOps(parsed, root.pending)
      if (!root.ready || !Settings.settingsEqual(merged, root.fileSettings)) root.adopt(merged)
      if (isPrecheck && root.secured) root.prechecked = true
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
    root.secured = false
    root.unreadable = false
    if (!root.ready) {
      shellView.path = root.homeDir ? root.homeDir + "/.config/omarchy/shell.json" : ""
      if (shellView.path === "") root.takeShell("")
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
      var raw = fileView.data()
      var bytes = raw ? raw.byteLength : 0
      if (bytes === 0) {
        root.busy = "idle"
        root.onReadMissing(wasPrecheck)
        if (root.watchDirty && root.busy === "idle") root.scheduleStep()
        return
      }
      var valid = bytes <= root.cap && Format.validUtf8(raw)
      var text = valid ? String(fileView.text() || "") : ""
      root.busy = "idle"
      root.onReadText(text, valid, wasPrecheck)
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
    // A change is read again, never taken as someone else's: the watcher also
    // tells of Stonks' own write, after it has saved. The file is checked
    // again only once a read finds bytes Stonks didn't write (`onReadText`),
    // so a run of saves starts no process after the first.
    onFileChanged: {
      if (root.destroying || root.busy === "securing" || root.busy === "reserving" || root.busy === "writing") return
      root.watchDirty = true
      if (root.busy === "idle") root.scheduleStep()
    }
    onSaved: {
      if (root.destroying) return
      root.busy = "idle"
      var job = root.writeJob
      root.inFlight = []
      root.writeJob = null
      root.reserveRetries = 0
      if (job) root.disk = { status: "ok", text: job.body, settings: job.settings }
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
      root.secured = false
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
      var raw = shellView.data()
      var bytes = raw ? raw.byteLength : 0
      var text = bytes > 0 && bytes <= 1048576 && Format.validUtf8(raw) ? String(shellView.text() || "") : ""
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

  // Tightens an existing file before the final precheck read, or exclusively
  // reserves an empty 0600 file when missing on disk.
  Process {
    id: chmodProc
    command: Commands.privateLists(root.path, root.chmodCreate)
    onExited: function(code) { root.chmodCode = code }
    onRunningChanged: {
      if (running || root.destroying) return
      if (root.busy === "securing") {
        if (root.chmodCode === 0) {
          root.secured = true
          root.watchDirty = false
          root.busy = "idle"
          root.scheduleStep()
        } else if (root.chmodCode === 3 && root.reserveRetries < 2) {
          root.reserveRetries++
          root.secured = false
          root.prechecked = false
          root.needRead = true
          root.busy = "idle"
          root.scheduleStep()
        } else {
          root.secured = false
          root.prechecked = false
          root.busy = "idle"
          root.failSave()
        }
        return
      }
      if (root.busy === "reserving") {
        if (root.chmodCode === 0) {
          root.secured = true
          root.watchDirty = false
          root.commitWrite()
          return
        }
        root.busy = "idle"
        var sent = root.inFlight
        root.inFlight = []
        root.writeJob = null
        root.pending = root.concatOps(sent, root.pending).ops
        if (root.chmodCode === 3 && root.reserveRetries < 2) {
          root.reserveRetries++
          root.prechecked = false
          root.secured = false
          root.needRead = true
          root.scheduleStep()
        } else {
          root.failSave()
        }
        return
      }
      root.scheduleStep()
    }
  }

  Component.onCompleted: if (root.path !== "") root.busy = "reading"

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

    Component.onDestruction: { quotesCache.destroying = true; textStep.stop(); dirProbe.path = "" }

    // ---- Boot seed read (strict byte-cap + raw UTF-8 check before .text())

    FileView {
      id: reader
      path: quotesCache.path
      preload: true
      blockLoading: false
      printErrors: false
      onLoaded: {
        if (quotesCache.destroying) return
        var raw = reader.data()
        var bytes = raw ? raw.byteLength : 0
        var valid = bytes > 0 && bytes <= quotesCache.cap && Format.validUtf8(raw)
        var text = valid ? String(reader.text() || "") : ""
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

    onListsReadyChanged: if (listsReady) seed()

    function seed() {
      if (!quotesCache.listsReady || quotesCache.seeded) return
      if (quotesCache.path === "") {
        quotesCache.unsaved = false
        quotesCache.seeded = true
        return
      }
      if (quotesCache.savedAnswer === null || !quotesCache.engine) return
      var text = quotesCache.savedAnswer.text || ""
      quotesCache.savedAnswer = null
      var saved = quotesCache.parseSaved(text)
      var seen = Object.create(null)
      for (var s in saved) seen[s] = true
      quotesCache.persisted = seen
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

    function noteListedChanged() {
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

    function flush() {
      var eng = quotesCache.engine
      var now = quotesCache.clock ? quotesCache.clock.now : 0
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
      var now = quotesCache.clock ? quotesCache.clock.now : 0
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
      var saved = held.map(function(s) {
        kept[s] = by[s]
        seen[s] = true
        var listed = Overnight.listDateSettled(listDates[s], now)
        return JSON.stringify(s) + ':{"quote":' + by[s].text + ',"receivedAt":' + JSON.stringify((entries[s] || {}).receivedAt || 0)
          + (listed ? ',"listed":true' : "") + "}"
      })
      quotesCache.quoteTexts.by = kept
      quotesCache.persisted = seen
      quotesCache.writeAsync(quotesCache.path, '{"version":1,"quotes":{' + saved.join(",") + "}}\n")
    }
  }
}
