pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Controls as Controls
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Chart.js" as Chart
import "Figures.js" as Figures
import "Market.js" as Market
import "Settings.js" as Settings
import "Layout.js" as Layout

// Native Qt ListView backed by a keyed ListModel updated via minimal
// remove/move/insert operations (`Layout.syncOrderedModel`), replacing the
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
  function sameMembers(a, b) {
    if (!a || !b || a.length !== b.length) return false
    var seen = Object.create(null)
    for (var i = 0; i < a.length; i++) seen[a[i]] = true
    for (var j = 0; j < b.length; j++) if (!seen[b[j]]) return false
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
  onScrollYChanged: if (dragCtl.lifted !== "" && !dropGlide.running) dragCtl.moveTo(dragCtl.pointer + scrollY)
  onSightHeightChanged: keepCursorInSight()
  readonly property string cursorRow: Layout.cursorRow(displayedSymbols, cursorSymbol, cursorSymbol === dragCtl.lifted, featuredSymbol,
    rowSize(), headedY, sightHeight)
  onHeadedYChanged: letGoUnseen()
  onDisplayedSymbolsChanged: letGoUnseen()
  function letGoUnseen() {
    if (keepingCursor) return
    if (cursorSymbol !== "" && !Layout.chosenSeen(displayedSymbols, cursorSymbol, cursorSymbol === dragCtl.lifted, rowSize(), headedY, sightHeight))
      cursorSymbol = ""
  }
  property real lastSight: 0
  function keepCursorInSight() {
    var keep = cursorSymbol !== "" ? (cursorSymbol !== dragCtl.lifted ? cursorSymbol : "") : featuredSymbol
    var at = displayedSymbols.indexOf(keep)
    if (keep !== "" && cursorSymbol === "" && !(at >= 0 && Layout.rowWhole(at, rowSize(), headedY, lastSight))) at = -1
    if (at >= 0 && sightHeight >= rowHeight && !wholeInSight(at, headedY)) {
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

  readonly property bool sortHeld: listHover.hovered || dragCtl.lifted !== "" || held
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
  displayMarginBeginning: rowPitch
  displayMarginEnd: rowPitch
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
    setScrollY(from + by)
    pointAtPointer(headedY !== from)
    return true
  }

  NumberAnimation {
    id: glide
    target: root
    property: "contentY"
    duration: Layout.duration(Style, 160)
    easing.type: Easing.OutCubic
  }
  function takeOver() { glide.stop() }
  function glideTo(y) {
    var s = clampScroll(y)
    var target = originY + s
    glide.stop()
    if (Math.abs(target - contentY) < 0.5) return
    glideTargetScroll = s
    glide.from = contentY
    glide.to = target
    glide.start()
  }
  function scrollToRow(index) {
    var at = Layout.topShowing(index, rowSize(), headedY, height)
    if (at !== headedY) glideTo(snappedScroll(at))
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

  function entryOf(symbol) { return entries && entries[symbol] ? entries[symbol] : null }
  function freshnessOf(symbol, quote, newestTrade) {
    var q = quote !== undefined ? quote : (quotes[symbol] || null)
    var nt = newestTrade !== undefined ? newestTrade : (newestTrades[symbol] || null)
    return Market.freshness(entryOf(symbol), q, now, owed[symbol] || 0, !!asking[symbol], nt, !!nightFailed[symbol], calendars)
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
    if (symbol === dragCtl.lifted && liftedLoader.item) return liftedLoader.item
    return liveDelegates[symbol] || foldingRows[symbol] || null
  }
  function rowItems() {
    var out = {}
    for (var s in liveDelegates) if (liveDelegates[s]) out[s] = liveDelegates[s]
    for (var f in foldingRows) if (foldingRows[f] && !out[f]) out[f] = foldingRows[f]
    if (dragCtl.lifted !== "" && liftedLoader.item) out[dragCtl.lifted] = liftedLoader.item
    return out
  }
  function rowResting(symbol) {
    if (displayedSymbols.indexOf(symbol) < 0) return false
    var row = rowItem(symbol)
    return !listAnimating && (!row || (!row.lifted && !row.moving && Math.abs(row.shift) < 0.5))
  }
  function spawnFold(sym, oldRow) {
    if (!oldRow || Layout.duration(Style, 120) <= 0) return
    if (foldingRows[sym]) {
      var prev = foldingRows[sym]
      delete foldingRows[sym]
      prev.endFold()
      prev.destroy()
    }
    var snap = oldRow.quote && oldRow.view
      ? { quote: oldRow.quote, day: oldRow.day, view: oldRow.view, status: oldRow.status, freshness: oldRow.freshness,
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
      quote: snap ? snap.quote : oldRow.quote,
      day: snap ? snap.day : oldRow.day,
      view: snap ? snap.view : oldRow.view,
      status: snap ? snap.status : oldRow.status,
      freshness: snap ? snap.freshness : oldRow.freshness,
      newestOld: snap ? snap.newestOld : oldRow.newestOld,
      scrubX: snap ? snap.scrubX : oldRow.scrubX,
      minuteNow: oldRow.minuteNow,
      reveal: oldRow.reveal,
      lineSeen: true,
      pinned: oldRow.pinned,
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
    ghost.startFold()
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

  function display(next, animate, ms, targetScroll) {
    if (sameList(displayedSymbols, next)) return
    var dur = ms || 160
    var anim = !!animate && visible && seen && !switching && Layout.duration(Style, dur) > 0
    var viewH = Math.max(sightHeight, height)
    var oldTop = contentY
    var oldBottom = oldTop + viewH
    var wasViewY = Object.create(null)
    var wasSeen = Object.create(null)
    var wasSet = Object.create(null)
    if (anim) {
      var nextSet = Object.create(null)
      for (var ns = 0; ns < next.length; ns++) nextSet[next[ns]] = true
      for (var i = 0; i < displayedSymbols.length; i++) {
        var sym = displayedSymbols[i]
        wasSet[sym] = true
        var existing = liveDelegates[sym]
        var at = existing && existing.parent !== null ? existing.y + existing.shift : originY + i * rowPitch
        wasViewY[sym] = at - oldTop
        wasSeen[sym] = at + rowHeight > oldTop && at < oldBottom
        if (!nextSet[sym] && existing && existing.parent !== null && existing.inSight && sym !== dragCtl.lifted)
          spawnFold(sym, existing)
      }
    }
    var keepScroll = targetScroll !== undefined ? targetScroll : scrollY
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
      // Always update rowModel in place: zero originY drift, immediate slot
      // layout for remaining rows while removed ghosts fold underneath, and
      // active MouseArea grabs keep forwarding coordinates via holdingDrag.
      Layout.syncModelInPlace(rowModel, "symbol", displayedSymbols)
      setScrollY(keepScroll)
      forceLayout()
      var newTop = contentY
      var newBottom = newTop + viewH
      var moved = false
      for (var j = 0; j < displayedSymbols.length; j++) {
        var s2 = displayedSymbols[j]
        var r2 = liveDelegates[s2]
        if (!r2 || r2.parent === null || r2.lifted) continue
        var inViewNow = r2.y + rowHeight > newTop && r2.y < newBottom
        if (!wasSet[s2] && inViewNow) {
          r2.join()
          moved = true
        } else if (inViewNow) {
          var d2 = wasViewY[s2] - (r2.y - newTop)
          if (Math.abs(d2) >= 0.5) {
            if (wasSeen[s2] || Math.abs(d2) <= viewH + rowPitch) r2.carry(d2, dur)
            else r2.sortArrive(d2 < 0 ? -0.4 * rowPitch : 0.4 * rowPitch)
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
    if (glide.running && glideTargetScroll > maxScroll) glideTo(maxScroll)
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
  function moveSelected(delta) { if (cursorRow) moveSymbol(cursorRow, delta) }

  readonly property alias reorder: dragCtl
  QtObject {
    id: dragCtl
    property string lifted: ""
    property real liftedY: 0
    readonly property int fromIndex: lifted !== "" ? root.displayedSymbols.indexOf(lifted) : -1
    property int slot: -1
    property real offset: 0
    property real pointer: 0
    property real topAnchor: 0
    property real bottomAnchor: 0
    readonly property real reach: root.maxScroll
    readonly property real topEdge: Math.min(root.rowPitch, topAnchor)
    readonly property real bottomEdge: Math.max(root.sightHeight - root.rowPitch, bottomAnchor)
    readonly property real depth: pointer < topEdge ? pointer - topEdge : pointer > bottomEdge ? pointer - bottomEdge : 0
    readonly property bool edgeHeld: lifted !== "" && !dropGlide.running && (depth < 0 ? root.scrollY > 0 : depth > 0 && root.scrollY < reach)

    function begin(symbol, y) {
      var from = root.displayedSymbols.indexOf(symbol)
      if (from < 0) return false
      dropGlide.stop()
      offset = y - from * root.rowPitch
      pointer = y - root.scrollY
      topAnchor = pointer; bottomAnchor = pointer
      liftedY = from * root.rowPitch
      slot = from; lifted = symbol
      return true
    }
    function moveTo(y) {
      if (lifted === "") return
      pointer = y - root.scrollY
      if (pointer > topAnchor) topAnchor = pointer
      if (pointer < bottomAnchor) bottomAnchor = pointer
      liftedY = Math.max(0, Math.min((root.displayedSymbols.length - 1) * root.rowPitch, y - offset))
      slot = Layout.dragSlot(liftedY / root.rowPitch, slot, root.displayedSymbols.length)
    }
    function end() {
      var from = fromIndex, to = slot
      if (from < 0 || to < 0 || to >= root.displayedSymbols.length) { cancel(); return }
      if (from !== to)
        root.commitManualOrder(Settings.movedSymbols(root.displayedSymbols, from, to))
      dropGlide.to = to * root.rowPitch
      dropGlide.start()
    }
    function cancel() {
      dropGlide.stop()
      if (lifted === "") return
      lifted = ""; slot = -1
    }
  }
  FrameAnimation {
    running: dragCtl.edgeHeld
    onTriggered: {
      var by = 8 * Math.max(-2, Math.min(2, dragCtl.depth / root.rowPitch)) * root.rowPitch * Math.min(frameTime, 0.05)
      root.takeOver()
      root.setScrollY(root.scrollY + by)
    }
  }
  NumberAnimation {
    id: dropGlide
    target: dragCtl; property: "liftedY"
    duration: Layout.duration(Style, 160); easing.type: Easing.OutCubic
    onFinished: {
      var at = root.displayedSymbols.indexOf(dragCtl.lifted)
      dragCtl.lifted = ""; dragCtl.slot = -1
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
    if (at < 0 || sightHeight < rowHeight || wholeInSight(at, scrollY)) return
    takeOver()
    setScrollY(restingTopFor(at, scrollY))
  }
  function reorderRows() {
    var next = view.shown.slice()
    if (sameList(next, displayedSymbols) || !seen || !visible || Layout.duration(Style, 220) <= 0) {
      layOut(); focusFeatured(); settleRows(); return
    }
    var viewH = Math.max(sightHeight, height)
    var oldTop = contentY
    var oldBottom = oldTop + viewH
    var wasViewY = Object.create(null)
    var wasSeen = Object.create(null)
    var wasIndex = Object.create(null)
    for (var i = 0; i < displayedSymbols.length; i++) {
      var s = displayedSymbols[i]
      wasIndex[s] = i
      var r = liveDelegates[s]
      var at = r && r.parent !== null ? r.y + r.shift : originY + i * rowPitch
      wasViewY[s] = at - oldTop
      wasSeen[s] = at + rowHeight > oldTop && at < oldBottom
    }
    highlightSlide.stop()
    highlightShift = 0
    displayedSymbols = next.slice()
    // Sync in place so scrolled sorts keep originY steady and glide visible
    // rows smoothly across viewport-relative positions, while settleRows() can
    // cancel every animation synchronously on list switch.
    Layout.syncModelInPlace(rowModel, "symbol", displayedSymbols)
    focusFeatured()
    forceLayout()
    forgetGoneCursor()
    var newTop = contentY
    var newBottom = newTop + sightHeight
    var moved = false
    for (var j = 0; j < next.length; j++) {
      var sym = next[j]
      var row = liveDelegates[sym]
      if (!row || row.parent === null) continue
      var toSeen = row.y + rowHeight > newTop && row.y < newBottom
      if (wasSeen[sym] && toSeen) {
        var delta = wasViewY[sym] - (row.y - newTop)
        if (Math.abs(delta) >= 0.5) { row.sortGlide(delta); moved = true }
        else row.settle()
      } else if (!wasSeen[sym] && toSeen) {
        var prevAt = wasIndex[sym] !== undefined ? wasIndex[sym] : j
        row.sortArrive(prevAt < j ? -0.4 * rowPitch : 0.4 * rowPitch)
        moved = true
      } else {
        row.settle()
      }
    }
    if (moved) {
      transitionMs = 220
      listAnimTimer.restart()
    } else {
      listAnimTimer.stop()
    }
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
    if (featuredAt >= 0 && !wholeInSight(featuredAt, scrollY)) {
      takeOver()
      setScrollY(restingTopFor(featuredAt, scrollY))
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
    visible: !!row && row.visible && row.highlighted
    z: moving ? row.z - 0.25 : -1
    width: row ? row.width : 0
    height: row ? row.height : 0
    y: row ? row.y + row.shift + row.dragShift + (moving ? 0 : root.highlightShift) : 0
    opacity: row ? row.opacity : 1
    radius: root.look.retro ? 0 : Style.cornerRadius
    color: Style.selectedFillFor(root.look.foreground, Commons.Color.accent)
    border.width: row && row.cursor ? Style.hoverBorderWidth : 0
    border.color: Style.hoverBorderFor(root.look.foreground, Commons.Color.accent)
    Behavior on color { ColorAnimation { duration: Layout.duration(Style, 60) } }
    Rectangle { z: -1; anchors.fill: parent; radius: parent.radius; visible: highlight.moving; color: root.look.ground }
  }

  // Transient ghost component for 120 ms folding removals underneath gliding rows.
  Component {
    id: foldGhostComponent
    WatchlistRow {
      overlay: true
      inSight: true
      inView: false
      z: -1
    }
  }

  // Dedicated lifted-row overlay parented to root (outside ListView delegate
  // culling) so a held row keeps drawing crisply while wheel or edge scrolling
  // takes its original slot far off-screen.
  Loader {
    id: liftedLoader
    parent: root
    z: 100
    x: 0
    y: dragCtl.liftedY - root.scrollY
    width: root.width
    height: root.rowHeight
    active: dragCtl.lifted !== ""
    sourceComponent: WatchlistRow {
      overlay: true
      lifted: true
      symbol: dragCtl.lifted
      scrollWidth: scrollBar.visible ? scrollBar.width : 0
      calendars: root.calendars
      look: root.look
      lineSeen: true
      inSight: true
      inView: root.surfaceOpen && root.seen
      readonly property var night: root.nights ? (root.nights[symbol] || null) : null
      readonly property var newestTrade: root.newestTrades[symbol] || null
      quote: root.quotes[symbol] || null
      day: quote ? Chart.lineDay(symbol, quote,
        root.hasNightsMap ? (night ? ({ [symbol]: night }) : ({})) : null,
        root.calendars, root.dayClock) : null
      view: quote ? Figures.listRow(quote, root.changeMode, newestTrade, root.scrubShown ? day : null, root.scrubShown) : null
      status: root.entryOf(symbol) ? root.entryOf(symbol).status : "loading"
      freshness: root.freshnessOf(symbol, quote, newestTrade)
      newestOld: Figures.newestStale(view ? view.newest : null, root.now)
      overnightList: root.overnightList
      minuteNow: root.overnightList ? root.minuteNow : 0
      sourceDown: root.sourceDown
      pinned: symbol === root.pinned
      featuredRow: symbol === root.featuredSymbol
      cursor: true
      removable: false
      scrubX: day && root.scrubShown ? Chart.tradeFraction(day, root.scrubShown) : -1
    }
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
    dragShiftAnim: dragCtl.lifted !== "" && !dropGlide.running
    dragShift: dragCtl.lifted === "" || lifted || dragCtl.fromIndex < 0 ? 0
      : (index > dragCtl.fromIndex && index <= dragCtl.slot ? -root.rowPitch
        : index < dragCtl.fromIndex && index >= dragCtl.slot ? root.rowPitch : 0)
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
    onDragStarted: function(y) { root.beginDrag(symbol, y - root.originY) }
    onDragMoved: function(y) { dragCtl.moveTo(y - root.originY) }
    onDragEnded: dragCtl.end()
    onDragCanceled: dragCtl.cancel()
  }
}
