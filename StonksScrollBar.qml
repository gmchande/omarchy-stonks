pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Controls as Controls
import qs.Commons
import "Layout.js" as Layout

// Right-anchored vertical scrollbar shared across Watchlist, PickerSheet, and
// HelpSheet (Omarchy 4.0.6+ safe). It shows while its list moves, for a
// moment after, and under the pointer, and is gone at rest, as the bars of
// Omarchy's own lists are: none lies over the rows or their borders.
Controls.ScrollBar {
  id: bar

  required property Look look
  property bool scrolls: false
  // The list has just moved. A wheel, a key and a glide set where the list
  // is themselves, which `active` doesn't count as moving.
  property bool moved: false
  onPositionChanged: if (scrolls && visible) { moved = true; atRest.restart() }
  onScrollsChanged: if (!scrolls) { atRest.stop(); moved = false }
  Timer { id: atRest; interval: 700; onTriggered: bar.moved = false }

  z: 10
  background: null
  contentItem: Rectangle {
    radius: bar.look.retro ? 0 : Style.cornerRadius
    color: bar.look.foreground
    opacity: bar.pressed ? 0.9 : bar.hovered ? 0.6 : bar.active || bar.moved ? 0.32 : 0
    Behavior on opacity {
      NumberAnimation { duration: Layout.duration(Style, 160); easing.type: Easing.OutCubic }
    }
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
  policy: scrolls ? Controls.ScrollBar.AsNeeded : Controls.ScrollBar.AlwaysOff
  visible: scrolls
  minimumSize: Math.min(1, Style.space(24) / Math.max(1, availableHeight))
}
