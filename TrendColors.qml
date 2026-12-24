import QtQuick
import Quickshell.Io
import qs.Commons as Commons
import "Tones.js" as Tones

// Up and down for a surface's own ground (`Tones.trend`), reading the theme's
// green asynchronously from colors.toml via native FileView (zero OS forks).
Item {
  id: root

  property string green: ""

  function upOn(ground) { return Tones.trend(green, Commons.Color.urgent, ground).up }
  function downOn(ground) { return Tones.trend(green, Commons.Color.urgent, ground).down }

  readonly property string path: Commons.Color.currentThemePath + "/colors.toml"
  property bool readQueued: false
  function queueRead() {
    if (readQueued) return
    readQueued = true
    Qt.callLater(function() {
      root.readQueued = false
      colors.reload()
    })
  }

  FileView {
    id: colors
    path: root.path
    preload: true
    blockLoading: false
    watchChanges: true
    printErrors: false
    onLoaded: {
      root.green = colors.data().byteLength <= 65536
        ? Tones.themeColor(String(colors.text() || ""), ["green", "color2"]) : ""
    }
    onLoadFailed: root.green = ""
    onFileChanged: root.queueRead()
  }

  Connections {
    target: Commons.Color
    function onForegroundChanged() { root.queueRead() }
    function onAccentChanged() { root.queueRead() }
    function onUrgentChanged() { root.queueRead() }
    function onShellValuesChanged() { root.queueRead() }
  }
}
