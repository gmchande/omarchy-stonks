import QtQuick
import qs.Commons
import qs.Commons as Commons
import "Layout.js" as Layout
import Quickshell.Io
// How a surface looks, for everything drawn on it: smooth or retro, its
// font, its ink on its ground, up and down for that ground, and the fainter
// inks worked out from the two.
QtObject {
  property bool retro: false
  property string fontFamily: Style.font.family
  property color foreground: Commons.Color.foreground
  property color ground: Commons.Color.background
  property color upColor: Commons.Color.foreground
  property color downColor: Commons.Color.urgent
  readonly property color dim: Layout.dim(foreground, ground)
  readonly property color dimmer: Layout.dimmer(foreground, ground)
  readonly property color ghost: Util.alpha(foreground, 0.05)

  component TrendColors: Item {
    id: trendColors

    property string green: ""

    function upOn(ground) { return Layout.trend(green, Commons.Color.urgent, ground).up }
    function downOn(ground) { return Layout.trend(green, Commons.Color.urgent, ground).down }

    readonly property string path: Commons.Color.currentThemePath + "/colors.toml"
    property bool readQueued: false
    function queueRead() {
      if (readQueued) return
      readQueued = true
      Qt.callLater(function() {
        trendColors.readQueued = false
        colors.reload()
      })
    }

    FileView {
      id: colors
      path: trendColors.path
      preload: true
      blockLoading: false
      watchChanges: true
      printErrors: false
      onLoaded: {
        trendColors.green = colors.data().byteLength <= 65536
          ? Layout.themeColor(String(colors.text() || ""), ["green", "color2"]) : ""
      }
      onLoadFailed: trendColors.green = ""
      onFileChanged: trendColors.queueRead()
    }

    Connections {
      target: Commons.Color
      function onForegroundChanged() { trendColors.queueRead() }
      function onAccentChanged() { trendColors.queueRead() }
      function onUrgentChanged() { trendColors.queueRead() }
      function onShellValuesChanged() { trendColors.queueRead() }
    }
  }
}
