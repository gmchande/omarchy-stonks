pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Ui

// Inline confirmation card shared by ManageLists and SymbolLists.
CursorSurface {
  id: box

  required property Look look
  property string title: ""
  property string detail: ""
  property string actionText: ""
  property string actionName: ""
  property string cancelName: ""
  property bool actionEnabled: true
  property int inset: Style.space(10)
  property int itemHeight: Style.space(52)

  signal confirmed()
  signal cancelled()

  hasCursor: true
  foreground: look.foreground
  radius: look.retro ? 0 : Style.cornerRadius
  implicitHeight: Math.max(itemHeight, details.implicitHeight + Style.space(16))

  Column {
    id: details
    x: box.inset
    anchors.verticalCenter: parent.verticalCenter
    width: actions.x - x - box.inset
    spacing: Style.space(4)

    StonksText {
      width: parent.width
      text: box.title
      wrapMode: Text.Wrap
      color: box.look.foreground
      font.family: box.look.fontFamily
      font.pixelSize: Style.font.body
      font.bold: true
    }
    StonksText {
      width: parent.width
      text: box.detail
      wrapMode: Text.Wrap
      color: box.look.dim
      font.family: box.look.fontFamily
      font.pixelSize: Style.font.bodySmall
    }
  }

  Row {
    id: actions
    anchors.right: parent.right
    anchors.rightMargin: box.inset
    anchors.verticalCenter: parent.verticalCenter
    spacing: Style.space(6)

    StonksButton {
      objectName: box.actionName
      look: box.look
      hasCursor: true
      text: box.actionText
      enabled: box.actionEnabled
      onClicked: box.confirmed()
    }
    StonksButton {
      objectName: box.cancelName
      look: box.look
      text: "Cancel"
      onClicked: box.cancelled()
    }
  }
}
