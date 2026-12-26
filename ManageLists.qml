pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import "Format.js" as Format
import "Layout.js" as Layout

// Manage lists: rename, drag-reorder, and delete named lists over
// PickerSheet's native ListView + keyed ListModel. All stays first.
PickerSheet {
  id: root

  property var choices: []
  property string problem: ""
  property int cursor: 1
  property bool renaming: false
  property bool naming: false
  property bool confirming: false
  property string pendingName: ""
  property bool animateRows: false

  readonly property string newListName: naming ? newRow.text : ""
  readonly property string typedName: renaming ? newName.text : ""
  readonly property var names: choices.map(function(c) { return c.name })
  readonly property int itemHeight: Style.space(52)
  readonly property int inset: Style.space(10)
  readonly property int extra: confirming ? Math.max(0, question.implicitHeight - itemHeight)
    : newName.problemHeight
  readonly property int rowsHeight: choices.length * itemHeight + extra
  readonly property int contentHeight: headingHeight + rowsHeight + newRow.clearance + newRow.height

  signal createRequested(string name)
  signal renameRequested(string name, string newName)
  signal moveRequested(string name, int delta)
  signal deleteRequested(string name)
  signal dismissed()

  headingTitle: "Manage watchlists"
  headingSubtitle: "Drag to change the order."
  headingActionName: "manageDone"
  onHeadingDismissed: {
    if (renaming) keepName()
    if (newListName.trim()) createRequested(newListName)
    else if (!renaming) dismissed()
  }

  keysTo: naming || renaming ? null : root
  rowHeight: itemHeight
  wheelMouseOnly: true
  listModel: rowsModel
  listY: headingHeight
  listHeight: Math.min(rowsHeight, Math.max(0, height - headingHeight - newRow.height - newRow.clearance))
  listInteractive: !renaming && !naming
  listCacheBuffer: Math.max(rowPitch * 4, Math.min(24, choices.length) * itemHeight)

  ListModel { id: rowsModel }

  function syncModel(animate, list) {
    var next = list || choices.map(function(c) { return c.name })
    animateRows = !!animate && active && seen && !still && Layout.duration(Style, 160) > 0
    if (next.length === rowsModel.count) {
      // Rename or reorder in place: keeps ListView.originY === 0 with zero delegate churn.
      Layout.syncModelInPlace(rowsModel, "name", next)
      return
    }
    Layout.syncOrderedModel(rowsModel, "name", next)
  }

  onExtraChanged: if (extra > 0) Qt.callLater(showProblem); else clampScroll()
  function showProblem() {
    var bottom = (cursor + 1) * itemHeight + extra
    var cur = Math.max(0, headedY - listView.originY)
    if (bottom > cur + listView.height)
      glideTo(Math.min(bottom - listView.height, Math.max(0, rowsHeight - listView.height)))
  }
  function clampScroll() {
    stopScroll()
    var cur = Math.max(0, listView.contentY - listView.originY)
    listView.contentY = listView.originY + Math.min(cur, Math.max(0, choices.length * itemHeight - listView.height))
  }

  onChoicesChanged: {
    if (!open && !visible) return
    var nextNames = choices.map(function(c) { return c.name })
    if (dragCtl.lifted !== "" && (nextNames.indexOf(dragCtl.lifted) < 1 || dragCtl.slot >= nextNames.length)) {
      dragCtl.cancel()
      syncModel(false, nextNames)
    } else if (dragCtl.lifted === "") {
      syncModel(true, nextNames)
    }
    if (!renaming && !confirming) return
    var at = nextNames.indexOf(pendingName)
    if (at < 0) { stopEditing(); return }
    cursor = at
    showIndex(cursor, 0)
    if (problem !== "") Qt.callLater(showProblem)
  }

  onOpened: {
    if (naming) stopNaming()
    renaming = false; confirming = false; problem = ""
    cursor = choices.length > 1 ? 1 : 0
    stopScroll()
    syncModel(false)
    listView.contentY = listView.originY
    listView.forceLayout()
  }
  onClosed: { newName.release(); newRow.release(); dragCtl.cancel() }
  onSettled: {
    animateRows = false
    listView.moveDisplaced = null
    listView.displaced = null
    listView.forceLayout()
    clampScroll()
  }

  onPointerMoved: function(x, y) { pointAt(x, y) }
  onHandScrolled: function(fromDrag) {
    if (fromDrag && pointerHovered) pointAt(pointerScenePos.x, pointerScenePos.y)
    if (!renaming && !confirming && dragCtl.lifted === "")
      cursor = Layout.cursorKeptInSight(cursor, choices.length, rowSize(), Math.max(0, listView.contentY - listView.originY), listView.height)
  }

  function pointAt(x, y) {
    if (naming || renaming || confirming || dragCtl.lifted !== "") return
    var at = listView.mapFromItem(null, x, y)
    if (at.x < 0 || at.x >= listView.width - scrollBar.width || scrollBar.pressed || at.y < 0 || at.y >= listView.height) return
    var index = Math.floor((at.y + Math.max(0, listView.contentY - listView.originY)) / itemHeight)
    if (index < choices.length) cursor = index
  }

  function moveCursor(delta) {
    confirming = false
    cursor = Math.max(0, Math.min(choices.length - 1, cursor + delta))
    showIndex(cursor, 0)
  }
  function startRenaming(index) {
    if (!choices[index] || choices[index].name === "") return
    cursor = index; pendingName = choices[index].name; confirming = false; problem = ""
    newName.text = choices[index].name; renaming = true; newName.edit(true)
  }
  function resumeRename(name, text, reason) {
    var at = names.indexOf(name)
    if (at < 1) return
    startRenaming(at); newName.text = text; problem = reason
  }
  function stopEditing() { renaming = false; confirming = false; problem = ""; newName.release() }
  function saveName() { renameRequested(pendingName, newName.text) }
  function keepName() { if (newName.text.trim() === "") stopEditing(); else saveName() }
  function stopNaming() { naming = false; newRow.text = ""; problem = ""; newRow.release() }
  function move(index, delta) {
    var choice = choices[index]
    var to = index + delta
    if (!choice || choice.name === "" || to < 1 || to >= choices.length) return
    confirming = false; cursor = to; moveRequested(choice.name, delta); showIndex(cursor, 0)
  }
  function askDelete(index) {
    if (!choices[index] || choices[index].name === "") return
    cursor = index; pendingName = choices[index].name; confirming = true
  }
  Timer { id: justAsked; interval: Application.styleHints.mouseDoubleClickInterval }
  function confirmDelete() {
    if (!confirming) return
    var name = pendingName
    confirming = false
    deleteRequested(name)
    cursor = Math.min(cursor, choices.length - 1)
  }

  function beginDrag(name, y) {
    if (renaming || naming || confirming) return false
    stopScroll()
    var started = dragCtl.begin(name, y - root.listView.originY)
    if (started) { confirming = false; cursor = dragCtl.slot }
    return started
  }

  readonly property alias reorder: dragCtl
  DragReorder {
    id: dragCtl
    listView: root.listView
    items: root.names
    pitch: root.itemHeight
    sight: root.listView.height
    reach: Math.max(0, root.listView.contentHeight - root.listView.height)
    minIndex: 1
    onScrollRequested: function(nextY) {
      root.stopScroll()
      root.listView.contentY = root.listView.originY + nextY
    }
    onSlotMoved: function(to) { root.cursor = to }
    onCommitted: function(name, from, to) {
      var keepY = dragCtl.contentY
      root.animateRows = false
      root.moveRequested(name, to - from)
      root.syncModel(false)
      root.listView.contentY = root.clampY(keepY)
      root.cursor = to
    }
    onSettled: function(name, to) {
      root.cursor = to
      root.syncModel(false)
      root.showIndex(root.cursor, 0)
    }
  }

  function pressKey(event) {
    event.accepted = true
    if (root.renaming || root.naming) return
    var moving = (event.modifiers & ~Qt.KeypadModifier) === Qt.ControlModifier
    var repeat = !!event.isAutoRepeat
    // Omarchy's panel keys, as the rows and the menus take them: j k move,
    // Space activates, x removes.
    var t = Format.typedKey(event)
    if (event.key === Qt.Key_Escape) { if (!repeat) { if (root.confirming) root.confirming = false; else root.dismissed() } }
    else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter || event.key === Qt.Key_Space) { if (!repeat) { if (root.confirming) root.confirmDelete(); else root.startRenaming(root.cursor) } }
    else if (moving && event.key === Qt.Key_Down) root.move(root.cursor, 1)
    else if (moving && event.key === Qt.Key_Up) root.move(root.cursor, -1)
    else if (event.key === Qt.Key_Down || t === "j") root.moveCursor(1)
    else if (event.key === Qt.Key_Up || t === "k") root.moveCursor(-1)
    else if (event.key === Qt.Key_PageDown) root.moveCursor(root.pageRows())
    else if (event.key === Qt.Key_PageUp) root.moveCursor(-root.pageRows())
    else if (event.key === Qt.Key_End) root.moveCursor(root.choices.length)
    else if (event.key === Qt.Key_Home) root.moveCursor(-root.choices.length)
    else if (event.key === Qt.Key_Delete || event.key === Qt.Key_Backspace || t === "x") { if (!repeat) root.askDelete(root.cursor) }
  }
  Keys.onPressed: function(event) { root.pressKey(event) }

  // Native ListView transitions for smooth drag displacement and delete glide.
  onAnimateRowsChanged: {
    listView.moveDisplaced = animateRows ? moveDispTrans : null
    listView.displaced = animateRows ? moveDispTrans : null
  }
  Component.onCompleted: {
    syncModel(false)
    listView.displayMarginBeginning = Qt.binding(function() { return root.itemHeight })
    listView.displayMarginEnd = Qt.binding(function() { return root.itemHeight })
  }
  Transition {
    id: moveDispTrans
    NumberAnimation { properties: "y"; duration: Layout.duration(Style, 160); easing.type: Easing.OutCubic }
  }

  // Dedicated lifted-list overlay parented to listView (outside delegate culling)
  // so dragging a list across long scroll ranges keeps it drawn under the pointer.
  Loader {
    parent: root.listView
    z: 100
    x: 0
    y: dragCtl.liftedY - dragCtl.contentY
    width: root.listView.width
    height: root.itemHeight
    active: dragCtl.lifted !== ""
    sourceComponent: Item {
      readonly property int idx: root.names.indexOf(dragCtl.lifted)
      readonly property var choice: idx >= 0 ? root.choices[idx] : ({ name: dragCtl.lifted, label: dragCtl.lifted, count: 0 })
      Rectangle {
        anchors.fill: parent
        radius: root.look.retro ? 0 : Style.cornerRadius
        color: root.look.ground
      }
      Rectangle {
        anchors.fill: parent
        radius: root.look.retro ? 0 : Style.cornerRadius
        color: Style.pressedFillFor(root.look.foreground, Commons.Color.accent)
        border.width: 1
        border.color: Style.normalBorderFor(root.look.foreground, Commons.Color.accent)
      }
      Grid {
        x: root.inset; anchors.verticalCenter: parent.verticalCenter
        columns: 2; spacing: Style.space(2)
        Repeater { model: 6; Rectangle { width: Style.space(2); height: width; color: root.look.dim } }
      }
      StonksText {
        x: root.inset + Style.space(26)
        width: liftedCount.x - x - Style.space(12)
        height: root.itemHeight
        verticalAlignment: Text.AlignVCenter
        text: parent.choice.label
        color: root.look.foreground
        font.family: root.look.fontFamily
        font.pixelSize: Style.font.body
        elide: Text.ElideRight
      }
      StonksText {
        id: liftedCount
        anchors.right: parent.right; anchors.rightMargin: root.inset
        height: root.itemHeight; verticalAlignment: Text.AlignVCenter
        text: String(parent.choice.count)
        color: root.look.dim
        font.family: root.look.fontFamily; font.pixelSize: Style.font.caption; font.bold: true
      }
    }
  }

  MouseArea {
    anchors.fill: parent
    visible: root.renaming
    onClicked: root.keepName()
  }

  listDelegate: Item {
    id: entry
    objectName: parent !== null ? "manageRow" : ""
    required property string name
    required property int index
    readonly property int choiceIdx: root.names.indexOf(name)
    property var cachedChoice: choiceIdx >= 0 ? root.choices[choiceIdx] : ({ name: name, label: name || "All", count: 0 })
    onChoiceIdxChanged: if (choiceIdx >= 0) cachedChoice = root.choices[choiceIdx]
    readonly property var choice: choiceIdx >= 0 ? root.choices[choiceIdx] : cachedChoice
    readonly property bool named: name !== ""
    readonly property bool isCursor: !root.naming && !folding && index === root.cursor
    readonly property bool editing: isCursor && root.renaming
    readonly property bool asking: isCursor && root.confirming
    readonly property bool showsActions: named && !editing && !asking && isCursor && !lifted && !folding
    readonly property bool lifted: named && name === dragCtl.lifted
    property real dragShift: lifted ? 0 : dragCtl.shiftFor(index)
    Behavior on dragShift {
      enabled: dragCtl.lifted !== "" && !dragCtl.gliding && Layout.duration(Style, 160) > 0
      NumberAnimation { duration: Layout.duration(Style, 160); easing.type: Easing.OutCubic }
    }
    property bool folding: false
    property real folded: 1

    width: root.listView.width
    height: root.itemHeight + (isCursor ? root.extra : 0)
    z: folding ? -1 : 0
    opacity: lifted ? 0 : 1
    ListView.delayRemove: (dragMouse.dragged && dragCtl.lifted !== "") || folding
    transform: [
      Scale { yScale: entry.folded },
      Translate { y: entry.lifted ? 0 : entry.dragShift }
    ]

    ListView.onRemove: {
      if (!root.animateRows || lifted) return
      folding = true
      foldAnim.restart()
    }
    ParallelAnimation {
      id: foldAnim
      NumberAnimation { target: entry; property: "folded"; to: 0; duration: Layout.duration(Style, 120); easing.type: Easing.OutCubic }
      NumberAnimation { target: entry; property: "opacity"; to: 0; duration: Layout.duration(Style, 120); easing.type: Easing.OutCubic }
      onFinished: entry.folding = false
    }

    Rectangle {
      width: parent.width; height: root.itemHeight
      radius: root.look.retro ? 0 : Style.cornerRadius
      visible: entry.lifted
      color: root.look.ground
    }

    Rectangle {
      width: parent.width; height: root.itemHeight
      radius: root.look.retro ? 0 : Style.cornerRadius
      visible: !entry.asking && !entry.editing
      color: entry.lifted ? Style.pressedFillFor(root.look.foreground, Commons.Color.accent)
        : entry.isCursor ? Style.hoverFillFor(root.look.foreground, Commons.Color.accent) : "transparent"
      border.width: entry.lifted ? 1 : entry.isCursor ? Style.hoverBorderWidth : 0
      border.color: entry.lifted ? Style.normalBorderFor(root.look.foreground, Commons.Color.accent)
        : Style.hoverBorderFor(root.look.foreground, Commons.Color.accent)
      Behavior on color { enabled: root.seen; ColorAnimation { duration: Layout.duration(Style, 60) } }
    }

    MouseArea {
      id: dragMouse
      width: parent.width; height: root.itemHeight
      enabled: entry.named && !entry.folding && !root.renaming && !root.confirming
      preventStealing: true
      cursorShape: entry.lifted ? Qt.ClosedHandCursor : Qt.OpenHandCursor
      property real pressY: -1
      property bool dragged: false
      onPressed: function(event) { pressY = event.y; dragged = false }
      onPositionChanged: function(event) {
        if (!pressed || pressY < 0) return
        if (!dragged) {
          if (Math.abs(event.y - pressY) < 6) return
          dragged = true
          root.beginDrag(entry.name, entry.mapToItem(root.listView.contentItem, event.x, pressY).y)
        }
        dragCtl.moveTo(entry.mapToItem(root.listView.contentItem, event.x, event.y).y - root.listView.originY)
      }
      onReleased: if (dragged) dragCtl.end()
      onCanceled: if (dragged) dragCtl.cancel()
    }

    Grid {
      x: root.inset; anchors.verticalCenter: parent.verticalCenter
      visible: entry.named && !entry.editing && !entry.asking
      columns: 2; spacing: Style.space(2)
      Repeater { model: 6; Rectangle { width: Style.space(2); height: width; color: root.look.dim } }
    }
    StonksText {
      visible: !entry.editing && !entry.asking
      x: root.inset + Style.space(26)
      width: (actions.visible ? actions.x : count.x) - x - Style.space(12)
      height: root.itemHeight
      verticalAlignment: Text.AlignVCenter
      text: entry.choice.label
      color: entry.named ? root.look.foreground : root.look.dim
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.body
      elide: Text.ElideRight
    }
    StonksText {
      visible: !entry.named
      anchors.right: count.left; anchors.rightMargin: Style.space(16)
      height: root.itemHeight; verticalAlignment: Text.AlignVCenter
      text: "Every symbol"; color: root.look.dim
      font.family: root.look.fontFamily; font.pixelSize: Style.font.caption
    }
    Row {
      id: actions
      visible: (entry.showsActions || opacity > 0) && !entry.editing && !entry.asking
      opacity: entry.showsActions ? 1 : 0
      enabled: entry.showsActions
      Behavior on opacity { NumberAnimation { duration: Layout.duration(Style, 100); easing.type: Easing.OutCubic } }
      anchors.right: count.left; anchors.rightMargin: Style.space(16)
      height: root.itemHeight; spacing: Style.space(6)
      StonksButton {
        anchors.verticalCenter: parent.verticalCenter
        look: root.look
        hasCursor: true
        text: "Rename"
        onClicked: root.startRenaming(entry.index)
      }
      StonksButton {
        anchors.verticalCenter: parent.verticalCenter
        look: root.look
        text: "Delete…"
        onClicked: { root.askDelete(entry.index); justAsked.restart() }
      }
    }
    StonksText {
      id: count
      visible: !entry.editing && !entry.asking
      anchors.right: parent.right; anchors.rightMargin: root.inset
      height: root.itemHeight; verticalAlignment: Text.AlignVCenter
      text: String(entry.choice.count); color: root.look.dim
      font.family: root.look.fontFamily; font.pixelSize: Style.font.caption; font.bold: true
    }
  }

  ConfirmRow {
    id: question
    parent: root.listView.contentItem
    visible: root.confirming
    look: root.look
    inset: root.inset
    itemHeight: root.itemHeight
    y: root.listView.originY + root.cursor * root.itemHeight
    width: root.listView.width
    title: "Delete " + root.pendingName + "?"
    detail: {
      var n = root.choices[root.cursor]?.count || 0
      return n === 0 ? "It's empty." : n === 1 ? "Its symbol stays in All." : "Its " + n + " symbols stay in All."
    }
    actionText: "Delete"
    actionEnabled: !justAsked.running
    onConfirmed: root.confirmDelete()
    onCancelled: root.confirming = false
  }

  PickerSheet.InlineNameRow {
    id: newName
    parent: root.listView.contentItem
    y: root.listView.originY + root.cursor * root.itemHeight
    width: root.listView.width
    host: root
    look: root.look
    editing: root.renaming
    problem: root.renaming ? root.problem : ""
    action: "Save"
    lineHeight: root.itemHeight
    textX: root.inset + Style.space(26)
    fieldX: root.inset + Style.space(16)
    actionsRight: root.inset
    fieldName: "renameField"
    onTextChanged: root.problem = ""
    onSubmitted: root.saveName()
    onCancelled: root.stopEditing()
  }

  PickerSheet.InlineNameRow {
    id: newRow
    separated: true
    y: root.listY + root.listHeight + clearance
    width: parent.width
    host: root
    look: root.look
    editing: root.naming
    problem: root.naming ? root.problem : ""
    lineName: "manageNewList"
    fieldName: "manageListNameField"
    onTextChanged: root.problem = ""
    onTaken: {
      if (root.renaming) root.keepName()
      if (root.renaming) return
      root.confirming = false; root.naming = true; newRow.edit(false)
    }
    onSubmitted: function(name) { root.createRequested(name) }
    onCancelled: root.stopNaming()
  }
}
