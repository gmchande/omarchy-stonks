pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Controls as Controls
import qs.Commons
import qs.Ui

// Keyboard shortcuts sheet over PickerSheet, with the 15-row shortcut map
// folded inline (replacing KeySheet.js and PageHeading.qml).
PickerSheet {
  id: root
  fades: true
  keysTo: null
  headingTitle: "Keyboard shortcuts"
  headingAction: "Close"
  onHeadingDismissed: closeRequested()
  onOpened: scroll.contentY = 0

  property string version: ""
  signal closeRequested()

  readonly property var groups: [
    { title: "Watchlist", rows: [
      { key: "↑ ↓", does: "Move the selection" },
      { key: "PgUp PgDn", does: "Move a screenful" },
      { key: "Home End", does: "First or last row" },
      { key: "Enter", does: "Show the row's chart" },
      { key: "p", does: "Pin to bar or unpin" },
      { key: "a /", does: "Find or add a symbol" },
      { key: "Del ⌫", does: "Remove the row" },
      { key: "Ctrl+Z", does: "Undo a removal" },
      { key: "r", does: "Refresh the prices" }
    ]},
    { title: "Chart", rows: [
      { key: "← →", does: "Move along the chart" },
      { key: "[ ]", does: "Change the range" },
      { key: "s", does: "Switch chart style" }
    ]},
    { title: "Lists", rows: [
      { key: "w", does: "Open the list menu" },
      { key: "o", does: "Open Sort" },
      { key: "u", does: "Switch % and ±" }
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
  FontMetrics { id: keyMetrics; font.family: root.look.fontFamily; font.pixelSize: Style.font.caption; font.bold: true }

  component Group: Column {
    id: group
    required property var modelData
    property int keyWidth: 0
    spacing: Style.space(12)

    PanelSectionHeader {
      text: group.modelData.title.toUpperCase()
      color: root.look.dim
      foreground: root.look.foreground
      fontFamily: root.look.fontFamily
    }

    Repeater {
      model: group.modelData.rows

      Row {
        id: helpRow
        required property var modelData
        width: group.width
        spacing: Style.space(10)

        StonksText {
          width: group.keyWidth
          text: helpRow.modelData.key
          color: root.look.foreground
          font.family: root.look.fontFamily
          font.pixelSize: Style.font.caption
          font.bold: true
        }
        StonksText {
          width: parent.width - group.keyWidth - parent.spacing - Style.space(8)
          text: helpRow.modelData.does
          color: root.look.dim
          font.family: root.look.fontFamily
          font.pixelSize: Style.font.caption
          wrapMode: Text.WordWrap
        }
      }
    }
  }

  Flickable {
    id: scroll
    y: root.headingHeight
    width: parent.width
    height: Math.max(0, root.height - root.headingHeight)
    contentWidth: width
    contentHeight: sheetColumn.implicitHeight
    clip: true
    boundsBehavior: Flickable.StopAtBounds
    interactive: contentHeight > height
    Controls.ScrollBar.vertical: Controls.ScrollBar {
      id: helpBar
      z: 10
      background: null
      contentItem: Rectangle {
        radius: root.look.retro ? 0 : Style.cornerRadius
        color: root.look.foreground
        opacity: helpBar.pressed ? 0.9 : helpBar.hovered ? 0.6 : 0.32
      }
      onParentChanged: { if (parent) { anchors.right = parent.right; anchors.top = parent.top; anchors.bottom = parent.bottom } }
      width: Style.space(8)
      padding: Style.space(2)
      hoverEnabled: true
      policy: scroll.interactive ? Controls.ScrollBar.AlwaysOn : Controls.ScrollBar.AlwaysOff
      visible: scroll.interactive
      minimumSize: Math.min(1, Style.space(24) / Math.max(1, availableHeight))
    }

    Column {
      id: sheetColumn
      width: parent.width
      spacing: Style.space(20)
      Row {
        id: columns
        spacing: Style.space(20)
        Repeater {
          model: root.twoColumns ? [root.groups.slice(0, root.split), root.groups.slice(root.split)] : [root.groups]
          Column {
            id: side
            required property var modelData
            width: root.columnWidth
            spacing: Style.space(24)
            Repeater {
              model: side.modelData
              delegate: Group { width: root.columnWidth; keyWidth: root.keyWidth }
            }
          }
        }
      }
      PanelSeparator { foreground: root.look.foreground }
      StonksText {
        objectName: "helpCredit"
        width: parent.width
        text: (root.version ? "Stonks " + root.version + "\n" : "") + "Prices from Yahoo · Overnight from Robinhood"
        color: root.look.dim
        font.family: root.look.fontFamily
        font.pixelSize: Style.font.caption
        lineHeight: 1.5
        wrapMode: Text.WordWrap
      }
    }
  }
}
