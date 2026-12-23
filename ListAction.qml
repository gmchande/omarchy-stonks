import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Motion.js" as Motion

// An outlined action. Its layout box includes the entire pointer target.
Text {
  id: root
  property Look look
  property bool enterTakes: false
  property bool still: false
  property bool selected: false
  readonly property bool hovered: enabled && mouse.containsMouse
  signal activated()

  width: Math.ceil(implicitWidth)
  textFormat: Text.PlainText
  font.family: look.fontFamily
  font.pixelSize: Style.font.bodySmall
  leftPadding: Style.space(10)
  rightPadding: leftPadding
  topPadding: Style.space(5)
  bottomPadding: topPadding
  horizontalAlignment: Text.AlignHCenter
  verticalAlignment: Text.AlignVCenter
  color: selected ? Style.selectedStateColor(look.foreground, Commons.Color.accent) : look.foreground
  elide: Text.ElideRight
  scale: mouse.pressed ? 0.97 : 1
  Behavior on scale {
    enabled: !root.still
    NumberAnimation { duration: Motion.duration(Style, 120); easing.type: Easing.OutCubic }
  }
  BorderSurface {
    z: -1
    anchors.fill: parent
    radius: root.look.retro ? 0 : Style.cornerRadius
    color: mouse.pressed ? Style.pressedFillFor(root.look.foreground, Commons.Color.accent)
      : root.hovered || root.enterTakes ? Style.hoverFillFor(root.look.foreground, Commons.Color.accent)
      : root.selected ? Style.selectedFillFor(root.look.foreground, Commons.Color.accent) : "transparent"
    borderSpec: Border.controlSpec(root.hovered || root.enterTakes ? "hover-cursor" : root.selected ? "selected" : "normal",
      root.look.foreground, Commons.Color.accent)
    Behavior on color { enabled: !root.still; ColorAnimation { duration: Motion.duration(Style, 80) } }
  }
  MouseArea {
    id: mouse
    anchors.fill: parent
    hoverEnabled: true
    cursorShape: Qt.PointingHandCursor
    onClicked: root.activated()
  }
}
