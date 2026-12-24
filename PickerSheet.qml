import QtQuick
import QtQuick.Controls as Controls
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Layout.js" as Layout

// Shared overlay & picker base for SymbolSearch, ManageLists, SymbolLists,
// ListMenu, and HelpSheet. Owns opening and closing, FocusScope focus routing,
// optional popup card or page heading chrome, PointerMoveGate hover filtering,
// native ListView + right-anchored ScrollBar, wheel/touchpad step scrolling
// (Omarchy 4.0.6+ safe), and smooth scroll glides.
FocusScope {
  id: root

  property Look look
  property bool open: false
  property bool active: false
  property Item keysTo: root
  property bool seen: true
  property bool still: false
  property bool popupCard: false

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

  enabled: active

  property alias opensUp: reveal.opensUp
  property alias rest: reveal.rest
  property alias topGap: reveal.topGap
  readonly property alias full: reveal.full
  readonly property alias drawn: reveal.drawn
  readonly property alias windowTop: reveal.y
  visible: drawn
  function settle() {
    reveal.settle()
    stopScroll()
    settled()
  }
  onStillChanged: if (still && scrollGlide.running) scrollGlide.pause()
  onSeenChanged: if (!seen) Qt.callLater(function() { if (!root.seen && !root.still) root.settle() })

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

  Reveal {
    id: reveal
    look: root.look
    open: root.open
    popupCard: root.popupCard
    moves: root.seen && !root.still
  }

  // ---- Optional page heading (using qs.Ui.Button)

  Item {
    id: headingItem
    parent: reveal.stage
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
    parent: reveal.stage
    anchors.fill: parent
  }

  // ---- Optional native ListView (when listDelegate !== null)

  ListView {
    id: sheetList
    parent: reveal.stage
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
    z: 1
    parent: reveal.stage
    anchors.fill: parent
  }

  component NameWord: StonksText {
    property Look look
    color: look.foreground
    font.family: look.fontFamily
    font.pixelSize: Style.font.body
    verticalAlignment: Text.AlignVCenter
  }

  // Where a watchlist is named, new or again: a field with its ✕ inside, one
  // button beside it, and a line below that opens only for a problem. On a page
  // a rule sets it apart (`separated`), and it waits as "+  New watchlist…".
  component InlineNameRow: Item {
    id: row

    property PickerSheet host
    property Look look
    property bool separated: false
    property bool editing: false
    property bool isCursor: false
    property string problem: ""
    // "Save" renames, so the field carries no +.
    property string action: "Create"
    property int lineHeight: Style.space(34)
    readonly property int fieldHeight: Style.space(28)
    property int problemHeight: problem === "" ? 0 : Style.space(20)
    Behavior on problemHeight {
      enabled: row.host.active && row.host.seen
      NumberAnimation { duration: Layout.duration(Style, 160); easing.type: Easing.OutCubic }
    }
    readonly property int clearance: Style.space(16) + 1
    readonly property bool naming: action === "Create"
    property real fieldX: 0
    property real textX: Style.space(26)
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

    height: lineHeight + problemHeight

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
      visible: row.separated && !row.editing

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
      NameWord { look: row.look; x: row.textX; height: parent.height; text: "New watchlist…" }
    }

    Loader {
      id: fieldLoader
      active: row.editing || row.fieldLoaded
      visible: row.editing
      x: row.fieldX
      y: Math.round((row.lineHeight - height) / 2)
      width: submit.x - x - Style.space(6)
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
        rightPadding: Style.space(28)
        retro: !!r && r.look.retro
        foreground: r ? r.look.foreground : Commons.Color.foreground
        dim: r ? r.look.dim : Commons.Color.foreground
        font.family: r ? r.look.fontFamily : Style.font.family
        font.pixelSize: Style.font.body
        placeholderText: "Name"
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
    NameWord {
      look: row.look
      visible: row.naming && (row.separated || row.editing)
      color: row.editing ? look.dim : look.foreground
      x: Style.space(10)
      height: row.lineHeight
      text: "+"
    }

    Button {
      id: cancel
      objectName: row.cancelName
      visible: row.editing
      x: fieldLoader.x + fieldLoader.width - width - Style.space(4)
      y: fieldLoader.y + Style.space(4)
      width: Style.space(20)
      height: width
      radius: row.look.retro ? 0 : Style.cornerRadius
      foreground: row.look.dim
      fontFamily: row.look.fontFamily
      horizontalPadding: 0
      verticalPadding: 0
      text: "✕"
      onClicked: row.cancelled()
    }
    Button {
      id: submit
      objectName: row.actionName
      visible: row.editing
      x: row.width - row.actionsRight - width
      y: fieldLoader.y
      width: Style.space(60)
      height: row.fieldHeight
      bordered: true
      hasCursor: true
      radius: row.look.retro ? 0 : Style.cornerRadius
      foreground: row.look.foreground
      fontFamily: row.look.fontFamily
      fontSize: Style.font.bodySmall
      horizontalPadding: Style.space(4)
      verticalPadding: 0
      text: row.action
      onClicked: row.submitted(row.text)
    }

    NameWord {
      objectName: "nameProblem"
      look: row.look
      visible: row.problem !== ""
      x: row.textX
      y: fieldLoader.y + row.fieldHeight
      width: row.width - x
      height: row.problemHeight
      clip: true
      text: row.problem
      font.pixelSize: Style.font.bodySmall
      // A long name gives way in the middle, so what's wrong with it still shows.
      elide: Text.ElideMiddle
    }
  }
}
