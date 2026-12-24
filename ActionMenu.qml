pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Figures.js" as Figures
import "Format.js" as Format
import "Layout.js" as Layout
import "Chart.js" as Chart

// Shared popup action menu powering More ("more"), Sort ("sort"), and the
// row context/remove menu ("row"). Owns card chrome, open/close fades, focus,
// keyboard navigation, PointerMoveGate hover, and More's inline BarLookMenu.
FocusScope {
  id: root

  // "more" | "sort" | "row"
  property string mode: "more"
  property Look look
  property bool open: false
  property bool active: false
  property bool seen: true
  property bool still: false
  property bool fades: mode === "row"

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
  property int startLine: -1
  property int maxWidth: 0

  signal soundsRequested()
  signal helpRequested()
  signal orderChosen(string order, bool reversed)
  signal unitChosen(string mode)
  signal lineTaken(int index)
  signal dismissed()

  readonly property int inset: Style.space(4)
  readonly property int pad: Style.space(10)
  readonly property int itemHeight: mode === "row" ? Style.space(32) : Style.space(28)
  readonly property var barNames: ({ sparkline: "SmoothChart.Sparkline", full: "SmoothChart.Sparkline & price", arrow: "Arrow",
    text: "Price", icon: "Icon", stacked: "Symbol & change" })

  property int cursor: 0
  property bool choosingBar: false
  readonly property bool closing: disappear.running

  readonly property var entries: {
    var out = []
    var idx = 0
    if (mode === "sort") {
      var selectedSort = Layout.sortIndex(order, reversed)
      out.push({ kind: "section", label: "SORT" })
      for (var i = 0; i < Layout.SORTS.length; i++) {
        var s = Layout.SORTS[i]
        out.push({ kind: "item", actionIndex: idx++, id: "sort:" + i, sort: s,
          objectName: "order-" + s.order + (s.reversed ? "-reversed" : ""),
          label: s.label, checked: selectedSort === i, detail: i === 0 ? "drag rows" : "", detailColor: look.dim })
      }
      out.push({ kind: "sep" })
      out.push({ kind: "section", label: "SHOW CHANGE AS" })
      var units = ["pct", "abs"]
      for (var u = 0; u < units.length; u++) {
        var unit = units[u]
        var move = quote ? Figures.rowModel(quote, 0, unit, newest) : null
        var ink = move?.tone === "up" ? look.upColor : move?.tone === "down" ? look.downColor : look.dim
        out.push({ kind: "item", actionIndex: idx++, id: "unit:" + unit, unit: unit,
          objectName: "unit-" + unit, label: unit === "pct" ? "Percent" : "Amount",
          checked: changeMode === unit, detail: move ? Format.lookSigns(move.changeText, look.retro) : "", detailColor: ink })
      }
    } else if (mode === "more") {
      out.push({ kind: "item", actionIndex: windowHost ? idx++ : -1, hidden: !windowHost, id: "window", objectName: "openWindow", label: "Open in a window" })
      out.push({ kind: "sep", hidden: !windowHost })
      out.push({ kind: "item", actionIndex: idx++, id: "sounds", objectName: "soundToggle", label: "Sounds", toggle: true, toggleOn: soundsOn })
      out.push({ kind: "item", actionIndex: barPill ? idx++ : -1, hidden: !barPill, id: "bar", objectName: "inTheBar", label: "In the bar",
        detail: barPill ? (barNames[barPill.barStyle] || "") + "  ›" : "", detailColor: look.dim, submenu: true })
      out.push({ kind: "sep" })
      out.push({ kind: "item", actionIndex: idx++, id: "help", objectName: "shortcuts", label: "Keyboard shortcuts", detail: "?", detailColor: look.dim })
    } else {
      for (var r = 0; r < lines.length; r++) {
        if (r === 2 && lines.length > 2) out.push({ kind: "sep" })
        out.push({ kind: "item", actionIndex: idx++, id: "row:" + r, rowIndex: r, objectName: "rowMenuLine", label: lines[r] })
      }
    }
    return out
  }

  readonly property var actionEntries: entries.filter(function(e) { return e.kind === "item" && !e.hidden })

  FontMetrics { id: rowMetrics; font.family: root.look.fontFamily; font.pixelSize: Style.font.bodySmall }

  width: {
    if (mode === "more") return Style.space(232)
    if (mode === "sort") return Style.space(236)
    var font = rowMetrics.font
    var widest = Style.space(120)
    for (var i = 0; i < lines.length; i++) widest = Math.max(widest, rowMetrics.advanceWidth(lines[i]))
    return Math.min(maxWidth > 0 ? maxWidth : 10000, Math.ceil(widest) + pad * 2 + inset * 2)
  }
  height: mode === "more" && choosingBar && flyout.implicitHeight > 0 ? flyout.implicitHeight : contents.implicitHeight + 2 * inset

  // ---- Lifecycle & fades

  visible: false
  enabled: active
  Component.onCompleted: settle()

  function settle() {
    appear.stop()
    disappear.stop()
    visible = open
    opacity = 1
  }

  onOpenChanged: {
    if (open) {
      disappear.stop()
      visible = true
      if (fades && seen && !still && Layout.duration(Style, 140) > 0) {
        appear.stop(); opacity = 0; appear.start()
      } else {
        appear.stop(); opacity = 1
      }
      return
    }
    if (visible && fades && seen && !still && Layout.duration(Style, 100) > 0) {
      appear.stop(); disappear.restart()
    } else {
      appear.stop(); disappear.stop(); visible = false; opacity = 1
    }
  }
  onStillChanged: if (still) { if (appear.running) appear.pause(); if (disappear.running) disappear.pause() }
  onSeenChanged: if (!seen) Qt.callLater(function() { if (!root.seen && !root.still) root.settle() })
  Connections {
    target: Style
    ignoreUnknownSignals: true
    function onReduceMotionChanged() { if (Style.reduceMotion) root.settle() }
  }
  NumberAnimation { id: appear; target: root; property: "opacity"; to: 1; duration: Layout.duration(Style, 140); easing.type: Easing.Bezier; easing.bezierCurve: Layout.curve(Style) }
  NumberAnimation {
    id: disappear; target: root; property: "opacity"; to: 0
    duration: Layout.duration(Style, 100); easing.type: Easing.OutCubic
    onFinished: { root.visible = false; root.opacity = 1 }
  }
  onOpacityChanged: {
    if (appear.running && opacity > 0.985) { appear.stop(); opacity = 1 }
    else if (disappear.running && opacity < 0.01) { disappear.stop(); visible = false; opacity = 1 }
  }

  onActiveChanged: {
    if (active) {
      choosingBar = false
      cursor = mode === "sort" ? Layout.sortIndex(order, reversed) : mode === "row" ? startLine : 0
      pointerGate.reset()
      Qt.callLater(function() { if (root.active) root.forceActiveFocus() })
    } else {
      choosingBar = false
      root.focus = false
    }
  }
  onStartLineChanged: if (active && mode === "row") cursor = startLine

  // ---- Actions & keys

  function activate(index) {
    var entry = index >= 0 && index < actionEntries.length ? actionEntries[index] : null
    if (!entry) return
    if (mode === "sort") {
      if (entry.sort) orderChosen(entry.sort.order, entry.sort.reversed)
      else if (entry.unit) unitChosen(entry.unit)
    } else if (mode === "row") {
      lineTaken(entry.rowIndex)
    } else {
      if (entry.id === "window") { var host = windowHost; dismissed(); if (host) host.open("{}") }
      else if (entry.id === "sounds") soundsRequested()
      else if (entry.id === "bar") choosingBar = !choosingBar
      else if (entry.id === "help") helpRequested()
    }
  }

  function moveCursor(delta) {
    var count = actionEntries.length
    if (count === 0) return
    pointerGate.reset()
    if (cursor < 0) cursor = delta > 0 ? 0 : count - 1
    else cursor = Math.max(0, Math.min(count - 1, cursor + delta))
  }

  function pressKey(event) {
    var k = event.key
    var t = Format.typedKey(event)
    var repeat = !!event.isAutoRepeat
    event.accepted = true
    if (mode === "row") {
      if (k === Qt.Key_Escape) { if (!repeat) dismissed() }
      else if (k === Qt.Key_Down) moveCursor(1)
      else if (k === Qt.Key_Up) moveCursor(-1)
      else if ((k === Qt.Key_Return || k === Qt.Key_Enter) && cursor >= 0 && !repeat) activate(cursor)
      return
    }
    var step = k === Qt.Key_Up || t === "k" ? -1 : k === Qt.Key_Down || t === "j" ? 1 : 0
    var left = k === Qt.Key_Left || t === "h"
    var right = k === Qt.Key_Right || t === "l"
    var take = k === Qt.Key_Return || k === Qt.Key_Enter || k === Qt.Key_Space
    if (repeat && !step) return
    if (mode === "sort") {
      if (step) moveCursor(step)
      else if (k === Qt.Key_Escape || t === "o") dismissed()
      else if (take) activate(cursor)
      return
    }
    if (t === "m") dismissed()
    else if (choosingBar) {
      if (step) (flyout.item as BarLookMenu).move(step)
      else if (take) (flyout.item as BarLookMenu).choose()
      else if (k === Qt.Key_Escape || left || right) choosingBar = false
    } else if (k === Qt.Key_Escape) dismissed()
    else if (step) moveCursor(step)
    else if (take) activate(cursor)
    else if (actionEntries[cursor] && actionEntries[cursor].submenu && (left || right)) choosingBar = true
  }
  Keys.onPressed: function(event) { root.pressKey(event) }

  PointerMoveGate { id: pointerGate; referenceItem: root }

  // Solid opaque ground behind the normal control border.
  BorderSurface {
    anchors.fill: parent
    color: Util.alpha(root.look.ground, 1)
    radius: root.look.retro ? 0 : Style.cornerRadius
    BorderSurface {
      anchors.fill: parent
      radius: parent.radius
      color: "transparent"
      borderSpec: Border.controlSpec("normal", root.look.foreground, Commons.Color.accent)
    }
  }

  Column {
    id: contents
    visible: !(root.mode === "more" && root.choosingBar)
    x: root.inset
    y: root.inset
    width: parent.width - 2 * root.inset
    spacing: root.mode === "more" ? root.inset : 0

    Repeater {
      model: root.entries.length

      Item {
        id: slot
        required property int index
        readonly property var entry: index >= 0 && index < root.entries.length ? root.entries[index] : ({ kind: "sep" })
        readonly property string kind: entry.kind
        readonly property string modelData: kind === "item" ? (entry.label || "") : ""
        readonly property int actionIndex: kind === "item" ? entry.actionIndex : -1
        readonly property bool isCursor: kind === "item" && !entry.hidden && actionIndex === root.cursor
        objectName: kind === "item" ? (entry.objectName || "") : ""
        visible: !entry.hidden
        width: contents.width
        height: entry.hidden ? 0 : kind === "section" ? Style.space(24)
          : kind === "sep" ? (root.mode === "more" ? 1 : Style.space(9))
          : root.itemHeight

        PanelSeparator {
          visible: slot.kind === "sep"
          anchors.verticalCenter: parent.verticalCenter
          foreground: root.look.foreground
        }

        StonksText {
          visible: slot.kind === "section"
          x: Style.space(8)
          height: parent.height
          verticalAlignment: Text.AlignVCenter
          text: slot.kind === "section" ? (slot.entry.label || "") : ""
          font.family: root.look.fontFamily
          font.pixelSize: Style.font.caption
          color: root.look.dim
        }

        CursorSurface {
          visible: slot.kind === "item"
          anchors.fill: parent
          radius: root.look.retro ? 0 : Style.cornerRadius
          foreground: root.look.foreground
          hasCursor: slot.isCursor
        }

        StonksText {
          visible: slot.kind === "item" && root.mode === "sort"
          x: Style.space(8)
          anchors.verticalCenter: parent.verticalCenter
          text: slot.entry.checked ? "✓" : ""
          font.family: root.look.fontFamily
          font.pixelSize: Style.font.caption
          color: root.look.foreground
        }

        StonksText {
          visible: slot.kind === "item"
          x: root.mode === "sort" ? Style.space(26) : root.pad
          width: root.mode === "row" ? parent.width - root.pad * 2 : implicitWidth
          elide: root.mode === "row" ? Text.ElideRight : Text.ElideNone
          anchors.verticalCenter: parent.verticalCenter
          text: slot.modelData
          font.family: root.look.fontFamily
          font.pixelSize: root.mode === "row" ? Style.font.bodySmall : Style.font.body
          color: root.look.foreground
        }

        StonksText {
          visible: slot.kind === "item" && !!slot.entry.detail
          anchors.right: parent.right
          anchors.rightMargin: root.pad
          anchors.verticalCenter: parent.verticalCenter
          text: slot.entry.detail || ""
          font.family: root.look.fontFamily
          font.pixelSize: Style.font.caption
          color: slot.entry.detailColor || root.look.dim
        }

        Rectangle {
          visible: slot.kind === "item" && !!slot.entry.toggle
          anchors.right: parent.right
          anchors.rightMargin: root.pad
          anchors.verticalCenter: parent.verticalCenter
          width: Style.space(28)
          height: Style.space(14)
          radius: height / 2
          color: slot.entry.toggleOn ? Commons.Color.accent : Style.selectedFillFor(root.look.foreground, Commons.Color.accent)
          Rectangle {
            y: Style.space(2)
            x: slot.entry.toggleOn ? parent.width - width - y : y
            width: parent.height - 2 * y
            height: width
            radius: width / 2
            color: slot.entry.toggleOn ? root.look.ground : root.look.dim
            Behavior on x { NumberAnimation { duration: Layout.duration(Style, 120); easing.type: Easing.OutCubic } }
          }
        }

        MouseArea {
          visible: slot.kind === "item"
          anchors.fill: parent
          hoverEnabled: true
          cursorShape: Qt.PointingHandCursor
          onPositionChanged: function(mouse) {
            if (root.active && !(root.mode === "more" && root.choosingBar) && pointerGate.moved(slot, mouse))
              root.cursor = slot.actionIndex
          }
          onClicked: root.activate(slot.actionIndex)
        }
      }
    }
  }

  Loader {
    id: flyout
    active: root.mode === "more" && root.choosingBar
    width: root.width
    sourceComponent: BarLookMenu {
      objectName: "barLookMenu"
      look: root.look
      pill: root.barPill
      symbol: root.symbol
      quote: root.quote
      day: root.day
      newest: root.newest
      calendars: root.calendars
      changeMode: root.changeMode
      onBackRequested: root.choosingBar = false
      onChosen: function(style) {
        root.barPill.persistBarStyle(style)
        root.choosingBar = false
      }
    }
  }

  component BarLookMenu: Item {
    id: barLook
    property Look look
    property var pill
    property string symbol
    property var quote
    property var day
    property var newest
    property var calendars
    property string changeMode
    signal backRequested()
    signal chosen(string style)

    readonly property var styles: pill.barStyles
    readonly property var stock: quote ? Figures.rowModel(quote, 0, changeMode, newest) : null
    readonly property var geometry: day ? Chart.chartGeometry(day, calendars) : null
    readonly property color ink: stock?.tone === "up" ? look.upColor : stock?.tone === "down" ? look.downColor : look.dim
    readonly property int inset: Style.space(4)
    property int cursor: Math.max(0, styles.indexOf(pill.barStyle))
    implicitHeight: barContents.implicitHeight + 2 * inset

    function move(step) { cursor = Math.max(-1, Math.min(styles.length - 1, cursor + step)) }
    function choose() { if (cursor < 0) barLook.backRequested(); else barLook.chosen(styles[cursor]) }


    Column {
      id: barContents
      x: barLook.inset
      y: barLook.inset
      width: parent.width - 2 * barLook.inset
      spacing: barLook.inset
      BarChoiceLine { look: barLook.look;
        objectName: "barLookBack"
        width: barContents.width
        height: Style.space(28)
        isCursor: barLook.cursor === -1
        onTaken: barLook.backRequested()
        HoverHandler { onHoveredChanged: if (hovered) barLook.cursor = -1 }
        BarWord { look: barLook.look;
          x: Style.space(10)
          text: "‹  In the bar"
          color: barLook.look.dim
        }
      }
      PanelSeparator { foreground: barLook.look.foreground }
      Column {
        width: barContents.width
        Repeater {
          model: barLook.styles
          BarChoiceLine { look: barLook.look;
            id: line
            required property int index
            required property string modelData
            objectName: "bar-" + modelData
            width: barContents.width
            height: modelData === "stacked" ? stacked.implicitHeight + barLook.inset * 2 : Style.space(28)
            isCursor: barLook.cursor === index
            onTaken: barLook.chosen(modelData)
            HoverHandler { onHoveredChanged: if (hovered) barLook.cursor = line.index }
            BarWord { look: barLook.look;
              x: Style.space(6)
              text: line.modelData === barLook.pill.barStyle ? "✓" : ""
            }
            Animals.Bar {
              visible: line.modelData === "icon"
              x: Style.space(24)
              anchors.verticalCenter: parent.verticalCenter
              kind: Figures.animalKind(barLook.stock)
              upColor: barLook.look.upColor
              downColor: barLook.look.downColor
              cell: Math.max(1, Math.round(Style.effectiveSpacingScale))
              Rectangle {
                visible: parent.kind === ""
                anchors.verticalCenter: parent.verticalCenter
                width: parent.width
                height: Style.space(2)
                color: barLook.look.dim
              }
            }
            Column {
              id: stacked
              visible: line.modelData === "stacked"
              x: Style.space(24)
              y: barLook.inset
              StonksText {
                text: stacked.visible ? Format.stackedSymbol(barLook.symbol).join("\n") : ""
                color: barLook.look.foreground
                font.family: barLook.look.fontFamily
                font.pixelSize: Style.font.bodySmall
                font.bold: true
              }
              StonksText {
                text: !stacked.visible || !barLook.stock ? "…" : (barLook.changeMode === "abs"
                  ? Format.stackedMoney(barLook.stock.abs, barLook.quote.priceDigits)
                  : Format.stackedPct(barLook.stock.pct)).lines.join("\n")
                color: barLook.ink
                font.family: barLook.look.fontFamily
                font.pixelSize: Style.font.caption
              }
            }
            Row {
              visible: line.modelData !== "icon" && !stacked.visible
              x: Style.space(24)
              height: line.height
              spacing: Style.space(5)
              transformOrigin: Item.Left
              scale: Math.min(1, (line.width - x - barLook.inset) / Math.max(1, implicitWidth))
              Loader {
                active: line.modelData === "sparkline" || line.modelData === "full"
                visible: active
                width: Style.space(36)
                height: Style.space(13)
                anchors.verticalCenter: parent.verticalCenter
                sourceComponent: barLook.look.retro ? retroLine : smoothLine
              }
              BarWord { look: barLook.look;
                visible: line.modelData === "arrow"
                text: "➜"
                rotation: barLook.stock ? -Figures.arrowAngle(barLook.stock.pct) : 0
                color: barLook.ink
              }
              BarWord { look: barLook.look; text: barLook.symbol; font.bold: true }
              BarWord { look: barLook.look;
                visible: line.modelData === "full" || line.modelData === "text"
                text: barLook.stock ? barLook.stock.priceText : "…"
              }
              BarWord { look: barLook.look;
                text: barLook.stock ? Format.lookSigns(barLook.stock.changeText, barLook.look.retro) : "…"
                color: barLook.ink
                font.bold: true
              }
            }
          }
        }
      }
      PanelSeparator { foreground: barLook.look.foreground }
      StonksText {
        width: barContents.width
        height: Style.space(28)
        text: "Drag it in the bar to move it"
        horizontalAlignment: Text.AlignHCenter
        verticalAlignment: Text.AlignVCenter
        font.family: barLook.look.fontFamily
        font.pixelSize: Style.font.caption
        color: barLook.look.dim
      }
    }
    Component {
      id: smoothLine
      SmoothChart.Sparkline {
        geometry: barLook.geometry
        lineColor: barLook.ink
        greyColor: barLook.look.dim
        baselineColor: barLook.look.dimmer
      }
    }
    Component {
      id: retroLine
      RetroChart {
        geometry: barLook.geometry
        upColor: barLook.ink
        downColor: barLook.ink
        baselineColor: barLook.look.dimmer
        greyAside: true
        greyColor: barLook.look.dim
        pixel: 2
        gap: 1
        solid: true
      }
    }
  }

  component BarWord: StonksText {
    property Look look
    anchors.verticalCenter: parent.verticalCenter
    color: look.foreground
    font.family: look.fontFamily
    font.pixelSize: Style.font.bodySmall
  }

  component BarChoiceLine: Item {
    id: barChoice
    property Look look
    property bool isCursor: false
    signal taken()
    CursorSurface {
      anchors.fill: parent
      radius: barChoice.look.retro ? 0 : Style.cornerRadius
      foreground: barChoice.look.foreground
      hasCursor: barChoice.isCursor
    }
    MouseArea {
      anchors.fill: parent
      hoverEnabled: true
      cursorShape: Qt.PointingHandCursor
      onClicked: barChoice.taken()
    }
  }
}
