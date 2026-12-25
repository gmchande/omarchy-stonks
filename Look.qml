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

  function toneColor(tone) {
    return tone === "up" ? upColor : tone === "down" ? downColor : dim
  }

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

  component LiveMark: Item {
    id: liveMark

    property bool live: false
    property bool still: false
    property bool seen: true
    property bool shown: false
    property var drawing: function() { return false }
    property bool surfaceOpen: false
    property string price: ""
    property Animation burst: null

    property string playedFor: ""
    property bool owed: false
    property bool opening: false

    function play() {
      if (!live || !shown || still || !seen) return
      if (Style.reduceMotion) {
        liveMark.owed = false
        liveMark.playedFor = price
        liveMark.opening = false
        return
      }
      if (!owed && price === playedFor) return
      var opening = liveMark.opening
      liveMark.owed = false
      liveMark.playedFor = price
      burst.restart()
      liveMark.opening = opening
    }
    property bool ready: false
    Component.onCompleted: {
      ready = true
      if (surfaceOpen && playedFor === "") {
        owed = true
        opening = true
        play()
      }
    }
    onPriceChanged: play()
    onSurfaceOpenChanged: if (ready && surfaceOpen) { owed = true; opening = true; play() }
    onLiveChanged: if (live) play(); else burst.stop()
    onStillChanged: if (!still) play()
    onSeenChanged: {
      if (seen) play()
      else if (!still && burst) burst.stop()
    }
    onShownChanged: {
      if (shown) play()
      else {
        if (burst.running && opening && drawing()) owed = true
        burst.stop()
      }
    }
    Connections {
      target: Style
      ignoreUnknownSignals: true
      function onReduceMotionChanged() {
        if (!Style.reduceMotion) return
        liveMark.owed = false
        liveMark.opening = false
        if (liveMark.burst) liveMark.burst.stop()
      }
    }
    Connections {
      target: liveMark.burst
      function onRunningChanged() { if (!liveMark.burst.running) liveMark.opening = false }
    }
  }
}
