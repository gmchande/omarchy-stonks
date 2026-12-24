import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Layout.js" as Layout

// Only the clipping edge travels. The stage stays at the view's final position.
Item {
  id: root
  property Look look
  property bool open: false
  property bool moves: true
  property bool popupCard: false
  property bool opensUp: false
  property real rest: 0
  property real topGap: 0
  property real shown: 0
  readonly property bool drawn: open || shown > 0
  readonly property bool full: shown >= 1
  readonly property alias stage: stage

  width: parent.width
  height: Math.round(rest + (parent.height + topGap - rest) * shown)
  y: opensUp ? parent.height - height : -topGap
  clip: popupCard || !full

  // Start even the first time a loader creates an already open view.
  property bool ready: false
  Component.onCompleted: { ready = true; shown = open ? 1 : 0 }
  onOpenChanged: if (ready) shown = open ? 1 : 0
  onMovesChanged: if (ready && !moves) settle()
  function settle() {
    ready = false
    shown = open ? 1 : 0
    ready = true
  }
  Behavior on shown {
    id: turn
    enabled: root.ready && root.moves
    NumberAnimation {
      duration: Layout.duration(Style, turn.targetValue > 0 ? 260 : 200)
      easing.type: Easing.OutCubic
    }
  }
  Connections {
    target: Style
    ignoreUnknownSignals: true
    function onReduceMotionChanged() { if (Style.reduceMotion) root.settle() }
  }

  Rectangle {
    anchors.fill: parent
    visible: root.popupCard || !root.full
    color: Util.alpha(root.look.ground, 1)
    radius: root.popupCard && !root.look.retro ? Style.cornerRadius : 0
  }
  Item {
    id: stage
    y: -root.y
    width: root.width
    height: root.parent.height
  }
  PanelSeparator {
    visible: !root.popupCard && !root.opensUp && !root.full
    anchors.bottom: parent.bottom
    foreground: root.look.foreground
  }
  BorderSurface {
    visible: root.popupCard
    anchors.fill: parent
    color: "transparent"
    radius: root.look.retro ? 0 : Style.cornerRadius
    borderSpec: Border.controlSpec("normal", root.look.foreground, Commons.Color.accent)
  }
}
