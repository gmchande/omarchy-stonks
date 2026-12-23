pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Cells.js" as Cells
import "Chart.js" as Chart
import "Figures.js" as Figures
import "Quote.js" as Quote
import "Freshness.js" as Freshness
import "Format.js" as Format
import "Tones.js" as Tones
import "Motion.js" as Motion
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
  // What the pill has no room for: at night "overnight" and how the closed
  // day ended, else a price's session outside the regular one, and the time
  // of a late price.
  readonly property string pillNote: featuredQuote && freshness
    ? Figures.pillNote(featuredQuote, newest, freshness, service.changeMode, service.calendars, retro) : ""
  // A side bar's stacked move has no room for the "open" a top bar's pill
  // ends with; the hover says where it counts from.
  readonly property string openNote: vertical && !iconOnly && featured && service.changeMode === "open" ? "Since the open" : ""
  // Before the first trade the hover price already names the IPO offer.
  readonly property string hoverPrice: hasPrice ? "" : Figures.pillPrice(featuredQuote, featured)
  readonly property string listingNote: !featured ? "" : featuredQuote.untraded && !hasPrice
    ? (warns ? "" : "Not traded yet") : Figures.listingNote(featuredQuote, featured, service.changeMode)
  readonly property bool barHidden: !!bar && !!bar.shell && !!bar.shell.bar && bar.shell.bar.barHidden === true
  // The day the 1D chart draws, once Robinhood has said which. Only the
  // day's five-minute clock redraws it, never the second; kept as the same
  // object while quote, night bars and axis bounds haven't moved so a closed
  // weekend never repaints the pill's canvas every five minutes.
  // Built only for the form that draws it, and handed only to the look on
  // show.
  readonly property var lineDayCache: ({ symbol: "", quote: null, bars: null, through: null, start: null, end: null, tonight: null, litFrom: null, day: null })
  readonly property var lineDay: {
    if (!featuredQuote || !hasLine || barHidden) return null
    var next = Chart.lineDay(featuredSymbol, featuredQuote, service.nights, service.calendars, service.dayClock)
    if (!next) return null
    var night = service.nights ? service.nights[featuredSymbol] : null
    var bars = night ? night.bars : null
    var through = night ? night.through : null
    var start = next.axis ? next.axis.start : null
    var end = next.axis ? next.axis.end : null
    var tonight = next.tonight !== undefined ? next.tonight : null
    var litFrom = next.litFrom !== undefined ? next.litFrom : null
    var c = lineDayCache
    if (c.day && c.symbol === featuredSymbol && c.quote === featuredQuote && c.bars === bars
        && c.through === through && c.start === start && c.end === end
        && c.tonight === tonight && c.litFrom === litFrom)
      return c.day
    c.symbol = featuredSymbol; c.quote = featuredQuote; c.bars = bars
    c.through = through; c.start = start; c.end = end; c.tonight = tonight; c.litFrom = litFrom; c.day = next
    return next
  }
  readonly property var lineGeometry: lineDay && lineDay.points.length ? Chart.chartGeometry(lineDay, service.calendars) : null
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
    ? Freshness.freshness(service.entries[featuredSymbol] || null, featuredQuote, service.now, service.owed[featuredSymbol] || 0, false,
      newest, !!service.nightFailed[featuredSymbol], service.calendars) : null
  readonly property bool warns: Freshness.freshnessWarns(freshness)
  // The hover's words for the "!", in sentence case as a row says them, then
  // why and when Stonks tries again.
  readonly property var hostPause: service && service.yahooGate
    ? Freshness.hostPause(service.yahooGate.pause, service.yahooGate.pausedUntil, service.now) : null
  readonly property string warningText: !warns ? ""
    : Format.sentenceCase(Freshness.freshnessText(freshness, featuredQuote, service.calendars))
  readonly property string retryText: !warns ? ""
    : hostPause ? "\n" + hostPause.why + "\n" + hostPause.when
    : freshness.state === "failed" && featured ? "\nRetrying" : ""
  // The shell copies the words on entry. Send just the changes while the
  // pointer rests, once per turn even when several figures land together.
  function reshowTooltip() {
    if (button.tooltipHovered && button.bar) button.bar.showTooltip(button, button.tooltipText)
  }
  // Up and down for the bar's own ground (`TrendColors`).
  readonly property color upColor: plugin && plugin.trendColors ? plugin.trendColors.upOn(barGround) : button.foreground
  readonly property color downColor: plugin && plugin.trendColors ? plugin.trendColors.downOn(barGround) : Commons.Color.urgent
  readonly property color trendColor: toneColor(featured ? featured.tone : "")
  readonly property color dayTrendColor: toneColor(featured ? featured.dayTone : "")
  function toneColor(tone) { return tone === "up" ? upColor : tone === "down" ? downColor : dimColor }
  // The animal turns only for a price crossing on the same symbol's day
  // (`BarAnimal.turnTo`), never for another symbol, day or change mode. Read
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
    if (day !== "" && day === shownDay) animal.turnTo(kind, shownKind)
    else animal.settle()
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
  function holdService() {
    var want = !!service && !barHidden
    if (heldService === service && heldShown === want) return
    if (heldService && heldShown) heldService.pillShown(root, false)
    heldService = service
    heldShown = want
    if (service && want) service.pillShown(root, true)
  }
  onServiceChanged: holdService()
  onBarHiddenChanged: holdService()
  Component.onDestruction: if (heldService && heldShown) heldService.pillShown(root, false)
  // On a clear bar over a light wallpaper, the light ground its text was chosen for.
  readonly property color barGround: Tones.barGround(!!bar && bar.transparent === true, bar && bar.barForeground, bar && bar.foreground, Commons.Color.bar.background)
  readonly property color dimColor: Tones.dim(button.foreground, barGround)
  // The bar is the surface most trusted at a glance, so a failed or overdue
  // refresh marks the pill too. Overdue names no source: not every reader
  // knows Yahoo.
  function pendingMove(state) {
    return state === "overdue" ? "! Can't get prices" : state === "failed" ? "! No data" : "…"
  }
  readonly property string moveText: featured ? Format.lookSigns(featured.changeLine, retro) : pendingMove(freshness && freshness.state)
  readonly property string changeText: featured && warns ? "! " + moveText : moveText
  // A side bar's stacked form: the symbol over the move, four characters a
  // line at most, in the rows' unit. The "!" takes a short line of its own
  // before the move, kept empty without one, and a percent's dash keeps the
  // "%"'s line empty, so the pill never changes height as the move since the
  // open comes and goes.
  readonly property var stackedMove: !featured ? { lines: warns ? [] : ["…"], sign: 0 }
    : service.changeMode === "abs" ? Format.stackedMoney(featured.abs, featuredQuote.priceDigits)
    : featured.pct === null ? { lines: ["—", ""], sign: 0 } : Format.stackedPct(featured.pct)
  readonly property var stackedLines: Format.stackedSymbol(featuredSymbol || "ST")
    .map(function(t) { return { text: t, move: false, warning: false } })
    .concat(featured ? [{ text: warns ? "!" : "", move: false, warning: true }]
      : warns ? [{ text: "!", move: false, warning: false }] : [])
    .concat(stackedMove.lines.map(function(t) { return { text: t, move: true, warning: false } }))
    .concat(featured && featured.unit === "abs" && featured.abs !== null && Quote.treasuryYield(featuredQuote)
      ? [{ text: "PTS", move: true, warning: false }] : [])
  // The "!"'s ink and 2 px each side.
  readonly property int stackedWarningHeight: Math.ceil(stackedWarningMetrics.tightBoundingRect("!").height) + 2 * 2
  readonly property int stackedHeight: stackedLines.reduce(function(sum, line) {
    return sum + (line.warning ? stackedWarningHeight : Style.bar.iconSlot)
  }, 0)
  FontMetrics {
    id: stackedWarningMetrics
    font.family: button.fontFamily
    font.pixelSize: Math.max(1, Math.round(button.fontSize))
  }

  // A high-resolution wheel sends a notch as several small ticks; a notch is
  // one symbol.
  property real wheelRemainder: 0

  readonly property bool pinned: !!service && service.pinned !== ""
  onPinnedChanged: wheelRemainder = 0
  function walk(angleDelta) {
    if (!service || pinned) return
    var notches = Util.wheelSteps(wheelRemainder, angleDelta)
    wheelRemainder = notches.remainder
    if (notches.steps !== 0) service.featureStep(-notches.steps)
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
    NumberAnimation { target: root; property: "opacity"; to: 1; duration: Motion.duration(Style, 160); easing.type: Easing.Bezier; easing.bezierCurve: Motion.curve(Style) }
  }

  function persistBarStyle(next) {
    var entry = { id: root.moduleName }
    for (var key in root.settings) if (key !== "id") entry[key] = root.settings[key]
    entry[root.styleKey] = next
    root.settings = entry
    if (root.bar && root.bar.shell && typeof root.bar.shell.updateEntryInline === "function")
      root.bar.shell.updateEntryInline(root.moduleName, entry)
  }

  function cycleBarStyle() {
    var ring = ["sparkline", "full", "arrow", "text", "icon"]
    root.persistBarStyle(root.vertical ? (root.iconOnly ? "stacked" : "icon")
      : ring[(ring.indexOf(barStyle) + 1) % ring.length])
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

  readonly property real openPanelIndicatorWidth: content.implicitWidth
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

  // Centre the row at its natural spacing inside the widest pill the
  // wheel can reach. Only the stock whose price changed needs measuring.
  FontMetrics { id: symbolMetrics; font: ticker.font }
  FontMetrics { id: figureMetrics; font: move.font }
  readonly property var measured: ({ key: "", rows: ({}) })
  readonly property real widestRow: {
    if (!service || vertical || iconOnly || barHidden || pinned) return 0
    var font = figureMetrics.font
    var key = [font.family, font.pixelSize, retro, service.changeMode].join("|")
    var symbols = service.symbols
    if (measured.key !== key || measured.symbols !== symbols) {
      measured.key = key
      measured.symbols = symbols
      measured.rows = {}
    }
    // Service already pairs the quote and newest trade once per stock.
    // Its record keeps its identity until an input changes.
    var prices = service.newestFrom
    var entries = service.entries
    var owed = service.owed
    var failed = service.nightFailed
    var widest = 0
    var gap = content.spacing
    for (var i = 0; i < symbols.length; i++) {
      var s = symbols[i]
      var price = prices[s]
      var cached = measured.rows[s]
      if (!cached || cached.priceFrom !== price) {
        var row = price ? Figures.rowModel(price.quote, 0, service.changeMode, price.newest) : null
        cached = measured.rows[s] = {
          priceFrom: price,
          symbol: symbolMetrics.advanceWidth(s),
          price: row ? figureMetrics.advanceWidth(row.priceText) : 0,
          move: figureMetrics.advanceWidth(row ? Format.lookSigns(row.changeLine, retro) : "…")
        }
      }
      var moveWidth = cached.move
      if (owed[s] || failed[s] || (entries[s] && entries[s].status === "failed")) {
        var fresh = Freshness.freshness(entries[s], price && price.quote, service.now, owed[s], false,
          price && price.newest, failed[s], service.calendars)
        if (Freshness.freshnessWarns(fresh)) moveWidth = price ? moveWidth + figureMetrics.advanceWidth("! ")
          : figureMetrics.advanceWidth(pendingMove(fresh.state))
      }
      var priceWidth = hasPrice && cached.price ? cached.price + gap : 0
      widest = Math.max(widest, cached.symbol + gap + priceWidth + moveWidth)
    }
    var graphic = hasLine ? lineLoader.width : barStyle === "arrow" ? arrow.implicitWidth : 0
    return Math.ceil(widest + (graphic ? graphic + gap : 0))
  }

  WidgetButton {
    id: button
    objectName: "pillButton"
    anchors.fill: parent
    bar: root.bar
    labelVisible: false
    hasVisualContent: true
    fixedWidth: root.vertical ? -1 : root.iconOnly ? Style.bar.iconSlot
      : Math.max(root.widestRow, content.implicitWidth) + Style.space(17)
    // The animal and the room under it for a "!", a pixel to spare each end,
    // and at least an icon slot.
    fixedHeight: root.vertical ? (root.iconOnly ? Math.max(Style.bar.iconSlot, Math.ceil(iconForm.implicitHeight) + 2)
      : root.stackedHeight) : -1
    // Only what the pill can't say, on one line: the icon form's symbol and
    // change, that the stacked form's move counts from the open, or on a
    // listing's first day from its IPO price, the pill's note ("overnight ·
    // Fri −1.42%", "after hours", "as of 23:12"), and what a "!" means. Its
    // first word takes a capital: "Overnight · Fri −1.42%", "After hours" alone.
    // None while the panel is open: the bubble would land on its header.
    readonly property string hoverQuote: root.iconOnly
      ? [root.featuredSymbol || "STONKS", root.hoverPrice, !root.featured && root.warns ? "!" : root.changeText]
        .filter(function(part) { return part !== "" }).join(" ")
      : root.hoverPrice
    readonly property string hoverLine: [hoverQuote, root.openNote, root.listingNote, root.pillNote, root.warningText, root.pinned ? "pinned" : ""]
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
    Row {
      id: content
      scale: button.pressScale || 1
      x: Math.round((parent.width - width) / 2)
      anchors.verticalCenter: parent.verticalCenter
      spacing: Style.space(6)
      visible: !root.vertical || root.iconOnly

      Loader {
        id: lineLoader
        visible: root.hasLine
        active: visible && !root.barHidden
        anchors.verticalCenter: parent.verticalCenter
        width: Style.space(40)
        height: Style.space(12)
        sourceComponent: root.retro ? pillRetroChart : pillSmoothChart
      }

      Component {
        id: pillSmoothChart
        Sparkline {
          geometry: root.lineGeometry
          lineColor: root.dayTrendColor
          baselineColor: Util.alpha(button.foreground, 0.25)
          greyColor: root.dimColor
          lineWidth: 1.5
        }
      }

      // The rows' histogram at pill size, its stems solid: faint ones read as
      // a dotted line here.
      Component {
        id: pillRetroChart
        RetroChart {
          geometry: root.lineGeometry
          upColor: root.dayTrendColor
          downColor: root.dayTrendColor
          baselineColor: Util.alpha(button.foreground, 0.25)
          greyAside: true
          greyColor: root.dimColor
          pixel: 2
          gap: 1
          solid: true
        }
      }

      // Its tilt is the size of today's move: flat at zero, 45° past 5%.
      Text {
        id: arrow
        visible: root.barStyle === "arrow"
        anchors.verticalCenter: parent.verticalCenter
        text: "➜"
        color: root.newestOld ? root.dimColor : root.trendColor
        font.family: button.fontFamily
        font.pixelSize: Style.font.icon
        rotation: root.featured ? -Figures.arrowAngle(root.featured.pct) : 0
        Behavior on rotation { enabled: root.barStyle === "arrow" && !root.vertical && !root.barHidden; NumberAnimation { duration: Motion.duration(Style, 160); easing.type: Easing.Bezier; easing.bezierCurve: Motion.curve(Style) } }
      }

      // The day's animal, the same in both looks, one cell a pixel. Without
      // one, a flat day lies level in the dim of a flat change, and before the
      // first quote the text form's dim "…" waits.
      Item {
        id: iconForm
        visible: root.iconOnly
        anchors.verticalCenter: parent.verticalCenter
        // A side bar is barely wider than the animal, so a "!" goes under it,
        // in room kept whether it shows or not.
        readonly property int warningGap: 2
        readonly property rect warningInk: warningMetrics.tightBoundingRect("!")
        implicitWidth: animal.implicitWidth
        implicitHeight: animal.implicitHeight + (root.vertical ? warningGap + warningInk.height : 0)

        BarAnimal {
          id: animal
          kind: Figures.animalKind(root.featured)
          upColor: root.upColor
          downColor: root.downColor
          cell: Math.max(1, Math.floor(Style.bar.iconCanvas / rows))
        }

        Rectangle {
          visible: !!root.featured && animal.kind === ""
          y: Math.round((animal.height - height) / 2)
          width: animal.width
          height: Cells.RULE_THICKNESS
          color: root.dimColor
        }

        Text {
          visible: !root.featured && !root.warns
          anchors.centerIn: animal
          textFormat: Text.PlainText
          text: "…"
          color: root.dimColor
          font.family: button.fontFamily
          font.pixelSize: button.fontSize
        }

        // Right of the animal on a top or bottom bar, under it on a side bar.
        // A badge on its corner, as Tailscale's icon wears, blurs into the
        // cells at this size.
        Text {
          id: warning
          readonly property bool under: root.vertical && !!root.featured
          visible: root.warns
          x: Math.round(under ? (animal.width - iconForm.warningInk.width) / 2 - iconForm.warningInk.x
            : root.featured ? animal.width + 1 : (animal.width - width) / 2)
          y: Math.round(under ? animal.height + iconForm.warningGap - baselineOffset - iconForm.warningInk.y
            : (animal.height - height) / 2)
          textFormat: Text.PlainText
          text: "!"
          color: button.foreground
          font.family: button.fontFamily
          font.pixelSize: button.fontSize
          font.bold: true
        }
        FontMetrics { id: warningMetrics; font: warning.font }
      }

      Text {
        id: ticker
        visible: !root.iconOnly
        anchors.verticalCenter: parent.verticalCenter
        textFormat: Text.PlainText
        text: root.featuredSymbol || "STONKS"
        color: button.foreground
        font.family: button.fontFamily
        font.pixelSize: button.fontSize
        font.bold: true
      }

      // The text and full forms show the price too. An old night's
      // price and move dim, as on the panel and rows (`Hero.newestOld`).
      Text {
        visible: root.hasPrice && !!root.featured
        anchors.verticalCenter: parent.verticalCenter
        textFormat: Text.PlainText
        text: root.featured ? root.featured.priceText : ""
        color: root.newestOld ? root.dimColor : button.foreground
        font.family: button.fontFamily
        font.pixelSize: button.fontSize
      }

      Row {
        layoutDirection: Qt.RightToLeft
        visible: !root.iconOnly
        anchors.verticalCenter: parent.verticalCenter
        spacing: 0

        Text {
          id: move
          objectName: "pillMove"
          textFormat: Text.PlainText
          text: root.moveText
          // With no price, trouble is in the bar's ink, as the header says it.
          color: root.featured ? (root.newestOld ? root.dimColor : root.trendColor) : root.warns ? button.foreground : root.dimColor
          font.family: button.fontFamily
          font.pixelSize: button.fontSize
        }

        // Trouble stays in the bar's ink in every pill style, never the move's.
        Text {
          objectName: "pillWarning"
          visible: !!root.featured && root.warns
          textFormat: Text.PlainText
          text: "! "
          color: button.foreground
          font.family: button.fontFamily
          font.pixelSize: button.fontSize
        }
      }
    }

    // As Omarchy's clock draws a vertical bar: a line to an icon slot, 90% at
    // four characters.
    Column {
      scale: button.pressScale || 1
      visible: root.vertical && !root.iconOnly
      anchors.centerIn: parent

      Repeater {
        model: root.vertical && !root.iconOnly ? root.stackedLines : []

        OpticalGlyph {
          required property var modelData
          width: button.width
          height: modelData.warning ? root.stackedWarningHeight : Style.bar.iconSlot
          text: modelData.move ? Format.lookSigns(modelData.text, root.retro) : modelData.text
          fontFamily: button.fontFamily
          fontSize: modelData.text.length > 3 ? button.fontSize * 0.9 : button.fontSize
          color: !modelData.move ? button.foreground : root.newestOld ? root.dimColor : root.stackedMove.sign > 0 ? root.upColor
            : root.stackedMove.sign < 0 ? root.downColor : root.dimColor
        }
      }
    }
  }
}
