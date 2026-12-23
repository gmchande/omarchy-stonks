pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "KeyText.js" as KeyText
import "Motion.js" as Motion

OverRows {
  id: root
  property Look look
  property var windowHost
  property var barPill
  property bool soundsOn
  property string symbol
  property var quote
  property var day
  property var newest
  property var calendars
  property string changeMode
  property int room
  property int previewTop
  signal styleRequested(string style)
  signal soundsRequested()
  signal helpRequested()
  signal dismissed()

  readonly property int inset: Style.space(4)
  readonly property int pad: Style.space(10)
  readonly property var actions: [windowLine, chartLine, soundLine, barLine, keysLine].filter(function(line) { return line.visible })
  readonly property var names: ({ sparkline: "Sparkline", full: "Sparkline & price", arrow: "Arrow",
    text: "Price", icon: "Icon", stacked: "Symbol & change" })
  property int cursor: 0
  property bool choosingBar: false
  width: Style.space(232)
  height: contents.implicitHeight + 2 * inset

  Keys.onPressed: function(event) {
    var k = event.key
    var t = KeyText.typed(event)
    var step = k === Qt.Key_Up || t === "k" ? -1 : k === Qt.Key_Down || t === "j" ? 1 : 0
    var left = k === Qt.Key_Left || t === "h"
    var right = k === Qt.Key_Right || t === "l"
    var take = k === Qt.Key_Return || k === Qt.Key_Enter || k === Qt.Key_Space
    event.accepted = true
    if (event.isAutoRepeat && !step) return
    if (t === "m") root.dismissed()
    else if (choosingBar) {
      if (step) (flyout.item as BarLookMenu).move(step)
      else if (take) (flyout.item as BarLookMenu).choose()
      else if (k === Qt.Key_Escape || left || right) choosingBar = false
    } else if (k === Qt.Key_Escape) root.dismissed()
    else if (step) cursor = Math.max(0, Math.min(actions.length - 1, cursor + step))
    else if (take) actions[cursor].taken()
    else if (actions[cursor] === barLine && (left || right)) choosingBar = true
    else if (actions[cursor] === chartLine && (left || right)) root.styleRequested(left ? "smooth" : "retro")
  }

  component Line: MenuLine {
    id: line
    required property string label
    width: contents.width
    height: Style.space(28)
    look: root.look
    isCursor: root.actions[root.cursor] === line
    HoverHandler {
      onHoveredChanged: if (hovered) {
        root.cursor = root.actions.indexOf(line)
        if (line !== barLine) root.choosingBar = false
      }
    }
    Text {
      x: root.pad
      anchors.verticalCenter: parent.verticalCenter
      text: line.label
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.body
      color: root.look.foreground
    }
  }
  component Detail: Text {
    anchors.right: parent.right
    anchors.rightMargin: root.pad
    anchors.verticalCenter: parent.verticalCenter
    font.family: root.look.fontFamily
    font.pixelSize: Style.font.caption
    color: root.look.dim
  }

  MenuSurface { look: root.look }
  Column {
    id: contents
    x: root.inset
    y: root.inset
    width: parent.width - 2 * root.inset
    spacing: root.inset
    Line {
      id: windowLine
      objectName: "openWindow"
      visible: !!root.windowHost
      label: "Open in a window"
      onTaken: {
        var host = root.windowHost
        root.dismissed()
        host.open("{}")
      }
    }
    PanelSeparator { visible: windowLine.visible; foreground: root.look.foreground }
    Line {
      id: chartLine
      objectName: "chartStyle"
      label: "Chart style"
      onTaken: root.styleRequested(root.look.retro ? "smooth" : "retro")
      Row {
        anchors.right: parent.right
        anchors.rightMargin: root.pad
        anchors.verticalCenter: parent.verticalCenter
        Repeater {
          model: ["Smooth", "Retro"]
          Rectangle {
            id: option
            required property string modelData
            required property int index
            readonly property bool selected: root.look.retro === (index === 1)
            objectName: "style-" + modelData
            width: Style.space(52)
            height: Style.space(21)
            radius: root.look.retro ? 0 : Style.cornerRadius
            color: selected ? Style.selectedFillFor(root.look.foreground, Commons.Color.accent) : "transparent"
            Text {
              anchors.centerIn: parent
              text: option.modelData
              color: option.selected || styleMouse.containsMouse ? root.look.foreground : root.look.dim
              font.family: root.look.fontFamily
              font.pixelSize: Style.font.caption
              font.bold: option.selected
            }
            MouseArea {
              id: styleMouse
              anchors.fill: parent
              hoverEnabled: true
              cursorShape: Qt.PointingHandCursor
              onClicked: root.styleRequested(option.modelData.toLowerCase())
            }
          }
        }
      }
    }
    Line {
      id: soundLine
      objectName: "soundToggle"
      label: "Sounds"
      onTaken: root.soundsRequested()
      Rectangle {
        anchors.right: parent.right
        anchors.rightMargin: root.pad
        anchors.verticalCenter: parent.verticalCenter
        width: Style.space(28)
        height: Style.space(14)
        radius: height / 2
        color: root.soundsOn ? Commons.Color.accent : Style.selectedFillFor(root.look.foreground, Commons.Color.accent)
        Rectangle {
          y: Style.space(2)
          x: root.soundsOn ? parent.width - width - y : y
          width: parent.height - 2 * y
          height: width
          radius: width / 2
          color: root.soundsOn ? root.look.ground : root.look.dim
          Behavior on x { NumberAnimation { duration: Motion.duration(Style, 120); easing.type: Easing.OutCubic } }
        }
      }
    }
    Line {
      id: barLine
      objectName: "inTheBar"
      visible: !!root.barPill
      label: "In the bar"
      onTaken: root.choosingBar = !root.choosingBar
      Detail { text: root.barPill ? root.names[root.barPill.barStyle] + "  ›" : "" }
    }
    PanelSeparator { foreground: root.look.foreground }
    Line {
      id: keysLine
      objectName: "shortcuts"
      label: "Keyboard shortcuts"
      onTaken: root.helpRequested()
      Detail { text: "?" }
    }
  }

  Loader {
    id: flyout
    active: root.choosingBar
    x: -width - root.inset
    y: Math.max(barLine.y, root.previewTop - root.y)
    width: root.room - root.width - root.inset
    sourceComponent: BarLookMenu {
      objectName: "barLookMenu"
      look: root.look
      pill: root.barPill
      symbol: root.symbol
      quote: root.quote
      day: root.day
      newest: root.newest
      calendars: root.calendars
      changeMode: root.changeMode
      onChosen: function(style) {
        root.barPill.persistBarStyle(style)
        root.choosingBar = false
      }
    }
  }
}
