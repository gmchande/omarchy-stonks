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
  property var entry: null
  property var newestTrade: null
  property int now: 0
  property int owedSince: 0
  property bool isAsking: false
  property bool isNightFailed: false
  property var fixedFreshness: null
  property string status: entry ? entry.status : "loading"
  property bool pinned: false
  property bool featuredRow: false
  property bool cursor: false
  property bool removable: false
  property bool seen: true
  property Look look
  property bool overlay: false
  property bool lifted: false
  property real dragShift: 0
  property bool dragShiftAnim: false
  property real shift: 0
  property bool listAnimating: false
  property real scrubX: -1
  property real reveal: 1
  property var calendars: null

  readonly property bool holdingDrag: mouse.dragged
  readonly property bool moving: lifted || listAnimating || dragShift !== 0 || shiftAnim.running || arriveAnim.running || Math.abs(shift) >= 0.5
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
  // As the rows it takes the place of fade.
  SequentialAnimation {
    id: arriveAnim
    PauseAnimation { duration: Layout.duration(Style, 40) }
    ParallelAnimation {
      NumberAnimation { target: row; property: "shift"; to: 0; duration: Layout.duration(Style, 180); easing.type: Easing.OutCubic }
      NumberAnimation { target: row; property: "opacity"; to: 1; duration: Layout.duration(Style, 180); easing.type: Easing.OutCubic }
    }
  }
  NumberAnimation { id: joinAnim; target: row; property: "opacity"; from: 0; to: 1; duration: Layout.duration(Style, 160); easing.type: Easing.Bezier; easing.bezierCurve: Layout.curve(Style) }

  function carry(fromShift, ms) {
    var d = Layout.duration(Style, ms || 160)
    shiftAnim.stop(); arriveAnim.stop()
    if (d <= 0 || Math.abs(fromShift) < 0.5) { shift = 0; return }
    shift = fromShift
    shiftAnim.duration = d
    shiftAnim.restart()
  }
  function arrive(fromShift) {
    var d = Layout.duration(Style, 220)
    shiftAnim.stop(); arriveAnim.stop(); joinAnim.stop()
    if (d <= 0) { shift = 0; opacity = 1; return }
    shift = fromShift
    opacity = 0
    arriveAnim.restart()
  }
  function join() {
    var d = Layout.duration(Style, 160)
    joinAnim.stop(); arriveAnim.stop()
    if (d <= 0) { opacity = 1; return }
    opacity = 0
    joinAnim.restart()
  }

  // Set by transient `foldGhostComponent` ghosts; regular delegates allocate no
  // fold animation or Scale transform.
  property bool folding: false
  transform: Translate { y: row.overlay ? 0 : row.dragShift + row.shift }

  // Cached last rendered snapshot so a row folding out after Service drops
  // its quote keeps its price, detail, and sparkline for all 120 ms.
  property var heldSnapshot: null
  function captureSnapshot() {
    if (!overlay && !folding && quote && view)
      heldSnapshot = { quote: quote, line: line, day: day, view: view, status: status, freshness: freshness, newestOld: newestOld, scrubX: scrubX }
  }
  onQuoteChanged: captureSnapshot()
  onViewChanged: captureSnapshot()
  onDayChanged: captureSnapshot()
  onFreshnessChanged: captureSnapshot()

  function settle() {
    shiftAnim.stop()
    arriveAnim.stop()
    joinAnim.stop()
    shift = 0
    if (!lifted || overlay) opacity = 1
    drawIn.stop()
    reveal = 1
    removeFade.stop()
    removeShown = removable ? 1 : 0
  }
  function pause() {
    if (shiftAnim.running) shiftAnim.pause()
    if (arriveAnim.running) arriveAnim.pause()
    if (joinAnim.running) joinAnim.pause()
    if (drawIn.running) drawIn.pause()
    if (removeFade.running) removeFade.pause()
  }

  property real removeShown: 0
  onRemovableChanged: {
    var target = removable ? 1 : 0
    if (Layout.duration(Style, 60) <= 0) {
      removeFade.stop()
      removeShown = target
      return
    }
    removeFade.to = target
    removeFade.restart()
  }
  NumberAnimation { id: removeFade; target: row; property: "removeShown"; duration: Layout.duration(Style, 60); easing.type: Easing.OutCubic }

  property bool inSight: false
  property bool inView: false
  property string drawnSymbol: ""
  function markLineSeen() {
    if (symbol !== "") drawnSymbol = symbol
  }
  function drawLineIn() {
    reveal = 0
    drawIn.restart()
  }
  function maybeDrawIn() {
    if (!geometry || !inView || symbol === "") return
    if (!lineSeen && drawnSymbol !== symbol) drawLineIn()
    drawnSymbol = symbol
    lineDrawn(symbol)
  }
  NumberAnimation { id: drawIn; target: row; property: "reveal"; from: 0; to: 1; duration: Layout.duration(Style, 320); easing.type: Easing.OutCubic }

  Component.onCompleted: {
    removeShown = removable ? 1 : 0
    maybeDrawIn()
  }
  onInViewChanged: maybeDrawIn()
  onGeometryChanged: maybeDrawIn()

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

  property var line: null
  property var day: line ? line.day : null
  readonly property var geometry: line ? line.geometry : (day && day.points.length ? Chart.chartGeometry(day, calendars) : null)

  readonly property color trend: look.toneColor(view ? view.tone : "flat")
  property bool newestOld: false
  property bool overnightList: false
  property int minuteNow: 0
  readonly property var freshness: fixedFreshness !== null ? fixedFreshness
    : Market.freshness(entry, quote, now, owedSince, isAsking, newestTrade, isNightFailed, calendars)
  property bool sourceDown: false
  readonly property var shownFreshness: sourceDown ? Market.quietFreshness(freshness) : freshness
  readonly property bool beforeFirst: !!view && !!view.beforeFirst
  readonly property bool showRestingNotes: scrubX < 0 && !beforeFirst
  readonly property bool warns: showRestingNotes && Market.freshnessWarns(shownFreshness)
  readonly property string freshnessNote: quote && showRestingNotes
    ? Market.freshnessText(warns ? Market.quietFreshness(shownFreshness) : shownFreshness, quote, calendars) : ""
  readonly property string rowNote: showRestingNotes ? Figures.rowNote(quote, view, overnightList, minuteNow, calendars) : ""
  readonly property string rowName: view ? view.name : ""
  readonly property string detailPrefix: quote && warns ? "! " : ""
  readonly property string noteTag: freshnessNote !== "" ? Format.sentenceCase(freshnessNote) : rowNote
  readonly property string detail: quote ? rowName
    : sourceDown ? "" : (status === "failed" ? "! No data for this symbol" : warns ? "! No data" : "Loading…")
  readonly property string detailTag: quote && noteTag !== ""
    ? (detail !== "" ? " · " : "") + noteTag : ""

  property real scrollWidth: 0
  // Half of what a window has past the popup's width: 112 at 560, 192 from 720.
  readonly property int sparkWidth: Math.max(Style.space(72), Math.min(Style.space(192), Math.round((width - Style.space(304)) / 2)))
  readonly property int priceWidth: Style.space(96)
  readonly property int gap: Style.space(10)
  readonly property int inset: Math.max(0, Math.floor((height - Style.space(32)) / 2))
  radius: look.retro ? 0 : Style.cornerRadius
  readonly property color fill: lifted ? Style.pressedFillFor(look.foreground, Commons.Color.accent)
    : featuredRow ? Style.selectedFillFor(look.foreground, Commons.Color.accent)
    : cursor ? Style.hoverFillFor(look.foreground, Commons.Color.accent) : "transparent"
  readonly property bool highlighted: featuredRow && !lifted
  color: highlighted ? "transparent" : fill
  readonly property color hoverBorder: Style.hoverBorderFor(look.foreground, Commons.Color.accent)
  border.width: lifted ? 1 : highlighted ? 0 : Style.hoverBorderWidth
  border.color: lifted ? Style.normalBorderFor(look.foreground, Commons.Color.accent)
    : cursor ? hoverBorder : Util.alpha(hoverBorder, 0)

  Behavior on color { enabled: row.seen; ColorAnimation { duration: Layout.duration(Style, 60) } }
  Behavior on border.color { enabled: row.seen; ColorAnimation { duration: Layout.duration(Style, 60) } }

  Rectangle {
    z: -1
    anchors.fill: parent
    radius: row.radius
    visible: row.moving && !row.highlighted
    color: row.look.ground
  }

  Loader {
    objectName: "rowLine"
    active: !!row.geometry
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
    RetroSparkline {
      geometry: row.geometry
      up: row.view ? row.view.dayUp : null
      upColor: row.look.upColor
      downColor: row.look.downColor
      baselineColor: row.look.dimmer
      hairlineColor: row.look.foreground
      ground: row.look.ground
      pixel: 2
      gap: 1
      scrubX: row.scrubX
      reveal: row.reveal
    }
  }

  StonksText {
    id: symbolText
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

  TextMetrics { id: prefixMetrics; font: detailText.font; text: row.detailPrefix }
  TextMetrics { id: tagMetrics; font: detailText.font; text: row.detailTag }
  TextMetrics {
    id: nameMetrics
    font: detailText.font
    text: row.detailTag !== "" ? row.detail : ""
    elide: Text.ElideRight
    elideWidth: Math.max(0, detailText.width - Math.ceil(prefixMetrics.advanceWidth) - Math.ceil(tagMetrics.advanceWidth))
  }

  StonksText {
    id: detailText
    objectName: "rowDetail"
    x: row.gap
    anchors.bottom: parent.bottom
    anchors.bottomMargin: row.inset
    width: row.width - x - row.priceWidth - row.gap * 2 - row.sparkWidth - row.gap
    readonly property string shownName: row.detailTag === "" ? row.detail
      : (row.detail === "" ? "" : nameMetrics.elidedText.replace(/ (\u2026|\.\.\.)$/, "$1"))
    text: row.detailPrefix + (row.detailTag === "" ? shownName : (shownName !== "" ? shownName + row.detailTag : row.noteTag))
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
    Behavior on ink { enabled: row.seen; ColorAnimation { duration: Layout.duration(Style, 60) } }

    Rectangle {
      anchors.fill: parent
      anchors.margins: Style.space(2)
      radius: row.look.retro ? 0 : Style.cornerRadius
      color: action.hovered && mouse.pressed && action.pressed && !mouse.dragged ? Style.pressedFillFor(row.look.foreground, Commons.Color.accent)
        : action.hovered ? Style.hoverFillFor(row.look.foreground, Commons.Color.accent) : "transparent"
      Behavior on color { enabled: row.seen; ColorAnimation { duration: Layout.duration(Style, 60) } }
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
    visible: row.pinned
    x: Math.round(symbolText.x + symbolText.width + Style.space(4))
    pressed: mouse.pressedOnPin
    glyph: "󰤱"
    sprite: Cells.PIN_SPRITE
  }

  RowAction {
    id: removeButton
    objectName: "rowRemove"
    visible: row.removable || row.removeShown > 0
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
