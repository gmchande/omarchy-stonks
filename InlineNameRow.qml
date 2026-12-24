pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Ui

// A list's name, typed in place: "+  New list…" (`prompt`) until taken, or over
// a list's row while renaming. With `separated: true`, adds a top PanelSeparator
// and defaults for the pinned New list row below ManageLists / SymbolLists.
Item {
  id: row

  property PickerSheet host
  property Look look
  property bool separated: false
  property bool editing: false
  property string problem: ""
  property string prompt: separated ? "+  New list…" : ""
  property string promptMark: ""
  property bool isCursor: false
  property string placeholder: separated ? "List name" : ""
  property string action: "Create"
  property int lineHeight: separated ? Style.space(34) : 0
  property int fieldHeight: lineHeight
  readonly property int problemHeight: Style.space(24)
  readonly property int clearance: Style.space(16) + 1
  property real textX: separated ? Style.space(10) : 0
  property real promptX: textX
  property real fieldX: 0
  property real fieldGap: Style.space(10)
  property real actionsRight: 0
  property string text: ""
  property bool fieldLoaded: false
  readonly property Field field: fieldLoader.item as Field
  onEditingChanged: if (editing) fieldLoaded = true
  onTextChanged: if (field && field.text !== text) field.text = text

  property string lineName: ""
  property string fieldName: ""
  property string actionName: ""
  property string cancelName: ""

  signal taken()
  signal submitted(string name)
  signal cancelled()

  height: editing ? lineHeight + problemHeight : lineHeight

  function edit(selectAll) {
    Qt.callLater(function() {
      var input = row.field
      if (!row.host.active || !row.editing || !input) return
      input.forceActiveFocus()
      if (selectAll) input.selectAll()
    })
  }

  function release() {
    if (field) field.focus = false
    if (row.host && row.host.active) row.host.forceActiveFocus()
  }

  PanelSeparator {
    visible: row.separated
    y: -Style.space(8) - 1
    foreground: row.look.foreground
  }

  Item {
    objectName: row.lineName
    width: row.width
    height: row.lineHeight
    visible: row.prompt !== "" && !row.editing

    CursorSurface {
      anchors.fill: parent
      radius: row.look.retro ? 0 : Style.cornerRadius
      foreground: row.look.foreground
      hasCursor: row.isCursor || promptHover.hovered
    }
    HoverHandler { id: promptHover }
    MouseArea {
      anchors.fill: parent
      hoverEnabled: true
      cursorShape: Qt.PointingHandCursor
      onClicked: row.taken()
    }

    StonksText {
      visible: row.promptMark !== ""
      x: row.textX
      anchors.verticalCenter: parent.verticalCenter
      text: row.promptMark
      color: row.look.dim
      font.family: row.look.fontFamily
      font.pixelSize: Style.font.bodySmall
    }

    StonksText {
      x: row.promptX
      anchors.verticalCenter: parent.verticalCenter
      text: row.prompt
      color: row.look.dim
      font.family: row.look.fontFamily
      font.pixelSize: Style.font.bodySmall
    }
  }

  Loader {
    id: fieldLoader
    active: row.editing || row.fieldLoaded
    visible: row.editing
    x: row.fieldX
    y: Math.round((row.lineHeight - height) / 2)
    width: actions.x - x - row.fieldGap
    height: row.fieldHeight
    sourceComponent: Field {
      id: field
      objectName: row.fieldName
      visible: row.editing
      verticalPadding: 0
      leftPadding: row.textX - row.fieldX
      retro: row.look.retro
      foreground: row.look.foreground
      dim: row.look.dim
      font.family: row.look.fontFamily
      font.pixelSize: Style.font.bodySmall
      placeholderText: row.placeholder
      Component.onCompleted: text = row.text
      onTextChanged: if (row.text !== text) row.text = text
      Keys.onPressed: function(event) {
        if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) {
          if (!event.isAutoRepeat) row.submitted(field.text)
          event.accepted = true
        } else if (event.key === Qt.Key_Escape) {
          if (!event.isAutoRepeat) row.cancelled()
          event.accepted = true
        }
      }
    }
  }

  Row {
    id: actions
    visible: row.editing
    anchors.right: parent.right
    anchors.rightMargin: row.actionsRight
    height: row.lineHeight
    spacing: Style.space(6)

    Button {
      objectName: row.actionName
      anchors.verticalCenter: parent.verticalCenter
      bordered: true
      hasCursor: true
      radius: row.look.retro ? 0 : Style.cornerRadius
      foreground: row.look.foreground
      fontFamily: row.look.fontFamily
      fontSize: Style.font.bodySmall
      horizontalPadding: Style.space(10)
      verticalPadding: Style.space(5)
      text: row.action
      onClicked: row.submitted(row.text)
    }
    Button {
      objectName: row.cancelName
      anchors.verticalCenter: parent.verticalCenter
      bordered: true
      radius: row.look.retro ? 0 : Style.cornerRadius
      foreground: row.look.foreground
      fontFamily: row.look.fontFamily
      fontSize: Style.font.bodySmall
      horizontalPadding: Style.space(10)
      verticalPadding: Style.space(5)
      text: "Cancel"
      onClicked: row.cancelled()
    }
  }

  StonksText {
    objectName: "nameProblem"
    visible: row.problem !== ""
    x: row.textX
    y: row.lineHeight
    width: row.width - x
    height: row.problemHeight
    verticalAlignment: Text.AlignVCenter
    text: row.problem
    color: row.look.foreground
    font.family: row.look.fontFamily
    font.pixelSize: Style.font.caption
    elide: Text.ElideRight
  }
}
