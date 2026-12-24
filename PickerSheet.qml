import QtQuick
import QtQuick.Controls as Controls
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Layout.js" as Layout

// Shared overlay & picker base for SymbolSearch, ManageLists, SymbolLists,
// ListMenu, and HelpSheet. Owns open/close fades, FocusScope focus routing,
// optional popup card or page heading chrome, PointerMoveGate hover filtering,
// native ListView + right-anchored ScrollBar, wheel/touchpad step scrolling
// (Omarchy 4.0.6+ safe), and smooth scroll glides.
FocusScope {
  id: root

  property Look look
  property bool open: false
  property bool active: false
  property Item keysTo: root
  property bool fades: true
  property bool seen: true
  property bool still: false
  property bool popupCard: false
  readonly property bool closing: disappear.running

  // Optional PageHeading chrome (when headingTitle !== "").
  property string headingTitle: ""
  property string headingSubtitle: ""
  property string headingAction: "Done"
  property string headingActionName: ""
  readonly property int headingHeight: headingTitle !== "" ? headingItem.implicitHeight : 0
  signal headingDismissed()

  // Optional native ListView slot (active when listDelegate !== null).
  property var listModel: null
  property Component listDelegate: null
  property Component listFooter: null
  property int rowHeight: Style.space(40)
  property int rowGap: 0
  readonly property int rowPitch: rowHeight + rowGap
  property real listY: headingHeight
  property real listHeight: Math.max(0, height - listY)
  property real listInset: 0
  property bool listInteractive: true
  property bool listVisible: true
  property int listCacheBuffer: rowPitch * 4
  property bool snapOnSettle: false
  property bool wheelMouseOnly: false
  property real touchpadFactor: Style.touchpadScrollFactor || 3

  readonly property alias listView: sheetList
  readonly property alias scrollBar: sheetBar
  readonly property alias pointerGate: moveGate
  readonly property bool pointerHovered: hoverProbe.hovered
  readonly property point pointerScenePos: hoverProbe.point.scenePosition

  signal opened()
  signal closed()
  signal settled()
  signal handScrolled(bool fromDrag)
  signal settleFinished(bool fromHand)
  signal pointerMoved(real sceneX, real sceneY)

  property alias topContent: topLayer.data
  default property alias bodyContent: overlayLayer.data

  visible: false
  enabled: active
  Component.onCompleted: settle()

  // ---- Lifecycle & fades

  function settle() {
    appear.stop()
    disappear.stop()
    stopScroll()
    visible = open
    opacity = 1
    settled()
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
  onStillChanged: if (still) {
    if (appear.running) appear.pause()
    if (disappear.running) disappear.pause()
    if (scrollGlide.running) scrollGlide.pause()
  }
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
      moveGate.reset()
      opened()
      Qt.callLater(function() { if (root.active && root.keysTo) root.keysTo.forceActiveFocus() })
    } else {
      stopScroll()
      closed()
      root.focus = false
    }
  }

  // ---- Scroll helpers (shared across all 4 pickers)

  property bool handSettling: false
  readonly property real headedY: scrollGlide.running ? scrollGlide.to : sheetList.contentY

  function rowSize() { return { pitch: rowPitch, height: rowHeight } }
  function pageRows() { return Math.max(1, Math.floor((sheetList.height + rowGap) / Math.max(1, rowPitch)) - 1) }

  function stopScroll() {
    scrollGlide.stop()
    handSettling = false
    if (sheetList) sheetList.cancelFlick()
  }

  function clampY(y) {
    return sheetList.originY + Math.max(0, Math.min(Math.max(0, sheetList.contentHeight - sheetList.height), y))
  }

  function glideTo(target) {
    var to = clampY(target)
    sheetList.cancelFlick()
    if (!active || !seen || still || Layout.duration(Style, 160) <= 0 || Math.abs(to - sheetList.contentY) < 0.5) {
      scrollGlide.stop()
      handSettling = false
      sheetList.contentY = to
      return
    }
    handSettling = false
    scrollGlide.to = to
    scrollGlide.restart()
  }

  function showIndex(index, extraBottom) {
    var top = index * rowPitch
    var bottom = top + rowHeight + (extraBottom || 0)
    var limit = Math.max(0, sheetList.contentHeight - sheetList.height)
    var cur = Math.max(0, headedY - sheetList.originY)
    var base = snapOnSettle
      ? (scrollGlide.running ? Math.max(0, scrollGlide.to - sheetList.originY) : Math.min(limit, Math.round(cur / Math.max(1, rowPitch)) * rowPitch))
      : cur
    var target = base
    if (top < base) target = Math.min(limit, top)
    else if (bottom > base + sheetList.height) target = Math.max(0, Math.min(limit, bottom - sheetList.height))
    glideTo(target)
  }

  function settleOnRow() {
    if (!snapOnSettle) return
    var cur = Math.max(0, sheetList.contentY - sheetList.originY)
    var target = clampY(Math.round(cur / Math.max(1, rowPitch)) * rowPitch)
    if (Math.abs(target - sheetList.contentY) < 0.5) { sheetList.contentY = target; return }
    handSettling = true
    scrollGlide.to = target
    scrollGlide.restart()
  }

  function finishSettle() {
    var hand = handSettling
    handSettling = false
    settleFinished(hand)
  }

  function resetPointer() { moveGate.reset() }

  NumberAnimation {
    id: scrollGlide
    target: sheetList
    property: "contentY"
    duration: Layout.duration(Style, 160)
    easing.type: Easing.OutCubic
    onFinished: root.finishSettle()
  }

  // ---- Pointer hover tracking

  PointerMoveGate { id: moveGate; referenceItem: root; threshold: 2 }

  HoverHandler {
    id: hoverProbe
    onPointChanged: {
      if (!hovered || !root.active) return
      if (moveGate.moved(root, point.position))
        root.pointerMoved(point.scenePosition.x, point.scenePosition.y)
    }
    onHoveredChanged: if (!hovered) moveGate.reset()
  }

  // ---- Chrome (opaque fade backdrop OR popup card border)

  Rectangle {
    z: -1
    anchors.fill: parent
    color: root.look.ground
    visible: !root.popupCard && !root.open
  }

  BorderSurface {
    z: -1
    visible: root.popupCard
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

  // ---- Optional page heading (using qs.Ui.Button)

  Item {
    id: headingItem
    visible: root.headingTitle !== ""
    width: parent.width
    implicitHeight: doneBtn.implicitHeight + Style.space(12) + (headingSub.visible ? headingSub.implicitHeight + Style.space(4) : 0)
    height: implicitHeight

    StonksText {
      anchors.left: parent.left
      anchors.right: doneBtn.left
      anchors.rightMargin: Style.space(10)
      anchors.verticalCenter: doneBtn.verticalCenter
      text: root.headingTitle
      color: root.look.foreground
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.title
      font.bold: true
      elide: Text.ElideRight
    }

    Button {
      id: doneBtn
      objectName: root.headingActionName
      anchors.right: parent.right
      bordered: true
      radius: root.look.retro ? 0 : Style.cornerRadius
      foreground: root.look.foreground
      fontFamily: root.look.fontFamily
      fontSize: Style.font.bodySmall
      horizontalPadding: Style.space(10)
      verticalPadding: Style.space(5)
      text: root.headingAction
      onClicked: root.headingDismissed()
    }

    StonksText {
      id: headingSub
      anchors.top: doneBtn.bottom
      anchors.topMargin: Style.space(4)
      width: parent.width
      visible: text !== ""
      text: root.headingSubtitle
      color: root.look.dim
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.body
      elide: Text.ElideRight
    }
  }

  Item {
    id: topLayer
    anchors.fill: parent
  }

  // ---- Optional native ListView (when listDelegate !== null)

  ListView {
    id: sheetList
    visible: root.listDelegate !== null && root.listVisible
    x: root.listInset
    y: root.listY
    width: Math.max(0, root.width - 2 * root.listInset)
    height: Math.max(0, root.listHeight)
    model: root.listModel
    delegate: root.listDelegate
    footer: root.listFooter
    spacing: root.rowGap
    clip: true
    boundsBehavior: Flickable.StopAtBounds
    interactive: root.listInteractive && contentHeight > height
    cacheBuffer: root.listCacheBuffer
    onMovementStarted: {
      scrollGlide.stop()
      root.handSettling = false
    }
    onContentYChanged: {
      if (scrollGlide.running && Math.abs(contentY - scrollGlide.to) < 0.5) {
        scrollGlide.stop()
        contentY = scrollGlide.to
        root.finishSettle()
        return
      }
      if (root.active && (moving || sheetBar.pressed)) root.handScrolled(moving)
    }
    onMovementEnded: root.settleOnRow()

    // Compact wheel/touchpad step scrolling (Omarchy 4.0.6+ safe; no Ui.WheelScroll).
    WheelHandler {
      enabled: sheetList.interactive
      acceptedDevices: root.wheelMouseOnly ? PointerDevice.Mouse : (PointerDevice.Mouse | PointerDevice.TouchPad)
      onWheel: function(event) {
        if (root.wheelMouseOnly && event.phase !== Qt.NoScrollPhase) { event.accepted = false; return }
        var by = event.phase === Qt.NoScrollPhase ? -event.angleDelta.y / 120 * 3 * root.rowPitch
          : -event.pixelDelta.y * root.touchpadFactor
        if (by === 0) { event.accepted = false; return }
        scrollGlide.stop()
        root.handSettling = false
        sheetList.contentY = root.clampY(Math.max(0, sheetList.contentY - sheetList.originY) + by)
        root.handScrolled(false)
        event.accepted = true
      }
    }

    Controls.ScrollBar.vertical: Controls.ScrollBar {
      id: sheetBar
      z: 10
      background: null
      contentItem: Rectangle {
        radius: root.look.retro ? 0 : Style.cornerRadius
        color: root.look.foreground
        opacity: sheetBar.pressed ? 0.9 : sheetBar.hovered ? 0.6 : 0.32
      }
      onParentChanged: {
        if (!parent) return
        anchors.right = parent.right
        anchors.top = parent.top
        anchors.bottom = parent.bottom
      }
      width: Style.space(8)
      padding: Style.space(2)
      hoverEnabled: true
      readonly property bool scrolls: sheetList.interactive
      policy: scrolls ? Controls.ScrollBar.AlwaysOn : Controls.ScrollBar.AlwaysOff
      visible: scrolls
      minimumSize: Math.min(1, Style.space(24) / Math.max(1, availableHeight))
      onPressedChanged: {
        if (pressed) { scrollGlide.stop(); root.handSettling = false }
        else root.settleOnRow()
      }
    }
  }

  Item {
    id: overlayLayer
    anchors.fill: parent
  }

  component InlineNameRow: Item {
    id: row

    property PickerSheet host
    property Look look
    property bool separated: false
    property bool editing: false
    property string problem: ""
    property string prompt: separated ? "+  New list…" : ""
    property string promptMark: ""
    property bool isCursor: false
    property string placeholder: separated ? "List name" : ""
    property string action: "Create"
    property int lineHeight: separated ? Style.space(34) : 0
    property int fieldHeight: lineHeight
    readonly property int problemHeight: Style.space(24)
    readonly property int clearance: Style.space(16) + 1
    property real textX: separated ? Style.space(10) : 0
    property real promptX: textX
    property real fieldX: 0
    property real fieldGap: Style.space(10)
    property real actionsRight: 0
    property string text: ""
    property bool fieldLoaded: false
    readonly property Field field: fieldLoader.item as Field
    onEditingChanged: if (editing) fieldLoaded = true
    onTextChanged: if (field && field.text !== text) field.text = text

    property string lineName: ""
    property string fieldName: ""
    property string actionName: ""
    property string cancelName: ""

    signal taken()
    signal submitted(string name)
    signal cancelled()

    height: editing ? lineHeight + problemHeight : lineHeight

    function edit(selectAll) {
      Qt.callLater(function() {
        var input = row.field
        if (!row.host.active || !row.editing || !input) return
        input.forceActiveFocus()
        if (selectAll) input.selectAll()
      })
    }

    function release() {
      if (field) field.focus = false
      if (row.host && row.host.active) row.host.forceActiveFocus()
    }

    PanelSeparator {
      visible: row.separated
      y: -Style.space(8) - 1
      foreground: row.look.foreground
    }

    Item {
      objectName: row.lineName
      width: row.width
      height: row.lineHeight
      visible: row.prompt !== "" && !row.editing

      CursorSurface {
        anchors.fill: parent
        radius: row.look.retro ? 0 : Style.cornerRadius
        foreground: row.look.foreground
        hasCursor: row.isCursor || promptHover.hovered
      }
      HoverHandler { id: promptHover }
      MouseArea {
        anchors.fill: parent
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onClicked: row.taken()
      }

      StonksText {
        visible: row.promptMark !== ""
        x: row.textX
        anchors.verticalCenter: parent.verticalCenter
        text: row.promptMark
        color: row.look.dim
        font.family: row.look.fontFamily
        font.pixelSize: Style.font.bodySmall
      }

      StonksText {
        x: row.promptX
        anchors.verticalCenter: parent.verticalCenter
        text: row.prompt
        color: row.look.dim
        font.family: row.look.fontFamily
        font.pixelSize: Style.font.bodySmall
      }
    }

    Loader {
      id: fieldLoader
      active: row.editing || row.fieldLoaded
      visible: row.editing
      x: row.fieldX
      y: Math.round((row.lineHeight - height) / 2)
      width: actions.x - x - row.fieldGap
      height: row.fieldHeight
      Binding { target: fieldLoader.item; when: !!fieldLoader.item; property: "r"; value: row }
      sourceComponent: Field {
        id: field
        property var r: null
        onRChanged: if (r && text !== r.text) text = r.text
        objectName: r ? r.fieldName : ""
        visible: !!r && r.editing
        verticalPadding: 0
        leftPadding: r ? r.textX - r.fieldX : 0
        retro: !!r && r.look.retro
        foreground: r ? r.look.foreground : Commons.Color.foreground
        dim: r ? r.look.dim : Commons.Color.foreground
        font.family: r ? r.look.fontFamily : Style.font.family
        font.pixelSize: Style.font.bodySmall
        placeholderText: r ? r.placeholder : ""
        Component.onCompleted: if (r) text = r.text
        onTextChanged: if (r && r.text !== text) r.text = text
        Keys.onPressed: function(event) {
          if (!r) return
          if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) {
            if (!event.isAutoRepeat) r.submitted(field.text)
            event.accepted = true
          } else if (event.key === Qt.Key_Escape) {
            if (!event.isAutoRepeat) r.cancelled()
            event.accepted = true
          }
        }
      }
    }

    Row {
      id: actions
      visible: row.editing
      anchors.right: parent.right
      anchors.rightMargin: row.actionsRight
      height: row.lineHeight
      spacing: Style.space(6)

      Button {
        objectName: row.actionName
        anchors.verticalCenter: parent.verticalCenter
        bordered: true
        hasCursor: true
        radius: row.look.retro ? 0 : Style.cornerRadius
        foreground: row.look.foreground
        fontFamily: row.look.fontFamily
        fontSize: Style.font.bodySmall
        horizontalPadding: Style.space(10)
        verticalPadding: Style.space(5)
        text: row.action
        onClicked: row.submitted(row.text)
      }
      Button {
        objectName: row.cancelName
        anchors.verticalCenter: parent.verticalCenter
        bordered: true
        radius: row.look.retro ? 0 : Style.cornerRadius
        foreground: row.look.foreground
        fontFamily: row.look.fontFamily
        fontSize: Style.font.bodySmall
        horizontalPadding: Style.space(10)
        verticalPadding: Style.space(5)
        text: "Cancel"
        onClicked: row.cancelled()
      }
    }

    StonksText {
      objectName: "nameProblem"
      visible: row.problem !== ""
      x: row.textX
      y: row.lineHeight
      width: row.width - x
      height: row.problemHeight
      verticalAlignment: Text.AlignVCenter
      text: row.problem
      color: row.look.foreground
      font.family: row.look.fontFamily
      font.pixelSize: Style.font.caption
      elide: Text.ElideRight
    }
  }
}
