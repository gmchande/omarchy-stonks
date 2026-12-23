pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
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
  property string changeMode
  signal listClicked()
  signal orderClicked()
  signal unitClicked(string mode)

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
      font.bold: trigger.entry === "list" || trigger.opened
      font.letterSpacing: 0
      color: font.bold || mouse.containsMouse ? root.look.foreground : root.look.dim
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
    var room = 0
    for (var key in Rows.ORDER_LABELS)
      room = Math.max(room, metrics.advanceWidth(Rows.orderLabel(key, false)), metrics.advanceWidth(Rows.orderLabel(key, true)))
    return Math.ceil(room) + orderButton.extra
  }
  Trigger {
    objectName: "listControl"
    entry: "list"
    label: root.listLabel
    width: Math.min(implicitWidth, units.x - root.orderRoom - root.gap * 2)
    opened: root.listMenuOpen
    onClicked: root.listClicked()
  }
  Trigger {
    id: orderButton
    objectName: "orderControl"
    entry: "order"
    label: Rows.orderLabel(root.order, root.reversed)
    anchors.right: units.left
    anchors.rightMargin: root.gap
    opened: root.orderMenuOpen
    onClicked: root.orderClicked()
  }

  BorderSurface {
    id: units
    anchors.right: parent.right
    height: root.height
    readonly property int pad: Style.space(2)
    readonly property int stop: Style.space(34)
    readonly property var modes: ["pct", "abs", "open"]
    width: 2 * pad + stop * 2 + Style.space(52)
    radius: root.look.retro ? 0 : Style.cornerRadius
    borderSpec: Border.controlSpec("normal", root.look.foreground, Commons.Color.accent)
    color: "transparent"

    Rectangle {
      readonly property int index: units.modes.indexOf(root.changeMode)
      x: units.pad + index * units.stop
      y: units.pad
      width: index === 2 ? units.width - units.pad * 2 - units.stop * 2 : units.stop
      height: units.height - units.pad * 2
      radius: units.radius
      color: Style.selectedFillFor(root.look.foreground, Commons.Color.accent)
      Behavior on x {
        enabled: root.seen && !root.look.retro
        NumberAnimation { duration: Motion.duration(Style, 160); easing.type: Easing.OutCubic }
      }
      Behavior on width {
        enabled: root.seen && !root.look.retro
        NumberAnimation { duration: Motion.duration(Style, 160); easing.type: Easing.OutCubic }
      }
    }
    Repeater {
      model: units.modes
      MouseArea {
        id: option
        required property int index
        required property string modelData
        readonly property bool chosen: root.changeMode === modelData
        objectName: "unit-" + modelData
        x: units.pad + index * units.stop
        width: index === 2 ? units.width - units.pad * 2 - units.stop * 2 : units.stop
        height: units.height
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onClicked: if (!chosen) root.unitClicked(modelData)
        Rectangle {
          anchors.fill: parent
          anchors.topMargin: units.pad
          anchors.bottomMargin: units.pad
          radius: units.radius
          color: option.pressed ? Style.pressedFillFor(root.look.foreground, Commons.Color.accent)
            : !option.chosen && option.containsMouse ? Style.hoverFillFor(root.look.foreground, Commons.Color.accent) : "transparent"
        }
        Text {
          anchors.centerIn: parent
          textFormat: Text.PlainText
          text: ["%", "±", "Open"][option.index]
          font.family: root.look.fontFamily
          font.pixelSize: Style.font.body
          font.bold: option.chosen
          color: option.chosen || option.containsMouse ? root.look.foreground : root.look.dim
        }
        PanelToolTip {
          visible: option.containsMouse
          text: ["Percent change", "Amount changed", "% change since the open"][option.index]
          fontFamily: root.look.fontFamily
          x: Math.min((option.width - implicitWidth) / 2, units.width - option.x - implicitWidth)
        }
      }
    }
  }
}
