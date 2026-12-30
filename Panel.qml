pragma ComponentBehavior: Bound

import QtQuick
import Quickshell
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Layout.js" as Layout

// The watchlist panel: its opening, closing, keys and card. StonksBody
// does the rest; it is built as the panel first opens, and kept.
Panel {
  id: root
  // `moduleName` is the pill's, the plugin's id, which it hands over.

  property var anchorItem: null
  property var hostWidget: null
  readonly property var barIdentity: hostWidget || root
  readonly property var plugin: bar && bar.shell && typeof bar.shell.serviceFor === "function"
    ? bar.shell.serviceFor(moduleName) : null
  readonly property var service: plugin ? plugin.service : null
  readonly property var updates: plugin ? plugin.updates : null
  readonly property var sounds: plugin ? plugin.sounds : null
  readonly property var camera: plugin ? plugin.camera : null
  readonly property var trendColors: plugin ? plugin.trendColors : null
  readonly property int panelWidth: Style.space(480)
  // Up to six whole rows, at any font or text size.
  readonly property int maxRows: 6
  readonly property var body: bodyLoader.item
  readonly property alias keyboardPanel: panel
  readonly property int heightCap: body ? panel.verticalContentInset + body.chromeHeight
    + maxRows * body.rowPitch - body.rowGap : 0
  readonly property int bodyRoom: Math.min(root.heightCap, panel.availableCardHeight > 0 ? panel.availableCardHeight : root.heightCap)
    - panel.verticalContentInset
  readonly property int minBodyRoom: {
    if (!body) return 0
    var minRows = Math.min(body.rowCount, 3)
    return body.chromeHeight + (minRows > 0 ? minRows * body.rowPitch - body.rowGap : 0)
  }
  readonly property int scrollRoom: Math.max(root.bodyRoom, root.minBodyRoom)
  readonly property int bodyContentHeight: body ? body.fittedHeight(root.scrollRoom) : 0
  readonly property int fittedCardHeight: body ? panel.fittedContentHeight(body.fittedHeight(root.bodyRoom), root.heightCap) : 0
  // Omarchy 4.5's card eases its own height, as `drawnHeight`. Omarchy
  // 4.0's takes the height it's given at once, so there Stonks eases it, as
  // 1.1.0 did: the card is an item in a full-screen surface, so easing its
  // height resizes no window.
  readonly property bool shellEases: panel.drawnHeight !== undefined
  property real cardHeight: 0
  onFittedCardHeightChanged: if (!root.shellEases && root.opened) easeEdge()
  NumberAnimation { id: edgeEase; target: root; property: "cardHeight"; duration: Layout.duration(Style, 160); easing.type: Easing.Bezier; easing.bezierCurve: Layout.curve(Style) }
  function easeEdge() {
    edgeEase.stop()
    edgeEase.to = root.fittedCardHeight
    edgeEase.start()
  }
  // The card's edge as drawn, which the footer rides and the rows end at.
  readonly property real shownHeight: shellEases ? panel.drawnHeight : cardHeight
  // On 4.5, an open during the close's fade holds the card at the height on
  // screen until the shell eases its height again, just after the open, so
  // the reset's change (the key sheet giving way to the rows) eases from there.
  property int heldHeight: -1
  Connections {
    target: panel
    ignoreUnknownSignals: true
    function onHeightLiveChanged() { if (panel.heightLive) root.heldHeight = -1 }
  }

  // Open on a screen that's off, the panel asks for no more than the pill,
  // as a window no screen shows; the screens watch for that one to wake.
  readonly property bool screenOn: !root.service || !root.service.screens || root.service.screens.screenOn(panel.screen)
  readonly property bool dark: root.opened && !root.screenOn
  property var heldScreens: null
  property bool heldDark: false
  function holdScreens() {
    var screens = root.service ? root.service.screens : null
    var want = !!screens && root.dark
    if (heldScreens === screens && heldDark === want) return
    if (heldScreens && heldDark) heldScreens.panelDark(root, false)
    heldScreens = screens
    heldDark = want
    if (screens && want) screens.panelDark(root, true)
  }
  onServiceChanged: holdScreens()
  onDarkChanged: holdScreens()
  Component.onCompleted: holdScreens()
  Component.onDestruction: if (heldScreens && heldDark) heldScreens.panelDark(root, false)

  // An open during the close's fade leaves the card where it is on screen.
  Item {
    id: heldAnchor
    property Item pill: root.anchorItem
    readonly property var barWindow: pill ? pill.QsWindow.window : null
    parent: barWindow ? barWindow.contentItem : null
    visible: false
    function hold() {
      if (!pill || !parent) return
      var at = pill.mapToItem(parent, 0, 0)
      x = at.x; y = at.y; width = pill.width; height = pill.height
    }
  }

  // Shown first, so the body reads the service again and the reset lays out
  // the latest.
  function open() {
    var opening = !root.opened
    var fading = opening && panel.visible
    if (opening) root.heldHeight = fading && root.shellEases ? Math.round(panel.drawnHeight) : -1
    bodyLoader.active = true
    root.controller.show()
    if (updates) updates.check()
    if (opening) {
      panelScroller.contentY = 0
      root.body.resetInteraction()
      if (!fading) heldAnchor.hold()
      // On 4.0, an open during the close's fade eases the edge from where
      // it is.
      if (!root.shellEases) {
        if (fading) easeEdge()
        else {
          edgeEase.stop()
          root.cardHeight = root.fittedCardHeight
        }
      }
    }
    if (opening) root.body.motion.revealChart()
    Qt.callLater(function() { if (root.opened) setCenterHoverRevealSuppressed(true) })
  }

  function close() {
    setCenterHoverRevealSuppressed(false)
    if (root.body) root.body.freeze()
    if (service) service.flushSave()
    // Closing stops Stonks' own ease where it is for the fade.
    edgeEase.stop()
    root.controller.hide()
  }

  function toggle() {
    if (root.opened) root.close()
    else root.open()
  }

  function switchPanel(direction) {
    if (root.bar && typeof root.bar.switchPanelFrom === "function")
      return root.bar.switchPanelFrom(root.barIdentity, direction)
    return false
  }

  function setCenterHoverRevealSuppressed(value) {
    if (root.bar && typeof root.bar.setCenterHoverRevealSuppressed === "function")
      root.bar.setCenterHoverRevealSuppressed(value)
  }

  function refresh() {
    if (service) service.refresh()
  }

  function refocusKeys() { Qt.callLater(function() { if (bodyKeys) bodyKeys.forceActiveFocus() }) }

  KeyboardPanel {
    id: panel
    anchorItem: heldAnchor
    owner: root.barIdentity
    bar: root.bar
    open: root.opened
    focusTarget: bodyKeys
    contentWidth: panel.fittedContentWidth(root.panelWidth)
    contentHeight: !root.shellEases ? Math.round(root.cardHeight)
      : root.heldHeight >= 0 ? root.heldHeight : root.fittedCardHeight

    PanelKeyCatcher {
      id: keyCatcher
      // Stonks is not yet mirrored for RTL locales; opting out here keeps both
      // the layout and h/l/Left/Right chart scrubbing aligned left to right.
      LayoutMirroring.enabled: false
      LayoutMirroring.childrenInherit: true
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.top: parent.top
      // Out to the card's sides, which a row picked up reaches past its own.
      anchors.leftMargin: -panel.padding
      anchors.rightMargin: -panel.padding
      // The body takes its new height at once; the edge eases over it, and
      // rows end at the edge's inner side, never in its padding.
      height: Math.round(root.shownHeight) - panel.verticalContentInset
      clip: true
      blocked: !!root.body && root.body.ownsKeys
      // Omarchy's panel keys: j k and h l move, Space activates, x removes.
      onMoveRequested: function(dx, dy) {
        if (dy !== 0) root.body.moveCursor(dy)
        if (dx !== 0) root.body.nudgeScrub(dx)
      }
      onActivateRequested: root.body.featureSymbol(root.body.watchlist.keyRow())
      onDeleteRequested: root.body.removeSelected()
      onCloseRequested: {
        if (root.body.showingHelp) root.body.closeHelp()
        else if (!root.body.endScrub()) root.close()
      }
      onTabRequested: function(direction) {
        root.body.closeHelp()
        root.switchPanel(direction)
      }

      // Keys reach the body's map first; any it leaves go on to the catcher,
      // except auto-repeated action/close keys (x/X, Space, Esc) which are
      // swallowed here so a held key never cascades through PanelKeyCatcher.
      Item {
        id: bodyKeys
        objectName: "bodyKeys"
        function pressKey(event) {
          if (keyCatcher.blocked) return false
          if (root.body.pressKey(event)) { event.accepted = true; return true }
          if (event.isAutoRepeat && (event.key === Qt.Key_Escape
              || event.key === Qt.Key_Space
              || event.key === Qt.Key_X || event.text === "x" || event.text === "X")) {
            event.accepted = true
            return true
          }
          return false
        }
        Keys.onPressed: function(event) { bodyKeys.pressKey(event) }
      }

      Flickable {
        id: panelScroller
        anchors.fill: parent
        contentWidth: width
        contentHeight: Math.max(height, bodyLoader.height)
        readonly property real maxScroll: Math.max(0, contentHeight - height)
        readonly property bool overflowing: maxScroll > 1
        interactive: overflowing
        boundsBehavior: Flickable.StopAtBounds
        clip: true
        onMaxScrollChanged: if (contentY > maxScroll) contentY = maxScroll

        Loader {
          id: bodyLoader
          active: false
          anchors.left: parent.left
          anchors.right: parent.right
          anchors.leftMargin: panel.padding
          anchors.rightMargin: panel.padding
          y: 0
          height: Math.max(root.fittedCardHeight - panel.verticalContentInset, root.bodyContentHeight)
          sourceComponent: StonksBody {
            // The rows' view is judged by the rows' room while the card has
            // shrunk to the key sheet or a view.
            rowsRoom: root.scrollRoom
            screenRoom: panel.availableCardHeight > 0 ? panel.availableCardHeight - panel.verticalContentInset : 0
            edge: panelScroller.overflowing ? root.bodyContentHeight : Math.round(root.shownHeight) - panel.verticalContentInset
            service: root.service
            windowHost: root.plugin?.windowHost ?? null
            barPill: root.hostWidget
            updates: root.updates
            sounds: root.sounds
            camera: root.camera
            surfaceOpen: root.opened
            onScreen: root.screenOn
            switchesPanels: true
            chartHeight: Style.space(172)
            foreground: root.bar ? root.bar.foreground : Commons.Color.foreground
            fontFamily: root.bar ? root.bar.fontFamily : Style.font.family
            // Opaque: the theme's popup colour may carry an alpha.
            ground: Util.alpha(Commons.Color.popups.background, 1)
            upColor: root.trendColors ? root.trendColors.upOn(ground) : Commons.Color.foreground
            downColor: root.trendColors ? root.trendColors.downOn(ground) : Commons.Color.urgent
            onKeysReleased: root.refocusKeys()
            onRefreshRequested: root.refresh()
          }
        }
      }
    }
  }
}
