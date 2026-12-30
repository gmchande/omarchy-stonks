pragma ComponentBehavior: Bound

import QtQuick
import Quickshell
import qs.Commons
import "Format.js" as Format

// The figures under the chart, two to a column (`Figures.figureColumns`):
// each name on the left and its figure on the right, over and under a
// hairline, or a dim "…" while it's on its way. It keeps its height with nothing to say, so the list below never
// moves.
Item {
  id: root
  property var columns: []
  property Look look
  // Room for one more column, as in a wide window.
  readonly property bool roomy: width >= Style.space(560)
  readonly property int gap: Style.space(roomy ? 32 : 24)
  readonly property real columnWidth: (width - gap * (columns.length - 1)) / Math.max(1, columns.length)
  FontMetrics { id: caption; font.family: root.look.fontFamily; font.pixelSize: Style.font.caption }
  FontMetrics { id: strong; font.family: root.look.fontFamily; font.pixelSize: Style.font.bodySmall; font.bold: true }
  readonly property var hostWindow: QsWindow.window
  readonly property real dpr: hostWindow && hostWindow.devicePixelRatio > 0 ? hostWindow.devicePixelRatio : 1
  readonly property real hairline: Math.max(1, Math.round(dpr)) / dpr
  readonly property int lineHeight: Math.ceil(strong.ascent) + Math.ceil(strong.descent)
  implicitHeight: Math.ceil(caption.height) + Style.space(4) + lineHeight

  // As many as a wide window has, kept as the figures change.
  Repeater {
    model: 4

    Item {
      id: column
      required property int index
      readonly property var pair: index < root.columns.length ? root.columns[index] : [null, null]
      objectName: "figureColumn"
      visible: !!pair[0]
      x: Math.round(index * (root.columnWidth + root.gap))
      width: Math.round(root.columnWidth)
      height: root.height

      Figure { figure: column.pair[0] }
      Rectangle {
        y: Math.round((column.height - height) / 2) + 1 / (32 * root.dpr)
        width: column.width
        height: root.hairline
        color: Util.alpha(root.look.foreground, 0.1)
      }
      Figure { y: column.height - height; figure: column.pair[1] }
    }
  }

  component Figure: Item {
    id: item
    property var figure: null
    visible: !!figure
    width: parent.width
    height: root.lineHeight

    StonksText {
      id: name
      y: Math.ceil(strong.ascent) - baselineOffset
      text: item.figure ? item.figure.label : ""
      color: root.look.dim
      font: caption.font
    }
    // A long price in a narrow column shrinks, and is never cut.
    StonksText {
      anchors.right: parent.right
      y: Math.ceil(strong.ascent) - baselineOffset
      width: Math.max(0, parent.width - name.width - Style.space(5))
      horizontalAlignment: Text.AlignRight
      text: !item.figure ? "" : item.figure.tone ? Format.lookSigns(item.figure.value, root.look.retro) : item.figure.value
      color: !item.figure || item.figure.waiting ? root.look.dim : item.figure.tone ? root.look.toneColor(item.figure.tone) : root.look.foreground
      font: strong.font
      fontSizeMode: Text.HorizontalFit
      minimumPixelSize: Math.round(Style.font.bodySmall * 0.6)
    }
  }
}
