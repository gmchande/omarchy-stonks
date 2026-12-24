pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Controls as Controls
import qs.Commons
import qs.Ui
import "KeyText.js" as KeyText
import "Motion.js" as Motion
import "Rows.js" as Rows

// The list menu: All pinned at the top, each named list below, then
// "New list…" and "Manage lists…", pinned under the lists.
OverRows {
  id: root
  fades: true

  property var choices: []
  property string current: ""
  property Look look
  property int maxHeight: 0
  property string problem: ""

  property int cursor: 0
  property bool naming: false
  readonly property string typedName: naming ? newRow.text : ""

  readonly property int itemHeight: Style.space(32)
  function rowSize() { return { pitch: itemHeight, height: itemHeight } }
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
  onOpened: {
    reset()
    pointer.rest()
  }
  // Closed, it gives up its name field's keys too.
  onClosed: {
    newRow.release()
    scroll.cancelFlick()
    scrollGlide.stop()
    handSettling = false
  }
  onSettled: {
    scrollGlide.stop()
    handSettling = false
  }
  onStillChanged: if (still && scrollGlide.running) scrollGlide.pause()
  onSeenChanged: if (!seen) Qt.callLater(function() { if (!root.seen && !root.still) { scrollGlide.stop(); root.handSettling = false } })
  Connections {
    target: Style
    ignoreUnknownSignals: true
    function onReduceMotionChanged() { if (Style.reduceMotion) { scrollGlide.stop(); root.handSettling = false } }
  }

  function reset() {
    naming = false
    problem = ""
    newRow.text = ""
    cursor = 0
    for (var i = 0; i < choices.length; i++) if (choices[i].name === current) cursor = i
    scrollGlide.stop()
    handSettling = false
    scroll.contentY = cursor >= 1 && cursor < newIndex ? Rows.topShowing(cursor - 1, rowSize(), 0, scroll.height) : 0
  }

  function moveCursor(delta) {
    cursor = Math.max(0, Math.min(manageIndex, cursor + delta))
    showCursor()
  }

  // A key stops the wheel's motion, so it can't carry the cursor on from
  // where the key put it, and glides to the row over 160 ms OutCubic.
  property bool handSettling: false
  function showCursor() {
    scroll.cancelFlick()
    var end = Math.max(0, scroll.contentHeight - scroll.height)
    var base = scrollGlide.running ? scrollGlide.to : Math.min(end, Math.round(scroll.contentY / itemHeight) * itemHeight)
    var target = cursor >= 1 && cursor < newIndex ? Rows.topShowing(cursor - 1, rowSize(), base, scroll.height) : base
    if (!active || !seen || still || Motion.duration(Style, 160) <= 0 || Math.abs(target - scroll.contentY) < 0.5) {
      scrollGlide.stop()
      handSettling = false
      scroll.contentY = target
      return
    }
    handSettling = false
    scrollGlide.to = target
    scrollGlide.restart()
  }

  // A scroll by hand comes to rest on a row's edge, so no list shows cut.
  function settleOnRow() {
    var end = Math.max(0, scroll.contentHeight - scroll.height)
    var target = Math.min(end, Math.round(scroll.contentY / itemHeight) * itemHeight)
    if (Math.abs(target - scroll.contentY) < 0.5) { scroll.contentY = target; return }
    handSettling = true
    scrollGlide.to = target
    scrollGlide.restart()
  }

  function finishSettle() {
    var hand = handSettling
    handSettling = false
    if (hand && active && pointer.hovered) pointAt(pointer.scenePosition.x, pointer.scenePosition.y)
  }

  NumberAnimation {
    id: scrollGlide
    target: scroll
    property: "contentY"
    duration: Motion.duration(Style, 160)
    easing.type: Easing.OutCubic
    // Settled under a still pointer, the cursor takes the row now under it.
    onFinished: root.finishSettle()
  }

  // After a scroll by hand: the nearest list wholly in sight, else the list
  // across the middle.
  function keepCursorInSight() {
    if (naming || cursor <= 0 || cursor >= newIndex || namedCount === 0) return
    cursor = 1 + Rows.cursorKeptInSight(cursor - 1, namedCount, rowSize(), scroll.contentY, scroll.height)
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

  // Back after a close that couldn't make the new list.
  function resumeNaming(text, reason) {
    startNaming()
    newRow.text = text
    problem = reason
  }

  // While a name is typed, the field keeps the cursor.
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
    var seen = scroll.mapFromItem(null, x, y)
    if (seen.x < 0 || menuBar.pressed || (menuBar.visible && seen.x >= scroll.width - menuBar.width) || seen.y < 0 || seen.y >= scroll.height) return
    var at = column.mapFromItem(null, x, y)
    var item = column.childAt(at.x, at.y)
    if (item && item.objectName === "listChoice") cursor = 1 + Math.floor(at.y / itemHeight)
  }

  function stopNaming() {
    naming = false
    problem = ""
    newRow.text = ""
    newRow.release()
  }

  function pressKey(event) {
    // While naming, the field has the keys; what it lets past goes nowhere.
    if (root.naming) { event.accepted = true; return }
    // A letter by its key and Shift: Caps Lock sends "W" for w.
    var t = KeyText.typed(event)
    var repeat = !!event.isAutoRepeat
    if (event.key === Qt.Key_Escape) { if (!repeat) root.dismissed(); event.accepted = true }
    else if (event.key === Qt.Key_Down || t === "j") { root.moveCursor(1); event.accepted = true }
    else if (event.key === Qt.Key_Up || t === "k") { root.moveCursor(-1); event.accepted = true }
    else if (event.key === Qt.Key_Space || event.key === Qt.Key_Return || event.key === Qt.Key_Enter) { if (!repeat) root.take(root.cursor); event.accepted = true }
    else if (t === "w") { if (!repeat) root.dismissed(); event.accepted = true }
    // Nothing behind the menu acts.
    else event.accepted = true
  }
  Keys.onPressed: function(event) { root.pressKey(event) }

  component ChoiceRow: Item {
    id: entry
    objectName: "listChoice"
    required property int choiceIndex
    readonly property var choice: choiceIndex >= 0 && choiceIndex < root.choices.length ? root.choices[choiceIndex] : null
    height: root.itemHeight

    MenuLine {
      anchors.fill: parent
      look: root.look
      isCursor: entry.choiceIndex === root.cursor && !root.naming
      takes: !root.naming
      onTaken: root.take(entry.choiceIndex)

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

      Text {
        anchors.left: mark.right
        anchors.right: count.left
        anchors.rightMargin: Style.space(10)
        anchors.verticalCenter: parent.verticalCenter
        textFormat: Text.PlainText
        text: entry.choice ? entry.choice.label : ""
        color: root.look.foreground
        font.family: root.look.fontFamily
        font.pixelSize: Style.font.bodySmall
        elide: Text.ElideRight
      }

      Text {
        id: count
        anchors.right: parent.right
        anchors.rightMargin: Style.space(10)
        anchors.verticalCenter: parent.verticalCenter
        textFormat: Text.PlainText
        text: entry.choice ? String(entry.choice.count) : ""
        color: root.look.dim
        font.family: root.look.fontFamily
        font.pixelSize: Style.font.caption
        font.bold: true
      }
    }
  }

  MenuSurface { look: root.look }

  RowPointer {
    id: pointer
    // Through the close fade, the pointer moves no cursor.
    onMoved: function(x, y) { if (root.active) root.pointAt(x, y) }
  }

  Column {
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

      PanelSeparator {
        anchors.verticalCenter: parent.verticalCenter
        foreground: root.look.foreground
      }
    }
  }

  Flickable {
    id: scroll
    visible: root.namedCount > 0
    anchors.top: topPinned.bottom
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.leftMargin: root.inset
    anchors.rightMargin: root.inset
    height: root.namedRowsShown * root.itemHeight
    contentWidth: width
    contentHeight: column.implicitHeight
    clip: true
    boundsBehavior: Flickable.StopAtBounds
    // A Flickable that scrolls takes presses itself. Held still while
    // naming, so a click on it reaches the body, which keeps the name.
    interactive: contentHeight > height && !root.naming
    // `moving` stays false for a key's scroll.
    onMovementStarted: {
      scrollGlide.stop()
      root.handSettling = false
    }
    onContentYChanged: {
      if (scrollGlide.running && Math.abs(contentY - scrollGlide.to) < 0.5) {
        scrollGlide.stop()
        contentY = scrollGlide.to
        root.finishSettle()
        return
      }
      if (!root.active || !(moving || menuBar.pressed)) return
      if (moving && pointer.hovered) root.pointAt(pointer.scenePosition.x, pointer.scenePosition.y)
      root.keepCursorInSight()
    }
    onMovementEnded: root.settleOnRow()
    Controls.ScrollBar.vertical: ViewScrollBar {
      look: root.look
      id: menuBar
      scrolls: scroll.interactive
      onPressedChanged: {
        if (pressed) { scrollGlide.stop(); root.handSettling = false }
        else root.settleOnRow()
      }
    }

    Column {
      id: column
      width: scroll.width

      Repeater {
        // By count: a change to the lists rebinds the rows, not rebuilds them.
        model: root.namedCount

        ChoiceRow {
          required property int index
          choiceIndex: index + 1
          width: column.width
        }
      }
    }
  }

  Column {
    id: pinned
    anchors.top: scroll.bottom
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.leftMargin: root.inset
    anchors.rightMargin: root.inset

    Item {
      width: pinned.width
      height: root.separatorHeight

      PanelSeparator {
        anchors.verticalCenter: parent.verticalCenter
        foreground: root.look.foreground
      }
    }

    InlineNameRow {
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
      // "+" aligns with ✓ at 10, "New list…" aligns with list names at 26.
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

    MenuLine {
      id: manageRow
      width: pinned.width
      height: root.itemHeight
      look: root.look
      isCursor: root.cursor === root.manageIndex && !root.naming
      takes: !root.naming
      onTaken: root.manageRequested()

      Text {
        x: Style.space(10)
        anchors.verticalCenter: parent.verticalCenter
        textFormat: Text.PlainText
        text: "Manage lists…"
        color: root.look.dim
        font.family: root.look.fontFamily
        font.pixelSize: Style.font.bodySmall
      }
    }
  }
}
