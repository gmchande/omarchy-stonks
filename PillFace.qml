pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Ui
import "Cells.js" as Cells
import "Figures.js" as Figures
import "Format.js" as Format
import "Layout.js" as Layout
import "Quote.js" as Quote

// One stock in one of the bar's looks. The pill wears the chosen one, and the
// ⋯ menu shows each to choose from.
Item {
  id: face

  // "icon", "arrow", "sparkline", "text" or "full", and "stacked" on a side bar.
  property string form: "sparkline"
  property Look look
  property int fontSize: Style.font.body
  property string symbol: ""
  property var quote: null
  // The stock's row (`Figures.rowModel`), null before its first quote.
  property var stock: null
  property var geometry: null
  // What the move says before there is one.
  property string waiting: "…"
  // An old night's price and move dim, as on the panel and rows (`Hero.newestOld`).
  property bool old: false
  property bool warns: false
  // A side bar's, where a "!" goes under the animal.
  property bool onSide: false
  // A stacked line's height.
  property int lineSlot: Style.bar.iconSlot
  // Out of sight, so no chart is kept.
  property bool hidden: false
  // The width to keep to: a long symbol gives way first, then the type gets
  // smaller. The bar sets none, and shows every symbol whole.
  property real room: 0
  readonly property alias animal: dayAnimal

  readonly property bool hasLine: form === "sparkline" || form === "full"
  readonly property bool hasPrice: form === "text" || form === "full"
  readonly property color moveColor: !stock ? (warns ? look.foreground : look.dim) : old ? look.dim : toneColor(stock.tone)
  function toneColor(tone) { return tone === "up" ? look.upColor : tone === "down" ? look.downColor : look.dim }

  implicitWidth: form === "icon" ? dayAnimal.implicitWidth : form === "stacked" ? Style.bar.iconSlot : words.implicitWidth
  implicitHeight: form === "icon" ? iconForm.implicitHeight : form === "stacked" ? stackedHeight : words.implicitHeight

  component Word: Text {
    anchors.verticalCenter: parent.verticalCenter
    textFormat: Text.PlainText
    color: face.look.foreground
    font.family: face.look.fontFamily
    font.pixelSize: face.fontSize
  }

  Row {
    id: words
    visible: face.form !== "icon" && face.form !== "stacked"
    height: parent.height
    spacing: Style.space(6)
    transformOrigin: Item.Left
    scale: face.room > 0 ? Math.min(1, face.room / Math.max(1, implicitWidth)) : 1

    Loader {
      id: line
      visible: face.hasLine
      active: visible && !face.hidden
      anchors.verticalCenter: parent.verticalCenter
      width: Style.space(40)
      height: Style.space(12)
      sourceComponent: face.look.retro ? retroLine : smoothLine
    }

    Word {
      id: arrow
      visible: face.form === "arrow"
      text: "➜"
      color: face.stock ? face.moveColor : face.look.dim
      font.pixelSize: Style.font.icon
      rotation: face.stock ? -Figures.arrowAngle(face.stock.pct) : 0
      Behavior on rotation { enabled: face.form === "arrow" && !face.hidden; NumberAnimation { duration: Layout.duration(Style, 160); easing.type: Easing.Bezier; easing.bezierCurve: Layout.curve(Style) } }
    }

    Word {
      readonly property real spare: [line, arrow, price, move].reduce(function(left, item) {
        return item.visible ? left - item.width - words.spacing : left
      }, face.room)
      width: face.room > 0 ? Math.min(implicitWidth, Math.max(Style.space(22), spare)) : implicitWidth
      text: face.symbol
      elide: Text.ElideRight
      font.bold: true
    }

    Word {
      id: price
      visible: face.hasPrice && !!face.stock
      text: face.stock ? face.stock.priceText : ""
      color: face.old ? face.look.dim : face.look.foreground
    }

    Row {
      id: move
      anchors.verticalCenter: parent.verticalCenter
      // Trouble stays in plain ink in every look, never the move's.
      Word {
        objectName: "pillWarning"
        visible: !!face.stock && face.warns
        text: "! "
      }
      Word {
        objectName: "pillMove"
        text: face.stock ? Format.lookSigns(face.stock.changeLine, face.look.retro) : face.waiting
        color: face.moveColor
      }
    }
  }

  Component {
    id: smoothLine
    SmoothChart.Sparkline {
      geometry: face.geometry
      lineColor: face.toneColor(face.stock ? face.stock.dayTone : "")
      baselineColor: Util.alpha(face.look.foreground, 0.25)
      greyColor: face.look.dim
      lineWidth: 1.5
    }
  }
  // The rows' histogram at pill size, its stems solid: faint ones read as
  // a dotted line here.
  Component {
    id: retroLine
    RetroChart {
      geometry: face.geometry
      upColor: face.toneColor(face.stock ? face.stock.dayTone : "")
      downColor: upColor
      baselineColor: Util.alpha(face.look.foreground, 0.25)
      greyAside: true
      greyColor: face.look.dim
      pixel: 2
      gap: 1
      solid: true
    }
  }

  // The day's animal, the same in both looks, one cell a pixel. Without
  // one, a flat day lies level in the dim of a flat change, and before the
  // first quote the words' dim "…" waits.
  Item {
    id: iconForm
    visible: face.form === "icon"
    anchors.verticalCenter: parent.verticalCenter
    // A side bar is barely wider than the animal, so a "!" goes under it,
    // in room kept whether it shows or not.
    readonly property int warningGap: 2
    readonly property rect warningInk: warningMetrics.tightBoundingRect("!")
    implicitWidth: dayAnimal.implicitWidth
    implicitHeight: dayAnimal.implicitHeight + (face.onSide ? warningGap + warningInk.height : 0)
    height: implicitHeight

    Animals.Bar {
      id: dayAnimal
      kind: Figures.animalKind(face.stock)
      upColor: face.look.upColor
      downColor: face.look.downColor
      cell: Math.max(1, Math.floor(Style.bar.iconCanvas / rows))
    }

    Rectangle {
      visible: !!face.stock && dayAnimal.kind === ""
      y: Math.round((dayAnimal.height - height) / 2)
      width: dayAnimal.width
      height: Cells.RULE_THICKNESS
      color: face.look.dim
    }

    Text {
      visible: !face.stock && !face.warns
      anchors.centerIn: dayAnimal
      textFormat: Text.PlainText
      text: "…"
      color: face.look.dim
      font.family: face.look.fontFamily
      font.pixelSize: face.fontSize
    }

    // Right of the animal on a top or bottom bar, under it on a side bar.
    // A badge on its corner would blur into the cells at this size.
    Text {
      id: warning
      readonly property bool under: face.onSide && !!face.stock
      visible: face.warns
      x: Math.round(under ? (dayAnimal.width - iconForm.warningInk.width) / 2 - iconForm.warningInk.x
        : face.stock ? dayAnimal.width + 1 : (dayAnimal.width - width) / 2)
      y: Math.round(under ? dayAnimal.height + iconForm.warningGap - baselineOffset - iconForm.warningInk.y
        : (dayAnimal.height - height) / 2)
      textFormat: Text.PlainText
      text: "!"
      color: face.look.foreground
      font.family: face.look.fontFamily
      font.pixelSize: face.fontSize
      font.bold: true
    }
    FontMetrics { id: warningMetrics; font: warning.font }
  }

  // A side bar's stacked form: the symbol over the move, four characters a
  // line at most, in the rows' unit, a line to an icon slot, 90% at four
  // characters. The "!" takes a short line of its own before the move, kept
  // empty without one, and a percent's dash keeps the "%"'s line empty, so a
  // missing move never changes the pill's height.
  readonly property var stackedMove: !stock ? { lines: warns ? [] : ["…"], sign: 0 }
    : stock.unit === "abs" ? Format.stackedMoney(stock.abs, quote.priceDigits)
    : stock.pct === null ? { lines: ["—", ""], sign: 0 } : Format.stackedPct(stock.pct)
  readonly property var stackedLines: form !== "stacked" ? [] : Format.stackedSymbol(symbol)
    .map(function(t) { return { text: t, move: false, warning: false } })
    .concat(stock ? [{ text: warns ? "!" : "", move: false, warning: true }]
      : warns ? [{ text: "!", move: false, warning: false }] : [])
    .concat(stackedMove.lines.map(function(t) { return { text: t, move: true, warning: false } }))
    .concat(stock && stock.unit === "abs" && stock.abs !== null && Quote.treasuryYield(quote)
      ? [{ text: "PTS", move: true, warning: false }] : [])
  // The "!"'s ink and 2 px each side.
  readonly property int stackedWarningHeight: Math.ceil(stackedMetrics.tightBoundingRect("!").height) + 2 * 2
  readonly property int stackedHeight: stackedLines.reduce(function(sum, line) {
    return sum + (line.warning ? stackedWarningHeight : lineSlot)
  }, 0)
  FontMetrics {
    id: stackedMetrics
    font.family: face.look.fontFamily
    font.pixelSize: Math.max(1, face.fontSize)
  }
  Column {
    visible: face.form === "stacked"
    anchors.verticalCenter: parent.verticalCenter
    Repeater {
      model: face.stackedLines

      OpticalGlyph {
        required property var modelData
        width: face.width
        height: modelData.warning ? face.stackedWarningHeight : face.lineSlot
        text: modelData.move ? Format.lookSigns(modelData.text, face.look.retro) : modelData.text
        fontFamily: face.look.fontFamily
        fontSize: modelData.text.length > 3 ? face.fontSize * 0.9 : face.fontSize
        color: !modelData.move ? face.look.foreground : face.old ? face.look.dim
          : face.toneColor(face.stackedMove.sign > 0 ? "up" : face.stackedMove.sign < 0 ? "down" : "")
      }
    }
  }
}
