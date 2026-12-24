import QtQuick
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "plugin" as Stonks

// The screenshot, through the real panel (Panel.qml, its card in
// CardWindow.qml) and the real window (App.qml), with stand-ins first on
// PATH for wl-copy and omarchy-notification-send (bin/) that record what
// they get: a click on the camera saves one picture, named for the symbol
// and the moment, in the folder the reader's user-dirs.dirs names for
// pictures, puts that picture on the clipboard as a PNG, and sends
// Omarchy's notification with that file, its thumbnail and a click to edit
// it; the picture is of the chart on show, its symbol, range, and the
// moment moved to by keys, never the list. Then, with Omasnap absent
// and present (camera.sh), the folder and editor each version of Omarchy
// uses, under each version's settings. HOME and curl are scratch. With
// STONKS_CAMERA_SIZES=1 (all.sh's runs at QT_SCALE_FACTOR=2 and 1.75) only
// the two shots whose picture could change with the scale are taken: the
// panel's and the window's.
Harness {
  id: harness
  marker: "CAMERA DONE"

  readonly property bool sizeOnly: Quickshell.env("STONKS_CAMERA_SIZES") === "1"
  readonly property string fakeState: Quickshell.env("STONKS_FAKE_STATE")
  readonly property string shotsDir: Quickshell.env("HOME") + "/Shots"
  function readBytes(path) {
    if (path === "") return null
    var view = Qt.createQmlObject('import Quickshell.Io; FileView { blockLoading: true; printErrors: false }', harness)
    view.path = path
    var bytes = view.data()
    view.destroy()
    return bytes
  }
  function sameBytes(a, b) {
    if (!a || !b || a.byteLength === 0 || a.byteLength !== b.byteLength) return false
    var x = new Uint8Array(a), y = new Uint8Array(b)
    for (var i = 0; i < x.length; i++) if (x[i] !== y[i]) return false
    return true
  }
  function lines(name) {
    return readFile(fakeState + "/" + name).split("\n").filter(function(line) { return line !== "" })
  }
  // Each notification sent, its arguments in order.
  function notifications() {
    return lines("notifications.log").map(function(line) { return line.split("\t").slice(0, -1) })
  }
  // The picture's size as an image loads it: "2400x1350".
  function pictureSize(path) {
    if (path === "") return "no picture"
    var image = Qt.createQmlObject('import QtQuick; Image { asynchronous: false; cache: false }', harness)
    image.source = "file://" + path
    var size = image.status === Image.Ready ? image.implicitWidth + "x" + image.implicitHeight : "not loaded (" + image.status + ")"
    image.destroy()
    return size
  }
  // Every word drawn on `item` and under it.
  function texts(item, into) {
    into = into || []
    if (!item) return into
    if (typeof item.text === "string" && item.text !== "" && item.visible) into.push(item.text)
    for (var i = 0; i < item.children.length; i++) texts(item.children[i], into)
    return into
  }

  // The range's high and low marks drawn on `item`: each one's price and
  // date, or "none".
  function marksSaid(item) {
    return ["highMark", "lowMark"].map(function(name) {
      var mark = find(item, name)
      return mark && mark.visible ? find(mark, "markPrice").text + " " + find(mark, "markDate").text.toUpperCase() : "none"
    }).join(" / ")
  }

  readonly property string cacheDir: Quickshell.env("XDG_CACHE_HOME") + "/grvc.stonks"
  property string listedDir: shotsDir
  Process {
    id: lister
    command: ["sh", "-c", "ls -1 \"$1\" 2> /dev/null", "sh", harness.listedDir]
    stdout: StdioCollector { id: listed }
  }
  Process { id: runner }

  Stonks.Service { id: service; pluginId: "grvc.stonks" }
  Stonks.Updates { id: updates; pluginId: "grvc.stonks" }
  Stonks.Camera { id: camera }
  QtObject {
    id: shellApi
    function serviceFor(id) { return { service: service, updates: updates, camera: camera } }
  }
  PluginBarApi {
    id: api
    pluginId: "grvc.stonks"
    moduleName: "grvc.stonks"
    shell: shellApi
    foreground: Commons.Color.foreground
    fontFamily: Style.font.family
  }
  Stonks.Panel { id: panel; bar: api; settings: ({}) }
  Stonks.App { id: app; service: service; updates: updates; camera: camera }

  Steps {
    name: "Camera"
    when: service.ready

    function quiet() {
      tryVerify(function() { return service.arriving.length === 0 && service.feeds.quotes.firstRun.length + service.feeds.quotes.refreshRun.length === 0 }, 8000)
    }

    // The files in `folder` (the pictures folder unless named), by name.
    function shots(folder) {
      harness.listedDir = folder || harness.shotsDir
      lister.running = true
      tryVerify(function() { return !lister.running }, 3000)
      return listed.text.split("\n").filter(function(name) { return name !== "" })
    }

    function run(script, args) {
      runner.command = ["sh", "-c", script, "sh"].concat(args)
      runner.running = true
      tryVerify(function() { return !runner.running }, 3000)
    }

    // One shot, `act` taking it on `body`: what the camera laid out, the
    // pictures it left in `folder` (the pictures folder unless named), the
    // notification and the clipboard's call it made, and what the footer
    // said. A shot that never lands is reported by the checks, not stopped
    // at the wait.
    function shoot(body, act, folder) {
      var files = shots(folder).length
      var sent = notifications().length
      var copies = lines("wl-copy.calls").length
      var loader = harness.find(body, "shareLoader")
      var seen = null
      var take = function() {
        var card = loader.item
        seen = { symbol: card.symbol, range: card.range, retro: card.retro, scrubX: card.scrubX, scrubT: card.scrubT,
          when: card.words ? card.words.when : "",
          name: card.quote ? String(card.quote.name || "") : "",
          currency: card.quote ? String(card.quote.currency || "") : "", texts: harness.texts(card), marks: harness.marksSaid(card),
          inset: harness.find(card, "shareSmoothChart").xAt(0) * card.dpr }
      }
      if (loader) loader.loaded.connect(take)
      act()
      within(8000, function() { return notifications().length > sent && body.note.indexOf("Copied a screenshot of ") === 0 && !camera.busy })
      if (loader) loader.loaded.disconnect(take)
      var note = notifications()[sent] || []
      var file = note[3] || ""
      return {
        card: seen || {},
        added: shots(folder).length - files,
        cached: shots(harness.cacheDir).filter(function(name) { return /\.png$/.test(name) }),
        note: note,
        file: file,
        name: file.slice(file.lastIndexOf("/") + 1),
        folder: file.slice(0, file.lastIndexOf("/")),
        copied: lines("wl-copy.calls")[copies] || "",
        clipboard: harness.readBytes(harness.fakeState + "/wl-copy." + (copies + 1)),
        picture: harness.readBytes(file),
        size: harness.pictureSize(file),
        footer: body.note,
        loaded: loader ? String(loader.source) : ""
      }
    }

    // A shot that landed as Omarchy's own screenshots do: one picture,
    // named for `symbol`, in `folder` (the reader's pictures folder unless
    // named), and no copy of it in Stonks' cache; that picture on the
    // clipboard as a PNG; Omarchy's notification in Omarchy's own words, the
    // picture as its thumbnail and a click that opens `editor` (Tensaku
    // unless named) on it; the footer saying what it shows, `said` matching
    // what follows "Copied a screenshot of "; and the card gone. A second
    // shot in the same second keeps the first: its name ends "-2".
    function landed(shot, symbol, said, folder, editor) {
      var named = new RegExp("^stonks-" + symbol + "-\\d{4}-\\d\\d-\\d\\d_\\d\\d-\\d\\d-\\d\\d(-\\d+)?\\.png$")
      var expected = ["Screenshot saved to clipboard and file", "Click to edit",
        "--image", shot.file, "--exec", editor || "tensaku-edit", shot.file]
      var problems = []
      if (shot.added !== 1) problems.push(shot.added + " pictures saved")
      if (!named.test(shot.name) || shot.folder !== (folder || harness.shotsDir)) problems.push("saved as " + shot.file)
      if (shot.cached.length) problems.push("pictures in the cache: " + shot.cached.join(", "))
      if (JSON.stringify(shot.note) !== JSON.stringify(expected)) problems.push("notified " + JSON.stringify(shot.note))
      if (shot.copied !== "--type image/png" || !harness.sameBytes(shot.clipboard, shot.picture)) problems.push("copied " + shot.copied + " " + (shot.clipboard ? shot.clipboard.byteLength : 0) + " bytes")
      if (shot.size !== "2400x1350") problems.push("picture " + shot.size)
      if (!said.test(shot.footer.replace(/^Copied a screenshot of /, "")) || shot.footer.indexOf("Copied a screenshot of ") !== 0) problems.push("footer " + shot.footer)
      if (shot.loaded !== "") problems.push("card still loaded")
      return problems
    }

    // The card shows the chart on show and never the list: no other row's
    // symbol and no list's name. The stock's name is in its own case, as the
    // header's title, not in capitals like a caption. Its price's currency,
    // USD for every shot here, stands beside the price, and the date says
    // when the price on show is from, matching `when`.
    function ofChart(shot, symbol, range, when, rows) {
      var problems = []
      if (!shot.card.texts) return ["no card laid out"]
      if (shot.card.symbol !== symbol || shot.card.range !== range) problems.push("card of " + shot.card.symbol + " " + shot.card.range)
      if (shot.card.texts.indexOf(symbol) < 0 || !when.test(shot.card.when) || shot.card.texts.indexOf(shot.card.when) < 0
        || !shot.card.name || shot.card.texts.indexOf(shot.card.name) < 0
        || shot.card.currency !== "USD" || shot.card.texts.indexOf("USD") < 0)
        problems.push("words " + shot.card.texts.join(" | "))
      var listed = shot.card.texts.filter(function(text) { return rows.indexOf(text) >= 0 && text !== symbol })
      if (listed.length) problems.push("shows the list's " + listed.join(", "))
      return problems
    }

    function test_camera() {
      quiet()
      // Every row's symbol and every list's name, the one on show too: none
      // is the chart's, so none may be on the picture.
      var rows = service.allSymbols.concat(service.lists.map(function(l) { return l.label }), ["All"])
      // A click on a surface's camera, as a hand gives it.
      var snap = function(body) {
        var button = find(body, "cameraButton")
        tryVerify(function() { return button && button.visible && button.width > 0 }, 2000)
        waitForRendering(button)
        mouseClick(button, button.width / 2, button.height / 2)
      }

      // The panel, in smooth, on AAPL's day at rest.
      service.feature("AAPL")
      panel.open()
      var body = panel.body
      tryVerify(function() { return body && body.surfaceOpen && !body.chartLoading && body.featuredSymbol === "AAPL" }, 5000)
      var still = shots().length
      var unlit = !body.cameraLit
      var rest = shoot(body, function() { snap(body) })
      var lit = body.cameraLit
      // The after-hours trade on top, at 17:31.
      var problems = landed(rest, "aapl", /^AAPL at .+$/).concat(ofChart(rest, "AAPL", "1D", /^Tue 1 Sep 2026, 17:31 EDT$/, rows))
      check("the day chart and its picture mark the same trades",
        !!body.rangeMarks && rest.card.marks === harness.marksSaid(body) && !/none/.test(rest.card.marks),
        rest.card.marks + " versus " + harness.marksSaid(body))
      check("a click on the panel's camera saves one picture of AAPL's day in the pictures folder, copies it as a PNG, and sends Omarchy's notification with it",
        problems.length === 0 && still === 0 && rest.card.scrubX === -1 && !rest.card.retro, problems.join("; "))
      // The day's line starts 6 of the picture's pixels in from the chart's
      // edge, whatever the screen's scale.
      check("the picture's chart starts 6 pixels in from its edge, as on every screen",
        Math.abs(rest.card.inset - 6) < 0.01, String(rest.card.inset))

      if (!harness.sizeOnly) {
        // Moved back two steps by keys, into AAPL's after hours: the picture
        // shows that moment and says its date and time under the price, and the
        // footer names it.
        panel.refocusKeys()
        tryVerify(function() { return harness.find(panel.keyboardPanel.card, "bodyKeys").activeFocus }, 2000)
        var market = harness.find(body, "marketStatus").text
        keyClick(Qt.Key_Left)
        keyClick(Qt.Key_Left)
        tryVerify(function() { return body.scrubT !== 0 }, 2000)
        check("the market status stays live and the quote dates the price under the cursor",
          !!market && harness.find(body, "marketStatus").text === market && /\d\d:\d\d/.test(harness.find(body, "listingNote").text),
          market + " | " + body.readout)
        var scrubbed = shoot(body, function() { snap(body) })
        problems = landed(scrubbed, "aapl", /^AAPL at \d\d:\d\d$/).concat(ofChart(scrubbed, "AAPL", "1D", /^Tue 1 Sep 2026, \d\d:\d\d [A-Z]+$/, rows))
        check("moved along by ← and then a click on the camera, the picture shows that moment and says its date and time under the price, and the footer says it too",
          problems.length === 0 && scrubbed.card.scrubT === body.scrubShown && scrubbed.card.scrubX >= 0 && scrubbed.card.when !== rest.card.when
            && scrubbed.name !== rest.name,
          problems.join("; ") + " | " + scrubbed.card.when + " | " + scrubbed.footer)

        // In amounts, still scrubbed: the picture says what the move
        // counts from in the words the panel's legend says it.
        var mode = service.changeMode
        service.persist({ changeMode: "abs" })
        panel.refocusKeys()
        tryVerify(function() { return harness.find(panel.keyboardPanel.card, "bodyKeys").activeFocus }, 2000)
        keyClick(Qt.Key_Left)
        tryVerify(function() { return body.changeMode === "abs" && body.scrubT !== 0 }, 2000)
        var legend = body.baselineText.replace(/^┄ /, "")
        var opened = shoot(body, function() { snap(body) })
        var said = opened.card.texts || []
        check("In amounts, a scrubbed picture names what its move counts from as the panel's legend does",
          opened.card.scrubT === body.scrubShown && legend !== "" && said.indexOf(legend) >= 0, legend + " against " + said.join(" | "))
        service.persist({ changeMode: mode })

        // Lit through the close's fade, and out when the panel opens again;
        // the wait lets the fade end.
        panel.close()
        var fading = body.cameraLit === true
        wait(300)
        panel.open()
        tryVerify(function() { return body.surfaceOpen }, 2000)
        check("the camera lights after its first shot, and not before",
          unlit && lit && fading && body.cameraLit === false, [unlit, lit, fading, body.cameraLit].join("|"))
      }
      panel.close()
      wait(300)

      // The window by the pointer, in retro, on AAPL's 1Y: a click on the
      // camera takes the range, with the high and low marks the window
      // draws on its chart.
      service.persist({ style: "retro" })
      service.setRange("1Y")
      app.open("{}")
      var win = app.body
      tryVerify(function() { return win && win.surfaceOpen && !win.chartLoading && win.historyShown && win.retro }, 8000)
      var year = shoot(win, function() { snap(win) })
      problems = landed(year, "aapl", /^AAPL 1Y at .+$/).concat(ofChart(year, "AAPL", "1Y", /^Tue 1 Sep 2026, close 16:00 EDT$/, rows))
      var marks = harness.marksSaid(win)
      if (year.card.marks !== marks || /none/.test(marks)) problems.push("marks " + year.card.marks + " against the window's " + marks)
      check("a click on the window's camera, in retro, takes AAPL's 1Y as it is shown, its high and low marked",
        problems.length === 0 && year.card.retro && win.cameraLit, problems.join("; "))
      if (harness.sizeOnly) {
        app.close()
        finish()
        return
      }

      // Moved back by keys, a click on the camera takes the bar the window
      // shows.
      harness.find(app.floatingWindow.contentItem, "keyCatcher").forceActiveFocus()
      keyClick(Qt.Key_Left)
      tryVerify(function() { return win.scrubT !== 0 }, 2000)
      var moved = shoot(win, function() { snap(win) })
      problems = landed(moved, "aapl", /^AAPL 1Y on .+$/).concat(ofChart(moved, "AAPL", "1Y", /^\d{1,2} [A-Z][a-z]{2} \d{4}/, rows))
      check("moved along the window's 1Y by ←, a click on the camera takes the bar it shows",
        problems.length === 0 && moved.card.scrubT === win.scrubShown && moved.card.scrubX >= 0,
        problems.join("; ") + " | " + moved.card.scrubT + " vs " + win.scrubShown)
      win.endScrub()

      // Omarchy 4.5 hands its screenshots to Omasnap, which keeps them in a
      // folder of its own; 4.0 to Tensaku, in the pictures folder. Each shot
      // follows the Omarchy installed, which Omasnap's presence tells, and
      // that version's settings win, the other's counting for nothing.
      // Omasnap reads XDG_CONFIG_HOME, whose user-dirs.dirs names Photos
      // (camera.sh), never ~/.config, whose omasnap.conf names Wrong.
      var home = Quickshell.env("HOME")
      var conf = Quickshell.env("XDG_CONFIG_HOME") + "/omasnap/omasnap.conf"
      var cases = [
        { label: "without Omasnap, OMARCHY_SCREENSHOT_DIR and OMARCHY_SCREENSHOT_EDITOR win, and Omasnap's settings count for nothing",
          omasnap: false, conf: true, folder: home + "/Legacy", editor: "my-editor",
          env: { OMARCHY_SCREENSHOT_DIR: home + "/Legacy", OMARCHY_SCREENSHOT_EDITOR: "my-editor", OMASNAP_SCREENSHOT_DIR: home + "/Snaps" } },
        { label: "with Omasnap, the picture lands in Screenshots in the pictures folder XDG_CONFIG_HOME names, and a click opens it in Omasnap",
          omasnap: true, conf: false, folder: home + "/Photos/Screenshots", editor: "omasnap", env: {} },
        { label: "with Omasnap, the directory in omasnap.conf's [output] comes before that, read as Omasnap reads it",
          omasnap: true, conf: true, folder: home + "/Captures", editor: "omasnap", env: {} },
        { label: "with Omasnap, OMARCHY_SCREENSHOT_DIR comes before omasnap.conf, as Omarchy hands it on, and OMARCHY_SCREENSHOT_EDITOR counts for nothing",
          omasnap: true, conf: true, folder: home + "/Legacy", editor: "omasnap",
          env: { OMARCHY_SCREENSHOT_DIR: home + "/Legacy", OMARCHY_SCREENSHOT_EDITOR: "my-editor" } },
        { label: "with Omasnap, OMASNAP_SCREENSHOT_DIR comes before OMARCHY_SCREENSHOT_DIR",
          omasnap: true, conf: true, folder: home + "/Snaps", editor: "omasnap",
          env: { OMARCHY_SCREENSHOT_DIR: home + "/Legacy", OMASNAP_SCREENSHOT_DIR: home + "/Snaps" } }
      ]
      for (var i = 0; i < cases.length; i++) {
        var step = cases[i]
        // Only [output]'s directory counts, under an indented header, its
        // comment dropped and its ~ expanded, as Omasnap reads it.
        if (step.conf) run("mkdir -p \"${1%/*}\" && printf '%s' \"$2\" > \"$1\"", [conf,
          "[colors]\ndirectory = /colors\n\n  [output]\n# Where saved screenshots go.\ndirectory = ~/Captures ; a folder of their own\n\n[later]\ndirectory = /later\n"])
        else run("rm -f \"$1\"", [conf])
        var env = step.env
        if (step.omasnap) env.PATH = Quickshell.env("STONKS_OMASNAP") + ":" + Quickshell.env("PATH")
        camera.testEnvironment = env
        var shot = shoot(win, function() { snap(win) }, step.folder)
        problems = landed(shot, "aapl", /^AAPL 1Y at .+$/, step.folder, step.editor)
        check(step.label, problems.length === 0, problems.join("; "))
      }

      // If the surface or its taken() callback throws while grabToImage is in
      // flight, Camera still finishes and never wedges busy = true, leaving no
      // stray stage dotfiles in the target folder.
      camera.testEnvironment = {}
      var throwDone = -1
      var grabTarget = Qt.createQmlObject('import QtQuick; Rectangle { width: 40; height: 40 }', app.floatingWindow.contentItem)
      var shotStarted = camera.shoot(grabTarget, "aapl", function() {
        throw new Error("destroyed surface")
      }, function(code) { throwDone = code })
      var unfrozen = within(5000, function() { return !camera.busy && throwDone >= 0 })
      grabTarget.destroy()
      var strayStage = []
      run("ls -A \"$1\" > \"$2\"", [harness.shotsDir, harness.fakeState + "/stage-check"])
      strayStage = harness.lines("stage-check").filter(function(name) { return name.indexOf(".stonks-") === 0 })
      check("a throwing taken() callback during grabToImage still finishes and never wedges Camera.busy",
        shotStarted && unfrozen && strayStage.length === 0,
        ["started=" + shotStarted, "busy=" + camera.busy, "code=" + throwDone, "stray=" + strayStage.join(",")].join(" | "))

      // Closing a surface before ShareShot reaches frame 2 clears its Loader
      // and stops its FrameAnimation so no stale card waits to shoot on reopen.
      var testShot = Qt.createQmlObject('import "plugin" as Stonks; Stonks.ShareShot {}', harness)
      testShot.camera = camera
      var testLoader = harness.find(testShot, "shareLoader")
      var testFrames = null
      for (var di = 0; di < testShot.data.length; di++) {
        if (testShot.data[di].objectName === "shareFrames") testFrames = testShot.data[di]
      }
      testShot.take({ symbol: "AAPL", range: "1D" })
      if ("active" in testShot) testShot.active = false
      var droppedOnHide = String(testLoader.source) === "" && !!testFrames && !testFrames.running
      testShot.destroy()
      check("hiding ShareShot before frame 2 clears its Loader and stops FrameAnimation",
        droppedOnHide, ["source=" + (testLoader ? testLoader.source : "none"), "running=" + (testFrames ? testFrames.running : "none")].join(" | "))

      app.close()
      finish()
    }
  }
}
