import QtQuick
import qs.Commons
import qs.Ui
import "Motion.js" as Motion

// The pinned "+ Find or add a symbol" bar. A note says for a moment what just
// happened; a notice says what needs fixing until resolved. Painted over the
// surface's ground so it covers rows on an easing edge.
Item {
  id: root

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
  property real undoOpacity: 1
  property bool undoHovered: false
  property string updateLabel: ""
  readonly property bool undoing: undoLabel !== ""
  readonly property string sideLabel: undoing ? undoLabel : updateLabel
  readonly property bool acts: !note && !notice
  readonly property real undoRoom: sideLabel !== "" ? Math.ceil(sideButton.implicitWidth) + Style.space(4) : 0
  property real wordsRoom: 0
  property real sideIn: 1
  property real noteIn: 1

  Component.onCompleted: settle()
  onUndoRoomChanged: {
    if (still) return
    if (!seen || !visible || Motion.duration(Style, 160) <= 0 || Math.abs(undoRoom - wordsRoom) < 0.5) {
      roomAnim.stop(); wordsRoom = undoRoom; return
    }
    roomAnim.stop(); roomAnim.to = undoRoom; roomAnim.start()
  }
  onWordsRoomChanged: if (roomAnim.running && Math.abs(wordsRoom - roomAnim.to) < 0.5) {
    roomAnim.stop(); wordsRoom = roomAnim.to
  }
  NumberAnimation { id: roomAnim; target: root; property: "wordsRoom"; duration: Motion.duration(Style, 160); easing.type: Easing.OutCubic }

  onSideLabelChanged: {
    if (still) return
    if (sideLabel !== "" && seen && visible && Motion.duration(Style, 140) > 0) {
      sideInAnim.stop(); sideIn = 0; sideInAnim.start()
    } else {
      sideInAnim.stop(); sideIn = 1
    }
  }
  onSideInChanged: if (sideInAnim.running && sideIn > 0.99) { sideInAnim.stop(); sideIn = 1 }
  NumberAnimation { id: sideInAnim; target: root; property: "sideIn"; to: 1; duration: Motion.duration(Style, 140); easing.type: Easing.OutCubic }

  onNoteChanged: {
    if (still) return
    if (note !== "" && noteOpacity >= 1 && seen && visible && Motion.duration(Style, 120) > 0) {
      noteInAnim.stop(); noteIn = 0; noteInAnim.start()
    } else {
      noteInAnim.stop(); noteIn = 1
    }
  }
  onNoteOpacityChanged: if (noteOpacity < 1 && noteInAnim.running) { noteInAnim.stop(); noteIn = 1 }
  onNoteInChanged: if (noteInAnim.running && noteIn > 0.99) { noteInAnim.stop(); noteIn = 1 }
  NumberAnimation { id: noteInAnim; target: root; property: "noteIn"; to: 1; duration: Motion.duration(Style, 120); easing.type: Easing.OutCubic }

  readonly property bool hovered: addMouse.containsMouse || addButtonHovered
  property bool addButtonHovered: false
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
  onSeenChanged: if (!seen) Qt.callLater(function() { if (!root.seen && !root.still) root.settle() })
  Connections {
    target: Style
    ignoreUnknownSignals: true
    function onReduceMotionChanged() { if (Style.reduceMotion) root.settle() }
  }
  NumberAnimation { id: coveredIn; target: root; property: "coveredOpacity"; from: 0; to: 1; duration: Motion.duration(Style, 160); easing.type: Easing.Bezier; easing.bezierCurve: Motion.curve(Style) }
  onCoveredOpacityChanged: if (coveredIn.running && coveredOpacity > 0.99) { coveredIn.stop(); coveredOpacity = 1 }

  signal clicked()
  signal noticeClicked()
  signal undoClicked()
  signal updateClicked()

  readonly property int barHeight: Math.max(rowHeight, footerWords.implicitHeight + Style.space(4))
  implicitHeight: barHeight
  height: implicitHeight

  Rectangle { anchors.fill: parent; color: root.look.ground }

  // Outlined add button via qs.Ui.Button when no note or notice covers it.
  Button {
    id: addButton
    z: 1
    visible: root.acts
    anchors.fill: parent
    anchors.rightMargin: root.wordsRoom
    bordered: true
    leftAlign: true
    radius: root.look.retro ? 0 : Style.cornerRadius
    foreground: root.look.foreground
    fontFamily: root.look.fontFamily
    fontSize: Style.font.body
    horizontalPadding: Style.space(10)
    verticalPadding: 0
    opacity: root.coveredOpacity
    text: ""
    onHovered: function(h) { root.addButtonHovered = h }
    onClicked: root.clicked()
  }

  // Words shown over addButton (when acting) or directly on ground (note/notice).
  Item {
    z: 2
    anchors.fill: parent
    anchors.rightMargin: root.wordsRoom

    StonksText {
      id: footerWords
      objectName: "footerText"
      anchors.left: parent.left
      anchors.leftMargin: root.acts ? Style.space(10) : 0
      anchors.verticalCenter: parent.verticalCenter
      width: Math.max(0, root.width - root.undoRoom - (root.acts ? Style.space(20) : 0)
        - (noticeButton.visible ? noticeButton.width + Style.space(10) : 0))
      elide: Text.ElideRight
      text: root.note || (root.notice ? root.notice + (root.detail ? "\n" + root.detail : "") : root.label)
      color: root.look.foreground
      opacity: root.note ? root.noteOpacity * root.noteIn : root.coveredOpacity
      font.family: root.look.fontFamily
      font.pixelSize: root.detail ? Style.font.caption : Style.font.body
    }

    MouseArea {
      id: addMouse
      visible: !root.acts
      anchors.fill: parent
      hoverEnabled: true
      cursorShape: Qt.ArrowCursor
      acceptedButtons: Qt.NoButton
    }

    Button {
      id: noticeButton
      objectName: "noticeAction"
      visible: !root.note && root.action !== ""
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      bordered: true
      radius: root.look.retro ? 0 : Style.cornerRadius
      foreground: root.look.foreground
      fontFamily: root.look.fontFamily
      fontSize: Style.font.bodySmall
      horizontalPadding: Style.space(10)
      verticalPadding: Style.space(5)
      text: root.action
      onClicked: root.noticeClicked()
    }
  }

  Button {
    id: sideButton
    objectName: "footerUndo"
    z: 3
    visible: root.sideLabel !== ""
    anchors.top: parent.top
    anchors.bottom: parent.bottom
    anchors.right: parent.right
    bordered: true
    radius: root.look.retro ? 0 : Style.cornerRadius
    foreground: root.look.foreground
    fontFamily: root.look.fontFamily
    fontSize: Style.font.bodySmall
    horizontalPadding: Style.space(10)
    verticalPadding: 0
    opacity: Math.min(1, root.wordsRoom / Math.max(1, root.undoRoom)) * (root.undoing ? root.undoOpacity : 1) * root.sideIn
    text: root.sideLabel
    onHovered: function(h) { root.undoHovered = h }
    onClicked: root.undoing ? root.undoClicked() : root.updateClicked()
  }
}
