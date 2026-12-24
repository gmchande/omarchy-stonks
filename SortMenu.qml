pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Ui
import "Figures.js" as Figures
import "Format.js" as Format
import "KeyText.js" as KeyText
import "Rows.js" as Rows

OverRows {
  id: root
  property Look look
  property string order
  property bool reversed
  property string changeMode: "pct"
  property var quote: null
  property var newest: null
  signal chosen(string order, bool reversed)
  signal unitChosen(string mode)
  signal dismissed()

  readonly property int selectedSort: Rows.sortIndex(order, reversed)
  readonly property var units: ["pct", "abs"]
  property int cursor: 0
  readonly property int inset: Style.space(4)
  width: Style.space(236)
  height: contents.implicitHeight + 2 * inset
  onOpened: cursor = selectedSort

  function take(index) {
    var sort = Rows.SORTS[index]
    if (sort) root.chosen(sort.order, sort.reversed)
    else root.unitChosen(units[index - Rows.SORTS.length])
  }

  Keys.onPressed: function(event) {
    var t = KeyText.typed(event)
    var k = event.key
    if (k === Qt.Key_Up || t === "k") cursor = Math.max(0, cursor - 1)
    else if (k === Qt.Key_Down || t === "j") cursor = Math.min(Rows.SORTS.length + units.length - 1, cursor + 1)
    else if (!event.isAutoRepeat) {
      if (k === Qt.Key_Escape || t === "o") root.dismissed()
      else if (k === Qt.Key_Space || k === Qt.Key_Return || k === Qt.Key_Enter) root.take(cursor)
    }
    event.accepted = true
  }

  component Caption: Text {
    x: Style.space(8)
    height: Style.space(24)
    verticalAlignment: Text.AlignVCenter
    textFormat: Text.PlainText
    font.family: root.look.fontFamily
    font.pixelSize: Style.font.caption
    color: root.look.dim
  }
  component Choice: MenuLine {
    id: choice
    required property int at
    required property bool checked
    required property string label
    property string example: ""
    property color ink: root.look.dim
    width: contents.width
    height: Style.space(28)
    look: root.look
    isCursor: root.cursor === at
    onTaken: root.take(at)
    HoverHandler { onHoveredChanged: if (hovered) root.cursor = choice.at }
    Caption {
      anchors.verticalCenter: parent.verticalCenter
      text: choice.checked ? "✓" : ""
      color: root.look.foreground
    }
    Text {
      x: Style.space(26)
      anchors.verticalCenter: parent.verticalCenter
      textFormat: Text.PlainText
      text: choice.label
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.body
      color: root.look.foreground
    }
    Caption {
      anchors.right: parent.right
      anchors.rightMargin: Style.space(10)
      anchors.verticalCenter: parent.verticalCenter
      text: choice.example
      color: choice.ink
    }
  }

  MenuSurface { look: root.look }
  Column {
    id: contents
    x: root.inset
    y: root.inset
    width: parent.width - 2 * root.inset
    Caption { text: "SORT" }
    Repeater {
      model: Rows.SORTS
      Choice {
        required property int index
        required property var modelData
        objectName: "order-" + modelData.order + (modelData.reversed ? "-reversed" : "")
        at: index
        checked: root.selectedSort === index
        label: modelData.label
        example: index === 0 ? "drag rows" : ""
      }
    }
    PanelSeparator { foreground: root.look.foreground }
    Caption { text: "SHOW CHANGE AS" }
    Repeater {
      model: root.units
      Choice {
        required property int index
        required property string modelData
        readonly property var move: root.quote ? Figures.rowModel(root.quote, 0, modelData, root.newest) : null
        objectName: "unit-" + modelData
        at: Rows.SORTS.length + index
        checked: root.changeMode === modelData
        label: modelData === "pct" ? "Percent" : "Amount"
        example: move ? Format.lookSigns(move.changeText, root.look.retro) : ""
        ink: move?.tone === "up" ? root.look.upColor : move?.tone === "down" ? root.look.downColor : root.look.dim
      }
    }
  }
}
