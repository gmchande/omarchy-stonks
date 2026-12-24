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

  maximumLength: maxLength
  placeholderTextColor: dim
  selectByMouse: true

  background: Ui.BorderSurface {
    color: Style.controlFill(root.activeFocus, root.hovered || root.hasCursor, root.foreground, root.accent)
    borderSpec: Border.controlSpec(root.activeFocus ? "focus" : (root.hovered || root.hasCursor ? "hover-cursor" : "normal"), root.foreground, root.accent)
    radius: root.retro ? 0 : Style.cornerRadius
  }

  Component.onCompleted: {
    for (var i = 0; i < children.length; i++)
      if (children[i] && "textFormat" in children[i]) children[i].textFormat = Text.PlainText
  }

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
