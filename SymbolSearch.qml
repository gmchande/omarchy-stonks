pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Controls as Controls
import qs.Commons
import qs.Commons as Commons
import "Motion.js" as Motion
import "Search.js" as Search
// Search's field and results. Yahoo's lookup is its feed's
// (`SearchFeed.qml`). A FocusScope, so that hiding it takes the keys from
// the field: a hidden field keeps them otherwise.
OverRows {
  id: root
  fades: true

  property Look look
  property int rowHeight: Style.space(30)
  // As many as `Search.searchUrl` asks for.
  readonly property int maxResults: Search.SHOWN_RESULTS
  readonly property int rowGap: Style.space(2)
  // The rows' scrollbar gutter, so the field and results line up with them.
  property int gutter: 0
  readonly property int rowPitch: rowHeight + rowGap
  readonly property int resultsGap: Style.space(4)
  readonly property int desiredHeight: fieldBar.height + resultsGap + rowPitch * maxResults - rowGap
  // Whole rows only: a row is never cut.
  readonly property int resultsHeight: {
    var rows = Math.floor((Math.max(0, height - fieldBar.height - resultsGap) + rowGap) / rowPitch)
    return rows > 0 ? rows * rowPitch - rowGap : 0
  }

  // Yahoo's answer.
  property var results: []
  // Local matches, including a benchmark named by the field. A symbol
  // Yahoo also sends shows only once, here.
  property var own: []
  readonly property var ownSymbols: own.map(function(r) { return r.symbol })
  readonly property var shown: own.concat(results.filter(function(r) { return ownSymbols.indexOf(r.symbol) < 0 }))
  readonly property int ownCount: own.length
  // Yahoo's rows dim under a newer query; the list's own follow every letter.
  function dimmed(index) { return stale && index >= own.length }
  property string note: ""
  readonly property bool messageShown: answer === "none" || answer === "failed" || (answer === "" && slow)
  // What Yahoo said goes under the list's own; with more of them than the
  // view's rows, it takes the view's last line, so it and its RETRY stay in
  // sight and the search keeps its height.
  readonly property int viewRows: Math.floor((resultsHeight + rowGap) / rowPitch)
  readonly property bool messagePinned: messageShown && ownCount >= viewRows
  // For the answer on screen: its query, and "results", "none", "failed",
  // or "" before any.
  property string resultsQuery: ""
  property string answer: ""
  // An earlier query's answer, shown dimmed once the field no longer holds
  // its query.
  readonly property bool stale: answer !== "" && resultsQuery !== searchText.trim()
  // An Enter kept for the query before its answer; an edit drops it.
  property string enterFor: ""
  // Set once a lookup has been out a quarter second, so a quick answer shows
  // no waiting line, and kept through an edit, so the line doesn't blink.
  property bool slow: false
  property int resultIndex: 0
  // The stock chosen, kept by name, so rows arriving or leaving above and
  // below it never move the choice off it. The list's own take it, in
  // sight, from an older query's answer.
  property string chosenSymbol: ""
  onShownChanged: {
    var owned = own.length
    if (chosenSymbol === "") {
      if (owned > 0) showResult(0)
      return
    }
    var at = shown.map(function(r) { return r.symbol }).indexOf(chosenSymbol)
    if (at >= 0 && !(owned > 0 && dimmed(at))) resultIndex = at
    else if (owned > 0) showResult(0)
    // Until Yahoo answers, the chart stays on what it shows.
    else resultIndex = -1
  }
  property string searchText: ""
  property string placeholder: ""
  // The list on screen's members, arriving ones too.
  property var members: []
  // The removal on offer, the empty field's one result (`StonksBody.putBack`).
  property var putBack: null
  // Filling a list just made, search stays open after each add: the field
  // empties for the next, and the stocks added so far are the empty field's
  // results, each marked ADDED.
  property bool filling: false
  property var added: []
  function actionFor(symbol) {
    if (putBack && symbol === putBack.symbol) return "UNDO"
    return members.indexOf(symbol) < 0 ? "ADD" : filling ? "ADDED" : "SHOW"
  }
  function showEmpty() {
    chosenSymbol = ""
    results = putBack ? [putBack] : added.slice()
    note = ""
    answer = results.length > 0 ? "results" : ""
    resultsQuery = ""
    choose(0)
  }
  // An add while filling: listed, and the field emptied for the next.
  function addedOne(symbol) {
    var result = shown.filter(function(r) { return r.symbol === symbol })[0] || { symbol: symbol, name: "", exchange: "" }
    added = added.filter(function(r) { return r.symbol !== symbol }).concat([{ symbol: result.symbol, name: result.name, exchange: result.exchange }])
    searchField.text = ""
    if (searchText.trim() === "") showEmpty()
  }
  onPutBackChanged: if (searchText.trim() === "" && active) showEmpty()
  // Every label takes the widest word's slot, so the exchange codes keep
  // their column whichever shows.
  readonly property font buttonFont: Qt.font({ family: look.fontFamily, pixelSize: Style.font.caption, bold: true, letterSpacing: 1 })
  readonly property int buttonWidth: Math.ceil(Math.max(addMetrics.advanceWidth, showMetrics.advanceWidth,
    putBack ? putBackMetrics.advanceWidth : 0, filling ? addedMetrics.advanceWidth : 0)) + Style.space(12)
  TextMetrics { id: addMetrics; font: root.buttonFont; text: "ADD" }
  TextMetrics { id: showMetrics; font: root.buttonFont; text: "SHOW" }
  TextMetrics { id: putBackMetrics; font: root.buttonFont; text: "UNDO" }
  TextMetrics { id: addedMetrics; font: root.buttonFont; text: "ADDED" }
  readonly property int rowPadding: Style.space(10)
  readonly property int columnGap: Style.space(10)
  readonly property int exchangeWidth: {
    var font = exchangeMetrics.font // read, so a look's new font measures again
    var widest = 0
    for (var i = 0; i < shown.length; i++)
      widest = Math.max(widest, Math.ceil(exchangeMetrics.advanceWidth(shown[i].move || shown[i].exchange || "")))
    return Math.min(widest, Style.space(110))
  }
  FontMetrics { id: exchangeMetrics; font.family: root.look.fontFamily; font.pixelSize: Style.font.caption }
  // The name gives way to the symbol, which is what you match on, until the
  // name is down to half the room they share.
  readonly property int sharedWidth: width - gutter - rowPadding * 2 - columnGap * 3 - exchangeWidth - buttonWidth
  readonly property int symbolWidth: {
    var font = symbolMetrics.font // read, so a look's new font measures again
    var widest = Style.space(80)
    for (var i = 0; i < shown.length; i++)
      widest = Math.max(widest, Math.ceil(symbolMetrics.advanceWidth(shown[i].symbol)))
    return Math.min(widest, Math.floor(sharedWidth / 2))
  }
  FontMetrics { id: symbolMetrics; font.family: root.look.fontFamily; font.pixelSize: Style.font.body; font.bold: true }

  // `pointed`: picked by a click, so the pointer rests where the pick was.
  signal picked(string symbol, bool pointed)
  signal chose(string symbol, var result)
  signal cancelled()

  keysTo: searchField
  onOpened: reset()
  // Closed, it drops a lookup still out and keeps what it shows for the
  // close fade.
  onClosed: {
    suspend()
    scrollGlide.stop()
    searchField.focus = false
  }
  onSettled: scrollGlide.stop()
  onStillChanged: if (still && scrollGlide.running) scrollGlide.pause()
  onSeenChanged: if (!seen) Qt.callLater(function() { if (!root.seen && !root.still) scrollGlide.stop() })
  Connections {
    target: Style
    ignoreUnknownSignals: true
    function onReduceMotionChanged() { if (Style.reduceMotion) scrollGlide.stop() }
  }
  Keys.onPressed: function(event) { root.handleKey(event) }

  // Words a close kept, typed back in at the next open.
  property string resumed: ""

  function reset() {
    slow = false
    scrollGlide.stop()
    resultsScroll.contentY = 0
    feed.forget()
    enterFor = ""
    added = []
    searchField.text = ""
    showEmpty()
    var kept = resumed
    resumed = ""
    if (kept !== "") searchField.text = kept
  }

  function cancel() {
    feed.forget()
    enterFor = ""
    cancelled()
  }

  function handleKey(event) {
    var repeat = !!event.isAutoRepeat
    if (event.key === Qt.Key_Escape) {
      if (!repeat) root.cancel()
      event.accepted = true
    } else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) {
      if (!repeat) root.accept(root.resultIndex)
      event.accepted = true
    } else if (event.key === Qt.Key_Down) {
      root.showResult(Math.min(root.shown.length - (root.retryChoosable ? 0 : 1), root.resultIndex + 1))
      event.accepted = true
    } else if (event.key === Qt.Key_Up) {
      root.showResult(Math.max(0, root.resultIndex - 1))
      event.accepted = true
    }
  }

  // One of the list's own is taken at once, whatever Yahoo has said.
  function accept(index, pointed) {
    if (index >= 0 && index < ownCount) {
      picked(shown[index].symbol, !!pointed)
      return
    }
    if (stale || (answer === "" && searchText.trim() !== "")) {
      enterFor = searchText.trim()
      return
    }
    if (answer === "failed") retry()
    else if (index >= 0 && index < shown.length) picked(shown[index].symbol, !!pointed)
  }

  function retry() {
    if (stale || answer !== "failed" || failure === "missing") return
    answer = ""
    feed.askAgain()
  }

  // The action button takes its own result, even while another is chosen.
  function take(index) {
    if (dimmed(index)) return
    showResult(index)
    accept(index, true)
  }

  // An emptied field drops a search still out.
  function setQuery(text) {
    var changed = text.trim() !== searchText.trim()
    searchText = text
    if (!changed) return
    enterFor = ""
    if (text.trim() === "") {
      suspend()
      slow = false
      scrollGlide.stop()
      resultsScroll.contentY = 0
      showEmpty()
      return
    }
    // Typing "gold" can leave GOLD selected from "gol".
    if (Search.benchmark(text)) showResult(0)
    feed.askSoon()
  }

  function choose(index) {
    resultIndex = index
    var result = index >= 0 && index < shown.length ? shown[index] : null
    chosenSymbol = result ? result.symbol : ""
    chose(chosenSymbol, result)
  }

  // A failed lookup's RETRY is the choice past the last result, so ↓ and
  // Enter reach it as a click does. It takes the highlight alone: the chart
  // stays on what it shows.
  readonly property bool retryChoosable: answer === "failed" && failure !== "missing" && !stale
  readonly property bool retryChosen: retryChoosable && resultIndex === shown.length

  function showResult(index) {
    if (index === shown.length && retryChoosable) { resultIndex = index; return }
    if (index < 0 || index >= shown.length) return
    root.choose(index)
    var top = index * rowPitch
    var bottom = top + (index === shown.length - 1 && note !== "" ? rowPitch : 0) + rowHeight
    var limit = Math.max(0, resultsColumn.implicitHeight - resultsScroll.height)
    var base = scrollGlide.running ? scrollGlide.to : resultsScroll.contentY
    var target = base
    if (top < base) target = Math.min(limit, top)
    else if (bottom > base + resultsScroll.height)
      target = Math.max(0, Math.min(limit, bottom - resultsScroll.height))
    if (target === base) return
    resultsScroll.cancelFlick()
    if (!active || !seen || still || Motion.duration(Style, 160) <= 0 || Math.abs(target - resultsScroll.contentY) < 0.5) {
      scrollGlide.stop()
      resultsScroll.contentY = target
      return
    }
    scrollGlide.to = target
    scrollGlide.restart()
  }
  NumberAnimation { id: scrollGlide; target: resultsScroll; property: "contentY"; duration: Motion.duration(Style, 160); easing.type: Easing.OutCubic }

  // Yahoo's lookup, which the surface holds.
  property SearchFeed feed
  // Why the answer on screen failed (`SearchFeed.answered`). Set by the
  // answer that lands, so a run stopped or overtaken by typing never changes
  // what the answer on screen says.
  property string failure: ""

  // Only a lookup that failed for want of Yahoo is asked again as it answers.
  function yahooBack() {
    if (active && (failure === "none" || failure === "refused")) retry()
  }

  // The answer for the words in the field, as its feed read it. A null is
  // no answer, failed for `why`.
  function land(query, found, why) {
    // Asked again from RETRY under the list's own, the highlight takes what
    // lands in its place.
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
    // Yahoo's rows join below the list's own, so the choice stays, unless
    // an Enter waited for this answer: it takes Yahoo's first.
    var taken = kept === root.resultsQuery && root.answer !== "failed"
    if (root.ownCount === 0 || taken) {
      scrollGlide.stop()
      resultsScroll.contentY = 0
      root.choose(found && found.topLeftOut ? -1 : root.ownCount)
    } else if (fromRetry) {
      root.showResult(Math.min(root.ownCount, root.shown.length - (root.retryChoosable ? 0 : 1)))
    }
    searchField.forceActiveFocus()
    if (taken) root.accept(root.resultIndex)
  }

  function suspend() {
    slowSearch.stop()
    enterFor = ""
    feed.drop()
  }

  Connections {
    target: root.feed
    function onAsked() { if (root.answer === "" && !root.slow) slowSearch.restart() }
    function onEnded() { slowSearch.stop() }
    function onAnswered(query, found, why) { root.land(query, found, why) }
  }

  Timer {
    id: slowSearch
    interval: 250
    onTriggered: if (root.feed.out && root.answer === "") root.slow = true
  }

  // Opaque ground while fading out over the rows underneath.
  Rectangle {
    z: -1
    anchors.fill: parent
    color: root.look.ground
    visible: !root.open
  }

  Flickable {
    id: resultsScroll
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.top: fieldBar.bottom
    anchors.topMargin: root.resultsGap
    height: root.resultsHeight - (root.messagePinned ? root.rowPitch : 0)
    visible: root.shown.length > 0 || root.note !== ""
    contentWidth: width
    contentHeight: resultsColumn.implicitHeight
    clip: true
    boundsBehavior: Flickable.StopAtBounds
    interactive: contentHeight > height
    onMovementStarted: scrollGlide.stop()
    onContentYChanged: if (scrollGlide.running && Math.abs(contentY - scrollGlide.to) < 0.5) {
      scrollGlide.stop()
      contentY = scrollGlide.to
    }
    Controls.ScrollBar.vertical: ViewScrollBar {
      scrolls: resultsScroll.interactive
      onPressedChanged: if (pressed) scrollGlide.stop()
    }

    Column {
      id: resultsColumn
      width: resultsScroll.width - root.gutter
      spacing: root.rowGap

      Repeater {
        model: root.shown
        Rectangle {
          id: resultRow
          objectName: "searchResult"
          required property var modelData
          required property int index
          readonly property bool chosen: index === root.resultIndex
          readonly property bool dimmed: root.dimmed(index)
          opacity: dimmed ? 0.4 : 1
          Behavior on opacity { enabled: !root.still; NumberAnimation { duration: Motion.duration(Style, 120); easing.type: Easing.OutCubic } }
          width: parent.width
          height: root.rowHeight
          radius: root.look.retro ? 0 : Style.cornerRadius
          color: rowMouse.pressed ? Style.pressedFillFor(root.look.foreground, Commons.Color.accent)
            : chosen ? Style.hoverFillFor(root.look.foreground, Commons.Color.accent)
            : rowMouse.containsMouse ? Style.normalFillFor(root.look.foreground, Commons.Color.accent) : "transparent"
          Behavior on color { enabled: !root.still; ColorAnimation { duration: Motion.duration(Style, 60) } }
          border.width: chosen ? Style.hoverBorderWidth : 0
          border.color: Style.hoverBorderFor(root.look.foreground, Commons.Color.accent)

          // The pointer only tints a row: one resting over the results never
          // changes what Enter adds.
          MouseArea {
            id: rowMouse
            anchors.fill: parent
            enabled: !resultRow.dimmed
            hoverEnabled: true
            cursorShape: Qt.PointingHandCursor
            onClicked: {
              root.showResult(resultRow.index)
              searchField.forceActiveFocus()
            }
          }

          Row {
            anchors.fill: parent
            anchors.leftMargin: root.rowPadding
            anchors.rightMargin: root.rowPadding
            spacing: root.columnGap
            Text {
              width: root.symbolWidth
              anchors.verticalCenter: parent.verticalCenter
              textFormat: Text.PlainText
              text: resultRow.modelData.symbol
              color: root.look.foreground
              font.family: root.look.fontFamily
              font.pixelSize: Style.font.body
              font.bold: true
              elide: Text.ElideRight
            }
            Text {
              width: root.sharedWidth - root.symbolWidth
              anchors.verticalCenter: parent.verticalCenter
              textFormat: Text.PlainText
              text: resultRow.modelData.name
              color: root.look.dim
              font.family: root.look.fontFamily
              font.pixelSize: Style.font.bodySmall
              elide: Text.ElideRight
            }
            Text {
              width: root.exchangeWidth
              anchors.verticalCenter: parent.verticalCenter
              horizontalAlignment: Text.AlignRight
              textFormat: Text.PlainText
              text: resultRow.modelData.move || resultRow.modelData.exchange || ""
              color: resultRow.modelData.tone === "up" ? root.look.upColor
                : resultRow.modelData.tone === "down" ? root.look.downColor : root.look.dim
              font.family: root.look.fontFamily
              font.pixelSize: Style.font.caption
              elide: Text.ElideRight
            }
            Rectangle {
              objectName: "searchAction"
              anchors.verticalCenter: parent.verticalCenter
              width: root.buttonWidth
              height: addLabel.implicitHeight + Style.space(6)
              radius: root.look.retro ? 0 : Style.cornerRadius
              border.width: Style.normalBorderWidth
              border.color: Util.alpha(root.look.dim, 0.45)
              color: actionMouse.pressed ? Style.pressedFillFor(root.look.foreground, Commons.Color.accent)
                : actionMouse.containsMouse ? Style.hoverFillFor(root.look.foreground, Commons.Color.accent)
                : resultRow.chosen ? Style.selectedFillFor(root.look.foreground, Commons.Color.accent)
                : Style.normalFillFor(root.look.foreground, Commons.Color.accent)
              Behavior on color { enabled: !root.still; ColorAnimation { duration: Motion.duration(Style, 60) } }
              Text {
                id: addLabel
                anchors.centerIn: parent
                textFormat: Text.PlainText
                text: root.actionFor(resultRow.modelData.symbol)
                color: resultRow.chosen ? Style.selectedStateColor(root.look.foreground, Commons.Color.accent) : root.look.foreground
                font: root.buttonFont
              }
              MouseArea {
                id: actionMouse
                anchors.fill: parent
                enabled: !resultRow.dimmed
                hoverEnabled: true
                cursorShape: Qt.PointingHandCursor
                onClicked: root.take(resultRow.index)
              }
            }
          }
        }
      }

      Text {
        visible: root.note !== ""
        opacity: root.stale ? 0.4 : 1
        Behavior on opacity { NumberAnimation { duration: Motion.duration(Style, 120); easing.type: Easing.OutCubic } }
        width: parent.width
        height: root.rowHeight
        leftPadding: root.rowPadding
        rightPadding: root.rowPadding
        verticalAlignment: Text.AlignVCenter
        textFormat: Text.PlainText
        text: root.note
        color: root.look.dim
        font.family: root.look.fontFamily
        font.pixelSize: Style.font.bodySmall
        elide: Text.ElideRight
      }
    }
  }

  // What Yahoo said, or that it is still being asked, under any of the
  // list's own, or on the view's last line (`messagePinned`).
  Item {
    id: messageBox
    readonly property string liveText: root.answer === "none" ? (root.ownCount > 0 ? "No other matches for “" : "No matches for “") + root.resultsQuery + "”"
      : root.answer === "failed" ? "Couldn't search · " + (root.failure === "refused" ? "server busy"
        : root.failure === "none" ? "check your internet" : root.failure === "missing" ? "try other words" : "try again")
      : "Searching for “" + root.searchText.trim() + "”…"
    readonly property bool liveRetry: root.answer === "failed" && root.failure !== "missing"
    property string heldText: ""
    property bool heldRetry: false
    function hold() {
      if (!root.messageShown) return
      heldText = liveText
      heldRetry = liveRetry
    }
    onLiveTextChanged: hold()
    onLiveRetryChanged: hold()
    Connections {
      target: root
      function onMessageShownChanged() { messageBox.hold() }
    }
    onVisibleChanged: if (!visible && !root.messageShown) { heldText = ""; heldRetry = false }
    visible: root.messageShown || opacity > 0
    opacity: !root.messageShown ? 0 : root.stale ? 0.4 : 1
    Behavior on opacity { NumberAnimation { duration: Motion.duration(Style, 120); easing.type: Easing.OutCubic } }
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.rightMargin: root.gutter
    anchors.top: fieldBar.bottom
    anchors.topMargin: root.resultsGap + (root.messagePinned ? (root.viewRows - 1) * root.rowPitch
      : root.ownCount * root.rowPitch - resultsScroll.contentY)
    height: root.rowHeight

    Text {
      id: searchMessage
      objectName: "searchMessage"
      visible: messageBox.visible
      anchors.left: parent.left
      width: Math.min(implicitWidth, parent.width - (retrySearch.visible ? retrySearch.implicitWidth + Style.space(16) + root.rowPadding : 0))
      height: parent.height
      leftPadding: root.rowPadding
      verticalAlignment: Text.AlignVCenter
      textFormat: Text.PlainText
      text: root.messageShown ? messageBox.liveText : messageBox.heldText
      color: root.look.dim
      font.family: root.look.fontFamily
      font.pixelSize: Style.font.bodySmall
      elide: Text.ElideRight
    }

    ListAction {
      id: retrySearch
      objectName: "searchRetry"
      look: root.look
      still: root.still
      visible: root.messageShown ? messageBox.liveRetry : messageBox.heldRetry
      enterTakes: root.retryChosen
      enabled: root.messageShown && !root.stale
      anchors.left: searchMessage.right
      anchors.leftMargin: Style.space(16)
      anchors.verticalCenter: searchMessage.verticalCenter
      text: "RETRY"
      onActivated: root.retry()
    }
  }

  // No rule under the field: its border is its edge.
  Item {
    id: fieldBar
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.top: parent.top
    anchors.rightMargin: root.gutter
    height: root.rowHeight + Style.space(6)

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
      placeholderText: root.placeholder
      onTextChanged: root.setQuery(text)
      Keys.onPressed: function(event) { root.handleKey(event) }
    }

    ListAction {
      id: cancelButton
      look: root.look
      anchors.right: parent.right
      anchors.rightMargin: root.rowPadding
      anchors.verticalCenter: parent.verticalCenter
      // Filling a new list, the adds stay: DONE ends it.
      text: root.filling ? "DONE" : "CANCEL"
      onActivated: root.cancel()
    }
  }
}
