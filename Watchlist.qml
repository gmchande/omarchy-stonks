pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Controls as Controls
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Chart.js" as Chart
import "Figures.js" as Figures
import "Freshness.js" as Freshness
import "Settings.js" as Settings
import "Rows.js" as Rows
import "Motion.js" as Motion

// Native Qt ListView backed by a keyed ListModel updated via minimal
// remove/move/insert operations (`Rows.syncOrderedModel`), replacing the
// custom Flickable row pool, ReorderDrag, RowPointer, and ViewScrollBar.
ListView {
  id: root

  property var view: ({ list: "", listKey: "=", order: "manual", reversed: false, changeMode: "pct", rows: [], shown: [], allSymbols: [] })
  property var quotes: ({})
  property var newestTrades: ({})
  property var nights: ({})
  property int dayClock: 0
  property var entries: ({})
  property string featuredSymbol: ""
  property string pinned: ""
  property int scrubShown: 0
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
  property real menuCovers: 0
  property bool sourceDown: false
  property bool held: false

  property string cursorSymbol: ""
  property string scrolledUnder: ""
  property var displayedSymbols: []
  property var arrangedView: null
  property bool animateList: false
  property int transitionMs: 160
  property bool switching: false
  property var seenLines: ({})
  property var places: ({})
  property var listKeys: []
  property var liveDelegates: Object.create(null)
  property int delegateRev: 0
  property var foldingSymbols: []

  readonly property int rowPitch: rowHeight + rowGap
  function rowSize() { return { pitch: rowPitch, height: rowHeight } }
  function rowsLength() { return Math.max(0, displayedSymbols.length * rowPitch - rowGap) }
  function clampY(y) { return Math.max(0, Math.min(rowsLength() - height, y)) }
  function snappedY(y) { return clampY(Math.round(y / rowPitch) * rowPitch) }
  function snapToRow() { takeOver(); contentY = snappedY(contentY) }
  function pageRows() { return Math.max(1, Math.floor((sightHeight + rowGap) / rowPitch) - 1) }
  function wholeInSight(index, top) { return Rows.rowWhole(index, rowSize(), top, sightHeight) }
  function restingTopFor(index, top) { return Rows.restingTop(index, rowSize(), top, sightHeight, rowsLength()) }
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
      contentY = clampY(top * rowPitch)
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
  readonly property real headedY: glide.running ? glide.to : contentY
  onSightHeightChanged: keepCursorInSight()
  readonly property string cursorRow: Rows.cursorRow(displayedSymbols, cursorSymbol, cursorSymbol === dragCtl.lifted, featuredSymbol,
    rowSize(), headedY, sightHeight)
  onHeadedYChanged: letGoUnseen()
  onDisplayedSymbolsChanged: letGoUnseen()
  function letGoUnseen() {
    if (keepingCursor) return
    if (cursorSymbol !== "" && !Rows.chosenSeen(displayedSymbols, cursorSymbol, cursorSymbol === dragCtl.lifted, rowSize(), headedY, sightHeight))
      cursorSymbol = ""
  }
  property real lastSight: 0
  function keepCursorInSight() {
    var keep = cursorSymbol !== "" ? (cursorSymbol !== dragCtl.lifted ? cursorSymbol : "") : featuredSymbol
    var at = displayedSymbols.indexOf(keep)
    if (keep !== "" && cursorSymbol === "" && !(at >= 0 && Rows.rowWhole(at, rowSize(), headedY, lastSight))) at = -1
    if (at >= 0 && sightHeight >= rowHeight && !wholeInSight(at, headedY)) {
      var prevKeeping = keepingCursor
      keepingCursor = true
      var own = cursorSymbol
      var to = restingTopFor(at, headedY)
      takeOver()
      contentY = to
      cursorSymbol = own
      keepingCursor = prevKeeping
    }
    lastSight = sightHeight
    letGoUnseen()
  }

  readonly property bool sortHeld: listHover.hovered || dragCtl.lifted !== "" || held
  readonly property bool manualOrder: view.order === "manual"
  readonly property bool listAnimating: listAnimTimer.running
  readonly property bool settling: glide.running || moving
  readonly property bool hasNightsMap: nights !== null

  Timer {
    id: listAnimTimer
    interval: Motion.duration(Style, root.transitionMs) + 20
    onTriggered: if (root.featuredSymbol) root.rowRested(root.featuredSymbol)
  }

  signal featureRequested(string symbol)
  signal unpinRequested()
  signal removeRequested(string symbol)
  signal menuRequested(string symbol, real x, real y)
  signal listsRequested(string symbol)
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
  cacheBuffer: glide.running && Math.abs(glide.to - contentY) > height ? 0 : Math.max(rowPitch * 2, Math.ceil(sightHeight))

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
  Controls.ScrollBar.vertical: Controls.ScrollBar {
    id: scrollBar
    objectName: "watchScroll"
    z: 10
    background: null
    contentItem: Rectangle {
      radius: root.look.retro ? 0 : Style.cornerRadius
      color: root.look.foreground
      opacity: scrollBar.pressed ? 0.9 : scrollBar.hovered ? 0.6 : 0.32
    }
    onParentChanged: { if (parent) { anchors.right = parent.right; anchors.top = parent.top; anchors.bottom = parent.bottom } }
    width: Style.space(8)
    padding: Style.space(2)
    hoverEnabled: true
    policy: root.interactive ? Controls.ScrollBar.AlwaysOn : Controls.ScrollBar.AlwaysOff
    visible: root.interactive
    minimumSize: Math.min(1, Style.space(24) / Math.max(1, availableHeight))
  }

  // Compact wheel/touchpad scrolling (Omarchy 4.0.6+ safe).
  readonly property real touchpadFactor: Style.touchpadScrollFactor || 3
  WheelHandler {
    acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
    onWheel: function(event) { event.accepted = root.wheelEvent(event.phase, event.pixelDelta.y, event.angleDelta.y) }
  }
  function wheelEvent(phase, pixels, angle) {
    var by = phase === Qt.NoScrollPhase ? -angle / 120 * 3 * rowPitch : -pixels * touchpadFactor
    if (by === 0) return false
    endClick()
    var from = headedY
    takeOver()
    contentY = clampY(from + by)
    pointAtPointer(headedY !== from)
    return true
  }

  NumberAnimation {
    id: glide
    target: root
    property: "contentY"
    duration: Motion.duration(Style, 160)
    easing.type: Easing.OutCubic
  }
  function takeOver() { glide.stop() }
  function glideTo(y) {
    var target = clampY(y)
    glide.stop()
    if (target === contentY) return
    glide.from = contentY
    glide.to = target
    glide.start()
  }
  function scrollToRow(index) {
    var at = Rows.topShowing(index, rowSize(), headedY, height)
    if (at !== headedY) glideTo(snappedY(at))
  }

  PointerMoveGate { id: pointerGate; referenceItem: root; threshold: 2 }
  HoverHandler {
    id: listHover
    onPointChanged: {
      if (!hovered || !root.surfaceOpen) return
      if (pointerGate.moved(root, point.position)) {
        root.scrolledUnder = ""
        root.pointAt(point.scenePosition.x, point.scenePosition.y)
        root.pointerMoved()
      }
    }
    onHoveredChanged: if (!hovered) pointerGate.reset()
  }

  function pointAt(x, y) {
    var pos = mapFromItem(null, x, y)
    if (dragCtl.lifted !== "" || scrollBar.pressed || (scrollBar.visible && pos.x >= scrollBar.x)) return false
    var at = Math.floor((pos.y + headedY) / rowPitch)
    if (at < 0 || at >= displayedSymbols.length) return false
    cursorSymbol = displayedSymbols[at]
    return true
  }
  function pointAtPointer(scrolled) {
    if (listHover.hovered && surfaceOpen && pointAt(listHover.point.scenePosition.x, listHover.point.scenePosition.y) && scrolled)
      scrolledUnder = cursorSymbol
  }

  function entryOf(symbol) { return entries && entries[symbol] ? entries[symbol] : null }
  function freshnessOf(symbol, quote, newestTrade) {
    var q = quote !== undefined ? quote : (quotes[symbol] || null)
    var nt = newestTrade !== undefined ? newestTrade : (newestTrades[symbol] || null)
    return Freshness.freshness(entryOf(symbol), q, now, owed[symbol] || 0, !!asking[symbol], nt, !!nightFailed[symbol], calendars)
  }

  function moveCursor(delta) {
    endClick()
    if (displayedSymbols.length === 0) return
    var current = displayedSymbols.indexOf(cursorRow)
    var next = Math.max(0, Math.min(displayedSymbols.length - 1, current < 0 ? 0 : current + delta))
    select(displayedSymbols[next])
  }
  function moveCursorTo(index) {
    endClick()
    if (displayedSymbols.length === 0) return
    select(displayedSymbols[Math.max(0, Math.min(displayedSymbols.length - 1, index))])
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
    if (index >= 0 && Rows.rowSeen(index, rowSize(), headedY, sightHeight)) cursorSymbol = symbol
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
  readonly property int sightFirst: Rows.rowsSeen(rowSize(), headedY - rowPitch, sightHeight + 2 * rowPitch).first
  readonly property int sightLast: Rows.rowsSeen(rowSize(), headedY - rowPitch, sightHeight + 2 * rowPitch).last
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
    syncFolding()
  }
  function rowItem(symbol) { return symbol ? (liveDelegates[symbol] || null) : null }
  function rowItems() {
    var out = {}
    for (var s in liveDelegates) if (liveDelegates[s]) out[s] = liveDelegates[s]
    return out
  }
  function rowResting(symbol) {
    if (displayedSymbols.indexOf(symbol) < 0) return false
    var row = rowItem(symbol)
    return !listAnimating && (!row || !row.lifted)
  }
  function syncFolding() {
    var out = []
    for (var s in liveDelegates) if (liveDelegates[s] && liveDelegates[s].folding) out.push(s)
    if (!sameList(out, foldingSymbols)) foldingSymbols = out
  }

  function display(next, animate, ms, targetY) {
    if (sameList(displayedSymbols, next)) return
    var anim = !!animate && visible && seen && !switching && Motion.duration(Style, ms || 160) > 0
    animateList = anim
    transitionMs = ms || 160
    displayedSymbols = next.slice()
    var keepY = targetY !== undefined ? targetY : contentY
    if (anim) {
      Rows.syncOrderedModel(rowModel, "symbol", displayedSymbols)
      contentY = clampY(keepY)
      listAnimTimer.restart()
    } else {
      // Reset to top before shrinking/growing rowModel so ListView never
      // removes items above contentY and shifts originY negative.
      if (contentY > 0) contentY = 0
      Rows.syncModelInPlace(rowModel, "symbol", displayedSymbols)
      contentY = clampY(keepY)
      forceLayout()
      listAnimTimer.stop()
    }
    if (glide.running && glide.to > clampY(glide.to)) glideTo(glide.to)
  }

  function pauseRows() {
    listAnimTimer.stop()
    for (var s in liveDelegates) if (liveDelegates[s]) liveDelegates[s].pause()
    if (highlightSlide.running) highlightSlide.pause()
  }
  function settleRows() {
    animateList = false
    listAnimTimer.stop()
    forceLayout()
    var baseY = originY
    for (var s in liveDelegates) {
      var r = liveDelegates[s]
      if (!r) continue
      r.settle()
      if (r.parent !== null && !r.lifted) {
        r.opacity = 1
        if (r.index >= 0) r.y = baseY + r.index * rowPitch
      }
      if (r.inSight && !!r.geometry) { r.lineSeen = true; seenLines[r.symbol] = true }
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
    var keepY = contentY
    displayedSymbols = next.slice()
    animateList = false
    listAnimTimer.stop()
    Rows.syncModelInPlace(rowModel, "symbol", displayedSymbols)
    contentY = clampY(keepY)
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
  function moveSelected(delta) { if (cursorRow) moveSymbol(cursorRow, delta) }

  readonly property alias reorder: dragCtl
  QtObject {
    id: dragCtl
    property string lifted: ""
    property real liftedY: 0
    property int fromIndex: -1
    property int slot: -1
    property real offset: 0
    property real pointer: 0
    property real topAnchor: 0
    property real bottomAnchor: 0
    readonly property real reach: Math.max(0, root.rowsLength() - root.height)
    readonly property real topEdge: Math.min(root.rowPitch, topAnchor)
    readonly property real bottomEdge: Math.max(root.sightHeight - root.rowPitch, bottomAnchor)
    readonly property real depth: pointer < topEdge ? pointer - topEdge : pointer > bottomEdge ? pointer - bottomEdge : 0
    readonly property bool edgeHeld: lifted !== "" && !dropGlide.running && (depth < 0 ? root.contentY > 0 : depth > 0 && root.contentY < reach)

    function begin(symbol, y) {
      var from = root.displayedSymbols.indexOf(symbol)
      if (from < 0) return false
      dropGlide.stop()
      offset = y - from * root.rowPitch
      pointer = y - root.contentY
      topAnchor = pointer; bottomAnchor = pointer
      liftedY = from * root.rowPitch
      fromIndex = from; slot = from; lifted = symbol
      return true
    }
    function moveTo(y) {
      if (lifted === "") return
      pointer = y - root.contentY
      if (pointer > topAnchor) topAnchor = pointer
      if (pointer < bottomAnchor) bottomAnchor = pointer
      liftedY = Math.max(0, Math.min((root.displayedSymbols.length - 1) * root.rowPitch, y - offset))
      slot = Rows.dragSlot(liftedY / root.rowPitch, slot, root.displayedSymbols.length)
    }
    function end() {
      var from = fromIndex, to = slot
      if (from < 0 || to < 0) { cancel(); return }
      if (from !== to) {
        fromIndex = to
        root.commitManualOrder(Settings.movedSymbols(root.displayedSymbols, from, to))
      }
      dropGlide.to = to * root.rowPitch
      dropGlide.start()
    }
    function cancel() {
      dropGlide.stop()
      if (lifted === "") return
      lifted = ""; fromIndex = -1; slot = -1
    }
  }
  FrameAnimation {
    running: dragCtl.edgeHeld
    onTriggered: {
      var by = 8 * Math.max(-2, Math.min(2, dragCtl.depth / root.rowPitch)) * root.rowPitch * Math.min(frameTime, 0.05)
      root.takeOver()
      root.contentY = Math.max(0, Math.min(dragCtl.reach, root.contentY + by))
    }
  }
  onContentYChanged: if (dragCtl.lifted !== "" && !dropGlide.running) dragCtl.moveTo(dragCtl.pointer + contentY)
  NumberAnimation {
    id: dropGlide
    target: dragCtl; property: "liftedY"
    duration: Motion.duration(Style, 160); easing.type: Easing.OutCubic
    onFinished: {
      var at = root.displayedSymbols.indexOf(dragCtl.lifted)
      dragCtl.lifted = ""; dragCtl.fromIndex = -1; dragCtl.slot = -1
      if (at >= 0) root.scrollToRow(at)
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
  function focusFeatured() {
    cursorSymbol = ""
    var at = displayedSymbols.indexOf(featuredSymbol)
    if (at < 0 || sightHeight < rowHeight || wholeInSight(at, contentY)) return
    takeOver()
    contentY = restingTopFor(at, contentY)
  }
  function reorderRows() {
    var next = view.shown.slice()
    if (sameList(next, displayedSymbols) || !seen || !visible || Motion.duration(Style, 220) <= 0) {
      layOut(); focusFeatured(); settleRows(); return
    }
    var baseY = contentY
    var at = next.indexOf(featuredSymbol)
    var targetY = baseY
    if (at >= 0 && sightHeight >= rowHeight && !wholeInSight(at, baseY))
      targetY = Rows.restingTop(at, rowSize(), baseY, sightHeight, Math.max(0, next.length * rowPitch - rowGap))
    cursorSymbol = ""
    highlightSlide.stop()
    highlightShift = 0
    displayedSymbols = next.slice()
    // Keep ListView originY === 0: animated model.move only at top (contentY === 0
    // and staying at 0); scrolled sorts update in place without originY drift.
    if (baseY === 0 && targetY === 0) {
      animateList = true
      transitionMs = 220
      Rows.syncOrderedModel(rowModel, "symbol", displayedSymbols)
      listAnimTimer.restart()
    } else {
      animateList = false
      listAnimTimer.stop()
      Rows.syncModelInPlace(rowModel, "symbol", displayedSymbols)
      takeOver()
      contentY = clampY(targetY)
      forceLayout()
    }
    forgetGoneCursor()
  }

  onViewChanged: {
    var before = arrangedView
    arrangedView = view
    if (!before) return
    var switched = view.listKey !== before.listKey
    var reordered = view.order !== before.order || view.reversed !== before.reversed
      || (view.order === "pct" && view.changeMode !== before.changeMode)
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
    var featuredAt = displayedSymbols.indexOf(featuredSymbol)
    if (featuredAt >= 0 && !wholeInSight(featuredAt, contentY)) {
      takeOver()
      contentY = restingTopFor(featuredAt, contentY)
    }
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

  // Native ListView transitions (detached when !animateList so settleRows
  // cancels any queued or in-flight transition cleanly).
  Transition { id: moveTrans; NumberAnimation { properties: "y"; duration: Motion.duration(Style, root.transitionMs); easing.type: Easing.OutCubic } }
  Transition { id: moveDispTrans; NumberAnimation { properties: "y"; duration: Motion.duration(Style, root.transitionMs); easing.type: Easing.OutCubic } }
  Transition { id: dispTrans; NumberAnimation { properties: "y"; duration: Motion.duration(Style, 160); easing.type: Easing.OutCubic } }
  Transition { id: addTrans; NumberAnimation { property: "opacity"; from: 0; to: 1; duration: Motion.duration(Style, 160); easing.type: Easing.Bezier; easing.bezierCurve: Motion.curve(Style) } }
  move: animateList ? moveTrans : null
  moveDisplaced: animateList ? moveDispTrans : null
  displaced: animateList ? dispTrans : null
  add: animateList ? addTrans : null

  // Sliding selection highlight inside ListView.contentItem.
  readonly property WatchlistRow featuredItem: delegateRev >= 0 ? rowItem(featuredSymbol) : null
  property string highlightedSymbol: ""
  property real highlightShift: 0
  onFeaturedSymbolChanged: {
    var from = rowItem(highlightedSymbol)
    var to = rowItem(featuredSymbol)
    var was = from ? from.y + highlightShift : 0
    highlightedSymbol = featuredSymbol
    highlightSlide.stop()
    highlightShift = 0
    if (!seen || !from || !to || from === to || !from.visible || !to.visible || !from.inSight || !to.inSight || to.moving) return
    highlightShift = was - to.y
    highlightSlide.start()
  }
  NumberAnimation { id: highlightSlide; target: root; property: "highlightShift"; to: 0; duration: Motion.duration(Style, Motion.SWITCH_MS); easing.type: Easing.OutCubic }

  Rectangle {
    id: highlight
    objectName: "rowHighlight"
    parent: root.contentItem
    readonly property WatchlistRow row: root.featuredItem
    readonly property bool moving: !!row && row.moving
    visible: !!row && row.visible && row.highlighted
    z: moving ? row.z - 0.25 : -1
    width: row ? row.width : 0
    height: row ? row.height : 0
    y: row ? row.y + (moving ? 0 : root.highlightShift) : 0
    opacity: row ? row.opacity : 1
    radius: root.look.retro ? 0 : Style.cornerRadius
    color: Style.selectedFillFor(root.look.foreground, Commons.Color.accent)
    border.width: row && row.cursor ? Style.hoverBorderWidth : 0
    border.color: Style.hoverBorderFor(root.look.foreground, Commons.Color.accent)
    Behavior on color { ColorAnimation { duration: Motion.duration(Style, 60) } }
    Rectangle { z: -1; anchors.fill: parent; radius: parent.radius; visible: highlight.moving; color: root.look.ground }
  }

  delegate: WatchlistRow {
    id: rowDelegate
    required property var model
    required property int index
    symbol: model.symbol
    width: root.width
    height: root.rowHeight
    scrollWidth: scrollBar.visible ? scrollBar.width : 0
    calendars: root.calendars
    look: root.look
    lifted: symbol === dragCtl.lifted
    liftedY: dragCtl.liftedY
    dragShiftAnim: dragCtl.lifted !== "" && !dropGlide.running
    dragShift: dragCtl.lifted === "" || lifted ? 0
      : (index > dragCtl.fromIndex && index <= dragCtl.slot ? -root.rowPitch
        : index < dragCtl.fromIndex && index >= dragCtl.slot ? root.rowPitch : 0)
    listAnimating: root.listAnimating
    lineSeen: root.seenLines[symbol] === true
    ListView.delayRemove: lifted || folding
    ListView.onRemove: {
      if (root.animateList && root.seen && root.visible && !lifted && Motion.duration(Style, 120) > 0) startFold()
    }
    property string registeredSym: ""
    function syncRegistration() {
      if (registeredSym === symbol) return
      if (registeredSym !== "") root.unregisterRow(registeredSym, rowDelegate)
      registeredSym = symbol
      if (symbol !== "" && parent !== null) root.registerRow(symbol, rowDelegate)
    }
    onSymbolChanged: {
      if (registeredSym !== "") {
        hadLine = true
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
    onFoldingChanged: root.syncFolding()
    onLineDrawn: function(sym) { root.seenLines[sym] = true }

    inSight: parent !== null && (lifted || (y + height > root.contentY - root.rowPitch && y < root.contentY + root.sightHeight + root.rowPitch))
    inView: inSight && root.surfaceOpen && root.seen
    menuCovers: root.menuCovers > 0 ? root.menuCovers - (y - root.contentY) : 0
    readonly property bool live: parent !== null && (inSight || folding)
    readonly property var night: live ? (root.nights ? (root.nights[symbol] || null) : null) : null
    readonly property var newestTrade: live ? (root.newestTrades[symbol] || null) : null
    quote: live ? (root.quotes[symbol] || null) : null
    day: live && quote ? Chart.lineDay(symbol, quote,
      root.hasNightsMap ? (night ? ({ [symbol]: night }) : ({})) : null,
      root.calendars, root.dayClock) : null
    readonly property int sightScrub: inSight ? root.scrubShown : 0
    view: live && quote ? Figures.listRow(quote, root.changeMode, newestTrade, sightScrub ? day : null, sightScrub) : null
    status: live ? (root.entryOf(symbol) ? root.entryOf(symbol).status : "loading") : "loading"
    freshness: live ? root.freshnessOf(symbol, quote, newestTrade) : null
    newestOld: live ? Figures.newestStale(view ? view.newest : null, root.now) : false
    overnightList: root.overnightList
    minuteNow: rowDelegate.inSight && root.overnightList ? root.minuteNow : 0
    sourceDown: root.sourceDown
    pinned: symbol === root.pinned
    featuredRow: symbol === root.featuredSymbol
    cursor: symbol === root.cursorRow
    removable: symbol === root.cursorRow && symbol === root.cursorSymbol && symbol !== root.scrolledUnder && dragCtl.lifted === ""
    scrubX: day && sightScrub ? Chart.tradeFraction(day, sightScrub) : -1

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
    onListsRequested: function(x, y, second) { if (root.clickRow(symbol, x, y, second)) root.listsRequested(symbol) }
    onDragStarted: function(y) { root.beginDrag(symbol, y) }
    onDragMoved: function(y) { dragCtl.moveTo(y) }
    onDragEnded: dragCtl.end()
    onDragCanceled: dragCtl.cancel()
  }
}
