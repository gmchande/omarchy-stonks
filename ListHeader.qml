pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Layout.js" as Layout

// Watchlist switcher and combined sort/unit control above Watchlist.
Item {
  id: listHdr

  property Look look
  property bool seen: true
  property string listLabel: ""
  property int listCount: 0
  property bool listMenuOpen: false
  property bool orderMenuOpen: false
  property string order: "manual"
  property bool reversed: false
  property string changeMode: "pct"

  signal listClicked()
  signal orderClicked()

  implicitHeight: Style.space(28)
  readonly property int gap: Style.space(8)
  readonly property int pad: Style.space(10)
  readonly property int round: look.retro ? 0 : Style.cornerRadius

  FontMetrics { id: metrics; font.family: listHdr.look.fontFamily; font.pixelSize: Style.font.body }

  readonly property int chevronWidth: {
    var font = metrics.font
    return Math.ceil(metrics.advanceWidth("󰅀"))
  }
  readonly property int signRoom: {
    var font = metrics.font
    return Math.ceil(Math.max(metrics.advanceWidth("%"), metrics.advanceWidth("±")))
  }
  readonly property int unitsWidth: signRoom + pad * 2 - 1
  readonly property int orderRoom: {
    var font = metrics.font
    var widest = 0
    for (var sort of Layout.SORTS) widest = Math.max(widest, metrics.advanceWidth(sort.button))
    return Math.ceil(widest) + chevronWidth + pad * 2 + Style.space(6) + unitsWidth
  }

  Rectangle {
    id: listButton
    objectName: "listControl"
    height: listHdr.height
    readonly property int extra: listHdr.pad * 2 + Style.space(6) + countWords.width + Style.space(4) + listChevron.width
    implicitWidth: listWords.implicitWidth + extra
    width: Math.min(implicitWidth, Math.max(0, listHdr.width - listHdr.orderRoom - listHdr.gap))
    radius: listHdr.round
    color: listMouse.pressed ? Style.pressedFillFor(listHdr.look.foreground, Commons.Color.accent)
      : listHdr.listMenuOpen || listMouse.containsMouse ? Style.hoverFillFor(listHdr.look.foreground, Commons.Color.accent) : "transparent"
    Behavior on color { enabled: listHdr.seen; ColorAnimation { duration: Layout.duration(Style, 80) } }

    StonksText {
      id: listWords
      objectName: "listLabel"
      x: listHdr.pad
      width: Math.max(0, parent.width - listButton.extra)
      anchors.verticalCenter: parent.verticalCenter
      text: listHdr.listLabel
      font.family: listHdr.look.fontFamily
      font.pixelSize: Style.font.body
      font.bold: true
      color: listHdr.look.foreground
      elide: Text.ElideRight
    }
    StonksText {
      id: countWords
      objectName: "listCount"
      x: listWords.x + listWords.width + Style.space(6)
      anchors.baseline: listWords.baseline
      text: listHdr.listCount
      font.family: listHdr.look.fontFamily
      font.pixelSize: Style.font.body
      color: listHdr.look.dim
    }
    StonksText {
      id: listChevron
      objectName: "listChevron"
      anchors.right: parent.right
      anchors.rightMargin: listHdr.pad
      anchors.verticalCenter: parent.verticalCenter
      text: "󰅀"
      font.family: listHdr.look.fontFamily
      font.pixelSize: Style.font.body
      color: listHdr.look.foreground
      rotation: listHdr.listMenuOpen ? 180 : 0
      Behavior on rotation {
        enabled: listHdr.seen
        NumberAnimation { duration: Layout.duration(Style, 140); easing.type: Easing.OutCubic }
      }
    }
    MouseArea {
      id: listMouse
      anchors.fill: parent
      cursorShape: Qt.PointingHandCursor
      hoverEnabled: true
      onClicked: listHdr.listClicked()
    }
  }

  BorderSurface {
    id: orderButton
    objectName: "orderControl"
    anchors.right: parent.right
    height: listHdr.height
    width: Math.ceil(orderWords.implicitWidth) + listHdr.chevronWidth + listHdr.pad * 2 + Style.space(6) + listHdr.unitsWidth
    radius: listHdr.round
    readonly property bool hot: listHdr.orderMenuOpen || orderMouse.containsMouse
    color: orderMouse.pressed ? Style.pressedFillFor(listHdr.look.foreground, Commons.Color.accent)
      : hot ? Style.hoverFillFor(listHdr.look.foreground, Commons.Color.accent)
      : Style.normalFillFor(listHdr.look.foreground, Commons.Color.accent)
    borderSpec: Border.controlSpec(hot ? "hover-cursor" : "normal", listHdr.look.foreground, Commons.Color.accent)
    Behavior on color { enabled: listHdr.seen; ColorAnimation { duration: Layout.duration(Style, 80) } }

    StonksText {
      id: orderWords
      objectName: "orderLabel"
      x: listHdr.pad
      anchors.verticalCenter: parent.verticalCenter
      text: Layout.orderLabel(listHdr.order, listHdr.reversed)
      font.family: listHdr.look.fontFamily
      font.pixelSize: Style.font.body
      color: listHdr.look.foreground
    }
    Rectangle {
      x: listHdr.pad + Math.ceil(orderWords.implicitWidth) + listHdr.pad - 1
      anchors.verticalCenter: parent.verticalCenter
      width: 1
      height: Style.space(12)
      color: listHdr.look.foreground
      opacity: 0.22
    }
    StonksText {
      id: unitWords
      objectName: "unitLabel"
      x: listHdr.pad + Math.ceil(orderWords.implicitWidth) + listHdr.pad * 2 - 1
      width: listHdr.signRoom
      horizontalAlignment: Text.AlignHCenter
      anchors.verticalCenter: parent.verticalCenter
      text: listHdr.changeMode === "abs" ? "±" : "%"
      font.family: listHdr.look.fontFamily
      font.pixelSize: Style.font.body
      color: listHdr.look.foreground
    }
    StonksText {
      id: orderChevron
      objectName: "orderChevron"
      anchors.right: parent.right
      anchors.rightMargin: listHdr.pad
      anchors.verticalCenter: parent.verticalCenter
      text: "󰅀"
      font.family: listHdr.look.fontFamily
      font.pixelSize: Style.font.body
      color: listHdr.look.dim
      rotation: listHdr.orderMenuOpen ? 180 : 0
      Behavior on rotation {
        enabled: listHdr.seen
        NumberAnimation { duration: Layout.duration(Style, 140); easing.type: Easing.OutCubic }
      }
    }
    MouseArea {
      id: orderMouse
      anchors.fill: parent
      cursorShape: Qt.PointingHandCursor
      hoverEnabled: true
      onClicked: listHdr.orderClicked()
    }
  }
}
