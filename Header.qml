pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Cells.js" as Cells
import "Layout.js" as Layout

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
  // The animal's day and rest, and whether a surface shows it (`Animals.Header`).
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
  // The market's bell rang (`Animals.Header.rang`).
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
    if (cameraLit && seen && !still && Layout.duration(Style, 160) > 0) {
      lensAnim.stop()
      lensBloom = 0
      lensAnim.start()
    } else {
      lensAnim.stop()
      lensBloom = cameraLit ? 1 : 0
    }
  }
  NumberAnimation { id: lensAnim; target: root; property: "lensBloom"; to: 1; duration: Layout.duration(Style, 160); easing.type: Easing.OutCubic }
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
      Behavior on color { enabled: root.seen; ColorAnimation { duration: Layout.duration(Style, 120) } }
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

  Animals.Header {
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
  Animals.Sprite {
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
  // Try a tighter setting before shortening the status (2 FontMetrics instead
  // of 6 hidden Text items).
  FontMetrics {
    id: spacedFormMetrics
    font.family: root.look.fontFamily
    font.pixelSize: Style.font.caption
    font.bold: true
    font.letterSpacing: 1
  }
  FontMetrics {
    id: tightFormMetrics
    font.family: root.look.fontFamily
    font.pixelSize: Style.font.caption
    font.bold: true
  }
  readonly property var measured: {
    var sf = spacedFormMetrics.font
    var tf = tightFormMetrics.font
    var out = []
    for (var i = 0; i < statusForms.length; i++) {
      var w = String(statusForms[i] || "").toUpperCase()
      out.push({ words: w, spaced: spacedFormMetrics.advanceWidth(w), tight: tightFormMetrics.advanceWidth(w) })
    }
    return out
  }
  // Where none fits, the last, closed up and cut.
  readonly property var fit: {
    for (var i = 0; i < measured.length; i++) {
      if (measured[i].spaced <= wordsRoom) return { form: i, tight: false }
      if (measured[i].tight <= wordsRoom) return { form: i, tight: true }
    }
    return { form: Math.max(0, measured.length - 1), tight: true }
  }
  StonksText {
    id: symbolText
    x: root.textStart
    y: root.titled ? 0 : Math.round((root.contentHeight - implicitHeight) / 2)
    width: Math.min(implicitWidth, root.titled ? root.lineWidth : root.lineWidth / 2)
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

  StonksText {
    id: titleText
    visible: root.titled
    anchors.left: symbolText.right
    anchors.leftMargin: Style.space(10)
    anchors.baseline: symbolText.baseline
    width: Math.min(implicitWidth, root.titleRoom)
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
  property bool destroying: false
  Component.onDestruction: { destroying = true; wordSwap.stop(); lensAnim.stop() }
  onWordsNowChanged: if (!destroying) Qt.callLater(takeWords)
  function takeWords() {
    if (destroying) return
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
    NumberAnimation { target: root; property: "wordsIn"; to: 0; duration: Layout.duration(Style, 120); easing.type: Easing.OutCubic }
    ScriptAction { script: root.wordsShown = root.wordsNow }
    NumberAnimation { target: root; property: "wordsIn"; to: 1; duration: Layout.duration(Style, 200); easing.type: Easing.OutCubic }
  }
  function endSwap() {
    wordSwap.stop()
    wordsShown = wordsNow
    wordsIn = 1
  }
  // Hidden while open, nothing moves; closing, the words hold through the
  // fade, and land at the next open (`settle`). Judged a turn later, once
  // a close has said so too.
  onSeenChanged: if (!seen && !destroying) Qt.callLater(function() {
    if (root.destroying || root.seen || root.still) return
    if (wordSwap.running) root.endSwap()
    if (lensAnim.running) { lensAnim.stop(); root.lensBloom = root.cameraLit ? 1 : 0 }
  })
  onStillChanged: if (still) {
    if (wordSwap.running) wordSwap.pause()
    if (lensAnim.running) lensAnim.pause()
  }

  StonksText {
    id: statusWords
    objectName: "marketStatus"
    x: root.titled ? root.textStart : symbolText.x + symbolText.width + Style.space(10)
    opacity: root.wordsIn
    width: Math.min(implicitWidth, root.wordsRoom)
    y: root.titled ? root.statusTop : Math.round((root.contentHeight - implicitHeight) / 2)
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
    Behavior on color { enabled: root.seen; ColorAnimation { duration: Layout.duration(Style, 120) } }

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
    Behavior on color { enabled: root.seen; ColorAnimation { duration: Layout.duration(Style, 120) } }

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
    Behavior on color { enabled: root.seen; ColorAnimation { duration: Layout.duration(Style, 120) } }
    HeaderPress {
      id: morePress
      objectName: "moreButton"
      selected: root.moreOpen
      tip: "More"
      onClicked: root.moreRequested()
    }
  }

  component GridIcon: Item {
    id: gridIcon

    property color color: Commons.Color.foreground
    property int cell: 3
    property var shape: null

    readonly property int columns: shape ? shape.columns : 0
    readonly property int rows: shape ? shape.rows : 0
    implicitWidth: columns * cell - 1
    implicitHeight: rows * cell - 1
    width: implicitWidth
    height: implicitHeight

    function repaint() {
      if (gridIcon.visible) { pen.dirty = false; pen.requestPaint() }
      else pen.dirty = true
    }
    onVisibleChanged: if (visible && pen.dirty) { pen.dirty = false; pen.requestPaint() }
    onShapeChanged: repaint()
    onColorChanged: repaint()
    Canvas {
      id: pen
      property bool dirty: false
      anchors.fill: parent
      onWidthChanged: gridIcon.repaint()
      onHeightChanged: gridIcon.repaint()
      onPaint: {
        var ctx = getContext("2d")
        ctx.reset()
        if (!gridIcon.shape) return
        var s = gridIcon.cell / 3
        ctx.scale(s, s)
        ctx.fillStyle = gridIcon.color
        ctx.beginPath()
        var ops = gridIcon.shape.path
        for (var i = 0; i < ops.length; i++) {
          var o = ops[i]
          switch (o[0]) {
          case "M": ctx.moveTo(o[1], o[2]); break
          case "L": ctx.lineTo(o[1], o[2]); break
          case "A":
            ctx.moveTo(o[1] + o[3] * Math.cos(o[4] * Math.PI / 180), o[2] + o[3] * Math.sin(o[4] * Math.PI / 180))
            ctx.arc(o[1], o[2], o[3], o[4] * Math.PI / 180, o[5] * Math.PI / 180, false)
            break
          case "Z": ctx.closePath(); break
          case "hollow": ctx.fillRule = Qt.OddEvenFill; ctx.fill(); ctx.fillRule = Qt.WindingFill; ctx.beginPath(); break
          case "dot": ctx.beginPath(); ctx.arc(o[1], o[2], o[3], 0, 2 * Math.PI, false); ctx.fill(); ctx.beginPath(); break
          }
        }
      }
    }
  }

  component LookIcon: Item {
    id: lookIconItem

    property bool retro: false
    property bool seen: true
    property bool still: false
    property color color: Commons.Color.foreground

    // Left to right, 0 at the top.
    readonly property var points: Cells.markPoints()
    // A pixel short of the header's grid (`Header.cell`), so it grows with
    // the text.
    property int pixel: 2
    readonly property int gap: 1
    // 0 is the curve, 1 the cells.
    property real cells: 0
    readonly property int cellColumns: Math.round(cells * points.length)

    Component.onCompleted: settle()
    // While still, nothing moves: a change waits for the open's `settle`.
    onRetroChanged: {
      if (still) return
      if (!seen || Layout.duration(Style, 240) <= 0) {
        settle()
        return
      }
      step.stop()
      step.to = retro ? 0 : 1
      step.start()
    }
    onStillChanged: if (still && step.running) step.pause()
    onSeenChanged: if (!seen) Qt.callLater(function() { if (!lookIconItem.seen && !lookIconItem.still) lookIconItem.settle() })
    Connections {
      target: Style
      ignoreUnknownSignals: true
      function onReduceMotionChanged() { if (Style.reduceMotion) lookIconItem.settle() }
    }
    NumberAnimation { id: step; target: lookIconItem; property: "cells"; duration: Layout.duration(Style, 240); easing.type: Easing.Linear }

    function settle() {
      step.stop()
      cells = retro ? 0 : 1
    }

    implicitWidth: mark.implicitWidth
    implicitHeight: mark.implicitHeight

    function repaintCurve() {
      if (curveWrap.visible && lookIconItem.visible) { curve.dirty = false; curve.requestPaint() }
      else curve.dirty = true
    }
    onVisibleChanged: if (visible && curveWrap.visible && curve.dirty) { curve.dirty = false; curve.requestPaint() }
    onColorChanged: repaintCurve()

    Item {
      id: curveWrap
      visible: lookIconItem.cellColumns < lookIconItem.points.length
      onVisibleChanged: if (visible && curve.dirty) { curve.dirty = false; curve.requestPaint() }
      x: lookIconItem.cellColumns * (lookIconItem.pixel + lookIconItem.gap)
      width: Math.max(0, lookIconItem.width - x)
      height: lookIconItem.height
      clip: lookIconItem.cellColumns > 0 && lookIconItem.cellColumns < lookIconItem.points.length

      Canvas {
        id: curve
        property bool dirty: false
        x: -parent.x
        width: lookIconItem.width
        height: lookIconItem.height
        onWidthChanged: lookIconItem.repaintCurve()
        onHeightChanged: lookIconItem.repaintCurve()
        onPaint: {
          var ctx = getContext("2d")
          ctx.clearRect(0, 0, width, height)
          var pts = lookIconItem.points
          var w = width
          var h = height
          var at = function(p) { return { x: 1 + p.x * (w - 2), y: 1 + p.y * (h - 2) } }
          ctx.strokeStyle = lookIconItem.color
          // 1.5 px on the header's smallest grid, thickening with it.
          ctx.lineWidth = Math.max(1.5, (lookIconItem.pixel + lookIconItem.gap) / 2)
          ctx.lineCap = "round"
          ctx.lineJoin = "round"
          ctx.beginPath()
          var first = at(pts[0])
          ctx.moveTo(first.x, first.y)
          // Through the midpoints, each point a control: a curve, not a zigzag.
          for (var i = 1; i < pts.length - 1; i++) {
            var c = at(pts[i])
            var next = at(pts[i + 1])
            ctx.quadraticCurveTo(c.x, c.y, (c.x + next.x) / 2, (c.y + next.y) / 2)
          }
          var last = at(pts[pts.length - 1])
          ctx.lineTo(last.x, last.y)
          ctx.stroke()
        }
      }
    }

    Item {
      id: mark
      readonly property var levels: Cells.markLevels(4)
      implicitWidth: levels.length * (lookIconItem.pixel + lookIconItem.gap) - lookIconItem.gap
      implicitHeight: 4 * (lookIconItem.pixel + lookIconItem.gap) - lookIconItem.gap

      Repeater {
        model: mark.levels.length

        Item {
          id: col
          required property int index
          readonly property int level: mark.levels[index]
          visible: index < lookIconItem.cellColumns
          x: index * (lookIconItem.pixel + lookIconItem.gap)
          width: lookIconItem.pixel
          height: mark.height

          Rectangle {
            y: col.level * (lookIconItem.pixel + lookIconItem.gap) + lookIconItem.pixel + lookIconItem.gap
            width: lookIconItem.pixel
            height: Math.max(0, mark.height - y)
            color: lookIconItem.color
            opacity: 0.35
          }
          Rectangle {
            y: col.level * (lookIconItem.pixel + lookIconItem.gap)
            width: lookIconItem.pixel
            height: lookIconItem.pixel
            color: lookIconItem.color
          }
        }
      }
    }
  }
}
