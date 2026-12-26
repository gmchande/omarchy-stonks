import QtQuick
import Quickshell.Io
import qs.Commons
import qs.Ui as Ui
import "Commands.js" as Commands

// Wraps Omarchy's Ui.TextField with Stonks' dim placeholder (never Qt.darker),
// PlainText placeholder protection against markup in list names, Retro square
// corners, single-line newline collapsing, a bounded character length, and
// off-thread bounded Wayland clipboard paste (2 s, maxLength bytes) so a slow
// or oversized clipboard provider never stalls the shell's GUI thread.
Ui.TextField {
  id: root

  property bool retro: false
  property color dim: foreground
  property int maxLength: 4096
  property string hintText: ""
  property bool plainReady: false

  maximumLength: maxLength
  placeholderText: plainReady ? hintText : ""
  placeholderTextColor: dim
  selectByMouse: true

  property bool pastePrimary: false
  property int pasteAsked: 0
  property int pasteCode: -1
  property int edits: 0
  property bool insertingPaste: false
  readonly property bool pasteBusy: pasting.running

  function noteEdit() {
    if (insertingPaste) return
    edits++
    if (pasting.running) pasting.running = false
  }

  function pasteFrom(primary) {
    if (pasting.running || !root.visible || root.readOnly || !root.enabled) return
    pastePrimary = !!primary
    pasteAsked = edits
    pasteCode = -1
    pasting.running = true
  }

  function setPlain(item) {
    if (!item) return
    if (item !== root && "textFormat" in item) item.textFormat = Text.PlainText
    var kids = item.children || []
    for (var i = 0; i < kids.length; i++) setPlain(kids[i])
  }

  background: Ui.BorderSurface {
    color: Style.controlFill(root.activeFocus, root.hovered || root.hasCursor, root.foreground, root.accent)
    borderSpec: Border.controlSpec(root.activeFocus ? "focus" : (root.hovered || root.hasCursor ? "hover-cursor" : "normal"), root.foreground, root.accent)
    radius: root.retro ? 0 : Style.cornerRadius
  }

  Component.onCompleted: {
    setPlain(root)
    plainReady = true
  }
  onChildrenChanged: setPlain(root)

  onTextChanged: {
    noteEdit()
    if (!/[\r\n\u2028\u2029]/.test(text)) return
    var clean = text.replace(/\r\n|[\r\n\u2028\u2029]/g, " ")
    var pos = Math.min(cursorPosition, clean.length)
    insertingPaste = true
    text = clean
    cursorPosition = pos
    insertingPaste = false
  }
  onCursorPositionChanged: noteEdit()
  onSelectionStartChanged: noteEdit()
  onSelectionEndChanged: noteEdit()
  onActiveFocusChanged: if (!activeFocus) noteEdit()
  onVisibleChanged: if (!visible) noteEdit()
  Component.onDestruction: if (pasting.running) pasting.running = false

  Keys.onPressed: function(event) {
    if (!event.accepted && event.matches(StandardKey.Paste)) {
      event.accepted = true
      if (!event.isAutoRepeat) root.pasteFrom(false)
      return
    }
    if (event.isAutoRepeat && (event.key === Qt.Key_Return || event.key === Qt.Key_Enter))
      event.accepted = true
  }

  // Intercept middle-click primary-selection paste and right-click native
  // context-menu paste while leaving left-click selection/cursor native.
  MouseArea {
    anchors.fill: parent
    acceptedButtons: Qt.MiddleButton | Qt.RightButton
    cursorShape: Qt.IBeamCursor
    onPressed: function(mouse) {
      root.forceActiveFocus(Qt.MouseFocusReason)
      if (mouse.button === Qt.MiddleButton && !root.readOnly && root.enabled) {
        root.deselect()
        root.cursorPosition = root.positionAt(mouse.x, root.height / 2)
      }
    }
    onReleased: function(mouse) {
      if (mouse.button === Qt.MiddleButton && containsMouse) root.pasteFrom(true)
    }
  }

  Process {
    id: pasting
    command: Commands.pastedText(root.pastePrimary, root.maxLength)
    stdout: StdioCollector { id: pastedOut }
    onExited: function(code) { root.pasteCode = code }
    onRunningChanged: {
      if (running || root.pasteAsked !== root.edits || !root.visible || root.readOnly || !root.enabled) return
      var inserted = Commands.readPastedText(root.pasteCode, pastedOut.data.byteLength, pastedOut.text, root.maxLength)
      if (inserted === null || inserted === "") return
      root.insertingPaste = true
      if (root.selectionStart !== root.selectionEnd) root.remove(root.selectionStart, root.selectionEnd)
      var room = Math.max(0, root.maxLength - root.length)
      if (room > 0) root.insert(root.cursorPosition, inserted.slice(0, room))
      root.insertingPaste = false
    }
  }
}
