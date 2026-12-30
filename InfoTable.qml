pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import "Format.js" as Format
import "Layout.js" as Layout

// The figures under the chart, two to a column (`Figures.figureColumns`):
// each name on the left and its figure on the right, over and under a
// hairline. It keeps its height with nothing to say, so the list below never
// moves. Switching stocks cross-fades on `arrival`, and figures arriving later
// from Yahoo fade in smoothly instead of blinking.
Item {
  id: root
  property var columns: []
  property string symbol: ""
  property bool scrubbing: false
  property real arrival: 1
  property bool seen: true
  property bool still: false
  property Look look
  // Room for one more column, as in a wide window.
  readonly property bool roomy: width >= Style.space(560)
  readonly property int gap: Style.space(roomy ? 32 : 24)
  FontMetrics { id: caption; font.family: root.look.fontFamily; font.pixelSize: Style.font.caption }
  FontMetrics { id: strong; font.family: root.look.fontFamily; font.pixelSize: Style.font.bodySmall; font.bold: true }
  readonly property int lineHeight: Math.ceil(strong.ascent) + Math.ceil(strong.descent)
  implicitHeight: Math.ceil(caption.height) + Style.space(4) + lineHeight

  // Settled snapshot updated after each binding flush, so a stock switch always
  // captures the outgoing symbol's columns regardless of property order.
  property string settledSymbol: ""
  property var settledColumns: []
  property var leavingColumns: []
  property bool syncQueued: false
  readonly property bool crossing: leavingColumns.length > 0 && arrival < 1
  readonly property bool animatesSlots: seen && !still && !scrubbing && symbol === settledSymbol
  readonly property bool animatesLayout: animatesSlots && !crossing

  function syncSettled() {
    syncQueued = false
    settledSymbol = symbol
    settledColumns = columns || []
  }
  function queueSync() {
    if (syncQueued) return
    syncQueued = true
    Qt.callLater(syncSettled)
  }
  function settle() {
    leavingColumns = []
    settledSymbol = symbol
    settledColumns = columns || []
  }

  Component.onCompleted: settle()
  onSymbolChanged: {
    if (symbol !== settledSymbol) {
      var canCross = seen && !still && !scrubbing && settledSymbol !== "" && symbol !== ""
        && settledColumns.length > 0 && Layout.duration(Style, Layout.SWITCH_MS) > 0
      leavingColumns = canCross ? settledColumns : []
    }
    queueSync()
  }
  onColumnsChanged: queueSync()
  onArrivalChanged: if (arrival >= 1 && (leavingColumns.length > 0 || symbol !== settledSymbol)) settle()
  onSeenChanged: if (!seen) Qt.callLater(function() { if (!root.seen && !root.still) root.settle() })
  Connections {
    target: Style
    ignoreUnknownSignals: true
    function onReduceMotionChanged() { if (Style.reduceMotion) root.settle() }
  }

  // Outgoing stock's figures dissolving out on the first half of `arrival`.
  ColumnGrid {
    anchors.fill: parent
    columns: root.leavingColumns
    animated: false
    visible: root.crossing && opacity > 0
    opacity: root.crossing ? Math.max(0, 1 - root.arrival * 1.6) : 0
  }

  // Active stock's figures dissolving in on `arrival`, with smooth slot fades
  // when once-a-day fundamentals arrive asynchronously.
  ColumnGrid {
    anchors.fill: parent
    columns: root.columns
    animated: root.animatesSlots
    animatedLayout: root.animatesLayout
    named: true
    opacity: root.crossing ? Math.max(0, Math.min(1, (root.arrival - 0.15) / 0.85)) : 1
  }

  component ColumnGrid: Item {
    id: grid
    property var columns: []
    property bool animated: false
    property bool animatedLayout: false
    property bool named: false
    readonly property real columnWidth: (width - root.gap * (columns.length - 1)) / Math.max(1, columns.length)

    // As many as a wide window has, kept as the figures change.
    Repeater {
      model: 4

      Item {
        id: column
        required property int index
        readonly property var pair: index < grid.columns.length ? grid.columns[index] : [null, null]
        readonly property bool shown: !!pair[0]
        objectName: grid.named ? "figureColumn" : ""
        visible: shown || topFigure.opacity > 0 || bottomFigure.opacity > 0 || rule.opacity > 0
        x: Math.round(index * (grid.columnWidth + root.gap))
        width: Math.round(grid.columnWidth)
        height: grid.height

        Behavior on x {
          enabled: grid.animatedLayout
          NumberAnimation { duration: Layout.duration(Style, 180); easing.type: Easing.OutCubic }
        }
        Behavior on width {
          enabled: grid.animatedLayout
          NumberAnimation { duration: Layout.duration(Style, 180); easing.type: Easing.OutCubic }
        }

        Figure { id: topFigure; figure: column.pair[0]; animated: grid.animated }
        Rectangle {
          id: rule
          y: Math.round((column.height - height) / 2)
          width: column.width
          height: 1
          color: Util.alpha(root.look.foreground, 0.1)
          opacity: column.shown ? 1 : 0
          visible: opacity > 0
          Behavior on opacity {
            enabled: grid.animated
            NumberAnimation { duration: Layout.duration(Style, 180); easing.type: Easing.OutCubic }
          }
        }
        Figure { id: bottomFigure; y: column.height - height; figure: column.pair[1]; animated: grid.animated }
      }
    }
  }

  component Figure: Item {
    id: item
    property var figure: null
    property bool animated: false
    // Keep the last figure drawn while fading out, never blanking mid-fade.
    property var shown: null
    onFigureChanged: if (figure) shown = figure
    Component.onCompleted: shown = figure
    opacity: figure ? 1 : 0
    visible: opacity > 0 && !!shown
    width: parent.width
    height: root.lineHeight

    Behavior on opacity {
      enabled: item.animated
      NumberAnimation { duration: Layout.duration(Style, 180); easing.type: Easing.OutCubic }
    }

    StonksText {
      id: name
      y: Math.ceil(strong.ascent) - baselineOffset
      text: item.shown ? item.shown.label : ""
      color: root.look.dim
      font: caption.font
    }
    // A long price in a narrow column shrinks, and is never cut.
    StonksText {
      anchors.right: parent.right
      y: Math.ceil(strong.ascent) - baselineOffset
      width: Math.max(0, parent.width - name.width - Style.space(5))
      horizontalAlignment: Text.AlignRight
      text: !item.shown ? "" : item.shown.tone ? Format.lookSigns(item.shown.value, root.look.retro) : item.shown.value
      color: item.shown && item.shown.tone ? root.look.toneColor(item.shown.tone) : root.look.foreground
      font: strong.font
      fontSizeMode: Text.HorizontalFit
      minimumPixelSize: Math.round(Style.font.bodySmall * 0.6)
    }
  }
}
