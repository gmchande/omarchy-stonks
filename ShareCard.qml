pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import "Cells.js" as Cells
import "Chart.js" as Chart
import "Figures.js" as Figures
import "Format.js" as Format
import "History.js" as History
import "Quote.js" as Quote
// A 1200 × 675 layout drawn at twice that in screen pixels on any display.
// The price and move follow the panel. The card dates them and names the
// chart's span and dashed line, so the reader needs no other context.
Rectangle {
  id: root

  property string symbol: ""
  // As the surface has them; `marks` is a range's high and low.
  property var quote: null
  property var day: null
  property var history: null
  property var marks: null
  property var latest: null
  property var view: null
  property int scrubT: 0
  property string changeMode: "pct"
  property string range: "1D"
  property int now: 0
  property var calendars: null
  property bool retro: false
  // "bull", "bear", "plain" while no move is known, or "" on a flat day.
  property string animalKind: ""
  property bool asleep: false
  property color foreground: Commons.Color.foreground
  property color ground: Commons.Color.background
  property color upColor: Commons.Color.foreground
  property color downColor: Commons.Color.urgent
  property string fontFamily: Style.font.family
  // How this surface looks, for everything drawn on it.
  readonly property Look look: Look {
    retro: root.retro
    fontFamily: root.fontFamily
    foreground: root.foreground
    ground: root.ground
    upColor: root.upColor
    downColor: root.downColor
  }

  // `px` is one of the picture's pixels in window units: half a unit on a
  // scale-2 screen.
  readonly property real dpr: Screen.devicePixelRatio > 0 ? Screen.devicePixelRatio : 1
  readonly property real u: 2 / dpr
  readonly property real px: 1 / dpr
  readonly property real margin: 64 * u
  readonly property var words: quote && day ? Figures.words({ quote: quote, day: day, history: history,
    newest: view ? view.newest : null, scrubT: scrubT, calendars: calendars }) : null
  readonly property var lines: Figures.heroLines(quote, view, latest, now, day, calendars, changeMode, scrubT !== 0)
  // A scrub's legend, as the panel says it (`StonksBody.baselineText`).
  property string legend: ""
  readonly property var shownDay: Figures.pictureDay(day)
  readonly property var geometry: history ? History.historyGeometry(history) : shownDay ? Chart.chartGeometry(shownDay, calendars) : null
  readonly property real scrubX: !scrubT ? -1 : history ? History.historyFraction(history, scrubT)
    : shownDay ? Chart.fractionAtTime(shownDay, scrubT) : -1

  function toneColor(tone) {
    return tone === "up" ? upColor : tone === "down" ? downColor : look.dim
  }

  readonly property real small: 24 * u
  readonly property real tiny: 22 * u

  width: 1200 * u
  height: 675 * u
  color: ground

  component Word: Text {
    textFormat: Text.PlainText
    visible: text !== ""
    color: root.look.dim
    font.family: root.fontFamily
    font.pixelSize: root.small
  }

  Word {
    id: symbolText
    x: root.margin
    y: 92 * root.u - baselineOffset
    text: root.symbol
    color: root.foreground
    font.pixelSize: 40 * root.u
    font.bold: true
  }
  Word {
    x: symbolText.x + symbolText.implicitWidth + 20 * root.u
    width: Math.max(0, Math.min(implicitWidth, animal.x - 48 * root.u - x))
    anchors.baseline: symbolText.baseline
    text: root.quote ? String(root.quote.name || "") : ""
    elide: Text.ElideRight
    font.pixelSize: 28 * root.u
  }
  Animals.Sprite {
    id: animal
    visible: root.animalKind !== ""
    x: root.width - root.margin - width
    y: 46 * root.u
    width: 80 * root.u
    height: 56 * root.u
    pixels: Cells.spriteFor(root.animalKind !== "bear", root.asleep ? 2 : 0)
    pixelRatio: root.dpr
    color: root.animalKind === "plain" ? root.look.dim : root.animalKind === "bull" ? root.upColor : root.downColor
  }
  Animals.Sprite {
    visible: animal.visible && root.asleep
    columns: 3
    rows: 5
    x: animal.x - width - 4 * root.u
    y: animal.y - 4 * root.u
    width: 12 * root.u
    height: 20 * root.u
    pixels: Cells.spritePixels(Cells.SLEEP_Z)
    pixelRatio: root.dpr
    color: root.look.dim
  }

  readonly property real headBase: 192 * u
  readonly property real headSize: 92 * u
  readonly property var move: Figures.units(Format.lookSigns(lines.move, retro)).split(" ")
  readonly property bool points: !!quote && quote.instrumentType === "INDEX" && !Quote.treasuryYield(quote)
  readonly property var extra: Figures.extraMove(view, lines.close)
  readonly property string dashed: Figures.baseline(quote, history, view, lines.close, legend, now, calendars)

  // Fit both numbers together. Only the digits use blocks, even in amounts.
  readonly property real room: width - margin * 2 - 48 * u - price.unitWidth - change.unitWidth
  readonly property real headScale: Math.min(1, room / Math.max(1, price.naturalWidth + change.naturalWidth))
  readonly property real cell: Math.max(1, Math.floor(headSize * 0.73 * headScale / 5 / px)) * px

  component Lead: Item {
    id: big
    required property string figure
    required property string unit
    required property color ink
    readonly property real unitWidth: unit ? unitText.implicitWidth + 16 * root.u : 0
    readonly property real naturalWidth: root.retro ? digits.grid.columns * root.headSize * 0.73 / 5 : measure.advanceWidth * root.px
    width: (root.retro ? digits.width : letters.implicitWidth) + unitWidth

    TextMetrics {
      id: measure
      font.family: root.fontFamily
      font.pixelSize: root.headSize / root.px
      font.bold: true
      font.letterSpacing: -3
      text: big.figure
    }
    Text {
      id: letters
      visible: !root.retro
      x: -Math.round(measure.tightBoundingRect.x * root.headScale) * root.px
      y: root.headBase - baselineOffset
      textFormat: Text.PlainText
      text: big.figure
      color: big.ink
      font.family: root.fontFamily
      font.pixelSize: Math.max(1, Math.floor(root.headSize * root.headScale))
      font.bold: true
      font.letterSpacing: -3 * root.px * root.headScale
    }
    Hero.BlockDigits {
      id: digits
      visible: root.retro
      y: root.headBase - baselineOffset
      text: root.retro ? big.figure : ""
      cell: root.cell
      gap: root.px
      color: big.ink
      ghostColor: root.look.ghost
    }
    Word {
      id: unitText
      x: big.width - implicitWidth
      y: root.headBase - baselineOffset
      text: big.unit
      font.pixelSize: 28 * root.u
      font.bold: true
    }
  }
  Lead {
    id: price
    x: root.margin
    figure: root.view ? root.view.priceText : "—"
    unit: root.words ? Figures.units(root.words.currency) : ""
    ink: root.foreground
  }
  Lead {
    id: change
    x: root.width - root.margin - width
    figure: root.move[0]
    unit: root.move[1] || (root.points && root.view && root.view.unit === "abs" && root.view.pct !== null ? "points" : "")
    ink: root.toneColor(root.view ? root.view.tone : "flat")
  }

  Word {
    x: root.margin
    y: 248 * root.u - baselineOffset
    text: root.words ? root.words.when : ""
    width: moveLine.x - x - 24 * root.u
    fontSizeMode: Text.HorizontalFit
  }
  Row {
    id: moveLine
    x: root.width - root.margin - width
    y: 248 * root.u - amount.baselineOffset
    spacing: 12 * root.u
    Word {
      text: root.words && root.view && root.view.pct !== null ? Figures.span(root.lines.caption.label, root.history, root.words.pin) : ""
      font.bold: true
    }
    Word {
      id: amount
      readonly property string move: root.lines.caption.changeText
      text: Figures.units(Format.lookSigns(move, root.retro)) + (root.points && move && root.view.unit !== "abs" ? " points" : "")
      color: root.toneColor(root.lines.caption.tone)
      font.bold: true
    }
    Word { text: root.extra ? "· " + Figures.stripLabel(root.extra.label) : "" }
    Word {
      text: root.extra ? Figures.units(Format.lookSigns(root.extra.changeText, root.retro)) : ""
      color: root.toneColor(root.extra ? root.extra.tone : "flat")
      font.bold: true
    }
  }

  Item {
    x: root.margin
    y: 296 * root.u
    width: root.width - root.margin * 2
    height: 234 * root.u

    SmoothChart {
      id: smoothChart
      objectName: "shareSmoothChart"
      visible: !root.retro
      anchors.fill: parent
      weight: root.u
      dashUnit: 2
      geometry: root.retro ? null : root.geometry
      up: root.view ? root.view.dayUp : true
      upColor: root.upColor
      downColor: root.downColor
      baselineColor: root.look.dimmer
      hairlineColor: root.foreground
      ground: root.ground
      scrubX: root.scrubX
      surfaceOpen: false
      still: true
    }
    RetroChart {
      id: retroChart
      visible: root.retro
      anchors.fill: parent
      pixel: 8 * root.u
      gap: 2 * root.u
      geometry: root.retro ? root.geometry : null
      up: root.view ? root.view.dayUp : true
      upColor: root.upColor
      downColor: root.downColor
      baselineColor: root.look.dimmer
      hairlineColor: root.foreground
      ghostColor: root.look.ghost
      ground: root.ground
      glow: true
      fullSession: true
      scrubX: root.scrubX
      surfaceOpen: false
      still: true
    }

    // Each over its own point.
    Item {
      id: marksIn
      parent: marksIn.look.underScrub
      anchors.fill: parent
      readonly property var look: root.retro ? retroChart : smoothChart
      readonly property var marks: root.history ? root.marks : Figures.dayMarks(root.shownDay, root.quote, root.geometry, root.calendars)
      readonly property real line: root.scrubX < 0 ? -1 : look.xAt(root.scrubX)
      Repeater {
        model: marksIn.marks ? [marksIn.marks.high, marksIn.marks.low] : []
        Item {
          id: one
          required property var modelData
          required property int index
          objectName: index === 0 ? "highMark" : "lowMark"
          readonly property real cap: 17 * root.u
          readonly property real gap: 9 * root.u
          readonly property var ink: marksIn.look.inkExtentIn(x - 4 * root.u, x + width + 4 * root.u, true)
          readonly property real dash: root.retro ? retroChart.grid.baseRow * retroChart.pixel + retroChart.pixel / 2 : smoothChart.baselinePx
          width: markPrice.implicitWidth + 9 * root.u + markDate.implicitWidth
          height: cap
          x: {
            var at = Math.max(0, Math.min(marksIn.width - width, marksIn.look.xAt(modelData.x) - width / 2))
            var line = marksIn.line
            var clear = 10 * root.u
            if (line < 0 || line <= at - clear || line >= at + width + clear) return at
            return line - width - clear < 0 ? line + clear : line - width - clear
          }
          y: {
            var at = index === 0 ? ink.top - gap - cap : ink.bottom + gap
            if (marksIn.look.hasBaseline && dash > at - 6 * root.u && dash < at + cap + 6 * root.u)
              return index === 0 ? dash - gap - cap : dash + gap
            return at
          }
          // Where the whole day stays on one side of the close, the
          // nearest label can fall inside the shaded columns.
          Rectangle {
            anchors.fill: parent
            anchors.margins: -4 * root.u
            visible: root.retro && (one.index === 0 ? one.y > one.dash : one.y < one.dash)
            color: root.ground
            opacity: 0.88
          }
          Word {
            id: markPrice
            objectName: "markPrice"
            y: one.cap - baselineOffset
            text: one.modelData.price
            color: root.foreground
            font.pixelSize: root.tiny
            font.bold: true
          }
          Word {
            id: markDate
            objectName: "markDate"
            x: markPrice.implicitWidth + 9 * root.u
            y: one.cap - baselineOffset
            text: Format.sentenceCase(one.modelData.date)
            font.pixelSize: root.tiny
          }
        }
      }
      // What came after the moment steps back.
      Rectangle {
        visible: marksIn.line >= 0
        x: marksIn.line
        y: -40 * root.u
        width: parent.width - x + root.u
        height: parent.height + 80 * root.u
        color: root.ground
        opacity: 0.62
      }
    }
    // Beside a lone trade it stands in the other half, as the panel's does.
    Rectangle {
      readonly property string text: root.geometry && root.geometry.day ? Figures.dayNote(root.day, root.now, root.calendars) : ""
      readonly property real tradeX: root.geometry && root.geometry.points.length === 1 ? root.geometry.points[0].x : -1
      visible: text !== ""
      x: (tradeX < 0 ? parent.width / 2 : tradeX > 0.5 ? parent.width / 4 : parent.width * 3 / 4) - width / 2
      anchors.verticalCenter: parent.verticalCenter
      width: Math.min(parent.width / (tradeX < 0 ? 1 : 2), noteText.implicitWidth + 32 * root.u)
      height: noteText.implicitHeight
      color: root.ground
      Text {
        id: noteText
        anchors.centerIn: parent
        textFormat: Text.PlainText
        text: parent.text
        color: root.look.dim
        font.family: root.fontFamily
        font.pixelSize: 20 * root.u
      }
    }
  }

  Word {
    id: startText
    x: root.margin
    y: 584 * root.u - baselineOffset
    visible: !pin.visible || pin.x > x + implicitWidth + 24 * root.u
    font.pixelSize: root.tiny
    text: root.words ? root.words.start : ""
  }
  Word {
    id: endText
    x: root.width - root.margin - implicitWidth
    y: startText.y
    visible: !pin.visible || pin.x + pin.implicitWidth < x - 24 * root.u
    font.pixelSize: root.tiny
    text: root.words ? root.words.end : ""
  }
  Word {
    id: pin
    visible: marksIn.line >= 0
    x: Math.max(root.margin, Math.min(root.width - root.margin - implicitWidth, root.margin + marksIn.line - implicitWidth / 2))
    y: startText.y
    color: root.foreground
    font.pixelSize: root.tiny
    font.bold: true
    text: root.words ? root.words.pin : ""
  }

  // The dashed line's name, and whose picture it is.
  Row {
    x: root.margin
    y: 628 * root.u - dashText.baselineOffset
    visible: root.dashed !== ""
    spacing: 14 * root.u
    Row {
      anchors.verticalCenter: parent.verticalCenter
      spacing: 5 * root.u
      Repeater { model: 3; Rectangle { width: 9 * root.u; height: 2 * root.u; color: root.look.dim } }
    }
    Word { id: dashText; text: root.dashed; font.pixelSize: root.tiny }
  }
  Row {
    x: root.width - root.margin - width
    y: 628 * root.u - signed.baselineOffset
    spacing: 11 * root.u
    Animals.Sprite {
      readonly property real cell: 2 * root.u
      y: signed.baselineOffset - height
      width: columns * cell
      height: rows * cell
      pixels: Cells.spriteFor(true, 0)
      pixelRatio: root.dpr
      color: root.foreground
    }
    Word { id: signed; text: "Stonks"; font.pixelSize: root.tiny; font.bold: true; color: root.foreground }
    Word { text: "for Omarchy"; font.pixelSize: root.tiny }
  }
}
