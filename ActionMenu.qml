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
  signal lineTaken(int index)
  signal dismissed()

  readonly property int inset: Style.space(4)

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
  readonly property bool ticks: items.some(function(item) { return item.ticked !== undefined })
  // The menu can lose rows while it's open, as when removing everywhere asks.
  onItemsChanged: cursor = Math.max(0, Math.min(cursor, items.length - 1))

  FontMetrics { id: rowMetrics; font.family: root.look.fontFamily; font.pixelSize: Style.font.body }

  implicitWidth: {
    if (mode === "more") {
      var face = fullestFace.implicitWidth + Style.space(26) + Style.space(10) + inset * 2
      return Math.max(Style.space(232), Math.min(maxWidth, Math.ceil(face)))
    }
    if (mode === "sort") return Style.space(236)
    var font = rowMetrics.font
    var widest = lines.concat(question).reduce(function(most, line) { return Math.max(most, rowMetrics.advanceWidth(line)) }, Style.space(120))
    return Math.min(maxWidth > 0 ? maxWidth : 10000, Math.ceil(widest) + Style.space(20) + inset * 2)
  }
  height: contents.implicitHeight + 2 * inset

  // The bar form that shows the most, never seen: the menu is wide enough to
  // show it whole.
  Loader {
    id: fullestFace
    active: root.visible && root.mode === "more" && !!root.barPill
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

  function activate(index) {
    var item = items[index]
    if (!item) return
    light(index)
    if (item.sort) orderChosen(item.sort.order, item.sort.reversed)
    else if (item.unit) unitChosen(item.unit)
    else if (item.form) barPill.persistBarStyle(item.form)
    else if (item.id === "sounds") soundsRequested()
    else if (item.id === "help") helpRequested()
    else if (item.id === "window") { var host = windowHost; dismissed(); if (host) host.open("{}") }
    else lineTaken(index)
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
        height: entry.kind === "section" ? Style.space(24) : entry.kind === "sep" ? Style.space(9)
          : entry.form === "stacked" ? content.implicitHeight + root.inset * 2 : row.implicitHeight

        PanelSeparator {
          visible: slot.entry.kind === "sep"
          anchors.verticalCenter: parent.verticalCenter
          foreground: root.look.foreground
        }

        StonksText {
          visible: slot.entry.kind === "section"
          x: Style.space(10)
          height: parent.height
          verticalAlignment: Text.AlignVCenter
          text: slot.entry.kind === "section" ? slot.entry.label : ""
          font.family: root.look.fontFamily
          font.pixelSize: Style.font.caption
          color: root.look.dim
        }

        MenuRow {
          id: row
          visible: slot.entry.kind === "item"
          anchors.fill: parent
          look: root.look
          lit: root.cursorActive && slot.entry.at === root.cursor
          marks: root.ticks
          mark: slot.entry.ticked ? "✓" : ""
          label: slot.entry.kind === "item" ? slot.entry.label || "" : ""
          detail: slot.entry.detail || ""
          detailColor: slot.entry.detailColor || root.look.dim
          onPointed: function(mouse) { if (root.active && pointerGate.moved(row, mouse)) root.light(slot.entry.at) }
          onTaken: root.activate(slot.entry.at)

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

          Rectangle {
            visible: !!slot.entry.toggle
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            width: Style.space(28)
            height: Style.space(14)
            radius: root.look.retro ? 0 : height / 2
            color: slot.entry.on ? Commons.Color.accent : Style.selectedFillFor(root.look.foreground, Commons.Color.accent)
            Behavior on color { enabled: root.seen; ColorAnimation { duration: Layout.duration(Style, 120); easing.type: Easing.OutCubic } }
            Rectangle {
              y: Style.space(2)
              x: slot.entry.on ? parent.width - width - y : y
              width: parent.height - 2 * y
              height: width
              radius: root.look.retro ? 0 : width / 2
              color: slot.entry.on ? root.look.ground : root.look.dim
              Behavior on color { enabled: root.seen; ColorAnimation { duration: Layout.duration(Style, 120); easing.type: Easing.OutCubic } }
              Behavior on x { enabled: root.seen; NumberAnimation { duration: Layout.duration(Style, 120); easing.type: Easing.OutCubic } }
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
