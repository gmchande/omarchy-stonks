import QtQuick
import qs.Commons
import qs.Ui

// Pinned below the lists so a new name and its validation stay together.
InlineNameRow {
  id: root
  readonly property int clearance: Style.space(16) + 1
  prompt: "+  New list…"
  placeholder: "List name"
  lineHeight: Style.space(34)
  textX: Style.space(10)
  PanelSeparator {
    y: -Style.space(8) - 1
    foreground: root.look.foreground
  }
}
