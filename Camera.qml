import QtQuick
import QtCore
import Quickshell
import Quickshell.Io
import "Commands.js" as Commands

// Screenshot hand-off: reads omasnap.conf and user-dirs.dirs asynchronously
// via native FileView, then runs two finite processes: (1) resolve editor and
// non-colliding path, grab + saveToFile; (2) copy PNG to clipboard + notify.
Item {
  id: root

  property string shotSymbol: ""
  property string shotStamp: ""
  property var shotItem: null
  property string shotOmasnapFolder: ""
  property string shotPictures: ""
  property string shotLegacyPictures: ""
  property string shotFile: ""
  property string shotEditor: ""
  property var shotTaken: null
  property var shotDone: null
  property int confPending: 0
  readonly property bool busy: shotDone !== null

  function localPath(location) {
    return decodeURIComponent(String(StandardPaths.writableLocation(location)).replace(/^file:\/\//, ""))
  }

  function confReadDone() {
    if (!root.shotDone) return
    if (--root.confPending <= 0) naming.running = true
  }

  FileView {
    id: omasnapConf
    path: ""
    preload: true
    blockLoading: false
    printErrors: false
    onLoaded: {
      var text = omasnapConf.data().byteLength <= 65536 ? String(omasnapConf.text() || "") : ""
      root.shotOmasnapFolder = Commands.omasnapFolder(text)
      omasnapConf.path = ""
      root.confReadDone()
    }
    onLoadFailed: {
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
      var text = userDirs.data().byteLength <= 65536 ? String(userDirs.text() || "") : ""
      root.shotLegacyPictures = Commands.userDirsPictures(text)
      userDirs.path = ""
      root.confReadDone()
    }
    onLoadFailed: {
      root.shotLegacyPictures = ""
      userDirs.path = ""
      root.confReadDone()
    }
  }

  // `taken()` hears the picture taken before it is saved; `done(code)` gets
  // 0 (saved, copied, announced), 1 (not saved), or 2 (saved, copy failed).
  function shoot(item, symbol, taken, done) {
    if (busy) return false
    shotSymbol = symbol
    shotStamp = Qt.formatDateTime(new Date(), "yyyy-MM-dd_HH-mm-ss")
    shotItem = item
    shotOmasnapFolder = ""
    shotPictures = localPath(StandardPaths.PicturesLocation)
    shotLegacyPictures = ""
    shotFile = ""
    shotEditor = ""
    shotTaken = taken
    shotDone = done
    confPending = 2
    omasnapConf.path = localPath(StandardPaths.ConfigLocation) + "/omasnap/omasnap.conf"
    userDirs.path = Quickshell.env("HOME") + "/.config/user-dirs.dirs"
    return true
  }

  function finish(code) {
    var done = shotDone
    shotDone = null
    shotTaken = null
    shotItem = null
    shotFile = ""
    shotEditor = ""
    if (done) {
      try { done(code) } catch (e) {}
    }
  }

  // Process 1 of 2: resolve editor + non-colliding path, then grab & save PNG.
  Process {
    id: naming
    command: Commands.screenshotPrepare(root.shotSymbol, root.shotStamp, root.shotOmasnapFolder, root.shotPictures, root.shotLegacyPictures)
    stdout: StdioCollector {
      id: namingOut
      onStreamFinished: {
        var named = namingOut.data.byteLength > 8192 ? null : Commands.readScreenshotPrepare(text)
        if (!named) return root.finish(1)
        root.shotEditor = named.editor
        root.shotFile = named.file
        var item = root.shotItem
        if (!item || !item.grabToImage(function(result) {
          var taken = root.shotTaken
          root.shotTaken = null
          root.shotItem = null
          if (taken) {
            try { taken() } catch (e) {}
          }
          if (!result || !result.saveToFile(root.shotFile)) { discard.running = true; return }
          finishShot.code = -1
          finishShot.running = true
        })) {
          discard.running = true
        }
      }
    }
    onRunningChanged: if (!running && root.shotDone && root.shotFile === "") root.finish(1)
  }

  Process {
    id: discard
    command: Commands.screenshotDiscard(root.shotFile)
    onRunningChanged: if (!running) root.finish(1)
  }

  // Process 2 of 2: copy saved PNG to clipboard and send click-to-edit notice.
  Process {
    id: finishShot
    property int code: -1
    command: Commands.screenshotFinish(root.shotFile, root.shotEditor)
    onExited: function(code) { finishShot.code = code }
    onRunningChanged: {
      if (running) return
      root.finish(finishShot.code === 0 ? 0 : 2)
    }
  }
}
