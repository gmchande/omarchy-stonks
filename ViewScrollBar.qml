import QtQuick
import QtQuick.Controls as Controls
import qs.Commons

// A view's scrollbar, shown while the view scrolls, its thumb at least 24 px
// long, so a long view's thumb is there to see and grab.
Controls.ScrollBar {
  id: bar
  required property Look look
  z: 10
  background: null
  contentItem: Rectangle {
    radius: bar.look.retro ? 0 : Style.cornerRadius
    color: bar.look.foreground
    opacity: bar.pressed ? 0.9 : bar.hovered ? 0.6 : 0.32
  }
  onParentChanged: {
    if (!parent) return
    anchors.right = parent.right
    anchors.top = parent.top
    anchors.bottom = parent.bottom
  }
  width: Style.space(8)
  padding: Style.space(2)
  hoverEnabled: true
  property bool scrolls: false
  policy: scrolls ? Controls.ScrollBar.AlwaysOn : Controls.ScrollBar.AlwaysOff
  visible: scrolls
  minimumSize: Math.min(1, Style.space(24) / Math.max(1, availableHeight))
}
