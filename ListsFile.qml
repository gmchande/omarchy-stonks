pragma ComponentBehavior: Bound

import QtQuick
import Quickshell
import Quickshell.Io
import "Commands.js" as Commands
import "Settings.js" as Settings
// The lists file, ~/.config/omarchy/<id>.json: one single-flight loop
// (`idle` / `reading` / `writing`) over one confirmed disk snapshot and one
// bounded queue of pending edit operations. Reads and publishes run off the
// shell's thread (`Commands.readLists`, `Commands.publishLists`), tightening
// owner-only permissions on read and verifying target, raw md5 and stat
// revision right before moving a 0600 temp file into place. A file that can't
// be read or whose revision moved is never written over.
Item {
  id: root

  // The plugin's id, which names the file: "" until the shell hands it over.
  property string pluginId: ""
  // What the file holds: the defaults until its first read, and what was
  // last asked of it where a write hasn't landed.
  property var fileSettings: Settings.fileSettings(null)
  // The first read is in: `fileSettings` is the file's, or the defaults.
  signal started()
  signal saveChecked(bool saved)

  readonly property string path: pluginId ? Quickshell.env("HOME") + "/" + Settings.listsFile(pluginId) : ""
  // 128 KiB. A lists file of 150 stocks in 12 lists is 8 KB.
  readonly property int cap: 131072
  readonly property int maxPending: 256
  property bool ready: false
  property bool unreadable: false
  // A change made while the file can't be read: only memory holds it.
  property bool editsUnsaved: false
  onUnreadableChanged: if (!unreadable) editsUnsaved = false
  // A save didn't land: write error, over-cap size, queue cap, or churn past retries.
  property bool saveFailed: false
  // A change not yet confirmed on disk.
  readonly property bool saving: pending.length > 0 || inFlight.length > 0

  // Confirmed disk snapshot, plus the last valid text (so an over-cap change
  // survives an unreadable -> original-file cycle and yields to any other edit).
  property var disk: ({ status: "unknown", text: "", settings: null, rev: "", hash: "", writable: true })
  property string lastGoodText: ""
  property var pending: []
  property var inFlight: []

  // Single-flight I/O state.
  property string busy: "idle"
  property bool watchDirty: false
  property bool needRead: false
  property bool savePaused: false
  property bool userRetry: false
  property bool chmodWarned: false
  property int conflicts: 0
  property int deferred: 0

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

  function tooLarge(settings) {
    return Commands.fileBytes(JSON.stringify(settings, null, 2) + "\n") > root.cap
  }

  function persist(values, settles) {
    var patch = Object.assign({}, values)
    var next = Settings.withValues(root.fileSettings, patch)
    root.store(next, { patch: patch }, settles, next !== root.fileSettings)
  }

  // Applies a pure transform `fn(settings)` in memory and queues it to be
  // replayed onto any external edit that lands before the write.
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
      var combined = root.concatOps(root.inFlight, root.pending)
      if (root.appendOp(combined.ops, op).overflow) { root.saveFailed = true; root.savePaused = true; return }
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

  // The pill's wheel and view switches wait briefly before writing.
  Timer { id: settleWrite; interval: 400; onTriggered: root.step() }
  // Deferred retry after rapid external churn exhausts immediate CAS retries.
  Timer { id: retryTimer; interval: 500; onTriggered: { root.needRead = true; root.step() } }

  // Flush any pending delayed save at once (surface close, update restart).
  function flush() {
    if (!settleWrite.running) return
    settleWrite.stop()
    root.step()
  }

  // The footer's try again.
  function saveAgain() {
    settleWrite.stop()
    retryTimer.stop()
    root.conflicts = 0
    root.deferred = 0
    root.savePaused = false
    root.userRetry = true
    root.needRead = true
    root.step()
  }

  // On clean exit, never write over an unconfirmed file: run the same CAS
  // publish detached only when idle and clean, so any external edit or
  // unreadable file landing meanwhile causes CAS to exit 2 untouched.
  property var exitJob: null
  Component.onDestruction: {
    var waitingRetry = retryTimer.running
    settleWrite.stop()
    retryTimer.stop()
    if (!root.ready || root.unreadable || root.busy !== "idle" || root.watchDirty
        || root.needRead || root.savePaused || waitingRetry || root.pending.length === 0) return
    if (root.disk.status !== "ok" && root.disk.status !== "missing") return
    if (root.disk.status === "ok" && !root.disk.writable) return
    var base = root.disk.status === "ok" ? root.disk.settings : Settings.fileSettings(null)
    var body = JSON.stringify(root.replayOps(base, root.pending), null, 2) + "\n"
    var bytes = Commands.fileBytes(body)
    // Leave room for "STONKS_TEXT=" and NUL inside Linux's 128 KiB env-entry limit.
    if (bytes > root.cap - 128 || (root.disk.status === "ok" && body === root.disk.text)) return
    root.exitJob = {
      mode: root.disk.status === "missing" ? "create" : "replace",
      bytes: bytes, rev: root.disk.rev, hash: root.disk.hash, body: body
    }
    exitPublish.startDetached()
  }

  FileView {
    path: root.path
    watchChanges: true
    preload: false
    printErrors: false
    onFileChanged: {
      root.watchDirty = true
      if (root.busy === "idle" && !retryTimer.running) root.step()
    }
  }

  Component.onCompleted: root.step()
  onPathChanged: { root.watchDirty = true; root.step() }

  // The single transition function: every read and publish starts here.
  function step() {
    if (root.path === "" || root.busy !== "idle") return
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
    var bytes = Commands.fileBytes(body)
    if (bytes > root.cap) { root.failSave(); return }
    if (root.disk.status === "ok" && body === root.disk.text) {
      root.pending = []
      root.conflicts = 0
      root.deferred = 0
      root.saveFailed = false
      root.savePaused = false
      if (root.userRetry) { root.userRetry = false; root.saveChecked(true) }
      return
    }
    if (root.disk.status === "ok" && !root.disk.writable) {
      console.warn("stonks: failed to write " + root.path)
      root.failSave()
      return
    }
    root.startPublish(root.disk.status === "missing" ? "create" : "replace", body, bytes, merged)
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

  // ---- Off-thread read, publish, first-run shell.json migration, and detached exit

  property int readCode: -1
  Process {
    id: readerProc
    command: root.path !== "" ? Commands.readLists(root.path, root.cap) : []
    stdout: StdioCollector { id: readOut }
    stderr: StdioCollector { id: readMeta }
    onExited: function(code) { root.readCode = code }
    onRunningChanged: {
      if (running) return
      var answer = Commands.readListsAnswer(root.readCode, readOut.data.byteLength, readOut.text, readMeta.text, root.cap)
      root.busy = "idle"
      root.onReadDone(answer)
    }
  }

  function onReadDone(answer) {
    if (answer.kind === "changed" || root.watchDirty) {
      root.watchDirty = false
      if (root.savePaused) { retryTimer.interval = 1000; retryTimer.restart(); return }
      if (root.conflicts < 3) { root.conflicts += 1; root.needRead = true; root.step(); return }
      root.deferRetry()
      return
    }
    if (answer.kind === "refused") {
      root.disk = { status: "unreadable", text: "", settings: null, rev: "", hash: "", writable: false }
      root.takeUnreadable()
      return
    }
    if (answer.kind === "missing") {
      root.disk = { status: "missing", text: "", settings: null, rev: "", hash: "", writable: true }
      root.unreadable = false
      if (!root.ready) {
        shellReader.read(Quickshell.env("HOME") + "/.config/omarchy/shell.json", 1048576)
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
        root.step()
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
    if (answer.chmodFailed && !root.chmodWarned) {
      root.chmodWarned = true
      console.warn("stonks: can't restrict permissions on " + root.path)
    }
    if (root.ready && root.disk.status === "ok" && answer.rev === root.disk.rev && answer.hash === root.disk.hash
        && answer.writable === root.disk.writable && root.pending.length === 0) {
      root.conflicts = 0
      root.deferred = 0
      if (root.userRetry) { root.userRetry = false; root.saveChecked(true) }
      return
    }
    var parsed = Settings.readListsFile(answer.text)
    if (!parsed) {
      root.disk = { status: "unreadable", text: "", settings: null, rev: "", hash: "", writable: false }
      root.takeUnreadable()
      return
    }
    var sameAsGood = answer.text === root.lastGoodText
    root.disk = { status: "ok", text: answer.text, settings: parsed, rev: answer.rev, hash: answer.hash, writable: answer.writable }
    root.lastGoodText = answer.text
    root.unreadable = false
    if (root.pending.some(function(op) { return !!op.init })) {
      root.pending = root.pending.filter(function(op) { return !op.init })
    }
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
      root.step()
      return
    }
    root.saveFailed = false
    root.savePaused = false
    root.conflicts = 0
    root.deferred = 0
    if (root.userRetry) { root.userRetry = false; root.saveChecked(true) }
    if (!root.ready || !Settings.settingsEqual(parsed, root.fileSettings)) root.adopt(parsed)
  }

  // On a first start with no lists file, the bar's own entry in shell.json,
  // where an older Stonks kept its symbols, starts it.
  FileRead {
    id: shellReader
    onDone: function(answer) { root.takeShell(answer.text) }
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
    root.step()
  }

  property var pubJob: null
  property int pubCode: -1
  function startPublish(mode, body, bytes, settings) {
    root.busy = "writing"
    root.inFlight = root.pending
    root.pending = []
    root.pubCode = -1
    root.pubJob = {
      mode: mode, body: body, bytes: bytes, settings: settings,
      rev: root.disk.rev, hash: root.disk.hash
    }
    pubProc.stdinEnabled = true
    pubProc.running = true
  }

  Process {
    id: pubProc
    command: root.pubJob ? Commands.publishLists(root.path, root.pubJob.mode, root.cap, root.pubJob.bytes, root.pubJob.rev, root.pubJob.hash, false) : []
    stdout: StdioCollector { id: pubOut }
    onStarted: {
      if (root.pubJob) write(root.pubJob.body)
      stdinEnabled = false
    }
    onExited: function(code) { root.pubCode = code }
    onRunningChanged: {
      if (running) return
      root.busy = "idle"
      var sent = root.inFlight
      var job = root.pubJob
      root.inFlight = []
      root.pubJob = null
      if (root.pubCode === 0 && job) {
        var meta = Commands.readPublishedLists(pubOut.text)
        root.disk = { status: "ok", text: job.body, settings: job.settings, rev: meta.rev, hash: meta.hash, writable: true }
        root.lastGoodText = job.body
        if (meta.rev === "") root.needRead = true
        root.conflicts = 0
        root.deferred = 0
        root.saveFailed = false
        root.savePaused = false
        root.userRetry = false
        root.saveChecked(true)
        root.step()
        return
      }
      var restored = root.concatOps(sent, root.pending)
      root.pending = restored.ops
      if (root.pubCode === 2) {
        if (root.conflicts < 3) { root.conflicts += 1; root.needRead = true; root.step(); return }
        root.deferRetry()
        return
      }
      console.warn("stonks: failed to write " + root.path)
      root.failSave()
    }
  }

  readonly property var exitEnv: root.exitJob ? ({ STONKS_TEXT: root.exitJob.body }) : ({})
  Process {
    id: exitPublish
    command: root.exitJob ? Commands.publishLists(root.path, root.exitJob.mode, root.cap, root.exitJob.bytes, root.exitJob.rev, root.exitJob.hash, true) : []
    environment: root.exitEnv
  }
}
