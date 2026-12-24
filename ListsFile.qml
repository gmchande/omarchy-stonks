pragma ComponentBehavior: Bound

import QtQuick
import Quickshell
import Quickshell.Io
import "Commands.js" as Commands
import "Settings.js" as Settings

// The lists file, ~/.config/omarchy/<id>.json: read and watched asynchronously
// via native Quickshell FileView (0 spawns at boot or polling), and published
// on user-initiated saves via atomic 0600 SHA-256 compare-and-swap so an
// unheard external edit or malformed JSON is never overwritten and the file is
// private from byte 0.
Item {
  id: root

  property string pluginId: ""
  property var fileSettings: Settings.fileSettings(null)
  signal started()
  signal saveChecked(bool saved)

  readonly property string path: pluginId ? Quickshell.env("HOME") + "/" + Settings.listsFile(pluginId) : ""
  readonly property int cap: 131072
  // Leave room for the STONKS_TEXT= env name and NUL terminator under Linux's 128 KiB MAX_ARG_STRLEN.
  readonly property int saveCap: cap - 128
  readonly property int maxPending: 256
  readonly property int maxConflicts: 4
  property bool ready: false
  property bool unreadable: false
  property bool editsUnsaved: false
  onUnreadableChanged: if (!unreadable) editsUnsaved = false
  property bool saveFailed: false
  readonly property bool saving: pending.length > 0 || inFlight.length > 0

  property var disk: ({ status: "unknown", text: "", hash: "", settings: null })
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
  property int conflicts: 0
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
    return Commands.fileBytes(JSON.stringify(settings, null, 2) + "\n") > root.saveCap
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
    root.conflicts = 0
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
    root.conflicts = 0
    root.needRead = true
    root.step()
  }

  Component.onDestruction: {
    root.destroying = true
    settleWrite.stop()
  }

  onPathChanged: {
    root.watchDirty = false
    root.needRead = false
    root.conflicts = 0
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
    if (Commands.fileBytes(body) > root.saveCap) { root.failSave(); return }
    if (root.disk.status === "ok" && body === root.disk.text) {
      root.pending = []
      root.saveFailed = false
      root.savePaused = false
      if (root.userRetry) { root.userRetry = false; root.saveChecked(true) }
      return
    }
    var mode = root.disk.status === "missing" ? "create" : "replace"
    root.busy = "writing"
    root.inFlight = root.pending
    root.pending = []
    root.writeJob = { body: body, hash: Commands.sha256Text(body), settings: merged, mode: mode, want: root.disk.hash }
    publishProc.code = -1
    publishProc.environment = { STONKS_TEXT: body }
    publishProc.running = true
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

  function onReadText(text, bytes, rawData) {
    if (bytes > root.cap || !Commands.wholeText(text, bytes)) {
      root.disk = { status: "unreadable", text: "", hash: "", settings: null }
      root.takeUnreadable()
      return
    }
    var hash = Commands.sha256Bytes(rawData)
    if (root.ready && root.disk.status === "ok" && hash === root.disk.hash && root.pending.length === 0) {
      if (root.userRetry) { root.userRetry = false; root.saveChecked(true) }
      return
    }
    var parsed = Settings.readListsFile(text)
    if (!parsed) {
      root.disk = { status: "unreadable", text: "", hash: "", settings: null }
      root.takeUnreadable()
      return
    }
    var sameAsGood = text === root.lastGoodText
    root.disk = { status: "ok", text: text, hash: hash, settings: parsed }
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
    root.disk = { status: "missing", text: "", hash: "", settings: null }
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
    watchChanges: true
    printErrors: false
    onLoaded: {
      if (root.destroying) return
      var raw = fileView.data()
      var text = String(fileView.text() || "")
      var bytes = raw.byteLength
      root.busy = "idle"
      root.onReadText(text, bytes, raw)
      if (root.watchDirty && root.busy === "idle") root.scheduleStep()
    }
    onLoadFailed: function(error) {
      if (root.destroying) return
      if (error === FileViewError.FileNotFound) {
        // Check whether ENOENT is a dangling symlink before treating as missing.
        linkCheckProc.code = -1
        linkCheckProc.running = true
        return
      }
      root.busy = "idle"
      root.disk = { status: "unreadable", text: "", hash: "", settings: null }
      root.takeUnreadable()
      if (root.watchDirty && root.busy === "idle") root.scheduleStep()
    }
    onFileChanged: {
      if (root.destroying) return
      root.watchDirty = true
      if (root.busy === "idle") root.scheduleStep()
    }
  }

  // Runs only when FileView reports FileNotFound (never on normal boot with an
  // existing lists file) so a dangling symlink is refused rather than created.
  Process {
    id: linkCheckProc
    property int code: -1
    command: root.path !== "" ? Commands.isSymlink(root.path) : []
    onExited: function(code) { linkCheckProc.code = code }
    onRunningChanged: {
      if (running || root.destroying) return
      root.busy = "idle"
      if (linkCheckProc.code === 0) {
        root.disk = { status: "unreadable", text: "", hash: "", settings: null }
        root.takeUnreadable()
      } else {
        root.onReadMissing()
      }
      if (root.watchDirty && root.busy === "idle") root.scheduleStep()
    }
  }

  // Conditional atomic 0600 publish on user-initiated saves.
  Process {
    id: publishProc
    property int code: -1
    command: root.writeJob ? Commands.publishLists(root.path, root.writeJob.mode, root.writeJob.want) : []
    onExited: function(code) { publishProc.code = code }
    onRunningChanged: {
      if (running || root.destroying) return
      root.busy = "idle"
      var job = root.writeJob
      var sent = root.inFlight
      root.inFlight = []
      root.writeJob = null
      if (publishProc.code === 0) {
        root.conflicts = 0
        if (job) {
          root.disk = { status: "ok", text: job.body, hash: job.hash, settings: job.settings }
          root.lastGoodText = job.body
        }
        root.saveFailed = false
        root.savePaused = false
        root.userRetry = false
        root.saveChecked(true)
        root.scheduleStep()
        return
      }
      if (publishProc.code === 3) {
        root.disk = { status: "unreadable", text: "", hash: "", settings: null }
        root.pending = root.concatOps(sent, root.pending).ops
        root.takeUnreadable()
        return
      }
      root.pending = root.concatOps(sent, root.pending).ops
      if (publishProc.code === 2 && root.conflicts < root.maxConflicts) {
        root.conflicts++
        root.needRead = true
        root.scheduleStep()
        return
      }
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
    root.scheduleStep()
  }

  Component.onCompleted: {
    if (root.path !== "") root.busy = "reading"
  }
}
