pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Controls as Controls
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Motion.js" as Motion
import "Rows.js" as Rows

// A symbol's lists: a tick box for each list, All
// first, and New list…, which makes a list holding the symbol.
OverRows {
  id: root
  fades: true

  property var choices: []
  property string symbol: ""
  property string symbolName: ""
  property Look look
  // Said in the title's place for a moment: why a tick did nothing.
  property string note: ""

  property int cursor: 0
  property bool naming: false
  property bool confirming: false
  // Why the typed name can't be made, said under it.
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
  function rowSize() { return { pitch: itemHeight, height: itemHeight } }
  readonly property int inset: Style.space(10)
  readonly property int extra: confirming ? Math.max(0, confirmBox.implicitHeight - itemHeight) : 0
  readonly property int contentHeight: title.height + choices.length * itemHeight + extra + newRow.clearance + newRow.height

  signal toggled(string name, bool member)
  signal createRequested(string name)
  signal dismissed()

  // While a name is typed, the field keeps the keys.
  keysTo: naming ? null : root

  function member(index) {
    return !!choices[index] && choices[index].symbols.indexOf(symbol) >= 0
  }

  onOpened: {
    reset()
    pointer.rest()
    opening.restart()
  }
  onClosed: {
    newRow.release()
    scrollGlide.stop()
    scroll.cancelFlick()
  }
  onSettled: scrollGlide.stop()
  onStillChanged: if (still && scrollGlide.running) scrollGlide.pause()
  onSeenChanged: if (!seen) Qt.callLater(function() { if (!root.seen && !root.still) scrollGlide.stop() })
  Connections {
    target: Style
    ignoreUnknownSignals: true
    function onReduceMotionChanged() { if (Style.reduceMotion) scrollGlide.stop() }
  }

  function reset() {
    stopNaming()
    confirming = false
    cursor = choices.length > 1 ? 1 : newIndex
    scrollGlide.stop()
    scroll.contentY = 0
  }

  function pointAt(x, y) {
    if (naming || confirming) return
    var at = scroll.mapFromItem(null, x, y)
    // The scrollbar's gutter beside the rows is no row's.
    if (at.x < 0 || at.x >= column.width - listsBar.width || listsBar.pressed || at.y < 0 || at.y >= scroll.height) return
    var index = Math.floor((at.y + scroll.contentY) / itemHeight)
    if (index < newIndex) cursor = index
  }

  // The view opens under the pointer that Ctrl-clicked to open it.
  Timer {
    id: opening
    interval: Application.styleHints.mouseDoubleClickInterval
  }

  Timer {
    id: justAsked
    interval: Application.styleHints.mouseDoubleClickInterval
  }

  function toggle(index) {
    if (index === newIndex) { confirming = false; return startNaming() }
    if (index < 0 || index >= choices.length) return
    if (naming) stopNaming()
    cursor = index
    showCursor()
    if (index === 0 && choices[0].name === "" && member(0) && heldCount > 1 && choices[0].symbols.length > 1) {
      scrollGlide.stop()
      scroll.contentY = 0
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

  // Back to the line, the field emptied. After a make, the cursor stays on
  // the place the new list takes, ticked.
  function stopNaming() {
    naming = false
    problem = ""
    newRow.text = ""
    newRow.release()
  }

  function moveCursor(delta) {
    confirming = false
    cursor = Math.max(0, Math.min(newIndex, cursor + delta))
    showCursor()
  }

  function scrollTo(to) {
    scroll.cancelFlick()
    if (!active || !seen || still || Motion.duration(Style, 160) <= 0 || Math.abs(to - scroll.contentY) < 0.5) {
      scrollGlide.stop()
      scroll.contentY = to
      return
    }
    scrollGlide.to = to
    scrollGlide.restart()
  }

  function showCursor() {
    var base = scrollGlide.running ? scrollGlide.to : scroll.contentY
    if (cursor < newIndex) scrollTo(Rows.topShowing(cursor, rowSize(), base, scroll.height))
  }

  NumberAnimation { id: scrollGlide; target: scroll; property: "contentY"; duration: Motion.duration(Style, 160); easing.type: Easing.OutCubic }

  // After a scroll by hand: the nearest list wholly in sight, or in a view
  // too short for one, the list across its middle.
  function keepCursorInSight() {
    if (naming) return
    cursor = Rows.cursorKeptInSight(cursor, newIndex, rowSize(), scroll.contentY, scroll.height)
  }

  function pressKey(event) {
    event.accepted = true
    // While naming, the field has the keys; what it lets past goes nowhere.
    if (root.naming) return
    var repeat = !!event.isAutoRepeat
    if (event.key === Qt.Key_Escape) {
      if (!repeat) {
        if (root.confirming) root.confirming = false
        else root.dismissed()
      }
    }
    else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) {
      if (!repeat) {
        if (root.confirming) root.confirmRemove()
        else root.toggle(root.cursor)
      }
    }
    else if (event.key === Qt.Key_Down) root.moveCursor(1)
    else if (event.key === Qt.Key_Up) root.moveCursor(-1)
  }
  Keys.onPressed: function(event) { root.pressKey(event) }

  // Opaque ground while fading out over the rows underneath.
  Rectangle {
    z: -1
    anchors.fill: parent
    color: root.look.ground
    visible: !root.open
  }

  RowPointer {
    id: pointer
    // Through the close fade, the pointer moves no cursor.
    onMoved: function(x, y) { if (root.active) root.pointAt(x, y) }
  }

  PageHeading {
    id: title
    width: parent.width
    look: root.look
    title: "Choose lists for " + root.symbol
    subtitle: root.note || root.symbolName
    onDismissed: root.dismissed()
  }

  Flickable {
    id: scroll
    anchors.top: title.bottom
    height: Math.min(contentHeight, Math.max(0, root.height - title.height - newRow.height - newRow.clearance))
    width: parent.width
    contentWidth: width
    contentHeight: column.implicitHeight
    clip: true
    boundsBehavior: Flickable.StopAtBounds
    // Held still while naming or confirming, so the active row stays in sight.
    interactive: contentHeight > height && !root.naming && !root.confirming
    // `moving` stays false for a key's scroll.
    onMovementStarted: scrollGlide.stop()
    onContentYChanged: {
      if (scrollGlide.running && Math.abs(contentY - scrollGlide.to) < 0.5) {
        scrollGlide.stop()
        contentY = scrollGlide.to
        return
      }
      if (!root.active || !(moving || listsBar.pressed)) return
      if (moving && pointer.hovered) root.pointAt(pointer.scenePosition.x, pointer.scenePosition.y)
      root.keepCursorInSight()
    }
    Controls.ScrollBar.vertical: ViewScrollBar {
      look: root.look
      id: listsBar
      scrolls: scroll.interactive
      onPressedChanged: if (pressed) scrollGlide.stop()
    }

    Column {
      id: column
      width: scroll.width

      Repeater {
        // By count: a change to the lists rebinds the rows, not rebuilds them.
        model: root.choices.length

        Item {
          id: entry
          objectName: "symbolListRow"
          required property int index
          readonly property var choice: root.choices[index]
          readonly property bool ticked: choice.symbols.indexOf(root.symbol) >= 0
          readonly property bool asking: index === 0 && root.confirming
          width: column.width
          height: asking ? Math.max(root.itemHeight, confirmBox.implicitHeight) : root.itemHeight

          Rectangle {
            anchors.fill: parent
            visible: !entry.asking
            radius: root.look.retro ? 0 : Style.cornerRadius
            color: rowMouse.pressed ? Style.pressedFillFor(root.look.foreground, Commons.Color.accent)
              : entry.index === root.cursor ? Style.hoverFillFor(root.look.foreground, Commons.Color.accent) : "transparent"
            border.width: entry.index === root.cursor ? Style.hoverBorderWidth : 0
            border.color: Style.hoverBorderFor(root.look.foreground, Commons.Color.accent)
            Behavior on color { ColorAnimation { duration: Motion.duration(Style, 60) } }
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
              function snap() {
                checkAnim.stop()
                forSymbol = root.symbol
                check = entry.ticked ? 1 : 0
              }
              Connections {
                target: entry
                function onTickedChanged() {
                  var target = entry.ticked ? 1 : 0
                  if (checkMark.forSymbol !== root.symbol || !root.active || !root.seen || root.still || Motion.duration(Style, 120) <= 0) {
                    checkMark.snap()
                    return
                  }
                  checkAnim.to = target
                  checkAnim.restart()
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
              NumberAnimation {
                id: checkAnim
                target: checkMark
                property: "check"
                duration: Motion.duration(Style, 120)
                easing.type: root.look.retro ? Easing.Linear : Easing.OutCubic
              }
              onCheckChanged: {
                if (!checkAnim.running) return
                if (checkAnim.to >= 1 && check > 0.99) { checkAnim.stop(); check = 1 }
                else if (checkAnim.to <= 0 && check < 0.01) { checkAnim.stop(); check = 0 }
              }
            }
          }

          Text {
            visible: !entry.asking
            anchors.left: box.right
            anchors.leftMargin: Style.space(10)
            anchors.right: (entry.choice.name === "" ? hint : count).left
            anchors.rightMargin: Style.space(16)
            anchors.verticalCenter: parent.verticalCenter
            textFormat: Text.PlainText
            text: entry.choice.label
            color: root.look.foreground
            font.family: root.look.fontFamily
            font.pixelSize: Style.font.bodySmall
            elide: Text.ElideRight
          }

          Text {
            id: hint
            visible: !entry.asking && entry.choice.name === ""
            anchors.right: count.left
            anchors.rightMargin: Style.space(16)
            anchors.verticalCenter: parent.verticalCenter
            textFormat: Text.PlainText
            text: "Uncheck to remove everywhere"
            color: root.look.dim
            font.family: root.look.fontFamily
            font.pixelSize: Style.font.caption

          }

          Text {
            id: count
            visible: !entry.asking
            anchors.right: parent.right
            anchors.rightMargin: root.inset
            anchors.verticalCenter: parent.verticalCenter
            textFormat: Text.PlainText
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
      }

    }

    CursorSurface {
      id: confirmBox
      objectName: "symbolRemoveConfirm"
      visible: root.confirming
      hasCursor: true
      foreground: root.look.foreground
      radius: root.look.retro ? 0 : Style.cornerRadius
      y: 0
      width: scroll.width
      implicitHeight: Math.max(root.itemHeight, confirmDetails.implicitHeight + Style.space(16))
      Column {
        id: confirmDetails
        x: root.inset
        anchors.verticalCenter: parent.verticalCenter
        width: confirmActions.x - x - root.inset
        spacing: Style.space(4)
        Text {
          width: parent.width
          textFormat: Text.PlainText
          text: "Remove " + root.symbol + "?"
          wrapMode: Text.Wrap
          color: root.look.foreground
          font.family: root.look.fontFamily
          font.pixelSize: Style.font.body
          font.bold: true
        }
        Text {
          width: parent.width
          textFormat: Text.PlainText
          text: "Removes it from all " + root.heldCount + " lists."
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
        ListAction {
          objectName: "symbolRemoveOk"
          look: root.look
          text: "Remove"
          enterTakes: true
          enabled: !justAsked.running
          onActivated: root.confirmRemove()
        }
        ListAction {
          objectName: "symbolRemoveCancel"
          look: root.look
          text: "Cancel"
          onActivated: root.confirming = false
        }
      }
    }
  }

  NewList {
    id: newRow
    y: scroll.y + scroll.height + clearance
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

  // Takes the click after the Ctrl-click; with no hoverEnabled, hover passes.
  MouseArea {
    objectName: "openingShield"
    anchors.fill: parent
    visible: opening.running
    acceptedButtons: Qt.AllButtons
  }
}
