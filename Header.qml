pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Cells.js" as Cells
import "Motion.js" as Motion

// PanelHero's two lines, with a separately elided company name and
// room for the two buttons even when the status needs its shortest form.
Item {
  id: root

  // The words, then up to two shorter forms of them (`Figures.headerLine`):
  // the first that fits shows.
  property var statusForms: []
  property string symbol: ""
  property string title: ""
  // On a short screen the symbol leads the single status line.
  property bool titled: true
  property Look look
  // The animal's day and rest, and whether a surface shows it (`HeaderAnimal`).
  property var animal: ({ kind: "", chart: "", asleep: false, bell: false })
  property bool seen: false
  property bool live: false
  // In full ink, standing out without colour, since red says down.
  property bool trouble: false
  // Closing: the animal holds still.
  property bool still: false
  property bool moreOpen: false
  // Lit from a screenshot until the surface closes.
  property bool cameraLit: false
  // Another stock's name and status change at once, where they stand; the
  // animal crosses on the switch's beat (`ChartMotion.crossing`), and a bell's
  // words wait for a stock switch (`ChartMotion.arrival`).
  property real arrival: 1
  property real crossing: 1

  signal styleRequested(string style)
  signal screenshotRequested()
  signal moreRequested()
  signal replayRequested()
  // The market's bell rang (`HeaderAnimal.rang`).
  signal rang(bool woke)

  function settle() {
    lookIcon.settle()
    slot.settle()
    lensAnim.stop()
    lensBloom = cameraLit ? 1 : 0
    if (wordSwap.running) endSwap()
  }

  property real lensBloom: cameraLit ? 1 : 0
  onCameraLitChanged: {
    if (cameraLit && seen && !still && Motion.duration(Style, 160) > 0) {
      lensAnim.stop()
      lensBloom = 0
      lensAnim.start()
    } else {
      lensAnim.stop()
      lensBloom = cameraLit ? 1 : 0
    }
  }
  NumberAnimation { id: lensAnim; target: root; property: "lensBloom"; to: 1; duration: Motion.duration(Style, 160); easing.type: Easing.OutCubic }
  onLensBloomChanged: if (lensAnim.running && lensBloom > 0.985) {
    lensAnim.stop()
    lensBloom = 1
  }
  Connections {
    target: Style
    ignoreUnknownSignals: true
    function onReduceMotionChanged() {
      if (!Style.reduceMotion) return
      lensAnim.stop()
      root.lensBloom = root.cameraLit ? 1 : 0
    }
  }

  Component.onCompleted: settle()

  // What makes an icon a button: its fill on hover, press or selection, a
  // target as tall as the header's two lines, and its tip 3 px under the
  // target, centred, but never past the header's right edge. Under the icon
  // it is put in.
  component HeaderPress: Item {
    id: press
    property string tip: ""
    property bool selected: false
    readonly property alias containsMouse: area.containsMouse
    signal clicked()
    readonly property Item icon: parent
    z: -1
    anchors.fill: parent

    Rectangle {
      anchors.centerIn: parent
      width: parent.width + Style.space(12)
      height: parent.height + Style.space(12)
      radius: root.look.retro ? 0 : Style.cornerRadius
      color: area.pressed ? Style.pressedFillFor(root.look.foreground, Commons.Color.accent)
        : press.selected ? Style.selectedFillFor(root.look.foreground, Commons.Color.accent)
        : area.containsMouse ? Style.hoverFillFor(root.look.foreground, Commons.Color.accent) : "transparent"
      Behavior on color { ColorAnimation { duration: Motion.duration(Style, 120) } }
    }

    MouseArea {
      id: area
      anchors.horizontalCenter: parent.horizontalCenter
      anchors.verticalCenter: parent.verticalCenter
      width: parent.width + Style.space(12)
      height: root.contentHeight
      hoverEnabled: true
      cursorShape: Qt.PointingHandCursor
      onClicked: press.clicked()

      PanelToolTip {
        visible: area.containsMouse && !press.selected
        text: press.tip
        fontFamily: root.look.fontFamily
        y: parent.height + 3
        x: Math.min((parent.width - implicitWidth) / 2, press.icon.parent.width - press.icon.x - parent.x - implicitWidth)
      }
    }
  }

  readonly property int statusTop: Math.ceil(titleLine.ascent) + Math.ceil(titleLine.descent) + Style.space(2)
  readonly property int twoLines: Math.max(Style.space(28),
    statusTop + Math.ceil(statusLine.ascent) + Math.ceil(statusLine.descent))
  FontMetrics { id: titleLine; font: symbolText.font }
  FontMetrics { id: statusLine; font: statusWords.font }
  readonly property int titledHeight: twoLines
  readonly property int bareHeight: Style.space(28)
  readonly property int contentHeight: titled ? twoLines : bareHeight
  implicitHeight: titled ? titledHeight : bareHeight
  implicitWidth: parent ? parent.width : 0
  height: implicitHeight
  width: parent ? parent.width : implicitWidth

  HeaderAnimal {
    id: slot
    animal: root.animal
    look: root.look
    crossing: root.crossing
    seen: root.seen
    still: root.still
    anchors.left: parent.left
    anchors.verticalCenter: parent.verticalCenter
    onReplayRequested: root.replayRequested()
    onRang: function(woke) { root.rang(woke) }
  }

  // At the header's top, never above: the panel's body starts there and clips
  // what draws past it. It comes and goes with the eyes: in smooth it fades
  // and drifts its 3 px down as they open, in retro it steps with the lids.
  PixelSprite {
    readonly property int cell: Math.floor(Math.min(slot.width / 20, slot.height / 14))
    readonly property real shut: slot.sleepZ
    visible: shut > 0
    opacity: shut
    columns: 3
    rows: 5
    width: cell * 3
    height: cell * 5
    x: slot.x + slot.width + Style.space(1)
    y: root.look.retro ? 0 : Math.round(Style.space(3) * (1 - shut))
    pixels: Cells.spritePixels(Cells.SLEEP_Z)
    color: root.look.dim
  }

  // Live shows as the chart's breathing dot and these words in full ink: a
  // mark before them would push them over at every range change and scrub.
  // Leave the sleep Z clear, and reserve the actions before fitting text.
  readonly property int textStart: slot.x + slot.width + Style.space(14)
  readonly property int textEnd: camera.x - Style.space(10)
  readonly property real lineWidth: Math.max(0, textEnd - textStart)
  readonly property real wordsRoom: Math.max(0, textEnd - statusWords.x)
  // Try a tighter setting before shortening the status.
  readonly property var measured: [form0, form1, form2].slice(0, statusForms.length)
  // Where none fits, the last, closed up and cut.
  readonly property var fit: {
    for (var i = 0; i < measured.length; i++) {
      if (measured[i].spaced <= wordsRoom) return { form: i, tight: false }
      if (measured[i].tight <= wordsRoom) return { form: i, tight: true }
    }
    return { form: Math.max(0, measured.length - 1), tight: true }
  }
  // Measured, never shown.
  component FormWidths: Item {
    property string words: ""
    property string family: ""
    readonly property real spaced: spacedWords.implicitWidth
    readonly property real tight: tightWords.implicitWidth
    visible: false
    Text {
      id: spacedWords
      textFormat: Text.PlainText
      text: parent.words
      font.family: parent.family
      font.pixelSize: Style.font.caption
      font.bold: true
      font.letterSpacing: 1
    }
    Text {
      id: tightWords
      textFormat: Text.PlainText
      text: parent.words
      font.family: parent.family
      font.pixelSize: Style.font.caption
      font.bold: true
    }
  }
  FormWidths { id: form0; words: String(root.statusForms[0] || "").toUpperCase(); family: root.look.fontFamily }
  FormWidths { id: form1; words: String(root.statusForms[1] || "").toUpperCase(); family: root.look.fontFamily }
  FormWidths { id: form2; words: String(root.statusForms[2] || "").toUpperCase(); family: root.look.fontFamily }
  Text {
    id: symbolText
    x: root.textStart
    y: root.titled ? 0 : Math.round((root.contentHeight - implicitHeight) / 2)
    width: Math.min(implicitWidth, root.titled ? root.lineWidth : root.lineWidth / 2)
    textFormat: Text.PlainText
    text: root.symbol || "—"
    color: root.look.foreground
    font.family: root.look.fontFamily
    font.pixelSize: Style.font.title
    font.bold: true
    elide: Text.ElideRight
  }

  readonly property real titleRoom: Math.max(0, root.textEnd - (symbolText.x + symbolText.width + Style.space(10)))
  TextMetrics {
    id: titleMetrics
    font: symbolText.font
    text: root.title !== root.symbol ? root.title : ""
    elide: Text.ElideRight
    elideWidth: root.titleRoom
  }

  Text {
    id: titleText
    visible: root.titled
    anchors.left: symbolText.right
    anchors.leftMargin: Style.space(10)
    anchors.baseline: symbolText.baseline
    width: Math.min(implicitWidth, root.titleRoom)
    textFormat: Text.PlainText
    text: titleMetrics.elidedText.replace(/\s+(\u2026|\.\.\.)$/, "$1")
    color: root.look.dim
    font: symbolText.font
    elide: Text.ElideRight
  }

  // The words as they stand now, and as shown. At the bell, and as trouble
  // comes or goes, the old fade out and the new in where they stood, as
  // Omarchy's own status words swap (`phraseSwap`); any other change, as a
  // scrub's or the clock's, is at once.
  readonly property var wordsNow: ({ text: measured.length ? measured[fit.form].words : "", tight: fit.tight,
    bright: live || trouble })
  property var wordsShown: wordsNow
  property bool troubleShown: false
  property real wordsIn: 1
  onWordsNowChanged: Qt.callLater(takeWords)
  function takeWords() {
    var was = wordsShown
    var now = wordsNow
    var trouble = root.trouble
    var swap = seen && arrival >= 1 && was.text !== "" && now.text !== was.text
      && (animal.bell || trouble !== troubleShown)
    troubleShown = trouble
    if (swap) {
      wordSwap.restart()
      return
    }
    // Any other change shows at once, over a swap under way too, and
    // another stock's ends the swap, as its words arrive on their own beat.
    if (wordSwap.running && arrival < 1) endSwap()
    wordsShown = now
  }
  SequentialAnimation {
    id: wordSwap
    NumberAnimation { target: root; property: "wordsIn"; to: 0; duration: Motion.duration(Style, 120); easing.type: Easing.OutCubic }
    ScriptAction { script: root.wordsShown = root.wordsNow }
    NumberAnimation { target: root; property: "wordsIn"; to: 1; duration: Motion.duration(Style, 200); easing.type: Easing.OutCubic }
  }
  function endSwap() {
    wordSwap.stop()
    wordsShown = wordsNow
    wordsIn = 1
  }
  // Hidden while open, nothing moves; closing, the words hold through the
  // fade, and land at the next open (`settle`). Judged a turn later, once
  // a close has said so too.
  onSeenChanged: if (!seen) Qt.callLater(function() {
    if (root.seen || root.still) return
    if (wordSwap.running) root.endSwap()
    if (lensAnim.running) { lensAnim.stop(); root.lensBloom = root.cameraLit ? 1 : 0 }
  })
  onStillChanged: if (still) {
    if (wordSwap.running) wordSwap.pause()
    if (lensAnim.running) lensAnim.pause()
  }

  Text {
    id: statusWords
    objectName: "marketStatus"
    x: root.titled ? root.textStart : symbolText.x + symbolText.width + Style.space(10)
    opacity: root.wordsIn
    width: Math.min(implicitWidth, root.wordsRoom)
    y: root.titled ? root.statusTop : Math.round((root.contentHeight - implicitHeight) / 2)
    textFormat: Text.PlainText
    text: root.wordsShown.text
    color: root.wordsShown.bright ? root.look.foreground : root.look.dim
    font.family: root.look.fontFamily
    font.pixelSize: Style.font.caption
    font.bold: true
    font.letterSpacing: root.wordsShown.tight ? 0 : 1
    elide: Text.ElideRight
  }

  readonly property int cell: Cells.iconCell(Style.fontScale)

  GridIcon {
    id: camera
    objectName: "camera"
    readonly property bool lit: root.cameraLit
    anchors.right: lookIcon.left
    anchors.rightMargin: Style.space(14)
    anchors.verticalCenter: parent.verticalCenter
    cell: root.cell
    shape: Cells.cameraShape(root.lensBloom)
    color: lit || cameraPress.containsMouse ? root.look.foreground : root.look.dim
    Behavior on color { ColorAnimation { duration: Motion.duration(Style, 120) } }

    HeaderPress {
      id: cameraPress
      objectName: "cameraButton"
      tip: "Take a screenshot"
      onClicked: root.screenshotRequested()
    }
  }

  // The look a click switches to: the chart already shows the current one.
  LookIcon {
    id: lookIcon
    objectName: "lookIcon"
    anchors.right: more.left
    anchors.rightMargin: Style.space(14)
    anchors.verticalCenter: parent.verticalCenter
    retro: root.look.retro
    seen: root.seen
    still: root.still
    pixel: root.cell - 1
    color: lookPress.containsMouse ? root.look.foreground : root.look.dim
    Behavior on color { ColorAnimation { duration: Motion.duration(Style, 120) } }

    HeaderPress {
      id: lookPress
      objectName: "lookToggle"
      tip: root.look.retro ? "Switch to smooth" : "Switch to retro"
      onClicked: root.styleRequested(root.look.retro ? "smooth" : "retro")
    }
  }

  GridIcon {
    id: more
    anchors.right: parent.right
    anchors.rightMargin: Style.space(6)
    anchors.verticalCenter: parent.verticalCenter
    cell: root.cell
    shape: Cells.MORE
    color: root.moreOpen || morePress.containsMouse ? root.look.foreground : root.look.dim
    Behavior on color { ColorAnimation { duration: Motion.duration(Style, 120) } }
    HeaderPress {
      id: morePress
      objectName: "moreButton"
      selected: root.moreOpen
      tip: "More"
      onClicked: root.moreRequested()
    }
  }
}
