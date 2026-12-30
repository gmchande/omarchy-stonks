import QtQuick
import qs.Commons
import "Cells.js" as Cells
import "Figures.js" as Figures
import "Format.js" as Format
import "History.js" as History
import "Layout.js" as Layout
import qs.Commons as Commons
// The price in both looks, the change, and the
// strip under them. One fitted ink height drives both digit renderers, so they
// share a top line, a baseline and a left edge at any width. The change and
// its caption keep to the right edge, so they never move with what else shows.
Item {
  id: root

  property var view: null
  property var quote: null
  property var calendars: null
  // The line under the price names the newest trade of all, by the day's
  // clock, against the quote's close.
  property var day: null
  property var latest: null
  property var freshness: null
  property Look look
  // The line under the price takes its unit.
  property string changeMode: "pct"
  property bool scrubbing: false
  // By which an overnight trade is old.
  property int now: 0
  property string symbol: ""
  // The dashed line's legend on a range or while scrubbing.
  property string baselineText: ""
  property int priceSize: Style.font.displayLarge * 2
  // Another stock's figures change at once, where they stand, since numbers
  // are read; while it arrives (`ChartMotion.arrival`, 0 to 1), no roll starts.
  property real arrival: 1
  // Closing, a roll holds through the fade and lands at the next open
  // (`settle`); hidden while open, it lands at once; either way none starts.
  property bool still: false
  property bool seen: true
  function settle() {
    rollAnim.stop()
    roll = 1
    commitRollers()
  }
  function commitRollers() {
    price.commit()
    changeText.commit()
    captionMove.commit()
  }
  onStillChanged: if (still && rollAnim.running) rollAnim.pause()
  onSeenChanged: if (!seen) Qt.callLater(function() { if (!root.seen && !root.still) root.settle() })

  // When the price on show ticks, its changed digits roll, up on a rise and
  // down on a fall, and the move and its caption with them (`RollingText`).
  // Never in retro, whose cells change in place, nor as the first price
  // comes, a scrub, another stock or a new open brings another.
  property real roll: 1
  property bool rollUp: true
  property var lastPrice: null
  property bool destroying: false
  Component.onDestruction: { destroying = true; rollAnim.stop() }
  onPriceTextChanged: if (!destroying) Qt.callLater(takePrice)
  function takePrice() {
    if (destroying) return
    var was = lastPrice
    var value = Format.shownNumber(priceText)
    lastPrice = { symbol: symbol, text: priceText, value: value, scrubbing: scrubbing }
    if (!was || was.text === priceText) {
      if (!rollAnim.running) commitRollers()
      else {
        if (changeText.dirty) changeText.commit()
        if (captionMove.dirty) captionMove.commit()
      }
      return
    }
    rollAnim.stop()
    roll = 1
    if (still || !seen || look.retro || scrubbing || was.scrubbing || was.symbol !== symbol || arrival < 1
      || !isFinite(value) || !isFinite(was.value) || value === was.value) {
      commitRollers()
      return
    }
    if (!price.dirty) price.commit(); else price.dirty = false
    if (!changeText.dirty) changeText.commit(); else changeText.dirty = false
    if (!captionMove.dirty) captionMove.commit(); else captionMove.dirty = false
    rollUp = value > was.value
    rollAnim.start()
  }
  NumberAnimation {
    id: rollAnim
    target: root
    property: "roll"
    from: 0
    to: 1
    duration: Layout.duration(Style, Layout.SWITCH_MS)
    easing.type: Easing.OutCubic
    onFinished: root.commitRollers()
  }
  // It ends once the price's digits are within half a pixel of their place,
  // which no frame after would show.
  onRollChanged: if (rollAnim.running && (1 - roll) * price.inkHeight < 0.5) settle()

  // The newest price since the close, when it is on top. None once its quote
  // is gone, as a failed preview's is.
  readonly property var newest: quote && view && view.newest ? view.newest : null
  readonly property bool newestOld: Figures.newestStale(newest, now)
  // The line under the price and the caption under the change, one rule at
  // every hour (`Figures.heroLines`): the close before the price on top, and
  // the move's name with the same move in the other unit. A scrub's price is
  // a past one, so the line rests and the baseline's legend takes its place.
  readonly property var lines: Figures.heroLines(quote, view, latest, now, day, calendars, changeMode, scrubbing)
  readonly property var extended: lines.close
  // The part since the close goes whole or not at all, and first: the
  // caption keeps its room.
  readonly property var since: extended && extended.since ? extended.since : null
  readonly property real coreWidth: [extendedLabel, extendedTime, extendedPrice, extendedMove]
    .reduce(function(sum, text) { return sum + (text.text !== "" ? text.implicitWidth + extendedLine.spacing : 0) }, 0)
  readonly property bool sinceShown: !!since
    && coreWidth + sinceLabel.implicitWidth + sinceMove.implicitWidth + extendedLine.spacing + Style.space(12) + captionLine.implicitWidth <= width
  readonly property string priceText: view ? view.priceText
    : (freshness && freshness.state === "failed" ? "—" : "…")
  readonly property var caption: lines.caption
  // Drawn only clear of the strip's left side, so the two never meet.
  readonly property real captionRoom: width - Style.space(12)
    - Math.max(extendedLine.visible ? extendedLine.implicitWidth : 0, baselineLegend.visible ? baselineLegend.implicitWidth : 0)

  readonly property int gap: Style.space(28)
  // A whole number of retro cells, so both renderers land on the same rows.
  readonly property real naturalInk: -digitInk.tightBoundingRect.y
  readonly property int naturalCell: Math.max(1, Math.floor(naturalInk / 5))
  readonly property int boxHeight: naturalCell * 5
  // From the price itself: the hidden look's digits draw nothing.
  readonly property int cells: Cells.blockCells(priceText).columns
  readonly property real priceRoom: Math.max(1, width - gap - changeText.implicitWidth)
  // The largest cell at which each renderer fits the room the change leaves.
  readonly property int fittedCell: Math.max(1, Math.min(naturalCell,
    Math.floor(priceRoom * naturalInk / (5 * Math.max(1, priceInk.advanceWidth))),
    Math.floor(priceRoom / Math.max(1, cells))))
  readonly property int digitHeight: fittedCell * 5
  readonly property int fittedSize: Math.max(1, Math.round(priceSize * digitHeight / naturalInk))
  // How far into their box the smooth digits' ink starts: pulled left by it,
  // it starts on the band's edge, as the retro cells do.
  readonly property real inkLeft: priceInk.tightBoundingRect.x * fittedSize / priceSize
  property string readout: ""
  // A scrub, a load or a warning, which the reader is after.
  property bool bright: false
  property bool offersRetry: false
  signal retryRequested()

  // The chart's low and high (`Figures.endMarks`), said at rest at the right
  // of the exchange. What the reader is after takes their place, and a quiet
  // readout stands beside them. A price is never cut: with no room for the
  // whole, the dates shorten, then go, and then the two go together.
  property var endMarks: null
  readonly property real endsGap: Style.space(14)
  readonly property real endsRoom: width - meta.implicitWidth - endsGap - (stamp.width > 0 ? stamp.width + endsGap : 0)
  readonly property int endsForm: !endMarks || bright ? -1
    : [0, 1, 2].findIndex(function(form) { return endsWidth(form) <= endsRoom })
  function endDate(mark, form) {
    return !mark ? "" : form === 0 ? mark.date : form === 1 ? History.shorterDate(mark.date) : ""
  }
  function endsWidth(form) {
    return [["Low", endMarks.low], ["High", endMarks.high]].reduce(function(sum, end) {
      var date = endDate(end[1], form)
      return sum + plainMetrics.advanceWidth(end[0]) + Style.space(5) + captionMetrics.advanceWidth(end[1].price)
        + (date ? Style.space(5) + plainMetrics.advanceWidth(date) : 0)
    }, endsGap)
  }

  // The price starts below a fixed caption line, even on a live quote
  // with no timestamp. Only the listing yields to a longer readout.
  readonly property int overlineHeight: Math.ceil(captionMetrics.height) + Style.space(5)
  readonly property int baselineY: overlineHeight + boxHeight

  StonksText {
    id: meta
    objectName: "listingMeta"
    anchors.left: parent.left
    width: Math.max(0, stamp.x - Style.space(8))
    text: root.quote ? Figures.listingMeta(root.quote) : ""
    color: root.look.dim
    font: captionMetrics.font
    elide: Text.ElideRight
  }
  StonksText {
    id: stamp
    objectName: "listingNote"
    anchors.right: parent.right
    anchors.rightMargin: root.offersRetry ? retry.width + Style.space(10) : 0
    width: Math.min(implicitWidth, Math.max(0, root.width - anchors.rightMargin))
    text: root.readout
    horizontalAlignment: Text.AlignRight
    color: root.bright ? root.look.foreground : root.look.dim
    font: captionMetrics.font
    elide: Text.ElideLeft
  }
  Row {
    objectName: "chartEnds"
    visible: root.endsForm >= 0
    anchors.right: stamp.left
    anchors.rightMargin: stamp.width > 0 ? root.endsGap : 0
    spacing: root.endsGap
    End { objectName: "lowEnd"; name: "Low"; mark: root.endMarks ? root.endMarks.low : null; date: root.endDate(mark, root.endsForm); look: root.look }
    End { objectName: "highEnd"; name: "High"; mark: root.endMarks ? root.endMarks.high : null; date: root.endDate(mark, root.endsForm); look: root.look }
  }
  StonksButton {
    id: retry
    objectName: "rangeRetry"
    visible: root.offersRetry
    anchors.right: parent.right
    anchors.verticalCenter: stamp.verticalCenter
    look: root.look
    verticalPadding: Style.space(3)
    text: "Retry"
    onClicked: root.retryRequested()
  }
  // Below the retro comma's tail, one cell under the baseline, in both looks,
  // so the look moves nothing.
  readonly property int captionDrop: naturalCell + Style.space(4) + Math.ceil(captionMetrics.capitalHeight)

  property bool changeCycles: true
  signal changeClicked()

  implicitHeight: baselineY + captionDrop + Math.ceil(captionMetrics.descent)
  implicitWidth: parent ? parent.width : 0
  height: implicitHeight
  width: parent ? parent.width : implicitWidth

  TextMetrics {
    id: digitInk
    font.family: root.look.fontFamily
    font.pixelSize: root.priceSize
    font.bold: true
    text: "0123456789"
  }

  TextMetrics {
    id: priceInk
    font.family: root.look.fontFamily
    font.pixelSize: root.priceSize
    font.bold: true
    font.letterSpacing: -1
    text: root.priceText
  }

  FontMetrics {
    id: captionMetrics
    font.family: root.look.fontFamily
    font.pixelSize: Style.font.caption
    font.bold: true
  }

  FontMetrics {
    id: plainMetrics
    font.family: root.look.fontFamily
    font.pixelSize: Style.font.caption
  }

  RollingText {
    id: price
    visible: !root.look.retro
    x: -Math.round(root.inkLeft)
    y: root.baselineY - baselineOffset
    text: root.priceText
    // An old night's price dims, as its line did.
    color: root.newestOld ? root.look.dim : root.look.foreground
    font.family: root.look.fontFamily
    font.pixelSize: root.fittedSize
    font.bold: true
    font.letterSpacing: -1
    roll: root.roll
    up: root.rollUp
  }

  BlockDigits {
    objectName: "retroPrice"
    visible: root.look.retro
    y: root.baselineY - baselineOffset
    // Hidden, it rests, or a scrub in smooth would repaint it every step.
    text: root.look.retro ? root.priceText : ""
    cell: root.fittedCell
    color: root.newestOld ? root.look.dim : root.look.foreground
    ghostColor: root.look.ghost
  }

  RollingText {
    id: changeText
    objectName: "changeText"
    anchors.right: parent.right
    y: root.baselineY - baselineOffset
    text: Format.lookSigns(root.lines.move, root.look.retro)
    onTextChanged: Qt.callLater(root.takePrice)
    // An old night's move dims with its price.
    color: root.newestOld ? root.look.dim : root.look.toneColor(root.view ? root.view.tone : "flat")
    font.family: root.look.fontFamily
    font.pixelSize: Style.font.display
    font.bold: true
    roll: root.roll
    up: root.rollUp
    // A range's change is always its percentage, so only the day's cycles.
    MouseArea {
      anchors.fill: parent
      enabled: root.changeCycles
      cursorShape: Qt.PointingHandCursor
      onClicked: root.changeClicked()
    }
  }

  // The line under the price on the left, always in the same place and
  // shape; the change's caption on the right. An old trade is drawn dim,
  // price and change too, so it reads as old beside a fresh one.
  Row {
    id: extendedLine
    readonly property bool old: !!root.extended && root.extended.stale
    visible: root.extended !== null
    y: root.baselineY + root.captionDrop - extendedLabel.baselineOffset
    spacing: Style.space(6)

    StonksText {
      id: extendedLabel
      text: root.extended ? Figures.stripLabel(root.extended.label) : ""
      color: root.look.dim
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.caption
      font.letterSpacing: 0
    }
    StonksText {
      id: extendedTime
      visible: text !== ""
      text: root.extended ? root.extended.time : ""
      color: root.look.dim
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.caption
      font.letterSpacing: 0
    }
    StonksText {
      id: extendedPrice
      visible: text !== ""
      text: root.extended ? root.extended.price : ""
      color: extendedLine.old ? root.look.dim : root.look.foreground
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.caption
      font.bold: true
    }
    StonksText {
      id: extendedMove
      visible: text !== ""
      text: root.extended ? Format.lookSigns(root.extended.changeText, root.look.retro) : ""
      color: extendedLine.old ? root.look.dim : root.look.toneColor(root.extended ? root.extended.tone : "flat")
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.caption
      font.bold: true
    }
    // The part since the close: · After hours +1.35%.
    StonksText {
      id: sinceLabel
      visible: root.sinceShown
      text: root.since ? "· " + Figures.stripLabel(root.since.label) : ""
      color: root.look.dim
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.caption
      font.letterSpacing: 0
    }
    StonksText {
      id: sinceMove
      visible: root.sinceShown
      text: root.since ? Format.lookSigns(root.since.changeText, root.look.retro) : ""
      color: root.look.toneColor(root.since ? root.since.tone : "flat")
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.caption
      font.bold: true
    }
  }

  StonksText {
    id: baselineLegend
    visible: (root.scrubbing || root.extended === null) && root.baselineText !== ""
    y: root.baselineY + root.captionDrop - baselineOffset
    text: root.baselineText
    color: root.look.dim
    font.family: root.look.fontFamily
    font.pixelSize: Style.font.caption
    font.letterSpacing: 0
  }

  Row {
    id: captionLine
    visible: (root.caption.label !== "" || root.caption.changeText !== "") && implicitWidth <= root.captionRoom
    anchors.right: parent.right
    y: root.baselineY + root.captionDrop - captionLabel.baselineOffset
    spacing: Style.space(6)

    StonksText {
      id: captionLabel
      visible: text !== ""
      text: Figures.stripLabel(root.caption.label)
      color: root.look.dim
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.caption
      font.letterSpacing: 0
    }
    // The move dims with an old night's price, and rolls with the price.
    RollingText {
      id: captionMove
      visible: text !== ""
      text: Format.lookSigns(root.caption.changeText, root.look.retro)
      onTextChanged: Qt.callLater(root.takePrice)
      color: root.newestOld ? root.look.dim : root.look.toneColor(root.caption.tone)
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.caption
      font.bold: true
      roll: root.roll
      up: root.rollUp
    }
  }

  // An end the newest price has reached takes its colour.
  component End: Row {
    id: end
    property string name: ""
    property var mark: null
    property string date: ""
    property Look look
    spacing: Style.space(5)
    StonksText {
      text: end.name
      color: end.look.dim
      font.family: end.look.fontFamily
      font.pixelSize: Style.font.caption
    }
    StonksText {
      text: end.mark ? end.mark.price : ""
      color: end.mark && end.mark.tone !== "" ? end.look.toneColor(end.mark.tone) : end.look.foreground
      font.family: end.look.fontFamily
      font.pixelSize: Style.font.caption
      font.bold: true
    }
    StonksText {
      visible: text !== ""
      text: end.date
      color: end.look.dim
      font.family: end.look.fontFamily
      font.pixelSize: Style.font.caption
    }
  }

  component RollingText: Item {
    id: rollText

    property string text: ""
    property font font
    property color color
    // The roll, 0 to 1, which the surface starts as the figure ticks.
    property real roll: 1
    property bool up: true

    // The text before the last change, which a roll starts from.
    property string before: ""
    property string latest: ""
    property bool dirty: false
    onTextChanged: {
      if (!dirty) before = latest
      latest = text
      dirty = true
    }
    Component.onCompleted: {
      before = text
      latest = text
      dirty = false
    }
    function commit() {
      before = text
      dirty = false
    }

    readonly property bool rolling: roll < 1 && before !== "" && before !== text
    readonly property var glyphs: rolling ? Format.rolledGlyphs(before, text) : ({ arriving: [], leaving: [] })

    implicitWidth: label.implicitWidth
    implicitHeight: label.implicitHeight
    baselineOffset: label.baselineOffset

    FontMetrics { id: metrics; font: rollText.font }
    // Where the character at `at` of `text` starts, as the whole line sets it:
    // the advance counts the letter spacing.
    function place(text, at) {
      return metrics.advanceWidth(text.slice(0, at))
    }
    // A glyph rolls within the figures' own ink, from a digit's top to the
    // foot of a comma's tail, so nothing it passes shows a stray digit.
    TextMetrics { id: ink; font: rollText.font; text: "0123456789,.%+-" }
    readonly property real inkTop: Math.floor(label.baselineOffset + ink.tightBoundingRect.y) - 1
    readonly property real inkHeight: Math.ceil(label.baselineOffset + ink.tightBoundingRect.y + ink.tightBoundingRect.height) + 1 - inkTop

    StonksText {
      id: label
      visible: !rollText.rolling
      text: rollText.text
      color: rollText.color
      font: rollText.font
    }

    Repeater {
      model: rollText.glyphs.arriving
      RollingGlyph {
        required property var modelData
        owner: parent
        glyph: modelData.glyph
        from: owner.text
        at: modelData.at
        offset: modelData.rolls ? (owner.up ? 1 : -1) * (1 - owner.roll) : 0
      }
    }

    Repeater {
      model: rollText.glyphs.leaving
      RollingGlyph {
        required property var modelData
        owner: parent
        glyph: modelData.glyph
        from: owner.before
        at: modelData.at
        offset: (owner.up ? -1 : 1) * owner.roll
      }
    }
  }

  component BlockDigits: Canvas {
    id: digits

    property string text: ""
    property real cell: 8
    // A pixel of the screen it draws on, or of the picture it is grabbed into.
    property real gap: 1
    property color color: Commons.Color.foreground
    property color ghostColor: "transparent"

    readonly property var grid: Cells.blockCells(text)
    baselineOffset: 5 * cell

    width: grid.columns * cell
    height: 6 * cell

    property bool dirty: false
    function repaint() {
      if (visible) { dirty = false; requestPaint() }
      else dirty = true
    }
    onVisibleChanged: if (visible && dirty) { dirty = false; requestPaint() }
    onGridChanged: repaint()
    onCellChanged: repaint()
    onGapChanged: repaint()
    onColorChanged: repaint()
    onGhostColorChanged: repaint()

    onPaint: {
      var ctx = getContext("2d")
      ctx.clearRect(0, 0, width, height)
      var cells = grid.cells
      // Unlit slots first, so a seam inside a lit cell shows the ghost, not the
      // background.
      ctx.fillStyle = ghostColor
      for (var i = 0; i < cells.length; i++) ctx.fillRect(cells[i].x * cell, cells[i].y * cell, cell, cell)
      ctx.fillStyle = color
      for (var j = 0; j < cells.length; j++) {
        if (!cells[j].lit) continue
        ctx.fillRect(cells[j].x * cell, cells[j].y * cell, Math.max(gap, cell - gap), Math.max(gap, cell - gap))
      }
    }
  }

  component RollingGlyph: Item {
    id: glyphCell
    required property var owner
    property string glyph: ""
    property string from: ""
    property int at: 0
    property real offset: 0
    x: owner.place(from, at)
    y: owner.inkTop
    width: owner.place(from, at + 1) - x
    height: owner.inkHeight
    clip: offset !== 0
    StonksText {
      y: glyphCell.offset * glyphCell.height - glyphCell.owner.inkTop
      text: glyphCell.glyph
      color: glyphCell.owner.color
      font: glyphCell.owner.font
    }
  }
}
