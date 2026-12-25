pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Chart.js" as Chart
import "Figures.js" as Figures
import "Market.js" as Market
import "Format.js" as Format
import "Layout.js" as Layout
// The pill shows the pinned stock or the one last viewed, as on 1D at
// every hour, whatever range the panel or the window shows. At night, how the
// closed day ended sits in its hover.
BarWidget {
  id: root
  // `moduleName` is the bar entry's id, which the bar sets: the plugin's
  // id, the manifest's. The shell hands a plugin only its own service.

  readonly property var plugin: bar && bar.shell && typeof bar.shell.serviceFor === "function"
    ? bar.shell.serviceFor(moduleName) : null
  readonly property var service: plugin ? plugin.service : null
  readonly property var panel: panelLoader.item
  readonly property string featuredSymbol: service ? service.barSymbol : ""
  readonly property var featuredQuote: service && featuredSymbol ? (service.quotes[featuredSymbol] || null) : null
  // Matches what the panel shows on 1D, tonight's move included.
  readonly property var newest: featuredQuote ? (service.newestTrades[featuredSymbol] || null) : null
  readonly property bool newestOld: service ? Figures.newestStale(newest, service.now) : false
  readonly property var featured: featuredQuote ? Figures.rowModel(featuredQuote, 0, service.changeMode, newest) : null
  // What the pill has no room for: a price's session outside the regular one,
  // what its move covers, how the closed day ended, and the time of a late
  // price.
  readonly property var pillNote: featured && freshness
    ? Figures.pillNote(featuredQuote, featured, newest, freshness, service.changeMode, service.calendars, retro)
    : ({ session: "", move: "", rest: "" })
  // Before the first trade the hover price already names the IPO offer.
  readonly property string hoverPrice: hasPrice ? "" : Figures.pillPrice(featuredQuote, featured)
  readonly property string listingNote: !featured ? "" : featuredQuote.untraded && !hasPrice
    ? (warns ? "" : "Not traded yet") : Figures.listingNote(featuredQuote, featured)
  readonly property bool barHidden: !!bar && !!bar.shell && !!bar.shell.bar && bar.shell.bar.barHidden === true
  // Precomputed once by Service across all monitor pills; falls back cleanly for fixture stubs.
  readonly property var barLineData: {
    if (!service || !featuredQuote || !hasLine || barHidden) return null
    if (service.barLine !== undefined) return service.barLine
    var d = Chart.lineDay(featuredSymbol, featuredQuote, service.nights, service.calendars, service.dayClock)
    return d ? { day: d, geometry: d.points.length ? Chart.chartGeometry(d, service.calendars) : null } : null
  }
  readonly property var lineGeometry: barLineData ? barLineData.geometry : null
  // The right section, among the bar's bare icons, and a side bar each keep
  // a form of their own, the icon until a right-click picks another, as the
  // clock keeps verticalFormat beside format: a move brings each one's back.
  function inSection(entries) {
    return Array.isArray(entries) && entries.some(function(entry) {
      return (typeof entry === "string" ? entry : entry && entry.id) === root.moduleName
    })
  }
  readonly property bool onRight: {
    var layout = bar && bar.layoutConfig
    return root.inTraySection === true || (!!layout && (inSection(layout.right) || inSection(layout.tray)))
  }
  readonly property string styleKey: vertical ? "barStyleVertical" : onRight ? "barStyleRight" : "barStyle"
  readonly property string barStyle: setting(styleKey, vertical || onRight ? "icon" : "sparkline")
  readonly property bool hasLine: barStyle === "sparkline" || barStyle === "full"
  readonly property bool hasPrice: barStyle === "text" || barStyle === "full"
  readonly property bool iconOnly: barStyle === "icon"
  readonly property bool retro: service ? service.retro : setting("style", "retro") === "retro"
  // Judged without a quote too: a first fetch that failed is "! No data".
  // Its time is the price's the pill shows, as its row's.
  readonly property var freshness: service && featuredSymbol
    ? Market.freshness(service.entries[featuredSymbol] || null, featuredQuote, service.now, service.owed[featuredSymbol] || 0, false,
      newest, !!service.nightFailed[featuredSymbol], service.calendars) : null
  readonly property bool warns: Market.freshnessWarns(freshness)
  // The hover's words for the "!", in sentence case as a row says them, then
  // why and when Stonks tries again.
  readonly property var hostPause: service && service.yahooGate
    ? Market.hostPause(service.yahooGate.pause, service.yahooGate.pausedUntil, service.now) : null
  readonly property string warningText: !warns ? ""
    : Format.sentenceCase(Market.freshnessText(freshness, featuredQuote, service.calendars))
  readonly property string retryText: !warns ? ""
    : hostPause ? "\n" + hostPause.why + "\n" + hostPause.when
    : freshness.state === "failed" && featured ? "\nRetrying" : ""
  // The shell copies the words on entry. Send just the changes while the
  // pointer rests, once per turn even when several figures land together.
  function reshowTooltip() {
    if (button.tooltipHovered && button.bar) button.bar.showTooltip(button, button.tooltipText)
  }
  // The animal turns only for a price crossing on the same symbol's day
  // (`Animals.Bar.turnTo`), never for another symbol, day or change mode. Read
  // in the handler, never a binding, so it can't lag `featured`.
  function animalDay() {
    return !featuredQuote ? "" : [featuredSymbol,
      featuredQuote.session && featuredQuote.session.regular ? featuredQuote.session.regular.start : 0].join("|")
  }
  property string shownDay: ""
  property string shownKind: ""
  onFeaturedChanged: {
    var kind = Figures.animalKind(featured)
    var day = animalDay()
    if (face.animal) {
      if (day !== "" && day === shownDay) face.animal.turnTo(kind, shownKind)
      else face.animal.settle()
    }
    shownDay = day
    shownKind = kind
  }
  Component.onCompleted: {
    shownDay = animalDay()
    shownKind = Figures.animalKind(featured)
    holdService()
  }
  // A hidden bar gives up its claim on the feeds.
  property var heldService: null
  property bool heldShown: false
  property bool heldLine: false
  function holdService() {
    var want = !!service && !barHidden
    var wantLine = want && hasLine
    if (heldService === service && heldShown === want && heldLine === wantLine) return
    if (heldService && heldShown && heldService !== service) heldService.pillShown(root, false, false)
    heldService = service
    heldShown = want
    heldLine = wantLine
    if (service) service.pillShown(root, want, wantLine)
  }
  onServiceChanged: holdService()
  onBarHiddenChanged: holdService()
  onHasLineChanged: holdService()
  Component.onDestruction: if (heldService && heldShown) heldService.pillShown(root, false, false)
  // On a clear bar over a light wallpaper, the light ground its text was chosen for.
  readonly property color barGround: Layout.barGround(!!bar && bar.transparent === true, bar && bar.barForeground, bar && bar.foreground, Commons.Color.bar.background)
  readonly property Look look: Look {
    retro: root.retro
    fontFamily: button.fontFamily
    foreground: button.foreground
    ground: root.barGround
    upColor: root.plugin && root.plugin.trendColors ? root.plugin.trendColors.upOn(root.barGround) : button.foreground
    downColor: root.plugin && root.plugin.trendColors ? root.plugin.trendColors.downOn(root.barGround) : Commons.Color.urgent
  }
  // The bar is the surface most trusted at a glance, so a failed or overdue
  // refresh marks the pill too. Overdue names no source: not every reader
  // knows Yahoo.
  function pendingMove(state) {
    return state === "overdue" ? "! Can't get prices" : state === "failed" ? "! No data" : "…"
  }
  readonly property string moveText: featured ? Format.lookSigns(featured.changeLine, retro) : pendingMove(freshness && freshness.state)
  readonly property string changeText: featured && warns ? "! " + moveText : moveText
  // A high-resolution wheel sends a notch as several small ticks; a notch is
  // one symbol. Hold the pill's width while wheeling so a narrower stock
  // never slips out from under the pointer mid-scroll, then settle on exit.
  property real wheelRemainder: 0
  property real wheelHeldWidth: 0

  readonly property bool pinned: !!service && service.pinned !== ""
  onPinnedChanged: { wheelRemainder = 0; wheelHeldWidth = 0 }
  onBarStyleChanged: if (!button.tooltipHovered) wheelHeldWidth = 0
  function walk(angleDelta) {
    if (!service || pinned) return
    var notches = Util.wheelSteps(wheelRemainder, angleDelta)
    wheelRemainder = notches.remainder
    if (notches.steps !== 0) {
      wheelHeldWidth = Math.max(wheelHeldWidth, button.width)
      service.featureStep(-notches.steps)
    }
  }

  function acknowledgeRefresh() {
    refreshAcknowledgement.restart()
  }

  // A refresh asked for over IPC: every pill on every screen acknowledges it.
  Connections {
    target: root.plugin && root.plugin.ipc ? root.plugin.ipc : null
    function onRefreshed() { root.acknowledgeRefresh() }
  }

  SequentialAnimation {
    id: refreshAcknowledgement
    PropertyAction { target: root; property: "opacity"; value: 0.55 }
    NumberAnimation { target: root; property: "opacity"; to: 1; duration: Layout.duration(Style, 160); easing.type: Easing.Bezier; easing.bezierCurve: Layout.curve(Style) }
  }

  function persistBarStyle(next) {
    var entry = { id: root.moduleName }
    for (var key in root.settings) if (key !== "id") entry[key] = root.settings[key]
    entry[root.styleKey] = next
    root.settings = entry
    if (root.bar && root.bar.shell && typeof root.bar.shell.updateEntryInline === "function")
      root.bar.shell.updateEntryInline(root.moduleName, entry)
  }

  // From the least shown to the most.
  readonly property var barStyles: vertical ? ["icon", "stacked"] : ["icon", "arrow", "sparkline", "text", "full"]
  function cycleBarStyle() {
    if (!vertical && button.tooltipHovered) wheelHeldWidth = Math.max(wheelHeldWidth, button.width)
    root.persistBarStyle(barStyles[(barStyles.indexOf(barStyle) + 1) % barStyles.length])
    Qt.callLater(root.reshowTooltip)
  }

  // Bar.findPanelWidget routes summon, hide and toggle to a widget with open,
  // close and opened.
  readonly property bool opened: panel ? panel.opened === true : false

  function ensurePanel() {
    if (!panelLoader.active) {
      panelLoader.active = true
      injectPanel()
    }
    return panelLoader.item
  }
  function open() { var p = ensurePanel(); if (p) p.open() }
  function close() { if (panel) panel.close() }
  function togglePanel() { var p = ensurePanel(); if (p) p.toggle() }

  readonly property real openPanelIndicatorWidth: face.implicitWidth
  readonly property real openPanelIndicatorHeight: Math.max(Style.space(10), Math.round(Style.bar.iconSlot * 0.55))

  readonly property bool popoutSwitchClosing: panel ? panel.popoutSwitchClosing === true : false

  function closeForPopoutSwitch() {
    if (panel) panel.closeForPopoutSwitch()
  }

  function injectPanel() {
    var target = panelLoader.item
    if (!target) return
    if ("bar" in target) target.bar = root.bar
    if ("settings" in target) target.settings = root.settings
    if ("moduleName" in target) target.moduleName = root.moduleName
    if ("anchorItem" in target) target.anchorItem = button
    if ("hostWidget" in target) target.hostWidget = root
  }

  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  onBarChanged: injectPanel()
  onSettingsChanged: injectPanel()
  onModuleNameChanged: injectPanel()

  Loader {
    id: panelLoader
    active: false
    source: Qt.resolvedUrl("Panel.qml")
    visible: false
    onLoaded: {
      root.injectPanel()
      Qt.callLater(root.injectPanel)
    }
  }

  WidgetButton {
    id: button
    objectName: "pillButton"
    anchors.fill: parent
    bar: root.bar
    labelVisible: false
    hasVisualContent: true
    onTooltipHoveredChanged: if (!tooltipHovered) root.wheelHeldWidth = 0
    fixedWidth: root.vertical ? -1
      : Math.max(root.wheelHeldWidth, root.iconOnly ? Style.bar.iconSlot : face.implicitWidth + Style.space(17))
    // The animal and the room under it for a "!", a pixel to spare each end,
    // and at least an icon slot.
    fixedHeight: !root.vertical ? -1 : root.iconOnly ? Math.max(Style.bar.iconSlot, Math.ceil(face.implicitHeight) + 2)
      : face.implicitHeight
    // Only what the pill can't say, on one line: the icon form's symbol and
    // change, the price with its session beside it, a listing's first day from
    // its IPO price, and what a "!" means. After hours the move is the whole
    // day's, so it stands apart and says so: "JNJ 257.80 USD after hours ·
    // +0.64% today". The night's own stays by its session: "JNJ 257.80 USD
    // overnight +0.12% · today +0.64%". The first word takes a capital:
    // "After hours · +0.64% today".
    // None while the panel is open: the bubble would land on its header.
    readonly property string hoverQuote: [
      root.iconOnly ? root.featuredSymbol || "STONKS" : "", root.hoverPrice, root.pillNote.session,
      !root.iconOnly || root.pillNote.move ? "" : !root.featured && root.warns ? "!" : root.changeText
    ].filter(function(part) { return part !== "" }).join(" ")
    readonly property string hoverLine: [hoverQuote, root.pillNote.move, root.listingNote, root.pillNote.rest, root.warningText, root.pinned ? "pinned" : ""]
      .filter(function(part) { return part !== "" }).join(" · ")
    tooltipText: root.opened ? "" : hoverLine.charAt(0).toUpperCase() + hoverLine.slice(1) + root.retryText

    onTooltipTextChanged: Qt.callLater(root.reshowTooltip)

    onPressed: function(b) {
      // As on Omarchy's clock: a right-click changes the look, a middle-click
      // opens more.
      if (b === Qt.RightButton) root.cycleBarStyle()
      else if (b === Qt.MiddleButton) { if (root.plugin) root.plugin.windowHost.toggle() }
      else root.togglePanel()
    }
    onWheelMoved: function(delta) { root.walk(delta) }

    // What the pill draws takes the button's press, as the shell's own bar
    // icons do (BarIconButton): held down, it gives a little, while the hit
    // area and the bar's layout hold still. Omarchy 4.0's bar icons don't
    // give, and its button has no `pressScale`.
    PillFace {
      id: face
      scale: button.pressScale || 1
      x: Math.round((parent.width - width) / 2)
      anchors.verticalCenter: parent.verticalCenter
      width: form === "stacked" ? parent.width : implicitWidth
      height: implicitHeight
      form: root.vertical && !root.iconOnly ? "stacked" : root.barStyle
      look: root.look
      fontSize: button.fontSize
      symbol: root.featuredSymbol || (root.vertical ? "ST" : "STONKS")
      quote: root.featuredQuote
      stock: root.featured
      geometry: root.lineGeometry
      waiting: root.moveText
      old: root.newestOld
      warns: root.warns
      onSide: root.vertical
      hidden: root.barHidden
    }
  }
}
