pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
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
    : renaming ? newName.problemHeight : 0
  readonly property int rowsHeight: choices.length * itemHeight + extra
  readonly property int contentHeight: headingHeight + rowsHeight + newRow.clearance + newRow.height

  signal createRequested(string name)
  signal renameRequested(string name, string newName)
  signal moveRequested(string name, int delta)
  signal deleteRequested(string name)
  signal dismissed()

  headingTitle: "Manage lists"
  headingSubtitle: "Drag a list to change the order."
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
  function showCursor() { showIndex(cursor, 0) }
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
    return dragCtl.begin(name, y)
  }

  readonly property alias reorder: dragCtl
  QtObject {
    id: dragCtl
    property string lifted: ""
    property real liftedY: 0
    property int fromIndex: -1
    property int slot: -1
    property real offset: 0
    property real pointer: 0
    property real topAnchor: 0
    property real bottomAnchor: 0
    readonly property real contentY: Math.max(0, root.listView.contentY - root.listView.originY)
    readonly property real sight: root.listView.height
    readonly property real reach: Math.max(0, root.listView.contentHeight - root.listView.height)
    readonly property real topEdge: Math.min(root.itemHeight, topAnchor)
    readonly property real bottomEdge: Math.max(sight - root.itemHeight, bottomAnchor)
    readonly property real depth: pointer < topEdge ? pointer - topEdge : pointer > bottomEdge ? pointer - bottomEdge : 0
    readonly property bool edgeHeld: lifted !== "" && !dropGlide.running && (depth < 0 ? contentY > 0 : depth > 0 && contentY < reach)

    function begin(name, y) {
      var from = root.names.indexOf(name)
      if (from < 1) return false
      dropGlide.stop()
      root.confirming = false
      var ry = y - root.listView.originY
      offset = ry - from * root.itemHeight
      pointer = ry - contentY
      topAnchor = pointer; bottomAnchor = pointer
      liftedY = from * root.itemHeight
      fromIndex = from; slot = from; lifted = name
      root.cursor = from
      return true
    }
    function slotOf(name) {
      if (lifted === name) return slot
      var at = root.names.indexOf(name)
      if (lifted === "" || at < 0) return at
      if (at > fromIndex && at <= slot) return at - 1
      if (at < fromIndex && at >= slot) return at + 1
      return at
    }
    function moveTo(y) {
      if (lifted === "") return
      var ry = y - root.listView.originY
      pointer = ry - contentY
      if (pointer > topAnchor) topAnchor = pointer
      if (pointer < bottomAnchor) bottomAnchor = pointer
      liftedY = Math.max(root.itemHeight, Math.min((root.names.length - 1) * root.itemHeight, ry - offset))
      slot = Math.max(1, Layout.dragSlot(liftedY / root.itemHeight, slot, root.names.length))
      root.cursor = slot
    }
    function end() {
      var from = fromIndex, to = slot, name = lifted
      if (from < 1 || to < 1) { cancel(); return }
      var keepY = contentY
      var targetY = to * root.itemHeight
      var instant = Math.abs(liftedY - targetY) < 0.5 || Layout.duration(Style, 160) <= 0
      if (instant) {
        liftedY = targetY
        lifted = ""; fromIndex = -1; slot = -1
      } else {
        fromIndex = to
      }
      if (from !== to) {
        root.animateRows = false
        root.moveRequested(name, to - from)
        root.syncModel(false)
        root.listView.contentY = root.clampY(keepY)
      }
      root.cursor = to
      if (instant) {
        root.showIndex(root.cursor, 0)
        return
      }
      dropGlide.to = targetY
      dropGlide.start()
    }
    function cancel() {
      dropGlide.stop()
      if (lifted === "") return
      lifted = ""; fromIndex = -1; slot = -1
    }
  }
  FrameAnimation {
    running: dragCtl.edgeHeld
    onTriggered: {
      var by = 8 * Math.max(-2, Math.min(2, dragCtl.depth / root.itemHeight)) * root.itemHeight * Math.min(frameTime, 0.05)
      root.stopScroll()
      root.listView.contentY = root.listView.originY + Math.max(0, Math.min(dragCtl.reach, dragCtl.contentY + by))
    }
  }
  Connections {
    target: root.listView
    function onContentYChanged() { if (dragCtl.lifted !== "" && !dropGlide.running) dragCtl.moveTo(dragCtl.pointer + root.listView.contentY) }
  }
  NumberAnimation {
    id: dropGlide
    target: dragCtl; property: "liftedY"
    duration: Layout.duration(Style, 160); easing.type: Easing.OutCubic
    onFinished: {
      dragCtl.lifted = ""; dragCtl.fromIndex = -1; dragCtl.slot = -1
      root.syncModel(false)
      root.showIndex(root.cursor, 0)
    }
  }

  function pressKey(event) {
    event.accepted = true
    if (root.renaming || root.naming) return
    var moving = (event.modifiers & ~Qt.KeypadModifier) === Qt.ControlModifier
    var repeat = !!event.isAutoRepeat
    if (event.key === Qt.Key_Escape) { if (!repeat) { if (root.confirming) root.confirming = false; else root.dismissed() } }
    else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) { if (!repeat) { if (root.confirming) root.confirmDelete(); else root.startRenaming(root.cursor) } }
    else if (moving && event.key === Qt.Key_Down) root.move(root.cursor, 1)
    else if (moving && event.key === Qt.Key_Up) root.move(root.cursor, -1)
    else if (event.key === Qt.Key_Down) root.moveCursor(1)
    else if (event.key === Qt.Key_Up) root.moveCursor(-1)
    else if (event.key === Qt.Key_PageDown) root.moveCursor(root.pageRows())
    else if (event.key === Qt.Key_PageUp) root.moveCursor(-root.pageRows())
    else if (event.key === Qt.Key_End) root.moveCursor(root.choices.length)
    else if (event.key === Qt.Key_Home) root.moveCursor(-root.choices.length)
    else if (event.key === Qt.Key_Delete || event.key === Qt.Key_Backspace) { if (!repeat) root.askDelete(root.cursor) }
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
        font.pixelSize: Style.font.bodySmall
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
    property real dragShift: dragCtl.lifted === "" || lifted ? 0
      : (index > dragCtl.fromIndex && index <= dragCtl.slot ? -root.itemHeight
        : index < dragCtl.fromIndex && index >= dragCtl.slot ? root.itemHeight : 0)
    Behavior on dragShift {
      enabled: dragCtl.lifted !== "" && !dropGlide.running && Layout.duration(Style, 160) > 0
      NumberAnimation { duration: Layout.duration(Style, 160); easing.type: Easing.OutCubic }
    }
    property bool folding: false
    property real folded: 1

    width: root.listView.width
    height: asking ? Math.max(root.itemHeight, question.implicitHeight)
      : editing ? root.itemHeight + newName.problemHeight : root.itemHeight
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
      Behavior on color { ColorAnimation { duration: Layout.duration(Style, 60) } }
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
          dragCtl.begin(entry.name, entry.mapToItem(root.listView.contentItem, event.x, pressY).y)
        }
        dragCtl.moveTo(entry.mapToItem(root.listView.contentItem, event.x, event.y).y)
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
      font.pixelSize: Style.font.bodySmall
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
      Button {
        anchors.verticalCenter: parent.verticalCenter
        bordered: true; hasCursor: true
        radius: root.look.retro ? 0 : Style.cornerRadius
        foreground: root.look.foreground; fontFamily: root.look.fontFamily; fontSize: Style.font.bodySmall
        horizontalPadding: Style.space(10); verticalPadding: Style.space(5)
        text: "Rename"
        onClicked: root.startRenaming(entry.index)
      }
      Button {
        anchors.verticalCenter: parent.verticalCenter
        bordered: true
        radius: root.look.retro ? 0 : Style.cornerRadius
        foreground: root.look.foreground; fontFamily: root.look.fontFamily; fontSize: Style.font.bodySmall
        horizontalPadding: Style.space(10); verticalPadding: Style.space(5)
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

  CursorSurface {
    id: question
    parent: root.listView.contentItem
    visible: root.confirming
    hasCursor: true
    foreground: root.look.foreground
    radius: root.look.retro ? 0 : Style.cornerRadius
    y: root.listView.originY + root.cursor * root.itemHeight
    width: root.listView.width
    implicitHeight: Math.max(root.itemHeight, details.implicitHeight + Style.space(16))
    Column {
      id: details
      x: root.inset; anchors.verticalCenter: parent.verticalCenter
      width: confirm.x - x - root.inset; spacing: Style.space(4)
      StonksText {
        width: parent.width; text: "Delete " + root.pendingName + "?"
        wrapMode: Text.Wrap; color: root.look.foreground
        font.family: root.look.fontFamily; font.pixelSize: Style.font.body; font.bold: true
      }
      StonksText {
        readonly property int n: root.choices[root.cursor]?.count || 0
        width: parent.width
        text: n === 0 ? "It's empty." : n === 1 ? "Its symbol stays in All." : "Its " + n + " symbols stay in All."
        wrapMode: Text.Wrap; color: root.look.dim
        font.family: root.look.fontFamily; font.pixelSize: Style.font.bodySmall
      }
    }
    Row {
      id: confirm
      anchors.right: parent.right; anchors.rightMargin: root.inset
      anchors.verticalCenter: parent.verticalCenter; spacing: Style.space(6)
      Button {
        bordered: true; hasCursor: true
        radius: root.look.retro ? 0 : Style.cornerRadius
        foreground: root.look.foreground; fontFamily: root.look.fontFamily; fontSize: Style.font.bodySmall
        horizontalPadding: Style.space(10); verticalPadding: Style.space(5)
        text: "Delete"; enabled: !justAsked.running
        onClicked: root.confirmDelete()
      }
      Button {
        bordered: true
        radius: root.look.retro ? 0 : Style.cornerRadius
        foreground: root.look.foreground; fontFamily: root.look.fontFamily; fontSize: Style.font.bodySmall
        horizontalPadding: Style.space(10); verticalPadding: Style.space(5)
        text: "Cancel"
        onClicked: root.confirming = false
      }
    }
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
    fieldHeight: Style.space(34)
    textX: root.inset + Style.space(26)
    fieldX: root.inset + Style.space(16)
    fieldGap: Style.space(12)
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
