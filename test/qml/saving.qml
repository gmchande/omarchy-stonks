import QtQuick
import Quickshell
import Quickshell.Io
import "plugin" as Stonks
import "plugin/Settings.js" as Settings

// A save and the next read, through the real service and the real window.
// Each step is judged by what the lists file holds, what a fresh start
// reads from it, and what the footer says. HOME and curl are scratch
// fixtures; the file is broken and mended by hand, as a person would.
Harness {
  id: harness
  marker: "SAVING DONE"

  readonly property string folder: Quickshell.env("HOME") + "/.config/omarchy"
  readonly property string file: folder + "/grvc.stonks.json"

  Stonks.Service { id: service; pluginId: "grvc.stonks" }
  Stonks.Updates { id: updates; pluginId: "grvc.stonks" }
  Stonks.Camera { id: camera }
  // Off until its step: the sounds' files, in the cache folder.
  Stonks.Sounds { id: sounds; files: service.files }
  // What an update's terminal asks of Stonks (`omarchy-shell ID ...`).
  Stonks.IpcTarget { id: ipc; service: service; updates: updates }
  Stonks.App { id: app; service: service; updates: updates; camera: camera }
  // A fresh start on the same file.
  Component { id: restart; Stonks.Service { pluginId: "grvc.stonks" } }
  Item { id: started }
  // An outside writer that can land a save synchronously right before Stonks acts.
  FileView { id: otherWriter; preload: false; atomicWrites: true; blockWrites: true; printErrors: false }
  // Each save check, as the service says it: landed or lost.
  property var checks: []
  property bool watchSaving: false
  property var savingOpens: []
  Connections {
    target: service
    function onSaveChecked(saved) { harness.checks = harness.checks.concat([saved]) }
    function onSavingChanged() {
      if (!harness.watchSaving || service.saving) return
      var held = null
      try { held = JSON.parse(harness.readFile(harness.file)) } catch (e) {}
      harness.savingOpens = harness.savingOpens.concat([{ style: held ? held.style : "?", range: held ? held.range : "?" }])
    }
  }

  // One command, run to its end.
  Process {
    id: command
    property bool done: false
    stdout: StdioCollector { id: said; waitForEnd: true }
    onExited: done = true
  }

  Steps {
    name: "Saving"
    when: service.ready

    readonly property var body: app.body

    // $1 is the lists file, $2 its folder, $3 what the step hands in.
    function sh(script, text) {
      command.done = false
      command.command = ["bash", "-c", script, "bash", harness.file, harness.folder, text || ""]
      command.running = true
      tryVerify(function() { return command.done }, 5000)
      return String(said.text).trim()
    }
    // The file holds what the service holds.
    function landed() {
      return within(5000, function() {
        try { return Settings.settingsEqual(JSON.parse(harness.readFile(harness.file)), service.fileSettings) } catch (e) { return false }
      })
    }
    // The footer's words, clicked as a person clicks them.
    function clickFooter() {
      var words = harness.find(body, "footerText")
      mouseClick(words, words.width / 2, words.height / 2)
    }
    // The words the footer shows.
    function footer() {
      var out = []
      var walk = function(node) {
        if (!node || node.visible === false) return
        if (node.text !== undefined && String(node.text) !== "") out.push(String(node.text))
        for (var i = 0; i < node.children.length; i++) walk(node.children[i])
      }
      walk(harness.find(body, "footer"))
      return out.join(" | ")
    }

    function test_saving() {
      app.open("{}")
      tryVerify(function() { return !!body && body.surfaceOpen }, 3000)

      service.createList("Tech")
      service.setMembership("MSFT", "Tech", true)
      service.setMembership("NVDA", "Tech", true)
      service.switchList("Tech")
      service.setOrder("symbol")
      service.feature("NVDA")
      service.setRange("1Y")
      var wrote = landed()
      // The file is made its owner's a moment after each write.
      var mode = ""
      within(3000, function() { mode = sh('stat -c %a "$1"'); return mode === "600" })
      // The prices are saved, in the cache folder's quotes.json, once the
      // first answers are in.
      var cached = within(5000, function() { return harness.readFile(service.files.folder + "/quotes.json") !== "" })
      var priced = Object.keys(service.quotes)
      var next = restart.createObject(started)
      // Ready once the lists file is read; the saved prices, read beside it,
      // can land after.
      var began = within(5000, function() { return next.ready && next.seeded })
      var read = [next.listName, next.symbols.join(","), next.order, next.featuredSymbol, next.range].join(" ")
      var unpriced = priced.filter(function(s) { return !next.quotes[s] })
      next.destroy()
      harness.check("a change is in the file, the file is its owner's alone, and a fresh start reads what was saved, the prices too",
        wrote && mode === "600" && began && read === "Tech MSFT,NVDA symbol NVDA 1Y" && cached && priced.length > 0 && unpriced.length === 0,
        [wrote, mode, began, read, cached, priced.length + " priced, a fresh start without " + unpriced.join(",")].join(" | "))

      // Half a JSON object, as a hand edit leaves one.
      var good = harness.readFile(harness.file)
      var broken = "{\n  \"symbols\": [\"AAPL\",\n"
      sh('printf %s "$3" > "$1"', broken)
      var noticed = within(3000, function() { return service.listsUnreadable })
      service.setRange("1W")
      // Time for a write that must not come to land.
      wait(700)
      var kept = harness.readFile(harness.file) === broken
      var told = footer()
      // Its words don't act: nothing can be added to lists that can't be read.
      clickFooter()
      var still = !body.adding
      // Mended as an editor saves: a new file moved over the old.
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', good)
      var readAgain = within(3000, function() { return !service.listsUnreadable && service.range === "1Y" })
      service.setRange("3M")
      harness.check("a file that can't be read is never written over, the footer says so, names the file and doesn't act, and once mended it is read and saved to again",
        noticed && kept && told.indexOf("aren't saved") >= 0 && told.indexOf("grvc.stonks.json") >= 0 && still && readAgain && landed(),
        [noticed, kept, told, still, readAgain, service.range].join(" | "))

      // A folder nothing can be written into.
      sh('chmod 500 "$2"')
      service.setRange("6M")
      var failed = within(4000, function() { return service.saveFailed })
      var asked = footer()
      var unsaved = JSON.parse(harness.readFile(harness.file)).range === "3M"
      sh('chmod 700 "$2"')
      // The footer's words are the way to try again.
      clickFooter()
      harness.check("a save that can't land is said in the footer with a way to try again, and trying again once it can saves it",
        failed && unsaved && asked.indexOf("aren't saved") >= 0 && asked.indexOf("try again") >= 0 && landed()
          && within(3000, function() { return footer().indexOf("aren't saved") < 0 }),
        [failed, unsaved, asked, footer()].join(" | "))

      // An update's terminal asks Stonks for the restart once the update
      // moved the plugin's folder: with a change unsaved then, or still on
      // its way to the file as the wheel's is, the shell isn't restarted;
      // once the change is saved, it is.
      var restarts = function() {
        return harness.readFile(Quickshell.env("STONKS_FAKE_STATE") + "/omarchy.log").split("\n")
          .filter(function(line) { return line === "restart shell" }).length
      }
      var restartsBefore = restarts()
      sh('chmod 500 "$2"')
      service.setRange("1Y")
      var lostSave = within(4000, function() { return service.saveFailed })
      ipc.restartIfSaved()
      var waitedForSave = !within(1000, function() { return restarts() > restartsBefore })
      sh('chmod 700 "$2"')
      clickFooter()
      var savedThen = landed() && within(3000, function() { return !service.saveFailed })
      service.persist({ range: "6M" }, true)
      ipc.restartIfSaved()
      var waitedForWheel = !within(1000, function() { return restarts() > restartsBefore })
      var wheelSaved = landed() && within(3000, function() { return !service.saving })
      ipc.restartIfSaved()
      var restarted = within(3000, function() { return restarts() === restartsBefore + 1 })
      harness.check("an update's restart waits while a change isn't saved, or is still on its way to the file, and goes once it is",
        lostSave && waitedForSave && savedThen && waitedForWheel && wheelSaved && restarted,
        [lostSave, waitedForSave, savedThen, waitedForWheel, wheelSaved, restarted].join(" | "))

      // Back-to-back async saves (`feature`, `setRange`, `style`) land in
      // order immediately off the shell's thread, while delayed wheel saves
      // (`settles`) report saving and flush on restart, close and quit.
      restartsBefore = restarts()
      service.feature("MSFT")
      service.setRange("1W")
      service.setRange("1M")
      service.persist({ style: "retro" })
      var markedSaving = service.saving
      ipc.restartIfSaved()
      var heldRestart = !within(1000, function() { return restarts() > restartsBefore })
      var asyncSaved = landed() && within(3000, function() { return !service.saving })
      var afterAsync = JSON.parse(harness.readFile(harness.file))
      var prefLanded = afterAsync.featured === "MSFT" && afterAsync.range === "1M" && afterAsync.style === "retro"

      service.persist({ featured: "NVDA", style: "smooth" }, true)
      app.close()
      var flushedOnClose = landed() && within(3000, function() { return !service.saving })
      var afterClose = JSON.parse(harness.readFile(harness.file))
      var closeLanded = afterClose.featured === "NVDA" && afterClose.style === "smooth"
      app.open("{}")
      tryVerify(function() { return !!body && body.surfaceOpen }, 3000)

      // View-state changes (switchList, setRange, setStyle) debounce rather
      // than writing synchronously on every click, and flush on surface close.
      service.switchList("")
      service.setRange("6M")
      body.setStyle("retro")
      var viewDebounced = service.saving && JSON.parse(harness.readFile(harness.file)).range !== "6M"
      app.close()
      var viewFlushed = landed() && within(3000, function() { return !service.saving })
      var afterViewClose = JSON.parse(harness.readFile(harness.file))
      var viewCloseOk = viewDebounced && viewFlushed && afterViewClose.list === "" && afterViewClose.range === "6M" && afterViewClose.style === "retro"
      app.open("{}")
      tryVerify(function() { return !!body && body.surfaceOpen }, 3000)
      service.switchList("Tech")
      body.setStyle("smooth")
      landed()

      var quitting = restart.createObject(started)
      var quitReady = within(5000, function() { return quitting.ready })
      quitting.persist({ range: "2Y" }, true)
      var quitPending = quitting.saving
      quitting.destroy()
      var flushedOnQuit = within(3000, function() {
        try { return JSON.parse(harness.readFile(harness.file)).range === "2Y" } catch (e) { return false }
      })
      within(3000, function() { return service.range === "2Y" })
      service.createList("Quick")
      var listSaved = within(3000, function() {
        try { return JSON.parse(harness.readFile(harness.file)).lists.some(function(l) { return l.name === "Quick" }) } catch (e) { return false }
      })
      service.deleteList("Quick")
      landed()
      harness.check("back-to-back async saves land in order, and delayed saves flush on restart, close and quit",
        markedSaving && heldRestart && asyncSaved && prefLanded && flushedOnClose && closeLanded && viewCloseOk
          && quitReady && quitPending && flushedOnQuit && listSaved,
        [markedSaving, heldRestart, asyncSaved, prefLanded, flushedOnClose, closeLanded, viewCloseOk,
          quitReady, quitPending, flushedOnQuit, listSaved].join(" | "))

      // A rapid burst of overlapping changes lands cleanly without a false
      // save-failed warning.
      harness.checks = []
      ;["1W", "1M", "3M", "6M", "1Y"].forEach(function(r) { service.setRange(r) })
      within(3000, function() { return harness.checks.length > 0 })
      ;["2Y", "5Y", "1W", "1M", "3M"].forEach(function(r) { service.setRange(r) })
      var burstLanded = landed() && within(3000, function() { return !service.saving })
      var burstClean = burstLanded && !within(500, function() { return service.saveFailed || harness.checks.indexOf(false) >= 0 })
      harness.check("a rapid run of changes lands cleanly without saying the save didn't take",
        burstClean && !service.saveFailed && harness.checks.indexOf(false) < 0 && footer().indexOf("aren't saved") < 0,
        [burstLanded, service.saveFailed, JSON.stringify(harness.checks), footer()].join(" | "))

      // An idle save keeps an external save that landed before the shell heard
      // its change notice.
      within(3000, function() { return !service.saving })
      var beforeWait = harness.readFile(harness.file)
      var stood = JSON.parse(beforeWait)
      var nextRange = stood.range === "5Y" ? "2Y" : "5Y"
      var nextStyle = stood.style === "retro" ? "smooth" : "retro"
      var idleExt = JSON.parse(beforeWait)
      idleExt.note = "idle-elsewhere"
      idleExt.symbols = idleExt.symbols.concat(["GOOG"])
      otherWriter.path = ""
      otherWriter.path = harness.file
      otherWriter.setText(JSON.stringify(idleExt, null, 2) + "\n")
      service.persist({ range: nextRange })
      var idleSettled = within(5000, function() {
        if (service.saving) return false
        try { return JSON.parse(harness.readFile(harness.file)).range === nextRange } catch (e) { return false }
      }) && landed()
      var idleAfter = JSON.parse(harness.readFile(harness.file))
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', beforeWait)
      within(3000, function() { return service.allSymbols.indexOf("GOOG") < 0 && service.range === stood.range && !service.saving })
      harness.check("an idle save keeps an external save not yet heard by the watcher",
        idleSettled && idleAfter.note === "idle-elsewhere" && idleAfter.symbols.indexOf("GOOG") >= 0
          && idleAfter.range === nextRange && !service.saveFailed,
        JSON.stringify({ idleSettled: idleSettled, note: idleAfter.note || "", hasGoog: idleAfter.symbols.indexOf("GOOG") >= 0,
          range: idleAfter.range, failed: service.saveFailed }))

      // An external save landing between read and publish (held at mktemp before
      // mv) while a second save queues is kept by CAS, with both local changes
      // merged on top of it.
      within(3000, function() { return !service.saving })
      sh('rm -f "$STONKS_FAKE_STATE/replace.held" && touch "$STONKS_FAKE_STATE/replace.hold"')
      service.persist({ range: nextRange })
      var pubHeld = within(3000, function() { return sh('[ -e "$STONKS_FAKE_STATE/replace.held" ] && echo held') === "held" })
      service.persist({ style: nextStyle })
      sh('printf %s "$3" | jq \'.note = "saved-elsewhere" | .symbols += ["GOOG"]\' > "$1.new" && mv "$1.new" "$1"', beforeWait)
      sh('rm -f "$STONKS_FAKE_STATE/replace.hold"')
      var bothSettled = within(5000, function() { return !service.saving }) && landed()
      var both = JSON.parse(harness.readFile(harness.file))
      harness.check("an external save landing before publish while a second save waits is kept by CAS, with both local changes",
        pubHeld && bothSettled && both.note === "saved-elsewhere" && both.symbols.indexOf("GOOG") >= 0
          && both.range === nextRange && both.style === nextStyle && service.allSymbols.indexOf("GOOG") >= 0
          && !service.saveFailed && footer().indexOf("aren't saved") < 0,
        JSON.stringify({ pubHeld: pubHeld, settled: bothSettled, note: both.note || "",
          hasGoog: both.symbols.indexOf("GOOG") >= 0, range: both.range, style: both.style, failed: service.saveFailed, footer: footer() }))
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', beforeWait)
      within(3000, function() { return service.allSymbols.indexOf("GOOG") < 0 && service.retro === (stood.style === "retro") && !service.saving })

      // A queued structural edit merges on the same symbols key with an
      // external 0644 save arriving mid-publish and restores 0600; an
      // unreadable file landing mid-publish is never written over.
      within(3000, function() { return !service.saving })
      sh('rm -f "$STONKS_FAKE_STATE/replace.held" && touch "$STONKS_FAKE_STATE/replace.hold"')
      service.persist({ range: nextRange })
      var symHeld = within(3000, function() { return sh('[ -e "$STONKS_FAKE_STATE/replace.held" ] && echo held') === "held" })
      service.addSymbol("AMD")
      sh('printf %s "$3" | jq \'.note = "queued-sym" | .symbols += ["GOOG"]\' > "$1.new" && chmod 644 "$1.new" && mv "$1.new" "$1"', beforeWait)
      sh('rm -f "$STONKS_FAKE_STATE/replace.hold"')
      var symSettled = within(5000, function() { return !service.saving }) && landed()
      var symAfter = JSON.parse(harness.readFile(harness.file))
      var symMode = ""
      within(3000, function() { symMode = sh('stat -c %a "$1"'); return symMode === "600" })
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', beforeWait)
      within(3000, function() { return service.allSymbols.indexOf("GOOG") < 0 && service.allSymbols.indexOf("AMD") < 0 && !service.saving })
      var brokenWait = "{\n  \"symbols\": [\"AAPL\",\n"
      sh('rm -f "$STONKS_FAKE_STATE/replace.held" && touch "$STONKS_FAKE_STATE/replace.hold"')
      service.persist({ range: nextRange })
      var badHeld = within(3000, function() { return sh('[ -e "$STONKS_FAKE_STATE/replace.held" ] && echo held') === "held" })
      service.persist({ style: nextStyle })
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', brokenWait)
      sh('rm -f "$STONKS_FAKE_STATE/replace.hold"')
      var badNoticed = within(3000, function() { return service.listsUnreadable && footer().indexOf("aren't saved") >= 0 })
      var badKept = harness.readFile(harness.file) === brokenWait
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', beforeWait)
      within(3000, function() { return !service.listsUnreadable && !service.saving })
      harness.check("a queued structural save keeps an external edit on the same key with 0600, and an unreadable file landing meanwhile is never written over",
        symHeld && symSettled && symAfter.note === "queued-sym" && symAfter.symbols.indexOf("GOOG") >= 0
          && symAfter.symbols.indexOf("AMD") >= 0 && symMode === "600" && badHeld && badNoticed && badKept,
        JSON.stringify({ symHeld: symHeld, symSettled: symSettled, note: symAfter.note || "",
          hasGoog: symAfter.symbols.indexOf("GOOG") >= 0, hasAmd: symAfter.symbols.indexOf("AMD") >= 0,
          symMode: symMode, badHeld: badHeld, badNoticed: badNoticed, badKept: badKept }))

      // A structural save (adding a stock and a list) asked while a read of an
      // external edit is out merges both instead of replacing the external edit.
      within(3000, function() { return !service.saving })
      sh('rm -f "$STONKS_FAKE_STATE/dd.read" && touch "$STONKS_FAKE_STATE/dd.hold" && jq \'.note = "kept-whole" | .symbols += ["GOOG"]\' "$1" > "$1.new" && mv "$1.new" "$1"')
      var wholeReading = within(3000, function() { return sh('[ -e "$STONKS_FAKE_STATE/dd.read" ] && echo read') === "read" })
      service.addSymbol("AMD")
      service.createList("Chips")
      sh('rm -f "$STONKS_FAKE_STATE/dd.hold"')
      var wholeSettled = within(5000, function() { return !service.saving }) && landed()
      var wholeAfter = JSON.parse(harness.readFile(harness.file))
      var wholeHasChips = wholeAfter.lists.some(function(l) { return l.name === "Chips" })
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', beforeWait)
      within(3000, function() { return service.allSymbols.indexOf("GOOG") < 0 && service.allSymbols.indexOf("AMD") < 0 && !service.saving })
      harness.check("a structural save while a read is out keeps the external edit alongside the new stock and list",
        wholeReading && wholeSettled && wholeAfter.note === "kept-whole" && wholeAfter.symbols.indexOf("GOOG") >= 0
          && wholeAfter.symbols.indexOf("AMD") >= 0 && wholeHasChips && !service.saveFailed,
        JSON.stringify({ wholeReading: wholeReading, wholeSettled: wholeSettled, note: wholeAfter.note || "",
          hasGoog: wholeAfter.symbols.indexOf("GOOG") >= 0, hasAmd: wholeAfter.symbols.indexOf("AMD") >= 0,
          hasChips: wholeHasChips, failed: service.saveFailed }))

      // Creating a missing file while an external file appears right before ln
      // (and a second edit waits) conflicts cleanly and merges both.
      sh('rm -f "$1"')
      var makeGone = within(3000, function() { return !service.listsUnreadable && service.lists.length === 1 && !service.saving })
      sh('rm -f "$STONKS_FAKE_STATE/replace.held" && touch "$STONKS_FAKE_STATE/replace.hold"')
      service.persist({ range: "2Y" })
      var makeHeld = within(3000, function() { return sh('[ -e "$STONKS_FAKE_STATE/replace.held" ] && echo held') === "held" })
      service.addSymbol("AMD")
      sh('printf %s "$3" | jq \'.note = "made-elsewhere" | .symbols += ["GOOG"]\' > "$1.new" && mv "$1.new" "$1"', beforeWait)
      sh('rm -f "$STONKS_FAKE_STATE/replace.hold"')
      var makeSettled = within(5000, function() { return !service.saving }) && landed()
      var makeAfter = JSON.parse(harness.readFile(harness.file))
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', beforeWait)
      within(3000, function() { return service.allSymbols.indexOf("GOOG") < 0 && service.allSymbols.indexOf("AMD") < 0 && service.lists.length > 1 && !service.saving })
      harness.check("a missing-file create that races an appearing external file keeps the external file with both queued changes",
        makeGone && makeHeld && makeSettled && makeAfter.note === "made-elsewhere" && makeAfter.symbols.indexOf("GOOG") >= 0
          && makeAfter.symbols.indexOf("AMD") >= 0 && makeAfter.range === "2Y" && !service.saveFailed,
        JSON.stringify({ makeGone: makeGone, makeHeld: makeHeld, makeSettled: makeSettled, note: makeAfter.note || "",
          hasGoog: makeAfter.symbols.indexOf("GOOG") >= 0, hasAmd: makeAfter.symbols.indexOf("AMD") >= 0,
          range: makeAfter.range, failed: service.saveFailed }))

      // Clean exit leaves an external edit untouched whether a read is out or
      // the external save landed right before exit (unheard by inotify), and
      // flushes a debounced edit when disk matches.
      var quitPath = harness.folder + "/grvc.stonks.quit.json"
      sh('printf %s "$3" > "$2/grvc.stonks.quit.json"', beforeWait)
      var quitA = restart.createObject(started, { pluginId: "grvc.stonks.quit" })
      var quitAReady = within(5000, function() { return quitA.ready && !quitA.saving })
      quitA.persist({ range: nextRange }, true)
      sh('rm -f "$STONKS_FAKE_STATE/dd.read" && touch "$STONKS_FAKE_STATE/dd.hold"')
      sh('printf %s "$3" | jq \'.note = "ext-on-exit" | .symbols += ["GOOG"]\' > "$2/grvc.stonks.quit.json.new" && mv "$2/grvc.stonks.quit.json.new" "$2/grvc.stonks.quit.json"', beforeWait)
      var quitARead = within(3000, function() { return sh('[ -e "$STONKS_FAKE_STATE/dd.read" ] && echo read') === "read" })
      var quitADestroyed = false
      quitA.Component.destruction.connect(function() { quitADestroyed = true })
      quitA.destroy()
      var quitAGone = within(2000, function() { return quitADestroyed })
      sh('rm -f "$STONKS_FAKE_STATE/dd.hold"')
      var quitAHeld = !within(400, function() {
        try { return JSON.parse(harness.readFile(quitPath)).note !== "ext-on-exit" } catch (e) { return true }
      })
      var quitAAfter = JSON.parse(harness.readFile(quitPath))
      var quitAKept = quitAReady && quitARead && quitAGone && quitAHeld && quitAAfter.note === "ext-on-exit"
        && quitAAfter.symbols.indexOf("GOOG") >= 0 && quitAAfter.range !== nextRange
      // External save right before destroy() (unheard by inotify): detached CAS refuses to overwrite it.
      sh('printf %s "$3" > "$2/grvc.stonks.quit.json"', beforeWait)
      var quitU = restart.createObject(started, { pluginId: "grvc.stonks.quit" })
      var quitUReady = within(5000, function() { return quitU.ready && !quitU.saving })
      quitU.persist({ range: nextRange }, true)
      var extUnheard = JSON.parse(beforeWait)
      extUnheard.note = "unheard-on-exit"
      extUnheard.range = "6M"
      otherWriter.path = ""
      otherWriter.path = quitPath
      otherWriter.setText(JSON.stringify(extUnheard, null, 2) + "\n")
      var quitUDestroyed = false
      quitU.Component.destruction.connect(function() { quitUDestroyed = true })
      quitU.destroy()
      var quitUGone = within(2000, function() { return quitUDestroyed })
      var quitUHeld = !within(400, function() {
        try { var d = JSON.parse(harness.readFile(quitPath)); return d.note !== "unheard-on-exit" || d.range !== "6M" } catch (e) { return true }
      })
      var quitUAfter = JSON.parse(harness.readFile(quitPath))
      var quitUKept = quitUReady && quitUGone && quitUHeld && quitUAfter.note === "unheard-on-exit" && quitUAfter.range === "6M"
      sh('printf %s "$3" > "$2/grvc.stonks.quit.json"', beforeWait)
      var quitB = restart.createObject(started, { pluginId: "grvc.stonks.quit" })
      var quitBReady = within(5000, function() { return quitB.ready && !quitB.saving })
      quitB.persist({ range: "6M" }, true)
      sh('printf %s "$3" | jq \'.note = "ext-before-quit" | .symbols += ["AMD"]\' > "$2/grvc.stonks.quit.json.new" && mv "$2/grvc.stonks.quit.json.new" "$2/grvc.stonks.quit.json"', beforeWait)
      var quitBRead = within(3000, function() { return quitB.allSymbols.indexOf("AMD") >= 0 })
      var quitBDestroyed = false
      quitB.Component.destruction.connect(function() { quitBDestroyed = true })
      quitB.destroy()
      var quitBGone = within(2000, function() { return quitBDestroyed })
      var quitBSettled = within(3000, function() {
        try { return JSON.parse(harness.readFile(quitPath)).range === "6M" } catch (e) { return false }
      })
      var quitBAfter = JSON.parse(harness.readFile(quitPath))
      var quitBKept = quitBReady && quitBRead && quitBGone && quitBSettled && quitBAfter.note === "ext-before-quit" && quitBAfter.symbols.indexOf("AMD") >= 0 && quitBAfter.range === "6M"
      // Shutdown mid-publish with no other writer keeps the queued change.
      sh('printf %s "$3" > "$2/grvc.stonks.quit.json"', beforeWait)
      var quitW = restart.createObject(started, { pluginId: "grvc.stonks.quit" })
      var quitWReady = within(5000, function() { return quitW.ready && !quitW.saving })
      sh('rm -f "$STONKS_FAKE_STATE/replace.held" && touch "$STONKS_FAKE_STATE/replace.hold"')
      quitW.createList("MidWrite")
      var quitWHeld = within(3000, function() { return sh('[ -e "$STONKS_FAKE_STATE/replace.held" ] && echo held') === "held" })
      var quitWDestroyed = false
      quitW.Component.destruction.connect(function() { quitWDestroyed = true })
      quitW.destroy()
      var quitWGone = within(2000, function() { return quitWDestroyed })
      sh('rm -f "$STONKS_FAKE_STATE/replace.hold"')
      var quitWLanded = within(3000, function() {
        try { return JSON.parse(harness.readFile(quitPath)).lists.some(function(l) { return l.name === "MidWrite" }) } catch (e) { return false }
      })
      // Shutdown while reading our own save back with a debounced change waiting keeps both.
      sh('printf %s "$3" > "$2/grvc.stonks.quit.json"', beforeWait)
      var quitR = restart.createObject(started, { pluginId: "grvc.stonks.quit" })
      var quitRReady = within(5000, function() { return quitR.ready && !quitR.saving })
      var quitRStyle = quitR.style === "retro" ? "smooth" : "retro"
      sh('rm -f "$STONKS_FAKE_STATE/dd.read" && touch "$STONKS_FAKE_STATE/dd.hold"')
      quitR.setRange("6M")
      quitR.flushSave()
      var quitRHeld = within(3000, function() { return sh('[ -e "$STONKS_FAKE_STATE/dd.read" ] && echo read') === "read" })
      quitR.persist({ style: quitRStyle }, true)
      var quitRDestroyed = false
      quitR.Component.destruction.connect(function() { quitRDestroyed = true })
      quitR.destroy()
      var quitRGone = within(2000, function() { return quitRDestroyed })
      sh('rm -f "$STONKS_FAKE_STATE/dd.hold"')
      var quitRLanded = within(3000, function() {
        try { var d = JSON.parse(harness.readFile(quitPath)); return d.range === "6M" && d.style === quitRStyle } catch (e) { return false }
      })
      sh('rm -f "$2/grvc.stonks.quit.json" "$2/grvc.stonks.quit.json".*')
      harness.check("clean exit leaves an external edit untouched whether reading or unheard, and saves queued edits even mid-write or mid-read when nothing else wrote",
        quitAKept && quitUKept && quitBKept && quitWReady && quitWHeld && quitWGone && quitWLanded && quitRReady && quitRHeld && quitRGone && quitRLanded,
        JSON.stringify({ quitAKept: quitAKept, quitUKept: quitUKept, quitUNote: quitUAfter.note || "",
          quitURange: quitUAfter.range, quitBKept: quitBKept, quitWLanded: quitWLanded, quitRLanded: quitRLanded }))

      // The update's restart gate (`saving`) never drops false before a
      // queued change lands behind a write or behind a read of an external save.
      within(3000, function() { return !service.saving })
      var gateWas = JSON.parse(harness.readFile(harness.file))
      var gateRange = gateWas.range === "5Y" ? "2Y" : "5Y"
      var gateStyle = gateWas.style === "retro" ? "smooth" : "retro"
      restartsBefore = restarts()
      harness.savingOpens = []
      sh('rm -f "$STONKS_FAKE_STATE/replace.held" && touch "$STONKS_FAKE_STATE/replace.hold"')
      service.persist({ range: gateRange })
      var gateAHeld = within(3000, function() { return sh('[ -e "$STONKS_FAKE_STATE/replace.held" ] && echo held') === "held" })
      harness.watchSaving = true
      service.persist({ style: gateStyle })
      body.requestRestart()
      sh('rm -f "$STONKS_FAKE_STATE/replace.hold"')
      var gateASettled = within(5000, function() {
        try { return !service.saving && JSON.parse(harness.readFile(harness.file)).style === gateStyle } catch (e) { return false }
      })
      harness.watchSaving = false
      var gateAEarly = harness.savingOpens.filter(function(o) { return o.style !== gateStyle })
      var gateARestarted = within(2000, function() { return restarts() > restartsBefore })
      within(3000, function() { return !updates.restartCooling })
      gateRange = gateRange === "5Y" ? "2Y" : "5Y"
      restartsBefore = restarts()
      harness.savingOpens = []
      sh('rm -f "$STONKS_FAKE_STATE/dd.read" && touch "$STONKS_FAKE_STATE/dd.hold" && jq \'.note = "gate-read"\' "$1" > "$1.new" && mv "$1.new" "$1"')
      var gateBRead = within(3000, function() { return sh('[ -e "$STONKS_FAKE_STATE/dd.read" ] && echo read') === "read" })
      harness.watchSaving = true
      service.persist({ range: gateRange })
      body.requestRestart()
      sh('rm -f "$STONKS_FAKE_STATE/dd.hold"')
      var gateBSettled = within(5000, function() {
        try { return !service.saving && JSON.parse(harness.readFile(harness.file)).range === gateRange } catch (e) { return false }
      })
      harness.watchSaving = false
      var gateBEarly = harness.savingOpens.filter(function(o) { return o.range !== gateRange })
      var gateBRestarted = within(2000, function() { return restarts() > restartsBefore })
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', beforeWait)
      within(3000, function() { return service.retro === (stood.style === "retro") && !service.saving })
      harness.check("the update's restart gate stays closed until a queued save behind a write or read is in the file",
        gateAHeld && gateASettled && gateARestarted && gateAEarly.length === 0 && gateBRead && gateBSettled && gateBRestarted && gateBEarly.length === 0,
        JSON.stringify({ gateAHeld: gateAHeld, gateASettled: gateASettled, gateARestarted: gateARestarted, gateAEarly: gateAEarly,
          gateBRead: gateBRead, gateBSettled: gateBSettled, gateBRestarted: gateBRestarted, gateBEarly: gateBEarly }))

      // Adding a stock on a named list keeps it in that list even when an
      // external edit switches the shown list while the read is out.
      within(3000, function() { return !service.saving })
      service.createList("Chips")
      service.switchList("Chips")
      service.flushSave()
      within(5000, function() {
        try { return !service.saving && JSON.parse(harness.readFile(harness.file)).list === "Chips" } catch (e) { return false }
      })
      sh('rm -f "$STONKS_FAKE_STATE/dd.read" && touch "$STONKS_FAKE_STATE/dd.hold" && jq \'.list = "" | .note = "ext-list"\' "$1" > "$1.new" && mv "$1.new" "$1"')
      var listSwitchRead = within(3000, function() { return sh('[ -e "$STONKS_FAKE_STATE/dd.read" ] && echo read') === "read" })
      service.addSymbol("AMD")
      sh('rm -f "$STONKS_FAKE_STATE/dd.hold"')
      var listSwitchSettled = within(5000, function() { return !service.saving }) && landed()
      var listSwitchAfter = JSON.parse(harness.readFile(harness.file))
      var chipsAfter = listSwitchAfter.lists.filter(function(l) { return l.name === "Chips" })[0] || { symbols: [] }
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', beforeWait)
      within(3000, function() { return service.allSymbols.indexOf("AMD") < 0 && !service.saving })
      harness.check("a stock added on a named list lands on that list when an external save switches the shown list meanwhile",
        listSwitchRead && listSwitchSettled && listSwitchAfter.note === "ext-list" && chipsAfter.symbols.indexOf("AMD") >= 0,
        JSON.stringify({ listSwitchRead: listSwitchRead, listSwitchSettled: listSwitchSettled,
          note: listSwitchAfter.note || "", list: listSwitchAfter.list, chips: chipsAfter.symbols }))

      // Lists a hand edit named oddly: a case twin, All, and none, the last
      // holding a symbol no other list or All holds, beside a key Stonks
      // doesn't know.
      var odd = JSON.stringify({ version: 1, symbols: ["AAPL", "MSFT", "NVDA"], range: "3M", lists: [
        { name: "Tech", symbols: ["MSFT", "NVDA"], order: "manual", reversed: false },
        { name: "tech", symbols: ["AAPL"], order: "manual", reversed: false, note: "mine" },
        { name: "All", symbols: ["NVDA"], order: "manual", reversed: false },
        { name: " ", symbols: ["JNJ"], order: "manual", reversed: false }
      ] }, null, 2)
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', odd)
      var readOdd = within(3000, function() { return service.lists.length === 5 })
      service.setRange("1Y")
      var savedOdd = landed()
      var file = JSON.parse(harness.readFile(harness.file))
      var held = file.lists.map(function(list) { return list.name + ":" + list.symbols.join(",") }).join(" ")
      harness.check("a list a hand edit named oddly keeps what it holds and its keys under a free name, through a read and the next save",
        readOdd && savedOdd && held === "Tech:MSFT,NVDA tech 2:AAPL All 2:NVDA List:JNJ" && file.lists[1].note === "mine"
          && file.symbols.indexOf("JNJ") >= 0,
        [readOdd, savedOdd, held, JSON.stringify(file.lists[1]), file.symbols.join(",")].join(" | "))

      // A save lands and reports saved.
      good = harness.readFile(harness.file)
      harness.checks = []
      service.setRange("6M")
      var backed = landed() && within(3000, function() { return harness.checks.indexOf(true) >= 0 })
      harness.check("a save lands and reports saved",
        backed && harness.checks.indexOf(false) < 0 && !service.saveFailed, [backed, JSON.stringify(harness.checks), service.saveFailed].join(" | "))

      // A save asked while a read is out waits for it and lands cleanly.
      good = harness.readFile(harness.file)
      // The stand-in dd says when it has read the file (bin/dd).
      sh('rm -f "$STONKS_FAKE_STATE/dd.read" && touch "$STONKS_FAKE_STATE/dd.hold" && cp "$1" "$1.new" && mv "$1.new" "$1"')
      var held = within(3000, function() { return sh('[ -e "$STONKS_FAKE_STATE/dd.read" ] && echo read') === "read" })
      harness.checks = []
      service.setRange("1M")
      sh('rm -f "$STONKS_FAKE_STATE/dd.hold"')
      var through = held && landed() && within(3000, function() { return harness.checks.indexOf(true) >= 0 })
      through = through && !within(500, function() { return harness.checks.indexOf(false) >= 0 })
      harness.check("a save asked while a read is out waits for it and lands cleanly",
        through && harness.checks.indexOf(false) < 0 && !service.saveFailed && footer().indexOf("aren't saved") < 0 && service.range === "1M"
          && JSON.parse(harness.readFile(harness.file)).range === "1M",
        [through, service.saveFailed, footer(), service.range, JSON.stringify(harness.checks)].join(" | "))

      // Closing after an immediate stock selection + debounced range change
      // while an external edit's read is in flight keeps both local changes
      // and the external edit (new symbol + unknown key).
      var beforeMerge = harness.readFile(harness.file)
      var prevFeatured = JSON.parse(beforeMerge).featured
      var picked = prevFeatured === "NVDA" ? "MSFT" : "NVDA"
      sh('rm -f "$STONKS_FAKE_STATE/dd.read" && touch "$STONKS_FAKE_STATE/dd.hold" && jq \'.note = "kept-external" | .symbols += ["GOOG"]\' "$1" > "$1.new" && mv "$1.new" "$1"')
      var readingExt = within(3000, function() { return sh('[ -e "$STONKS_FAKE_STATE/dd.read" ] && echo read') === "read" })
      service.feature(picked)
      service.setRange("6M")
      app.close()
      sh('rm -f "$STONKS_FAKE_STATE/dd.hold"')
      var mergedLanded = within(3000, function() {
        if (service.saving) return false
        try { return JSON.parse(harness.readFile(harness.file)).range === "6M" } catch (e) { return false }
      })
      var mergedFile = JSON.parse(harness.readFile(harness.file))
      var mergedOk = readingExt && mergedLanded && mergedFile.featured === picked
        && mergedFile.note === "kept-external" && mergedFile.symbols.indexOf("GOOG") >= 0
      app.open("{}")
      tryVerify(function() { return !!body && body.surfaceOpen }, 3000)
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', beforeMerge)
      within(3000, function() { return service.range === "1M" && service.featuredSymbol === prevFeatured && service.allSymbols.indexOf("GOOG") < 0 })
      harness.check("closing after a stock click and debounced range change while an external edit is being read preserves all three",
        mergedOk, JSON.stringify({ readingExt: readingExt, mergedLanded: mergedLanded, picked: picked,
          featured: mergedFile.featured, range: mergedFile.range, note: mergedFile.note || "", hasGoog: mergedFile.symbols.indexOf("GOOG") >= 0 }))

      // A stock click after a failed save keeps the refused range alongside it,
      // and clicking try again while still unwritable says Still not saved.
      var beforeRetry = harness.readFile(harness.file)
      sh('chmod 500 "$2"')
      service.setRange("1Y")
      var failedFirst = within(3000, function() { return service.saveFailed })
      body.saveAgain()
      var saidStill = within(3000, function() { return body.note === body.stillUnsaved })
      sh('chmod 700 "$2"')
      service.feature(picked)
      var retriedOk = within(3000, function() {
        if (service.saving) return false
        try { return JSON.parse(harness.readFile(harness.file)).featured === picked } catch (e) { return false }
      })
      var retriedFile = JSON.parse(harness.readFile(harness.file))
      var retryKept = failedFirst && saidStill && retriedOk && retriedFile.range === "1Y" && !service.saveFailed
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', beforeRetry)
      within(3000, function() { return service.range === "1M" && service.featuredSymbol === prevFeatured })
      harness.check("trying again while unwritable says Still not saved, and a later stock click once writable keeps the refused range",
        retryKept, JSON.stringify({ failedFirst: failedFirst, saidStill: saidStill, retriedOk: retriedOk,
          featured: retriedFile.featured, range: retriedFile.range, saveFailed: service.saveFailed }))

      // A file that can't be read, put in place while a read is out, as a
      // sync tool replaces one: a change made before that read lands writes
      // nothing over it, and the footer says the change isn't saved.
      good = harness.readFile(harness.file)
      var halfObject = "{\n  \"symbols\": [\"AAPL\",\n"
      sh('rm -f "$STONKS_FAKE_STATE/dd.read" && touch "$STONKS_FAKE_STATE/dd.hold" && printf %s "$3" > "$1.new" && mv "$1.new" "$1"', halfObject)
      var heldBroken = within(3000, function() { return sh('[ -e "$STONKS_FAKE_STATE/dd.read" ] && echo read') === "read" })
      service.setRange("1W")
      // No write comes to land while the read is out, nor once it lands.
      var keptBroken = !within(300, function() { return harness.readFile(harness.file) !== halfObject })
      sh('rm -f "$STONKS_FAKE_STATE/dd.hold"')
      var refusedBroken = within(3000, function() { return service.listsUnreadable })
      keptBroken = keptBroken && harness.readFile(harness.file) === halfObject
      var toldBroken = footer()
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', good)
      var mended = within(3000, function() { return !service.listsUnreadable && service.range === "1M" })
      harness.check("a change made while a read is out writes nothing over a file that can't be read, put there meanwhile, and the footer says it isn't saved",
        heldBroken && refusedBroken && keptBroken && toldBroken.indexOf("aren't saved") >= 0 && mended,
        [heldBroken, refusedBroken, keptBroken, toldBroken, mended].join(" | "))

      // A file larger than 128 KiB, one that isn't UTF-8, and where the file
      // was a folder, a FIFO or a link to a device: each can't be read, the
      // footer says so, and none is written over. The FIFO holds nothing up.
      good = harness.readFile(harness.file)
      // Each kind: how it's made, and how it's seen, the same after a save
      // asked of it. The large one is the file with a 128 KiB note added,
      // made in the shell: a command takes no argument that long.
      var refused = function(kind) {
        sh(kind[1])
        var made = sh(kind[2])
        var noticed = within(3000, function() { return service.listsUnreadable && footer().indexOf("Couldn't load your lists") >= 0 })
        var was = service.range
        service.setRange(was === "1Y" ? "3M" : "1Y")
        var kept = !within(700, function() { return sh(kind[2]) !== made })
        sh('rm -rf "$1" && printf %s "$3" > "$1.new" && mv "$1.new" "$1"', good)
        var back = kind[3] || within(3000, function() { return !service.listsUnreadable })
        return noticed && kept && back ? "" : kind[0] + ": " + [noticed, kept, back, made].join(" ")
      }
      var refusals = [
        ["over 128 KiB", 'sed "\\$d" "$1" > "$1.new" && { printf \',"note": "\'; head -c 131072 /dev/zero | tr "\\0" x; printf \'"\\n}\\n\'; } >> "$1.new" && mv "$1.new" "$1"', 'md5sum < "$1"'],
        // "CAFÉ" as an editor saving Latin-1 leaves it: Qt reads the É as
        // U+FFFD, and a save would write that over it.
        ["not UTF-8", 'printf \'{"symbols": ["CAF\\311"]}\\n\' > "$1.new" && mv "$1.new" "$1"', 'md5sum < "$1"'],
        ["a folder", 'rm -f "$1" && mkdir "$1"', 'stat -c %F "$1" && ls -A "$1" | wc -l'],
        ["a FIFO", 'rm -f "$1" && mkfifo "$1"', 'stat -c %F "$1"'],
        ["a dangling link", 'rm -f "$1" && ln -s "$2/does-not-exist.json" "$1"', 'readlink "$1"']
      ].map(refused).filter(function(s) { return s !== "" })

      // After a save fails, a file Stonks can't read put in the file's place
      // is never written over, and the footer says it can't load the lists.
      var big = 'sed "\\$d" "$1" > "$1.new" && { printf \',"note": "\'; head -c 131072 /dev/zero | tr "\\0" x; printf \'"\\n}\\n\'; } >> "$1.new" && mv "$1.new" "$1"'
      sh('chmod 500 "$2"')
      service.setRange(service.range === "6M" ? "3M" : "6M")
      var pending = within(4000, function() { return service.saveFailed })
      sh('chmod 700 "$2" && ' + big)
      var made = sh('md5sum < "$1"')
      var noticed = within(3000, function() { return service.listsUnreadable && footer().indexOf("Couldn't load your lists") >= 0 })
      clickFooter()
      service.setRange(service.range === "1Y" ? "3M" : "1Y")
      var kept = !within(700, function() { return sh('md5sum < "$1"') !== made })
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', good)
      var back = within(3000, function() { return !service.listsUnreadable && !service.saveFailed })
      harness.check("a file Stonks can't read, put in the file's place after a failed save, is never written over",
        pending && noticed && kept && back, [pending, noticed, kept, back, footer()].join(" | "))

      // A change that would make the file larger than Stonks saves is never
      // written: the file keeps what it held, the footer says the changes
      // aren't saved, and once they fit again that goes.
      // Start from a valid ~130,900-byte file (carrying a preserved unknown
      // key) so a normal list name tips the save over the 130,944-byte save cap.
      var origGood = good
      var paddedObj = JSON.parse(good)
      paddedObj.note = ""
      var padBytes = 130900 - (JSON.stringify(paddedObj, null, 2) + "\n").length
      paddedObj.note = new Array(padBytes + 1).join("x")
      var paddedText = JSON.stringify(paddedObj, null, 2) + "\n"
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', paddedText)
      within(3000, function() { return service.fileSettings.note && service.fileSettings.note.length === padBytes })
      var before = harness.readFile(harness.file)
      service.setRange(service.range === "6M" ? "3M" : "6M")
      var saved = within(3000, function() { return !service.saving && harness.readFile(harness.file) !== before })
      good = harness.readFile(harness.file)
      var tipName = "TipOverTheCapListName"
      var listed = function() { return service.fileSettings.lists.some(function(l) { return l.name === tipName }) }
      var made = service.createList(tipName) === ""
      var unsaved = within(2000, function() { return footer().indexOf("aren't saved") >= 0 })
      var untouched = !within(1000, function() { return harness.readFile(harness.file) !== good || !listed() || footer().indexOf("aren't saved") < 0 })
      // The file made unreadable, then put back as Stonks last saved it: it
      // reads again, and the change stays, unsaved.
      sh(big)
      var refusedNow = within(3000, function() { return service.listsUnreadable })
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', good)
      var repaired = within(3000, function() { return !service.listsUnreadable && listed() && footer().indexOf("aren't saved") >= 0 })
      service.deleteList(tipName)
      var fits = within(3000, function() { return footer().indexOf("aren't saved") < 0 }) && harness.readFile(harness.file) === good
      // An edit from elsewhere replaces the change, and Stonks' last save,
      // put back after it, is read as the file again.
      var other = JSON.parse(good)
      other.range = other.range === "5Y" ? "2Y" : "5Y"
      service.createList(tipName)
      var over = within(2000, function() { return footer().indexOf("aren't saved") >= 0 })
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', JSON.stringify(other, null, 2) + "\n")
      var elsewhere = within(3000, function() { return !listed() && service.range === other.range && footer().indexOf("aren't saved") < 0 })
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', good)
      var restored = within(3000, function() { return service.range === JSON.parse(good).range })
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', origGood)
      within(3000, function() { return !service.fileSettings.note })
      good = origGood
      harness.check("a change that would make the lists file larger than Stonks saves leaves the file as it was and stays in memory, and the footer says the changes aren't saved until they fit",
        saved && made && unsaved && untouched && refusedNow && repaired && fits, [saved, made, unsaved, untouched, refusedNow, repaired, listed(), fits, footer()].join(" | "))
      harness.check("an edit from elsewhere replaces a change too large to save, and the file Stonks last saved, put back, is read again",
        over && elsewhere && restored, [over, elsewhere, restored, service.range, footer()].join(" | "))

      // The file gone, then back: what comes back is read.
      sh('rm -f "$1"')
      var gone = within(3000, function() { return !service.listsUnreadable && service.lists.length === 1 })
      var back = JSON.parse(good)
      back.range = "5Y"
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', JSON.stringify(back, null, 2) + "\n")
      var appeared = within(3000, function() { return service.range === "5Y" && service.lists.length > 1 })
      // A hand edit in place.
      back.range = "1W"
      sh('printf %s "$3" > "$1"', JSON.stringify(back, null, 2) + "\n")
      var edited = within(3000, function() { return service.range === "1W" })
      harness.check("a file that appears where none was is read, and so is an edit made in place by hand",
        gone && appeared && edited, [gone, appeared, edited, service.range].join(" | "))

      // Every older release's file reads to the lists and settings it holds.
      var wrong = Quickshell.env("STONKS_DATA_FILES").split(" ").filter(function(path) { return path !== "" }).filter(function(path) {
        var text = harness.readFile(path)
        sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', text)
        return !within(3000, function() { return Settings.settingsEqual(service.fileSettings, Settings.readListsFile(text)) })
      })
      harness.check("every older release's lists file reads to the lists and settings it holds",
        Quickshell.env("STONKS_DATA_FILES") !== "" && wrong.length === 0, wrong.join(" "))

      // A first start with no lists file takes the symbols an older Stonks
      // kept in its bar entry in shell.json, and writes them to a new file.
      sh('rm -f "$1" && printf %s "$3" > "$2/shell.json"',
        JSON.stringify({ bar: { layout: { right: [{ id: "grvc.stonks", symbols: ["NVDA", "SPY"], order: "name" }] } } }))
      var first = restart.createObject(started)
      var fromBar = within(5000, function() { return first.ready && first.allSymbols.join(",") === "NVDA,SPY" })
      var written = within(5000, function() {
        try { return JSON.parse(harness.readFile(harness.file)).symbols.join(",") === "NVDA,SPY" } catch (e) { return false }
      })
      first.destroy()
      sh('rm -f "$2/shell.json" && printf %s "$3" > "$1.new" && mv "$1.new" "$1"', good)
      harness.check("a first start with no lists file takes the bar's symbols an older Stonks kept in shell.json, and writes them to a new file",
        fromBar && written, [fromBar, written].join(" | "))

      // A sound whose file couldn't be written, here for a folder in its
      // place, is written once sounds are next on and it can be.
      var chime = service.files.folder + "/chime-smooth-0.wav"
      sh('mkdir "$3"', chime)
      sounds.turnedOn = true
      var surveyed = within(5000, function() { return sounds.surveyed })
      // The first chime ahead is tried, and fails.
      var chimeFailed = within(3000, function() { return service.files.failed })
      sh('rmdir "$3"', chime)
      sounds.turnedOn = false
      sounds.turnedOn = true
      var chimed = within(3000, function() { return sh('[ -f "$3" ] && echo made', chime) === "made" })
      sounds.turnedOn = false
      harness.check("a sound whose file couldn't be written is written once sounds are next on and it can be",
        surveyed && chimeFailed && chimed, [surveyed, chimeFailed, chimed].join(" | "))

      // OwnerOnly refuses a symlinked cache folder without chmodding its target,
      // and QuotesCache waits for OwnerOnly.ready and reads nothing when refused.
      var cacheBase = Quickshell.env("XDG_CACHE_HOME")
      var symTarget = cacheBase + "/symlink-target"
      var symCacheDir = cacheBase + "/symlink-test"
      var realSym = Object.keys(service.quotes)[0]
      var seedObj = { version: 1, quotes: {} }
      if (realSym) seedObj.quotes[realSym] = { quote: service.quotes[realSym], receivedAt: 1000 }
      var seedJson = JSON.stringify(seedObj)
      sh('mkdir -p "$3" && chmod 755 "$3"', symTarget)
      sh('printf %s "$3" > "' + symTarget + '/quotes.json"', seedJson)
      sh('rm -rf "$3" && ln -s "' + symTarget + '" "$3"', symCacheDir)
      var symFiles = Qt.createQmlObject('import "plugin" as Stonks; Stonks.OwnerOnly { pluginId: "symlink-test" }', started)
      var fakeFeed = Qt.createQmlObject('import QtQuick; QtObject { property var quotes: ({}); property var entries: ({}); property var symbols: []; property var seeded: null; function seed(data) { seeded = data } }', started)
      var symCache = Qt.createQmlObject('import "plugin" as Stonks; Stonks.QuotesCache { listsReady: true }', started)
      symCache.files = symFiles
      symCache.quoteFeed = fakeFeed
      var symSettled = within(3000, function() { return symFiles.ready === true && symCache.seeded })
      var symTargetMode = sh('stat -c %a "$3"', symTarget)
      var symMade = symFiles.made
      var symSeedKeys = fakeFeed.seeded ? Object.keys(fakeFeed.seeded) : ["not-seeded"]
      symCache.destroy()
      fakeFeed.destroy()
      symFiles.destroy()
      sh('rm -rf "$3"', symCacheDir)
      sh('rm -rf "$3"', symTarget)
      harness.check("OwnerOnly refuses a symlinked cache folder without chmodding its target, and QuotesCache waits and reads nothing from it",
        symSettled && !symMade && symTargetMode === "755" && symSeedKeys.length === 0,
        ["settled=" + symSettled, "made=" + symMade, "mode=" + symTargetMode, "keys=" + symSeedKeys.join(",")].join(" | "))

      // OwnerOnly skips symlinks in chmod and serializes overlapping writeAsync writes.
      var chmodTarget = service.files.folder + "/chmod-target"
      var chmodLink = service.files.folder + "/chmod-link"
      var chmodClean = service.files.folder + "/chmod-clean"
      sh('printf x > "$3" && chmod 644 "$3"', chmodTarget)
      sh('rm -f "$3" && ln -s "' + chmodTarget + '" "$3"', chmodLink)
      sh('printf y > "$3" && chmod 644 "$3"', chmodClean)
      service.files.keep([chmodLink])
      service.files.keep([chmodClean])
      var cleanDone = within(3000, function() { return !!service.files.secured[chmodClean] })
      var linkTargetMode = sh('stat -c %a "$3"', chmodTarget)
      var linkNotSecured = !service.files.secured[chmodLink]
      sh('rm -f "$3"', chmodLink)
      sh('rm -f "$3"', chmodTarget)
      sh('rm -f "$3"', chmodClean)

      var asyncA = service.files.folder + "/async-a.txt"
      var asyncB = service.files.folder + "/async-b.txt"
      service.files.writeAsync(asyncA, "FIRST-ASYNC\n")
      service.files.writeAsync(asyncB, "SECOND-ASYNC\n")
      var bothAsync = within(4000, function() {
        return harness.readFile(asyncA) === "FIRST-ASYNC\n" && harness.readFile(asyncB) === "SECOND-ASYNC\n"
          && sh('stat -c %a "$3"', asyncA) === "600" && sh('stat -c %a "$3"', asyncB) === "600"
      })
      sh('rm -f "$3"', asyncA)
      sh('rm -f "$3"', asyncB)
      harness.check("OwnerOnly skips symlinks in chmod and serializes overlapping writeAsync writes",
        cleanDone && linkTargetMode === "644" && linkNotSecured && bothAsync,
        ["clean=" + cleanDone, "targetMode=" + linkTargetMode, "linkUnsecured=" + linkNotSecured,
          "bothAsync=" + bothAsync].join(" | "))

      // An existing 0644 lists file is tightened on startup with no edit, an
      // external same-text 0644 rewrite is tightened back to 0600, and a save
      // flushed during Component.onDestruction leaves the file 0600.
      var permFile = harness.folder + "/grvc.stonks-permtest.json"
      var permInit = JSON.stringify({ version: 1, symbols: ["AAPL", "MSFT"], range: "1D" }, null, 2) + "\n"
      sh('printf %s "$3" > "' + permFile + '" && chmod 644 "' + permFile + '"', permInit)
      var permStart = Qt.createQmlObject('import "plugin" as Stonks; Stonks.Service { pluginId: "grvc.stonks-permtest" }', started)
      var permReady = within(5000, function() { return permStart.ready })
      var permStartupMode = ""
      var tightenedOnStart = permReady && within(3000, function() {
        permStartupMode = sh('stat -c %a "$3"', permFile)
        return permStartupMode === "600"
      })
      // External rewrite with identical text at 0644 is tightened back to 0600.
      sh('printf %s "$3" > "' + permFile + '.new" && chmod 644 "' + permFile + '.new" && mv "' + permFile + '.new" "' + permFile + '"', permInit)
      var permSameMode = ""
      var tightenedSameText = within(3000, function() {
        permSameMode = sh('stat -c %a "$3"', permFile)
        return permSameMode === "600"
      })
      // Debounced edit flushed during Component.onDestruction lands the edit
      // and keeps the file 0600.
      permStart.persist({ range: "5Y" }, true)
      permStart.destroy()
      var exitMode = ""
      var exitRange = ""
      var exitTightened = within(3000, function() {
        exitMode = sh('stat -c %a "$3"', permFile)
        try { exitRange = JSON.parse(harness.readFile(permFile)).range || "" } catch (e) { exitRange = "" }
        return exitRange === "5Y" && exitMode === "600"
      })
      sh('rm -f "$3"', permFile)
      sh('rm -rf "$3"', cacheBase + "/grvc.stonks-permtest")

      // A lists file kept as a symlink to a user-owned regular file (dotfiles)
      // tightens its target to 0600 on startup, saves through it atomically
      // while keeping the symlink intact, and finishes with saving=false.
      var dotDir = Quickshell.env("HOME") + "/dotfiles"
      var dotTarget = dotDir + "/stonks.json"
      var dotLink = harness.folder + "/grvc.stonks-dotlink.json"
      sh('mkdir -p "' + dotDir + '" && printf %s "$3" > "' + dotTarget + '" && chmod 644 "' + dotTarget + '" && ln -s "' + dotTarget + '" "' + dotLink + '"', permInit)
      var dotStart = Qt.createQmlObject('import "plugin" as Stonks; Stonks.Service { pluginId: "grvc.stonks-dotlink" }', started)
      var dotReady = within(5000, function() { return dotStart.ready })
      var dotStartMode = ""
      var dotTightStart = dotReady && within(3000, function() {
        dotStartMode = sh('stat -c %a "$3"', dotTarget)
        return dotStartMode === "600"
      })
      dotStart.setOrder("symbol")
      var dotSaved = within(5000, function() {
        if (dotStart.saving) return false
        try { return JSON.parse(harness.readFile(dotTarget)).order === "symbol" } catch (e) { return false }
      })
      var dotEndMode = sh('stat -c %a "$3"', dotTarget)
      var dotStillLink = sh('[ -L "$3" ] && echo yes', dotLink) === "yes"
      var dotNoFail = !dotStart.saveFailed && !dotStart.saving
      dotStart.destroy()
      sh('rm -f "$3"', dotLink)
      sh('rm -rf "$3"', dotDir)
      sh('rm -rf "$3"', cacheBase + "/grvc.stonks-dotlink")
      harness.check("ListsFile tightens an existing 0644 file on startup, on same-text external 0644 rewrites, on exit saves, and through dotfiles symlinks",
        tightenedOnStart && tightenedSameText && exitTightened && dotTightStart && dotSaved && dotEndMode === "600" && dotStillLink && dotNoFail,
        ["start=" + permStartupMode, "same=" + permSameMode, "exit=" + exitMode + ":" + exitRange,
          "dotStart=" + dotStartMode, "dotSaved=" + dotSaved, "dotEnd=" + dotEndMode, "link=" + dotStillLink, "ok=" + dotNoFail].join(" | "))

      // Churn past retries never writes unconfirmed, keeps the edit pending,
      // says aren't saved, and saves once churn stops.
      var beforeChurn = harness.readFile(harness.file)
      var churnRange = JSON.parse(beforeChurn).range === "2Y" ? "5Y" : "2Y"
      sh('rm -f "$STONKS_FAKE_STATE/dd.churn.n" && printf %s "$1" > "$STONKS_FAKE_STATE/dd.churn" && jq \'.note = "churn-0"\' "$1" > "$1.new" && mv "$1.new" "$1"')
      service.persist({ range: churnRange })
      var churnFailed = within(8000, function() { return service.saveFailed && footer().indexOf("aren't saved") >= 0 && footer().indexOf("try again") >= 0 })
      sh('rm -f "$STONKS_FAKE_STATE/dd.churn"')
      var churnPaused = !within(250, function() {
        try { return JSON.parse(harness.readFile(harness.file)).range === churnRange } catch (e) { return true }
      })
      var churnDisk = JSON.parse(harness.readFile(harness.file))
      var churnUnwritten = churnPaused && churnDisk.range !== churnRange && String(churnDisk.note || "").indexOf("churn-") === 0
      clickFooter()
      var churnSaved = within(5000, function() { return !service.saving && !service.saveFailed }) && landed()
      var churnAfter = JSON.parse(harness.readFile(harness.file))
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', beforeChurn)
      within(3000, function() { return !service.saving && service.range === JSON.parse(beforeChurn).range })
      harness.check("churn past retries never writes unconfirmed, warns in the footer, and lands merged once churn stops",
        churnFailed && churnUnwritten && churnSaved && churnAfter.range === churnRange && churnAfter.note === churnDisk.note,
        JSON.stringify({ churnFailed: churnFailed, churnUnwritten: churnUnwritten, churnSaved: churnSaved,
          diskNote: churnDisk.note || "", afterRange: churnAfter.range, afterNote: churnAfter.note || "" }))

      // A symlink to another user's regular file fails once without looping;
      // a landed moveList + shutdown + external edit never replays twice or
      // overwrites the newer save; an unreadable start -> mend -> save -> restart
      // stays on the newer save; BOM + non-ASCII + CRLF saves cleanly.
      var foreignPath = harness.folder + "/grvc.stonks-foreign.json"
      var foreignSrc = "/usr/share/omarchy/shell/plugins/bar/manifest.json"
      sh('ln -sf "' + foreignSrc + '" "' + foreignPath + '"')
      var fSvc = Qt.createQmlObject('import "plugin" as Stonks; Stonks.Service { pluginId: "grvc.stonks-foreign" }', started)
      var fReady = within(4000, function() { return fSvc.ready })
      var fChecks = 0
      fSvc.saveChecked.connect(function() { fChecks++ })
      fSvc.persist({ range: "1Y" })
      var fFailed = within(3000, function() { return fSvc.saveFailed && fChecks === 1 })
      var fNoLoop = !within(1200, function() { return fChecks > 1 })
      var foreignOk = fReady && fFailed && fNoLoop && fSvc.saving && fChecks === 1
      fSvc.destroy()
      sh('rm -f "$3"', foreignPath)
      sh('rm -rf "$3"', cacheBase + "/grvc.stonks-foreign")

      var r2Path = harness.folder + "/grvc.stonks-r2.json"
      var r2Init = JSON.stringify({ version: 1, symbols: ["AAPL", "MSFT", "NVDA"],
        lists: [{ name: "L1", symbols: ["AAPL"] }, { name: "L2", symbols: ["MSFT"] }, { name: "L3", symbols: ["NVDA"] }], range: "5Y" }, null, 2) + "\n"
      sh('printf %s "$3" > "' + r2Path + '"', r2Init)
      var r2a = Qt.createQmlObject('import "plugin" as Stonks; Stonks.Service { pluginId: "grvc.stonks-r2" }', started)
      within(4000, function() { return r2a.ready && !r2a.saving })
      r2a.moveList("L1", 1)
      var r2Landed = within(4000, function() { return !r2a.saving })
      r2a.destroy()
      sh('jq \'.range = "6M" | .note = "later"\' "' + r2Path + '" > "' + r2Path + '.new" && mv "' + r2Path + '.new" "' + r2Path + '"')
      var r2b = Qt.createQmlObject('import "plugin" as Stonks; Stonks.Service { pluginId: "grvc.stonks-r2" }', started)
      within(4000, function() { return r2b.ready && !r2b.saving })
      var r2Held = !within(250, function() {
        try {
          var d = JSON.parse(harness.readFile(r2Path))
          return d.range !== "6M" || d.lists.map(function(l) { return l.name }).join(",") !== "L2,L1,L3"
        } catch (e) { return true }
      })
      var r2After = JSON.parse(harness.readFile(r2Path))
      var r2Names = r2After.lists.map(function(l) { return l.name }).join(",")
      var r2Ok = r2Landed && r2Held && r2After.range === "6M" && r2After.note === "later" && r2Names === "L2,L1,L3"
      r2b.destroy()
      sh('printf %s \'{"version":1,"symbols":["AAPL",\' > "' + r2Path + '"')
      var r3a = Qt.createQmlObject('import "plugin" as Stonks; Stonks.Service { pluginId: "grvc.stonks-r2" }', started)
      var r3Unread = within(4000, function() { return r3a.ready && r3a.listsUnreadable })
      sh('printf %s "$3" > "' + r2Path + '.new" && mv "' + r2Path + '.new" "' + r2Path + '"', r2Init)
      var r3Mended = within(4000, function() { return !r3a.listsUnreadable })
      r3a.persist({ range: "6M" })
      var r3Saved = within(4000, function() { return !r3a.saving && JSON.parse(harness.readFile(r2Path)).range === "6M" })
      r3a.destroy()
      var r3b = Qt.createQmlObject('import "plugin" as Stonks; Stonks.Service { pluginId: "grvc.stonks-r2" }', started)
      within(4000, function() { return r3b.ready && !r3b.saving })
      var r3Held = !within(250, function() {
        try { return JSON.parse(harness.readFile(r2Path)).range !== "6M" } catch (e) { return true }
      })
      var r3Ok = r3Unread && r3Mended && r3Saved && r3Held && JSON.parse(harness.readFile(r2Path)).range === "6M"
      r3b.destroy()
      sh('printf "\\xef\\xbb\\xbf{\\"version\\":1,\\r\\n\\"symbols\\":[\\"AAPL\\",\\"MSFT\\"],\\r\\n\\"lists\\":[{\\"name\\":\\"Café 日本 📈\\",\\"symbols\\":[\\"AAPL\\"]}],\\"range\\":\\"5Y\\"}\\r\\n" > "' + r2Path + '"')
      var bomSvc = Qt.createQmlObject('import "plugin" as Stonks; Stonks.Service { pluginId: "grvc.stonks-r2" }', started)
      within(4000, function() { return bomSvc.ready && !bomSvc.saving })
      bomSvc.persist({ range: "2Y" })
      var bomDone = within(4000, function() { return !bomSvc.saving && !bomSvc.saveFailed })
      var bomAfter = JSON.parse(harness.readFile(r2Path))
      var bomOk = bomDone && bomAfter.range === "2Y" && bomAfter.lists[0].name === "Café 日本 📈"
      bomSvc.destroy()
      // Pending edits are bounded when saves keep failing: past 256 queued
      // structural edits, Stonks refuses the next edit without mutating memory.
      sh('printf %s "$3" > "' + r2Path + '"', r2Init)
      var capSvc = Qt.createQmlObject('import "plugin" as Stonks; Stonks.Service { pluginId: "grvc.stonks-r2" }', started)
      within(4000, function() { return capSvc.ready && !capSvc.saving })
      sh('chmod 500 "$2"')
      for (var q = 0; q < 260; q++) capSvc.moveList("L1", q % 2 === 0 ? 1 : -1)
      var capWas = capSvc.fileSettings.lists.map(function(l) { return l.name }).join(",")
      capSvc.createList("OverCapQueue")
      var capRefused = capSvc.saveFailed && !capSvc.fileSettings.lists.some(function(l) { return l.name === "OverCapQueue" })
        && capSvc.fileSettings.lists.map(function(l) { return l.name }).join(",") === capWas
      sh('chmod 700 "$2"')
      capSvc.destroy()
      sh('rm -f "$3"', r2Path)
      sh('rm -rf "$3"', cacheBase + "/grvc.stonks-r2")
      harness.check("foreign symlink fails once without looping, restarts never replay landed or stale edits, BOM+UTF-8+CRLF saves cleanly, and pending edits are bounded",
        foreignOk && r2Ok && r3Ok && bomOk && capRefused,
        JSON.stringify({ foreignOk: foreignOk, fChecks: fChecks, r2Ok: r2Ok, r2Names: r2Names, r3Ok: r3Ok, bomOk: bomOk, capRefused: capRefused }))

      // Updates flips manifest off blockLoading after startup and reads
      // .git/config via FileRead; OwnerOnly and Sounds keep FileView I/O async.
      var updBlocking = 0
      var updFileViews = 0
      for (var ui = 0; ui < updates.data.length; ui++) {
        var uc = updates.data[ui]
        if (uc && "blockLoading" in uc) {
          updFileViews++
          if (uc.blockLoading) updBlocking++
        }
      }
      var gitGoodDir = harness.folder + "/plugins/grvc.stonks-gitok/.git"
      var gitFifoDir = harness.folder + "/plugins/grvc.stonks-gitfifo/.git"
      sh('mkdir -p "' + gitGoodDir + '" "' + gitFifoDir + '" && printf "[remote \\"origin\\"]\\n\\turl = https://github.com/gmchande/omarchy-stonks.git\\n" > "' + gitGoodDir + '/config" && mkfifo "' + gitFifoDir + '/config"')
      var updGood = Qt.createQmlObject('import "plugin" as Stonks; Stonks.Updates { pluginId: "grvc.stonks-gitok" }', started)
      var updFifo = Qt.createQmlObject('import "plugin" as Stonks; Stonks.Updates { pluginId: "grvc.stonks-gitfifo" }', started)
      var gitOk = within(3000, function() { return updGood.updatable })
      var gitFifoSafe = !updFifo.updatable
      updGood.destroy()
      updFifo.destroy()
      sh('rm -rf "' + harness.folder + '/plugins/grvc.stonks-gitok" "' + harness.folder + '/plugins/grvc.stonks-gitfifo"')

      var ownerBlocking = 0
      for (var oi = 0; oi < service.files.data.length; oi++) {
        var oc = service.files.data[oi]
        if (oc && "blockWrites" in oc && oc.blockWrites) ownerBlocking++
      }
      var soundsBlocking = 0
      for (var si = 0; si < sounds.data.length; si++) {
        var sc = sounds.data[si]
        if (sc && "blockLoading" in sc && sc.blockLoading) soundsBlocking++
      }
      var leadAdd = service.files.folder + "/lead-smooth-add.wav"
      delete sounds.madeThisRun["lead-smooth-add.wav"]
      sh('rm -f "$3"', leadAdd)
      sounds.asleepAfter = 0
      sounds.turnedOn = true
      sounds.play("add")
      var leadMade = within(3000, function() { return sh('[ -f "$3" ] && stat -c %a "$3"', leadAdd) === "600" })
      sounds.turnedOn = false
      harness.check("Updates, OwnerOnly, and Sounds keep FileView I/O off the shell thread",
        updFileViews === 1 && updBlocking === 0 && gitOk && gitFifoSafe && ownerBlocking === 0 && soundsBlocking === 0 && leadMade,
        ["updFV=" + updFileViews, "updBlk=" + updBlocking, "gitOk=" + gitOk, "fifoSafe=" + gitFifoSafe,
          "ownerBlk=" + ownerBlocking, "soundsBlk=" + soundsBlocking, "leadMade=" + leadMade].join(" | "))

      // Last, a link to a device: Quickshell's watch follows a link to what
      // it names, so it says no more of the file's place, mended or not.
      var link = refused(["a link to a device", 'rm -f "$1" && ln -s /dev/zero "$1"', 'readlink "$1"', true])
      if (link !== "") refusals.push(link)
      harness.check("a file over 128 KiB, not UTF-8, a folder, a FIFO, a dangling link or a link to a device in the file's place can't be read, the footer says so, and none is written over",
        refusals.length === 0, refusals.join(" | "))

      app.close()
      harness.finish()
    }
  }
}
