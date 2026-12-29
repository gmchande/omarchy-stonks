pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import "Cells.js" as Cells
import "Format.js" as Format
import "Layout.js" as Layout

// Two lines of figures: what the range on show did, and under it what the
// listing is, with its 52 weeks against the right edge. Both lines keep their
// height with nothing to say, so the list below never moves.
Item {
  id: root
  // Each line's figures (`Figures.rangeFigures`, `Figures.listingFigures`).
  property var range: []
  property var listing: []
  property var year: null
  property Look look
  property bool seen: true
  property bool still: false
  // Room for one more figure and a longer rule, as in a wide window.
  readonly property bool roomy: width >= Style.space(560)
  readonly property int gap: Style.space(16)
  FontMetrics { id: caption; font.family: root.look.fontFamily; font.pixelSize: Style.font.caption }
  FontMetrics { id: strong; font.family: root.look.fontFamily; font.pixelSize: Style.font.bodySmall; font.bold: true }
  readonly property int lineHeight: Math.ceil(strong.ascent) + Math.ceil(strong.descent)
  readonly property int wordGap: Style.space(5)
  implicitHeight: Math.ceil(caption.height) + Style.space(4) + lineHeight

  function settle() { rule.settle() }

  component Caption: StonksText {
    color: root.look.dim
    font: caption.font
  }
  component Value: StonksText {
    color: root.look.foreground
    font: strong.font
  }

  component Line: Item {
    id: line
    property var figures: []
    property bool spread: true
    height: root.lineHeight
    readonly property var places: {
      var fonts = [caption.font, strong.font]
      return Layout.fitLine(figures.map(function(f) {
        var words = [f.label ? caption.advanceWidth(f.label) : 0, f.value ? strong.advanceWidth(f.value) : 0, f.note ? caption.advanceWidth(f.note) : 0]
          .filter(function(width) { return width > 0 })
        return { width: Math.ceil(words.reduce(function(a, b) { return a + b + root.wordGap }, -root.wordGap)), spare: f.spare }
      }), width, root.gap, spread)
    }

    Repeater {
      model: 5

      Row {
        id: word
        required property int index
        readonly property var figure: index < line.figures.length ? line.figures[index] : null
        objectName: "figure"
        visible: !!figure && line.places[index] >= 0
        x: visible ? line.places[index] : 0
        spacing: root.wordGap
        Caption {
          visible: text !== ""
          y: strong.ascent - caption.ascent
          text: word.figure ? word.figure.label : ""
        }
        Value {
          visible: text !== ""
          text: !word.figure ? "" : word.figure.tone ? Format.lookSigns(word.figure.value, root.look.retro) : word.figure.value
          color: word.figure && word.figure.tone ? root.look.toneColor(word.figure.tone) : root.look.foreground
        }
        Caption {
          visible: text !== ""
          y: strong.ascent - caption.ascent
          text: word.figure ? word.figure.note : ""
        }
      }
    }
  }

  Line {
    objectName: "rangeLine"
    width: root.width
    figures: root.range
  }
  Line {
    objectName: "listingLine"
    y: root.height - height
    width: yearBlock.visible ? yearBlock.x - root.gap : root.width
    figures: root.listing
    spread: !yearBlock.visible
  }

  Item {
    id: yearBlock
    objectName: "yearBlock"
    visible: !!root.year && root.year.low !== null && root.year.high !== null
    anchors.right: parent.right
    y: root.height - height
    width: highPrice.x + highPrice.width
    height: root.lineHeight

    Caption {
      id: yearLabel
      y: strong.ascent - caption.ascent
      text: "52 weeks"
    }
    Value {
      id: lowPrice
      x: yearLabel.width + Style.space(8)
      text: root.year ? root.year.lowText : ""
      color: root.year?.lowTone === "down" ? root.look.downColor : root.look.foreground
    }
    InfoRule {
      id: rule
      objectName: "yearRule"
      x: lowPrice.x + lowPrice.width + Style.space(7)
      width: Style.space(root.roomy ? 120 : 52)
      anchors.verticalCenter: lowPrice.verticalCenter
      low: root.year ? root.year.low : null
      high: root.year ? root.year.high : null
      price: root.year ? root.year.price : null
      look: root.look
      seen: root.seen
      still: root.still
    }
    Value {
      id: highPrice
      x: rule.x + rule.width + Style.space(7)
      text: root.year ? root.year.highText : ""
      color: root.year?.highTone === "up" ? root.look.upColor : root.look.foreground
    }
  }

  component InfoRule: Item {
    id: infoRule

    property var low: null
    property var high: null
    property var price: null
    property Look look
    property bool seen: true
    property bool still: false

    readonly property int thickness: Cells.RULE_THICKNESS
    readonly property int pitch: Cells.RULE_PITCH
    readonly property color plain: Util.alpha(look.foreground, Cells.RULE_INK)
    readonly property int cells: Math.max(0, Math.floor((width + 1) / pitch))
    // -1 for no tick.
    readonly property real place: low !== null && high !== null && price !== null && high > low
      ? Math.max(0, Math.min(1, (price - low) / (high - low))) : -1
    // On a cell in retro, so both looks put the tick in the same place.
    readonly property int tickX: place < 0 || cells < 1 ? -1 : Math.round(place * (cells - 1)) * pitch

    // Normalized 0..1 while moving, so a resize never lags; at rest, the exact
    // cell `tickX`. Smooth glides on OutCubic; retro steps cell-by-cell.
    property real lastPlace: -1
    property real shownPlace: -1
    property real tickOpacity: 0
    readonly property real drawnX: cells < 1 ? -1
      : !placeAnim.running ? (place >= 0 ? tickX : (shownPlace >= 0 ? Math.round(shownPlace * (cells - 1)) * pitch : -1))
      : (look.retro ? Math.round(shownPlace * (cells - 1)) * pitch : shownPlace * (cells - 1) * pitch)

    Component.onCompleted: settle()
    function settle() {
      placeAnim.stop()
      tickFade.stop()
      lastPlace = place
      shownPlace = place
      tickOpacity = place >= 0 ? 1 : 0
    }
    onStillChanged: if (still) {
      if (placeAnim.running) placeAnim.pause()
      if (tickFade.running) tickFade.pause()
    }
    onSeenChanged: if (!seen) Qt.callLater(function() { if (!infoRule.seen && !infoRule.still) infoRule.settle() })
    Connections {
      target: Style
      ignoreUnknownSignals: true
      function onReduceMotionChanged() { if (Style.reduceMotion) infoRule.settle() }
    }
    onPlaceChanged: {
      var prev = lastPlace
      lastPlace = place
      if (still) return
      if (!seen || !visible) {
        settle()
        return
      }
      var moveMs = Layout.duration(Style, Layout.SWITCH_MS)
      var fadeMs = Layout.duration(Style, 140)
      if (place < 0) {
        if (prev < 0) return
        if (fadeMs <= 0) {
          settle()
          return
        }
        placeAnim.stop()
        tickFade.stop()
        tickFade.to = 0
        tickFade.start()
        return
      }
      if (prev < 0) {
        placeAnim.stop()
        shownPlace = place
        if (fadeMs <= 0) {
          tickFade.stop()
          tickOpacity = 1
          return
        }
        tickFade.stop()
        tickFade.to = 1
        tickFade.start()
        return
      }
      tickFade.stop()
      tickOpacity = 1
      if (moveMs <= 0 || cells <= 1) {
        placeAnim.stop()
        shownPlace = place
        return
      }
      var span = (cells - 1) * pitch
      var from = placeAnim.running ? shownPlace : Math.round(prev * (cells - 1)) / (cells - 1)
      var to = Math.round(place * (cells - 1)) / (cells - 1)
      if (Math.abs(to - from) * span < 0.5) {
        placeAnim.stop()
        shownPlace = place
        return
      }
      placeAnim.stop()
      shownPlace = from
      placeAnim.to = to
      placeAnim.start()
    }
    NumberAnimation {
      id: placeAnim
      target: infoRule
      property: "shownPlace"
      duration: Layout.duration(Style, Layout.SWITCH_MS)
      easing.type: infoRule.look.retro ? Easing.Linear : Easing.OutCubic
      onFinished: infoRule.shownPlace = infoRule.place
    }
    onShownPlaceChanged: if (placeAnim.running && !look.retro && cells > 1
      && Math.abs(shownPlace - placeAnim.to) * (cells - 1) * pitch < 0.5) {
      placeAnim.stop()
      shownPlace = place
    }
    NumberAnimation {
      id: tickFade
      target: infoRule
      property: "tickOpacity"
      duration: Layout.duration(Style, 140)
      easing.type: Easing.OutCubic
    }
    onTickOpacityChanged: if (tickFade.running && Math.abs(tickOpacity - tickFade.to) < 0.01) {
      tickFade.stop()
      tickOpacity = tickFade.to
    }

    implicitHeight: pitch * 2 + thickness

    Rectangle {
      visible: !infoRule.look.retro
      anchors.verticalCenter: parent.verticalCenter
      width: parent.width
      height: infoRule.thickness
      radius: infoRule.thickness / 2
      color: infoRule.plain
    }

    Row {
      visible: infoRule.look.retro
      anchors.verticalCenter: parent.verticalCenter
      spacing: infoRule.pitch - infoRule.thickness

      Repeater {
        model: infoRule.look.retro ? infoRule.cells : 0

        Rectangle {
          width: infoRule.thickness
          height: infoRule.thickness
          color: infoRule.plain
        }
      }
    }

    Rectangle {
      visible: !infoRule.look.retro && infoRule.tickOpacity > 0 && infoRule.drawnX >= 0
      x: infoRule.drawnX
      opacity: infoRule.tickOpacity
      width: infoRule.thickness
      height: infoRule.height
      radius: infoRule.thickness / 2
      color: infoRule.look.foreground
    }

    Column {
      visible: infoRule.look.retro && infoRule.tickOpacity > 0 && infoRule.drawnX >= 0
      x: infoRule.drawnX
      opacity: infoRule.tickOpacity
      spacing: infoRule.pitch - infoRule.thickness

      Repeater {
        model: 3

        Rectangle {
          width: infoRule.thickness
          height: infoRule.thickness
          color: infoRule.look.foreground
        }
      }
    }
  }
}
