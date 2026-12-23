import QtQuick
import qs.Commons

Item {
  id: root
  property Look look
  property string title
  property string subtitle
  property alias action: done.text
  property alias actionName: done.objectName
  signal dismissed()

  implicitHeight: done.height + Style.space(12) + (detail.visible ? detail.height + Style.space(4) : 0)
  Text {
    anchors.left: parent.left
    anchors.right: done.left
    anchors.rightMargin: Style.space(10)
    anchors.verticalCenter: done.verticalCenter
    textFormat: Text.PlainText
    text: root.title
    color: root.look.foreground
    font.family: root.look.fontFamily
    font.pixelSize: Style.font.title
    font.bold: true
    elide: Text.ElideRight
  }
  ListAction {
    id: done
    anchors.right: parent.right
    look: root.look
    text: "Done"
    onActivated: root.dismissed()
  }
  Text {
    id: detail
    anchors.top: done.bottom
    anchors.topMargin: Style.space(4)
    width: parent.width
    visible: text !== ""
    textFormat: Text.PlainText
    text: root.subtitle
    color: root.look.dim
    font.family: root.look.fontFamily
    font.pixelSize: Style.font.body
    elide: Text.ElideRight
  }
}
