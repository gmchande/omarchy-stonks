pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import "Layout.js" as Layout

// Shared drag-to-reorder controller for Watchlist and ManageLists: tracks the
// lifted item, live target slot, edge auto-scroll, and drop-glide settle.
Item {
  id: drag

  property var listView: null
  property var items: []
  property int pitch: 1
  property real sight: 0
  property real reach: 0
  property int minIndex: 0

  property string lifted: ""
  property real liftedY: 0
  readonly property int fromIndex: lifted !== "" ? items.indexOf(lifted) : -1
  property int slot: -1
  property real offset: 0
  property real pointer: 0
  property real topAnchor: 0
  property real bottomAnchor: 0

  readonly property real contentY: listView ? Math.max(0, listView.contentY - listView.originY) : 0
  readonly property real topEdge: Math.min(pitch, topAnchor)
  readonly property real bottomEdge: Math.max(sight - pitch, bottomAnchor)
  readonly property real depth: pointer < topEdge ? pointer - topEdge : pointer > bottomEdge ? pointer - bottomEdge : 0
  readonly property bool gliding: dropGlide.running
  readonly property bool edgeHeld: lifted !== "" && !dropGlide.running && (depth < 0 ? contentY > 0 : depth > 0 && contentY < reach)

  signal scrollRequested(real nextY)
  signal slotMoved(int to)
  signal committed(string item, int from, int to)
  signal settled(string item, int to)

  function shiftFor(index) {
    if (lifted === "" || fromIndex < minIndex) return 0
    if (index > fromIndex && index <= slot) return -pitch
    if (index < fromIndex && index >= slot) return pitch
    return 0
  }

  function begin(item, y) {
    var from = items.indexOf(item)
    if (from < minIndex) return false
    dropGlide.stop()
    offset = y - from * pitch
    pointer = y - contentY
    topAnchor = pointer
    bottomAnchor = pointer
    liftedY = from * pitch
    slot = from
    lifted = item
    return true
  }

  function moveTo(y) {
    if (lifted === "") return
    pointer = y - contentY
    if (pointer > topAnchor) topAnchor = pointer
    if (pointer < bottomAnchor) bottomAnchor = pointer
    liftedY = Math.max(minIndex * pitch, Math.min((items.length - 1) * pitch, y - offset))
    var nextSlot = Math.max(minIndex, Layout.dragSlot(liftedY / pitch, slot, items.length))
    if (nextSlot !== slot) {
      slot = nextSlot
      slotMoved(slot)
    }
  }

  function end() {
    var from = fromIndex
    var to = slot
    var item = lifted
    if (from < minIndex || to < minIndex || to >= items.length) { cancel(); return }
    var targetY = to * pitch
    var instant = Math.abs(liftedY - targetY) < 0.5 || Layout.duration(Style, 160) <= 0
    if (from !== to) committed(item, from, to)
    if (instant) {
      liftedY = targetY
      lifted = ""
      slot = -1
      settled(item, to)
      return
    }
    dropGlide.to = targetY
    dropGlide.start()
  }

  function cancel() {
    dropGlide.stop()
    if (lifted === "") return
    lifted = ""
    slot = -1
  }

  FrameAnimation {
    running: drag.edgeHeld
    onTriggered: {
      var by = 8 * Math.max(-2, Math.min(2, drag.depth / Math.max(1, drag.pitch))) * drag.pitch * Math.min(frameTime, 0.05)
      drag.scrollRequested(Math.max(0, Math.min(drag.reach, drag.contentY + by)))
    }
  }

  Connections {
    target: drag.listView
    function onContentYChanged() {
      if (drag.lifted !== "" && !dropGlide.running) drag.moveTo(drag.pointer + drag.contentY)
    }
  }

  NumberAnimation {
    id: dropGlide
    target: drag
    property: "liftedY"
    duration: Layout.duration(Style, 160)
    easing.type: Easing.OutCubic
    onFinished: {
      var item = drag.lifted
      var to = drag.slot
      drag.lifted = ""
      drag.slot = -1
      drag.settled(item, to)
    }
  }
}
