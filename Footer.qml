pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import "Layout.js" as Layout

// Bottom action bar: Add button, transient notes, save/restart notices, and
// Undo or Update side button.
Item {
  id: footerItem

  property Look look
  property bool seen: true
  property bool still: false
  property int rowHeight: Style.space(30)
  property string note: ""
  property string notice: ""
  property string action: ""
  property string detail: ""
  property string label: "+  Find or add a symbol"
  property string undoLabel: ""
  // What Undo adds where the bar has room for it.
  property string undoDetail: ""
  property real undoOpacity: 1
  property bool undoHovered: false
  property string updateLabel: ""
  readonly property bool undoing: undoLabel !== ""
  readonly property string sideLabel: undoing ? undoLabel + (undoFits ? undoDetail : "") : updateLabel
  TextMetrics { id: wholeUndo; font.family: footerItem.look.fontFamily; font.pixelSize: sideButton.fontSize; text: footerItem.undoLabel + footerItem.undoDetail }
  readonly property bool undoFits: Math.ceil(wholeUndo.advanceWidth) + sideButton.horizontalPadding * 2 + Style.space(8) + addButton.implicitWidth <= width
  readonly property bool acts: !note && !notice
  readonly property real undoRoom: sideLabel !== "" ? Math.ceil(sideButton.implicitWidth) + Style.space(4) : 0
  property real wordsRoom: 0
  property real sideIn: 1
  property real noteIn: 1

  Component.onCompleted: settle()
  onUndoRoomChanged: {
    if (still) return
    if (!seen || !visible || Layout.duration(Style, 160) <= 0 || Math.abs(undoRoom - wordsRoom) < 0.5) {
      roomAnim.stop(); wordsRoom = undoRoom; return
    }
    roomAnim.stop(); roomAnim.to = undoRoom; roomAnim.start()
  }
  onWordsRoomChanged: if (roomAnim.running && Math.abs(wordsRoom - roomAnim.to) < 0.5) {
    roomAnim.stop(); wordsRoom = roomAnim.to
  }
  NumberAnimation { id: roomAnim; target: footerItem; property: "wordsRoom"; duration: Layout.duration(Style, 160); easing.type: Easing.OutCubic }

  onSideLabelChanged: {
    if (still) return
    if (sideLabel !== "" && seen && visible && Layout.duration(Style, 140) > 0) {
      sideInAnim.stop(); sideIn = 0; sideInAnim.start()
    } else {
      sideInAnim.stop(); sideIn = 1
    }
  }
  onSideInChanged: if (sideInAnim.running && sideIn > 0.99) { sideInAnim.stop(); sideIn = 1 }
  NumberAnimation { id: sideInAnim; target: footerItem; property: "sideIn"; to: 1; duration: Layout.duration(Style, 140); easing.type: Easing.OutCubic }

  onNoteChanged: {
    if (still) return
    if (note !== "" && noteOpacity >= 1 && seen && visible && Layout.duration(Style, 120) > 0) {
      noteInAnim.stop(); noteIn = 0; noteInAnim.start()
    } else {
      noteInAnim.stop(); noteIn = 1
    }
  }
  onNoteOpacityChanged: if (noteOpacity < 1 && noteInAnim.running) { noteInAnim.stop(); noteIn = 1 }
  onNoteInChanged: if (noteInAnim.running && noteIn > 0.99) { noteInAnim.stop(); noteIn = 1 }
  NumberAnimation { id: noteInAnim; target: footerItem; property: "noteIn"; to: 1; duration: Layout.duration(Style, 120); easing.type: Easing.OutCubic }

  readonly property alias hovered: noteMouse.containsMouse
  property real noteOpacity: 1
  property real coveredOpacity: 1
  function fadeIn() { coveredIn.restart() }
  function freeze() {
    if (coveredIn.running) coveredIn.pause()
    if (roomAnim.running) roomAnim.pause()
    if (sideInAnim.running) sideInAnim.pause()
    if (noteInAnim.running) noteInAnim.pause()
  }
  function settle() {
    coveredIn.stop(); coveredOpacity = 1
    roomAnim.stop(); wordsRoom = undoRoom
    sideInAnim.stop(); sideIn = 1
    noteInAnim.stop(); noteIn = 1
  }
  onSeenChanged: if (!seen) Qt.callLater(function() { if (!footerItem.seen && !footerItem.still) footerItem.settle() })
  Connections {
    target: Style
    ignoreUnknownSignals: true
    function onReduceMotionChanged() { if (Style.reduceMotion) footerItem.settle() }
  }
  NumberAnimation { id: coveredIn; target: footerItem; property: "coveredOpacity"; from: 0; to: 1; duration: Layout.duration(Style, 160); easing.type: Easing.Bezier; easing.bezierCurve: Layout.curve(Style) }
  onCoveredOpacityChanged: if (coveredIn.running && coveredOpacity > 0.99) { coveredIn.stop(); coveredOpacity = 1 }

  signal clicked()
  signal noticeClicked()
  signal undoClicked()
  signal updateClicked()

  readonly property int barHeight: Math.max(rowHeight, footerWords.implicitHeight + Style.space(4))
  implicitHeight: barHeight
  height: implicitHeight

  Rectangle { anchors.fill: parent; color: footerItem.look.ground }

  // Its words stay centred as Undo or an update takes room beside it. A note
  // or a notice stands in its place, on the left and without a box.
  StonksButton {
    id: addButton
    objectName: "footerAdd"
    z: 1
    visible: footerItem.acts
    anchors.fill: parent
    anchors.rightMargin: footerItem.wordsRoom
    look: footerItem.look
    fontSize: Style.font.body
    verticalPadding: 0
    opacity: footerItem.coveredOpacity
    text: footerItem.label
    onClicked: footerItem.clicked()
  }

  Item {
    z: 2
    visible: !footerItem.acts
    anchors.fill: parent
    anchors.rightMargin: footerItem.wordsRoom

    StonksText {
      id: footerWords
      objectName: "footerText"
      anchors.left: parent.left
      anchors.verticalCenter: parent.verticalCenter
      width: Math.max(0, footerItem.width - footerItem.undoRoom
        - (noticeButton.visible ? noticeButton.width + Style.space(10) : 0))
      elide: Text.ElideRight
      text: footerItem.note || footerItem.notice + (footerItem.detail ? "\n" + footerItem.detail : "")
      color: footerItem.look.foreground
      opacity: footerItem.note ? footerItem.noteOpacity * footerItem.noteIn : footerItem.coveredOpacity
      font.family: footerItem.look.fontFamily
      font.pixelSize: footerItem.detail ? Style.font.caption : Style.font.body
    }

    MouseArea {
      id: noteMouse
      anchors.fill: parent
      hoverEnabled: true
      cursorShape: Qt.ArrowCursor
      acceptedButtons: Qt.NoButton
    }

    StonksButton {
      id: noticeButton
      objectName: "noticeAction"
      visible: !footerItem.note && footerItem.action !== ""
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      look: footerItem.look
      text: footerItem.action
      onClicked: footerItem.noticeClicked()
    }
  }

  StonksButton {
    id: sideButton
    objectName: "footerUndo"
    z: 3
    visible: footerItem.sideLabel !== ""
    anchors.top: parent.top
    anchors.bottom: parent.bottom
    anchors.right: parent.right
    look: footerItem.look
    verticalPadding: 0
    opacity: Math.min(1, footerItem.wordsRoom / Math.max(1, footerItem.undoRoom)) * (footerItem.undoing ? footerItem.undoOpacity : 1) * footerItem.sideIn
    text: footerItem.sideLabel
    onHovered: function(h) { footerItem.undoHovered = h }
    onClicked: footerItem.undoing ? footerItem.undoClicked() : footerItem.updateClicked()
  }
}
