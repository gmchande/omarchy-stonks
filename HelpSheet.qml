pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Controls as Controls
import qs.Commons
import qs.Ui

// The heading stays in reach even on a small screen.
OverRows {
  id: root
  fades: true
  keysTo: null
  onOpened: scroll.contentY = 0
  // KeySheet.sheet: { groups }.
  property var sheet: ({ groups: [] })
  property Look look
  property string version: ""
  signal closeRequested()

  readonly property var groups: sheet.groups
  readonly property int split: {
    var lines = function(group) { return group.rows.length + 1 }
    var total = 0
    for (var i = 0; i < groups.length; i++) total += lines(groups[i])
    var taken = 0
    for (var j = 0; j < groups.length; j++) {
      if (taken + lines(groups[j]) / 2 > total / 2) return Math.max(1, j)
      taken += lines(groups[j])
    }
    return groups.length
  }
  readonly property bool twoColumns: width >= Style.space(420)
  readonly property int columnWidth: twoColumns ? Math.floor((width - columns.spacing) / 2) : width
  readonly property int contentHeight: title.height + scroll.contentHeight
  // Both columns leave room for the longest shortcut.
  readonly property int keyWidth: {
    var font = keyMetrics.font
    var widest = 0
    for (var g = 0; g < groups.length; g++)
      for (var r = 0; r < groups[g].rows.length; r++) widest = Math.max(widest, Math.ceil(keyMetrics.advanceWidth(groups[g].rows[r].key)))
    return widest
  }
  FontMetrics { id: keyMetrics; font.family: root.look.fontFamily; font.pixelSize: Style.font.caption; font.bold: true }

  Rectangle {
    anchors.fill: parent
    color: root.look.ground
    visible: !root.open
  }
  PageHeading {
    id: title
    width: parent.width
    look: root.look
    title: "Keyboard shortcuts"
    action: "Close"
    onDismissed: root.closeRequested()
  }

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

        Text {
          width: group.keyWidth
          textFormat: Text.PlainText
          text: helpRow.modelData.key
          color: root.look.foreground
          font.family: root.look.fontFamily
          font.pixelSize: Style.font.caption
          font.bold: true
        }
        Text {
          width: parent.width - group.keyWidth - parent.spacing - Style.space(8)
          textFormat: Text.PlainText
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
    anchors.top: title.bottom
    anchors.bottom: parent.bottom
    width: parent.width
    contentWidth: width
    contentHeight: sheetColumn.implicitHeight
    clip: true
    boundsBehavior: Flickable.StopAtBounds
    interactive: contentHeight > height
    Controls.ScrollBar.vertical: ViewScrollBar { look: root.look; scrolls: scroll.interactive }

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
      Text {
        objectName: "helpCredit"
        width: parent.width
        textFormat: Text.PlainText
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
