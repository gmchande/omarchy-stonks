pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Figures.js" as Figures
import "Format.js" as Format
import "Layout.js" as Layout
import "Chart.js" as Chart

// The ⋯ menu ("more"), Sort ("sort") and a row's menu ("row"): their cards,
// opening and closing, focus, keys and rows.
FocusScope {
  id: root

  // "more" | "sort" | "row"
  property string mode: "more"
  property Look look
  property bool open: false
  // Opened from the keyboard, it lights its row at once. Opened by mouse, it
  // lights nothing until the pointer moves onto a row or a key is pressed.
  property bool byKey: false
  property bool active: false
  property bool seen: true
  property bool still: false

  // "more" inputs
  property var windowHost: null
  property var barPill: null
  property bool soundsOn: false
  property string symbol: ""
  property var quote: null
  property var day: null
  property var newest: null
  property var calendars: null
  property string changeMode: "pct"

  // "sort" inputs
  property string order: "manual"
  property bool reversed: false

  // "row" inputs
  property var lines: []
  // The line the menu may turn into, which has its width from the start.
  property string question: ""
  property int maxWidth: 0

  signal soundsRequested()
  signal helpRequested()
  signal orderChosen(string order, bool reversed)
  signal unitChosen(string mode)
  // `pointed`: taken by a click, not a key.
  signal lineTaken(int index, bool pointed)
  signal dismissed()

  readonly property int inset: Style.space(4)
  readonly property int pad: Style.space(10)
  readonly property int markX: Style.space(22)
  readonly property int toggleWidth: Math.round(Style.font.body * 1.2 * 1.9)

  property int cursor: 0
  property bool cursorActive: false

  readonly property var entries: {
    if (!open && !reveal.drawn) return []
    var out = []
    if (mode === "sort") {
      var chosen = Layout.sortIndex(order, reversed)
      out.push({ kind: "section", label: "SORT" })
      Layout.SORTS.forEach(function(sort, i) {
        out.push({ kind: "item", sort: sort, objectName: "order-" + sort.order + (sort.reversed ? "-reversed" : ""),
          label: sort.label, ticked: i === chosen, detail: i === 0 ? "drag rows" : "" })
      })
      out.push({ kind: "sep" }, { kind: "section", label: "SHOW CHANGE AS" })
      ;["pct", "abs"].forEach(function(unit) {
        var move = quote ? Figures.rowModel(quote, 0, unit, newest) : null
        out.push({ kind: "item", unit: unit, objectName: "unit-" + unit, label: unit === "pct" ? "Percent" : "Amount",
          ticked: changeMode === unit, detail: move ? Format.lookSigns(move.changeText, look.retro) : "",
          detailColor: look.toneColor(move ? move.tone : "flat") })
      })
    } else if (mode === "more") {
      if (barPill) {
        out.push({ kind: "section", label: "IN THE BAR" })
        barPill.barStyles.forEach(function(form) {
          out.push({ kind: "item", form: form, objectName: "bar-" + form, ticked: form === barPill.barStyle })
        })
        out.push({ kind: "sep" })
      }
      out.push({ kind: "item", id: "sounds", objectName: "soundToggle", label: "Sounds", toggle: true, on: soundsOn })
      if (windowHost) out.push({ kind: "item", id: "window", objectName: "openWindow", label: "Open in a window" })
      out.push({ kind: "item", id: "help", objectName: "shortcuts", label: "Keyboard shortcuts", detail: "?" })
    } else {
      lines.forEach(function(line, i) {
        if (i === 2) out.push({ kind: "sep" })
        out.push({ kind: "item", objectName: "rowMenuLine", label: line })
      })
    }
    var items = 0
    out.forEach(function(entry) { if (entry.kind === "item") entry.at = items++ })
    return out
  }
  readonly property var items: entries.filter(function(entry) { return entry.kind === "item" })
  // The menu can lose rows while it's open, as when removing everywhere asks.
  onItemsChanged: cursor = Math.max(0, Math.min(cursor, items.length - 1))
  // A question that takes a clicked line's place waits as a menu opened by
  // mouse does, lit by the pointer's next move or a key, and takes no click
  // for a double-click's time: the second press isn't its answer.
  function waitForPointer() {
    cursorActive = false
    pointerGate.reset()
    justAsked.restart()
  }
  Timer { id: justAsked; interval: Application.styleHints.mouseDoubleClickInterval }

  FontMetrics { id: rowMetrics; font.family: root.look.fontFamily; font.pixelSize: Style.font.body }

  implicitWidth: {
    var font = rowMetrics.font
    var gap = Style.space(18)
    var inner = mode === "more" ? markX + fullestFace.implicitWidth : mode === "row" ? pad + Math.max(Style.space(100), rowMetrics.advanceWidth(question)) : 0
    for (var i = 0; i < items.length; i++) {
      var item = items[i]
      var left = item.ticked !== undefined ? markX : pad
      if (item.form === "icon") inner = Math.max(inner, left + Style.bar.iconCanvas + Style.space(8) + rowMetrics.advanceWidth("Bull or bear"))
      else if (!item.form) {
        var right = item.detail ? gap + rowMetrics.advanceWidth(item.detail) : item.toggle ? gap + toggleWidth : 0
        inner = Math.max(inner, left + rowMetrics.advanceWidth(item.label || "") + right)
      }
    }
    var total = Math.ceil(inner) + pad + inset * 2
    return maxWidth > 0 ? Math.min(maxWidth, total) : total
  }
  height: contents.implicitHeight + 2 * inset

  // The bar form that shows the most, never seen: the menu is wide enough to
  // show it whole.
  Loader {
    id: fullestFace
    active: (root.open || root.visible) && root.mode === "more" && !!root.barPill
    opacity: 0
    sourceComponent: PillFace {
      hidden: true
      form: root.barPill.barStyles[root.barPill.barStyles.length - 1]
      look: root.look
      symbol: root.symbol
      quote: root.quote
      stock: root.stock
    }
  }

  visible: reveal.drawn
  enabled: active
  property alias opensUp: reveal.opensUp
  readonly property alias full: reveal.full
  Behavior on height {
    enabled: root.open && reveal.full
    NumberAnimation { duration: Layout.duration(Style, 160); easing.type: Easing.OutCubic }
  }
  function settle() { reveal.settle() }

  onActiveChanged: {
    if (active) {
      cursor = Math.max(0, items.findIndex(function(item) { return item.ticked }))
      cursorActive = byKey
      pointerGate.reset()
      Qt.callLater(function() { if (root.active) root.forceActiveFocus() })
    } else {
      root.focus = false
    }
  }

  // ---- Actions & keys

  function light(index) {
    cursor = index
    cursorActive = true
  }

  function activate(index, pointed) {
    var item = items[index]
    if (!item || (pointed && justAsked.running)) return
    light(index)
    if (item.sort) orderChosen(item.sort.order, item.sort.reversed)
    else if (item.unit) unitChosen(item.unit)
    else if (item.form) barPill.persistBarStyle(item.form)
    else if (item.id === "sounds") soundsRequested()
    else if (item.id === "help") helpRequested()
    else if (item.id === "window") { var host = windowHost; dismissed(); if (host) host.open("{}") }
    else lineTaken(index, !!pointed)
  }

  // The first key lights the row it starts from.
  function moveCursor(delta) {
    pointerGate.reset()
    light(cursorActive ? Math.max(0, Math.min(items.length - 1, cursor + delta)) : cursor)
  }

  function pressKey(event) {
    var k = event.key
    var t = Format.typedKey(event)
    var step = k === Qt.Key_Up || t === "k" ? -1 : k === Qt.Key_Down || t === "j" ? 1 : 0
    event.accepted = true
    if (step) moveCursor(step)
    else if (event.isAutoRepeat) return
    else if (k === Qt.Key_Escape || (mode === "more" && t === "m") || (mode === "sort" && t === "o")) dismissed()
    else if (cursorActive && (k === Qt.Key_Return || k === Qt.Key_Enter || k === Qt.Key_Space)) activate(cursor)
  }
  Keys.onPressed: function(event) { root.pressKey(event) }

  PointerMoveGate { id: pointerGate; referenceItem: root }

  Reveal {
    id: reveal
    look: root.look
    open: root.open
    popupCard: true
    moves: root.seen && !root.still
  }

  Column {
    id: contents
    parent: reveal.stage
    x: root.inset
    y: root.opensUp ? root.height - implicitHeight - root.inset : root.inset
    width: parent.width - 2 * root.inset

    Repeater {
      model: root.entries.length

      Item {
        id: slot
        required property int index
        readonly property var entry: root.entries[index] || ({ kind: "sep" })
        objectName: entry.objectName || ""
        width: contents.width
        height: entry.kind === "section" ? Style.space(index === 0 ? 24 : 26) : entry.kind === "sep" ? Style.space(9)
          : entry.form === "stacked" ? content.implicitHeight + root.inset * 2 : row.implicitHeight

        PanelSeparator {
          visible: slot.entry.kind === "sep"
          anchors.verticalCenter: parent.verticalCenter
          foreground: root.look.foreground
        }

        PanelSectionHeader {
          visible: slot.entry.kind === "section"
          x: root.pad
          anchors.bottom: parent.bottom
          anchors.bottomMargin: Style.space(4)
          text: slot.entry.kind === "section" ? slot.entry.label : ""
          foreground: root.look.foreground
          fontFamily: root.look.fontFamily
        }

        MenuRow {
          id: row
          visible: slot.entry.kind === "item"
          anchors.fill: parent
          look: root.look
          lit: root.cursorActive && slot.entry.at === root.cursor
          marks: slot.entry.ticked !== undefined
          mark: slot.entry.ticked ? "✓" : ""
          label: slot.entry.kind === "item" ? slot.entry.label || "" : ""
          detail: slot.entry.detail || ""
          detailColor: slot.entry.detailColor || root.look.dim
          onPointed: function(mouse) { if (root.active && pointerGate.moved(row, mouse)) root.light(slot.entry.at) }
          onTaken: root.activate(slot.entry.at, true)

          Loader {
            id: content
            active: root.visible && !!slot.entry.form
            width: parent.width
            height: parent.height
            sourceComponent: Item {
              implicitHeight: face.implicitHeight
              PillFace {
                id: face
                width: form === "stacked" ? implicitWidth : parent.width
                height: parent.height
                room: parent.width
                lineSlot: Style.space(16)
                form: slot.entry.form || ""
                look: root.look
                symbol: root.symbol
                quote: root.quote
                stock: root.stock
                geometry: root.geometry
              }
              StonksText {
                visible: face.form === "icon"
                x: face.implicitWidth + Style.space(8)
                anchors.verticalCenter: parent.verticalCenter
                text: "Bull or bear"
                color: root.look.foreground
                font.family: root.look.fontFamily
                font.pixelSize: Style.font.body
              }
            }
          }

          Loader {
            active: !!slot.entry.toggle
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            sourceComponent: ToggleSwitch {
              interactive: false
              checked: !!slot.entry.on
              rounded: !root.look.retro && Style.cornerRadius > 0
              trackHeight: Math.round(Style.font.body * 1.2)
              foreground: root.look.foreground
              accent: Commons.Color.accent
            }
          }
        }
      }
    }
  }

  // Every look shares one chart, worked out only while the menu shows.
  readonly property var geometry: visible && barPill && day ? Chart.chartGeometry(day, calendars) : null
  readonly property var stock: visible && barPill && quote ? Figures.rowModel(quote, 0, changeMode, newest) : null
}
