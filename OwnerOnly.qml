import QtQuick
import Quickshell
import Quickshell.Io
import "Commands.js" as Commands
// Keeps Stonks' files its owner's alone. The cache folder is named for the
// plugin's id, and nothing is written in it until the id is known and it is
// 0700; writes asked sooner wait, the latest per path.
// Quickshell writes a new file 0644, the shell's umask, and an atomic write
// keeps an old file's mode, so each written file gets `chmod go=`.
Item {
  id: root

  // The plugin's id, the cache folder's name; "" until the manifest has
  // named it, and meanwhile there is no folder.
  property string pluginId: ""
  readonly property string folder: pluginId ? (Quickshell.env("XDG_CACHE_HOME") || Quickshell.env("HOME") + "/.cache") + "/" + pluginId : ""
  property bool made: false
  property bool ready: false
  property var held: ({})
  property var owed: []
  property var changing: []
  // Paths already secured with `chmod go=` in this session: subsequent atomic
  // overwrites keep the mode, so chmod need not fork on every save.
  readonly property var secured: ({})
  property string creatingPath: ""
  property string creatingText: ""
  readonly property var creatingEnvironment: ({ STONKS_TEXT: root.creatingText })
  property var creatingDone: null
  property int createdCode: -1
  property string replacingPath: ""
  property string replacingText: ""
  property int replacingCap: 0
  property var replacingDone: null
  property int replacedCode: -1
  property string exitPath: ""

  // With blockWrites, a failed save is heard before setText returns. Bytes
  // the same as the last write's are skipped: neither saved nor failed.
  // Quickshell skips them even when that write failed, so the write after a
  // failed one starts from no path.
  property bool failed: false
  function write(path, data) {
    if (!root.made) {
      root.held[path] = data
      root.makeFolder()
      return false
    }
    if (root.failed) file.path = ""
    file.path = path
    root.failed = false
    if (typeof data === "string") file.setText(data)
    else file.setData(data)
    return !root.failed
  }

  // Async write for large cache files (such as quotes.json) where the caller
  // does not need a synchronous pass/fail return on the shell's thread.
  // Overlapping writes serialize through `asyncQueued` so `asyncFile.path` is
  // never replaced mid-write.
  property var heldAsync: ({})
  property bool asyncWriting: false
  property var asyncQueued: ({})
  property int asyncGen: 0
  function writeAsync(path, data) {
    if (!root.made) {
      root.heldAsync[path] = data
      root.makeFolder()
      return
    }
    if (root.asyncWriting) {
      root.asyncQueued[path] = data
      return
    }
    root.asyncWriting = true
    root.asyncGen++
    asyncFile.path = ""
    asyncFile.path = path
    if (typeof data === "string") asyncFile.setText(data)
    else asyncFile.setData(data)
  }
  function finishAsync(gen) {
    if (root.asyncGen !== gen) return
    root.asyncWriting = false
    var queued = Object.keys(root.asyncQueued)
    if (queued.length === 0) {
      asyncFile.path = ""
      return
    }
    var nextPath = queued[0]
    var nextData = root.asyncQueued[nextPath]
    delete root.asyncQueued[nextPath]
    root.writeAsync(nextPath, nextData)
  }

  function forget(path) {
    if (path) delete root.secured[path]
  }

  function keep(paths) {
    var fresh = paths.filter(function(path) { return !!path && !root.secured[path] && root.owed.indexOf(path) < 0 })
    if (fresh.length === 0) return
    root.owed = root.owed.concat(fresh)
    root.next()
  }

  function next() {
    if (chmod.running || root.owed.length === 0) return
    root.changing = root.owed
    root.owed = []
    chmod.code = -1
    chmod.running = true
  }

  // Calls done(false) while another create is running, and where the file
  // couldn't be made, even if one is there by then.
  // No other account reads it, and no reader sees it half written
  // (`Commands.createPrivately`).
  function create(path, text, done) {
    if (creating.running || root.creatingDone) return done(false)
    root.forget(path)
    root.creatingPath = path
    root.creatingText = text
    root.creatingDone = done
    root.createdCode = -1
    creating.running = true
  }

  // Atomically replaces an existing non-symlink file with a 0600 temp file
  // written from stdin so there is never a post-write chmod window.
  function replace(path, text, cap, done) {
    if (replacing.running || root.replacingDone) return done(false)
    root.forget(path)
    root.replacingPath = path
    root.replacingText = text
    root.replacingCap = cap
    root.replacingDone = done
    root.replacedCode = -1
    replacing.stdinEnabled = true
    replacing.running = true
  }

  // Best-effort owner-only tightening that survives shell teardown after a
  // synchronous exit save.
  function secureDetached(path) {
    if (!path) return
    root.exitPath = path
    exitChmod.startDetached()
  }

  FileView {
    id: file
    preload: false
    blockWrites: true
    atomicWrites: true
    onSaved: root.keep([file.path])
    onSaveFailed: {
      root.forget(file.path)
      root.failed = true
    }
  }

  FileView {
    id: asyncFile
    preload: false
    blockWrites: false
    atomicWrites: true
    printErrors: false
    onSaved: {
      var savedPath = asyncFile.path
      var gen = root.asyncGen
      if (savedPath) root.keep([savedPath])
      Qt.callLater(function() { root.finishAsync(gen) })
    }
    onSaveFailed: {
      var failedPath = asyncFile.path
      var gen = root.asyncGen
      root.forget(failedPath)
      Qt.callLater(function() { root.finishAsync(gen) })
    }
  }

  // The id comes once: as the service is made, or just after (`Plugin`).
  // The make starts a turn later, once its command names the folder. A make
  // that fails drops what waits, and the next write asks again.
  Component.onCompleted: if (root.folder !== "") Qt.callLater(root.makeFolder)
  onFolderChanged: if (root.folder !== "") { root.ready = false; Qt.callLater(root.makeFolder) }
  function makeFolder() {
    if (root.folder === "" || make.running || root.made) return
    make.code = -1
    make.running = true
  }

  // Each read as `running` falls, since a command that fails to start
  // never exits.
  Process {
    id: make
    property int code: -1
    command: Commands.bounded(5, ["sh", "-c", "[ ! -L \"$1\" ] && umask 077 && mkdir -p -- \"$1\" && [ ! -L \"$1\" ] && [ -d \"$1\" ] && chmod go= -- \"$1\"", "sh", root.folder])
    onExited: function(code) { make.code = code }
    onRunningChanged: {
      if (running) return
      root.made = make.code === 0
      root.ready = true
      var waiting = root.held
      var waitingAsync = root.heldAsync
      root.held = ({})
      root.heldAsync = ({})
      if (!root.made) {
        console.warn("stonks: can't make " + root.folder + " yours alone; writing nothing there")
        return
      }
      for (var path in waiting) root.write(path, waiting[path])
      for (var apath in waitingAsync) root.writeAsync(apath, waitingAsync[apath])
    }
  }

  Process {
    id: chmod
    property int code: -1
    command: Commands.bounded(5, ["sh", "-c",
      "rc=0; for p in \"$@\"; do if [ -L \"$p\" ]; then rc=1; else case $(stat -c %04a -- \"$p\" 2> /dev/null) in ??00) ;; *) chmod go= -- \"$p\" || rc=1 ;; esac; fi; done; exit $rc",
      "sh"].concat(root.changing))
    onExited: function(code) { chmod.code = code }
    onRunningChanged: {
      if (running) return
      if (chmod.code === 0) {
        for (var i = 0; i < root.changing.length; i++) root.secured[root.changing[i]] = true
      } else {
        console.warn("stonks: can't restrict permissions on " + root.changing.join(", "))
      }
      root.next()
    }
  }

  Process {
    id: creating
    command: Commands.createPrivately(root.creatingPath)
    environment: root.creatingEnvironment
    onExited: function(code) { root.createdCode = code }
    // A process that fails to start ends with no exit.
    onRunningChanged: {
      if (creating.running || !root.creatingDone) return
      var done = root.creatingDone
      root.creatingDone = null
      root.creatingPath = ""
      root.creatingText = ""
      done(root.createdCode === 0)
    }
  }

  Process {
    id: replacing
    command: Commands.replacePrivately(root.replacingPath, root.replacingCap)
    onStarted: {
      if (root.replacingText !== "") write(root.replacingText)
      root.replacingText = ""
      stdinEnabled = false
    }
    onExited: function(code) { root.replacedCode = code }
    onRunningChanged: {
      if (replacing.running || !root.replacingDone) return
      var path = root.replacingPath
      var ok = root.replacedCode === 0
      var done = root.replacingDone
      root.replacingDone = null
      root.replacingPath = ""
      root.replacingText = ""
      if (ok && path) root.secured[path] = true
      done(ok)
    }
  }

  Process {
    id: exitChmod
    command: Commands.chmodPrivate(root.exitPath)
  }
}
