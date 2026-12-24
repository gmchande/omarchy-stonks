pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import "Cells.js" as Cells
import "Layout.js" as Layout

// The same four columns on every stock and range. Only the rule gives
// way to wider prices. A missing figure leaves its column empty.
Item {
  id: root
  property var year: null
  property string volume: ""
  property Look look
  property bool seen: true
  property bool still: false
  readonly property var range: year ? year.range : null
  readonly property var cap: year ? year.facts[0] : null
  readonly property var ratio: year ? year.facts[1] : null
  readonly property int gap: Style.space(7)
  readonly property int yearWidth: Math.round(width * 190 / 448)
  readonly property int volumeEnd: Math.round(width * 262 / 448)
  readonly property int capEnd: Math.round(width * 372 / 448)
  readonly property int valueTop: label.height + Style.space(4)
  FontMetrics { id: metrics; font: lowPrice.font }
  implicitHeight: valueTop + Math.ceil(metrics.ascent) + Math.ceil(metrics.descent)

  function settle() { rule.settle() }

  component Caption: Text {
    textFormat: Text.PlainText
    color: root.look.dim
    font.family: root.look.fontFamily
    font.pixelSize: Style.font.caption
  }
  component Value: Caption {
    y: root.valueTop
    color: root.look.foreground
    font.bold: true
    font.pixelSize: Style.font.bodySmall
    fontSizeMode: Text.HorizontalFit
    minimumPixelSize: Style.font.caption
  }

  Item {
    visible: !!root.range && root.range.low !== null && root.range.high !== null
    width: root.yearWidth
    height: root.height
    Caption { id: label; text: "52 weeks" }
    Value {
      id: lowPrice
      text: root.range ? root.range.lowText : ""
      color: root.range?.lowTone === "down" ? root.look.downColor : root.look.foreground
      width: Math.min(implicitWidth, (root.yearWidth - 4 * root.gap) / 2)
    }
    InfoRule {
      id: rule
      objectName: "yearRule"
      anchors.left: lowPrice.right
      anchors.right: highPrice.left
      anchors.margins: root.gap
      anchors.verticalCenter: lowPrice.verticalCenter
      low: root.range ? root.range.low : null
      high: root.range ? root.range.high : null
      price: root.range ? root.range.price : null
      look: root.look
      seen: root.seen
      still: root.still
    }
    Value {
      id: highPrice
      anchors.right: parent.right
      text: root.range ? root.range.highText : ""
      color: root.range?.highTone === "up" ? root.look.upColor : root.look.foreground
      width: Math.min(implicitWidth, (root.yearWidth - 4 * root.gap) / 2)
      horizontalAlignment: Text.AlignRight
    }
  }

  component Figure: Item {
    id: figure
    required property string heading
    required property string value
    visible: value !== ""
    height: root.height
    Caption {
      anchors.right: parent.right
      text: figure.heading
    }
    Value {
      width: parent.width
      horizontalAlignment: Text.AlignRight
      text: figure.value
    }
  }
  Figure {
    objectName: "volume"
    x: root.yearWidth + root.gap
    width: root.volumeEnd - x
    heading: "Volume"
    value: root.volume
  }
  Figure {
    objectName: "marketCap"
    x: root.volumeEnd + root.gap
    width: root.capEnd - x
    heading: "Market cap"
    value: root.cap ? root.cap.value : ""
  }
  Figure {
    objectName: "ratio"
    x: root.capEnd + root.gap
    width: root.width - x
    heading: root.ratio ? root.ratio.label : ""
    value: root.ratio ? root.ratio.value : ""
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
