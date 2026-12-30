import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Layout.js" as Layout

// A box to tick, following Omarchy's MultiSelect checkbox (BorderSurface) with
// optical ink centering (as in Omarchy 4.6's OpticalGlyph) so the checkmark
// sits dead-center across fonts, text sizes, and Omarchy 4.0.6+.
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

  // Measure at 100x so tightBoundingRect isn't quantized to whole pixels.
  TextMetrics {
    id: glyphMetrics
    font.family: tick.font.family
    font.pixelSize: tick.font.pixelSize * 100
    font.bold: true
    text: tick.text
  }

  StonksText {
    id: tick
    readonly property real inkX: glyphMetrics.tightBoundingRect.x / 100
    readonly property real inkY: glyphMetrics.tightBoundingRect.y / 100
    readonly property real inkW: glyphMetrics.tightBoundingRect.width / 100
    readonly property real inkH: glyphMetrics.tightBoundingRect.height / 100
    x: Math.round((box.width - inkW) / 2 - inkX)
    y: Math.round((box.height - inkH) / 2 - (baselineOffset + inkY))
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
