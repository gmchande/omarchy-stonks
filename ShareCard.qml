pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import "Cells.js" as Cells
import "Chart.js" as Chart
import "Figures.js" as Figures
import "Format.js" as Format
import "History.js" as History
import "Market.js" as Market
// A 1200 × 675 layout drawn at twice that in screen pixels on any display.
// The price and move follow the panel. The card dates them and names the
// chart's span and dashed line, so the reader needs no other context, and it
// says each thing once.
Rectangle {
  id: root

  property string symbol: ""
  // As the surface has them.
  property var quote: null
  property var day: null
  property var history: null
  property var latest: null
  property var view: null
  property int scrubT: 0
  // The high or low that scrub stands on (`ChartMotion.caught`).
  property string caught: ""
  property string changeMode: "pct"
  property string range: "1D"
  property int now: 0
  property var calendars: null
  property bool retro: false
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
    newest: view ? view.newest : null, scrubT: scrubT, end: end, calendars: calendars }) : null
  readonly property var lines: Figures.heroLines(quote, view, latest, now, day, calendars, changeMode, scrubT !== 0)
  // A scrub's legend, as the panel says it (`StonksBody.baselineText`).
  property string legend: ""
  readonly property var shownDay: Figures.pictureDay(day)
  readonly property var geometry: Chart.heroGeometry({ range: range, quote: quote, day: shownDay, history: history, latest: latest }, calendars, null)
  readonly property var end: caught && geometry && geometry.ends ? geometry.ends[caught] : null
  readonly property real scrubX: !scrubT ? -1 : end ? end.x : history ? History.historyFraction(history, scrubT)
    : shownDay ? Chart.fractionAtTime(shownDay, scrubT) : -1

  readonly property real tiny: 22 * u

  width: 1200 * u
  height: 675 * u
  color: ground

  component Word: StonksText {
    visible: text !== ""
    color: root.look.dim
    font.family: root.fontFamily
    font.pixelSize: 24 * root.u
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
    width: Math.max(0, Math.min(implicitWidth, root.width - root.margin - x))
    anchors.baseline: symbolText.baseline
    text: root.quote ? String(root.quote.name || "") : ""
    elide: Text.ElideRight
    font.pixelSize: 28 * root.u
  }

  readonly property real headBase: 192 * u
  readonly property real headSize: 92 * u
  readonly property var move: Figures.units(Format.lookSigns(lines.move, retro)).split(" ")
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
    readonly property real unitWidth: unit ? unitText.implicitWidth + 18 * root.u : 0
    readonly property real naturalWidth: root.retro ? digits.grid.columns * root.headSize * 0.73 / 5 : measure.advanceWidth * root.px
    // To the last digit's ink, so a move with no unit ends on the margin.
    width: (root.retro ? digits.width - root.px : measure.tightBoundingRect.width * root.headScale * root.px) + unitWidth

    TextMetrics {
      id: measure
      font.family: root.fontFamily
      font.pixelSize: root.headSize / root.px
      font.bold: true
      font.letterSpacing: -3
      text: big.figure
    }
    StonksText {
      id: letters
      visible: !root.retro
      x: -Math.round(measure.tightBoundingRect.x * root.headScale) * root.px
      y: root.headBase - baselineOffset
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
    // The price beside it already names the money.
    unit: root.move[1] && root.move[1] !== price.unit ? root.move[1] : ""
    ink: root.look.toneColor(root.view ? root.view.tone : "flat")
  }

  // Under the price, when it was, and in which session unless the move's own
  // words say so.
  readonly property string span: !view || view.pct === null ? "" : scrubT ? "By then" : Figures.span(lines.caption.label, history)
  readonly property string session: !scrubT && view && view.newest ? Market.phaseLabel(view.newest.phase) : ""
  Word {
    x: root.margin
    y: 250 * root.u - baselineOffset
    text: (root.session !== "" && root.session !== root.span ? root.session + " · " : "") + (root.words ? root.words.when : "")
    width: over.x - x - 24 * root.u
    fontSizeMode: Text.HorizontalFit
  }
  // Under the move, what it's over, after its percent where an amount leads.
  Row {
    id: over
    x: root.width - root.margin - width
    y: 250 * root.u - percent.baselineOffset
    spacing: 12 * root.u
    Word {
      id: percent
      text: root.span !== "" && root.view.unit === "abs" ? Format.lookSigns(root.lines.caption.changeText, root.retro) : ""
      color: root.look.toneColor(root.lines.caption.tone)
      font.bold: true
    }
    Word { text: percent.visible ? root.span.charAt(0).toLowerCase() + root.span.slice(1) : root.span }
  }

  Item {
    x: root.margin
    y: 292 * root.u
    width: root.width - root.margin * 2
    height: 272 * root.u

    // Load only the active look synchronously so Smooth screenshots never
    // allocate Retro's hidden ~5 MB ghost Canvas.
    Loader {
      id: chartLoader
      anchors.fill: parent
      sourceComponent: root.retro ? retroShare : smoothShare
    }

    Component {
      id: smoothShare
      SmoothChart {
        objectName: "shareSmoothChart"
        weight: root.u
        dashUnit: 2
        geometry: root.geometry
        up: root.view ? root.view.dayUp : true
        upColor: root.upColor
        downColor: root.downColor
        baselineColor: root.look.dimmer
        hairlineColor: root.foreground
        ground: root.ground
        scrubX: root.scrubX
        caughtEnd: root.end
        surfaceOpen: false
        still: true
      }
    }

    Component {
      id: retroShare
      RetroChart {
        pixel: 8 * root.u
        gap: 2 * root.u
        geometry: root.geometry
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
        caught: root.end ? root.caught : ""
        surfaceOpen: false
        still: true
      }
    }

    // What came after the moment steps back.
    Rectangle {
      readonly property var chart: chartLoader.item
      parent: chart ? chart.underScrub : null
      visible: !!chart && root.scrubX >= 0
      x: visible ? chart.xAt(root.scrubX) : 0
      width: chart ? chart.width - x + root.u : 0
      height: chart ? chart.height : 0
      color: root.ground
      opacity: 0.62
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
      StonksText {
        id: noteText
        anchors.centerIn: parent
        text: parent.text
        color: root.look.dim
        font.family: root.fontFamily
        font.pixelSize: 20 * root.u
      }
    }
  }

  // The dashed line's name, and whose picture it is.
  Row {
    x: root.margin
    y: 611 * root.u - dashText.baselineOffset
    visible: root.dashed !== ""
    spacing: 14 * root.u
    Row {
      anchors.verticalCenter: parent.verticalCenter
      spacing: 5 * root.u
      Repeater { model: 3; Rectangle { width: 9 * root.u; height: 2 * root.u; color: root.look.dim } }
    }
    Word { id: dashText; text: root.dashed; font.pixelSize: root.tiny }
  }
  TextMetrics { id: signedCap; font: signed.font; text: "S" }
  Row {
    x: root.width - root.margin - width
    y: 611 * root.u - signed.baselineOffset
    spacing: 11 * root.u
    Animals.Sprite {
      objectName: "brandMark"
      readonly property real cell: 3 * root.px
      readonly property real litCenter: {
        if (!pixels.length) return rows / 2 * cell
        var minY = rows, maxY = 0
        for (var i = 0; i < pixels.length; i++) {
          if (pixels[i].y < minY) minY = pixels[i].y
          if (pixels[i].y + 1 > maxY) maxY = pixels[i].y + 1
        }
        return (minY + maxY) / 2 * cell
      }
      readonly property real capCenter: signed.baselineOffset + signedCap.tightBoundingRect.y + signedCap.tightBoundingRect.height / 2
      y: Math.round((capCenter - litCenter) / root.px) * root.px
      width: columns * cell
      height: rows * cell
      pixels: Cells.spriteFor(true, 0)
      pixelRatio: root.dpr
      deviceRatio: root.dpr
      color: root.look.dim
    }
    Word { id: signed; text: "Stonks"; font.pixelSize: root.tiny; font.bold: true; color: root.foreground }
    Word { text: "for Omarchy"; font.pixelSize: root.tiny }
  }
}
