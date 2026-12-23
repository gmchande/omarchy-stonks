pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Ui
import "KeyText.js" as KeyText
import "Rows.js" as Rows

OverRows {
  id: root
  property Look look
  property string order
  property bool reversed
  signal chosen(string order, bool reversed)
  signal dismissed()
  readonly property var sorts: ["manual", "pct", "symbol", "name"]
  property int cursor: 0
  property int direction: 0
  readonly property int inset: Style.space(4)
  readonly property int pad: Style.space(10)
  width: Style.space(206)
  height: contents.implicitHeight + 2 * inset
  onOpened: {
    cursor = sorts.indexOf(order)
    direction = reversed ? 1 : 0
  }

  Keys.onPressed: function(event) {
    var t = KeyText.typed(event)
    var k = event.key
    if (k === Qt.Key_Up || t === "k") cursor = Math.max(0, cursor - 1)
    else if (k === Qt.Key_Down || t === "j") cursor = Math.min(sorts.length - 1, cursor + 1)
    else if (k === Qt.Key_Left || t === "h") direction = 0
    else if (k === Qt.Key_Right || t === "l") direction = 1
    else if (!event.isAutoRepeat) {
      if (k === Qt.Key_Escape || t === "o") root.dismissed()
      else if (k === Qt.Key_Space || k === Qt.Key_Return || k === Qt.Key_Enter)
        root.chosen(sorts[cursor], cursor > 0 && direction === 1)
    }
    event.accepted = true
  }

  MenuSurface { look: root.look }
  component Label: Text {
    x: root.pad
    textFormat: Text.PlainText
    color: root.look.foreground
    font.family: root.look.fontFamily
    font.pixelSize: Style.font.body
  }
  Column {
    id: contents
    x: root.inset
    y: root.inset
    width: parent.width - 2 * root.inset
    spacing: Style.space(6)
    MenuLine {
      objectName: "order-manual"
      width: parent.width
      height: Style.space(30)
      look: root.look
      isCursor: root.cursor === 0
      onTaken: root.chosen("manual", false)
      HoverHandler { onHoveredChanged: if (hovered) root.cursor = 0 }
      Label { anchors.verticalCenter: parent.verticalCenter; text: "Manual" }
      Label {
        anchors.verticalCenter: parent.verticalCenter
        anchors.right: parent.right
        anchors.rightMargin: root.pad
        text: root.order === "manual" ? "✓" : ""
      }
    }
    PanelSeparator { foreground: root.look.foreground }
    Repeater {
      model: root.sorts.slice(1)
      Item {
        id: line
        required property int index
        required property string modelData
        width: contents.width
        height: Style.space(28)
        Label { anchors.verticalCenter: parent.verticalCenter; text: Rows.ORDER_LABELS[line.modelData] }
        Row {
          anchors.right: parent.right
          anchors.rightMargin: root.pad
          spacing: root.inset
          Repeater {
            model: line.modelData === "pct" ? ["High", "Low"] : ["A–Z", "Z–A"]
            ListAction {
              required property int index
              required property string modelData
              objectName: "order-" + line.modelData + "-" + index
              look: root.look
              text: modelData
              width: Style.space(52)
              height: line.height
              selected: root.order === line.modelData && root.reversed === (index === 1)
              enterTakes: root.cursor === line.index + 1 && root.direction === index
              onHoveredChanged: if (hovered) {
                root.cursor = line.index + 1
                root.direction = index
              }
              onActivated: root.chosen(line.modelData, index === 1)
            }
          }
        }
      }
    }
    PanelSeparator { foreground: root.look.foreground }
    Label {
      width: parent.width - 2 * root.pad
      topPadding: root.inset
      bottomPadding: root.inset
      font.pixelSize: Style.font.caption
      color: root.look.dim
      wrapMode: Text.WordWrap
      text: "Change always ranks by %. Open uses % since open."
    }
  }
}
