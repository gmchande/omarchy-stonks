pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Ui
import "Format.js" as Format
import "Layout.js" as Layout

// The watchlists menu: All stays put at the top, the named ones scroll, and
// the bar below makes a new one or manages them all. Given a stock, it ticks
// the watchlists that stock is in, and stays open for the next.
PickerSheet {
  id: root
  popupCard: true
  snapOnSettle: true

  property var choices: []
  property string current: ""
  property string symbol: ""
  readonly property bool ticks: symbol !== ""
  property int maxHeight: 0
  property string problem: ""
  // As in `ActionMenu`: lit at once by a key, or once the pointer moves onto a row.
  property bool byKey: false
  property bool cursorActive: false

  property int cursor: 0
  property bool naming: false
  readonly property string typedName: naming ? nameRow.text : ""

  readonly property int itemHeight: Style.space(28)
  readonly property int separatorHeight: Style.space(9)
  readonly property int inset: Style.space(4)
  readonly property int namedCount: Math.max(0, choices.length - 1)
  readonly property int newIndex: choices.length
  readonly property int manageIndex: choices.length + 1
  readonly property int lastIndex: ticks ? newIndex : manageIndex
  // Past this many, the named ones scroll.
  readonly property int mostNamed: ticks ? 8 : namedCount
  readonly property int allHeight: choices.length > 0 ? itemHeight : 0
  readonly property int pinnedHeight: allHeight + separatorHeight + itemHeight + inset * 2
  readonly property int contentHeight: heightFor(namedCount)
  function heightFor(named) { return pinnedHeight + Math.min(mostNamed, named) * itemHeight }
  readonly property int rowsHeight: itemHeight * (maxHeight > 0
    ? Math.max(Math.min(1, namedCount), Math.min(mostNamed, namedCount, Math.floor((maxHeight - pinnedHeight) / itemHeight))) : namedCount)
  // The room a problem opens under the name, which the names give up when
  // the menu can't grow.
  readonly property int spare: maxHeight > 0 ? Math.max(0, maxHeight - pinnedHeight - rowsHeight) : nameRow.problemHeight

  signal chosen(string name)
  signal createRequested(string name)
  signal manageRequested()
  signal dismissed()

  FontMetrics { id: rowMetrics; font.family: root.look.fontFamily; font.pixelSize: Style.font.body }
  readonly property int naturalWidth: {
    var left = root.ticks ? Style.space(34) : Style.space(22)
    var pad = Style.space(10)
    var gap = Style.space(18)
    var minRow = root.ticks ? Style.space(204) : Math.ceil(newRow.implicitWidth + Style.space(12) + manageRow.implicitWidth)
    var best = minRow
    for (var i = 0; i < choices.length; i++) {
      var c = choices[i]
      if (!c) continue
      var w = Math.ceil(left + rowMetrics.advanceWidth(c.label) + gap + rowMetrics.advanceWidth(String(c.count)) + pad)
      if (w > best) best = w
    }
    return Math.min(Style.space(272), best + inset * 2)
  }

  width: naming ? Style.space(272) : naturalWidth
  height: pinnedHeight + listHeight + nameRow.problemHeight

  keysTo: naming ? null : root
  rowHeight: itemHeight
  listInset: inset
  listY: inset + allHeight
  listHeight: Math.max(0, rowsHeight - Math.max(0, nameRow.problemHeight - spare))
  listModel: namedCount
  listVisible: namedCount > 0
  listInteractive: !naming

  onOpened: {
    naming = false
    problem = ""
    nameRow.text = ""
    cursorActive = byKey
    cursor = ticks ? Math.min(1, namedCount) : 0
    if (!ticks) for (var i = 0; i < choices.length; i++) if (choices[i].name === current) cursor = i
    if (ticks) opening.restart()
    stopScroll()
    listView.contentY = cursor >= 1 && cursor < newIndex ? Layout.topShowing(cursor - 1, rowSize(), 0, listView.height) : 0
  }
  onClosed: nameRow.release()

  onPointerMoved: function(x, y) { pointAt(x, y) }
  onHandScrolled: function(fromDrag) {
    if (fromDrag && pointerHovered) pointAt(pointerScenePos.x, pointerScenePos.y)
    if (!naming && cursor > 0 && cursor < newIndex && namedCount > 0)
      cursor = 1 + Layout.cursorKeptInSight(cursor - 1, namedCount, rowSize(), listView.contentY, listView.height)
  }
  onSettleFinished: function(fromHand) {
    if (fromHand && active && pointerHovered) pointAt(pointerScenePos.x, pointerScenePos.y)
  }

  function light(index) {
    cursor = index
    cursorActive = true
  }

  function ticked(choice) { return ticks ? choice.symbols.indexOf(symbol) >= 0 : choice.name === current }
  // The second press of the double-click that opened it ticks nothing.
  Timer { id: opening; interval: Application.styleHints.mouseDoubleClickInterval }

  // The first key lights the row it starts from.
  function moveCursor(delta) {
    light(cursorActive ? Math.max(0, Math.min(lastIndex, cursor + delta)) : cursor)
    if (cursor >= 1 && cursor < newIndex) showIndex(cursor - 1, 0)
  }

  function take(index) {
    light(index)
    if (index === newIndex) startNaming()
    else if (index === manageIndex) manageRequested()
    else if (index >= 0 && index < choices.length) chosen(choices[index].name)
  }

  function startNaming() {
    cursor = newIndex
    naming = true
    problem = ""
    nameRow.edit(false)
  }

  function resumeNaming(text, reason) {
    startNaming()
    nameRow.text = text
    problem = reason
  }

  function stopNaming() {
    naming = false
    problem = ""
    nameRow.text = ""
    nameRow.release()
  }

  // The new watchlist takes the place of the line that made it, lit.
  function named() {
    stopNaming()
    light(newIndex - 1)
    showIndex(cursor - 1, 0)
  }

  function pointAt(x, y) {
    if (naming) return
    var pinned = [[allRow, 0], [newRow, newIndex], [manageRow, manageIndex]].filter(function(row) {
      return row[0].visible && row[0].contains(row[0].mapFromItem(null, x, y))
    })
    if (pinned.length > 0) { light(pinned[0][1]); return }
    var seen = listView.mapFromItem(null, x, y)
    if (namedCount === 0 || seen.x < 0 || scrollBar.pressed || (scrollBar.visible && seen.x >= listView.width - scrollBar.width) || seen.y < 0 || seen.y >= listView.height) return
    var index = Math.floor((seen.y + listView.contentY) / itemHeight)
    if (index >= 0 && index < namedCount) light(1 + index)
  }

  function pressKey(event) {
    event.accepted = true
    if (naming) return
    var k = event.key
    var t = Format.typedKey(event)
    if (k === Qt.Key_Down || t === "j") moveCursor(1)
    else if (k === Qt.Key_Up || t === "k") moveCursor(-1)
    else if (event.isAutoRepeat) return
    else if (k === Qt.Key_Escape || (t === "w" && !ticks)) dismissed()
    else if (cursorActive && (k === Qt.Key_Space || k === Qt.Key_Return || k === Qt.Key_Enter)) take(cursor)
  }
  Keys.onPressed: function(event) { root.pressKey(event) }

  component ChoiceRow: MenuRow {
    id: row
    objectName: "listChoice"
    property int choiceIndex: 0
    readonly property var choice: root.choices[choiceIndex] || null
    enabled: !root.naming
    look: root.look
    lit: root.cursorActive && !root.naming && choiceIndex === root.cursor
    readonly property bool chosen: !!choice && root.ticked(choice)
    marks: true
    boxed: root.ticks
    mark: chosen && !root.ticks ? "✓" : ""
    label: choice ? choice.label : ""
    detail: choice ? String(choice.count) : ""
    onTaken: root.take(choiceIndex)

    Loader {
      active: root.ticks
      x: Style.space(10) - parent.x
      anchors.verticalCenter: parent.verticalCenter
      sourceComponent: TickBox { look: root.look; ticked: row.chosen; moves: root.full && root.seen && !root.still }
    }
  }

  topContent: ChoiceRow {
    id: allRow
    x: root.inset
    y: root.inset
    width: root.listView.width
    height: root.itemHeight
    visible: root.choices.length > 0
  }

  listDelegate: ChoiceRow {
    required property int index
    choiceIndex: index + 1
    width: root.listView.width
    height: root.itemHeight
  }

  Item {
    x: root.inset
    y: root.listY + root.listHeight
    width: root.listView.width

    PanelSeparator { y: Math.floor((root.separatorHeight - height) / 2); foreground: root.look.foreground }

    MenuRow {
      id: newRow
      objectName: "newListLine"
      visible: !root.naming
      y: root.separatorHeight
      look: root.look
      lit: root.cursorActive && root.cursor === root.newIndex
      marks: true
      boxed: root.ticks
      mark: "+"
      label: "New watchlist"
      width: root.ticks ? parent.width : implicitWidth
      height: root.itemHeight
      onTaken: root.take(root.newIndex)
    }

    MenuRow {
      id: manageRow
      objectName: "manageListsLine"
      visible: !root.naming && !root.ticks
      anchors.right: parent.right
      y: root.separatorHeight
      look: root.look
      lit: root.cursorActive && root.cursor === root.manageIndex
      label: "Manage"
      width: implicitWidth
      height: root.itemHeight
      onTaken: root.take(root.manageIndex)
    }

    // The bar turns into the field, with the + and the words where they were.
    PickerSheet.InlineNameRow {
      id: nameRow
      y: root.separatorHeight
      width: parent.width
      host: root
      look: root.look
      editing: root.naming
      problem: root.problem
      lineHeight: root.itemHeight
      markX: newRow.markX
      textX: newRow.labelX
      fieldName: "listNameField"
      cancelName: "namingCancel"
      onTextChanged: root.problem = ""
      onSubmitted: function(name) { root.createRequested(name) }
      onCancelled: root.stopNaming()
    }
  }

  MouseArea {
    anchors.fill: parent
    visible: opening.running
    acceptedButtons: Qt.AllButtons
  }
}
