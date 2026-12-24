pragma ComponentBehavior: Bound

import QtQuick
import Quickshell
import Quickshell.Io
import "Commands.js" as Commands
import "Settings.js" as Settings

// The lists file, ~/.config/omarchy/<id>.json, read and written asynchronously
// via native Quickshell FileView (atomicWrites: true, watchChanges: true).
// Never overwrites an unreadable file, keeps unknown JSON keys, replays queued
// local edits over hand edits, and runs one-shot `chmod 600` only on first
// creation (subsequent atomic writes preserve 0600 with zero forks).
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
  property string lastGoodText: ""
  property var pending: []
  property var inFlight: []
  property var writeJob: null

  // Single-flight I/O state: "idle" | "reading" | "writing".
  property string busy: "idle"
  property bool watchDirty: false
  property bool needRead: false
  property bool savePaused: false
  property bool userRetry: false
  property bool secured: false
  property bool destroying: false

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

  Component.onDestruction: {
    root.destroying = true
    settleWrite.stop()
  }

  onPathChanged: {
    root.secured = false
    root.watchDirty = false
    root.needRead = false
    if (root.path !== "") {
      root.busy = "reading"
      fileView.path = root.path
    } else {
      fileView.path = ""
    }
  }

  property bool stepScheduled: false
  function scheduleStep() {
    if (root.stepScheduled || root.destroying) return
    root.stepScheduled = true
    Qt.callLater(function() {
      root.stepScheduled = false
      root.step()
    })
  }

  function step() {
    if (root.destroying || root.path === "" || root.busy !== "idle") return
    if (!root.ready || root.watchDirty || root.needRead) {
      root.watchDirty = false
      root.needRead = false
      root.busy = "reading"
      fileView.reload()
      return
    }
    if (root.unreadable || root.pending.length === 0 || settleWrite.running) return
    if (root.savePaused && !root.userRetry) return
    var base = root.disk.status === "ok" ? root.disk.settings : Settings.fileSettings(null)
    var merged = root.replayOps(base, root.pending)
    var body = JSON.stringify(merged, null, 2) + "\n"
    if (Commands.fileBytes(body) > root.cap) { root.failSave(); return }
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
    var keepingOverCap = root.saveFailed && root.tooLarge(root.fileSettings)
    if (settleWrite.running) { settleWrite.stop(); root.editsUnsaved = true }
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

  function onReadText(text, bytes) {
    if (bytes > root.cap || !Commands.wholeText(text, bytes)) {
      root.disk = { status: "unreadable", text: "", settings: null }
      root.takeUnreadable()
      return
    }
    if (root.ready && root.disk.status === "ok" && text === root.disk.text && root.pending.length === 0) {
      if (root.userRetry) { root.userRetry = false; root.saveChecked(true) }
      return
    }
    var parsed = Settings.readListsFile(text)
    if (!parsed) {
      root.disk = { status: "unreadable", text: "", settings: null }
      root.takeUnreadable()
      return
    }
    var sameAsGood = text === root.lastGoodText
    root.disk = { status: "ok", text: text, settings: parsed }
    root.lastGoodText = text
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
      root.scheduleStep()
      return
    }
    root.saveFailed = false
    root.savePaused = false
    if (root.userRetry) { root.userRetry = false; root.saveChecked(true) }
    if (!root.ready || !Settings.settingsEqual(parsed, root.fileSettings)) root.adopt(parsed)
  }

  function onReadMissing() {
    root.secured = false
    root.disk = { status: "missing", text: "", settings: null }
    root.unreadable = false
    if (!root.ready) {
      shellView.path = Quickshell.env("HOME") + "/.config/omarchy/shell.json"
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
      var text = String(fileView.text() || "")
      var bytes = fileView.data().byteLength
      root.busy = "idle"
      root.onReadText(text, bytes)
      if (root.watchDirty && root.busy === "idle") root.scheduleStep()
    }
    onLoadFailed: function(error) {
      if (root.destroying) return
      root.busy = "idle"
      if (error === FileViewError.FileNotFound) {
        root.onReadMissing()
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
        root.lastGoodText = job.body
        if ((job.created || !root.secured) && !chmodProc.running) {
          root.secured = true
          chmodProc.running = true
        }
      }
      root.saveFailed = false
      root.savePaused = false
      root.userRetry = false
      root.saveChecked(true)
      root.scheduleStep()
    }
    onSaveFailed: function(error) {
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
    onLoadFailed: {
      shellView.path = ""
      root.takeShell("")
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
    root.step()
  }

  // One-time 0600 on creation (or first write of an existing 0644 file);
  // Quickshell's atomicWrites preserves 0600 on every later save with 0 forks.
  Process {
    id: chmodProc
    command: root.path !== "" ? Commands.bounded(5, ["chmod", "600", "--", root.path]) : []
  }

  Component.onCompleted: {
    if (root.path !== "") root.busy = "reading"
  }
}
