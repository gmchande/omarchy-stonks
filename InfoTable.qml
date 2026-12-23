pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons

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

  component Label: Text {
    textFormat: Text.PlainText
    color: root.look.dim
    font.family: root.look.fontFamily
    font.pixelSize: Style.font.caption
  }
  component Value: Label {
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
    Label { id: label; text: "52 weeks" }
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
    Label {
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
}
