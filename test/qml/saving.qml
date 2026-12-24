import QtQuick
import Quickshell
import Quickshell.Io
import "plugin" as Stonks
import "plugin/Settings.js" as Settings

// A save and the next read, through the real service and the real window.
// Each step is judged by what the lists file holds, what a fresh start
// reads from it, and what the footer says. HOME and HTTP are scratch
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
  Connections {
    target: service
    function onSaveChecked(saved) { harness.checks = harness.checks.concat([saved]) }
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
      var action = harness.find(body, "noticeAction")
      var words = action.visible ? action : harness.find(body, "footerText")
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
      service.persist({ pinned: "MSFT" })
      service.feature("NVDA")
      service.setRange("1Y")
      var wrote = landed()
      var mode = ""
      within(3000, function() { mode = sh('stat -c %a "$1"'); return mode === "600" })
      var cached = within(5000, function() { return harness.readFile(service.files.folder + "/quotes.json") !== "" })
      var priced = Object.keys(service.quotes)
      var next = restart.createObject(started)
      var began = within(5000, function() { return next.ready && next.seeded })
      var read = [next.listName, next.symbols.join(","), next.order, next.featuredSymbol, next.range, next.barSymbol].join(" ")
      var unpriced = priced.filter(function(s) { return !next.quotes[s] })
      next.destroy()
      harness.check("a change is in the file, the file is its owner's alone, and a fresh start reads what was saved, the prices too",
        wrote && mode === "600" && began && read === "Tech MSFT,NVDA symbol NVDA 1Y MSFT" && cached && priced.length > 0 && unpriced.length === 0,
        [wrote, mode, began, read, cached, priced.length + " priced, a fresh start without " + unpriced.join(",")].join(" | "))

      service.persist({ pinned: "" })
      landed()

      // Half a JSON object, as a hand edit leaves one.
      var good = harness.readFile(harness.file)
      var broken = "{\n  \"symbols\": [\"AAPL\",\n"
      sh('printf %s "$3" > "$1"', broken)
      var noticed = within(3000, function() { return service.listsUnreadable })
      service.setRange("1W")
      wait(700)
      var kept = harness.readFile(harness.file) === broken
      var told = footer()
      clickFooter()
      var still = !body.adding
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
      clickFooter()
      harness.check("a save that can't land is said in the footer with a way to try again, and trying again once it can saves it",
        failed && unsaved && asked.indexOf("aren't saved") >= 0 && asked.indexOf("Try again") >= 0 && landed()
          && within(3000, function() { return footer().indexOf("aren't saved") < 0 }),
        [failed, unsaved, asked, footer()].join(" | "))

      // An update's restart waits while a change isn't saved or is still debounced.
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

      // Back-to-back async saves land in order, and delayed/view-state saves flush on close.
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

      service.createList("Quick")
      var listSaved = within(3000, function() {
        try { return JSON.parse(harness.readFile(harness.file)).lists.some(function(l) { return l.name === "Quick" }) } catch (e) { return false }
      })
      service.deleteList("Quick")
      landed()
      harness.check("back-to-back async saves land in order, and delayed saves flush on restart and close",
        markedSaving && heldRestart && asyncSaved && prefLanded && flushedOnClose && closeLanded && viewCloseOk && listSaved,
        [markedSaving, heldRestart, asyncSaved, prefLanded, flushedOnClose, closeLanded, viewCloseOk, listSaved].join(" | "))

      // A rapid burst of overlapping changes lands cleanly without a false save-failed warning.
      harness.checks = []
      ;["1W", "1M", "3M", "6M", "1Y"].forEach(function(r) { service.setRange(r) })
      within(3000, function() { return harness.checks.length > 0 })
      ;["YTD", "5Y", "1W", "1M", "3M"].forEach(function(r) { service.setRange(r) })
      var burstLanded = landed() && within(3000, function() { return !service.saving })
      var burstClean = burstLanded && !within(500, function() { return service.saveFailed || harness.checks.indexOf(false) >= 0 })
      harness.check("a rapid run of changes lands cleanly without saying the save didn't take",
        burstClean && !service.saveFailed && harness.checks.indexOf(false) < 0 && footer().indexOf("aren't saved") < 0,
        [burstLanded, service.saveFailed, JSON.stringify(harness.checks), footer()].join(" | "))

      // An unheard external save (valid JSON or malformed) landing right before
      // a debounced flush is preserved by SHA-256 CAS instead of overwritten.
      within(3000, function() { return !service.saving })
      var beforeFlushRace = harness.readFile(harness.file)
      var flushStood = JSON.parse(beforeFlushRace)
      var flushRange = flushStood.range === "5Y" ? "1Y" : "5Y"
      var flushExt = JSON.parse(beforeFlushRace)
      flushExt.note = "idle-elsewhere"
      flushExt.symbols = flushExt.symbols.concat(["GOOG"])
      service.persist({ range: flushRange }, true)
      otherWriter.path = ""
      otherWriter.path = harness.file
      otherWriter.setText(JSON.stringify(flushExt, null, 2) + "\n")
      service.flushSave()
      var flushSettled = within(5000, function() {
        if (service.saving) return false
        try { return JSON.parse(harness.readFile(harness.file)).range === flushRange } catch (e) { return false }
      }) && landed()
      var flushAfter = JSON.parse(harness.readFile(harness.file))
      // Malformed JSON landing right before flush is NEVER overwritten either.
      service.persist({ range: flushStood.range }, true)
      otherWriter.path = ""
      otherWriter.path = harness.file
      otherWriter.setText("{broken")
      service.flushSave()
      var brokenNoticed = within(4000, function() { return service.listsUnreadable })
      var brokenKept = harness.readFile(harness.file) === "{broken"
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', beforeFlushRace)
      within(3000, function() { return !service.listsUnreadable && service.allSymbols.indexOf("GOOG") < 0 && service.range === flushStood.range && !service.saving })
      harness.check("a debounced flush keeps an unheard external save and never overwrites malformed JSON",
        flushSettled && flushAfter.note === "idle-elsewhere" && flushAfter.symbols.indexOf("GOOG") >= 0
          && flushAfter.range === flushRange && !service.saveFailed && brokenNoticed && brokenKept,
        JSON.stringify({ flushSettled: flushSettled, note: flushAfter.note || "", hasGoog: flushAfter.symbols.indexOf("GOOG") >= 0,
          range: flushAfter.range, failed: service.saveFailed, brokenNoticed: brokenNoticed, brokenKept: brokenKept }))

      // Replacing the lists file via mv with a 0644 file then saving restores 0600.
      var beforeMode = harness.readFile(harness.file)
      var modeRange = JSON.parse(beforeMode).range === "6M" ? "1M" : "6M"
      sh('printf %s "$3" > "$1.644" && chmod 644 "$1.644" && mv "$1.644" "$1"', beforeMode.replace(/"range": "[^"]+"/, '"range": "' + modeRange + '"'))
      var modeReloaded = within(3000, function() { return service.range === modeRange && sh('stat -c %a "$1"') === "644" })
      service.setRange(JSON.parse(beforeMode).range)
      var modeRestored = landed() && within(3000, function() { return !service.saving && sh('stat -c %a "$1"') === "600" })
      harness.check("an external 0644 replacement returns to 0600 on the next save",
        modeReloaded && modeRestored, [modeReloaded, modeRestored, sh('stat -c %a "$1"')].join(" | "))

      // Lists a hand edit named oddly keep unknown keys under free names.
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
      harness.checks = []
      service.setRange("6M")
      var backed = landed() && within(3000, function() { return harness.checks.indexOf(true) >= 0 })
      harness.check("a save lands and reports saved",
        backed && harness.checks.indexOf(false) < 0 && !service.saveFailed, [backed, JSON.stringify(harness.checks), service.saveFailed].join(" | "))

      // A stock click after a failed save keeps the refused range alongside it,
      // and clicking try again while still unwritable says Still not saved.
      var beforeRetry = harness.readFile(harness.file)
      var prevFeatured = JSON.parse(beforeRetry).featured
      var picked = prevFeatured === "NVDA" ? "MSFT" : "NVDA"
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
      within(3000, function() { return service.range === "6M" && service.featuredSymbol === prevFeatured })
      harness.check("trying again while unwritable says Still not saved, and a later stock click once writable keeps the refused range",
        retryKept, JSON.stringify({ failedFirst: failedFirst, saidStill: saidStill, retriedOk: retriedOk,
          featured: retriedFile.featured, range: retriedFile.range, saveFailed: service.saveFailed }))

      // An explicitly read-only lists file inside a writable folder is never
      // replaced until the user makes the file writable again.
      var beforeRo = harness.readFile(harness.file)
      sh('chmod 400 "$1"')
      service.setRange("1M")
      var roFailed = within(3000, function() { return service.saveFailed })
      var roUntouched = harness.readFile(harness.file) === beforeRo
        && sh('stat -c %a -- "$1"') === "400"
      body.saveAgain()
      var roStill = within(3000, function() { return body.note === body.stillUnsaved })
      sh('chmod 600 "$1"')
      body.saveAgain()
      var roSaved = within(3000, function() {
        if (service.saving || service.saveFailed) return false
        try { return JSON.parse(harness.readFile(harness.file)).range === "1M" } catch (e) { return false }
      })
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', beforeRo)
      within(3000, function() { return service.range === "6M" })
      harness.check("an explicitly read-only lists file inside a writable folder is left untouched until made writable",
        roFailed && roUntouched && roStill && roSaved,
        JSON.stringify({ roFailed: roFailed, roUntouched: roUntouched, roStill: roStill, roSaved: roSaved }))

      // A file larger than 128 KiB, not UTF-8, or a folder in its place is
      // never written over and the footer warns.
      good = harness.readFile(harness.file)
      var refused = function(kind) {
        sh(kind[1])
        var made = sh(kind[2])
        var noticed = within(3000, function() { return service.listsUnreadable && footer().indexOf("Couldn't load your lists") >= 0 })
        var was = service.range
        service.setRange(was === "1Y" ? "3M" : "1Y")
        var kept = !within(700, function() { return sh(kind[2]) !== made })
        sh('rm -rf "$1" && printf %s "$3" > "$1.new" && mv "$1.new" "$1"', good)
        var back = within(3000, function() { return !service.listsUnreadable })
        return noticed && kept && back ? "" : kind[0] + ": " + [noticed, kept, back, made].join(" ")
      }
      var refusals = [
        ["over 128 KiB", 'sed "\\$d" "$1" > "$1.new" && { printf \',"note": "\'; head -c 131072 /dev/zero | tr "\\0" x; printf \'"\\n}\\n\'; } >> "$1.new" && mv "$1.new" "$1"', 'md5sum < "$1"'],
        ["not UTF-8", 'printf \'{"symbols": ["CAF\\311"]}\\n\' > "$1.new" && mv "$1.new" "$1"', 'md5sum < "$1"'],
        ["a folder", 'rm -f "$1" && mkdir "$1"', 'stat -c %F "$1" && ls -A "$1" | wc -l'],
        ["a dangling link", 'rm -f "$1" && ln -s "$2/does-not-exist.json" "$1"', 'readlink "$1"']
      ].map(refused).filter(function(s) { return s !== "" })
      var danglingAbsent = sh('[ ! -e "$2/does-not-exist.json" ] && echo ok') === "ok"
      harness.check("a file over 128 KiB, not UTF-8, a folder, or a dangling link can't be read, the footer says so, and none is written over",
        refusals.length === 0 && danglingAbsent, refusals.concat(danglingAbsent ? [] : ["dangling target created"]).join(" | "))

      // After a save fails, an unreadable file put in its place is never overwritten.
      var big = 'sed "\\$d" "$1" > "$1.new" && { printf \',"note": "\'; head -c 131072 /dev/zero | tr "\\0" x; printf \'"\\n}\\n\'; } >> "$1.new" && mv "$1.new" "$1"'
      sh('chmod 500 "$2"')
      service.setRange(service.range === "6M" ? "3M" : "6M")
      var pending = within(4000, function() { return service.saveFailed })
      sh('chmod 700 "$2" && ' + big)
      var madeBig = sh('md5sum < "$1"')
      var noticedBig = within(3000, function() { return service.listsUnreadable && footer().indexOf("Couldn't load your lists") >= 0 })
      clickFooter()
      service.setRange(service.range === "1Y" ? "3M" : "1Y")
      var keptBig = !within(700, function() { return sh('md5sum < "$1"') !== madeBig })
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', good)
      var backBig = within(3000, function() { return !service.listsUnreadable && !service.saveFailed })
      harness.check("a file Stonks can't read, put in the file's place after a failed save, is never written over",
        pending && noticedBig && keptBig && backBig, [pending, noticedBig, keptBig, backBig, footer()].join(" | "))

      // A change that would exceed the 128 KiB cap leaves the file untouched.
      var origGood = good
      var paddedObj = JSON.parse(good)
      paddedObj.note = ""
      var padBytes = 131040 - (JSON.stringify(paddedObj, null, 2) + "\n").length
      paddedObj.note = new Array(padBytes + 1).join("x")
      var paddedText = JSON.stringify(paddedObj, null, 2) + "\n"
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', paddedText)
      within(3000, function() { return service.fileSettings.note && service.fileSettings.note.length === padBytes })
      var beforeCap = harness.readFile(harness.file)
      service.setRange(service.range === "6M" ? "3M" : "6M")
      var savedCap = within(3000, function() { return !service.saving && harness.readFile(harness.file) !== beforeCap })
      good = harness.readFile(harness.file)
      var tipName = "TipOverTheCapListName"
      var listed = function() { return service.fileSettings.lists.some(function(l) { return l.name === tipName }) }
      var madeCap = service.createList(tipName) === ""
      var unsavedCap = within(2000, function() { return footer().indexOf("aren't saved") >= 0 })
      var untouchedCap = !within(1000, function() { return harness.readFile(harness.file) !== good || !listed() || footer().indexOf("aren't saved") < 0 })
      sh(big)
      var refusedNow = within(3000, function() { return service.listsUnreadable })
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', good)
      var repaired = within(3000, function() { return !service.listsUnreadable && listed() && footer().indexOf("aren't saved") >= 0 })
      service.deleteList(tipName)
      var fits = within(3000, function() { return footer().indexOf("aren't saved") < 0 }) && harness.readFile(harness.file) === good
      var other = JSON.parse(good)
      other.range = other.range === "5Y" ? "1Y" : "5Y"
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
        savedCap && madeCap && unsavedCap && untouchedCap && refusedNow && repaired && fits,
        [savedCap, madeCap, unsavedCap, untouchedCap, refusedNow, repaired, listed(), fits, footer()].join(" | "))
      harness.check("an edit from elsewhere replaces a change too large to save, and the file Stonks last saved, put back, is read again",
        over && elsewhere && restored, [over, elsewhere, restored, service.range, footer()].join(" | "))

      // The file gone, then back, then hand-edited in place.
      sh('rm -f "$1"')
      var gone = within(3000, function() { return !service.listsUnreadable && service.lists.length === 1 })
      var backObj = JSON.parse(good)
      backObj.range = "5Y"
      sh('printf %s "$3" > "$1.new" && mv "$1.new" "$1"', JSON.stringify(backObj, null, 2) + "\n")
      var appeared = within(3000, function() { return service.range === "5Y" && service.lists.length > 1 })
      backObj.range = "1W"
      sh('printf %s "$3" > "$1"', JSON.stringify(backObj, null, 2) + "\n")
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

      // First start with no lists file migrates bar symbols from shell.json.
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

      // A sound whose file couldn't be written (folder in its place) recovers on next enable.
      var chime = service.files.folder + "/chime-smooth-0.wav"
      sh('mkdir -p "$3"', chime)
      sounds.turnedOn = true
      var surveyed = within(5000, function() { return sounds.surveyed })
      var chimeFailed = within(3000, function() { return service.files.failed })
      sh('rmdir "$3"', chime)
      sounds.turnedOn = false
      sounds.turnedOn = true
      var chimed = within(3000, function() { return sh('[ -f "$3" ] && echo made', chime) === "made" })
      sounds.turnedOn = false
      harness.check("a sound whose file couldn't be written is written once sounds are next on and it can be",
        surveyed && chimeFailed && chimed, [surveyed, chimeFailed, chimed].join(" | "))

      // QuotesCache refuses both a symlinked cache folder and a symlinked target
      // file without modifying or chmodding the target, and serializes overlapping writes.
      var cacheBase = Quickshell.env("XDG_CACHE_HOME")
      var symTarget = cacheBase + "/symlink-target"
      var symCacheDir = cacheBase + "/symlink-test"
      sh('mkdir -p "$3" && chmod 755 "$3"', symTarget)
      sh('rm -rf "$3" && ln -s "' + symTarget + '" "$3"', symCacheDir)
      var symCache = Qt.createQmlObject('import "plugin" as Stonks; Stonks.QuotesCache { pluginId: "symlink-test"; listsReady: true }', started)
      var symWriteOk = null
      symCache.writeAsync(symCacheDir + "/probe.txt", "NOPE", function(ok) { symWriteOk = ok })
      var symSettled = within(3000, function() { return symWriteOk !== null })
      var symTargetMode = sh('stat -c %a "$3"', symTarget)
      var symMade = symCache.made
      symCache.destroy()
      sh('rm -rf "$3"', symCacheDir)
      sh('rm -rf "$3"', symTarget)

      var fileSentinel = cacheBase + "/sentinel.txt"
      var fileProbeDir = cacheBase + "/file-symlink-test"
      sh('mkdir -p -m 700 "' + fileProbeDir + '" && printf "KEEP" > "' + fileSentinel + '" && chmod 644 "' + fileSentinel + '" && ln -sf "' + fileSentinel + '" "' + fileProbeDir + '/quotes.json"')
      var fileSymCache = Qt.createQmlObject('import "plugin" as Stonks; Stonks.QuotesCache { pluginId: "file-symlink-test"; listsReady: true }', started)
      var fileSymOk = null
      fileSymCache.writeAsync(fileProbeDir + "/quotes.json", "REPLACED", function(ok) { fileSymOk = ok })
      var fileSymSettled = within(3000, function() { return fileSymOk !== null })
      var sentinelKept = harness.readFile(fileSentinel) === "KEEP" && sh('stat -c %a "$3"', fileSentinel) === "644"
      fileSymCache.destroy()
      sh('rm -rf "$3"', fileProbeDir)
      sh('rm -f "$3"', fileSentinel)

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
      harness.check("QuotesCache refuses symlinked cache folders and files without chmodding targets and serializes overlapping writeAsync writes",
        symSettled && symWriteOk === false && !symMade && symTargetMode === "755" && fileSymSettled && fileSymOk === false && sentinelKept && bothAsync,
        ["settled=" + symSettled, "writeOk=" + symWriteOk, "made=" + symMade, "mode=" + symTargetMode,
          "fileSym=" + fileSymSettled + ":" + fileSymOk + ":" + sentinelKept, "bothAsync=" + bothAsync].join(" | "))

      // Opening a 0644 lists file or a dotfiles symlink leaves permissions untouched on read,
      // saves 0600 (keeping the symlink intact), and spawns no detached write on exit.
      var permFile = harness.folder + "/grvc.stonks-permtest.json"
      var permInit = JSON.stringify({ version: 1, symbols: ["AAPL", "MSFT"], range: "1D" }, null, 2) + "\n"
      sh('printf %s "$3" > "' + permFile + '" && chmod 644 "' + permFile + '"', permInit)
      var permStart = Qt.createQmlObject('import "plugin" as Stonks; Stonks.Service { pluginId: "grvc.stonks-permtest" }', started)
      var permReady = within(5000, function() { return permStart.ready })
      var permStartupMode = sh('stat -c %a "$3"', permFile)
      var untouchedOnStart = permReady && permStartupMode === "644"
      permStart.persist({ range: "1Y" })
      var permSaved = within(5000, function() {
        if (permStart.saving) return false
        try { return JSON.parse(harness.readFile(permFile)).range === "1Y" } catch (e) { return false }
      })
      var permSavedMode = ""
      within(3000, function() { permSavedMode = sh('stat -c %a "$3"', permFile); return permSavedMode === "600" })
      permStart.persist({ range: "5Y" }, true)
      permStart.destroy()
      sh('jq \'.range = "3M"\' "' + permFile + '" > "' + permFile + '.new" && mv "' + permFile + '.new" "' + permFile + '"')
      var exitNoOverwrite = !within(600, function() {
        try { return JSON.parse(harness.readFile(permFile)).range !== "3M" } catch (e) { return true }
      })
      sh('rm -f "$3"', permFile)
      sh('rm -rf "$3"', cacheBase + "/grvc.stonks-permtest")

      var dotDir = Quickshell.env("HOME") + "/dotfiles"
      var dotTarget = dotDir + "/stonks.json"
      var dotLink = harness.folder + "/grvc.stonks-dotlink.json"
      sh('mkdir -p "' + dotDir + '" && printf %s "$3" > "' + dotTarget + '" && chmod 644 "' + dotTarget + '" && ln -s "' + dotTarget + '" "' + dotLink + '"', permInit)
      var dotStart = Qt.createQmlObject('import "plugin" as Stonks; Stonks.Service { pluginId: "grvc.stonks-dotlink" }', started)
      var dotReady = within(5000, function() { return dotStart.ready })
      var dotStartMode = sh('stat -c %a "$3"', dotTarget)
      var dotUntouchedStart = dotReady && dotStartMode === "644"
      dotStart.setOrder("symbol")
      var dotSaved = within(5000, function() {
        if (dotStart.saving) return false
        try { return JSON.parse(harness.readFile(dotTarget)).order === "symbol" } catch (e) { return false }
      })
      var dotEndMode = ""
      within(3000, function() { dotEndMode = sh('stat -c %a "$3"', dotTarget); return dotEndMode === "600" })
      var dotStillLink = sh('[ -L "$3" ] && echo yes', dotLink) === "yes"
      var dotNoFail = !dotStart.saveFailed && !dotStart.saving
      dotStart.destroy()
      sh('rm -f "$3"', dotLink)
      sh('rm -rf "$3"', dotDir)
      sh('rm -rf "$3"', cacheBase + "/grvc.stonks-dotlink")
      harness.check("ListsFile leaves permissions untouched on read, saves 0600 (through symlinks too), and spawns no detached write on exit",
        untouchedOnStart && permSaved && permSavedMode === "600" && exitNoOverwrite && dotUntouchedStart && dotSaved && dotEndMode === "600" && dotStillLink && dotNoFail,
        ["start=" + permStartupMode, "saved=" + permSaved + ":" + permSavedMode, "exitNoOverwrite=" + exitNoOverwrite,
          "dotStart=" + dotStartMode, "dotSaved=" + dotSaved, "dotEnd=" + dotEndMode, "link=" + dotStillLink, "ok=" + dotNoFail].join(" | "))

      // Foreign symlink fails once without looping; restarts keep landed edits;
      // BOM + non-ASCII + CRLF saves cleanly; pending edits are bounded at 256.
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
      sh('printf "\\xef\\xbb\\xbf{\\"version\\":1,\\r\\n\\"symbols\\":[\\"AAPL\\",\\"MSFT\\"],\\r\\n\\"lists\\":[{\\"name\\":\\"Café 日本 📈\\",\\"symbols\\":[\\"AAPL\\"]}],\\"range\\":\\"5Y\\"}\\r\\n" > "' + r2Path + '"')
      var bomSvc = Qt.createQmlObject('import "plugin" as Stonks; Stonks.Service { pluginId: "grvc.stonks-r2" }', started)
      within(4000, function() { return bomSvc.ready && !bomSvc.saving })
      bomSvc.persist({ range: "1Y" })
      var bomDone = within(4000, function() { return !bomSvc.saving && !bomSvc.saveFailed })
      var bomAfter = JSON.parse(harness.readFile(r2Path))
      var bomOk = bomDone && bomAfter.range === "1Y" && bomAfter.lists[0].name === "Café 日本 📈"
      bomSvc.destroy()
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
      harness.check("foreign symlink fails once without looping, restarts keep landed edits, BOM+UTF-8+CRLF saves cleanly, and pending edits are bounded",
        foreignOk && r2Ok && bomOk && capRefused,
        JSON.stringify({ foreignOk: foreignOk, fChecks: fChecks, r2Ok: r2Ok, r2Names: r2Names, bomOk: bomOk, capRefused: capRefused }))

      // Updates defers .git/config until check(), reads it via async FileView,
      // and QuotesCache + Sounds keep FileView I/O non-blocking.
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
      sh('mkdir -p "' + gitGoodDir + '" && printf "[remote \\"origin\\"]\\n\\turl = https://github.com/gmchande/omarchy-stonks.git\\n" > "' + gitGoodDir + '/config"')
      var updGood = Qt.createQmlObject('import "plugin" as Stonks; Stonks.Updates { pluginId: "grvc.stonks-gitok" }', started)
      var manifestPath = String(Qt.resolvedUrl("plugin/manifest.json")).replace(/^file:\/\//, "")
      var manifestOrig = harness.readFile(manifestPath)
      otherWriter.path = ""
      otherWriter.path = manifestPath
      otherWriter.setText(manifestOrig)
      wait(200)
      var deferredBeforeCheck = !updGood.gitChecked && !updGood.updatable
      updGood.check()
      var gitOk = within(3000, function() { return updGood.updatable })
      updGood.destroy()
      sh('rm -rf "' + harness.folder + '/plugins/grvc.stonks-gitok"')

      var cacheBlocking = 0
      for (var oi = 0; oi < service.files.data.length; oi++) {
        var oc = service.files.data[oi]
        if (oc && "blockWrites" in oc && oc.blockWrites) cacheBlocking++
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
      harness.check("Updates defers .git/config until check(), and Updates, QuotesCache, and Sounds keep FileView I/O off the shell thread",
        updFileViews === 2 && updBlocking === 0 && deferredBeforeCheck && gitOk && cacheBlocking === 0 && soundsBlocking === 0 && leadMade,
        ["updFV=" + updFileViews, "updBlk=" + updBlocking, "deferred=" + deferredBeforeCheck, "gitOk=" + gitOk,
          "cacheBlk=" + cacheBlocking, "soundsBlk=" + soundsBlocking, "leadMade=" + leadMade].join(" | "))

      app.close()
      harness.finish()
    }
  }
}
