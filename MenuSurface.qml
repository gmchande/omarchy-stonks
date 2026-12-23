import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// A solid ground behind the border keeps even translucent edges opaque.
BorderSurface {
  property Look look
  anchors.fill: parent
  color: Util.alpha(look.ground, 1)
  radius: look.retro ? 0 : Style.cornerRadius
  BorderSurface {
    anchors.fill: parent
    radius: parent.radius
    color: "transparent"
    borderSpec: Border.controlSpec("normal", parent.look.foreground, Commons.Color.accent)
  }
}
