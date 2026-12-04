import QtQuick
import Quickshell
import Quickshell.Io
import "Commands.js" as Commands
import "Settings.js" as Settings
// The lists file, ~/.config/omarchy/<id>.json: read as the shell starts and
// whenever it changes, written on each change, and read back to be sure the
// write landed. A file that can't be read is never written over. It is read
// outside the shell's thread, and only a regular file of at most `cap`
// bytes is read (`FileRead`): one larger, or anything else there, can't be.
// Nor can one that isn't UTF-8, which Qt reads with U+FFFD in place of a
// name's letter, and a save would write that over the letter.
Item {
  id: root

  // The plugin's id, which names the file: "" until the shell hands it over.
  property string pluginId: ""
  // The keeper of Stonks' files (`OwnerOnly`), which makes a file its
  // owner's alone.
  property var files: null
  // What the file holds: the defaults until its first read, and what was
  // last asked of it where a write hasn't landed.
  property var fileSettings: Settings.fileSettings(null)
  // The first read is in: `fileSettings` is the file's, or the defaults.
  signal started()

  readonly property string path: pluginId ? Quickshell.env("HOME") + "/" + Settings.listsFile(pluginId) : ""
  // 128 KiB. A lists file of 150 stocks in 12 lists is 8 KB, and a new
  // file's text rides in one environment string, which Linux holds to 128
  // KiB (`OwnerOnly.create`).
  readonly property int cap: 131072
  property bool ready: false
  property bool unreadable: false
  // A change made while the file can't be read: only memory holds it.
  property bool editsUnsaved: false
  onUnreadableChanged: if (!unreadable) editsUnsaved = false
  // A save didn't land: Quickshell said so, or the read-back still held the
  // text before it (`takesRead`). The next save writes everything in memory.
  property bool saveFailed: false
  signal saveChecked(bool saved)
  // A change not yet in the file for sure: one waiting for the wheel to
  // rest, for a read out, for the file to be made, for an async write to
  // finish, or a save awaiting its read-back.
  readonly property bool saving: settleWrite.running || writeOwed || making || writing || staleTexts !== null || inFlightEdits.length > 0

  // Pending edit operations applied in memory and not yet written to disk:
  // each entry is either `{ patch }` (scalar persist) or `{ apply }` (pure
  // Settings transform). Replayed onto the disk file whenever an external
  // edit arrives before the write starts. `inFlightEdits` holds the ops of
  // the active write/make until read-back confirms it landed.
  property var pendingEdits: []
  property var inFlightEdits: []
  property bool inFlightFailed: false

  function appendOp(list, op) {
    if (!op) return list
    var out = list.slice()
    if (op.patch && out.length > 0 && out[out.length - 1].patch) {
      out[out.length - 1] = { patch: Object.assign({}, out[out.length - 1].patch, op.patch) }
      return out
    }
    out.push(op)
    return out
  }

  function concatOps(first, second) {
    if (!first || first.length === 0) return second ? second.slice() : []
    if (!second || second.length === 0) return first.slice()
    var out = first.slice()
    for (var i = 0; i < second.length; i++) out = appendOp(out, second[i])
    return out
  }

  function replayOps(base, ops) {
    var cur = base
    for (var i = 0; i < ops.length; i++) {
      var op = ops[i]
      cur = op.patch ? Settings.withValues(cur, op.patch) : op.apply(cur)
    }
    return cur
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
    if (!Settings.settingsEqual(next, root.fileSettings)) {
      root.store(next, { apply: fn }, false, true)
    }
  }

  function store(next, op, settles, knownChanged) {
    var changed = knownChanged !== undefined ? knownChanged : !Settings.settingsEqual(next, root.fileSettings)
    root.fileSettings = next
    if (!root.ready) return
    if (root.unreadable) {
      if (changed) root.editsUnsaved = true
      return
    }
    if (changed) root.pendingEdits = root.appendOp(root.pendingEdits, op)
    if (settles) {
      if (changed || settleWrite.running) settleWrite.restart()
      return
    }
    settleWrite.stop()
    root.commit()
  }

  // The pill's wheel writes the file once it rests. A read of the file
  // meanwhile replays every pending edit onto it.
  Timer {
    id: settleWrite
    interval: 400
    onTriggered: root.commit()
  }
  // Flush any pending delayed save at once (surface close, update restart).
  function flush() {
    if (!settleWrite.running) return
    settleWrite.stop()
    root.commit()
  }
  // The footer's try again.
  function saveAgain() {
    settleWrite.stop()
    root.commit()
  }
  // The shell is going and can't wait for a read, so any pending delayed or
  // queued change is written synchronously only when Stonks knows of no
  // change to the file since its last read. If a read is out or a change
  // notice has arrived without its read finishing, the file on disk may be
  // one Stonks can't read or another writer's newer save, so Stonks leaves
  // it as the other writer made it and writes nothing.
  Component.onDestruction: {
    var pending = settleWrite.running || root.writing || root.writeOwed
    settleWrite.stop()
    root.pendingEdits = []
    root.inFlightEdits = []
    root.inFlightFailed = false
    root.checkingSave = false
    root.writeOwed = false
    if (!pending || !root.ready || root.unreadable || root.missing || root.making || reader.out || root.externalSeen) return
    var body = JSON.stringify(root.fileSettings, null, 2) + "\n"
    if (Commands.fileBytes(body) > root.cap) return
    syncFile.path = ""
    syncFile.path = root.path
    syncFile.setText(body)
    if (root.files) root.files.secureDetached(root.path)
  }

  // Says when the file changes, and reads nothing. While a write or make is
  // in flight, records `externalSeen` so destruction never overwrites an
  // unseen file; once that operation ends it always reads the file back.
  // While a read is out, flags a re-read so an external edit arriving during
  // the read is never missed (coalescing Stonks' own single echo only when no
  // write is waiting).
  property bool skipNextWatch: false
  property bool chmodWarned: false
  property bool externalSeen: false
  property bool changedDuringRead: false
  property int readRetries: 0
  FileView {
    path: root.path
    watchChanges: true
    preload: false
    printErrors: false
    onFileChanged: {
      if (root.making || root.writing) {
        if (root.skipNextWatch) {
          root.skipNextWatch = false
          return
        }
        root.externalSeen = true
        if (root.files) root.files.forget(root.path)
        return
      }
      if (reader.out) {
        if (root.skipNextWatch && !root.writeOwed && root.pendingEdits.length === 0) {
          root.skipNextWatch = false
          return
        }
        root.skipNextWatch = false
        root.changedDuringRead = true
        if (root.files) root.files.forget(root.path)
        return
      }
      if (root.files) root.files.forget(root.path)
      root.readFile()
    }
  }

  // Writes the file asynchronously off the shell's thread into a 0600 temp
  // file and moves it into place (`OwnerOnly.replace`), one write at a time
  // (`writing`), so there is no post-write chmod window. Every finished write
  // reads the file back before any queued edit writes, so an external edit
  // landing meanwhile is preserved and merged.
  property bool writing: false
  // Blocking writer used only on clean exit (`Component.onDestruction`) to
  // land any pending change before the shell terminates.
  FileView {
    id: syncFile
    preload: false
    atomicWrites: true
    blockWrites: true
    printErrors: false
  }
  // The text the file held at the last read or write.
  property string known: ""
  function writeText(text) {
    if (!root.files) {
      root.inFlightFailed = true
      root.readFile()
      return
    }
    root.writing = true
    root.writeOwed = false
    root.known = text
    root.skipNextWatch = true
    root.files.replace(root.path, text, root.cap, function(ok) {
      if (!ok) {
        root.skipNextWatch = false
        console.warn("stonks: failed to write " + root.path)
        root.inFlightFailed = true
      } else if (root.externalSeen && root.files) {
        root.files.forget(root.path)
      }
      root.writing = false
      root.readFile()
    })
  }

  FileRead {
    id: reader
    onDone: function(answer) { root.take(answer) }
  }
  Component.onCompleted: root.readFile()
  onPathChanged: root.readFile()
  function startRead() {
    var tighten = !!root.files && !root.files.secured[root.path]
    reader.read(root.path, root.cap, tighten)
  }
  function readFile() {
    if (root.path === "") return
    root.changedDuringRead = false
    root.readRetries = 0
    root.startRead()
  }

  // A save always reads the file first (`commit` -> `readFile` -> `take` ->
  // `writeNow`), so any external edit not yet seen by the watcher is merged
  // and a file that can't be read is never written over.
  property bool writeOwed: false

  // Only a file not there is missing: one that can't be read is never
  // written over, a save still awaiting its read-back included. What is
  // there now is no text of Stonks', so that wait ends, as for a save from
  // elsewhere.
  function take(read) {
    root.skipNextWatch = false
    if (root.writing || root.making) return
    if (root.changedDuringRead && root.readRetries < 3) {
      root.changedDuringRead = false
      root.readRetries += 1
      root.startRead()
      return
    }
    root.changedDuringRead = false
    root.readRetries = 0
    root.externalSeen = false
    var answer = read.lossy ? { refused: true } : read
    var owed = root.writeOwed
    if (answer.text !== undefined) {
      var wasKnown = root.known
      root.missing = false
      if (root.files) {
        if (answer.tightened) {
          root.files.secured[root.path] = true
          root.chmodWarned = false
        } else if (answer.chmodFailed && !root.chmodWarned) {
          root.chmodWarned = true
          console.warn("stonks: can't restrict permissions on " + root.path)
        }
      }
      root.known = answer.text
      // Stonks' own last save, read back while memory holds a change too
      // large to save: the file is readable and the save landed, and the
      // change stays, unsaved.
      if (root.written !== "" && answer.text === root.written && root.tooLarge(root.fileSettings)) {
        root.staleTexts = null
        root.checkingSave = false
        root.inFlightEdits = []
        root.inFlightFailed = false
        root.writeOwed = false
        root.unreadable = false
        root.saveFailed = true
        return
      }
      var taken = root.takesRead(answer.text)
      if (!taken) {
        if (root.inFlightEdits.length > 0) {
          root.pendingEdits = root.concatOps(root.inFlightEdits, root.pendingEdits)
          root.inFlightEdits = []
        }
        root.inFlightFailed = false
        if (owed) root.writeNow()
        else root.writeOwed = false
        return
      }
      var failedEdits = root.inFlightFailed ? root.inFlightEdits : []
      var mustWrite = owed || failedEdits.length > 0
      if (mustWrite) root.writeOwed = true
      root.inFlightEdits = []
      root.inFlightFailed = false
      if (failedEdits.length > 0) root.pendingEdits = root.concatOps(failedEdits, root.pendingEdits)
      if (!mustWrite) {
        root.takeLoadedSettings(answer.text)
        return
      }
      var parsed = Settings.readListsFile(answer.text)
      if (!parsed) {
        root.pendingEdits = []
        root.takeUnreadableFile()
        root.editsUnsaved = true
        return
      }
      root.unreadable = false
      if (answer.text !== wasKnown) {
        var merged = root.pendingEdits.length > 0 ? root.replayOps(parsed, root.pendingEdits) : parsed
        if (!Settings.settingsEqual(merged, root.fileSettings)) root.adopt(merged)
        if (root.pendingEdits.length === 0) {
          root.writeOwed = false
          return
        }
      }
      root.writeNow()
      return
    }
    root.missing = !!answer.missing
    root.known = ""
    if (root.files) root.files.forget(root.path)
    if (root.missing) {
      var gone = root.takesRead(null)
      if (!gone && root.inFlightEdits.length > 0) {
        root.pendingEdits = root.concatOps(root.inFlightEdits, root.pendingEdits)
      }
      root.inFlightEdits = []
      root.inFlightFailed = false
      if (owed) {
        root.writeNow()
      } else {
        root.writeOwed = false
        if (gone) {
          root.pendingEdits = []
          root.takeMissingFile()
        }
      }
      return
    }
    root.staleTexts = null
    root.checkingSave = false
    root.saveFailed = false
    root.takeUnreadableFile()
    if (owed) root.editsUnsaved = true
  }

  // While a save awaits its read-back: each text the file may still hold
  // if Stonks' last write was lost, by its md5. Quickshell 0.3.2 reports a
  // write done when a full disk fails its commit (fileview.cpp,
  // FileViewWriter::write), so only a read tells. At most 1024, the first
  // kept: the text the file held before the saves began to fail.
  property var staleTexts: null
  property bool checkingSave: false
  property string written: ""
  // A read of an earlier text, or none, says the last save was lost, and
  // isn't taken. Any other text ends the wait: a save from elsewhere wins.
  function takesRead(text) {
    if (root.making || root.writing) return false
    if (root.staleTexts === null) {
      root.checkingSave = false
      root.saveFailed = false
      return true
    }
    var lost = text === null || (text !== root.written && root.staleTexts["m" + Qt.md5(text)] === true)
    var checking = root.checkingSave
    root.checkingSave = false
    if (checking) {
      if (lost && !root.saveFailed)
        console.warn("stonks: " + root.path + " didn't take the save; keeping the changes until one lands")
      root.saveFailed = lost
      if (!lost) root.staleTexts = null
      root.saveChecked(!lost)
    } else if (!lost) {
      root.saveFailed = false
      root.staleTexts = null
    }
    return !lost
  }

  function adopt(settings) {
    root.fileSettings = Settings.fileSettings(settings)
    if (!root.ready) {
      root.ready = true
      root.started()
    }
  }

  function takeLoadedSettings(text) {
    var parsed = Settings.readListsFile(text)
    if (!parsed) {
      root.takeUnreadableFile()
      return
    }
    root.unreadable = false
    if (settleWrite.running && root.pendingEdits.length > 0) {
      parsed = root.replayOps(parsed, root.pendingEdits)
    } else if (!settleWrite.running) {
      root.pendingEdits = []
    }
    if (root.ready && Settings.settingsEqual(parsed, root.fileSettings)) return
    root.adopt(parsed)
  }

  function takeUnreadableFile() {
    if (!root.unreadable)
      console.warn("stonks: " + root.path + " can't be read; saving nothing until it can")
    if (settleWrite.running) {
      settleWrite.stop()
      root.editsUnsaved = true
    }
    root.pendingEdits = []
    root.inFlightEdits = []
    root.inFlightFailed = false
    root.checkingSave = false
    root.writeOwed = false
    root.unreadable = true
    if (!root.ready) root.adopt(root.fileSettings)
  }

  // On a first start with no lists file, the bar's own entry in the shell's
  // shell.json, where an older Stonks kept its symbols, starts it
  // (`FileRead`, at most 1 MiB: Omarchy's own is a few KB).
  function takeMissingFile() {
    root.unreadable = false
    if (root.ready) return root.takeDefaults()
    shellReader.read(Quickshell.env("HOME") + "/.config/omarchy/shell.json", 1048576)
  }
  FileRead {
    id: shellReader
    onDone: function(answer) { root.takeShell(answer.text) }
  }
  // A lists file read meanwhile wins.
  function takeShell(text) {
    if (root.ready || !root.missing) return
    var shell = null
    try { shell = JSON.parse(text) } catch (e) {}
    var fromBar = Settings.settingsFromBar(shell, root.pluginId)
    if (!fromBar) return root.takeDefaults()
    root.adopt(fromBar)
    root.commit()
  }
  function takeDefaults() {
    console.warn("stonks: lists file missing; using defaults")
    root.adopt(Settings.fileSettings(null))
  }

  // Read back once written (`takesRead`). A text over the cap is never
  // written, since Stonks couldn't read it back: the file keeps what it
  // held, and the footer says the changes aren't saved until they fit.
  function tooLarge(settings) {
    return Commands.fileBytes(JSON.stringify(settings, null, 2) + "\n") > root.cap
  }
  function commit() {
    if (!root.ready || root.unreadable) {
      root.pendingEdits = []
      root.writeOwed = false
      return
    }
    var body = JSON.stringify(root.fileSettings, null, 2) + "\n"
    if (Commands.fileBytes(body) > root.cap) {
      root.writeOwed = false
      root.saveFailed = true
      return
    }
    root.writeOwed = true
    if (!reader.out && !root.writing && !root.making) root.readFile()
  }
  function writeNow() {
    if (!root.ready || root.unreadable) {
      root.pendingEdits = []
      root.writeOwed = false
      return
    }
    var body = JSON.stringify(root.fileSettings, null, 2) + "\n"
    if (Commands.fileBytes(body) > root.cap) {
      root.writeOwed = false
      root.saveFailed = true
      return
    }
    root.writeBody(body)
  }
  function writeBody(body) {
    var before = root.known
    if (body === before && root.staleTexts === null) {
      root.saveFailed = false
      root.pendingEdits = []
      root.writeOwed = false
      return
    }
    if (root.staleTexts === null) root.staleTexts = {}
    else root.stale(root.written)
    root.stale(before)
    root.checkingSave = true
    root.written = body
    root.inFlightEdits = root.pendingEdits
    root.inFlightFailed = false
    root.pendingEdits = []
    if (root.missing) return root.makeFile()
    root.writeText(body)
  }
  // Keys never read as numbers, so they keep the order they came in.
  function stale(text) {
    var keys = Object.keys(root.staleTexts)
    if (keys.length >= 1024) delete root.staleTexts[keys[1]]
    root.staleTexts["m" + Qt.md5(text)] = true
  }

  // A missing lists file is made, not written: Quickshell writes a new file
  // 0644 under the shell's umask, readable by other accounts until a chmod.
  // Once made (or failed), the file is always read back before any queued
  // edit writes, so an external file created meanwhile is preserved.
  property bool missing: false
  property bool making: false
  function makeFile() {
    root.making = true
    root.writeOwed = false
    root.skipNextWatch = true
    root.files.create(root.path, root.written, function(made) {
      root.making = false
      if (made) {
        root.missing = false
        root.known = root.written
        if (root.files) root.files.secured[root.path] = true
      } else {
        root.skipNextWatch = false
        root.inFlightFailed = true
      }
      root.readFile()
    })
  }
}
