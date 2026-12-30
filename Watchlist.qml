pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Effects
import QtQuick.Controls as Controls
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Chart.js" as Chart
import "Figures.js" as Figures
import "Settings.js" as Settings
import "Layout.js" as Layout

// Native Qt ListView backed by a keyed ListModel updated via minimal
// remove/move/insert operations (`Layout.syncOrderedModel`), replacing the
// custom Flickable row pool, ReorderDrag, RowPointer, and ViewScrollBar.
ListView {
  id: root

  property var service: null
  property var view: ({ list: "", listKey: "=", order: "manual", reversed: false, changeMode: "pct", rows: [], shown: [], allSymbols: [] })
  property var quotes: ({})
  property var newestTrades: ({})
  property var nights: ({})
  property int dayClock: 0
  property var entries: ({})
  property string featuredSymbol: ""
  property string pinned: ""
  property int scrubShown: 0
  property var caughtEnd: null
  property string changeMode: "pct"
  property int now: 0
  property int minuteNow: 0
  property bool overnightList: false
  property var owed: ({})
  property var asking: ({})
  property var nightFailed: ({})
  property Look look
  property var calendars: null
  property int rowHeight: Style.space(40)
  property int rowGap: Style.space(2)
  property bool surfaceOpen: true
  property bool seen: true
  property real sightHeight: height
  property bool sourceDown: false
  property bool held: false

  property string cursorSymbol: ""
  property string scrolledUnder: ""
  property var displayedSymbols: []
  property var arrangedView: null
  property int transitionMs: 160
  property bool switching: false
  property var seenLines: ({})
  property var places: ({})
  property var listKeys: []
  property var liveDelegates: Object.create(null)
  property var foldingRows: Object.create(null)
  property int delegateRev: 0

  readonly property int rowPitch: rowHeight + rowGap
  function rowSize() { return { pitch: rowPitch, height: rowHeight } }
  function rowsLength() { return Math.max(0, displayedSymbols.length * rowPitch - rowGap) }
  // All row/cursor/scroll math stays 0-based relative to row 0; originY is
  // translated strictly at the ListView contentY boundary so model removals
  // above the viewport never misalign pointer hits, Home, or sight ranges.
  readonly property real maxScroll: Math.max(0, rowsLength() - height)
  readonly property real scrollY: contentY - originY
  function clampScroll(y) { return Math.max(0, Math.min(maxScroll, y)) }
  function clampY(y) { return originY + clampScroll(y) }
  function snappedScroll(y) { return clampScroll(Math.round(y / rowPitch) * rowPitch) }
  function setScrollY(y) { contentY = originY + clampScroll(y) }
  function snapToRow() { takeOver(); setScrollY(snappedScroll(scrollY)) }
  function pageRows() { return Math.max(1, Math.floor((sightHeight + rowGap) / rowPitch) - 1) }
  function wholeInSight(index, top) { return Layout.rowWhole(index, rowSize(), top, sightHeight) }
  function restingTopFor(index, top) { return Layout.restingTop(index, rowSize(), top, sightHeight, rowsLength()) }
  function sameList(a, b) {
    if (!a || !b || a.length !== b.length) return false
    for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
    return true
  }

  property int lastPitch: 0
  property bool keepingCursor: false
  function syncPitch() {
    if (lastPitch > 0 && rowPitch !== lastPitch) {
      keepingCursor = true
      var top = Math.round(headedY / lastPitch)
      var own = cursorSymbol
      lastPitch = rowPitch
      forceLayout()
      takeOver()
      setScrollY(top * rowPitch)
      cursorSymbol = own
      keepCursorInSight()
      keepingCursor = false
      return
    }
    lastPitch = rowPitch
  }
  // Declared before `cursorRow` so font-size pitch/sight changes scroll the
  // cursor back into sight before `cursorRow` re-evaluates.
  onRowHeightChanged: syncPitch()
  onRowPitchChanged: syncPitch()
  property real glideTargetScroll: 0
  readonly property real headedY: glide.running ? glideTargetScroll : scrollY
  onOriginYChanged: if (glide.running) glideTo(glideTargetScroll)
  onSightHeightChanged: keepCursorInSight()
  readonly property string cursorRow: Layout.cursorRow(displayedSymbols, cursorSymbol, cursorSymbol === dragCtl.lifted, featuredSymbol,
    rowSize(), headedY, sightHeight)
  // The row drawn lit: one you chose, or the stock on show. With neither in
  // sight none is, and a key lights the first row whole in sight before
  // another acts on it.
  readonly property string litRow: cursorSymbol !== "" || cursorRow === featuredSymbol ? cursorRow : ""
  function keyRow() {
    if (litRow === "" && cursorRow !== "") { cursorSymbol = cursorRow; keyChosen = true; return "" }
    return litRow
  }
  onHeadedYChanged: letGoUnseen()
  onDisplayedSymbolsChanged: { if (lastSight === 0) Qt.callLater(keepCursorInSight); letGoUnseen() }
  function letGoUnseen() {
    if (keepingCursor) return
    if (cursorSymbol !== "" && !Layout.chosenSeen(displayedSymbols, cursorSymbol, cursorSymbol === dragCtl.lifted, rowSize(), headedY, sightHeight))
      cursorSymbol = ""
  }
  // The room the rows last had, 0 until the opened list has both rows and
  // room: the stock on show is brought into sight as soon as it has.
  property real lastSight: 0
  function keepCursorInSight() {
    if (displayedSymbols.length === 0 || sightHeight < rowHeight) return
    var keep = cursorSymbol !== "" ? (cursorSymbol !== dragCtl.lifted ? cursorSymbol : "") : featuredSymbol
    var at = displayedSymbols.indexOf(keep)
    if (at >= 0 && cursorSymbol === "" && lastSight > 0 && !Layout.rowWhole(at, rowSize(), headedY, lastSight)) at = -1
    if (at >= 0 && !wholeInSight(at, headedY)) {
      var prevKeeping = keepingCursor
      keepingCursor = true
      var own = cursorSymbol
      var to = restingTopFor(at, headedY)
      takeOver()
      setScrollY(to)
      cursorSymbol = own
      keepingCursor = prevKeeping
    }
    lastSight = sightHeight
    letGoUnseen()
  }

  // A row chosen by key holds the order, as a resting pointer does: a refresh
  // that re-ranked the rows would move the choice, or carry it out of sight
  // and so let it go, and the next key would act on another stock. The pointer
  // moving over the rows takes the choice over, and the choice going, or the
  // surface closing, ends the hold.
  property bool keyChosen: false
  // A row lit by the pointer goes out once the pointer leaves the list, or
  // once the menu it opened there closes.
  function letGoOfPointer() {
    if (!held && !keyChosen && dragCtl.lifted === "") cursorSymbol = ""
  }
  // The surface's own hover: under a menu the list's says nothing, and once
  // it closes nothing until the pointer moves.
  property HoverHandler pointer: null
  function pointerOver() {
    return !!pointer && pointer.hovered && contains(mapFromItem(null, pointer.point.scenePosition))
  }
  onHeldChanged: if (!pointerOver()) letGoOfPointer()
  onCursorSymbolChanged: if (cursorSymbol === "") keyChosen = false
  onSurfaceOpenChanged: if (!surfaceOpen) keyChosen = false
  readonly property bool sortHeld: listHover.hovered || dragCtl.lifted !== "" || held || keyChosen
  readonly property bool manualOrder: view.order === "manual"
  readonly property bool listAnimating: listAnimTimer.running
  readonly property bool settling: glide.running || moving
  readonly property bool hasNightsMap: nights !== null

  Timer {
    id: listAnimTimer
    interval: Layout.duration(Style, root.transitionMs) + 20
    onTriggered: if (root.featuredSymbol) root.rowRested(root.featuredSymbol)
  }

  signal featureRequested(string symbol)
  signal unpinRequested()
  signal removeRequested(string symbol)
  signal menuRequested(string symbol, real x, real y)
  signal listsRequested(string symbol, real x, real y)
  signal manualOrderRequested(var symbols)
  signal moveRefused()
  signal arranged()
  signal rowRested(string symbol)
  signal pointerMoved()

  model: ListModel { id: rowModel }
  spacing: rowGap
  implicitHeight: rowsLength()
  clip: true
  boundsBehavior: Flickable.StopAtBounds
  flickableDirection: Flickable.VerticalFlick
  interactive: contentHeight > height
  // Pre-buffer one spare row above and below the 6-row viewport (8 delegates
  // instead of 13) so first open stays fast without blank-flashing on scroll.
  cacheBuffer: rowPitch * 2

  onMovementStarted: takeOver()
  onSeenChanged: if (!seen) Qt.callLater(function() { if (!root.seen && root.surfaceOpen) root.settleRows() })
  Connections {
    target: Style
    ignoreUnknownSignals: true
    function onReduceMotionChanged() { if (Style.reduceMotion) root.settleRows() }
  }
  onListKeysChanged: {
    for (var key in places) if (listKeys.indexOf(key) < 0) delete places[key]
  }

  // Right-anchored vertical scrollbar (stays anchored across text size changes).
  Controls.ScrollBar.vertical: StonksScrollBar {
    id: scrollBar
    objectName: "watchScroll"
    look: root.look
    scrolls: root.interactive
  }

  // Compact wheel/touchpad scrolling (Omarchy 4.0.6+ safe).
  readonly property real touchpadFactor: Style.touchpadScrollFactor || 3
  WheelHandler {
    acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
    onWheel: function(event) { event.accepted = root.wheelEvent(event.phase, event.pixelDelta.y, event.angleDelta.y) }
  }
  // A wheel's notch glides three rows, and another on the way adds three to
  // where it's headed. A touchpad moves the rows with the fingers.
  function wheelEvent(phase, pixels, angle) {
    var notched = phase === Qt.NoScrollPhase
    var by = notched ? -angle / 120 * 3 * rowPitch : -pixels * touchpadFactor
    if (by === 0) return false
    endClick()
    var from = headedY
    var to = clampScroll(from + by)
    if (!notched) { takeOver(); setScrollY(to) }
    else if (to !== from) glideTo(to, 140)
    pointAtPointer(to !== from)
    return to !== from
  }

  NumberAnimation {
    id: glide
    target: root
    property: "contentY"
    easing.type: Easing.OutCubic
  }
  function takeOver() { glide.stop() }
  function glideTo(y, ms) {
    var s = clampScroll(y)
    var target = originY + s
    glide.stop()
    if (Math.abs(target - contentY) < 0.5) return
    glideTargetScroll = s
    glide.from = contentY
    glide.to = target
    glide.duration = Layout.duration(Style, ms || 160)
    glide.start()
  }
  function scrollToRow(index) {
    var at = Layout.topShowing(index, rowSize(), headedY, height)
    if (at !== headedY) glideTo(snappedScroll(at))
  }

  // A drag past the list's edge can leave the rows part-way: back to whole
  // ones, with the row at `index` among them.
  function restAt(index) {
    var top = snappedScroll(headedY)
    glideTo(wholeInSight(index, top) ? top : restingTopFor(index, top))
  }

  PointerMoveGate { id: pointerGate; referenceItem: root; threshold: 2 }
  HoverHandler {
    id: listHover
    onPointChanged: {
      if (!hovered || !root.surfaceOpen) return
      if (pointerGate.moved(root, point.position)) {
        root.keyChosen = false
        root.scrolledUnder = ""
        root.pointAt(point.scenePosition.x, point.scenePosition.y)
        root.pointerMoved()
      }
    }
    onHoveredChanged: if (!hovered) { pointerGate.reset(); root.letGoOfPointer() }
  }

  function pointAt(x, y) {
    var pos = mapFromItem(null, x, y)
    if (dragCtl.lifted !== "" || scrollBar.pressed || (scrollBar.visible && pos.x >= scrollBar.x)) return false
    if (pos.y < 0 || pos.y >= height) return false
    // Prefer the row actually painted under the pointer while rows glide.
    if (listAnimating) {
      var painted = ""
      for (var s in liveDelegates) {
        var r = liveDelegates[s]
        if (!r || r.parent === null || !r.visible || r.lifted) continue
        var top = r.y + r.shift - contentY
        if (pos.y >= top && pos.y < top + rowPitch) { painted = s; break }
      }
      if (painted !== "") { cursorSymbol = painted; return true }
    }
    var at = Math.floor((pos.y + headedY) / rowPitch)
    if (at < 0 || at >= displayedSymbols.length) return false
    cursorSymbol = displayedSymbols[at]
    return true
  }
  function pointAtPointer(scrolled) {
    if (listHover.hovered && surfaceOpen && pointAt(listHover.point.scenePosition.x, listHover.point.scenePosition.y) && scrolled)
      scrolledUnder = cursorSymbol
  }

  function lineForRow(symbol, quote, night) {
    if (!quote) return null
    if (service && typeof service.lineFor === "function") return service.lineFor(symbol, dayClock)
    var day = Chart.lineDay(symbol, quote, hasNightsMap ? (night ? ({ [symbol]: night }) : ({})) : null, calendars, dayClock)
    return day ? { day: day, geometry: day.points.length ? Chart.chartGeometry(day, calendars) : null } : null
  }

  function moveCursor(delta) {
    endClick()
    if (displayedSymbols.length === 0) return
    var current = displayedSymbols.indexOf(cursorRow)
    // With no row lit, the first step is onto the first in sight.
    if (litRow === "") delta -= Math.sign(delta)
    var next = Math.max(0, Math.min(displayedSymbols.length - 1, current < 0 ? 0 : current + delta))
    select(displayedSymbols[next])
    keyChosen = cursorSymbol !== ""
  }
  function moveCursorTo(index) {
    endClick()
    if (displayedSymbols.length === 0) return
    select(displayedSymbols[Math.max(0, Math.min(displayedSymbols.length - 1, index))])
    keyChosen = cursorSymbol !== ""
  }
  function select(symbol, pointed) {
    var index = displayedSymbols.indexOf(symbol)
    if (index < 0) return
    scrollToRow(index)
    cursorSymbol = symbol
    scrolledUnder = pointed ? symbol : ""
  }
  function handTo(symbol) {
    var index = displayedSymbols.indexOf(symbol)
    if (index >= 0 && Layout.rowSeen(index, rowSize(), headedY, sightHeight)) cursorSymbol = symbol
    else select(symbol)
    scrolledUnder = symbol
  }

  // Click deduplication.
  property real lastClickTime: 0
  property point lastClickPlace: Qt.point(-1, -1)
  property real rowClickAt: 0
  property real clickEndedAt: 0
  property string removeArmed: ""
  function clickRow(symbol, x, y, second) { return takeClick(symbol, x, y, clickCounts(x, y, second)) }
  function clickCounts(x, y, second) {
    var t = Date.now()
    var interval = Application.styleHints.mouseDoubleClickInterval
    var near = Application.styleHints.startDragDistance
    return second ? clickEndedAt >= rowClickAt && clickEndedAt > 0 && t - rowClickAt < interval
      : !(t - lastClickTime < interval && Math.abs(x - lastClickPlace.x) <= near && Math.abs(y - lastClickPlace.y) <= near)
  }
  function takeClick(symbol, x, y, counts) {
    var t = Date.now()
    lastClickTime = t; lastClickPlace = Qt.point(x, y); rowClickAt = t
    if (!counts || displayedSymbols.indexOf(symbol) < 0) return false
    takeOver(); cancelFlick()
    cursorSymbol = symbol
    if (scrolledUnder !== "") scrolledUnder = symbol
    return true
  }
  function endClick() { lastClickTime = 0; clickEndedAt = Date.now() }
  function forgetClicks() { lastClickTime = 0; rowClickAt = 0; clickEndedAt = 0 }
  onVisibleChanged: { forgetClicks(); if (visible) pointerGate.reset() }

  // Rows in sight (+1 each edge), held across list switches.
  readonly property int sightFirst: Layout.rowsSeen(rowSize(), headedY - rowPitch, sightHeight + 2 * rowPitch).first
  readonly property int sightLast: Layout.rowsSeen(rowSize(), headedY - rowPitch, sightHeight + 2 * rowPitch).last
  readonly property var sightSymbolsNow: displayedSymbols.slice(sightFirst, Math.max(sightFirst, sightLast + 1))
  property var sightSymbols: []
  onSightSymbolsNowChanged: if (!switching) sightSymbols = sightSymbolsNow
  onSwitchingChanged: if (!switching) sightSymbols = sightSymbolsNow

  // O(1) delegate registry & folding tracker.
  function registerRow(sym, item) {
    if (!sym || !item) return
    liveDelegates[sym] = item
    delegateRev++
  }
  function unregisterRow(sym, item) {
    if (sym && liveDelegates[sym] === item) {
      delete liveDelegates[sym]
      delegateRev++
    }
  }
  function rowItem(symbol) {
    if (!symbol) return null
    if (symbol === dragCtl.lifted && liftedLoader.item) return (liftedLoader.item as HeldRow).row
    return liveDelegates[symbol] || foldingRows[symbol] || null
  }
  function rowItems() {
    var out = {}
    for (var s in liveDelegates) if (liveDelegates[s]) out[s] = liveDelegates[s]
    for (var f in foldingRows) if (foldingRows[f] && !out[f]) out[f] = foldingRows[f]
    if (dragCtl.lifted !== "" && liftedLoader.item) out[dragCtl.lifted] = (liftedLoader.item as HeldRow).row
    return out
  }
  function rowResting(symbol) {
    if (displayedSymbols.indexOf(symbol) < 0) return false
    var row = rowItem(symbol)
    return !listAnimating && (!row || (!row.lifted && !row.moving && Math.abs(row.shift) < 0.5))
  }
  // A row that leaves plays out as a ghost of itself: one removed folds shut,
  // and one a new order takes out of sight fades where it stood.
  function spawnGhost(sym, oldRow, folds) {
    if (!oldRow || Layout.duration(Style, 120) <= 0) return
    if (foldingRows[sym]) {
      var prev = foldingRows[sym]
      delete foldingRows[sym]
      prev.endFold()
      prev.destroy()
    }
    var snap = oldRow.quote && oldRow.view
      ? { quote: oldRow.quote, line: oldRow.line, day: oldRow.day, view: oldRow.view, status: oldRow.status, freshness: oldRow.freshness,
        newestOld: oldRow.newestOld, scrubX: oldRow.scrubX }
      : oldRow.heldSnapshot
    var ghost = foldGhostComponent.createObject(root.contentItem, {
      symbol: sym,
      y: oldRow.y + oldRow.shift,
      width: root.width,
      height: root.rowHeight,
      scrollWidth: oldRow.scrollWidth,
      calendars: root.calendars,
      look: root.look,
      seen: root.seen,
      quote: snap ? snap.quote : oldRow.quote,
      line: snap ? snap.line : oldRow.line,
      day: snap ? snap.day : oldRow.day,
      view: snap ? snap.view : oldRow.view,
      status: snap ? snap.status : oldRow.status,
      fixedFreshness: snap ? snap.freshness : oldRow.freshness,
      newestOld: snap ? snap.newestOld : oldRow.newestOld,
      scrubX: snap ? snap.scrubX : oldRow.scrubX,
      minuteNow: oldRow.minuteNow,
      reveal: oldRow.reveal,
      lineSeen: true,
      pinned: oldRow.pinned,
      featuredRow: !folds && oldRow.featuredRow,
      overnightList: root.overnightList,
      sourceDown: root.sourceDown
    })
    if (!ghost) return
    foldingRows[sym] = ghost
    ghost.foldingChanged.connect(function() {
      if (!ghost.folding) {
        if (foldingRows[sym] === ghost) delete foldingRows[sym]
        ghost.destroy()
      }
    })
    ghost.opacity = oldRow.opacity
    ghost.leave(folds)
  }
  function dropFolds() {
    var toDrop = []
    for (var f in foldingRows) if (foldingRows[f]) toDrop.push(foldingRows[f])
    foldingRows = Object.create(null)
    for (var i = 0; i < toDrop.length; i++) {
      toDrop[i].endFold()
      toDrop[i].destroy()
    }
  }
  Component.onDestruction: dropFolds()

  // Shared viewport-relative transition pass for both membership updates
  // (`display`) and sort reorders (`reorderRows`), iterating only `liveDelegates`.
  function transitionRows(next, animate, dur, targetScroll, isSort) {
    var anim = !!animate && visible && seen && !switching && Layout.duration(Style, dur) > 0
    var viewH = Math.max(sightHeight, height)
    var oldTop = contentY
    var oldBottom = oldTop + viewH
    var wasViewY = Object.create(null)
    var wasSeen = Object.create(null)
    var wasIndex = Object.create(null)
    if (anim) {
      var nextSet = null
      if (!isSort) {
        nextSet = Object.create(null)
        for (var ns = 0; ns < next.length; ns++) nextSet[next[ns]] = true
      }
      for (var i = 0; i < displayedSymbols.length; i++) wasIndex[displayedSymbols[i]] = i
      for (var s in liveDelegates) {
        var existing = liveDelegates[s]
        if (!existing || existing.parent === null) continue
        var at = existing.y + existing.shift
        wasViewY[s] = at - oldTop
        wasSeen[s] = at + rowHeight > oldTop && at < oldBottom
        if (s === dragCtl.lifted) continue
        if (isSort ? wasSeen[s] && next.indexOf(s) * rowPitch >= viewH : !nextSet[s] && existing.inSight)
          spawnGhost(s, existing, !isSort)
      }
    }
    // A new order is read from its first row; anything else keeps its place.
    var keepScroll = isSort ? 0 : targetScroll !== undefined ? targetScroll : scrollY
    if (isSort) { takeOver(); cursorSymbol = ""; highlightSlide.stop(); highlightShift = 0 }
    displayedSymbols = next.slice()
    if (!anim) {
      dropFolds()
      if (scrollY > 0 && next.length < rowModel.count) contentY = originY
      Layout.syncModelInPlace(rowModel, "symbol", displayedSymbols)
      setScrollY(keepScroll)
      forceLayout()
      listAnimTimer.stop()
      for (var k in liveDelegates) {
        var row = liveDelegates[k]
        if (row && row.parent !== null && !row.lifted) row.settle()
      }
    } else {
      Layout.syncModelInPlace(rowModel, "symbol", displayedSymbols)
      setScrollY(keepScroll)
      forceLayout()
      var newTop = contentY
      var newBottom = newTop + viewH
      if (isSort) for (var g in foldingRows) foldingRows[g].y += newTop - oldTop
      var moved = false
      for (var s2 in liveDelegates) {
        var r2 = liveDelegates[s2]
        if (!r2 || r2.parent === null || r2.lifted) continue
        var inViewNow = r2.y + rowHeight > newTop && r2.y < newBottom
        var hadBefore = wasIndex[s2] !== undefined
        if (!isSort && !hadBefore && inViewNow) {
          r2.join()
          moved = true
        } else if (isSort && !wasSeen[s2] && inViewNow) {
          r2.arrive(Style.space(8))
          moved = true
        } else if (inViewNow || (wasSeen[s2] && !isSort)) {
          var prevY = wasViewY[s2] !== undefined ? wasViewY[s2] : (originY + (hadBefore ? wasIndex[s2] : 0) * rowPitch - oldTop)
          var d2 = prevY - (r2.y - newTop)
          if (Math.abs(d2) >= 0.5) {
            if (isSort || wasSeen[s2] || Math.abs(d2) <= viewH + rowPitch) r2.carry(d2, dur)
            else r2.arrive(d2 < 0 ? -Style.space(8) : Style.space(8))
            moved = true
          } else {
            r2.settle()
          }
        } else {
          r2.settle()
        }
      }
      if (moved || Object.keys(foldingRows).length > 0) { transitionMs = dur; listAnimTimer.restart() }
      else listAnimTimer.stop()
    }
    if (!isSort && glide.running && glideTargetScroll > maxScroll) glideTo(maxScroll)
  }

  function display(next, animate, ms, targetScroll) {
    if (sameList(displayedSymbols, next)) return
    transitionRows(next, animate, ms || 160, targetScroll, false)
  }

  function pauseRows() {
    listAnimTimer.stop()
    for (var s in liveDelegates) if (liveDelegates[s]) liveDelegates[s].pause()
    for (var f in foldingRows) if (foldingRows[f]) foldingRows[f].pause()
    if (highlightSlide.running) highlightSlide.pause()
  }
  function settleRows() {
    listAnimTimer.stop()
    dropFolds()
    forceLayout()
    for (var s in liveDelegates) {
      var r = liveDelegates[s]
      if (!r) continue
      r.settle()
      if (r.inSight && !!r.geometry) { r.markLineSeen(); seenLines[r.symbol] = true }
    }
    highlightSlide.stop()
    highlightShift = 0
  }
  function forgetGoneCursor() { if (cursorSymbol && view.rows.indexOf(cursorSymbol) < 0) cursorSymbol = "" }
  function applyShown() { display(view.shown.slice(), true, 160); forgetGoneCursor() }
  function applyMembership() {
    var next = displayedSymbols.filter(function(s) { return view.rows.indexOf(s) >= 0 })
    var joining = view.shown.filter(function(s) { return next.indexOf(s) < 0 })
    for (var i = 0; i < joining.length; i++) next.splice(Math.min(view.shown.indexOf(joining[i]), next.length), 0, joining[i])
    display(next, true, 160)
    forgetGoneCursor()
  }

  function commitManualOrder(next) {
    if (!manualOrder) return
    var keepScroll = scrollY
    displayedSymbols = next.slice()
    listAnimTimer.stop()
    Layout.syncModelInPlace(rowModel, "symbol", displayedSymbols)
    setScrollY(keepScroll)
    forceLayout()
    manualOrderRequested(next)
  }
  function moveSymbol(symbol, delta) {
    endClick()
    if (!manualOrder) { moveRefused(); return }
    var from = displayedSymbols.indexOf(symbol)
    var to = from + delta
    if (from < 0 || to < 0 || to >= displayedSymbols.length) return
    var next = Settings.movedSymbols(displayedSymbols, from, to)
    display(next, true, 160)
    manualOrderRequested(next)
    scrollToRow(to)
    cursorSymbol = symbol
  }
  function moveSelected(delta) { var symbol = keyRow(); if (symbol) moveSymbol(symbol, delta) }

  readonly property alias reorder: dragCtl
  DragReorder {
    id: dragCtl
    listView: root
    items: root.displayedSymbols
    pitch: root.rowPitch
    sight: root.sightHeight
    reach: root.maxScroll
    minIndex: 0
    onScrollRequested: function(nextY) { root.takeOver(); root.setScrollY(nextY) }
    onCommitted: function(symbol, from, to) {
      root.commitManualOrder(Settings.movedSymbols(root.displayedSymbols, from, to))
    }
    onSettled: function(symbol) {
      var at = root.displayedSymbols.indexOf(symbol)
      if (at >= 0) root.restAt(at)
      if (!root.pointerOver()) root.letGoOfPointer()
    }
  }

  function beginDrag(symbol, y) {
    if (!manualOrder) { moveRefused(); return }
    if (displayedSymbols.indexOf(symbol) < 0) return
    takeOver()
    dragCtl.begin(symbol, y)
    cursorSymbol = symbol
  }
  function releaseDragInPlace() { dragCtl.cancel() }

  function layOut() { display(view.shown.slice(), false); settleRows(); forgetGoneCursor() }
  function reorderRows() {
    var next = view.shown.slice()
    if (sameList(next, displayedSymbols)) { cursorSymbol = ""; glideTo(0) }
    else transitionRows(next, true, 220, undefined, true)
  }

  onViewChanged: {
    var before = arrangedView
    arrangedView = view
    if (!before) return
    var switched = view.listKey !== before.listKey
    var reordered = view.order !== before.order || view.reversed !== before.reversed
    if (!sameList(before.allSymbols, view.allSymbols)) {
      var allSet = Object.create(null)
      for (var a = 0; a < view.allSymbols.length; a++) allSet[view.allSymbols[a]] = true
      for (var seenSym in seenLines) if (!allSet[seenSym]) delete seenLines[seenSym]
    }
    if (dragCtl.lifted !== "" && (switched || reordered || view.rows.indexOf(dragCtl.lifted) < 0 || dragCtl.slot >= view.rows.length))
      dragCtl.cancel()
    if (switched) {
      places[before.listKey] = headedY
      cursorSymbol = ""; forgetClicks(); takeOver(); settleRows()
      switching = true
      display(view.shown.slice(), false, 0, places[view.listKey] || 0)
      settleRows(); forgetGoneCursor()
      switching = false
    } else if (reordered) {
      reorderRows()
    } else if (sameList(before.shown, view.shown) && sameList(before.rows, view.rows)) {
      // Only featured or range changed.
    } else if (sortHeld) {
      applyMembership()
    } else {
      applyShown()
    }
    arranged()
  }
  onSortHeldChanged: if (!sortHeld && surfaceOpen) applyShown()

  function reopen() {
    cursorSymbol = ""; forgetClicks(); pointerGate.reset(); settleRows()
    switching = true
    layOut()
    lastSight = 0
    keepCursorInSight()
    settleRows()
    switching = false
  }
  Component.onCompleted: {
    lastPitch = rowPitch
    arrangedView = view
    display(view.shown.slice(), false)
    settleRows()
    sightSymbols = sightSymbolsNow
  }

  // Sliding selection highlight inside ListView.contentItem.
  readonly property WatchlistRow featuredItem: delegateRev >= 0 ? rowItem(featuredSymbol) : null
  property string highlightedSymbol: ""
  property real highlightShift: 0
  onFeaturedSymbolChanged: {
    var from = rowItem(highlightedSymbol)
    var to = rowItem(featuredSymbol)
    var was = from ? from.y + from.shift + from.dragShift + highlightShift : 0
    highlightedSymbol = featuredSymbol
    highlightSlide.stop()
    highlightShift = 0
    if (!seen || !from || !to || from === to || !from.visible || !to.visible || !from.inSight || !to.inSight || to.moving) return
    highlightShift = was - (to.y + to.shift + to.dragShift)
    highlightSlide.start()
  }
  NumberAnimation { id: highlightSlide; target: root; property: "highlightShift"; to: 0; duration: Layout.duration(Style, Layout.SWITCH_MS); easing.type: Easing.OutCubic }

  Rectangle {
    id: highlight
    objectName: "rowHighlight"
    parent: root.contentItem
    readonly property WatchlistRow row: root.featuredItem
    readonly property bool moving: !!row && row.moving
    visible: !!row && row.visible && row.highlighted && !row.folding
    z: moving ? row.z - 0.25 : -1
    width: row ? row.width : 0
    height: row ? row.height : 0
    y: row ? row.y + row.shift + row.dragShift + (moving ? 0 : root.highlightShift) : 0
    opacity: row ? row.opacity : 1
    radius: root.look.retro ? 0 : Style.cornerRadius
    color: Style.selectedFillFor(root.look.foreground, Commons.Color.accent)
    border.width: row && row.cursor ? Style.hoverBorderWidth : 0
    border.color: Style.hoverBorderFor(root.look.foreground, Commons.Color.accent)
    Behavior on color { enabled: root.seen; ColorAnimation { duration: Layout.duration(Style, 60) } }
    Rectangle { z: -1; anchors.fill: parent; radius: parent.radius; visible: highlight.moving; color: root.look.ground }
  }

  // Transient ghost of a row on its way out over 120 ms, underneath gliding
  // rows. Owns `foldAnim` + `Scale` so active delegates pay zero animation cost.
  Component {
    id: foldGhostComponent
    WatchlistRow {
      id: foldRow
      overlay: true
      inSight: true
      inView: false
      z: -1
      property real folded: 1
      transform: Scale { yScale: foldRow.folded }
      // The list's sliding highlight stays with the live row.
      color: fill
      function leave(folds) {
        folding = true
        shut.to = folds ? 0 : 1
        fade.easing.type = folds ? Easing.OutCubic : Easing.Linear
        foldAnim.restart()
      }
      function endFold() {
        if (!folding) return
        foldAnim.stop()
        folding = false
        folded = 1
        opacity = 1
      }
      function pause() {
        if (foldAnim.running) foldAnim.pause()
      }
      ParallelAnimation {
        id: foldAnim
        NumberAnimation { id: shut; target: foldRow; property: "folded"; duration: Layout.duration(Style, 120); easing.type: Easing.OutCubic }
        NumberAnimation { id: fade; target: foldRow; property: "opacity"; to: 0; duration: Layout.duration(Style, 120) }
        onFinished: foldRow.endFold()
      }
    }
  }

  // Shared live row data bindings used by both `liftedLoader` and `delegate`.
  // Per-symbol `entry`/`owedSince`/`isAsking`/`isNightFailed` shield untouched
  // rows from unrelated freshness cascades, and `live` stays true across
  // `cacheBuffer` so scrolling back never clears or repaints cached sparklines.
  component BoundRow: WatchlistRow {
    id: bound
    property bool live: true
    readonly property var night: live && root.nights ? (root.nights[symbol] || null) : null
    readonly property int sightScrub: inSight ? root.scrubShown : 0
    scrollWidth: scrollBar.visible ? scrollBar.width : 0
    calendars: root.calendars
    look: root.look
    seen: root.seen
    quote: live ? (root.quotes[symbol] || null) : null
    entry: live && root.entries ? (root.entries[symbol] || null) : null
    newestTrade: live ? (root.newestTrades[symbol] || null) : null
    now: root.now
    owedSince: live ? (root.owed[symbol] || 0) : 0
    isAsking: live && !!root.asking[symbol]
    isNightFailed: live && !!root.nightFailed[symbol]
    line: live ? root.lineForRow(symbol, quote, night) : null
    view: live && quote ? Figures.listRow(quote, root.changeMode, newestTrade, sightScrub ? day : null, sightScrub, featuredRow ? root.caughtEnd : null) : null
    newestOld: live ? Figures.newestStale(view ? view.newest : null, root.now) : false
    overnightList: root.overnightList
    minuteNow: inSight && root.overnightList ? root.minuteNow : 0
    sourceDown: root.sourceDown
    pinned: symbol === root.pinned
    featuredRow: symbol === root.featuredSymbol
    scrubX: day && sightScrub ? Chart.tradeFraction(day, sightScrub) : -1
  }

  // The held row, picked up: it's beside the list rather than in it, so the
  // list's edge cuts neither the row nor its shadow, and scrolling its place
  // away leaves it drawn. Letting go sets it down as it glides home.
  Loader {
    id: liftedLoader
    objectName: "liftedRow"
    parent: root.parent
    z: 1
    x: root.x
    y: root.y + Math.max(0, Math.min(root.sightHeight - root.rowHeight, dragCtl.liftedY - root.scrollY))
    width: root.width
    height: root.rowHeight
    active: dragCtl.lifted !== ""
    sourceComponent: HeldRow {}
  }

  component HeldRow: Item {
    id: held
    readonly property alias row: heldRow
    property bool up: false
    property real rise: up && !dragCtl.gliding ? 1 : 0
    Component.onCompleted: up = true
    Behavior on rise { NumberAnimation { duration: Layout.duration(Style, dragCtl.gliding ? 160 : root.look.retro ? 0 : 120); easing.type: Easing.OutCubic } }
    // Smooth comes 2% nearer over a soft shadow. Retro steps up over a hard block.
    readonly property int step: root.look.retro ? Math.round(Style.space(2) * rise) : 0
    scale: root.look.retro ? 1 : 1 + 0.02 * rise

    RectangularShadow {
      anchors.fill: parent
      visible: !root.look.retro
      offset.y: Style.space(6)
      radius: heldRow.radius
      blur: Style.space(16)
      color: Util.alpha(Layout.shade(root.look.ground, 0.85), 0.5 * held.rise)
    }
    Rectangle {
      visible: held.step > 0
      x: Math.round(held.step / 2)
      y: x
      width: parent.width
      height: parent.height
      color: Layout.shade(root.look.ground, 0.55)
    }
    BoundRow {
      id: heldRow
      x: -held.step
      y: -held.step
      width: parent.width
      height: parent.height
      overlay: true
      lifted: true
      symbol: dragCtl.lifted
      lineSeen: true
      inSight: true
      inView: root.surfaceOpen && root.seen
      cursor: true
      removable: false
    }
  }

  delegate: BoundRow {
    id: rowDelegate
    required property var model
    required property int index
    symbol: model.symbol
    width: root.width
    height: root.rowHeight
    live: parent !== null
    lifted: symbol === dragCtl.lifted
    dragShiftAnim: dragCtl.lifted !== "" && !dragCtl.gliding
    dragShift: lifted ? 0 : dragCtl.shiftFor(index)
    listAnimating: root.listAnimating
    lineSeen: root.seenLines[symbol] === true
    ListView.delayRemove: holdingDrag && dragCtl.lifted !== ""
    property string registeredSym: ""
    function syncRegistration() {
      if (registeredSym === symbol) return
      if (registeredSym !== "") root.unregisterRow(registeredSym, rowDelegate)
      registeredSym = symbol
      if (symbol !== "" && parent !== null) root.registerRow(symbol, rowDelegate)
    }
    onSymbolChanged: {
      if (registeredSym !== "") {
        heldSnapshot = null
        settle()
        reveal = 1
      }
      syncRegistration()
    }
    Component.onCompleted: syncRegistration()
    onParentChanged: {
      if (!parent && registeredSym !== "") { root.unregisterRow(registeredSym, rowDelegate); registeredSym = "" }
      else if (parent && registeredSym === "" && symbol !== "") syncRegistration()
    }
    Component.onDestruction: if (registeredSym !== "") { root.unregisterRow(registeredSym, rowDelegate); registeredSym = "" }
    onLineDrawn: function(sym) { root.seenLines[sym] = true }

    inSight: parent !== null && (lifted || (y + height > root.contentY - root.rowPitch && y < root.contentY + root.sightHeight + root.rowPitch))
    inView: inSight && root.surfaceOpen && root.seen
    cursor: symbol === root.litRow
    removable: symbol === root.cursorRow && symbol === root.cursorSymbol && symbol !== root.scrolledUnder && dragCtl.lifted === ""

    onFeatureRequested: function(x, y, second) { if (root.clickRow(symbol, x, y, second)) root.featureRequested(symbol) }
    onUnpinRequested: function(x, y, second) {
      if (!root.clickRow(symbol, x, y, second)) return
      root.scrolledUnder = symbol
      root.unpinRequested()
    }
    onMenuRequested: function(x, y, second) { if (root.clickRow(symbol, x, y, second)) root.menuRequested(symbol, x, y) }
    onRemovePressed: function(x, y, second) { root.removeArmed = root.clickCounts(x, y, second) ? symbol : "" }
    onRemoveReleased: function(x, y) {
      var armed = root.removeArmed === symbol
      root.removeArmed = ""
      if (root.takeClick(symbol, x, y, armed)) root.removeRequested(symbol)
    }
    onListsRequested: function(x, y, second) { if (root.clickRow(symbol, x, y, second)) root.listsRequested(symbol, x, y) }
    onDragStarted: function(y) { root.beginDrag(symbol, y - root.originY) }
    onDragMoved: function(y) { dragCtl.moveTo(y - root.originY) }
    onDragEnded: dragCtl.end()
    onDragCanceled: dragCtl.cancel()
  }
}
