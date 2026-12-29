pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Layout.js" as Layout
import "Search.js" as Search

// Search field and results over PickerSheet's native ListView.
PickerSheet {
  id: root

  readonly property int maxResults: Search.SHOWN_RESULTS
  readonly property int resultsGap: Style.space(10)
  readonly property int desiredHeight: fieldBar.height + resultsGap + rowPitch * maxResults - rowGap
  readonly property int resultsHeight: {
    var rows = Math.floor((Math.max(0, height - fieldBar.height - resultsGap) + rowGap) / rowPitch)
    return rows > 0 ? rows * rowPitch - rowGap : 0
  }

  rowHeight: Style.space(40)
  rowGap: Style.space(2)
  keysTo: searchField
  listY: fieldBar.height + resultsGap
  listHeight: Math.max(0, resultsHeight - (messagePinned ? rowPitch : 0))
  listModel: shown
  listVisible: shown.length > 0 || note !== ""

  property var results: []
  property var own: []
  // An answer for the words on show can lead the list's own matches with the
  // very symbol typed (`Search.leadingSymbol`); your own rows follow it.
  readonly property string leadSymbol: answer === "results" && !stale ? Search.leadingSymbol(searchText, own, results) : ""
  readonly property var shown: Search.shownResults(leadSymbol, own, results)
  readonly property int ownCount: own.length
  // Read from `leadSymbol` itself, which `shown` is worked out from, so a
  // handler of either reads the same rows.
  function lead() { return leadSymbol === "" ? 0 : 1 }
  function isOwn(index) { return index >= lead() && index < lead() + ownCount }
  function dimmed(index) { return stale && index >= own.length }
  property string note: ""
  readonly property bool messageShown: answer === "none" || answer === "failed" || (answer === "" && slow)
  readonly property int viewRows: Math.floor((resultsHeight + rowGap) / rowPitch)
  readonly property bool messagePinned: messageShown && ownCount >= viewRows
  property string resultsQuery: ""
  property string answer: ""
  readonly property bool stale: answer !== "" && resultsQuery !== searchText.trim()
  property string enterFor: ""
  property bool slow: false
  property int resultIndex: 0
  property string chosenSymbol: ""
  // The query the row lit was last picked for: a new one picks again, while a
  // price coming in keeps yours.
  property string litFor: ""
  // Whether the row lit is your own first match, lit as you typed and not by
  // your own choice: the very symbol typed takes the light from it once
  // Yahoo finds it (`leadSymbol`).
  property bool ownLit: false
  onShownChanged: {
    var typed = searchText.trim() !== litFor
    litFor = searchText.trim()
    var at = chosenSymbol === "" ? -1 : shown.map(function(r) { return r.symbol }).indexOf(chosenSymbol)
    if (own.length > 0 && (typed || at < 0 || dimmed(at))) lightOwn()
    else if (leadSymbol !== "" && ownLit) showResult(0)
    else if (at >= 0) resultIndex = at
    else if (chosenSymbol !== "") choose(-1)
  }
  // Your own first match is lit for Enter. Its chart opens only when you're
  // typing its symbol: a letter that starts some company's name isn't asking
  // for that company.
  function lightOwn() {
    var at = lead()
    if (Search.symbolMatches(searchText, own[0].symbol)) showResult(at)
    else {
      resultIndex = at
      chosenSymbol = own[0].symbol
      showIndex(at, 0)
      chose("", null)
    }
    ownLit = true
  }
  property string searchText: ""
  property string placeholder: ""
  property var members: []
  property var available: []
  // `available` are examples, none of which opens until you choose it.
  property bool examples: false
  property var putBack: null
  property bool filling: false
  property var added: []
  property string resumed: ""
  property var service: null
  property bool onScreen: true
  property string failure: ""

  QtObject {
    id: searchFeed
    property var service: root.service
    property bool active: root.active
    property string wanted: root.searchText.trim()
    property bool out: false
    property var core: null
    signal asked()
    signal ended()
    signal answered(string query, var found, string why)
    function ensureCore() {
      if (core) return core
      if (!service || typeof service.createSearchFeed !== "function") return null
      core = service.createSearchFeed({
        mayAsk: function(probe) { return root.onScreen && !!service && (probe ? service.screensClear() : !service.screensOff) },
        onAsked: function() { searchFeed.out = true; searchFeed.asked() },
        onEnded: function() { searchFeed.out = false; searchFeed.ended() },
        onAnswered: function(query, found, why) { searchFeed.answered(query, found, why) }
      })
      core.setActive(active); core.setWanted(wanted)
      return core
    }
    onServiceChanged: { if (core) { core.destroy(); core = null }; if (active) ensureCore() }
    onActiveChanged: { var c = core || (active ? ensureCore() : null); if (c) c.setActive(active) }
    onWantedChanged: { var c = core || (wanted !== "" ? ensureCore() : null); if (c) c.setWanted(wanted) }
    function askSoon() { var c = ensureCore(); if (c) c.askSoon() }
    function askAgain() { var c = ensureCore(); if (c) c.askAgain() }
    function sendWaiting() { if (core) core.sendWaiting() }
    function forget() { if (core) core.forget() }
    function drop() { if (core) core.drop() }
    Component.onDestruction: if (core) { core.destroy(); core = null }
  }
  function sendWaiting() { searchFeed.sendWaiting() }

  function actionFor(symbol) {
    if (putBack && symbol === putBack.symbol) return "Undo"
    return members.indexOf(symbol) < 0 ? "Add" : filling ? "Added" : "Show"
  }
  function emptyResults() {
    var out = []
    var seen = Object.create(null)
    var push = function(item) { if (!item || seen[item.symbol]) return; seen[item.symbol] = true; out.push(item) }
    if (putBack) push(putBack)
    added.forEach(push)
    available.forEach(push)
    return out
  }
  function showEmpty(keepChosen) {
    var keep = keepChosen ? chosenSymbol : ""
    results = emptyResults()
    note = ""
    answer = results.length > 0 ? "results" : ""
    resultsQuery = ""
    var at = keep !== "" ? results.map(function(r) { return r.symbol }).indexOf(keep) : -1
    if (at >= 0) {
      resultIndex = at
    } else {
      choose(examples && !putBack ? -1 : 0)
    }
  }
  // What you've added so far tops the list, the newest first, and stays lit
  // with its chart up.
  function addedOne(symbol) {
    var result = shown.filter(function(r) { return r.symbol === symbol })[0] || { symbol: symbol, name: "", exchange: "" }
    added = [{ symbol: result.symbol, name: result.name, exchange: result.exchange }].concat(added)
    if (searchText.trim() !== "") searchField.text = ""
    else showEmpty()
    showResult(shown.map(function(r) { return r.symbol }).indexOf(symbol))
  }
  onPutBackChanged: if (searchText.trim() === "" && active) showEmpty(false)
  onAvailableChanged: if (searchText.trim() === "" && active) showEmpty(true)

  readonly property font buttonFont: Qt.font({ family: look.fontFamily, pixelSize: Style.font.caption })
  readonly property int buttonWidth: Math.ceil(Math.max(addMetrics.advanceWidth, showMetrics.advanceWidth,
    putBack ? putBackMetrics.advanceWidth : 0, filling ? addedMetrics.advanceWidth : 0)) + Style.space(20)
  TextMetrics { id: addMetrics; font: root.buttonFont; text: "Add" }
  TextMetrics { id: showMetrics; font: root.buttonFont; text: "Show" }
  TextMetrics { id: putBackMetrics; font: root.buttonFont; text: "Undo" }
  TextMetrics { id: addedMetrics; font: root.buttonFont; text: "Added" }
  readonly property int rowPadding: Style.space(10)
  readonly property int columnGap: Style.space(10)
  readonly property int exchangeWidth: {
    var font = exchangeMetrics.font
    var widest = 0
    for (var i = 0; i < shown.length; i++)
      widest = Math.max(widest, Math.ceil(exchangeMetrics.advanceWidth(shown[i].exchange || "")))
    return Math.min(widest, Style.space(110))
  }
  FontMetrics { id: exchangeMetrics; font.family: root.look.fontFamily; font.pixelSize: Style.font.caption }
  readonly property int sharedWidth: width - rowPadding * 2 - columnGap * 2 - exchangeWidth - buttonWidth

  signal picked(string symbol, bool pointed)
  signal chose(string symbol, var result)
  signal cancelled()

  onOpened: reset()
  onClosed: { suspend(); searchField.focus = false }
  Keys.onPressed: function(event) { root.handleKey(event) }

  function reset() {
    slow = false
    stopScroll()
    listView.contentY = 0
    searchFeed.forget()
    enterFor = ""
    added = []
    searchField.text = ""
    showEmpty()
    var kept = resumed
    resumed = ""
    if (kept !== "") searchField.text = kept
  }

  function cancel() { searchFeed.forget(); enterFor = ""; cancelled() }

  function handleKey(event) {
    var repeat = !!event.isAutoRepeat
    if (event.key === Qt.Key_Escape) { if (!repeat) root.cancel(); event.accepted = true }
    else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) { if (!repeat) root.accept(root.resultIndex); event.accepted = true }
    else if (event.key === Qt.Key_Down) { root.showResult(Math.min(root.shown.length - (root.retryChoosable ? 0 : 1), root.resultIndex + 1)); event.accepted = true }
    else if (event.key === Qt.Key_Up) { root.showResult(Math.max(0, root.resultIndex - 1)); event.accepted = true }
  }

  function accept(index, pointed) {
    if (isOwn(index)) { picked(shown[index].symbol, !!pointed); return }
    if (stale || (answer === "" && searchText.trim() !== "")) { enterFor = searchText.trim(); return }
    if (answer === "failed") retry()
    else if (index >= 0 && index < shown.length) picked(shown[index].symbol, !!pointed)
  }

  function retry() {
    if (stale || answer !== "failed" || failure === "missing") return
    answer = ""
    searchFeed.askAgain()
  }

  function take(index) { if (!dimmed(index)) { showResult(index); accept(index, true) } }

  // Adding moves the stock to the top, so a double-click's second press is
  // on the button of the row that came under it. It isn't another Add.
  property real tookY: 0
  Timer { id: justTook; interval: Application.styleHints.mouseDoubleClickInterval }
  function takeFrom(button, index) {
    var y = button.mapToItem(null, 0, 0).y
    if (justTook.running && Math.abs(y - tookY) < button.height) return
    tookY = y
    justTook.restart()
    take(index)
  }

  // The pointer moves the light as the keys do, so one row is lit, and Enter
  // takes it. Only the keys and a click open a row's chart: a pointer on its
  // way across the list isn't asking for each stock's.
  onPointerMoved: function(x, y) { pointAt(x, y) }
  function pointAt(x, y) {
    var at = listView.mapFromItem(null, x, y)
    if (at.x < 0 || scrollBar.pressed || (scrollBar.visible && at.x >= listView.width - scrollBar.width)
        || at.y < 0 || at.y >= listView.height) return
    var index = Math.floor((at.y + listView.contentY - listView.originY) / rowPitch)
    if (index < 0 || index >= shown.length || index === resultIndex || dimmed(index)) return
    ownLit = false
    resultIndex = index
    chosenSymbol = shown[index].symbol
  }

  function setQuery(text) {
    var changed = text.trim() !== searchText.trim()
    searchText = text
    if (!changed) return
    enterFor = ""
    if (text.trim() === "") {
      suspend(); slow = false; stopScroll(); listView.contentY = 0; showEmpty(); return
    }
    if (resultsQuery === "") { results = []; answer = "" }
    if (Search.benchmark(text)) showResult(0)
    searchFeed.askSoon()
  }

  function choose(index) {
    ownLit = false
    resultIndex = index
    var result = index >= 0 && index < shown.length ? shown[index] : null
    chosenSymbol = result ? result.symbol : ""
    chose(chosenSymbol, result)
  }

  readonly property bool retryChoosable: answer === "failed" && failure !== "missing" && !stale
  readonly property bool retryChosen: retryChoosable && resultIndex === shown.length

  function showResult(index) {
    if (index === shown.length && retryChoosable) { resultIndex = index; return }
    if (index < 0 || index >= shown.length) return
    choose(index)
    showIndex(index, index === shown.length - 1 && note !== "" ? rowPitch : 0)
  }

  function yahooBack() { if (active && (failure === "none" || failure === "refused")) retry() }

  function land(query, found, why) {
    var fromRetry = root.ownCount > 0 && root.resultIndex === root.shown.length
    root.failure = why
    root.results = found ? found.results : []
    root.note = found ? found.note : ""
    if (!found) root.answer = "failed"
    else root.answer = found.results.length > 0 || found.note !== "" ? "results" : "none"
    root.resultsQuery = query
    root.slow = false
    var kept = root.enterFor
    root.enterFor = ""
    var taken = kept === root.resultsQuery && root.answer !== "failed"
    // Yahoo's first: the very symbol typed where it leads your own rows.
    var first = root.lead() > 0 ? 0 : root.ownCount
    if (root.ownCount === 0 || taken) {
      stopScroll()
      listView.contentY = 0
      root.choose(root.note !== "" ? -1 : first)
    } else if (fromRetry) {
      root.showResult(Math.min(first, root.shown.length - (root.retryChoosable ? 0 : 1)))
    }
    searchField.forceActiveFocus()
    if (taken) root.accept(root.resultIndex)
  }

  function suspend() { slowSearch.stop(); enterFor = ""; searchFeed.drop() }

  Connections {
    target: searchFeed
    function onAsked() { if (root.answer === "" && !root.slow) slowSearch.restart() }
    function onEnded() { slowSearch.stop() }
    function onAnswered(query, found, why) { root.land(query, found, why) }
  }
  Timer { id: slowSearch; interval: 250; onTriggered: if (searchFeed.out && root.answer === "") root.slow = true }

  listDelegate: Rectangle {
    id: resultRow
    objectName: "searchResult"
    required property var modelData
    required property int index
    readonly property bool chosen: index === root.resultIndex
    readonly property bool dimmed: root.dimmed(index)
    opacity: dimmed ? 0.4 : 1
    Behavior on opacity { enabled: !root.still; NumberAnimation { duration: Layout.duration(Style, 120); easing.type: Easing.OutCubic } }
    width: root.listView.width
    height: root.rowHeight
    radius: root.look.retro ? 0 : Style.cornerRadius
    color: rowMouse.pressed ? Style.pressedFillFor(root.look.foreground, Commons.Color.accent)
      : chosen ? Style.hoverFillFor(root.look.foreground, Commons.Color.accent) : "transparent"
    Behavior on color { enabled: !root.still; ColorAnimation { duration: Layout.duration(Style, 60) } }
    border.width: chosen ? Style.hoverBorderWidth : 0
    border.color: Style.hoverBorderFor(root.look.foreground, Commons.Color.accent)

    MouseArea {
      id: rowMouse
      anchors.fill: parent
      enabled: !resultRow.dimmed
      hoverEnabled: true
      cursorShape: Qt.PointingHandCursor
      onClicked: { root.showResult(resultRow.index); searchField.forceActiveFocus() }
    }

    Row {
      anchors.fill: parent
      anchors.leftMargin: root.rowPadding
      anchors.rightMargin: root.rowPadding
      spacing: root.columnGap
      Column {
        width: root.sharedWidth
        anchors.verticalCenter: parent.verticalCenter
        StonksText {
          width: parent.width
          text: resultRow.modelData.symbol
          color: root.look.foreground
          font.family: root.look.fontFamily
          font.pixelSize: Style.font.body
          font.bold: true
          elide: Text.ElideRight
        }
        StonksText {
          width: parent.width
          text: resultRow.modelData.name
          color: root.look.dim
          font.family: root.look.fontFamily
          font.pixelSize: Style.font.caption
          elide: Text.ElideRight
        }
      }
      StonksText {
        width: root.exchangeWidth
        anchors.verticalCenter: parent.verticalCenter
        horizontalAlignment: Text.AlignRight
        text: resultRow.modelData.exchange || ""
        color: root.look.dim
        font.family: root.look.fontFamily
        font.pixelSize: Style.font.caption
        elide: Text.ElideRight
      }
      StonksButton {
        id: action
        objectName: "searchAction"
        anchors.verticalCenter: parent.verticalCenter
        width: root.buttonWidth
        look: root.look
        // Enter takes the lit row's.
        hasCursor: resultRow.chosen
        enabled: !resultRow.dimmed
        fontSize: root.buttonFont.pixelSize
        text: root.actionFor(resultRow.modelData.symbol)
        onClicked: root.takeFrom(action, resultRow.index)
      }
    }
  }

  listFooter: Item {
    width: root.listView.width
    height: root.note !== "" ? root.rowHeight : 0
    StonksText {
      visible: root.note !== ""
      opacity: root.stale ? 0.4 : 1
      Behavior on opacity { NumberAnimation { duration: Layout.duration(Style, 120); easing.type: Easing.OutCubic } }
      anchors.fill: parent
      leftPadding: root.rowPadding
      rightPadding: root.rowPadding
      verticalAlignment: Text.AlignVCenter
      text: root.note
      color: root.look.dim
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.bodySmall
      elide: Text.ElideRight
    }
  }

  Item {
    id: messageBox
    readonly property string liveText: root.answer === "none" ? (root.ownCount > 0 ? "No other matches for “" : "No matches for “") + root.resultsQuery + "”"
      : root.answer === "failed" ? "Couldn't search · " + (root.failure === "refused" ? "server busy"
        : root.failure === "none" ? "check your internet" : root.failure === "missing" ? "try other words" : "try again")
      : "Searching for “" + root.searchText.trim() + "”…"
    readonly property bool liveRetry: root.answer === "failed" && root.failure !== "missing"
    property string heldText: ""
    property bool heldRetry: false
    function hold() { if (root.messageShown) { heldText = liveText; heldRetry = liveRetry } }
    onLiveTextChanged: hold()
    onLiveRetryChanged: hold()
    Connections { target: root; function onMessageShownChanged() { messageBox.hold() } }
    onVisibleChanged: if (!visible && !root.messageShown) { heldText = ""; heldRetry = false }
    visible: root.messageShown || opacity > 0
    opacity: !root.messageShown ? 0 : root.stale ? 0.4 : 1
    Behavior on opacity { NumberAnimation { duration: Layout.duration(Style, 120); easing.type: Easing.OutCubic } }
    anchors.left: parent.left
    anchors.right: parent.right
    y: root.listY + (root.messagePinned ? (root.viewRows - 1) * root.rowPitch : root.ownCount * root.rowPitch - root.listView.contentY)
    height: root.rowHeight

    StonksText {
      id: searchMessage
      objectName: "searchMessage"
      visible: messageBox.visible
      anchors.left: parent.left
      width: Math.min(implicitWidth, parent.width - (retrySearch.visible ? retrySearch.implicitWidth + Style.space(16) + root.rowPadding : 0))
      height: parent.height
      leftPadding: root.rowPadding
      verticalAlignment: Text.AlignVCenter
      text: root.messageShown ? messageBox.liveText : messageBox.heldText
      color: root.look.dim
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.bodySmall
      elide: Text.ElideRight
    }

    Button {
      id: retrySearch
      objectName: "searchRetry"
      property bool enterTakes: root.retryChosen
      bordered: true
      hasCursor: enterTakes
      radius: root.look.retro ? 0 : Style.cornerRadius
      foreground: root.look.foreground
      fontFamily: root.look.fontFamily
      fontSize: Style.font.bodySmall
      horizontalPadding: Style.space(10)
      verticalPadding: Style.space(5)
      visible: root.messageShown ? messageBox.liveRetry : messageBox.heldRetry
      enabled: root.messageShown && !root.stale
      anchors.left: searchMessage.right
      anchors.leftMargin: Style.space(16)
      anchors.verticalCenter: searchMessage.verticalCenter
      text: "Retry"
      onClicked: root.retry()
    }
  }

  Item {
    id: fieldBar
    anchors.left: parent.left
    anchors.right: parent.right
    y: root.windowTop
    height: Math.max(searchField.implicitHeight, cancelButton.implicitHeight)
    Rectangle {
      visible: !root.full
      width: parent.width
      height: parent.height + root.resultsGap
      color: root.look.ground
    }

    Field {
      id: searchField
      objectName: "searchField"
      anchors.left: parent.left
      anchors.right: cancelButton.left
      anchors.rightMargin: Style.space(10)
      anchors.verticalCenter: parent.verticalCenter
      retro: root.look.retro
      foreground: root.look.foreground
      dim: root.look.dim
      font.family: root.look.fontFamily
      hintText: root.placeholder
      onTextChanged: root.setQuery(text)
      Keys.onPressed: function(event) { root.handleKey(event) }
    }

    // As tall as the field beside it.
    StonksButton {
      id: cancelButton
      anchors.right: parent.right
      anchors.top: searchField.top
      anchors.bottom: searchField.bottom
      verticalPadding: 0
      look: root.look
      text: root.filling ? "Done" : "Cancel"
      onClicked: root.cancel()
    }
  }
}
