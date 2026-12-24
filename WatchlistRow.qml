pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import "Cells.js" as Cells
import "Chart.js" as Chart
import "Figures.js" as Figures
import "Market.js" as Market
import "Format.js" as Format
import "Layout.js" as Layout

// A compact quote row delegate for Watchlist's native ListView: symbol over
// name on the left, price over change on the right, and the day line between.
Rectangle {
  id: row
  objectName: "watchlistRow"

  property string symbol: ""
  property bool lineSeen: false
  signal lineDrawn(string drawnSymbol)
  property var quote: null
  property var view: null
  property string status: "loading"
  property bool pinned: false
  property bool featuredRow: false
  property bool cursor: false
  property bool removable: false
  property Look look
  property bool overlay: false
  property bool lifted: false
  property real dragShift: 0
  property bool dragShiftAnim: false
  property real shift: 0
  property bool listAnimating: false
  property real menuCovers: 0
  property real scrubX: -1
  property real reveal: 1
  property var calendars: null

  readonly property bool holdingDrag: mouse.dragged
  readonly property bool moving: lifted || listAnimating || dragShift !== 0 || shiftAnim.running || sortArriveAnim.running || Math.abs(shift) >= 0.5
  z: lifted ? 100 : folding ? -1 : moving ? 1 : 0
  function syncLiftedOpacity() {
    if (overlay) { if (!folding) opacity = 1; return }
    if (!folding) opacity = lifted ? 0 : 1
  }
  onLiftedChanged: syncLiftedOpacity()
  onOverlayChanged: syncLiftedOpacity()

  Behavior on dragShift {
    enabled: row.dragShiftAnim && Layout.duration(Style, 160) > 0
    NumberAnimation { duration: Layout.duration(Style, 160); easing.type: Easing.OutCubic }
  }

  NumberAnimation { id: shiftAnim; target: row; property: "shift"; to: 0; easing.type: Easing.OutCubic }
  ParallelAnimation {
    id: sortArriveAnim
    NumberAnimation { target: row; property: "shift"; to: 0; duration: Layout.duration(Style, 220); easing.type: Easing.OutCubic }
    NumberAnimation { target: row; property: "opacity"; to: 1; duration: Layout.duration(Style, 220); easing.type: Easing.OutCubic }
  }
  NumberAnimation { id: joinAnim; target: row; property: "opacity"; from: 0; to: 1; duration: Layout.duration(Style, 160); easing.type: Easing.Bezier; easing.bezierCurve: Layout.curve(Style) }

  function carry(fromShift, ms) {
    var d = Layout.duration(Style, ms || 160)
    shiftAnim.stop(); sortArriveAnim.stop()
    if (d <= 0 || Math.abs(fromShift) < 0.5) { shift = 0; return }
    shift = fromShift
    shiftAnim.duration = d
    shiftAnim.restart()
  }
  function sortGlide(fromShift) { carry(fromShift, 220) }
  function sortArrive(fromShift) {
    var d = Layout.duration(Style, 220)
    shiftAnim.stop(); sortArriveAnim.stop(); joinAnim.stop()
    if (d <= 0) { shift = 0; opacity = 1; return }
    shift = fromShift
    opacity = 0
    sortArriveAnim.restart()
  }
  function join() {
    var d = Layout.duration(Style, 160)
    joinAnim.stop(); sortArriveAnim.stop()
    if (d <= 0) { opacity = 1; return }
    opacity = 0
    joinAnim.restart()
  }

  // Folding removal: 120 ms bottom-up collapse on a transient ghost row.
  property bool folding: false
  property real folded: 1
  transform: [
    Scale { yScale: row.folded },
    Translate { y: row.overlay ? 0 : row.dragShift + row.shift }
  ]

  // Cached last rendered snapshot so a row folding out after Service drops
  // its quote keeps its price, detail, and sparkline for all 120 ms.
  property var heldSnapshot: null
  function captureSnapshot() {
    if (!overlay && !folding && quote && view)
      heldSnapshot = { quote: quote, day: day, view: view, status: status, freshness: freshness, newestOld: newestOld, scrubX: scrubX }
  }
  onQuoteChanged: captureSnapshot()
  onViewChanged: captureSnapshot()
  onDayChanged: captureSnapshot()
  onFreshnessChanged: captureSnapshot()

  function startFold() {
    if (folding || lifted) return
    var snap = quote && view
      ? { quote: quote, day: day, view: view, status: status, freshness: freshness, newestOld: newestOld, scrubX: scrubX }
      : heldSnapshot
    if (snap) {
      quote = snap.quote; day = snap.day; view = snap.view; status = snap.status; freshness = snap.freshness
      newestOld = snap.newestOld; scrubX = snap.scrubX
    }
    folding = true
    foldAnim.restart()
  }
  function endFold() {
    if (!folding) return
    foldAnim.stop()
    folding = false
    folded = 1
    opacity = 1
  }
  ParallelAnimation {
    id: foldAnim
    NumberAnimation { target: row; property: "folded"; to: 0; duration: Layout.duration(Style, 120); easing.type: Easing.OutCubic }
    NumberAnimation { target: row; property: "opacity"; to: 0; duration: Layout.duration(Style, 120); easing.type: Easing.OutCubic }
    onFinished: row.endFold()
  }

  function settle() {
    endFold()
    shiftAnim.stop()
    sortArriveAnim.stop()
    joinAnim.stop()
    shift = 0
    if (!lifted || overlay) opacity = 1
    drawIn.stop()
    reveal = 1
    removeFade.stop()
    removeShown = removable ? 1 : 0
  }
  function pause() {
    if (foldAnim.running) foldAnim.pause()
    if (shiftAnim.running) shiftAnim.pause()
    if (sortArriveAnim.running) sortArriveAnim.pause()
    if (joinAnim.running) joinAnim.pause()
    if (drawIn.running) drawIn.pause()
    if (removeFade.running) removeFade.pause()
  }

  property real removeShown: 0
  onRemovableChanged: {
    var target = removable ? 1 : 0
    if (Layout.duration(Style, 96) <= 0) {
      removeFade.stop()
      removeShown = target
      return
    }
    removeFade.to = target
    removeFade.restart()
  }
  NumberAnimation { id: removeFade; target: row; property: "removeShown"; duration: Layout.duration(Style, 96); easing.type: Easing.OutCubic }

  property bool inSight: false
  property bool inView: false
  property bool hadLine: false
  function drawLineIn() {
    reveal = 0
    drawIn.restart()
  }
  NumberAnimation { id: drawIn; target: row; property: "reveal"; from: 0; to: 1; duration: Layout.duration(Style, 320); easing.type: Easing.OutCubic }

  Component.onCompleted: {
    removeShown = removable ? 1 : 0
    hadLine = lineSeen || !!geometry
    if (!!geometry && inView && !lineSeen && symbol !== "") {
      drawLineIn()
      lineSeen = true
      lineDrawn(symbol)
    } else if (!!geometry && inView && symbol !== "") {
      lineSeen = true
      lineDrawn(symbol)
    }
  }
  onGeometryChanged: {
    var arrived = !!geometry && !hadLine
    hadLine = !!geometry
    if (arrived && !lineSeen && inView) drawLineIn()
    if (!!geometry && inView && symbol !== "") {
      lineSeen = true
      lineDrawn(symbol)
    }
  }

  signal unpinRequested(real x, real y, bool second)
  signal featureRequested(real x, real y, bool second)
  signal menuRequested(real x, real y, bool second)
  signal removePressed(real x, real y, bool second)
  signal removeReleased(real x, real y)
  signal listsRequested(real x, real y, bool second)
  signal dragStarted(real y)
  signal dragMoved(real y)
  signal dragEnded()
  signal dragCanceled()

  property var day: null
  readonly property var geometry: day && day.points.length ? Chart.chartGeometry(day, calendars) : null

  readonly property color trend: !view || view.tone === "flat" ? look.dim : view.tone === "up" ? look.upColor : look.downColor
  property bool newestOld: false
  property bool overnightList: false
  property int minuteNow: 0
  property var freshness: null
  property bool sourceDown: false
  readonly property var shownFreshness: sourceDown ? Market.quietFreshness(freshness) : freshness
  readonly property bool beforeFirst: !!view && !!view.beforeFirst
  readonly property bool showRestingNotes: scrubX < 0 && !beforeFirst
  readonly property bool warns: showRestingNotes && Market.freshnessWarns(shownFreshness)
  readonly property string freshnessNote: quote && showRestingNotes ? Market.freshnessText(shownFreshness, quote, calendars) : ""
  readonly property string rowNote: showRestingNotes ? Figures.rowNote(quote, view, overnightList, minuteNow) : ""
  readonly property string rowName: view ? view.name : ""
  readonly property string noteTag: freshnessNote !== "" && !warns
    ? Format.sentenceCase(freshnessNote)
    : (freshnessNote === "" ? rowNote : "")
  readonly property string detail: quote
    ? (warns && freshnessNote !== "" ? "! " + Format.sentenceCase(freshnessNote) : rowName)
    : sourceDown ? "" : (status === "failed" ? "! No data for this symbol" : warns ? "! No data" : "Loading…")
  readonly property string detailTag: quote && noteTag !== ""
    ? (detail !== "" ? " · " : "") + noteTag : ""

  property real scrollWidth: 0
  readonly property int sparkWidth: Style.space(72)
  readonly property int priceWidth: Style.space(96)
  readonly property int gap: Style.space(10)
  readonly property int inset: Math.max(0, Math.floor((height - Style.space(32)) / 2))
  radius: look.retro ? 0 : Style.cornerRadius
  readonly property color fill: lifted ? Style.pressedFillFor(look.foreground, Commons.Color.accent)
    : featuredRow ? Style.selectedFillFor(look.foreground, Commons.Color.accent)
    : cursor ? Style.hoverFillFor(look.foreground, Commons.Color.accent) : "transparent"
  readonly property bool highlighted: featuredRow && !lifted
  color: highlighted ? "transparent" : fill
  border.width: lifted ? 1 : cursor && !highlighted ? Style.hoverBorderWidth : 0
  border.color: lifted ? Style.normalBorderFor(look.foreground, Commons.Color.accent)
    : Style.hoverBorderFor(look.foreground, Commons.Color.accent)

  Behavior on color { ColorAnimation { duration: Layout.duration(Style, 60) } }

  Rectangle {
    z: -1
    anchors.fill: parent
    radius: row.radius
    visible: row.moving && !row.highlighted
    color: row.look.ground
  }

  Loader {
    x: row.width - row.gap - row.priceWidth - row.gap - row.sparkWidth
    width: row.sparkWidth
    height: Style.space(22)
    anchors.verticalCenter: parent.verticalCenter
    sourceComponent: row.look.retro ? cellsLine : smoothLine
  }

  Component {
    id: smoothLine
    SmoothChart.Sparkline {
      geometry: row.geometry
      up: row.view ? row.view.dayUp : null
      upColor: row.look.upColor
      downColor: row.look.downColor
      lineColor: row.look.dim
      baselineColor: row.look.dimmer
      cursorX: row.scrubX
      reveal: row.reveal
    }
  }

  Component {
    id: cellsLine
    RetroChart {
      geometry: row.geometry
      up: row.view ? row.view.dayUp : null
      upColor: row.look.upColor
      downColor: row.look.downColor
      baselineColor: row.look.dimmer
      hairlineColor: row.look.foreground
      ground: Qt.tint(row.look.ground, row.fill)
      pixel: 2
      gap: 1
      bells: false
      scrubX: row.scrubX
      reveal: row.reveal
    }
  }

  StonksText {
    id: symbolText
    visible: y >= row.menuCovers
    x: row.gap
    y: row.inset
    text: row.symbol
    width: Math.min(implicitWidth, Math.max(0, detailText.width - Style.space(4) - removeButton.width - (row.pinned ? pinButton.width : 0)))
    elide: Text.ElideRight
    color: row.look.foreground
    font.family: row.look.fontFamily
    font.pixelSize: Style.font.body
    font.bold: true
  }

  TextMetrics { id: tagMetrics; font: detailText.font; text: row.detailTag }
  TextMetrics {
    id: nameMetrics
    font: detailText.font
    text: row.detailTag !== "" ? row.detail : ""
    elide: Text.ElideRight
    elideWidth: Math.max(0, detailText.width - Math.ceil(tagMetrics.advanceWidth))
  }

  StonksText {
    id: detailText
    visible: y >= row.menuCovers
    x: row.gap
    anchors.bottom: parent.bottom
    anchors.bottomMargin: row.inset
    width: row.width - x - row.priceWidth - row.gap * 2 - row.sparkWidth - row.gap
    text: row.detailTag === "" ? row.detail
      : (row.detail === "" ? "" : nameMetrics.elidedText.replace(/ (\u2026|\.\.\.)$/, "$1")) + row.detailTag
    color: row.warns ? row.look.foreground : row.look.dim
    font.family: row.look.fontFamily
    font.pixelSize: Style.font.bodySmall
    font.bold: row.warns
    elide: Text.ElideRight
  }

  component RowAction: Item {
    id: action
    required property string glyph
    required property var sprite
    required property bool pressed
    width: Style.space(22)
    height: width
    y: Math.round(symbolText.y + (symbolText.height - height) / 2)
    function hit(px, py) { return visible && px >= x && px < x + width && py >= y && py < y + height }
    readonly property bool hovered: mouse.containsMouse && hit(mouse.mouseX, mouse.mouseY)
    property color ink: hovered ? row.look.foreground : row.look.dim
    Behavior on ink { ColorAnimation { duration: Layout.duration(Style, 60) } }

    Rectangle {
      anchors.fill: parent
      anchors.margins: Style.space(2)
      radius: row.look.retro ? 0 : Style.cornerRadius
      color: action.hovered && mouse.pressed && action.pressed && !mouse.dragged ? Style.pressedFillFor(row.look.foreground, Commons.Color.accent)
        : action.hovered ? Style.hoverFillFor(row.look.foreground, Commons.Color.accent) : "transparent"
      Behavior on color { ColorAnimation { duration: Layout.duration(Style, 60) } }
    }

    StonksText {
      visible: !row.look.retro
      anchors.centerIn: parent
      text: action.glyph
      color: action.ink
      font.family: row.look.fontFamily
      font.pixelSize: Style.font.body
    }

    Loader {
      anchors.centerIn: parent
      active: action.visible && row.look.retro
      sourceComponent: Component {
        Animals.Sprite {
          width: columns * 2; height: rows * 2
          columns: action.sprite[0].length; rows: action.sprite.length
          pixels: Cells.spritePixels(action.sprite)
          color: action.ink
        }
      }
    }
  }

  RowAction {
    id: pinButton
    objectName: "rowPin"
    visible: row.pinned && symbolText.visible
    x: Math.round(symbolText.x + symbolText.width + Style.space(4))
    pressed: mouse.pressedOnPin
    glyph: "󰤱"
    sprite: Cells.PIN_SPRITE
  }

  RowAction {
    id: removeButton
    objectName: "rowRemove"
    visible: (row.removable || row.removeShown > 0) && symbolText.visible
    opacity: row.removeShown
    x: pinButton.x + (row.pinned ? pinButton.width : 0)
    pressed: mouse.pressedOnRemove
    glyph: "󰅖"
    sprite: Cells.REMOVE_SPRITE
  }

  StonksText {
    x: row.width - row.gap - row.priceWidth
    y: row.beforeFirst ? Math.round((row.height - height) / 2) : row.inset
    width: row.priceWidth
    horizontalAlignment: Text.AlignRight
    text: row.view ? row.view.priceText : ""
    color: row.beforeFirst || row.newestOld ? row.look.dim : row.look.foreground
    font.family: row.look.fontFamily
    font.pixelSize: Style.font.body
    fontSizeMode: Text.HorizontalFit
    minimumPixelSize: Math.max(8, Style.font.caption - 2)
    elide: Text.ElideRight
  }

  StonksText {
    x: row.width - row.gap - row.priceWidth
    width: row.priceWidth
    anchors.bottom: parent.bottom
    anchors.bottomMargin: row.inset
    horizontalAlignment: Text.AlignRight
    text: row.view ? Format.lookSigns(row.view.changeLine, row.look.retro) : ""
    color: row.newestOld ? row.look.dim : row.trend
    font.family: row.look.fontFamily
    font.pixelSize: Style.font.body
    font.bold: true
    fontSizeMode: Text.HorizontalFit
    minimumPixelSize: Math.max(8, Style.font.caption - 2)
    elide: Text.ElideRight
  }

  MouseArea {
    id: mouse
    anchors.fill: parent
    anchors.rightMargin: row.scrollWidth
    enabled: !row.overlay && !row.folding
    hoverEnabled: true
    preventStealing: true
    acceptedButtons: Qt.LeftButton | Qt.RightButton
    cursorShape: row.lifted ? Qt.ClosedHandCursor : Qt.PointingHandCursor

    property real pressY: -1
    property bool dragged: false
    property string pressedSymbol: ""
    property bool pressedOnPin: false
    property bool pressedOnRemove: false

    onPressed: function(event) {
      pressedSymbol = row.symbol
      pressY = event.button === Qt.LeftButton ? event.y : -1
      dragged = false
      var plain = event.button === Qt.LeftButton && !(event.modifiers & Qt.ControlModifier)
      pressedOnPin = plain && pinButton.hit(event.x, event.y)
      pressedOnRemove = plain && row.removable && removeButton.hit(event.x, event.y)
      if (pressedOnRemove) {
        var at = mapToItem(null, event.x, event.y)
        row.removePressed(at.x, at.y, false)
      }
    }
    onPositionChanged: function(event) {
      if (dragged) {
        if (row.parent) row.dragMoved(row.mapToItem(row.parent, event.x, event.y).y)
        return
      }
      if (!pressed || pressY < 0 || pressedSymbol !== row.symbol) return
      if (Math.abs(event.y - pressY) < 6) return
      dragged = true
      row.dragStarted(row.mapToItem(row.parent, event.x, pressY).y)
      row.dragMoved(row.mapToItem(row.parent, event.x, event.y).y)
    }
    onReleased: function(event) {
      if (dragged) {
        dragged = false
        row.dragEnded()
        return
      }
      if (pressedOnRemove && pressedSymbol === row.symbol && event.x >= 0 && event.x < width && event.y >= 0 && event.y < height && row.removable && removeButton.hit(event.x, event.y)) {
        var at = mapToItem(null, event.x, event.y)
        row.removeReleased(at.x, at.y)
      }
    }
    onCanceled: {
      if (dragged) {
        dragged = false
        row.dragCanceled()
      }
      pressedSymbol = ""
    }
    function act(event, second) {
      if (dragged || pressedSymbol === "" || pressedSymbol !== row.symbol) return
      if (event.x < 0 || event.x >= width || event.y < 0 || event.y >= height) return
      var at = mapToItem(null, event.x, event.y)
      if (event.button === Qt.RightButton) row.menuRequested(at.x, at.y, second)
      else if (event.modifiers & Qt.ControlModifier) row.listsRequested(at.x, at.y, second)
      else if (pressedOnPin) { if (pinButton.hit(event.x, event.y)) row.unpinRequested(at.x, at.y, second) }
      else if (pressedOnRemove) return
      else if (event.button === Qt.LeftButton) row.featureRequested(at.x, at.y, second)
    }
    onClicked: function(event) { act(event, false) }
    onDoubleClicked: function(event) {
      if (pressedSymbol === "" || pressedSymbol !== row.symbol) return
      if (pressedOnRemove) {
        var at = mapToItem(null, event.x, event.y)
        row.removePressed(at.x, at.y, true)
      } else act(event, true)
    }
  }
}
