import QtQuick
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "plugin" as Stonks

// Every key the README's table lists, and Omarchy's panel keys it names
// after it, acts: pressed with real Qt keys through the real panel
// (Panel.qml, its card in CardWindow.qml) and the real window (App.qml), it
// changes what it should and nothing else. A key a handler lost, or one
// renamed in the README but not in the handlers, fails here. HOME and curl
// are scratch fixtures.
Harness {
  id: harness
  marker: "KEYS DONE"

  // Tab's requests to the bar for its next panel.
  property int tabs: 0
  property int tabDirection: 0
  property bool panelRepeatBlocked: false

  // The texts an item draws, in order, those with `name` only when given.
  function texts(item, name) {
    var out = []
    var walk = function(node) {
      if (!node) return
      if (node.visible === false) return
      if (node.text !== undefined && (!name || node.objectName === name)) out.push(String(node.text))
      for (var i = 0; i < node.children.length; i++) walk(node.children[i])
    }
    walk(item)
    return out
  }

  readonly property string readmePath: String(Qt.resolvedUrl("README.md")).replace(/^file:\/\//, "")
  readonly property string manifestPath: String(Qt.resolvedUrl("plugin/manifest.json")).replace(/^file:\/\//, "")

  // The keys a label names: "Delete or Backspace" as the two, and "Page Up"
  // as one.
  function tokens(label) {
    return label.replace(/`/g, "").replace(/Page (Up|Down)/g, "Page$1").split(/\s+/).filter(function(t) { return t !== "" && t !== "or" })
  }

  // The keys the README's table lists. Null with no table.
  function readmeKeys() {
    var lines = readFile(readmePath).split("\n")
    var start = lines.indexOf("| Key | Does |")
    if (start < 0) return null
    var keys = []
    for (var i = start + 2; i < lines.length && lines[i].charAt(0) === "|"; i++) keys = keys.concat(tokens(lines[i].split("|")[1].trim()))
    return keys
  }

  // What Omarchy's panel keys mean in every widget's panel on the bar,
  // Stonks' among them, as one of the listed keys (Ui/PanelKeyCatcher.qml).
  readonly property var omarchy: ({ "j": "↓", "k": "↑", "h": "←", "l": "→", "Space": "⏎", "x": "Delete", "Shift+X": "Delete" })
  // Omarchy's panel keys Stonks answers as itself, on each surface: the
  // window has no bar to step through.
  function omarchyOwn(surface) {
    return surface === "popup" ? ["Tab", "Shift+Tab"] : []
  }

  // The stand-in curl's flags (bin/curl): a file there turns a fault on.
  Process { id: flag }

  // What the stand-in commands were given (bin/curl, bin/wl-paste). Every
  // row asked for again goes as one spark request.
  function logged(name) {
    return readFile(Quickshell.env("STONKS_FAKE_STATE") + "/" + name).split("\n").filter(function(line) { return line !== "" })
  }
  function sparks() { return harness.mockHttp.requests.filter(function(line) { return line.indexOf("spark ") === 0 }).length }

  // The wall's clock, and as far ahead of it as a step has set: prices this
  // fresh are asked for again only ten seconds on.
  property int ahead: 0
  Stonks.Service { id: service; pluginId: "grvc.stonks"; wallClock: function() { return Math.floor(Date.now() / 1000) + harness.ahead } }
  Stonks.Updates { id: updates; pluginId: "grvc.stonks" }
  // The camera hands its shots to the stand-ins on PATH (bin/).
  Stonks.Camera { id: camera }
  QtObject {
    id: shellApi
    property string openedWith: ""
    function open(payload) { openedWith = payload }
    function serviceFor(id) { return { service: service, updates: updates, camera: camera, windowHost: shellApi } }
    function updateEntryInline(id, settings) { return true }
  }
  // The pill the panel opened from.
  Stonks.BarWidget { id: pill; bar: api; moduleName: "grvc.stonks"; settings: ({ id: "grvc.stonks", barStyle: "sparkline" }) }
  PluginBarApi {
    id: api
    pluginId: "grvc.stonks"
    moduleName: "grvc.stonks"
    shell: shellApi
    foreground: Commons.Color.foreground
    fontFamily: Style.font.family
    _switchPanelFrom: function(owner, direction) { harness.tabs++; harness.tabDirection = direction; return true }
  }
  Stonks.Panel { id: panel; bar: api; settings: ({}); hostWidget: pill }
  Stonks.App { id: app; service: service; updates: updates; camera: camera }

  // Each surface's body is built as it first opens: read it as it is now.
  // The panel's keys go to the item that reads letters before the shell's
  // catcher.
  readonly property var popup: ({
    name: "popup",
    get body() { return panel.body },
    focusKeys: function() { panel.refocusKeys() },
    open: function() { panel.open() }
  })
  readonly property var window: ({
    name: "window",
    get body() { return app.body },
    focusKeys: function() { harness.find(app.floatingWindow.contentItem, "keyCatcher").forceActiveFocus() },
    open: function() { app.open("{}") }
  })

  Steps {
    name: "Keys"
    when: service.ready

    function quiet() {
      tryVerify(function() { return service.arriving.length === 0 && service.feeds.quotes.firstRun.length + service.feeds.quotes.refreshRun.length === 0 }, 8000)
    }

    // Everything a key can change.
    function state(b) {
      return { featured: service.featuredSymbol, pinned: service.pinned, range: service.range,
        order: service.order, reversed: service.reversed, list: service.listName,
        symbols: service.symbols.join(","), retro: service.retro, mode: service.changeMode,
        cursor: b.watchlist.cursorRow, scrub: b.scrubT, replay: b.motion.replayRunning,
        adding: b.adding, menu: b.listMenuOpen, orderMenu: b.orderMenuOpen, more: b.moreOpen, managing: b.managingLists, listsSymbol: b.listsSymbol,
        help: b.showingHelp, open: b.surfaceOpen, refreshes: harness.sparks(), tabs: harness.tabs, direction: harness.tabDirection,
        rowMenu: b.rowMenu ? b.rowMenu.symbol : "" }
    }

    // Every key starts from here: the surface open on All, manual order, the
    // day, nothing open over the rows, the last of the rows featured
    // with its chart on screen, and the cursor on the second.
    function base(s) {
      if (!s.body || !s.body.surfaceOpen) s.open()
      var b = s.body
      b.undoRemoval()
      if (service.pinned) service.persist({ pinned: "" })
      b.closeViews()
      b.endScrub()
      if (service.listName !== "") service.switchList("")
      if (service.order !== "manual") service.setOrder("manual")
      if (service.range !== "1D") service.setRange("1D")
      var rows = b.watchlist.displayedSymbols
      service.feature(rows[rows.length - 1])
      // As a person waits for the chart before moving along it: a row's day
      // can wait on Robinhood's prints for it.
      tryVerify(function() { return !b.chartLoading }, 5000)
      // The second row in sight: an open brings the featured last row into
      // sight, and a cursor of your own is one in sight.
      b.watchlist.takeOver()
      b.watchlist.contentY = 0
      b.watchlist.cursorSymbol = rows[1]
      tryVerify(function() { return b.watchlist.cursorRow === rows[1] }, 1000)
      s.focusKeys()
      // The panel refocuses on the next turn of the event loop.
      wait(0)
    }

    // What a key needs to have something to do, past the base.
    readonly property var setups: ({
      "→": function(s) { s.body.nudgeScrub(-2) },
      "Ctrl+Z": function(s) { s.body.removeFrom(s.body.watchlist.cursorRow, true) },
      // A row held only by All, which these keys remove directly.
      "Delete": function(s) { s.body.watchlist.cursorSymbol = "LONG1" },
      "Backspace": function(s) { s.body.watchlist.cursorSymbol = "LONG1" },
      // The day is the first range.
      "[": function(s) { service.setRange("1W") },
      // Past the ten seconds in which prices just answered aren't asked again.
      "r": function(s) { harness.ahead += 11 }
    })

    // One key, as a person presses it; false for a key it can't name. A
    // shifted letter carries its capital as its text, as a keyboard sends it.
    function press(token) {
      var named = { "↑": Qt.Key_Up, "↓": Qt.Key_Down, "←": Qt.Key_Left, "→": Qt.Key_Right, "⏎": Qt.Key_Return,
        "Space": Qt.Key_Space, "Delete": Qt.Key_Delete, "Backspace": Qt.Key_Backspace, "Tab": Qt.Key_Tab,
        "Esc": Qt.Key_Escape, "PageUp": Qt.Key_PageUp, "PageDown": Qt.Key_PageDown, "Home": Qt.Key_Home, "End": Qt.Key_End }
      var held = /^(Shift|Ctrl)\+(.+)$/.exec(token)
      var modifier = held ? (held[1] === "Shift" ? Qt.ShiftModifier : Qt.ControlModifier) : Qt.NoModifier
      var key = held ? held[2] : token
      if (token === "Shift+Tab") keyClick(Qt.Key_Backtab, Qt.ShiftModifier)
      else if (named[key] !== undefined) keyClick(named[key], modifier)
      else if (/^[A-Z]$/.test(key) && held) keyClick(held[1] === "Shift" ? key : Qt["Key_" + key], modifier)
      else if (key.length === 1 && !held) keyClick(key)
      else return false
      return true
    }

    // Expected effects are independent of the handlers and of README prose.
    // A documented key without a case fails; changing some unrelated state
    // cannot satisfy the expected target or excuse another settings change.
    // `pressed` acts as the listed key `meaning`, itself when not given.
    // Returns "" when it does, else the key and what went wrong.
    function acts(s, pressed, meaning) {
      var token = meaning || pressed
      base(s)
      if (setups[token]) setups[token](s)
      var b = s.body
      var rows = b.watchlist.displayedSymbols.slice()
      var selected = b.watchlist.cursorRow
      var before = state(b)
      var changed = [], effect = null
      if (token === "p") {
        changed = ["pinned"]
        effect = function() { return service.pinned === (before.pinned === selected ? "" : selected) }
      } else if (token === "⏎") {
        changed = ["featured", "cursor"]
        effect = function() { return service.featuredSymbol === selected && b.watchlist.cursorRow === selected }
      } else if (token === "↑" || token === "↓") {
        changed = ["cursor"]
        var cursor = rows[rows.indexOf(selected) + (token === "↑" ? -1 : 1)]
        effect = function() { return b.watchlist.cursorRow === cursor }
      } else if (token === "PageUp" || token === "PageDown" || token === "Home" || token === "End") {
        changed = ["cursor"]
        var pagedTo = rows[paged(b.watchlist, rows.length, rows.indexOf(selected), token)]
        effect = function() { return b.watchlist.cursorRow === pagedTo }
      } else if (token === "←" || token === "→") {
        changed = ["scrub"]
        var nextTime = (b.scrubT || b.motion.scrubEnd) + (token === "→" ? 300 : -300)
        effect = function() { return b.scrubT === nextTime }
      } else if (token === "[" || token === "]") {
        changed = ["range"]
        effect = function() { return service.range === (token === "[" ? "1D" : "1W") }
      } else if (token === "a" || token === "/") { changed = ["adding"]; effect = function() { return b.adding && b.search.active } }
      else if (token === "Delete" || token === "Backspace") {
        changed = ["symbols", "cursor"]
        effect = function() { return service.symbols.join(",") === rows.filter(function(r) { return r !== selected }).join(",") }
      } else if (token === "Ctrl+Z") {
        changed = ["symbols", "cursor"]
        var removed = b.removal.symbol
        effect = function() { return service.symbols.indexOf(removed) >= 0 && service.symbols.length === rows.length + 1 }
      } else if (token === "Ctrl+↑" || token === "Ctrl+↓") {
        changed = ["symbols"]
        var reordered = rows.slice(), at = rows.indexOf(selected), to = at + (token === "Ctrl+↓" ? 1 : -1)
        reordered.splice(at, 1); reordered.splice(to, 0, selected)
        effect = function() { return service.symbols.join(",") === reordered.join(",") && b.watchlist.cursorRow === selected }
      } else if (token === "m") {
        changed = ["more"]
        effect = function() { return b.moreOpen }
      } else if (token === "o") {
        changed = ["orderMenu"]
        effect = function() { return b.orderMenuOpen }
      } else if (token === "u") {
        changed = ["mode"]
        effect = function() { return service.changeMode === (before.mode === "pct" ? "abs" : "pct") }
      } else if (token === "w") { changed = ["menu"]; effect = function() { return b.listMenuOpen } }
      else if (token === "s") {
        changed = ["retro"]
        effect = function() { return service.retro === !before.retro }
      } else if (token === "r") { changed = ["refreshes"]; effect = function() { return harness.sparks() === before.refreshes + 1 } }
      else if (token === "Tab" || token === "Shift+Tab") {
        changed = ["tabs", "direction"]
        effect = function() { return harness.tabs === before.tabs + 1 && harness.tabDirection === (token === "Tab" ? 1 : -1) }
      } else if (token === "?") { changed = ["help"]; effect = function() { return b.showingHelp } }
      else if (token === "Esc") { changed = ["open"]; effect = function() { return !b.surfaceOpen } }
      if (!effect || !press(pressed)) return token + " (no case)"
      // What the key asked lands before anything is judged, so a refresh
      // slow to answer counts for its own key, not for the next.
      quiet()
      var after = null
      var drifted = function() { return Object.keys(before).filter(function(k) { return changed.indexOf(k) < 0 && before[k] !== after[k] }) }
      if (within(1500, function() { after = state(b); return effect() && drifted().length === 0 })) return ""
      return token + " (" + (effect() ? "" : "no effect; ") + drifted().map(function(k) { return k + " " + before[k] + "→" + after[k] }).join(", ") + ")"
    }

    function escapeOrder(s) {
      base(s)
      s.body.nudgeScrub(-2)
      var scrub = s.body.scrubT
      press("?")
      press("Esc")
      harness.check(s.name + " Esc closes the sheet before the scrub", !s.body.showingHelp && s.body.scrubT === scrub && s.body.surfaceOpen)
      press("Esc")
      harness.check(s.name + " Esc ends the scrub before the surface", !s.body.scrubT && s.body.surfaceOpen)
      press("Esc")
      harness.check(s.name + " Esc then closes the surface", !s.body.surfaceOpen)
    }

    function walk(s) {
      var listed = harness.readmeKeys()
      var dead = (listed || []).concat(harness.omarchyOwn(s.name)).map(function(t) { return acts(s, t) }).filter(function(d) { return d !== "" })
      harness.check("in the " + s.name + ", every README key and Omarchy's Esc and Ctrl+↑ ↓" + (s.name === "popup" ? ", Tab and Shift+Tab" : "")
        + " do their documented action (" + (listed || []).length + " README keys)",
        listed !== null && dead.length === 0, listed === null ? "no key table in the README" : "wrong: " + dead.join(" "))
      base(s)
      press("m")
      wait(0)
      if (s.name === "popup") {
        press("⏎")
        harness.check("More opens a window from the panel and closes itself",
          !s.body.moreOpen && shellApi.openedWith === "{}", shellApi.openedWith)
        wait(0)
        press("m")
        wait(0)
        press("↓")
      }
      var oldSounds = service.soundsOn
      press("Space")
      var sounded = within(1500, function() { return service.soundsOn !== oldSounds && s.body.moreOpen })
      press("Space")
      press("j")
      if (s.name === "popup") {
        press("⏎")
        wait(0)
        var more = harness.find(s.body, "moreMenu")
        var previews = harness.find(s.body, "barLookMenu")
        harness.check("In the bar drills in inside More on the right half of the panel",
          previews && more && previews.width === more.width
            && more.mapToItem(s.body, 0, 0).x >= s.body.width - more.width - s.body.margins - 1)
        press("j")
        press("Space")
        harness.check("the bar flyout saves a choice and returns to More",
          within(1500, function() { return pill.barStyle === "full" && s.body.moreOpen }), pill.barStyle)
        press("↓")
      }
      press("⏎")
      harness.check(s.name + " More toggles sounds in place and opens shortcuts",
        sounded && service.soundsOn === oldSounds && s.body.showingHelp && !s.body.moreOpen, service.soundsOn)
      base(s)
      press("o")
      tryVerify(function() { return s.body.orderMenuOpen }, 1500)
      wait(0)
      press("j")
      press("j")
      press("Space")
      var low = within(1000, function() { return !s.body.orderMenuOpen && service.order === "pct" && service.reversed })
      wait(0)
      press("o")
      wait(0)
      press("↓")
      press("⏎")
      var alphabetical = within(1000, function() { return service.order === "symbol" && !service.reversed })
      wait(0)
      press("o")
      wait(0)
      press("k")
      press("Esc")
      var cancelled = !s.body.orderMenuOpen && service.order === "symbol" && !service.reversed
      wait(0)
      press("o")
      wait(0)
      press("o")
      harness.check(s.name + " Sort accepts both key sets and dismisses without sorting",
        low && alphabetical && cancelled && !s.body.orderMenuOpen, [low, alphabetical, cancelled, service.order].join(" "))
      base(s)
      s.body.watchlist.cursorSymbol = "LONG1"
      press("p")
      press("Delete")
      var cleared = service.pinned === "" && service.symbols.indexOf("LONG1") < 0
      press("Ctrl+Z")
      var restored = within(1500, function() { return service.pinned === "LONG1" && pill.featuredSymbol === "LONG1" })
      var tip = harness.find(pill, "pillButton")
      var pinSaid = /(^Pinned| · pinned)$/.test(tip.tooltipText)
      s.body.watchlist.cursorSymbol = "LONG1"
      press("p")
      harness.check(s.name + " Delete and undo restore the pin, p releases it", cleared && restored && service.pinned === ""
        && pill.featuredSymbol === service.featuredSymbol && pinSaid && !/pinned/i.test(tip.tooltipText), tip.tooltipText)
      // Ctrl moves a row; Shift, which moved it once, moves the selection alone.
      base(s)
      var order = service.symbols.join(","), cursor = s.body.watchlist.cursorRow
      press("Shift+↓")
      harness.check("in the " + s.name + ", Shift with an arrow moves the selection and leaves the rows in their order",
        within(1500, function() { return s.body.watchlist.cursorRow !== cursor }) && service.symbols.join(",") === order,
        s.body.watchlist.cursorRow + " | " + service.symbols.join(","))
      // A bigger text size keeps keys on the row you chose: the last whole
      // row in sight, which the bigger rows would push out, comes back into
      // sight.
      base(s)
      var list = s.body.watchlist
      var last = list.displayedSymbols[Math.floor((list.contentY + list.sightHeight + 0.5) / list.rowPitch) - 1]
      list.cursorSymbol = last
      var size = Style.fontBaseSize
      var rows = []
      var heard = function() { rows.push(list.cursorRow) }
      list.cursorRowChanged.connect(heard)
      Style.fontBaseSize = size * 2
      var shown = within(1500, function() { return list.wholeInSight(list.displayedSymbols.indexOf(last), list.contentY) })
      list.cursorRowChanged.disconnect(heard)
      Style.fontBaseSize = size
      harness.check("in the " + s.name + ", a bigger text size keeps keys on the row you chose, in sight, at every moment",
        shown && rows.every(function(r) { return r === last }), rows.join(" ") + " | " + last)
      // The sheet hides the rows: a key that removes one only closes it.
      var removers = ["Delete", "Backspace"].concat(s.name === "popup" ? ["x"] : [])
      var removing = removers.filter(function(token) {
        base(s)
        s.body.watchlist.cursorSymbol = "LONG1"
        var held = service.symbols.join(",")
        press("?")
        if (!within(1500, function() { return s.body.showingHelp })) return true
        press(token)
        var closed = within(1500, function() { return !s.body.showingHelp })
        // Time for a removal that must not come.
        var removed = within(300, function() { return service.symbols.join(",") !== held })
        return !closed || removed
      })
      harness.check("in the " + s.name + ", with the ? sheet open, " + removers.join(", ") + " close it and remove no row",
        removing.length === 0, "wrong: " + removing.join(" "))
      // Holding Delete, Backspace, x or X removes one row per press; repeated
      // events from holding the key down remove nothing further.
      var repeatTarget = s.name === "popup" ? harness.find(s.body.parent.parent, "bodyKeys")
        : harness.find(app.floatingWindow.contentItem, "keyCatcher")
      var repeatRemovers = ["Delete", "Backspace"].concat(s.name === "popup" ? ["x", "Shift+X"] : [])
      var repeatSpec = {
        "Delete": { key: Qt.Key_Delete, text: "", modifiers: Qt.NoModifier },
        "Backspace": { key: Qt.Key_Backspace, text: "", modifiers: Qt.NoModifier },
        "x": { key: Qt.Key_X, text: "x", modifiers: Qt.NoModifier },
        "Shift+X": { key: Qt.Key_X, text: "X", modifiers: Qt.ShiftModifier }
      }
      var repeatWrong = repeatRemovers.filter(function(token) {
        base(s)
        s.body.watchlist.cursorSymbol = "LONG1"
        var beforeCount = service.symbols.length
        press(token)
        if (!within(1500, function() { return service.symbols.length === beforeCount - 1 })) return true
        var spec = repeatSpec[token]
        var acceptedAll = true
        for (var r = 0; r < 3; r++) {
          var ev = { key: spec.key, text: spec.text, modifiers: spec.modifiers, isAutoRepeat: true }
          var handled = s.name === "popup" && typeof repeatTarget.pressKey === "function"
            ? repeatTarget.pressKey(ev) : s.body.pressKey(ev)
          if (!handled) acceptedAll = false
        }
        var extraRemoved = within(250, function() { return service.symbols.length !== beforeCount - 1 })
        press("Ctrl+Z")
        within(1500, function() { return service.symbols.length === beforeCount })
        return !acceptedAll || extraRemoved
      })
      harness.check("in the " + s.name + ", holding " + repeatRemovers.join(", ") + " removes one row per press and ignores auto-repeat",
        !!repeatTarget && repeatWrong.length === 0, "wrong: " + repeatWrong.join(" "))
      escapeOrder(s)
    }

    // Where a page key takes the cursor from `from`, among `count` rows: a
    // screenful, the rows the view holds whole less one, so the row it
    // leaves stays in sight; or the first or last row.
    function paged(list, count, from, token) {
      var screenful = Math.max(1, Math.floor((list.sightHeight + list.rowGap) / list.rowPitch) - 1)
      var to = token === "Home" ? 0 : token === "End" ? count - 1 : from + (token === "PageUp" ? -screenful : screenful)
      return Math.max(0, Math.min(count - 1, to))
    }

    // PgUp, PgDn, Home and End at the top, in the middle and at the end of
    // rows longer than two screens: the cursor lands where `paged` says,
    // whole in sight, with the row it left still in sight. In a list of one
    // row and an empty one, they change nothing. The rows it adds, and the
    // lists, go again after.
    function paging(s) {
      var keys = ["PageUp", "PageDown", "Home", "End"]
      base(s)
      var kept = service.fileSettings
      var b = s.body, list = b.watchlist
      // A screen's worth at a time, as a list opened with them would hold
      // them: one at a time, each add asks Robinhood on its own. A window
      // grows with its rows, so it tops up until they pass two of its
      // screens.
      var n = 100
      for (var round = 0; round < 4 && list.displayedSymbols.length * list.rowPitch <= 2 * list.sightHeight + list.rowPitch; round++) {
        var extra = []
        while ((list.displayedSymbols.length + extra.length) * list.rowPitch <= 2 * list.sightHeight + list.rowPitch) extra.push("LONG" + n++)
        var wanted = list.displayedSymbols.length + extra.length
        service.persist({ symbols: service.fileSettings.symbols.concat(extra) })
        within(3000, function() { return list.displayedSymbols.length === wanted })
        quiet()
      }
      base(s)
      var rows = list.displayedSymbols.slice()
      var seen = function(i) { return i * list.rowPitch < list.contentY + list.sightHeight && i * list.rowPitch + list.rowHeight > list.contentY }
      var wrong = []
      ;[0, Math.floor(rows.length / 2), rows.length - 1].forEach(function(from) {
        keys.forEach(function(key) {
          list.select(rows[from])
          within(1500, function() { return !list.settling })
          var to = paged(list, rows.length, from, key)
          press(key)
          var landed = within(1500, function() {
            return list.cursorRow === rows[to] && !list.settling && list.wholeInSight(to, list.contentY) && (key.indexOf("Page") < 0 || seen(from))
          })
          if (!landed) wrong.push(key + " from " + from + " gave " + list.displayedSymbols.indexOf(list.cursorRow) + ", wanted " + to)
        })
      })
      harness.check("in the " + s.name + ", PgUp, PgDn, Home and End at the top, middle and end of rows longer than two screens move the cursor a screenful or to the end, in sight",
        rows.length * list.rowPitch > 2 * list.sightHeight && wrong.length === 0, rows.length + " rows | " + wrong.join(" | "))

      // Enter shows the row PgDn moved to, the selected row's fill slides
      // there, and it stays on that row as PgUp scrolls the rows back. PgDn
      // pages until the rows have scrolled.
      list.select(rows[0])
      within(1500, function() { return !list.settling })
      for (var page = 0; page < 3 && list.contentY === 0; page++) {
        press("PageDown")
        within(1500, function() { return !list.settling })
      }
      var picked = list.cursorRow
      press("⏎")
      var fill = harness.find(b, "rowHighlight")
      var onPicked = function() {
        var shown = list.rowItem(picked)
        return b.featuredSymbol === picked && !list.settling && !!fill && fill.visible && Math.abs(fill.y - shown.y) < 0.5
      }
      var there = within(1500, onPicked)
      var top = list.contentY
      for (page = 0; page < 3 && list.contentY === top; page++) {
        press("PageUp")
        within(1500, function() { return !list.settling })
      }
      var stays = list.contentY < top && within(1500, onPicked)
      harness.check("in the " + s.name + ", Enter after PgDn slides the selected row's fill to that row, and it stays on it as PgUp scrolls the rows",
        top > 0 && there && stays, [picked, top, there, stays].join(" "))

      // A list of one row, then an empty one.
      service.createList("Single", rows[0])
      service.createList("Empty")
      var still = ["Single", "Empty"].filter(function(name) {
        service.switchList(name)
        quiet()
        var before = JSON.stringify(state(b))
        keys.forEach(function(key) { press(key) })
        quiet()
        return within(1000, function() { return JSON.stringify(state(b)) !== before }) || list.displayedSymbols.length !== (name === "Single" ? 1 : 0)
      })
      service.persist(kept)
      quiet()
      harness.check("in the " + s.name + ", PgUp, PgDn, Home and End in a list of one row and an empty one change nothing",
        still.length === 0, "changed: " + still.join(" "))
    }

    // In Manage lists, longer than its view, the same four keys move the
    // selected list as in the rows; with only All, they change nothing.
    function managePaging(s) {
      base(s)
      var b = s.body
      var names = []
      for (var n = 1; n <= 48; n++) names.push("Page" + n)
      names.forEach(function(name) { service.createList(name) })
      service.switchList("")
      quiet()
      s.focusKeys()
      b.openManageLists()
      var manage = harness.find(b, "manageLists")
      var count = names.length + 1, pitch = manage.itemHeight
      var opened = within(1500, function() { return b.managingLists && manage.choices.length === count })
      var screenful = Math.max(1, Math.floor(manage.reorder.sight / pitch) - 1)
      var whole = function(i) { return i * pitch >= manage.reorder.contentY - 0.5 && (i + 1) * pitch <= manage.reorder.contentY + manage.reorder.sight + 0.5 }
      var wrong = []
      ;[0, Math.floor(count / 2), count - 1].forEach(function(from) {
        ["PageUp", "PageDown", "Home", "End"].forEach(function(key) {
          manage.cursor = from
          manage.showCursor()
          var to = key === "Home" ? 0 : key === "End" ? count - 1 : Math.max(0, Math.min(count - 1, from + (key === "PageUp" ? -screenful : screenful)))
          press(key)
          if (!within(1000, function() { return manage.cursor === to && whole(to) && (key.indexOf("Page") < 0 || whole(from) || to === from) }))
            wrong.push(key + " from " + from + " gave " + manage.cursor + ", wanted " + to)
        })
      })
      press("Esc")
      within(1500, function() { return !b.managingLists })
      names.forEach(function(name) { service.deleteList(name) })
      service.switchList("")
      quiet()
      // Only All: one row.
      s.focusKeys()
      b.openManageLists()
      var alone = within(1500, function() { return b.managingLists && manage.choices.length === 1 })
      ;["PageUp", "PageDown", "Home", "End"].forEach(function(key) { press(key) })
      var kept = alone && !within(500, function() { return manage.cursor !== 0 || !b.managingLists })
      press("Esc")
      harness.check("in Manage lists, longer than its view, PgUp, PgDn, Home and End move the selected list a screenful or to the end, in sight; with only All, nothing",
        opened && manage.reorder.sight < count * pitch / 2 && wrong.length === 0 && kept,
        [opened, manage.reorder.sight, count * pitch, kept].concat(wrong).join(" | "))
    }

    // What a person does with stocks and lists, by keys alone: no step moves
    // the pointer, and each is judged by what the lists then hold.
    function flows(s) {
      base(s)
      var b = s.body
      var type = function(words) { words.split("").forEach(function(c) { keyClick(c) }) }
      var typing = function(name) { return within(1500, function() { var field = harness.find(b, name); return !!field && field.activeFocus }) }

      // Enter waits for Yahoo's answer and takes its first.
      press("a")
      var searching = typing("searchField")
      type("shop")
      press("⏎")
      var added = within(5000, function() { return service.symbols.indexOf("SHOP") >= 0 && !b.adding })
      harness.check("by keys alone, a, the words and Enter add the stock Yahoo finds",
        searching && added, searching + " " + service.symbols.join(",") + " adding " + b.adding)

      // With words typed in search since, Delete and Ctrl+Z still take the
      // row and put it back: the field's own undo is only the field's.
      var row = b.watchlist.cursorRow
      press("Delete")
      var gone = within(2000, function() { return service.symbols.indexOf(row) < 0 })
      press("Ctrl+Z")
      var back = within(2000, function() { return service.symbols.indexOf(row) >= 0 })
      harness.check("by keys alone, after words typed in search, Delete takes a row and Ctrl+Z puts it back",
        !!row && gone && back, [row, gone, back, service.symbols.join(",")].join(" | "))

      press("a")
      var undoneSearch = typing("searchField") ? undoSteps(harness.find(b, "searchField")) : "search took no keys"
      press("Esc")
      harness.check("in search, a paste is an undo step of its own, and undo brings back a cut or a selection pasted over, selected",
        undoneSearch === undoWanted && !b.adding, undoneSearch + " | adding " + b.adding)

      // Asked for a stock it lists while search previews another, as
      // `omarchy-shell grvc.stonks openWindow '{"symbol":...}'` asks, the
      // window shows that stock, and search closes.
      press("a")
      var previewTyped = typing("searchField")
      type("shop")
      var previewing = within(5000, function() { return b.previewing })
      var asked = service.symbols.filter(function(sym) { return sym !== service.featuredSymbol && sym !== b.previewSymbol })[0]
      app.open(JSON.stringify({ symbol: asked }))
      var askedShown = within(2000, function() { return !b.adding && !b.previewing && service.featuredSymbol === asked })
      harness.check("the window asked for a stock it lists while search previews another shows that stock, and search closes",
        previewTyped && previewing && askedShown, [previewTyped, previewing, asked, service.featuredSymbol, b.adding, b.previewSymbol].join(" | "))

      // Yahoo's search down: the words say so beside RETRY, and Enter asks
      // again, once. Words that name none of the list's own, which Enter
      // would take at once.
      var fault = function(on) {
        var file = Quickshell.env("STONKS_FAKE_STATE") + "/SEARCH.down"
        flag.command = on ? ["touch", file] : ["rm", "-f", file]
        flag.running = true
        tryVerify(function() { return !flag.running }, 2000)
      }
      quiet()
      fault(true)
      press("a")
      typing("searchField")
      type("zzz")
      var retry = function() { var r = harness.find(b, "searchRetry"); return !!r && r.visible }
      var failed = within(5000, retry)
      var said = harness.texts(harness.find(b, "symbolSearch"), "searchMessage").join("")
      fault(false)
      var askedBefore = harness.calls("SEARCH.asked")
      press("⏎")
      var back = within(5000, function() { return !retry() && harness.findAll(b, "searchResult").length > 1 })
      harness.check("with Yahoo's search down the words say so beside RETRY, and Enter asks again, once, and its results come",
        failed && said !== "" && back && harness.calls("SEARCH.asked") === askedBefore + 1, [failed, said, back, harness.calls("SEARCH.asked") - askedBefore].join(" | "))
      press("Esc")

      // Words naming one of the list's own while Yahoo's search is down: ↓
      // past it reaches RETRY, Enter there asks again, once, and ↑ comes back.
      quiet()
      fault(true)
      press("a")
      typing("searchField")
      type("shop")
      var ownFailed = within(5000, retry)
      press("↓")
      var lit = harness.find(b, "searchRetry").enterTakes
      press("↑")
      var backUp = !harness.find(b, "searchRetry").enterTakes && b.search.chosenSymbol === "SHOP"
      press("↓")
      fault(false)
      var askedOwn = harness.calls("SEARCH.asked")
      press("⏎")
      var ownBack = within(5000, function() { return !retry() && harness.findAll(b, "searchResult").length > 1 })
      harness.check("with the list's own found and Yahoo's search down, ↓ past them lights RETRY, ↑ comes back, and Enter there asks again, once",
        ownFailed && lit && backUp && ownBack && b.search.active && harness.calls("SEARCH.asked") === askedOwn + 1,
        [ownFailed, lit, backUp, ownBack, b.search.active, harness.calls("SEARCH.asked") - askedOwn].join(" | "))
      press("Esc")

      // Words Yahoo has answered since search opened answer again at once,
      // as after a Backspace, and nothing is asked. Words it failed are
      // asked again, and so is every word once search is opened afresh. The
      // word here is one every JavaScript object has, asked like any other.
      var shows = function(words) {
        return within(5000, function() { return b.search.resultsQuery === words && !retry() && harness.findAll(b, "searchResult").length > 1 })
      }
      quiet()
      fault(true)
      press("a")
      typing("searchField")
      type("constructor")
      var failedFirst = within(5000, retry)
      fault(false)
      press("Backspace")
      var shorter = shows("constructo")
      type("r")
      var askedAgain = shows("constructor")
      var askedSoFar = harness.calls("SEARCH.asked")
      press("Backspace")
      var atOnce = shows("constructo")
      // Time for a lookup that must not go: the typing pause and more.
      wait(600)
      var unasked = harness.calls("SEARCH.asked") === askedSoFar
      press("Esc")
      press("a")
      typing("searchField")
      type("constructor")
      var afresh = within(5000, function() { return harness.calls("SEARCH.asked") === askedSoFar + 1 })
      press("Esc")
      harness.check("words looked up since search opened answer again at once and ask nothing; failed, or opened afresh, they are asked",
        failedFirst && shorter && askedAgain && atOnce && unasked && afresh,
        [failedFirst, shorter, askedAgain, atOnce, unasked, afresh, harness.calls("SEARCH.asked") - askedSoFar].join(" "))

      // w, down to New list, Enter, a name, Enter: the list is made and
      // shown, with search open to fill it. With Yahoo's search down, a
      // stock All holds is offered at once, and Enter adds it; search stays
      // open, its field empty, for the next, and Esc ends it.
      quiet()
      press("w")
      var listFieldLazy = within(1500, function() { return b.listMenuOpen }) && !harness.find(b, "listNameField")
      press("↓")
      press("⏎")
      var naming = typing("listNameField")
      type("tech")
      press("⏎")
      var made = within(2000, function() { return service.listName === "tech" && b.adding })
      fault(true)
      type("shop")
      var offered = within(2000, function() { return b.search.chosenSymbol === "SHOP" })
      press("⏎")
      var kept = within(5000, function() { return service.symbols.join(",") === "SHOP" && b.adding && b.search.searchText === "" })
      var second = service.allSymbols.filter(function(s) { return s !== "SHOP" && /^[A-Z]+\d*$/.test(s) })[0]
      type(second.toLowerCase())
      var offeredNext = within(2000, function() { return b.search.chosenSymbol === second })
      press("⏎")
      var filled = within(5000, function() { return service.symbols.join(",") === "SHOP," + second && b.adding })
      fault(false)
      press("Esc")
      var done = within(2000, function() { return !b.adding })
      harness.check("by keys alone, w makes a list (with lazy Field loading on edit), its search finds stocks All holds with Yahoo's search down, Enter adds each with search kept open, and Esc ends it",
        listFieldLazy && naming && made && offered && kept && offeredNext && filled && done,
        [listFieldLazy, naming, made, offered, kept, offeredNext, filled, done, service.listName, service.symbols.join(",")].join(" "))

      // w, down past the lists and New list to Manage lists, Enter; Delete
      // asks, Enter deletes, and All keeps the stock.
      quiet()
      press("w")
      press("↓")
      press("↓")
      press("⏎")
      var managing = within(1500, function() { return b.managingLists })
      var renameFieldLazy = managing && !harness.find(b, "renameField")
      // Enter renames the list; Esc leaves its name as it was.
      press("⏎")
      var undoneRename = typing("renameField") ? undoSteps(harness.find(b, "renameField")) : "rename took no keys"
      press("Esc")
      harness.check("in a list's rename (lazy Field), a paste is an undo step of its own, and undo brings back a cut or a selection pasted over, selected",
        renameFieldLazy && undoneRename === undoWanted && b.managingLists, renameFieldLazy + " | " + undoneRename + " | managing " + b.managingLists)
      // Enter saves a rename, once: the list takes the name, and the rows
      // behind the field take no Enter, so no rename opens again.
      press("⏎")
      var renameOpen = typing("renameField")
      type("crypto")
      press("⏎")
      var manage = harness.find(b, "manageLists")
      var saved = within(2000, function() { return service.lists.some(function(l) { return l.name === "crypto" }) })
      var once = saved && !within(500, function() { return manage.renaming })
      harness.check("in Manage lists Enter saves a rename once, and the rows behind it take no Enter",
        renameOpen && saved && once && b.managingLists,
        [renameOpen, saved, once, b.managingLists, service.lists.map(function(l) { return l.name }).join(",")].join(" "))
      press("Delete")
      press("⏎")
      var gone = within(2000, function() { return service.lists.length === 1 && service.listName === "" })
      press("Esc")
      harness.check("by keys alone, Manage lists deletes a list, and All keeps its stock",
        managing && gone && service.symbols.indexOf("SHOP") >= 0, [managing, service.lists.length, service.listName, service.symbols.join(",")].join(" "))
    }

    // Undo as Omarchy's field undoes, in the focused field `f`: a paste is a
    // step of its own, so Ctrl+Z after typing "ab" and pasting "cd" leaves
    // "ab", and redo brings "ab" back first; a cut, or a paste over a
    // selection, undone brings the text back selected, the cursor where it
    // was; a run of Backspace is a step; typing straight after a selection
    // is taken joins that step; each paste over a selection is one step; and
    // an edit made after an undo is its own. Each case starts from a text
    // set afresh, which starts the undo afresh. The clipboard holds what the
    // stand-in owner gives (bin/wl-paste), for a field that reads it either
    // way. Each step's text, cursor and selection, as `undoWanted` holds
    // them.
    readonly property string undoWanted: "abcd 4 4 4 | ab 2 2 2 |  0 0 0 | ab 2 2 2 | abcd 4 4 4 | msft 4 0 4 | abc def 4 4 7"
      + " | abc 3 3 3 |  0 0 0 | tech 4 0 4 | aXYcd 4 3 4 | abcd 2 1 2 | abcd 2 1 2 | acd 1 1 1"
    function undoSteps(f) {
      var C = Qt.ControlModifier, S = Qt.ShiftModifier
      var at = function() { return [f.text, f.cursorPosition, f.selectionStart, f.selectionEnd].join(" ") }
      var type = function(words) { words.split("").forEach(function(c) { keyClick(c) }) }
      var give = function(text) {
        flag.command = ["sh", "-c", 'printf text > "$1/wl-paste.owner" && printf %s "$2" > "$1/wl-paste.text"', "sh", Quickshell.env("STONKS_FAKE_STATE"), text]
        flag.running = true
        tryVerify(function() { return !flag.running }, 2000)
        Quickshell.clipboardText = text
      }
      var paste = function(text, then) {
        give(text)
        keyClick(Qt.Key_V, C)
        within(2000, function() { return f.text === then })
      }
      var undo = function() { keyClick(Qt.Key_Z, C) }
      var got = []
      f.text = ""
      type("ab")
      paste("cd", "abcd")
      got.push(at())
      undo()
      got.push(at())
      undo()
      got.push(at())
      keyClick(Qt.Key_Z, C | S)
      got.push(at())
      keyClick(Qt.Key_Z, C | S)
      got.push(at())
      f.text = ""
      type("msft")
      keyClick(Qt.Key_A, C)
      keyClick(Qt.Key_X, C)
      undo()
      got.push(at())
      f.text = ""
      type("abc def")
      for (var i = 0; i < 3; i++) keyClick(Qt.Key_Left, S)
      paste("XY", "abc XY")
      undo()
      got.push(at())
      f.text = ""
      type("abc")
      keyClick(Qt.Key_Backspace)
      keyClick(Qt.Key_Backspace)
      undo()
      got.push(at())
      undo()
      got.push(at())
      f.text = ""
      type("tech")
      keyClick(Qt.Key_A, C)
      keyClick(Qt.Key_Backspace)
      type("zz")
      undo()
      got.push(at())
      f.text = ""
      type("abcd")
      keyClick(Qt.Key_Home)
      keyClick(Qt.Key_Right)
      keyClick(Qt.Key_Right, S)
      paste("XY", "aXYcd")
      keyClick(Qt.Key_Right, S)
      paste("Z", "aXYZd")
      undo()
      got.push(at())
      undo()
      got.push(at())
      f.text = ""
      type("abcd")
      keyClick(Qt.Key_Home)
      keyClick(Qt.Key_Right)
      keyClick(Qt.Key_Right, S)
      paste("XY", "aXYcd")
      undo()
      got.push(at())
      keyClick(Qt.Key_Home)
      keyClick(Qt.Key_Right)
      keyClick(Qt.Key_Delete)
      type("XY")
      undo()
      got.push(at())
      f.text = ""
      return got.join(" | ")
    }

    // A text field's keys, as Omarchy's own field takes them, in a new
    // list's name: each edits as it did there, and Tab, ↑, ↓ and Ctrl+Home
    // type and move nothing. A paste by keys is read outside the shell's
    // thread, through the stand-in wl-paste (bin/wl-paste): it lands where
    // the cursor is, over the selection, up to 4096 bytes, and nothing comes
    // of one past that, one that never stops or never answers, or one the
    // reader has typed past; the field takes keys all the while.
    function fields(s) {
      base(s)
      var b = s.body
      var type = function(words) { words.split("").forEach(function(c) { keyClick(c) }) }
      var state = Quickshell.env("STONKS_FAKE_STATE")
      var run = function(script, args) {
        flag.command = ["sh", "-c", script, "sh", state].concat(args || [])
        flag.running = true
        tryVerify(function() { return !flag.running }, 2000)
      }
      // Each owner comes with a fresh fifo, through which a late one is told
      // to answer (`answer`).
      var owner = function(kind, text) {
        run('printf %s "$2" > "$1/wl-paste.owner" && printf %s "$3" > "$1/wl-paste.text" && rm -f "$1/wl-paste.late" && mkfifo "$1/wl-paste.late"', [kind, text || ""])
      }
      var answer = function() { run('printf "\\n" 1<> "$1/wl-paste.late"') }
      var asked = function() { return harness.logged("wl-paste.calls").length }
      press("w")
      press("↓")
      press("⏎")
      var field = null
      var naming = within(1500, function() { field = harness.find(b, "listNameField"); return !!field && field.activeFocus })
      // The field holding "abc def", its cursor at the end.
      var fresh = function() {
        keyClick(Qt.Key_A, Qt.ControlModifier)
        keyClick(Qt.Key_Backspace)
        type("abc def")
      }
      var seen = function() { return [field.text, field.cursorPosition, field.selectionStart, field.selectionEnd, field.activeFocus].join(" ") }
      var C = Qt.ControlModifier, S = Qt.ShiftModifier
      var edits = [
        [[[Qt.Key_Left]], "abc def 6 6 6 true"],
        [[[Qt.Key_Home], [Qt.Key_Right]], "abc def 1 1 1 true"],
        [[[Qt.Key_Left, S]], "abc def 6 6 7 true"],
        [[[Qt.Key_Home, S]], "abc def 0 0 7 true"],
        [[[Qt.Key_Home], [Qt.Key_End, S]], "abc def 7 0 7 true"],
        [[[Qt.Key_Left, C]], "abc def 4 4 4 true"],
        [[[Qt.Key_Home], [Qt.Key_Right, C]], "abc def 4 4 4 true"],
        [[[Qt.Key_A, C]], "abc def 7 0 7 true"],
        [[[Qt.Key_A, C], [Qt.Key_X]], "x 1 1 1 true"],
        [[[Qt.Key_Backspace]], "abc de 6 6 6 true"],
        [[[Qt.Key_Home], [Qt.Key_Delete]], "bc def 0 0 0 true"],
        [[[Qt.Key_Backspace, C]], "abc  4 4 4 true"],
        [[[Qt.Key_Home], [Qt.Key_Delete, C]], "def 0 0 0 true"],
        [[[Qt.Key_Home], [Qt.Key_X, C]], "bc def 0 0 0 true"],
        [[[Qt.Key_A, C], [Qt.Key_X, C]], " 0 0 0 true"],
        [[[Qt.Key_Tab]], "abc def 7 7 7 true"],
        [[[Qt.Key_Backtab, S]], "abc def 7 7 7 true"],
        [[[Qt.Key_Up]], "abc def 7 7 7 true"],
        [[[Qt.Key_Home], [Qt.Key_Down]], "abc def 0 0 0 true"],
        [[[Qt.Key_Home], [Qt.Key_Down, S]], "abc def 0 0 0 true"],
        [[[Qt.Key_Home, C]], "abc def 7 7 7 true"]
      ]
      var wrong = edits.filter(function(edit) {
        fresh()
        edit[0].forEach(function(k) { if (k[0] === Qt.Key_X && !k[1]) keyClick("x"); else keyClick(k[0], k[1] || Qt.NoModifier) })
        return seen() !== edit[1]
      }).map(function(edit) { return JSON.stringify(edit[0]) + " gave " + seen() })
      fresh()
      keyClick(Qt.Key_A, C)
      keyClick(Qt.Key_C, C)
      var copied = Quickshell.clipboardText === "abc def" && field.text === "abc def"
      harness.check("by keys alone, a text field edits as Omarchy's own: moves, selections, deletes, cut and copy, and Tab, ↑ and ↓ type nothing",
        naming && wrong.length === 0 && copied, [naming, copied].concat(wrong).join(" | "))

      // Ctrl+V over a selection, and Shift+Insert at the start.
      fresh()
      owner("text", "MSFT")
      for (var i = 0; i < 3; i++) keyClick(Qt.Key_Left, S)
      keyClick(Qt.Key_V, C)
      var over = within(2000, function() { return seen() === "abc MSFT 8 8 8 true" })
      fresh()
      owner("text", "NVDA")
      keyClick(Qt.Key_Home)
      keyClick(Qt.Key_Insert, S)
      var atStart = within(2000, function() { return seen() === "NVDAabc def 4 4 4 true" })
      harness.check("Ctrl+V pastes over the selection and Shift+Insert at the cursor",
        over && atStart, [over, atStart, seen()].join(" | "))

      var undoneName = undoSteps(field)
      harness.check("in a new list's name, a paste is an undo step of its own, and undo brings back a cut or a selection pasted over, selected",
        undoneName === undoWanted, undoneName)
      fresh()

      // 4096 bytes land; one more, and nothing does.
      var full = new Array(4097).join("x")
      fresh()
      owner("text", full)
      keyClick(Qt.Key_A, C)
      keyClick(Qt.Key_V, C)
      var whole = within(2000, function() { return field.text === full })
      // A second paste that would push the field past its length cap leaves the
      // existing text untouched, and direct newlines are collapsed to spaces.
      owner("text", "more")
      var capBefore = asked()
      keyClick(Qt.Key_V, C)
      var capRead = within(2000, function() { return asked() === capBefore + 1 })
      var capKept = capRead && !within(300, function() { return field.text !== full })
      field.text = "a\nb\rc"
      var singleLine = field.text === "a b c"
      fresh()
      owner("text", full + "x")
      var before = asked()
      keyClick(Qt.Key_V, C)
      var read = within(2000, function() { return asked() === before + 1 })
      var refused = read && !within(500, function() { return field.text !== "abc def" })
      harness.check("a paste of 4096 bytes lands, one of 4097 or past the field cap is refused, and line breaks collapse to spaces",
        whole && capKept && singleLine && refused, [whole, capKept, singleLine, read, field.text.length].join(" | "))

      // Owners that never stop and never answer: the field types on, and
      // neither lands. One that answers late, only once the test tells it,
      // lands, unless typed past. Each key comes once the owner is read.
      var holds = function(kind, ms) {
        fresh()
        owner(kind, "LATE")
        var calls = asked()
        keyClick(Qt.Key_V, C)
        var reading = within(3000, function() { return asked() === calls + 1 })
        keyClick("z")
        if (kind === "late") answer()
        var kept = field.text === "abc defz" && !within(ms, function() { return field.text !== "abc defz" })
        return reading && kept ? "" : kind + ": " + (reading ? "" : "never read; ") + field.text.slice(0, 40)
      }
      var held = [holds("endless", 1200), holds("silent", 2600), holds("late", 1000)].filter(function(s) { return s !== "" })
      fresh()
      owner("late", "LATE")
      var calls = asked()
      keyClick(Qt.Key_V, C)
      var waiting = within(3000, function() { return asked() === calls + 1 }) && field.text === "abc def"
      answer()
      var late = waiting && within(2000, function() { return field.text === "abc defLATE" })
      owner("none")
      harness.check("a paste whose owner never stops or never answers keeps nothing from the field's keys and lands nothing, and a late one lands unless typed past",
        held.length === 0 && late, held.concat(["late: " + (waiting ? "" : "never read; ") + field.text.slice(0, 40)]).join(" | "))
      press("Esc")

      // A list's name in the search field's placeholder draws as plain text,
      // never HTML: markup stays literal and Qt makes no resource load.
      base(s)
      var markupList = "<b>Tag</b>"
      service.createList(markupList)
      service.switchList(markupList)
      tryVerify(function() { return service.listName === markupList }, 1500)
      press("a")
      var searchInput = null
      var searchOpen = within(1500, function() {
        searchInput = harness.find(b, "searchField")
        return !!searchInput && searchInput.visible && searchInput.placeholderText.indexOf(markupList) >= 0
      })
      var placeholderItems = []
      var findPlaceholder = function(node) {
        if (!node || node.visible === false) return
        if (node.text !== undefined && String(node.text).indexOf(markupList) >= 0) placeholderItems.push(node)
        for (var c = 0; c < node.children.length; c++) findPlaceholder(node.children[c])
      }
      if (searchInput) findPlaceholder(searchInput)
      var plainPlaceholder = searchOpen && placeholderItems.length > 0
        && placeholderItems.every(function(item) { return item.textFormat === Text.PlainText })
      press("Esc")
      service.switchList("")
      service.deleteList(markupList)
      harness.check("a list name with markup draws as plain text in the search field's placeholder",
        plainPlaceholder,
        [searchOpen, "items=" + placeholderItems.length,
          placeholderItems.map(function(item) { return "fmt=" + item.textFormat }).join(",")].join(" | "))
    }

    // Held action/confirm/close keys ignore auto-repeat across StonksBody,
    // overlays, Field, Panel and App while movement keys keep repeating, and
    // Updates throttles repeated detached restart/update launches.
    function repeats(s) {
      var b = s.body
      var ev = function(key, text, mods, matched) {
        return {
          key: key, text: text || "", modifiers: mods || Qt.NoModifier,
          isAutoRepeat: true, accepted: false,
          matches: function(std) { return matched !== undefined && std === matched }
        }
      }
      // StonksBody: repeated Delete, o, s, r, ?, w, Return do nothing while
      // repeated Down, Ctrl+Down and ] still move cursor, row order and range.
      base(s)
      var beforeCount = service.allSymbols.length
      var beforeOrder = service.order
      var beforeMode = service.changeMode
      var beforeRetro = b.retro
      var beforeCursor = b.watchlist.cursorRow
      var beforeRange = service.range
      var delHandled = b.pressKey(ev(Qt.Key_Delete))
      var orderHandled = b.pressKey(ev(Qt.Key_O, "o"))
      var unitHandled = b.pressKey(ev(Qt.Key_U, "u"))
      var styleHandled = b.pressKey(ev(Qt.Key_S, "s"))
      var refreshHandled = b.pressKey(ev(Qt.Key_R, "r"))
      var helpHandled = b.pressKey(ev(Qt.Key_Question, "?"))
      var menuHandled = b.pressKey(ev(Qt.Key_W, "w"))
      var moveHandled = b.pressKey(ev(Qt.Key_Down))
      var movedDown = b.watchlist.cursorRow !== beforeCursor
      var cursorSym = b.watchlist.cursorRow
      var cursorIdx = service.symbols.indexOf(cursorSym)
      var reorderHandled = b.pressKey(ev(Qt.Key_Down, "", Qt.ControlModifier))
      var rangeHandled = b.pressKey(ev(Qt.Key_BracketRight, "]"))
      var bodyBlocked = delHandled && orderHandled && unitHandled && styleHandled && refreshHandled && helpHandled && menuHandled
        && moveHandled && reorderHandled && rangeHandled
        && service.allSymbols.length === beforeCount && service.order === beforeOrder && service.changeMode === beforeMode
        && b.retro === beforeRetro && !b.showingHelp && !b.listMenuOpen
        && movedDown && cursorIdx >= 0 && service.symbols[cursorIdx + 1] === cursorSym
        && service.range !== beforeRange
      b.pressKey(ev(Qt.Key_Up, "", Qt.ControlModifier))
      b.pressKey(ev(Qt.Key_BracketLeft, "["))
      // SymbolSearch & Field: repeated Return and Paste do not trigger.
      press("a")
      var searchField = null
      var searchUp = within(1500, function() { searchField = harness.find(b, "searchField"); return !!searchField && searchField.visible })
      var searchEsc = ev(Qt.Key_Escape)
      if (b.search) b.search.handleKey(searchEsc)
      var searchStayedOpen = searchUp && b.adding && searchEsc.accepted
      var pasteBefore = harness.logged("wl-paste.calls").length
      var pasteEv = ev(Qt.Key_V, "v", Qt.ControlModifier, StandardKey.Paste)
      if (searchField) searchField.key(pasteEv)
      var fieldAcc = 0
      var onAcc = function() { fieldAcc++ }
      if (searchField) {
        searchField.accepted.connect(onAcc)
        searchField.key(ev(Qt.Key_Return))
        searchField.accepted.disconnect(onAcc)
      }
      var fieldBlocked = pasteEv.accepted && fieldAcc === 0 && !within(300, function() { return harness.logged("wl-paste.calls").length > pasteBefore })
      press("Esc")
      // Overlays & surfaces: ManageLists, SymbolLists, ListMenu, RowMenu, App, Panel.
      var appCatcher = harness.find(app.floatingWindow.contentItem, "keyCatcher")
      var appEsc = ev(Qt.Key_Escape)
      var appBlocked = appCatcher && typeof appCatcher.pressKey === "function"
      if (appBlocked) {
        appCatcher.pressKey(appEsc)
        appBlocked = appEsc.accepted && b.surfaceOpen
      }
      // ManageLists: repeated Return while confirming does not delete the list.
      service.createList("KeepMe")
      tryVerify(function() { return service.lists.some(function(l) { return l.name === "KeepMe" }) }, 1500)
      press("w")
      var listMenu = harness.find(b, "listMenu")
      var menuEsc = ev(Qt.Key_Escape)
      var listMenuBlocked = listMenu && typeof listMenu.pressKey === "function"
      if (listMenuBlocked) {
        listMenu.pressKey(menuEsc)
        listMenuBlocked = menuEsc.accepted && b.listMenuOpen
      }
      press("Esc")
      b.openManageLists()
      var mgr = harness.find(b, "manageLists")
      var mgrOpen = within(1500, function() { return !!mgr && mgr.active })
      var mgrBlocked = mgrOpen && typeof mgr.pressKey === "function"
      if (mgrBlocked) {
        mgr.askDelete(mgr.choices.length - 1)
        var mgrRet = ev(Qt.Key_Return)
        mgr.pressKey(mgrRet)
        mgrBlocked = mgrRet.accepted && mgr.confirming && service.lists.some(function(l) { return l.name === "KeepMe" })
      }
      b.closeViews()
      // SymbolLists: repeated Return does not toggle membership or dismiss.
      b.openSymbolLists(service.allSymbols[0])
      var symLists = harness.find(b, "symbolLists")
      var symOpen = within(1500, function() { return !!symLists && symLists.active })
      var symBlocked = symOpen && typeof symLists.pressKey === "function"
      if (symBlocked) {
        var beforeMem = service.lists.filter(function(l) { return l.name === "KeepMe" })[0].symbols.length
        symLists.cursor = 1
        var symRet = ev(Qt.Key_Return)
        symLists.pressKey(symRet)
        var afterMem = service.lists.filter(function(l) { return l.name === "KeepMe" })[0].symbols.length
        symBlocked = symRet.accepted && beforeMem === afterMem
      }
      b.closeViews()
      service.deleteList("KeepMe")
      harness.check("auto-repeated action, delete, confirm and close keys are ignored while cursor movement still repeats",
        bodyBlocked && searchStayedOpen && fieldBlocked && appBlocked && listMenuBlocked && mgrBlocked && symBlocked && harness.panelRepeatBlocked,
        ["body=" + bodyBlocked, "search=" + searchStayedOpen, "field=" + fieldBlocked, "app=" + appBlocked,
          "menu=" + listMenuBlocked, "mgr=" + mgrBlocked, "sym=" + symBlocked, "panel=" + harness.panelRepeatBlocked].join(" | "))

      // Updates throttles repeated detached restart and update launches.
      var omLog = function() { return harness.logged("omarchy.log") }
      var restartsBefore = omLog().filter(function(l) { return l === "restart shell" }).length
      var launchesBefore = omLog().filter(function(l) { return l.indexOf("launch ") === 0 }).length
      updates.restart()
      updates.restart()
      updates.restart()
      updates.update(false)
      updates.update(false)
      updates.update(false)
      var landedOne = within(2000, function() {
        return omLog().filter(function(l) { return l === "restart shell" }).length >= restartsBefore + 1
          && omLog().filter(function(l) { return l.indexOf("launch ") === 0 }).length >= launchesBefore + 1
      })
      var spammed = within(500, function() {
        return omLog().filter(function(l) { return l === "restart shell" }).length > restartsBefore + 1
          || omLog().filter(function(l) { return l.indexOf("launch ") === 0 }).length > launchesBefore + 1
      })
      var rCount = omLog().filter(function(l) { return l === "restart shell" }).length - restartsBefore
      var lCount = omLog().filter(function(l) { return l.indexOf("launch ") === 0 }).length - launchesBefore
      harness.check("Updates cooldown throttles repeated restart and update detached spawns",
        landedOne && !spammed && rCount === 1 && lCount === 1,
        ["landed=" + landedOne, "restarts=" + rCount, "launches=" + lCount].join(" | "))

      // Prototype-named lists (__proto__, toString) open and delete cleanly
      // through Service.listKeys, ManageLists, and ReorderDrag.
      service.createList("__proto__")
      service.createList("toString")
      var protoKey = service.listKey("__proto__")
      var toStrKey = service.listKey("toString")
      b.openManageLists()
      var mgrProto = harness.find(b, "manageLists")
      var protoReady = within(2000, function() { return !!mgrProto && mgrProto.visible })
      var protoOk = false
      if (protoReady) {
        var namesCount = mgrProto.names.indexOf("__proto__") >= 0 && mgrProto.names.indexOf("toString") >= 0
        var slotsOk = false
        try {
          slotsOk = !!mgrProto.reorder && mgrProto.reorder.slotOf("__proto__") >= 0 && mgrProto.reorder.slotOf("toString") >= 0
        } catch (e) { slotsOk = false }
        protoOk = namesCount && slotsOk
      }
      b.closeViews()
      service.deleteList("__proto__")
      service.deleteList("toString")
      var protoGone = within(2000, function() {
        return !service.lists.some(function(l) { return l.name === "__proto__" || l.name === "toString" })
      })
      harness.check("lists named __proto__ and toString work in Service, ManageLists, and ReorderDrag",
        typeof protoKey === "string" && typeof toStrKey === "string" && protoKey === "=__proto__" && toStrKey === "=toString"
          && protoReady && protoOk && protoGone,
        ["protoKey=" + typeof protoKey + ":" + protoKey, "toStrKey=" + typeof toStrKey, "ready=" + protoReady, "ok=" + protoOk, "gone=" + protoGone].join(" | "))
    }

    function test_keys() {
      // Ten rows to move through.
      for (var n = 1; n <= 7; n++) service.addSymbol("LONG" + n)
      quiet()

      // The panel first: the window, shown, would take the keys.
      walk(harness.popup)
      paging(harness.popup)
      var wrong = Object.keys(harness.omarchy).map(function(t) { return acts(harness.popup, t, harness.omarchy[t]) }).filter(function(d) { return d !== "" })
      harness.check("in the panel, Omarchy's panel keys do what Omarchy defines: j k ↓ ↑, h ← and l →, Space Enter, x and X Delete",
        wrong.length === 0, "wrong: " + wrong.join(" "))
      // Both surfaces draw one StonksBody's sheet: the panel's stands for both.
      base(harness.popup)
      press("?")
      var credit = harness.texts(harness.find(harness.popup.body, "helpSheet"), "helpCredit").join("")
      press("?")
      var version = JSON.parse(harness.readFile(harness.manifestPath)).version
      harness.check("in the panel, the sheet credits Stonks " + version + ", Yahoo, and Robinhood",
        credit.split("\n").indexOf("Stonks " + version) >= 0 && credit.indexOf("Yahoo") >= 0
          && credit.indexOf("Robinhood") >= 0, credit)
      var panelKeys = harness.find(panel.keyboardPanel.card, "bodyKeys")
      var panelBlocked = !!panelKeys && typeof panelKeys.pressKey === "function"
      if (panelBlocked) {
        var rep = function(key, text) { return { key: key, text: text || "", modifiers: Qt.NoModifier, isAutoRepeat: true, accepted: false } }
        var px = rep(Qt.Key_X, "x")
        var pe = rep(Qt.Key_Escape)
        var ps = rep(Qt.Key_Space, " ")
        var pt = rep(Qt.Key_Tab)
        panelKeys.pressKey(px)
        panelKeys.pressKey(pe)
        panelKeys.pressKey(ps)
        panelKeys.pressKey(pt)
        panelBlocked = px.accepted && pe.accepted && ps.accepted && !pt.accepted && panel.body.surfaceOpen
      }
      harness.panelRepeatBlocked = panelBlocked
      panel.close()
      tryVerify(function() { return !harness.popup.body.surfaceOpen }, 1000)

      walk(harness.window)
      paging(harness.window)
      managePaging(harness.window)
      // The window has no bar to step through; a Tab there must leave the
      // keys with the window.
      base(harness.window)
      press("Tab")
      press("o")
      harness.check("in the window, after Tab a key still does its action",
        within(1500, function() { return harness.window.body.orderMenuOpen }), service.order)
      press("Esc")
      flows(harness.window)
      fields(harness.window)
      repeats(harness.window)
      app.close()
      harness.finish()
    }
  }
}
