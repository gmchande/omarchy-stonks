pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Controls as Controls
import qs.Commons
import qs.Ui

// Keyboard shortcuts sheet over PickerSheet, with shared StonksScrollBar and
// WheelHandler support.
PickerSheet {
  id: helpSheet

  keysTo: null
  headingTitle: "Keyboard shortcuts"
  headingAction: "Close"
  onHeadingDismissed: closeRequested()
  onOpened: scroll.contentY = 0

  property string pluginName: "Stonks"
  property string version: ""
  signal closeRequested()

  readonly property var groups: [
    { title: "Watchlist", rows: [
      { key: "↑ ↓ j k", does: "Move the selection" },
      { key: "PgUp PgDn", does: "Move a screenful" },
      { key: "Home End", does: "First or last row" },
      { key: "Enter", does: "Show the row's chart" },
      { key: "Ctrl+↑ ↓", does: "Move a row or watchlist" },
      { key: "p", does: "Pin to bar or unpin" },
      { key: "a /", does: "Find or add a symbol" },
      { key: "Del ⌫ x", does: "Remove the row" },
      { key: "Ctrl+Z", does: "Undo a removal" },
      { key: "r", does: "Refresh the prices" }
    ]},
    { title: "Chart", rows: [
      { key: "← →", does: "Move along the chart" },
      { key: "[ ]", does: "Change the range" },
      { key: "s", does: "Switch chart style" }
    ]},
    { title: "Menus", rows: [
      { key: "w", does: "Open your watchlists" },
      { key: "o", does: "Open Sort" },
      { key: "u", does: "Switch % and ±" },
      { key: "m", does: "Open More" },
      { key: "Esc", does: "Close" }
    ]}
  ]
  readonly property int split: 1
  readonly property bool twoColumns: width >= Style.space(420)
  readonly property int columnWidth: twoColumns ? Math.floor((width - columns.spacing) / 2) : width
  readonly property int contentHeight: headingHeight + scroll.contentHeight
  readonly property int keyWidth: {
    var font = keyMetrics.font
    var widest = 0
    for (var g = 0; g < groups.length; g++)
      for (var r = 0; r < groups[g].rows.length; r++) widest = Math.max(widest, Math.ceil(keyMetrics.advanceWidth(groups[g].rows[r].key)))
    return widest
  }
  FontMetrics { id: keyMetrics; font.family: helpSheet.look.fontFamily; font.pixelSize: Style.font.caption; font.bold: true }

  Flickable {
    id: scroll
    y: helpSheet.headingHeight
    width: parent.width
    height: Math.max(0, helpSheet.height - helpSheet.headingHeight)
    contentWidth: width
    contentHeight: sheetColumn.implicitHeight
    clip: true
    boundsBehavior: Flickable.StopAtBounds
    interactive: contentHeight > height

    WheelHandler {
      enabled: scroll.interactive
      acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
      onWheel: function(event) {
        var by = event.phase === Qt.NoScrollPhase ? -event.angleDelta.y / 120 * Style.space(60)
          : -event.pixelDelta.y * helpSheet.touchpadFactor
        if (by === 0) { event.accepted = false; return }
        scroll.contentY = Math.max(0, Math.min(Math.max(0, scroll.contentHeight - scroll.height), scroll.contentY + by))
        event.accepted = true
      }
    }

    Controls.ScrollBar.vertical: StonksScrollBar {
      look: helpSheet.look
      scrolls: scroll.interactive
    }

    Column {
      id: sheetColumn
      width: parent.width
      spacing: Style.space(20)
      Row {
        id: columns
        spacing: Style.space(20)
        Repeater {
          model: helpSheet.twoColumns ? [helpSheet.groups.slice(0, helpSheet.split), helpSheet.groups.slice(helpSheet.split)] : [helpSheet.groups]
          Column {
            id: side
            required property var modelData
            width: helpSheet.columnWidth
            spacing: Style.space(24)
            Repeater {
              model: side.modelData
              delegate: HelpGroup { look: helpSheet.look; width: helpSheet.columnWidth; keyWidth: helpSheet.keyWidth }
            }
          }
        }
      }
      PanelSeparator { foreground: helpSheet.look.foreground }
      StonksText {
        objectName: "helpCredit"
        width: parent.width
        text: (helpSheet.version ? (helpSheet.pluginName || "Stonks") + " " + helpSheet.version + "\n" : "") + "Prices from Yahoo · Overnight from Robinhood"
        color: helpSheet.look.dim
        font.family: helpSheet.look.fontFamily
        font.pixelSize: Style.font.caption
        lineHeight: 1.5
        wrapMode: Text.WordWrap
      }
    }
  }

  component HelpGroup: Column {
    id: helpGroup
    required property var modelData
    property Look look
    property int keyWidth: 0
    spacing: Style.space(12)

    PanelSectionHeader {
      text: helpGroup.modelData.title.toUpperCase()
      color: helpGroup.look.dim
      foreground: helpGroup.look.foreground
      fontFamily: helpGroup.look.fontFamily
    }

    Repeater {
      model: helpGroup.modelData.rows

      Row {
        id: helpRow
        required property var modelData
        width: helpGroup.width
        spacing: Style.space(10)

        StonksText {
          width: helpGroup.keyWidth
          text: helpRow.modelData.key
          color: helpGroup.look.foreground
          font.family: helpGroup.look.fontFamily
          font.pixelSize: Style.font.caption
          font.bold: true
        }
        StonksText {
          width: parent.width - helpGroup.keyWidth - parent.spacing - Style.space(8)
          text: helpRow.modelData.does
          color: helpGroup.look.dim
          font.family: helpGroup.look.fontFamily
          font.pixelSize: Style.font.caption
          wrapMode: Text.WordWrap
        }
      }
    }
  }
}
