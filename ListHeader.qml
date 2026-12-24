pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import "Motion.js" as Motion
import "Rows.js" as Rows

Item {
  id: root
  property Look look
  property bool seen: true
  property string listLabel
  property bool listMenuOpen
  property bool orderMenuOpen
  property string order
  property bool reversed
  signal listClicked()
  signal orderClicked()

  implicitHeight: Style.space(28)
  readonly property int gap: Style.space(8)
  readonly property int pad: Style.space(10)

  component Trigger: Rectangle {
    id: trigger
    required property string label
    required property string entry
    required property bool opened
    signal clicked()
    height: root.height
    implicitWidth: words.implicitWidth + extra
    readonly property int extra: root.pad * 2 + chevron.width + Style.space(4)
    radius: root.look.retro ? 0 : Style.cornerRadius
    color: mouse.pressed ? Style.pressedFillFor(root.look.foreground, Commons.Color.accent)
      : opened || mouse.containsMouse ? Style.hoverFillFor(root.look.foreground, Commons.Color.accent) : "transparent"
    Behavior on color { ColorAnimation { duration: Motion.duration(Style, 80) } }
    Text {
      id: words
      objectName: trigger.entry + "Label"
      x: root.pad
      width: Math.max(0, parent.width - trigger.extra)
      anchors.verticalCenter: parent.verticalCenter
      textFormat: Text.PlainText
      text: trigger.label
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.body
      font.bold: trigger.entry === "list" || root.order !== "manual"
      font.letterSpacing: 0
      color: font.bold || trigger.opened || mouse.containsMouse ? root.look.foreground : root.look.dim
      elide: Text.ElideRight
    }
    Text {
      id: chevron
      objectName: trigger.entry + "Chevron"
      anchors.right: parent.right
      anchors.rightMargin: root.pad
      anchors.verticalCenter: parent.verticalCenter
      textFormat: Text.PlainText
      text: "󰅀"
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.body
      color: words.color
      rotation: trigger.opened ? 180 : 0
      Behavior on rotation {
        enabled: root.seen
        NumberAnimation { duration: Motion.duration(Style, 140); easing.type: Easing.OutCubic }
      }
    }
    MouseArea {
      id: mouse
      anchors.fill: parent
      cursorShape: Qt.PointingHandCursor
      hoverEnabled: true
      onClicked: trigger.clicked()
    }
  }

  FontMetrics { id: metrics; font.family: root.look.fontFamily; font.pixelSize: Style.font.body; font.bold: true }
  readonly property real orderRoom: {
    var font = metrics.font
    var room = metrics.advanceWidth("Sort")
    for (var sort of Rows.SORTS) room = Math.max(room, metrics.advanceWidth(sort.button))
    return Math.ceil(room) + orderButton.extra
  }
  Trigger {
    objectName: "listControl"
    entry: "list"
    label: root.listLabel
    width: Math.min(implicitWidth, root.width - root.orderRoom - root.gap)
    opened: root.listMenuOpen
    onClicked: root.listClicked()
  }
  Trigger {
    id: orderButton
    objectName: "orderControl"
    entry: "order"
    label: Rows.orderLabel(root.order, root.reversed)
    anchors.right: parent.right
    opened: root.orderMenuOpen
    onClicked: root.orderClicked()
  }
}
