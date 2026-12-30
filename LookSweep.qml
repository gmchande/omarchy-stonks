pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import "Layout.js" as Layout

// Smooth to retro and back, across everything on `surface` at once. A picture
// of the look you leave goes over it, the new look is drawn underneath, and
// one edge crosses and uncovers it. Asked back on the way, the edge turns
// round. The picture lasts only as long as the crossing.
Loader {
  id: root

  required property Item surface
  // The look chosen, and the one drawn under the picture.
  property bool retro: false
  readonly property bool drawn: held === null ? retro : held
  property var held: null
  property color ground
  // Whether the new look's chart has its ink.
  property bool inked: false
  property bool seen: true
  property bool still: false
  property real edge: 0
  property bool pictured: false

  // Beside what it pictures, or it would picture itself.
  parent: surface.parent
  x: surface.x
  y: surface.y
  z: 1
  width: surface.width
  height: surface.height
  active: false

  Component.onCompleted: held = retro
  onRetroChanged: {
    if (still) return
    if (!seen || Layout.duration(Style, Layout.SWITCH_MS) <= 0) settle()
    else if (!active) { edge = 0; pictured = false; active = true; wait.restart() }
    else if (move.running) cross()
  }
  onInkedChanged: if (inked && pictured && wait.running) cross()
  onStillChanged: if (still) { wait.stop(); if (move.running) move.pause() }
  onSeenChanged: if (!seen) Qt.callLater(function() { if (!root.seen && !root.still) root.settle() })
  Connections {
    target: Style
    ignoreUnknownSignals: true
    function onReduceMotionChanged() { if (Style.reduceMotion) root.settle() }
  }

  function settle() {
    wait.stop()
    move.stop()
    held = retro
    active = false
  }
  function change() {
    held = retro
    wait.restart()
  }
  function cross() {
    wait.stop()
    move.stop()
    move.to = retro === drawn ? 1 : 0
    move.duration = Layout.duration(Style, Math.round(Layout.SWITCH_MS * Math.abs(move.to - edge)))
    move.start()
  }

  // A picture or a chart that never comes holds nothing up.
  Timer {
    id: wait
    interval: 100
    onTriggered: if (root.pictured) root.cross(); else root.settle()
  }
  NumberAnimation {
    id: move
    target: root
    property: "edge"
    easing.type: Easing.OutCubic
    onFinished: if (root.drawn === root.retro) root.settle(); else root.change()
  }

  sourceComponent: Item {
    Item {
      x: Math.round(parent.width * root.edge)
      width: parent.width - x
      height: parent.height
      clip: true

      Rectangle { anchors.fill: parent; color: root.ground }
      ShaderEffectSource {
        x: -parent.x
        width: root.width
        height: root.height
        sourceItem: root.surface
        live: false
        Component.onCompleted: scheduleUpdate()
        onScheduledUpdateCompleted: {
          if (!wait.running) return
          root.pictured = true
          if (root.drawn === root.retro) root.settle()
          else root.change()
        }
      }
    }
  }
}
