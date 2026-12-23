pragma ComponentBehavior: Bound

import QtQuick
import Quickshell
import qs.Commons
import qs.Commons as Commons
import "Format.js" as Format
import "History.js" as History
// The Stonks window. StonksBody does the rest; it is built as the window
// first opens, and kept.
Item {
  id: root

  // The plugin's name, the manifest's (`Plugin`), the window's title: how
  // a window rule, and Stonks itself (`WindowHost.isWindow`), find it.
  property string name: ""
  property var service: null
  property var updates: null
  property var sounds: null
  property var camera: null
  property var trendColors: null
  property bool closingFromHost: false
  property string requestedSymbol: ""
  property string requestedRange: ""
  property bool onScreen: true

  readonly property bool ready: !!(service && service.ready)
  readonly property bool opened: window.visible
  readonly property string featuredSymbol: ready ? service.featuredSymbol : ""
  readonly property string range: ready ? service.range : "1D"
  readonly property var body: bodyLoader.item
  readonly property alias floatingWindow: window

  function open(payloadJson) {
    var payload = null
    if (typeof payloadJson === "string" && payloadJson.length <= 4096) {
      try { payload = JSON.parse(payloadJson || "{}") } catch (e) {}
    }
    var rawSymbol = payload && typeof payload.symbol === "string" ? payload.symbol.trim().toUpperCase() : ""
    requestedSymbol = Format.validSymbol(rawSymbol) ? rawSymbol : ""
    requestedRange = payload && typeof payload.range === "string" && History.historyRanges().indexOf(payload.range) >= 0 ? payload.range : ""
    closingFromHost = false
    // The views reset as the window opens, not as it closes. Shown first, so
    // the body reads the service again and the reset lays out the latest.
    var opening = !window.visible
    bodyLoader.active = true
    window.visible = true
    if (opening) root.body.resetInteraction()
    applyRequest()
    if (opening) root.body.motion.revealChart()
    if (updates) updates.check()
    refocusKeys()
  }

  function close() {
    closingFromHost = true
    if (root.body) root.body.freeze()
    if (service) service.flushSave()
    window.visible = false
    closingFromHost = false
  }

  // A listed stock asked for is the one shown, so a search's preview, which
  // would hide it, ends.
  function applyRequest() {
    if (!ready || !window.visible) return
    var symbol = requestedSymbol
    var range = requestedRange
    requestedSymbol = ""
    requestedRange = ""
    if (symbol && service.allSymbols.indexOf(symbol) >= 0) root.body.cancelAdding()
    service.summon(symbol, range)
  }

  function refresh() {
    if (ready) service.refresh()
  }

  function refocusKeys() { Qt.callLater(function() { if (keyCatcher) keyCatcher.forceActiveFocus() }) }

  // A window summoned while its service starts draws its chart in once ready.
  onReadyChanged: if (ready) Qt.callLater(function() {
    root.applyRequest()
    if (window.visible) root.body.motion.revealChart()
  })

  FloatingWindow {
    id: window
    title: root.name
    color: Commons.Color.background
    implicitWidth: 720
    implicitHeight: 760
    // The smallest height shows three whole rows, the chart giving way first.
    // The width scales with the text size: at a fixed 560, size 16 cuts
    // Tokyo's holiday header and crowds the figures.
    minimumSize: Qt.size(Style.space(560), root.body ? root.body.smallestHeight : 0)
    visible: false

    // The compositor's close freezes the body as ours does.
    onVisibleChanged: if (!visible && !root.closingFromHost) root.close()

    FocusScope {
      id: keyCatcher
      objectName: "keyCatcher"
      anchors.fill: parent
      focus: true
      function pressKey(event) {
        var body = root.body
        if (body.ownsKeys) return
        if (event.key === Qt.Key_Escape) {
          if (!event.isAutoRepeat) {
            if (body.showingHelp) body.showingHelp = false
            else if (!body.endScrub()) root.close()
          }
          event.accepted = true
        } else if (body.pressKey(event)) event.accepted = true
      }
      Keys.onPressed: function(event) { keyCatcher.pressKey(event) }

      MouseArea {
        anchors.fill: parent
        visible: !!root.body && (root.body.moreOpen || root.body.rowMenu !== null || root.body.listMenuOpen || root.body.orderMenuOpen)
        acceptedButtons: Qt.AllButtons
        onClicked: root.body.closeViews()
        onWheel: function(wheel) { wheel.accepted = true }
      }

      // Past the width the layout is drawn for, the body centres, so a wide
      // tiled window never splits a row into two islands.
      Loader {
        id: bodyLoader
        active: false
        width: Math.min(parent.width, Style.space(720))
        height: parent.height
        anchors.horizontalCenter: parent.horizontalCenter
        sourceComponent: StonksBody {
          service: root.ready ? root.service : null
          updates: root.updates
          sounds: root.sounds
          camera: root.camera
          surfaceOpen: window.visible
          onScreen: root.onScreen
          // Before the service is ready the empty hero's label says Loading.
          headerWhenMissing: root.ready ? "No data" : ""
          margins: Style.space(16)
          chartHeight: Style.space(220)
          minChartHeight: Style.space(136)
          upColor: root.trendColors ? root.trendColors.upOn(ground) : Commons.Color.foreground
          downColor: root.trendColors ? root.trendColors.downOn(ground) : Commons.Color.urgent
          onKeysReleased: root.refocusKeys()
          onRefreshRequested: root.refresh()
        }
      }
    }
  }
}
