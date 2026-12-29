import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Layout.js" as Layout

// A box to tick, as Omarchy's own checkbox is drawn (`MultiSelect`): half the
// corner, and a tick that fills the box.
BorderSurface {
  id: box

  property Look look
  property bool ticked: false
  property bool moves: true

  width: Style.space(16)
  height: width
  radius: look.retro ? 0 : Math.max(2, Style.cornerRadius / 2)
  color: ticked ? Style.selectedFillFor(look.foreground, Commons.Color.accent) : "transparent"
  borderSpec: Border.controlSpec(ticked ? "selected" : "normal", look.foreground, Commons.Color.accent)

  StonksText {
    anchors.centerIn: parent
    property real check: box.ticked ? 1 : 0
    Behavior on check { enabled: box.moves; NumberAnimation { duration: Layout.duration(Style, 120); easing.type: Easing.OutCubic } }
    visible: check > 0
    opacity: check
    scale: box.look.retro ? 1 : 0.6 + 0.4 * check
    text: "✓"
    color: Style.selectedStateColor(box.look.foreground, Commons.Color.accent)
    font.family: box.look.fontFamily
    font.pixelSize: Math.round(box.height * 0.85)
    font.bold: true
  }
}
