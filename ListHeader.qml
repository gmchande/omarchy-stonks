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
  property string changeMode: "pct"
  signal listClicked()
  signal orderClicked()

  implicitHeight: Style.space(28)
  readonly property int gap: Style.space(8)
  readonly property int pad: Style.space(10)
  readonly property int round: look.retro ? 0 : Style.cornerRadius

  FontMetrics { id: metrics; font.family: root.look.fontFamily; font.pixelSize: Style.font.body }

  readonly property int chevronWidth: {
    var font = metrics.font
    return Math.ceil(metrics.advanceWidth("󰅀"))
  }
  readonly property int signRoom: {
    var font = metrics.font
    return Math.ceil(Math.max(metrics.advanceWidth("%"), metrics.advanceWidth("±")))
  }
  readonly property int unitsWidth: signRoom + pad * 2 - 1
  readonly property int orderRoom: {
    var font = metrics.font
    var widest = 0
    for (var sort of Rows.SORTS) widest = Math.max(widest, metrics.advanceWidth(sort.button))
    return Math.ceil(widest) + chevronWidth + pad * 2 + Style.space(6) + unitsWidth
  }

  Rectangle {
    id: listButton
    objectName: "listControl"
    height: root.height
    readonly property int extra: root.pad * 2 + listChevron.width + Style.space(4)
    implicitWidth: listWords.implicitWidth + extra
    width: Math.min(implicitWidth, Math.max(0, root.width - root.orderRoom - root.gap))
    radius: root.round
    color: listMouse.pressed ? Style.pressedFillFor(root.look.foreground, Commons.Color.accent)
      : root.listMenuOpen || listMouse.containsMouse ? Style.hoverFillFor(root.look.foreground, Commons.Color.accent) : "transparent"
    Behavior on color { ColorAnimation { duration: Motion.duration(Style, 80) } }

    Text {
      id: listWords
      objectName: "listLabel"
      x: root.pad
      width: Math.max(0, parent.width - listButton.extra)
      anchors.verticalCenter: parent.verticalCenter
      textFormat: Text.PlainText
      text: root.listLabel
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.body
      font.bold: true
      color: root.look.foreground
      elide: Text.ElideRight
    }
    Text {
      id: listChevron
      objectName: "listChevron"
      anchors.right: parent.right
      anchors.rightMargin: root.pad
      anchors.verticalCenter: parent.verticalCenter
      textFormat: Text.PlainText
      text: "󰅀"
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.body
      color: root.look.foreground
      rotation: root.listMenuOpen ? 180 : 0
      Behavior on rotation {
        enabled: root.seen
        NumberAnimation { duration: Motion.duration(Style, 140); easing.type: Easing.OutCubic }
      }
    }
    MouseArea {
      id: listMouse
      anchors.fill: parent
      cursorShape: Qt.PointingHandCursor
      hoverEnabled: true
      onClicked: root.listClicked()
    }
  }

  BorderSurface {
    id: orderButton
    objectName: "orderControl"
    anchors.right: parent.right
    height: root.height
    width: Math.ceil(orderWords.implicitWidth) + root.chevronWidth + root.pad * 2 + Style.space(6) + root.unitsWidth
    radius: root.round
    readonly property bool hot: root.orderMenuOpen || orderMouse.containsMouse
    color: orderMouse.pressed ? Style.pressedFillFor(root.look.foreground, Commons.Color.accent)
      : hot ? Style.hoverFillFor(root.look.foreground, Commons.Color.accent)
      : Style.normalFillFor(root.look.foreground, Commons.Color.accent)
    borderSpec: Border.controlSpec(hot ? "hover-cursor" : "normal", root.look.foreground, Commons.Color.accent)
    Behavior on color { ColorAnimation { duration: Motion.duration(Style, 80) } }

    Text {
      id: orderWords
      objectName: "orderLabel"
      x: root.pad
      anchors.verticalCenter: parent.verticalCenter
      textFormat: Text.PlainText
      text: Rows.orderLabel(root.order, root.reversed)
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.body
      color: root.look.foreground
    }
    Rectangle {
      x: root.pad + Math.ceil(orderWords.implicitWidth) + root.pad - 1
      anchors.verticalCenter: parent.verticalCenter
      width: 1
      height: Style.space(12)
      color: root.look.foreground
      opacity: 0.22
    }
    Text {
      id: unitWords
      objectName: "unitLabel"
      x: root.pad + Math.ceil(orderWords.implicitWidth) + root.pad * 2 - 1
      width: root.signRoom
      horizontalAlignment: Text.AlignHCenter
      anchors.verticalCenter: parent.verticalCenter
      textFormat: Text.PlainText
      text: root.changeMode === "abs" ? "±" : "%"
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.body
      color: root.look.foreground
    }
    Text {
      id: orderChevron
      objectName: "orderChevron"
      anchors.right: parent.right
      anchors.rightMargin: root.pad
      anchors.verticalCenter: parent.verticalCenter
      textFormat: Text.PlainText
      text: "󰅀"
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.body
      color: root.look.dim
      rotation: root.orderMenuOpen ? 180 : 0
      Behavior on rotation {
        enabled: root.seen
        NumberAnimation { duration: Motion.duration(Style, 140); easing.type: Easing.OutCubic }
      }
    }
    MouseArea {
      id: orderMouse
      anchors.fill: parent
      cursorShape: Qt.PointingHandCursor
      hoverEnabled: true
      onClicked: root.orderClicked()
    }
  }
}
