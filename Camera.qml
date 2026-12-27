import QtQuick
import QtCore
import Quickshell
import Quickshell.Io
import "Commands.js" as Commands
import "Figures.js" as Figures
import "Format.js" as Format

// Screenshot hand-off: reads omasnap.conf and user-dirs.dirs asynchronously
// via native FileView, stages the grabbed PNG inside Stonks' 0700 cache dir,
// copies PNG to the clipboard from that private file and atomically commits
// it to the verified destination folder, then notifies via direct argv.
Item {
  id: root

  property string pluginId: ""
  property string shotSymbol: ""
  property string shotStamp: ""
  property var shotItem: null
  property string shotOmasnapFolder: ""
  property string shotPictures: ""
  property string shotLegacyPictures: ""
  property string shotStage: ""
  property string shotDir: ""
  property string shotFile: ""
  property string shotEditor: ""
  property var shotTaken: null
  property var shotDone: null
  property int confPending: 0
  property bool destroying: false
  readonly property bool busy: shotDone !== null

  function absEnv(name) {
    var v = String(Quickshell.env(name) || "")
    return v.charAt(0) === "/" ? v : ""
  }

  readonly property string homeDir: absEnv("HOME")
  readonly property string cacheBase: absEnv("XDG_CACHE_HOME") || (homeDir ? homeDir + "/.cache" : "")
  readonly property string cacheFolder: cacheBase && pluginId ? cacheBase + "/" + pluginId : ""

  function localPath(location) {
    return decodeURIComponent(String(StandardPaths.writableLocation(location)).replace(/^file:\/\//, ""))
  }

  Component.onDestruction: {
    root.destroying = true
    omasnapConf.path = ""
    userDirs.path = ""
    if (naming.running) naming.running = false
    if (discard.running) discard.running = false
    if (commitShot.running) commitShot.running = false
    if (notifyShot.running) notifyShot.running = false
  }

  function confReadDone() {
    if (root.destroying || !root.shotDone) return
    if (--root.confPending <= 0) naming.running = true
  }

  FileView {
    id: omasnapConf
    path: ""
    preload: true
    blockLoading: false
    printErrors: false
    onLoaded: {
      if (root.destroying) return
      var raw = omasnapConf.data()
      var bytes = raw ? raw.byteLength : 0
      var text = bytes > 0 && bytes <= 65536 && Format.validUtf8(raw) ? String(omasnapConf.text() || "") : ""
      root.shotOmasnapFolder = Commands.omasnapFolder(text)
      omasnapConf.path = ""
      root.confReadDone()
    }
    onLoadFailed: {
      if (root.destroying) return
      root.shotOmasnapFolder = ""
      omasnapConf.path = ""
      root.confReadDone()
    }
  }

  FileView {
    id: userDirs
    path: ""
    preload: true
    blockLoading: false
    printErrors: false
    onLoaded: {
      if (root.destroying) return
      var raw = userDirs.data()
      var bytes = raw ? raw.byteLength : 0
      var text = bytes > 0 && bytes <= 65536 && Format.validUtf8(raw) ? String(userDirs.text() || "") : ""
      root.shotLegacyPictures = Commands.userDirsPictures(text)
      userDirs.path = ""
      root.confReadDone()
    }
    onLoadFailed: {
      if (root.destroying) return
      root.shotLegacyPictures = ""
      userDirs.path = ""
      root.confReadDone()
    }
  }

  // `taken()` hears the picture taken before it is saved; `done(code)` gets
  // 0 (saved, copied, announced), 1 (not saved), or 2 (saved, copy failed).
  function shoot(item, symbol, taken, done) {
    if (busy || destroying) return false
    shotSymbol = Figures.fileSymbol(symbol)
    shotStamp = Qt.formatDateTime(new Date(), "yyyy-MM-dd_HH-mm-ss")
    shotItem = item
    shotOmasnapFolder = ""
    shotPictures = localPath(StandardPaths.PicturesLocation)
    shotLegacyPictures = ""
    shotStage = ""
    shotDir = ""
    shotFile = ""
    shotEditor = ""
    shotTaken = taken
    shotDone = done
    var dirsPath = homeDir ? homeDir + "/.config/user-dirs.dirs" : ""
    confPending = dirsPath ? 2 : 1
    omasnapConf.path = localPath(StandardPaths.ConfigLocation) + "/omasnap/omasnap.conf"
    if (dirsPath) userDirs.path = dirsPath
    return true
  }

  function finish(code) {
    var done = shotDone
    shotDone = null
    shotTaken = null
    shotItem = null
    shotStage = ""
    shotDir = ""
    shotFile = ""
    shotEditor = ""
    if (done && !destroying) {
      try { done(code) } catch (e) {}
    }
  }

  // Process 1 of 3: resolve editor + verified target folder, reserve 0600
  // staging PNG inside Stonks' 0700 cache dir, then grab & save PNG there.
  Process {
    id: naming
    command: Commands.screenshotPrepare(root.shotSymbol, root.shotStamp, root.shotOmasnapFolder, root.shotPictures, root.shotLegacyPictures, root.cacheFolder)
    stdout: StdioCollector {
      id: namingOut
      onStreamFinished: {
        if (root.destroying) return
        var named = namingOut.data.byteLength > 8192 ? null : Commands.readScreenshotPrepare(text)
        if (!named) return root.finish(1)
        root.shotEditor = named.editor
        root.shotStage = named.stage
        root.shotDir = named.dir
        var item = root.shotItem
        if (!item || !item.grabToImage(function(result) {
          if (root.destroying) return
          var taken = root.shotTaken
          root.shotTaken = null
          root.shotItem = null
          if (taken) {
            try { taken() } catch (e) {}
          }
          if (!result || !result.saveToFile(root.shotStage)) { discard.running = true; return }
          commitShot.code = -1
          commitShot.running = true
        })) {
          discard.running = true
        }
      }
    }
    onRunningChanged: if (!running && !root.destroying && root.shotDone && root.shotStage === "") root.finish(1)
  }

  Process {
    id: discard
    command: Commands.screenshotDiscard(root.shotStage)
    onRunningChanged: if (!running && !root.destroying) root.finish(1)
  }

  // Process 2 of 3: copy staged PNG to clipboard and atomically commit to destination.
  Process {
    id: commitShot
    property int code: -1
    command: Commands.screenshotCommit(root.shotStage, root.shotDir, root.shotSymbol, root.shotStamp)
    stdout: StdioCollector { id: commitOut }
    onExited: function(code) { commitShot.code = code }
    onRunningChanged: {
      if (running || root.destroying) return
      var dest = commitOut.data.byteLength <= 8192 ? Commands.readScreenshotCommit(commitOut.text) : ""
      if (!dest || (commitShot.code !== 0 && commitShot.code !== 2)) {
        root.finish(1)
        return
      }
      root.shotFile = dest
      if (commitShot.code === 2) {
        root.finish(2)
        return
      }
      notifyShot.running = true
    }
  }

  // Process 3 of 3: direct argv click-to-edit notification (best effort).
  Process {
    id: notifyShot
    command: Commands.screenshotNotify(root.shotFile, root.shotEditor)
    onRunningChanged: if (!running && !root.destroying) root.finish(0)
  }
}
