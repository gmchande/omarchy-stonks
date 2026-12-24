pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Ui
import "Format.js" as Format
import "Layout.js" as Layout

// The list menu: All pinned at the top, scrollable named lists in the middle
// (via PickerSheet's ListView), and "+ New list…" + "Manage lists…" at bottom.
PickerSheet {
  id: root
  popupCard: true
  snapOnSettle: true

  property var choices: []
  property string current: ""
  property int maxHeight: 0
  property string problem: ""

  property int cursor: 0
  property bool naming: false
  readonly property string typedName: naming ? newRow.text : ""

  readonly property int itemHeight: Style.space(32)
  readonly property int separatorHeight: Style.space(9)
  readonly property int inset: Style.space(4)
  readonly property int namedCount: Math.max(0, choices.length - 1)
  readonly property int allHeight: (choices.length > 0 ? itemHeight : 0) + (namedCount > 0 ? separatorHeight : 0)
  readonly property int newIndex: choices.length
  readonly property int manageIndex: choices.length + 1
  readonly property int pinnedHeight: separatorHeight + itemHeight * 2 + (naming ? newRow.problemHeight : 0)
  readonly property int contentHeight: allHeight + namedCount * itemHeight + pinnedHeight + inset * 2
  readonly property int namedRowsShown: maxHeight > 0
    ? Math.max(namedCount > 0 ? 1 : 0, Math.min(namedCount, Math.floor((maxHeight - allHeight - pinnedHeight - inset * 2) / itemHeight)))
    : namedCount
  readonly property int leastHeight: (choices.length > 0 ? itemHeight : 0)
    + (namedCount > 0 ? separatorHeight + itemHeight : 0) + pinnedHeight + inset * 2

  signal chosen(string name)
  signal createRequested(string name)
  signal manageRequested()
  signal dismissed()

  width: Style.space(272)
  height: allHeight + namedRowsShown * itemHeight + pinnedHeight + inset * 2

  keysTo: naming ? null : root
  rowHeight: itemHeight
  listInset: inset
  listY: inset + allHeight
  listHeight: namedRowsShown * itemHeight
  listModel: namedCount
  listVisible: namedCount > 0
  listInteractive: !naming

  onOpened: {
    naming = false
    problem = ""
    newRow.text = ""
    cursor = 0
    for (var i = 0; i < choices.length; i++) if (choices[i].name === current) cursor = i
    stopScroll()
    listView.contentY = cursor >= 1 && cursor < newIndex ? Layout.topShowing(cursor - 1, rowSize(), 0, listView.height) : 0
  }
  onClosed: newRow.release()

  onPointerMoved: function(x, y) { pointAt(x, y) }
  onHandScrolled: function(fromDrag) {
    if (fromDrag && pointerHovered) pointAt(pointerScenePos.x, pointerScenePos.y)
    if (!naming && cursor > 0 && cursor < newIndex && namedCount > 0)
      cursor = 1 + Layout.cursorKeptInSight(cursor - 1, namedCount, rowSize(), listView.contentY, listView.height)
  }
  onSettleFinished: function(fromHand) {
    if (fromHand && active && pointerHovered) pointAt(pointerScenePos.x, pointerScenePos.y)
  }

  function moveCursor(delta) {
    cursor = Math.max(0, Math.min(manageIndex, cursor + delta))
    if (cursor >= 1 && cursor < newIndex) showIndex(cursor - 1, 0)
  }

  function take(index) {
    if (index === newIndex) startNaming()
    else if (index === manageIndex) manageRequested()
    else if (index >= 0 && index < choices.length) chosen(choices[index].name)
  }

  function startNaming() {
    cursor = newIndex
    naming = true
    problem = ""
    newRow.edit(false)
  }

  function resumeNaming(text, reason) {
    startNaming()
    newRow.text = text
    problem = reason
  }

  function stopNaming() {
    naming = false
    problem = ""
    newRow.text = ""
    newRow.release()
  }

  function pointAt(x, y) {
    if (naming) return
    if (choices.length > 0) {
      var top = allRow.mapFromItem(null, x, y)
      if (top.x >= 0 && top.x < allRow.width && top.y >= 0 && top.y < allRow.height) { cursor = 0; return }
    }
    var pin = pinned.mapFromItem(null, x, y)
    var pinItem = pinned.childAt(pin.x, pin.y)
    if (pinItem === newRow) { cursor = newIndex; return }
    if (pinItem === manageRow) { cursor = manageIndex; return }
    if (namedCount === 0) return
    var seen = listView.mapFromItem(null, x, y)
    if (seen.x < 0 || scrollBar.pressed || (scrollBar.visible && seen.x >= listView.width - scrollBar.width) || seen.y < 0 || seen.y >= listView.height) return
    var index = Math.floor((seen.y + listView.contentY) / itemHeight)
    if (index >= 0 && index < namedCount) cursor = 1 + index
  }

  function pressKey(event) {
    if (root.naming) { event.accepted = true; return }
    var t = Format.typedKey(event)
    var repeat = !!event.isAutoRepeat
    if (event.key === Qt.Key_Escape || t === "w") { if (!repeat) root.dismissed(); event.accepted = true }
    else if (event.key === Qt.Key_Down || t === "j") { root.moveCursor(1); event.accepted = true }
    else if (event.key === Qt.Key_Up || t === "k") { root.moveCursor(-1); event.accepted = true }
    else if (event.key === Qt.Key_Space || event.key === Qt.Key_Return || event.key === Qt.Key_Enter) { if (!repeat) root.take(root.cursor); event.accepted = true }
    else event.accepted = true
  }
  Keys.onPressed: function(event) { root.pressKey(event) }

  component ChoiceRow: Item {
    id: entry
    objectName: "listChoice"
    required property int choiceIndex
    readonly property var choice: choiceIndex >= 0 && choiceIndex < root.choices.length ? root.choices[choiceIndex] : null
    height: root.itemHeight

    CursorSurface {
      anchors.fill: parent
      radius: root.look.retro ? 0 : Style.cornerRadius
      foreground: root.look.foreground
      hasCursor: entry.choiceIndex === root.cursor && !root.naming
    }
    MouseArea {
      anchors.fill: parent
      enabled: !root.naming
      hoverEnabled: true
      cursorShape: Qt.PointingHandCursor
      onClicked: root.take(entry.choiceIndex)
    }

    StonksText {
      id: mark
      x: Style.space(10)
      width: Style.space(16)
      anchors.verticalCenter: parent.verticalCenter
      text: entry.choice && entry.choice.name === root.current ? "✓" : ""
      color: root.look.foreground
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.bodySmall
      font.bold: true
    }

    StonksText {
      anchors.left: mark.right
      anchors.right: count.left
      anchors.rightMargin: Style.space(10)
      anchors.verticalCenter: parent.verticalCenter
      text: entry.choice ? entry.choice.label : ""
      color: root.look.foreground
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.bodySmall
      elide: Text.ElideRight
    }

    StonksText {
      id: count
      anchors.right: parent.right
      anchors.rightMargin: Style.space(10)
      anchors.verticalCenter: parent.verticalCenter
      text: entry.choice ? String(entry.choice.count) : ""
      color: root.look.dim
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.caption
      font.bold: true
    }
  }

  topContent: Column {
    id: topPinned
    anchors.top: parent.top
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.topMargin: root.inset
    anchors.leftMargin: root.inset
    anchors.rightMargin: root.inset

    ChoiceRow {
      id: allRow
      width: topPinned.width
      visible: root.choices.length > 0
      choiceIndex: 0
    }

    Item {
      visible: root.namedCount > 0
      width: topPinned.width
      height: root.separatorHeight
      PanelSeparator { anchors.verticalCenter: parent.verticalCenter; foreground: root.look.foreground }
    }
  }

  listDelegate: ChoiceRow {
    required property int index
    choiceIndex: index + 1
    width: root.listView.width
  }

  Column {
    id: pinned
    y: root.listY + root.listHeight
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.leftMargin: root.inset
    anchors.rightMargin: root.inset

    Item {
      width: pinned.width
      height: root.separatorHeight
      PanelSeparator { anchors.verticalCenter: parent.verticalCenter; foreground: root.look.foreground }
    }

    PickerSheet.InlineNameRow {
      id: newRow
      width: pinned.width
      host: root
      look: root.look
      editing: root.naming
      problem: root.problem
      promptMark: "+"
      prompt: "New list…"
      isCursor: root.cursor === root.newIndex
      placeholder: "List name"
      lineHeight: root.itemHeight
      textX: Style.space(10)
      promptX: Style.space(26)
      actionsRight: Style.space(8)
      lineName: "newListLine"
      fieldName: "listNameField"
      cancelName: "namingCancel"
      onTextChanged: root.problem = ""
      onTaken: root.startNaming()
      onSubmitted: function(name) { root.createRequested(name) }
      onCancelled: root.stopNaming()
    }

    Item {
      id: manageRow
      width: pinned.width
      height: root.itemHeight

      CursorSurface {
        anchors.fill: parent
        radius: root.look.retro ? 0 : Style.cornerRadius
        foreground: root.look.foreground
        hasCursor: root.cursor === root.manageIndex && !root.naming
      }
      MouseArea {
        anchors.fill: parent
        enabled: !root.naming
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onClicked: root.manageRequested()
      }
      StonksText {
        x: Style.space(10)
        anchors.verticalCenter: parent.verticalCenter
        text: "Manage lists…"
        color: root.look.dim
        font.family: root.look.fontFamily
        font.pixelSize: Style.font.bodySmall
      }
    }
  }
}
