import QtQuick
import qs.Commons
import qs.Ui
// One line of a menu: the cursor's fill and outline, as the shell's rows
// wear them (CursorSurface), what the line says drawn over them, and a
// click anywhere on it.
Item {
  id: line

  property Look look
  property bool isCursor: false
  // A line that can't be taken now takes no click.
  property bool takes: true

  signal taken()

  CursorSurface {
    anchors.fill: parent
    radius: line.look.retro ? 0 : Style.cornerRadius
    foreground: line.look.foreground
    hasCursor: line.isCursor
  }

  MouseArea {
    anchors.fill: parent
    enabled: line.takes
    hoverEnabled: true
    cursorShape: Qt.PointingHandCursor
    onClicked: line.taken()
  }
}
