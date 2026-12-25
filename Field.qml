import QtQuick
import qs.Commons
import qs.Ui as Ui

// Wraps Omarchy's Ui.TextField with Stonks' dim placeholder (never Qt.darker),
// PlainText placeholder protection against markup in list names, Retro square
// corners, single-line newline collapsing, and a bounded character length.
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
    if (!/[\r\n\u2028\u2029]/.test(text)) return
    var clean = text.replace(/\r\n|[\r\n\u2028\u2029]/g, " ")
    var pos = Math.min(cursorPosition, clean.length)
    text = clean
    cursorPosition = pos
  }

  Keys.onPressed: function(event) {
    if (event.isAutoRepeat && (event.key === Qt.Key_Return || event.key === Qt.Key_Enter || event.matches(StandardKey.Paste)))
      event.accepted = true
  }
}
