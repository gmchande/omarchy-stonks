pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Ui

// Bordered action button styled by `Look` (Retro square corners, theme ink,
// and standard padding defaults), wrapping Omarchy's `Ui.Button`.
Button {
  required property Look look
  bordered: true
  radius: look.retro ? 0 : Style.cornerRadius
  foreground: look.foreground
  fontFamily: look.fontFamily
  fontSize: Style.font.bodySmall
  horizontalPadding: Style.space(10)
  verticalPadding: Style.space(5)
}
