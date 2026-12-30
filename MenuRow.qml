pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons

// One row of a menu. A soft fill lights the row the pointer or the keys are
// on; outlines belong to buttons and fields.
Item {
  id: row

  property Look look
  property bool lit: false
  // A menu whose rows carry a mark, a ✓ or a +, keeps its column on every
  // row, so the labels line up.
  property bool marks: false
  // A box to tick is wider than a mark.
  property bool boxed: false
  property string mark: ""
  property string label: ""
  property string detail: ""
  property color detailColor: look.dim
  readonly property int pad: Style.space(10)
  readonly property int labelX: boxed ? Style.space(34) : marks ? Style.space(22) : pad
  readonly property real markX: boxed ? pad + Math.round((Style.space(16) - markWord.implicitWidth) / 2) : pad
  // What the row draws in place of a label.
  default property alias content: body.data

  signal pointed(var mouse)
  signal taken()

  implicitWidth: Math.ceil(labelX + words.implicitWidth + pad)
  implicitHeight: Style.space(28)

  Rectangle {
    anchors.fill: parent
    radius: row.look.retro ? 0 : Style.cornerRadius
    color: row.lit ? Style.hoverFillFor(row.look.foreground, Commons.Color.accent) : "transparent"
  }

  component Word: StonksText {
    anchors.verticalCenter: parent.verticalCenter
    color: row.look.foreground
    font.family: row.look.fontFamily
    font.pixelSize: Style.font.body
  }
  Word { id: markWord; x: row.markX; text: row.mark }
  Word {
    id: words
    x: row.labelX
    width: Math.min(implicitWidth, (aside.visible ? aside.x : row.width) - x - row.pad)
    text: row.label
    elide: Text.ElideRight
  }
  Word {
    id: aside
    visible: text !== ""
    x: row.width - row.pad - implicitWidth
    text: row.detail
    color: row.detailColor
  }

  MouseArea {
    anchors.fill: parent
    hoverEnabled: true
    cursorShape: Qt.PointingHandCursor
    onPositionChanged: function(mouse) { row.pointed(mouse) }
    onClicked: row.taken()
  }

  Item {
    id: body
    x: row.labelX
    width: row.width - x - row.pad
    height: row.height
  }
}
