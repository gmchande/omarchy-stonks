pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Layout.js" as Layout

// A symbol's lists: a checkbox per list (All first, with inline confirmation
// when unticking All on a multi-list stock) and pinned "+  New watchlist…".
PickerSheet {
  id: root

  property var choices: []
  property string symbol: ""
  property string symbolName: ""
  property string note: ""

  property int cursor: 0
  property bool naming: false
  property bool confirming: false
  property string problem: ""
  readonly property int newIndex: choices.length
  readonly property int heldCount: {
    var n = 0
    for (var i = 0; i < choices.length; i++) if (choices[i].symbols.indexOf(symbol) >= 0) n++
    return n
  }
  onSymbolChanged: confirming = false
  onChoicesChanged: if (confirming && heldCount <= 1) confirming = false

  readonly property int itemHeight: Style.space(52)
  readonly property int inset: Style.space(10)
  readonly property int extra: confirming ? Math.max(0, confirmBox.implicitHeight - itemHeight) : 0
  readonly property int contentHeight: headingHeight + choices.length * itemHeight + extra + newRow.clearance + newRow.height

  signal toggled(string name, bool member)
  signal createRequested(string name)
  signal dismissed()

  headingTitle: "Choose watchlists for " + symbol
  headingSubtitle: note || symbolName
  onHeadingDismissed: dismissed()

  keysTo: naming ? null : root
  rowHeight: itemHeight
  listModel: choices.length
  listY: headingHeight
  listHeight: Math.min(choices.length * itemHeight + extra, Math.max(0, height - headingHeight - newRow.height - newRow.clearance))
  listInteractive: !naming && !confirming

  function member(index) { return !!choices[index] && choices[index].symbols.indexOf(symbol) >= 0 }

  onOpened: {
    stopNaming()
    confirming = false
    cursor = choices.length > 1 ? 1 : newIndex
    stopScroll()
    listView.contentY = 0
    opening.restart()
  }
  onClosed: newRow.release()

  onPointerMoved: function(x, y) { pointAt(x, y) }
  onHandScrolled: function(fromDrag) {
    if (fromDrag && pointerHovered) pointAt(pointerScenePos.x, pointerScenePos.y)
    if (!naming && !confirming) cursor = Layout.cursorKeptInSight(cursor, newIndex, rowSize(), listView.contentY, listView.height)
  }

  function pointAt(x, y) {
    if (naming || confirming) return
    var at = listView.mapFromItem(null, x, y)
    if (at.x < 0 || at.x >= listView.width - scrollBar.width || scrollBar.pressed || at.y < 0 || at.y >= listView.height) return
    var index = Math.floor((at.y + listView.contentY) / itemHeight)
    if (index < newIndex) cursor = index
  }

  Timer { id: opening; interval: Application.styleHints.mouseDoubleClickInterval }
  Timer { id: justAsked; interval: Application.styleHints.mouseDoubleClickInterval }

  function toggle(index) {
    if (index === newIndex) { confirming = false; return startNaming() }
    if (index < 0 || index >= choices.length) return
    if (naming) stopNaming()
    cursor = index
    showIndex(cursor, 0)
    if (index === 0 && choices[0].name === "" && member(0) && heldCount > 1 && choices[0].symbols.length > 1) {
      stopScroll()
      listView.contentY = 0
      confirming = true
      justAsked.restart()
      return
    }
    confirming = false
    toggled(choices[index].name, !member(index))
  }

  function confirmRemove() {
    if (!confirming) return
    confirming = false
    toggled("", false)
  }

  function startNaming() {
    confirming = false
    cursor = newIndex
    naming = true
    problem = ""
    newRow.edit(false)
  }

  function stopNaming() {
    naming = false
    problem = ""
    newRow.text = ""
    newRow.release()
  }

  function moveCursor(delta) {
    confirming = false
    cursor = Math.max(0, Math.min(newIndex, cursor + delta))
    if (cursor < newIndex) showIndex(cursor, 0)
  }

  function pressKey(event) {
    event.accepted = true
    if (root.naming) return
    var repeat = !!event.isAutoRepeat
    if (event.key === Qt.Key_Escape) { if (!repeat) { if (root.confirming) root.confirming = false; else root.dismissed() } }
    else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) { if (!repeat) { if (root.confirming) root.confirmRemove(); else root.toggle(root.cursor) } }
    else if (event.key === Qt.Key_Down) root.moveCursor(1)
    else if (event.key === Qt.Key_Up) root.moveCursor(-1)
  }
  Keys.onPressed: function(event) { root.pressKey(event) }

  listDelegate: Item {
    id: entry
    objectName: "symbolListRow"
    required property int index
    readonly property var choice: root.choices[index] || ({ name: "", label: "", count: 0, symbols: [] })
    readonly property bool ticked: choice.symbols.indexOf(root.symbol) >= 0
    readonly property bool asking: index === 0 && root.confirming
    width: root.listView.width
    height: asking ? Math.max(root.itemHeight, confirmBox.implicitHeight) : root.itemHeight

    Rectangle {
      anchors.fill: parent
      visible: !entry.asking
      radius: root.look.retro ? 0 : Style.cornerRadius
      color: rowMouse.pressed ? Style.pressedFillFor(root.look.foreground, Commons.Color.accent)
        : entry.index === root.cursor ? Style.hoverFillFor(root.look.foreground, Commons.Color.accent) : "transparent"
      border.width: entry.index === root.cursor ? Style.hoverBorderWidth : 0
      border.color: Style.hoverBorderFor(root.look.foreground, Commons.Color.accent)
      Behavior on color { ColorAnimation { duration: Layout.duration(Style, 60) } }
    }

    BorderSurface {
      id: box
      visible: !entry.asking
      x: root.inset
      anchors.verticalCenter: parent.verticalCenter
      width: Style.space(16)
      height: width
      radius: root.look.retro ? 0 : Style.cornerRadius
      color: entry.ticked ? Style.selectedFillFor(root.look.foreground, Commons.Color.accent) : "transparent"
      borderSpec: Border.controlSpec(entry.ticked ? "selected" : "normal", root.look.foreground, Commons.Color.accent)

      StonksText {
        id: checkMark
        anchors.centerIn: parent
        property real check: entry.ticked ? 1 : 0
        property string forSymbol: root.symbol
        visible: check > 0
        opacity: root.look.retro ? (check > 0.35 ? 1 : check / 0.35) : check
        scale: root.look.retro ? (check >= 0.7 ? 1 : 0.75) : (0.6 + 0.4 * check)
        text: "✓"
        color: root.look.foreground
        font.family: root.look.fontFamily
        font.pixelSize: Style.font.caption
        font.bold: true
        function snap() { checkAnim.stop(); forSymbol = root.symbol; check = entry.ticked ? 1 : 0 }
        Connections {
          target: entry
          function onTickedChanged() {
            var target = entry.ticked ? 1 : 0
            if (checkMark.forSymbol !== root.symbol || !root.active || !root.seen || root.still || Layout.duration(Style, 120) <= 0) {
              checkMark.snap(); return
            }
            checkAnim.to = target; checkAnim.restart()
          }
        }
        Connections {
          target: root
          function onOpened() { checkMark.snap() }
          function onSettled() { checkMark.snap() }
          function onSymbolChanged() { checkMark.snap() }
        }
        Connections {
          target: Style
          ignoreUnknownSignals: true
          function onReduceMotionChanged() { if (Style.reduceMotion) checkMark.snap() }
        }
        NumberAnimation { id: checkAnim; target: checkMark; property: "check"; duration: Layout.duration(Style, 120); easing.type: root.look.retro ? Easing.Linear : Easing.OutCubic }
        onCheckChanged: {
          if (!checkAnim.running) return
          if (checkAnim.to >= 1 && check > 0.99) { checkAnim.stop(); check = 1 }
          else if (checkAnim.to <= 0 && check < 0.01) { checkAnim.stop(); check = 0 }
        }
      }
    }

    StonksText {
      visible: !entry.asking
      anchors.left: box.right
      anchors.leftMargin: Style.space(10)
      anchors.right: (entry.choice.name === "" ? hint : count).left
      anchors.rightMargin: Style.space(16)
      anchors.verticalCenter: parent.verticalCenter
      text: entry.choice.label
      color: root.look.foreground
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.body
      elide: Text.ElideRight
    }

    StonksText {
      id: hint
      visible: !entry.asking && entry.choice.name === ""
      anchors.right: count.left
      anchors.rightMargin: Style.space(16)
      anchors.verticalCenter: parent.verticalCenter
      text: "Uncheck to remove everywhere"
      color: root.look.dim
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.caption
    }

    StonksText {
      id: count
      visible: !entry.asking
      anchors.right: parent.right
      anchors.rightMargin: root.inset
      anchors.verticalCenter: parent.verticalCenter
      text: String(entry.choice.count)
      color: root.look.dim
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.caption
      font.bold: true
    }

    MouseArea {
      id: rowMouse
      visible: !entry.asking
      anchors.fill: parent
      hoverEnabled: true
      cursorShape: Qt.PointingHandCursor
      onClicked: root.toggle(entry.index)
    }
  }

  // Inline confirmation over All when unticking All on a multi-list stock.
  CursorSurface {
    id: confirmBox
    objectName: "symbolRemoveConfirm"
    visible: root.confirming
    hasCursor: true
    foreground: root.look.foreground
    radius: root.look.retro ? 0 : Style.cornerRadius
    y: root.headingHeight
    width: root.listView.width
    implicitHeight: Math.max(root.itemHeight, confirmDetails.implicitHeight + Style.space(16))

    Column {
      id: confirmDetails
      x: root.inset
      anchors.verticalCenter: parent.verticalCenter
      width: confirmActions.x - x - root.inset
      spacing: Style.space(4)
      StonksText {
        width: parent.width
        text: "Remove " + root.symbol + "?"
        wrapMode: Text.Wrap
        color: root.look.foreground
        font.family: root.look.fontFamily
        font.pixelSize: Style.font.body
        font.bold: true
      }
      StonksText {
        width: parent.width
        text: root.heldCount === 2 ? "Removes it from both watchlists." : "Removes it from all " + root.heldCount + " watchlists."
        wrapMode: Text.Wrap
        color: root.look.dim
        font.family: root.look.fontFamily
        font.pixelSize: Style.font.bodySmall
      }
    }
    Row {
      id: confirmActions
      anchors.right: parent.right
      anchors.rightMargin: root.inset
      anchors.verticalCenter: parent.verticalCenter
      spacing: Style.space(6)
      Button {
        objectName: "symbolRemoveOk"
        bordered: true
        hasCursor: true
        radius: root.look.retro ? 0 : Style.cornerRadius
        foreground: root.look.foreground
        fontFamily: root.look.fontFamily
        fontSize: Style.font.bodySmall
        horizontalPadding: Style.space(10)
        verticalPadding: Style.space(5)
        text: "Remove"
        enabled: !justAsked.running
        onClicked: root.confirmRemove()
      }
      Button {
        objectName: "symbolRemoveCancel"
        bordered: true
        radius: root.look.retro ? 0 : Style.cornerRadius
        foreground: root.look.foreground
        fontFamily: root.look.fontFamily
        fontSize: Style.font.bodySmall
        horizontalPadding: Style.space(10)
        verticalPadding: Style.space(5)
        text: "Cancel"
        onClicked: root.confirming = false
      }
    }
  }

  PickerSheet.InlineNameRow {
    id: newRow
    separated: true
    y: root.listY + root.listHeight + clearance
    width: parent.width
    host: root
    look: root.look
    editing: root.naming
    problem: root.problem
    isCursor: root.cursor === root.newIndex
    lineName: "symbolNewList"
    fieldName: "symbolListNameField"
    actionName: "symbolListMake"
    onTextChanged: root.problem = ""
    onTaken: root.startNaming()
    onSubmitted: function(name) { root.createRequested(name) }
    onCancelled: root.stopNaming()
  }

  MouseArea {
    objectName: "openingShield"
    anchors.fill: parent
    visible: opening.running
    acceptedButtons: Qt.AllButtons
  }
}
