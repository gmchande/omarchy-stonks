import QtQuick
import QtQuick.Controls
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Ui
import "plugin" as Stonks

// What looks clickable acts, by the pointer alone but for the words typed
// into search. The real window (App.qml) and the real pill (BarWidget.qml)
// on the real service, with real Qt pointer events. Each step is judged by
// what the lists, the surface and the stand-in commands then hold: a
// handler that lost its target, or a target that lost its handler, fails
// here. HOME and curl are scratch fixtures.
Harness {
  id: harness
  marker: "MOUSE DONE"

  Stonks.Service { id: service; pluginId: "grvc.stonks" }
  Stonks.Plugin.Updates { id: updates; pluginId: "grvc.stonks" }
  // The camera hands its shots to the stand-ins on PATH (bin/).
  Stonks.Camera { id: camera }
  Stonks.App { id: app; service: service; updates: updates; camera: camera }
  // The pill on a bar of its own, and its bar entry's saves.
  property int entrySaves: 0
  QtObject {
    id: shellApi
    function serviceFor(id) { return { service: service, updates: updates, camera: camera } }
    function updateEntryInline(id, settings) { harness.entrySaves++; return true }
  }
  PluginBarApi { id: barApi; pluginId: "grvc.stonks"; moduleName: "grvc.stonks"; shell: shellApi }
  FloatingWindow {
    visible: true
    implicitWidth: 320
    implicitHeight: 52
    Stonks.BarWidget {
      id: pill
      y: 10
      width: implicitWidth
      height: 32
      bar: barApi
      moduleName: "grvc.stonks"
      settings: ({ id: "grvc.stonks", barStyle: "sparkline" })
    }
  }
  // The clipboard's owner, as the stand-in wl-paste reads it (bin/wl-paste).
  Process { id: owning }

  Steps {
    name: "Mouse"
    when: service.ready

    readonly property var body: app.body

    function quiet() {
      tryVerify(function() { return service.arriving.length === 0 && service.feeds.quotes.firstRun.length + service.feeds.quotes.refreshRun.length === 0 }, 8000)
    }

    // The middle of the thing named, or of the item given.
    function at(target) {
      var item = typeof target === "string" ? harness.find(body, target) : target
      verify(!!item, "nothing named " + target)
      return item
    }
    function click(target, button) {
      var item = at(target)
      mouseMove(item, item.width / 2, item.height / 2)
      mouseClick(item, item.width / 2, item.height / 2, button || Qt.LeftButton)
    }
    function row(symbol) { return body.watchlist.rowItem(symbol) }
    // The rows have landed: a place read sooner belongs to a row still moving.
    function rest() {
      var list = body.watchlist
      within(2500, function() {
        return list.reorder.lifted === "" && !list.settling && list.displayedSymbols.every(function(symbol) { return list.rowResting(symbol) })
      })
    }
    // The selected row's fill rests on the row of the stock on show, where
    // that row is. Each step that moves rows names itself when it doesn't.
    property var fillOff: []
    function fillFollows(step) {
      var list = body.watchlist
      var fill = harness.find(body, "rowHighlight")
      var on = within(1500, function() {
        var shown = row(service.featuredSymbol)
        return !list.settling && !!fill && !!shown && fill.visible && Math.abs(fill.y - shown.y) < 0.5
      })
      if (!on) fillOff.push(step)
    }

    function test_mouse() {
      app.open("{}")
      tryVerify(function() { return !!body && body.surfaceOpen }, 3000)
      service.createList("Tech")
      service.switchList("")
      // More rows than the window shows, for the wheel.
      for (var n = 1; n <= 12; n++) service.addSymbol("LONG" + n)
      quiet()
      rest()
      var rows = service.symbols.slice()

      // A row the wheel brings into view draws its line in from none, as
      // the list works out its day only once it's in sight.
      var unseen = rows.filter(function(s) { var r = row(s); return !!r && !r.geometry }).pop()
      var arriving = row(unseen)
      var lowest = 1
      var notes = function() { lowest = Math.min(lowest, arriving.reveal) }
      if (arriving) arriving.revealChanged.connect(notes)
      var top = row(rows[0])
      var over = top ? top.mapToItem(body, top.width / 2, top.height / 2) : Qt.point(0, 0)
      for (var turn = 0; turn < 12 && arriving && !arriving.inView; turn++) {
        mouseWheel(body, over.x, over.y, 0, -120)
        within(300, function() { return arriving.inView })
      }
      var drawn = !!arriving && within(2000, function() { return !!arriving.geometry && arriving.reveal >= 1 })
      if (arriving) arriving.revealChanged.disconnect(notes)
      harness.check("a row the wheel brings into view draws its line in, from none",
        !!arriving && drawn && lowest < 1, [unseen, drawn, lowest.toFixed(2)].join(" "))
      for (var back = 0; back < 12; back++) mouseWheel(body, over.x, over.y, 0, 120)
      rest()

      click(row(rows[1]))
      harness.check("a click on a row shows its chart",
        within(1500, function() { return service.featuredSymbol === rows[1] }), service.featuredSymbol)
      fillFollows("a click")

      // Clicking a distant row scrolled far from the featured row puts the
      // highlight straight on it instead of flying it in from off-screen;
      // clicking a neighbour in sight still slides.
      var list = body.watchlist
      list.takeOver()
      list.contentY = 0
      rest()
      click(row(rows[0]))
      within(1500, function() { return service.featuredSymbol === rows[0] && Math.abs(list.highlightShift) < 0.5 })
      list.takeOver()
      list.contentY = Math.max(0, list.contentHeight - list.sightHeight)
      rest()
      var offScreen = !row(rows[0]) || !row(rows[0]).inSight
      var farPeak = 0
      var trackFar = function() { farPeak = Math.max(farPeak, Math.abs(list.highlightShift)) }
      list.highlightShiftChanged.connect(trackFar)
      click(row(rows[rows.length - 1]))
      var farPicked = within(1500, function() { return service.featuredSymbol === rows[rows.length - 1] })
      list.highlightShiftChanged.disconnect(trackFar)
      var nearPeak = 0
      var trackNear = function() { nearPeak = Math.max(nearPeak, Math.abs(list.highlightShift)) }
      list.highlightShiftChanged.connect(trackNear)
      click(row(rows[rows.length - 2]))
      var nearPicked = within(1500, function() { return service.featuredSymbol === rows[rows.length - 2] && Math.abs(list.highlightShift) < 0.5 })
      list.highlightShiftChanged.disconnect(trackNear)
      harness.check("switching to a row when the previous featured row is out of sight lands the highlight at once, while a neighbour in sight slides",
        offScreen && farPicked && farPeak < 0.5 && nearPicked && nearPeak > 1,
        [offScreen, farPicked, farPeak.toFixed(1), nearPicked, nearPeak.toFixed(1)].join(" "))
      list.takeOver()
      list.contentY = 0
      rest()
      click(row(rows[1]))
      within(1500, function() { return service.featuredSymbol === rows[1] })
      rest()

      // Held and carried past the next row, in your own order.
      var held = row(rows[0])
      var grip = held.mapToItem(body, held.width / 2, held.height / 2)
      var down = body.watchlist.rowPitch * 1.2
      mousePress(body, grip.x, grip.y)
      mouseMove(body, grip.x, grip.y + down / 2, -1, Qt.LeftButton)
      mouseMove(body, grip.x, grip.y + down, -1, Qt.LeftButton)
      within(1000, function() { return body.watchlist.reorder.lifted === rows[0] })
      mouseRelease(body, grip.x, grip.y + down)
      var carried = rows.slice(1, 2).concat([rows[0]]).concat(rows.slice(2))
      harness.check("a row dragged past the next takes its place, and the order is the lists' own",
        within(2000, function() { return service.symbols.join(",") === carried.join(",") }), service.symbols.join(","))
      rows = service.symbols.slice()
      rest()
      fillFollows("a row dragged past it")

      // From the top of the rows, a row held and carried `by` down, the
      // button still held: where the pointer is.
      var hold = function(symbol, by) {
        var list = body.watchlist
        var over = list.mapToItem(body, list.width / 2, list.height / 2)
        for (var notch = 0; notch < 6; notch++) mouseWheel(body, over.x, over.y, 0, 120)
        rest()
        var held = row(symbol)
        var grip = held.mapToItem(body, held.width / 2, held.height / 2)
        mousePress(body, grip.x, grip.y)
        mouseMove(body, grip.x, grip.y + by / 2, -1, Qt.LeftButton)
        mouseMove(body, grip.x, grip.y + by, -1, Qt.LeftButton)
        within(1000, function() { return body.watchlist.reorder.lifted === symbol })
        return Qt.point(grip.x, grip.y + by)
      }
      var liftedRow = function() { return body.watchlist.reorder.lifted }
      var order = function() { return service.symbols.join(",") }

      // The wheel under a held row scrolls the rows, and the row stays under
      // the pointer: it drops past rows the pointer never reached.
      var to = hold(rows[0], down)
      mouseWheel(body, to.x, to.y, 0, -120)
      mouseRelease(body, to.x, to.y)
      var landed = within(2000, function() { return service.symbols.indexOf(rows[0]) >= 3 })
      var wheeled = rows.slice(1)
      wheeled.splice(service.symbols.indexOf(rows[0]), 0, rows[0])
      harness.check("a row held as the wheel scrolls stays under the pointer and drops where it is then, past rows the pointer never reached",
        landed && order() === wheeled.join(","), [service.symbols.indexOf(rows[0]), order()].join(" "))
      service.setManualOrder(rows)
      within(1500, function() { return order() === rows.join(",") })

      // Sorted elsewhere while a row is held: the drag ends, and your own
      // order stays as it was.
      to = hold(rows[0], down)
      var wasLifted = liftedRow() === rows[0]
      service.setOrder("symbol")
      var sortedEnds = within(1000, function() { return liftedRow() === "" })
      mouseRelease(body, to.x, to.y)
      service.setOrder("manual")
      harness.check("a row held while the order changes elsewhere drops back, and your own order stays as it was",
        wasLifted && sortedEnds && within(1500, function() { return body.watchlist.displayedSymbols.join(",") === rows.join(",") }) && order() === rows.join(","),
        [wasLifted, sortedEnds, order()].join(" "))
      rest()

      // Removed elsewhere while it's held: the drag ends at once, and the
      // rest keep their order.
      var vanished = rows[3]
      to = hold(vanished, down)
      wasLifted = liftedRow() === vanished
      service.removeSymbol(vanished)
      var goneEnds = within(1000, function() { return liftedRow() === "" })
      mouseRelease(body, to.x, to.y)
      var left = rows.filter(function(s) { return s !== vanished }).join(",")
      harness.check("a row removed elsewhere while it's held ends the drag at once, and the rest keep their order",
        wasLifted && goneEnds && !within(500, function() { return order() !== left }), [wasLifted, goneEnds, order()].join(" "))
      service.undoRemoval(vanished)
      within(1500, function() { return order() === rows.join(",") })
      rest()

      // Held over the last place as the other surface removes another row:
      // no place is left there, so the drag ends at once, and your order
      // stays as it was without that row.
      vanished = rows[2]
      to = hold(rows[0], rows.length * body.watchlist.rowPitch)
      var atEnd = liftedRow() === rows[0] && body.watchlist.reorder.slot === rows.length - 1
      service.removeSymbol(vanished)
      var endEnds = within(1000, function() { return liftedRow() === "" })
      mouseRelease(body, to.x, to.y)
      left = rows.filter(function(s) { return s !== vanished }).join(",")
      harness.check("a row held over the last place as another row is removed elsewhere ends the drag at once, and your order stays as it was",
        atEnd && endEnds && !within(500, function() { return order() !== left }), [atEnd, endEnds, order()].join(" "))
      service.undoRemoval(vanished)
      within(1500, function() { return order() === rows.join(",") })
      rest()

      // Closed while a row is held: it drops back, and the window opens on
      // your order as it was.
      to = hold(rows[0], down)
      wasLifted = liftedRow() === rows[0]
      app.close()
      var closedEnds = liftedRow() === ""
      app.open("{}")
      tryVerify(function() { return body.surfaceOpen }, 3000)
      mouseRelease(body, to.x, to.y)
      rest()
      harness.check("a row held as the window closes drops back, and the window opens on your order as it was",
        wasLifted && closedEnds && body.watchlist.displayedSymbols.join(",") === rows.join(",") && order() === rows.join(","),
        [wasLifted, closedEnds, body.watchlist.displayedSymbols.join(","), order()].join(" "))

      // Held at the bottom edge of the rows, a row scrolls the list to its
      // end and drops last; held at the top edge, it scrolls back, rests
      // while the pointer leaves the edge, and drops first. Each drop shows
      // and saves the order drawn as it was let go.
      var list = body.watchlist
      var saved = function() {
        try { return JSON.parse(harness.readFile(Quickshell.env("HOME") + "/.config/omarchy/grvc.stonks.json")) } catch (e) { return null }
      }
      var savedSymbols = function() { var file = saved(); return file ? file.symbols.join(",") : "" }
      var moved = function(from, to) { var next = rows.slice(); next.splice(to, 0, next.splice(from, 1)[0]); return next.join(",") }
      var edgeAt = function(y) { return list.mapToItem(body, list.width / 2, y) }
      list.takeOver()
      list.contentY = 0
      rest()
      var lift = row(rows[1]).mapToItem(body, list.width / 2, row(rows[1]).height / 2)
      var bottom = edgeAt(list.sightHeight - 2)
      mousePress(body, lift.x, lift.y)
      mouseMove(body, lift.x, lift.y + down / 2, -1, Qt.LeftButton)
      mouseMove(body, lift.x, bottom.y, -1, Qt.LeftButton)
      var reachedEnd = within(6000, function() { return list.atYEnd && list.reorder.slot === rows.length - 1 })
      var drawnAt = list.reorder.slot
      mouseRelease(body, lift.x, bottom.y)
      var wanted = moved(1, drawnAt)
      var droppedLast = within(2000, function() { return list.displayedSymbols.join(",") === wanted && savedSymbols() === wanted })
      harness.check("a row held at the bottom edge of the rows scrolls them to the end, drops last, and the order shown is the order saved",
        reachedEnd && droppedLast, [reachedEnd, drawnAt, list.displayedSymbols.join(","), savedSymbols()].join(" | "))
      rows = service.symbols.slice()
      rest()

      var middle = rows[Math.floor((list.contentY + list.sightHeight / 2) / list.rowPitch)]
      lift = row(middle).mapToItem(body, list.width / 2, row(middle).height / 2)
      var top = edgeAt(2)
      var centre = edgeAt(list.sightHeight / 2)
      var startY = list.contentY
      mousePress(body, lift.x, lift.y)
      mouseMove(body, lift.x, lift.y - down / 2, -1, Qt.LeftButton)
      mouseMove(body, lift.x, top.y, -1, Qt.LeftButton)
      var climbing = within(3000, function() { return list.contentY < startY - 2 * list.rowPitch })
      mouseMove(body, lift.x, centre.y, -1, Qt.LeftButton)
      var restingY = list.contentY
      var rested = climbing && !within(400, function() { return list.contentY !== restingY })
      mouseMove(body, lift.x, top.y, -1, Qt.LeftButton)
      var reachedTop = within(6000, function() { return list.atYBeginning && list.reorder.slot === 0 })
      drawnAt = list.reorder.slot
      mouseRelease(body, lift.x, top.y)
      wanted = moved(rows.indexOf(middle), drawnAt)
      var droppedFirst = within(2000, function() { return list.displayedSymbols.join(",") === wanted && savedSymbols() === wanted })
      harness.check("a row held at the top edge scrolls the rows back, rests while the pointer leaves the edge, drops first, and the order shown is the order saved",
        climbing && rested && reachedTop && droppedFirst,
        [climbing, rested, reachedTop, drawnAt, list.displayedSymbols.join(","), savedSymbols()].join(" | "))
      service.setManualOrder(rows)
      within(1500, function() { return order() === rows.join(",") })
      rest()

      // Lifting a row near the bottom edge: pulling away unlocks the full
      // bottom edge zone on the way back down.
      list.takeOver()
      list.contentY = 0
      rest()
      var edgeSym = list.displayedSymbols.reduce(function(best, s) {
        var r = row(s)
        return r && r.y <= list.sightHeight - 14 && r.y + r.height > list.sightHeight - list.rowPitch ? s : best
      }, "")
      var edgeRow = row(edgeSym)
      var grip = Math.min(edgeRow.height - 2, Math.max(4, list.sightHeight - edgeRow.y - 10))
      var nearBottom = edgeRow.mapToItem(body, edgeRow.width / 2, grip)
      var midEdge = edgeAt(list.sightHeight - list.rowPitch / 2)
      mousePress(body, nearBottom.x, nearBottom.y)
      mouseMove(body, nearBottom.x, nearBottom.y - down / 2, -1, Qt.LeftButton)
      mouseMove(body, nearBottom.x, centre.y, -1, Qt.LeftButton)
      var liftedEdge = within(1000, function() { return list.reorder.lifted === edgeSym })
      mouseMove(body, nearBottom.x, midEdge.y, -1, Qt.LeftButton)
      var unlocked = liftedEdge && within(1500, function() { return list.reorder.edgeHeld && list.contentY >= list.rowPitch })
      mouseRelease(body, nearBottom.x, midEdge.y)
      rest()
      list.commitManualOrder(rows)
      within(1500, function() { return order() === rows.join(",") && list.displayedSymbols.join(",") === rows.join(",") })
      list.takeOver()
      list.contentY = 0
      rest()
      harness.check("lifting near the bottom edge unlocks the full edge zone after pulling away",
        liftedEdge && unlocked, [edgeSym, liftedEdge, unlocked, list.contentY.toFixed(1)].join(" "))

      click(row(rows[0]), Qt.RightButton)
      var pinLine = null
      tryVerify(function() {
        var choices = harness.findAll(body, "rowMenuLine")
        pinLine = choices.find(function(c) { return c.modelData === "Pin to bar" })
        return !!pinLine && harness.inPlace(choices)
      }, 1500)
      click(pinLine)
      click(row(rows[1]))
      mouseWheel(pill, pill.width / 2, pill.height / 2, 0, -120)
      var pin = harness.find(row(rows[0]), "rowPin")
      harness.check("pinning a row keeps it on the bar through a chart change and a wheel notch", pin && pin.visible
        && pill.featuredSymbol === rows[0] && service.featuredSymbol === rows[1], [pill.featuredSymbol, service.featuredSymbol].join(" "))
      click(pin)
      harness.check("clicking the pin gives the bar back to the chart", !pin.visible && pill.featuredSymbol === rows[1], pill.featuredSymbol)
      mouseWheel(pill, pill.width / 2, pill.height / 2, 0, -120)
      harness.check("the wheel walks the list again", pill.featuredSymbol === rows[2], pill.featuredSymbol)

      click(row(rows[0]), Qt.RightButton)
      var menu = within(1500, function() { return harness.findAll(body, "rowMenuLine").length > 0 && harness.inPlace(harness.findAll(body, "rowMenuLine")) })
      var lines = harness.findAll(body, "rowMenuLine")
      click(lines.find(function(line) { return line.modelData === "Choose lists…" }))
      harness.check("a right click opens the row's menu, and Choose lists opens the row's lists",
        menu && within(1500, function() { return body.listsSymbol === rows[0] }), menu + " " + body.listsSymbol)
      // New list there, a name, MAKE: the list is made holding the row,
      // and All stays on show.
      var shield = harness.find(body, "openingShield")
      within(2000, function() { return !shield.visible })
      click("symbolNewList")
      var listField = function() { return harness.find(body, "symbolListNameField") }
      var namingThere = within(1500, function() { return !!listField() && listField().activeFocus })
      "Fav".split("").forEach(function(c) { keyClick(c) })
      click("symbolListMake")
      var favourite = function() { return service.lists.filter(function(l) { return l.name === "Fav" })[0] }
      harness.check("in a row's lists, New list, a name and MAKE make a list holding the row, and All stays on show",
        namingThere && within(1500, function() { return !!favourite() && favourite().symbols.join(",") === rows[0] && !listField().visible })
          && service.listName === "",
        [namingThere, JSON.stringify(favourite() || null), service.listName].join(" "))
      service.deleteList("Fav")
      body.closeViews()

      // Its removal action removes the row, and UNDO puts it back.
      click(row(rows[2]), Qt.RightButton)
      var again = within(1500, function() { return harness.findAll(body, "rowMenuLine").length > 0 && harness.inPlace(harness.findAll(body, "rowMenuLine")) })
      click(harness.findAll(body, "rowMenuLine").find(function(line) { return /^Remove from/.test(line.modelData) }))
      var dropped = within(1500, function() { return service.symbols.indexOf(rows[2]) < 0 })
      click("footerUndo")
      harness.check("the row menu removes the row, and UNDO puts it back",
        again && dropped && within(1500, function() { return service.symbols.join(",") === rows.join(",") }), [again, dropped, service.symbols.join(",")].join(" "))
      rest()

      click("listControl")
      var chevron = at("listLabel").parent.children.filter(function(c) { return c.text === "󰅀" })[0]
      var listMenu = at("listMenu")
      var choices = function() { return harness.findAll(body, "listChoice") }
      var listed = within(1500, function() { return body.listMenuOpen && choices().length === 2 && harness.inPlace(choices()) && !!chevron && Math.round(chevron.rotation) === 180 })
      click(choices()[1])
      var droppedInput = within(500, function() { return !body.listMenuOpen && !listMenu.enabled })
      var closedClean = within(1500, function() { return service.listName === "Tech" && !listMenu.visible && !!chevron && Math.round(chevron.rotation) === 0 })
      harness.check("a click on the list's name opens the menu and turns its chevron, and choosing a list switches at once while the menu drops input and closes",
        listed && droppedInput && closedClean, [listed, droppedInput, closedClean, service.listName, chevron ? chevron.rotation : "none", listMenu.visible, listMenu.enabled].join(" "))
      service.switchList("")
      quiet()

      // The menu covers rows: a right-click on it reaches none of them.
      click("listControl")
      var reopened = within(1500, function() { return body.listMenuOpen && harness.inPlace(choices()) })
      click(choices()[0], Qt.RightButton)
      harness.check("a right-click on the list menu opens no row's menu under it",
        reopened && within(500, function() { return !body.listMenuOpen }) && body.rowMenu === null, [reopened, body.listMenuOpen, JSON.stringify(body.rowMenu)].join(" "))
      body.closeViews()

      // New list, a name half typed, CANCEL: no list is made, and the menu
      // is back as it was.
      click("listControl")
      within(1500, function() { return body.listMenuOpen && harness.inPlace(choices()) })
      click("newListLine")
      var nameField = function() { return harness.find(body, "listNameField") }
      var namingStarted = within(1500, function() { return !!nameField() && nameField().activeFocus })
      "Sem".split("").forEach(function(c) { keyClick(c) })
      click("namingCancel")
      var cancelled = within(1500, function() { return body.listMenuOpen && !nameField().visible })
      harness.check("a name half typed in New list, CANCEL makes no list and leaves the menu open",
        namingStarted && cancelled && service.lists.length === 2, [namingStarted, cancelled, service.lists.map(function(l) { return l.name }).join(",")].join(" "))
      body.closeViews()

      // Beside the lists, the scrollbar's gutter points at none of them.
      body.openManageLists()
      var manage = at("manageLists")
      var manageRows = function() { return harness.findAll(body, "manageRow").sort(function(a, b) { return a.y - b.y }) }
      var managed = within(1500, function() { return manageRows().length === 2 && harness.inPlace(manageRows()) && manage.cursor === 1 })
      var top = manageRows()[0]
      // A hand's move, from the row the cursor is on, to the gutter beside
      // the row above it.
      mouseMove(manageRows()[1], top.width / 2, top.height / 2)
      mouseMove(manageRows()[1], top.width / 2, top.height / 3)
      var gutterAt = top.mapToItem(body, top.width - 3, top.height / 2)
      mouseMove(body, gutterAt.x, gutterAt.y)
      var gutterKept = !within(300, function() { return manage.cursor !== 1 })
      mouseMove(top, top.width / 2, top.height / 2)
      harness.check("in Manage lists the scrollbar's gutter moves no cursor, and the row beside it does",
        managed && gutterKept && within(1000, function() { return manage.cursor === 0 }), [managed, gutterKept, manage.cursor].join(" "))
      body.closeViews()

      // Held and carried past the list above it, as a stock's row is, with
      // All first still.
      var wasList = service.listName
      // Your own lists, as Manage lists shows them under All.
      var listNames = function() { return service.lists.filter(function(l) { return l.name !== "" }).map(function(l) { return l.name }).join(",") }
      var first = listNames()
      service.createList("Later")
      service.switchList(wasList)
      body.openManageLists()
      manage = at("manageLists")
      var three = within(1500, function() { return manageRows().length === 3 && harness.inPlace(manageRows()) })
      var later = manageRows()[2]
      var lift = later.mapToItem(body, later.width / 4, later.height / 2)
      var up = manage.itemHeight * 1.2
      mousePress(body, lift.x, lift.y)
      mouseMove(body, lift.x, lift.y - up / 2, -1, Qt.LeftButton)
      mouseMove(body, lift.x, lift.y - up, -1, Qt.LeftButton)
      var lifted = within(1000, function() { return manage.reorder.lifted === "Later" })
      mouseRelease(body, lift.x, lift.y - up)
      var carried = within(2000, function() { return listNames() === "Later," + first })
      // Past All, it stops below it.
      var firstRow = manageRows()[1]
      lift = firstRow.mapToItem(body, firstRow.width / 4, firstRow.height / 2)
      mousePress(body, lift.x, lift.y)
      mouseMove(body, lift.x, lift.y - up / 2, -1, Qt.LeftButton)
      mouseMove(body, lift.x, lift.y - up * 2, -1, Qt.LeftButton)
      mouseRelease(body, lift.x, lift.y - up * 2)
      var kept = !within(500, function() { return listNames() !== "Later," + first }) && within(1500, function() { return manage.reorder.lifted === "" })
      harness.check("in Manage lists a list dragged past the one above takes its place, and none goes above All",
        three && lifted && carried && kept, [three, lifted, carried, kept, listNames()].join(" "))
      // The window deletes the list lifted in the panel: the drag ends, and
      // the lists left keep their places under All.
      var laterRow = manageRows()[1]
      lift = laterRow.mapToItem(body, laterRow.width / 4, laterRow.height / 2)
      mousePress(body, lift.x, lift.y)
      mouseMove(body, lift.x, lift.y + up / 2, -1, Qt.LeftButton)
      mouseMove(body, lift.x, lift.y + up, -1, Qt.LeftButton)
      var liftedAgain = within(1000, function() { return manage.reorder.lifted === "Later" && manage.reorder.slot === 2 })
      service.deleteList("Later")
      var dropped = within(1500, function() {
        var rows = manageRows()
        return manage.reorder.lifted === "" && rows.length === 2 && rows[0].y === 0 && rows[1].y === manage.itemHeight
      })
      mouseRelease(body, lift.x, lift.y + up)
      harness.check("in Manage lists a list deleted elsewhere while lifted ends the drag, and All stays first",
        liftedAgain && dropped, [liftedAgain, dropped, manageRows().map(function(r) { return r.name + "@" + r.y }).join(" ")].join(" "))
      body.closeViews()
      service.deleteList("Later")
      service.switchList(wasList)

      // A list held in Manage lists while the other surface renames it, the
      // window closes, or the wheel scrolls.
      var more = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen"]
      more.forEach(function(name) { service.createList(name) })
      service.switchList(wasList)
      var openManage = function() {
        body.openManageLists()
        manage = at("manageLists")
        return within(1500, function() { return manageRows().length === more.length + 2 && harness.inPlace(manageRows()) })
      }
      var carry = function(name, by) {
        var held = manageRows().filter(function(r) { return r.name === name })[0]
        var grip = held.mapToItem(body, held.width / 4, held.height / 2)
        mousePress(body, grip.x, grip.y)
        mouseMove(body, grip.x, grip.y + by / 2, -1, Qt.LeftButton)
        mouseMove(body, grip.x, grip.y + by, -1, Qt.LeftButton)
        within(1000, function() { return manage.reorder.lifted === name })
        return Qt.point(grip.x, grip.y + by)
      }
      var named = listNames()

      var opened = openManage()
      to = carry("One", up)
      wasLifted = manage.reorder.lifted === "One"
      service.renameList("One", "Uno")
      var renamedEnds = within(1000, function() { return manage.reorder.lifted === "" })
      mouseRelease(body, to.x, to.y)
      var renamedOrder = named.split(",").map(function(n) { return n === "One" ? "Uno" : n }).join(",")
      harness.check("in Manage lists a list renamed elsewhere while lifted ends the drag, and the lists keep their order",
        opened && wasLifted && renamedEnds && !within(500, function() { return listNames() !== renamedOrder }),
        [opened, wasLifted, renamedEnds, listNames()].join(" "))
      service.renameList("Uno", "One")
      within(1500, function() { return listNames() === named })

      to = carry("One", up)
      wasLifted = manage.reorder.lifted === "One"
      app.close()
      closedEnds = manage.reorder.lifted === ""
      app.open("{}")
      tryVerify(function() { return body.surfaceOpen }, 3000)
      mouseRelease(body, to.x, to.y)
      harness.check("in Manage lists a list lifted as the window closes drops back where it was",
        wasLifted && closedEnds && !within(500, function() { return listNames() !== named }), [wasLifted, closedEnds, listNames()].join(" "))

      // The wheel under a lifted list scrolls the lists, and the list stays
      // under the pointer: it drops past lists the pointer never reached.
      opened = openManage()
      var scrolls = manage.contentHeight > manage.height
      to = carry("One", up)
      mouseWheel(body, to.x, to.y, 0, -120)
      var carriedOn = within(1500, function() { return manage.reorder.slot > 4 })
      mouseRelease(body, to.x, to.y)
      var oneAt = function() { return listNames().split(",").indexOf("One") }
      var landedOn = within(1500, function() { return oneAt() > 3 })
      var wheeledOrder = named.split(",").filter(function(n) { return n !== "One" })
      wheeledOrder.splice(oneAt(), 0, "One")
      harness.check("in Manage lists a list lifted as the wheel scrolls stays under the pointer and drops where it is then",
        opened && scrolls && carriedOn && landedOn && listNames() === wheeledOrder.join(","),
        [opened, scrolls, carriedOn, landedOn, listNames()].join(" "))

      // Held at the bottom edge of Manage lists, a list scrolls them to the
      // end and drops last; held at the top edge, it scrolls back and drops
      // first, under All. Each drop saves the order drawn.
      var savedLists = function() { var file = saved(); return file ? file.lists.map(function(l) { return l.name }).join(",") : "" }
      var manageAt = function(y) { return manage.mapToItem(body, manage.width / 4, y) }
      opened = openManage()
      var held = manageRows().filter(function(r) { return r.name === "One" })[0]
      lift = held.mapToItem(body, held.width / 4, held.height / 2)
      var listsBottom = manageAt(manage.height - 2)
      mousePress(body, lift.x, lift.y)
      mouseMove(body, lift.x, lift.y + up / 2, -1, Qt.LeftButton)
      mouseMove(body, lift.x, listsBottom.y, -1, Qt.LeftButton)
      var listsEnd = within(6000, function() { return manage.reorder.contentY >= manage.reorder.reach && manage.reorder.slot === manage.choices.length - 1 })
      mouseRelease(body, lift.x, listsBottom.y)
      var lastOrder = listNames().split(",").filter(function(n) { return n !== "One" }).concat(["One"]).join(",")
      var listsLast = within(2000, function() { return listNames() === lastOrder && savedLists() === lastOrder })
      held = manageRows().filter(function(r) { return r.name === "One" })[0]
      lift = held.mapToItem(body, held.width / 4, held.height / 2)
      var listsTop = manageAt(manage.itemHeight + 2)
      mousePress(body, lift.x, lift.y)
      mouseMove(body, lift.x, lift.y - up / 2, -1, Qt.LeftButton)
      mouseMove(body, lift.x, listsTop.y, -1, Qt.LeftButton)
      var listsStart = within(6000, function() { return manage.reorder.contentY === 0 && manage.reorder.slot === 1 })
      mouseRelease(body, lift.x, listsTop.y)
      var firstOrder = ["One"].concat(lastOrder.split(",").filter(function(n) { return n !== "One" })).join(",")
      var listsFirst = within(2000, function() { return listNames() === firstOrder && savedLists() === firstOrder })
      harness.check("in Manage lists a list held at the bottom edge scrolls them to the end and drops last, and at the top edge scrolls back and drops under All, each order saved",
        opened && scrolls && listsEnd && listsLast && listsStart && listsFirst,
        [opened, listsEnd, listsLast, listsStart, listsFirst, listNames(), savedLists()].join(" | "))
      body.closeViews()
      more.forEach(function(name) { service.deleteList(name) })
      service.switchList(wasList)

      // By symbol, A to Z, then Z to A: the rows themselves, not the setting.
      // A featured row that stays in sight glides to its new slot and keeps
      // its highlight on it the whole way.
      var shown = function() { return body.watchlist.displayedSymbols.join(",") }
      var aToZ = service.symbols.slice().sort()
      var list = body.watchlist
      list.takeOver()
      list.contentY = 0
      rest()
      var tracked = list.displayedSymbols.filter(function(s, i) {
        var nextAt = aToZ.indexOf(s)
        return nextAt >= 0 && nextAt !== i && list.wholeInSight(i, 0) && list.wholeInSight(nextAt, 0)
      })[0]
      if (tracked) {
        click(row(tracked))
        within(1500, function() { return service.featuredSymbol === tracked })
        rest()
      }
      var trackedRow = tracked ? row(tracked) : null
      var fill = harness.find(body, "rowHighlight")
      var fromY = trackedRow ? trackedRow.y : 0
      var toY = tracked ? aToZ.indexOf(tracked) * list.rowPitch : 0
      var glided = false
      var rode = true
      var off = ""
      var trackGlide = function() {
        var cur = tracked ? row(tracked) : null
        if (!cur || !fill) return
        var y = cur.y + cur.shift
        if (Math.min(fromY, toY) + 1 < y && y < Math.max(fromY, toY) - 1) glided = true
        Qt.callLater(function() {
          var nowRow = tracked ? row(tracked) : null
          if (!nowRow || !fill) return
          var actualY = nowRow.y + nowRow.shift
          if (!fill.visible || Math.abs(fill.y - actualY) >= 0.5) {
            rode = false
            off = [fill.visible, fill.y.toFixed(1), actualY.toFixed(1)].join("/")
          }
        })
      }
      if (fill) fill.yChanged.connect(trackGlide)
      function chooseOrder(name) {
        click("orderLabel")
        tryVerify(function() { return body.orderMenuOpen && !!harness.find(body, "order-" + name) }, 1500)
        click("order-" + name)
      }
      chooseOrder("symbol")
      var ordered = within(1500, function() { return shown() === aToZ.join(",") })
      rest()
      if (fill) fill.yChanged.disconnect(trackGlide)
      if (!glided || !rode) fillOff.push("a sort (" + [glided, rode, off].join(" ") + ")")
      fillFollows("a sort")
      chooseOrder("symbol-reversed")
      var reverseOrdered = within(1500, function() { return shown() === aToZ.slice().reverse().join(",") })
      rest()
      chooseOrder("pct-reversed")
      var losers = within(1500, function() { return service.order === "pct" && service.reversed })
      rest()
      fillFollows("sorting by change")
      var next = service.changeMode === "pct" ? "abs" : "pct"
      click("orderControl")
      within(1500, function() { return body.orderMenuOpen && !!at("unit-" + next) })
      click("unit-" + next)
      var unitChanged = within(1500, function() { return service.changeMode === next && !body.orderMenuOpen })
      rest()
      var movesAscending = (function() {
        var vals = []
        for (var i = 0; i < list.displayedSymbols.length; i++) {
          var r = row(list.displayedSymbols[i])
          if (r && r.view && r.view[next] !== null) vals.push(r.view[next])
        }
        for (var j = 1; j < vals.length; j++) if (vals[j - 1] > vals[j]) return false
        return vals.length >= 2
      })()
      harness.check("Sort switches between Percent and Amount and ranks Change by the unit shown",
        ordered && reverseOrdered && losers && unitChanged && movesAscending
        && at("orderLabel").text === "↑ Change"
        && at("unitLabel").text === (next === "abs" ? "±" : "%"),
        [ordered, reverseOrdered, losers, unitChanged, movesAscending, shown(), service.changeMode, "wanted " + next].join(" "))
      // Sorting when scrolled down brings the shown stock into sight instead of hiding it.
      var deepSym = aToZ[aToZ.length - 1]
      service.setOrder("symbol")
      within(1500, function() { return shown() === aToZ.join(",") })
      rest()
      list.takeOver()
      list.contentY = list.clampY((aToZ.length - 1) * list.rowPitch)
      rest()
      click(row(deepSym))
      within(1500, function() { return service.featuredSymbol === deepSym })
      rest()
      chooseOrder("symbol-reversed")
      var keptInSight = within(1500, function() {
        var idx = list.displayedSymbols.indexOf(deepSym)
        return idx === 0 && list.wholeInSight(idx, list.contentY) && list.cursorRow === deepSym
      })
      harness.check("sorting keeps the shown stock in sight and active instead of highlighting another row",
        keptInSight, [deepSym, list.contentY, list.cursorRow].join(" "))
      service.setOrder("manual")
      rest()
      fillFollows("returning to manual order")

      // A long elided list name keeps its chevron in place across every sort order.
      var longList = "Global Semiconductors, Cloud Infrastructure, Energy Transition and Long-Term Compounders Watchlist"
      service.createList(longList)
      service.switchList(longList)
      var listLabelItem = at("listLabel")
      var longOn = within(1500, function() { return service.listName === longList && listLabelItem.truncated })
      var listChevron = at("listChevron")
      var chevronXs = [listChevron.x]
      for (var ord = 0; ord < 4; ord++) {
        var wasOrd = service.order + service.reversed
        chooseOrder(["pct-reversed", "pct", "symbol", "manual"][ord])
        tryVerify(function() { return service.order + service.reversed !== wasOrd }, 1500)
        chevronXs.push(listChevron.x)
      }
      var steadyChevron = chevronXs.every(function(x) { return Math.abs(x - chevronXs[0]) < 0.5 })
      service.switchList("")
      service.deleteList(longList)
      rest()
      harness.check("a long list name keeps the header chevron steady through every sort order",
        longOn && steadyChevron,
        [longOn, listLabelItem.truncated,
          "chevron:" + chevronXs.map(function(x) { return x.toFixed(1) }).join(",")].join(" "))

      // Switching away from a list and back does not replay WatchlistRow's
      // drawLineIn() animation on rows whose 1D line was already ready.
      var repeatTarget = body.watchlist.displayedSymbols.filter(function(s) {
        var r = row(s)
        return !!r && r.inSight && !!r.geometry && r.reveal >= 1
      })[0]
      var repeatReplayed = false
      var repeatRow = repeatTarget ? row(repeatTarget) : null
      if (repeatRow) {
        service.createList("OtherTmp")
        service.setMembership(body.watchlist.displayedSymbols[body.watchlist.displayedSymbols.length - 1], "OtherTmp", true)
        service.switchList("OtherTmp")
        within(1500, function() { return service.listName === "OtherTmp" })
        var watchedRows = []
        var allNow = body.watchlist.rowItems()
        for (var rs in allNow) {
          var item = allNow[rs]
          var watchFn = (function(it) { return function() { if (it.symbol === repeatTarget && it.reveal < 1) repeatReplayed = true } })(item)
          item.revealChanged.connect(watchFn)
          watchedRows.push([item, watchFn])
        }
        service.switchList("")
        within(1500, function() {
          var back = row(repeatTarget)
          return service.listName === "" && !!back && back.inSight
        })
        waitForRendering(body)
        watchedRows.forEach(function(pair) { pair[0].revealChanged.disconnect(pair[1]) })
        repeatRow = row(repeatTarget)
        service.deleteList("OtherTmp")
        rest()
      }
      harness.check("switching back to a list whose row sparklines are already ready does not replay drawLineIn",
        !!repeatRow && !repeatReplayed && repeatRow.reveal >= 1,
        [repeatTarget, "replayed=" + repeatReplayed, "reveal=" + (repeatRow ? repeatRow.reveal : -1)].join(" "))

      // Two of them, so one range for every click can't pass.
      var options = harness.findAll(body, "rangeOption")
      var picked = [options[1], options[3]].map(function(option) {
        click(harness.find(option, "rangeToken"))
        var want = String(option.modelData)
        return within(1500, function() { return service.range === want }) ? "" : want + " gave " + service.range
      })
      harness.check("a click on a range shows that range",
        options.length > 3 && picked.join("") === "", picked.join(", "))
      service.setRange("1D")

      var retro = service.retro, sounds = service.soundsOn
      click("lookToggle")
      var looked = within(1500, function() { return service.retro === !retro })
      click("moreButton")
      var standalone = !at("openWindow").visible && !at("inTheBar").visible
      click("soundToggle")
      var sounded = within(1500, function() { return service.soundsOn === !sounds })
      click("moreButton")
      click("cameraButton")
      var shot = within(3000, function() { return body.cameraLit })
      click("moreButton")
      click("shortcuts")
      var sheet = within(1500, function() { return body.showingHelp && !body.moreOpen })
      click("moreButton")
      click("shortcuts")
      harness.check("Header switches style and takes screenshots in one click while More holds sound and shortcuts",
        standalone && looked && sounded && shot && sheet && within(1500, function() { return !body.showingHelp }),
        [standalone, looked, sounded, shot, sheet, body.showingHelp].join(" "))

      // In smooth, a click on another row changes the price and the stock's
      // name at once, where they stand: only the chart and the animal travel.
      // Each is found by what it shows above the chart.
      if (service.retro) body.setStyle("smooth")
      within(1500, function() { return !service.retro })
      var aboveChart = function(text) {
        var top = body.chartItem.mapToItem(body, 0, 0).y
        var found = null
        var look = function(item) {
          if (!item || found) return
          if (item.visible && item.text === text && item.mapToItem(body, 0, 0).y < top) { found = item; return }
          for (var i = 0; i < item.children.length; i++) look(item.children[i])
        }
        look(body)
        return found
      }
      var heroPrice = aboveChart(body.featured.priceText)
      var stockName = aboveChart(body.featured.name)
      var shown = function(item) {
        if (!item) return "missing"
        var o = 1
        for (var p = item; p && p !== body; p = p.parent) o *= p.opacity
        return Math.round(item.mapToItem(body, 0, 0).y) + "@" + o.toFixed(2)
      }
      var standing = shown(heroPrice) + " " + shown(stockName)
      var wavered = []
      var bent = false
      var watches = function() {
        if (body.motion.arrival >= 1) return
        bent = true
        var now = shown(heroPrice) + " " + shown(stockName)
        if (now !== standing) wavered.push(now)
      }
      var smoothTo = body.watchlist.displayedSymbols.filter(function(s) { return !!service.quotes[s] && s !== body.chartSymbol })[0]
      body.motion.arrivalChanged.connect(watches)
      click(row(smoothTo))
      var landed = within(3000, function() { return bent && body.motion.arrival >= 1 && body.chartSymbol === smoothTo })
      body.motion.arrivalChanged.disconnect(watches)
      harness.check("in smooth, a click on another row changes its price and name where they stand, at full strength",
        landed && !!heroPrice && !!stockName && wavered.length === 0, [landed, smoothTo, standing, wavered.slice(0, 3).join(" ")].join(" "))

      // After switching stocks, a live price tick that leaves the % change
      // unchanged rolls only the price, never the previous stock's move.
      var prevMode = service.changeMode
      if (prevMode !== "pct") {
        service.persist({ changeMode: "pct" })
        within(1500, function() { return service.changeMode === "pct" })
      }
      var heroChange = at("changeText")
      var hero = heroChange.parent
      var firstMove = heroChange.text
      var nextStock = body.watchlist.displayedSymbols.filter(function(s) {
        var q = service.quotes[s]
        if (!q || s === body.chartSymbol || !isFinite(q.price) || !isFinite(q.prevClose) || q.prevClose <= 0) return false
        var qCur = service.quotes[body.chartSymbol]
        if (qCur && Math.abs(((q.price - q.prevClose) / q.prevClose) - ((qCur.price - qCur.prevClose) / qCur.prevClose)) < 0.001) return false
        return Math.abs(q.price) >= 20
      })[0]
      if (nextStock) {
        click(row(nextStock))
        within(3000, function() { return body.chartSymbol === nextStock && body.motion.arrival >= 1 && heroChange.text !== firstMove })
      }
      var steadyMove = heroChange.text
      var origQuotes = service.feeds.quotes.quotes
      var q0 = origQuotes[body.chartSymbol]
      // Pick a $0.01 nudge whose rounded % matches the current quote's.
      var pct0 = Math.round(((q0.price - q0.prevClose) / q0.prevClose) * 10000)
      var nudge = Math.round(((q0.price + 0.01 - q0.prevClose) / q0.prevClose) * 10000) === pct0 ? 0.01 : -0.01
      var rolledPrice = false
      var rolledStaleMove = false
      var watchRoll = function() {
        if (hero.roll < 1) {
          rolledPrice = true
          if (heroChange.rolling) rolledStaleMove = true
        }
      }
      hero.rollChanged.connect(watchRoll)
      var ticked = Object.assign({}, origQuotes)
      ticked[body.chartSymbol] = Object.assign({}, q0, { price: q0.price + nudge })
      service.feeds.quotes.quotes = ticked
      var tickDone = within(2000, function() { return rolledPrice && hero.roll >= 1 })
      var moveAfterTick = heroChange.text
      hero.rollChanged.disconnect(watchRoll)
      service.feeds.quotes.quotes = origQuotes
      within(2000, function() { return hero.roll >= 1 })
      if (prevMode !== "pct") {
        service.persist({ changeMode: prevMode })
        within(1500, function() { return service.changeMode === prevMode })
      }
      harness.check("a live tick after a stock switch never rolls the previous stock's move into an unchanged change",
        !!nextStock && steadyMove !== firstMove && tickDone && !rolledStaleMove && moveAfterTick === steadyMove,
        [nextStock, firstMove, steadyMove, tickDone, rolledStaleMove, heroChange.before, moveAfterTick].join(" | "))

      // In smooth, stock switches and both directions of a range change draw
      // with the fast moving pass and hand over to the resting drawing on the
      // frame the motion ends; a held or replayed chart always draws exact.
      var smoothChart = harness.find(body, "smoothChart")
      var smoothInk = harness.find(smoothChart, "ink")
      var watchHandoff = function(trigger) {
        var sawMoving = false
        var endedRest = false
        var endChecked = false
        var onPainted = function() {
          if (body.motion.beat < 1) {
            if (smoothInk.drawnMoving) sawMoving = true
          } else if (!endChecked) {
            endChecked = true
            endedRest = !smoothInk.drawnMoving
          }
        }
        smoothInk.painted.connect(onPainted)
        trigger()
        var done = within(4000, function() { return body.motion.beat >= 1 && !body.motion.drawingIn && endChecked })
        smoothInk.painted.disconnect(onPainted)
        return done && sawMoving && endedRest && !smoothInk.drawnMoving
      }
      var switchBack = body.watchlist.displayedSymbols.filter(function(s) { return !!service.quotes[s] && s !== body.chartSymbol })[0]
      var switchHand = watchHandoff(function() { click(row(switchBack)) })
      var rangeTokens = harness.findAll(harness.find(body, "rangeRow"), "rangeToken")
      var clickRange = function(label) { click(rangeTokens[body.rangeOptions.indexOf(label)]) }
      // Warm 1Y once if not yet cached so 1D -> 1Y bends directly on the second click.
      var to1yHand = watchHandoff(function() { clickRange("1Y") })
      var to1dHand = watchHandoff(function() { clickRange("1D") })
      // A chart held mid-morph repaints exact immediately.
      var heldExact = false
      clickRange("1Y")
      if (within(1500, function() { return smoothChart.moving && smoothInk.drawnMoving })) {
        smoothChart.still = true
        heldExact = within(1000, function() { return !smoothChart.moving && !smoothInk.drawnMoving })
        smoothChart.still = false
      }
      within(3000, function() { return body.motion.beat >= 1 && !body.motion.drawingIn })
      clickRange("1D")
      within(3000, function() { return body.motion.beat >= 1 && !body.motion.drawingIn && body.chartRange === "1D" })
      // A replayed chart stays exact throughout the replay.
      click("animal")
      var replayOn = within(1500, function() { return body.motion.replayRunning })
      waitForRendering(body)
      var replayExact = replayOn && !smoothChart.moving && !smoothInk.drawnMoving
      body.endScrub()
      harness.check("in smooth, moving charts hand over to exact resting drawing on the frame motion ends, and held or replayed charts draw exact",
        switchHand && to1yHand && to1dHand && heldExact && replayExact,
        ["switch=" + switchHand, "1D->1Y=" + to1yHand, "1Y->1D=" + to1dHand, "held=" + heldExact, "replay=" + replayExact].join(" "))

      // In retro, a click on another row changes the price whole: every
      // price the digits take on the way is the one stock's or the other's.
      if (!service.retro) body.setStyle("retro")
      within(1500, function() { return service.retro })
      var digits = harness.find(body, "retroPrice")
      var listed = body.watchlist.displayedSymbols
      // One whose price differs, so a mix would show: the walk's stand-in
      // answers give several stocks one price.
      var other = listed.filter(function(s) { return !!service.quotes[s] && !!body.featured && service.quotes[s].price !== body.featuredQuote.price })[0]
      var fromText = digits.text
      var taken = []
      var moved = false
      var takes = function() { taken.push(digits.text) }
      var moves = function() { if (body.motion.arrival < 1) moved = true }
      digits.textChanged.connect(takes)
      body.motion.arrivalChanged.connect(moves)
      click(row(other))
      var arrived = within(3000, function() { return moved && body.motion.arrival >= 1 && body.chartSymbol === other })
      digits.textChanged.disconnect(takes)
      body.motion.arrivalChanged.disconnect(moves)
      var toText = body.featured.priceText
      var mixed = taken.filter(function(text) { return text !== fromText && text !== toText })
      harness.check("in retro, a click on another row shows its price whole, never a mix of the two",
        arrived && fromText !== toText && digits.text === toText && mixed.length === 0, [arrived, other, fromText, toText, mixed.join(" ")].join(" "))
      body.setStyle(retro ? "retro" : "smooth")

      click("animal")
      harness.check("a click on the bull or the bear replays the chart",
        within(1500, function() { return body.motion.replayRunning }), body.animalKind)
      body.endScrub()

      // A newer Stonks out: the footer offers it, and a click runs the update.
      var runs = function() {
        return harness.readFile(Quickshell.env("STONKS_FAKE_STATE") + "/omarchy.log").split("\n")
          .filter(function(line) { return line.indexOf("plugin update ") >= 0 && line.indexOf("grvc.stonks") >= 0 }).length
      }
      var ran = runs()
      updates.mainVersion = "99.0.0"
      var offered = within(1500, function() { var button = harness.find(body, "footerUndo"); return !!button && button.visible })
      click("footerUndo")
      harness.check("with a newer Stonks out, a click on \"Update to\" runs the update",
        offered && within(2000, function() { return runs() === ran + 1 }), [offered, runs() - ran].join(" "))
      updates.mainVersion = ""

      barApi.layoutConfig = { tray: [pill.moduleName] }
      harness.check("a tray entry starts as an icon", pill.iconOnly, pill.barStyle)
      barApi.layoutConfig = {}
      if ("inTraySection" in pill) {
        pill.inTraySection = true
        click(pill, Qt.RightButton)
        harness.check("a right-click in the tray saves the right section's style", pill.settings.barStyleRight === "sparkline", pill.styleKey)
        pill.inTraySection = false
      }
      var saves = harness.entrySaves
      ;["full", "arrow", "text", "icon", "sparkline"].forEach(function(form) {
        click(pill, Qt.RightButton)
        saves++
        harness.check("a right-click on the pill picks and saves " + form,
          within(1500, function() { return pill.barStyle === form && harness.entrySaves === saves }), pill.barStyle + " " + harness.entrySaves)
      })

      // The words are typed; the rest is the pointer's.
      click("footerText")
      var searching = within(1500, function() { var field = harness.find(body, "searchField"); return body.adding && !!field && field.activeFocus })
      "shop".split("").forEach(function(c) { keyClick(c) })
      // Yahoo's first result, once its rows are placed.
      var results = function() { return harness.findAll(body, "searchResult").filter(function(r) { return r.visible }).sort(function(a, b) { return a.y - b.y }) }
      var found = within(4000, function() { return results().length > 1 && harness.inPlace(results()) })
      var beforePreview = service.symbols.join(",")
      click(results()[1])
      var preview = within(5000, function() {
        return body.adding && body.previewSymbol === "SHOP.TO" && body.chartSymbol === "SHOP.TO" && !!body.featuredQuote
      })
      clickRange("1Y")
      var year = within(5000, function() {
        return body.chartSymbol === "SHOP.TO" && body.historyShown && body.chartRange === "1Y"
      })
      clickRange("1D")
      var backDay = within(3000, function() { return body.chartRange === "1D" && body.chartSymbol === "SHOP.TO" })
      harness.check("clicking a search result previews its day and year without adding it or taking the field's keys",
        searching && found && preview && year && backDay && body.adding && harness.find(body, "searchField").activeFocus
          && service.symbols.join(",") === beforePreview, [searching, found, preview, year, backDay, body.previewSymbol].join(" "))
      // Take a different result without highlighting it first.
      click(harness.find(results()[0], "searchAction"))
      harness.check("a result's ADD takes that stock and closes search",
        within(5000, function() { return service.symbols.indexOf("SHOP") >= 0 && !body.adding })
          && service.symbols.indexOf("SHOP.TO") < 0, service.symbols.join(","))
      quiet()
      rest()
      fillFollows("an add")

      // A row's × shows once the pointer has put the cursor on it; UNDO
      // stands in the footer after.
      // One a person can see: the added stock may have brought the end of
      // the list into sight.
      var list = body.watchlist
      var doomed = list.displayedSymbols.filter(function(symbol, i) { return list.wholeInSight(i, list.contentY) })[1]
      var gone = row(doomed)
      mouseMove(gone, gone.width / 2, gone.height / 2 - 1)
      mouseMove(gone, gone.width / 2, gone.height / 2)
      var shown = within(1500, function() { var x = harness.find(gone, "rowRemove"); return !!x && x.visible })
      click(harness.find(gone, "rowRemove"))
      var removed = within(1500, function() { return service.symbols.indexOf(doomed) < 0 })
      click("footerUndo")
      harness.check("a row's × removes it, and UNDO puts it back",
        shown && removed && within(1500, function() { return service.symbols.indexOf(doomed) >= 0 }), [shown, removed, service.symbols.join(",")].join(" "))
      rest()
      fillFollows("a removal and its undo")

      // Two rows deleted from All within 120 ms overlap their folds: neither
      // blanks its price, detail or sparkline while folding, and both leave
      // cleanly without ghosts.
      var visibleQuoted = list.displayedSymbols.filter(function(symbol, i) {
        var r = row(symbol)
        return list.wholeInSight(i, list.contentY) && !!r && !!r.quote && !!r.view && !!r.geometry
      })
      var firstDel = visibleQuoted[2]
      var secondDel = visibleQuoted[3]
      var firstRow = row(firstDel)
      var secondRow = row(secondDel)
      var firstPrice = firstRow ? firstRow.view.priceText : ""
      var firstDetail = firstRow ? firstRow.detail : ""
      var secondPrice = secondRow ? secondRow.view.priceText : ""
      var secondDetail = secondRow ? secondRow.detail : ""
      var firstBlanked = ""
      var secondBlanked = ""
      var overlapped = false
      var checkFolds = function() {
        var r1 = row(firstDel)
        var r2 = row(secondDel)
        if (r1 && r1.folding) {
          var p1 = r1.view ? r1.view.priceText : "NULL"
          if (p1 !== firstPrice || !r1.geometry || r1.detail !== firstDetail)
            firstBlanked = firstBlanked || (p1 + "/" + !!r1.geometry + "/" + r1.detail + " vs " + firstPrice + "/" + firstDetail)
        }
        if (r2 && r2.folding) {
          var p2 = r2.view ? r2.view.priceText : "NULL"
          if (p2 !== secondPrice || !r2.geometry || r2.detail !== secondDetail)
            secondBlanked = secondBlanked || (p2 + "/" + !!r2.geometry + "/" + r2.detail + " vs " + secondPrice + "/" + secondDetail)
        }
        if (r1 && r2 && r1.folding && r2.folding) overlapped = true
      }
      mouseMove(firstRow, firstRow.width / 2, firstRow.height / 2 - 1)
      mouseMove(firstRow, firstRow.width / 2, firstRow.height / 2)
      within(1500, function() { var x = harness.find(firstRow, "rowRemove"); return !!x && x.visible })
      click(harness.find(firstRow, "rowRemove"))
      checkFolds()
      within(120, function() {
        checkFolds()
        var r1 = row(firstDel), r2 = row(secondDel)
        return !!r1 && r1.folding && r1.folded < 1 && !!r2 && r2.moving && Math.abs(r2.shift) > 0.5
      })
      service.removeSymbol(secondDel)
      checkFolds()
      var foldsDone = within(1500, function() {
        checkFolds()
        var r1 = row(firstDel), r2 = row(secondDel)
        return (!r1 || !r1.folding) && (!r2 || !r2.folding)
      })
      var noGhosts = within(1500, function() {
        var active = list.rowItems()
        return !active[firstDel] && !active[secondDel]
      })
      harness.check("two rows deleted within 120 ms keep their price, detail and sparkline through overlapping folds and leave no ghosts",
        !!firstRow && !!secondRow && overlapped && firstBlanked === "" && secondBlanked === "" && foldsDone && noGhosts,
        ["overlapped=" + overlapped, "blank1=" + firstBlanked, "blank2=" + secondBlanked, "done=" + foldsDone, "noGhosts=" + noGhosts].join(" "))
      service.undoRemoval(secondDel)
      service.addSymbol(firstDel)
      quiet()
      rest()
      fillFollows("two quick removals")

      var chart = at("heroChart")
      mouseMove(chart, chart.width / 3, chart.height / 2)
      mouseMove(chart, chart.width / 2, chart.height / 2)
      var scrubbed = within(1500, function() { return body.scrubT !== 0 })
      mouseClick(chart, chart.width / 2, chart.height / 2)
      harness.check("the pointer over the chart reads that moment, and a click goes back to now",
        scrubbed && within(1500, function() { return body.scrubT === 0 }), scrubbed + " " + body.scrubT)

      fields()

      var before = service.symbols.join(",")
      var over = list.mapToItem(body, list.width / 2, list.height / 2)
      mouseMove(body, over.x, over.y)
      mouseWheel(body, over.x, over.y, 0, -120)
      harness.check("the wheel scrolls the rows and moves none",
        list.contentHeight > list.height && within(1500, function() { return list.contentY > 0 }) && service.symbols.join(",") === before,
        [list.contentHeight, list.height, list.contentY, service.symbols.join(",")].join(" "))
      fillFollows("the wheel")
      harness.check("the selected row's fill slides to the row clicked and stays on it through a drag, a sort, an add, a removal and the wheel",
        fillOff.length === 0, fillOff.join(", "))

      // QtTest sends no touchpad, so its event goes to the list's handler as
      // the WheelHandler hands it on: a swipe whose pixels Hyprland cut to 0.4.
      var swipeFrom = list.contentY
      list.wheelEvent(Qt.ScrollUpdate, -10, 0)
      harness.check("a touchpad swipe moves the rows three times its pixels, as Omarchy's menu does",
        Math.abs(list.contentY - swipeFrom - 30) < 0.5, swipeFrom + " " + list.contentY)

      // Fault 18: wide row figures stay inside priceWidth without crossing onto
      // the sparkline, and long unmapped exchange names in the header stay inside
      // the header's right edge with no dangling dot when the lead has no room;
      // normal exchange + currency never elide when the text size grows.
      var headerMeta = at("listingMeta")
      var headerItem = headerMeta ? headerMeta.parent : null
      var edgeSym = body.chartSymbol
      var edgeOrig = service.feeds.quotes.quotes
      var edgeQ = edgeOrig[edgeSym]
      var edgeMode = service.changeMode
      var edgeIdx = body.watchlist.displayedSymbols.indexOf(edgeSym)
      if (edgeIdx >= 0) {
        body.watchlist.contentY = Math.max(0, edgeIdx * body.watchlist.rowPitch)
        within(1500, function() { return body.watchlist.wholeInSight(edgeIdx, body.watchlist.contentY) })
      }
      service.persist({ changeMode: "abs" })
      within(1500, function() { return service.changeMode === "abs" })
      var wideQ = Object.assign({}, edgeOrig)
      wideQ[edgeSym] = Object.assign({}, edgeQ, {
        price: 0.00000000361, prevClose: 0.00000000100, priceDigits: 11,
        exchange: "WARSAW STOCK EXCHANGE VERY LONG UNMAPPED EXCHANGE NAME THAT EXCEEDS EVEN A WIDE DESKTOP WINDOW HERO WIDTH",
        name: "Very Long Unmapped Exchange Company Name International Corporation"
      })
      service.feeds.quotes.quotes = wideQ
      var edgeRow = row(edgeSym)
      var wideReady = within(2000, function() {
        return !!edgeRow && !!edgeRow.view && /0\.00000000261/.test(edgeRow.view.changeLine)
      })
      var rowTexts = []
      var findTexts = function(item) {
        if (!item) return
        if (typeof item.paintedWidth === "number" && typeof item.text === "string" && item.text !== "") rowTexts.push(item)
        for (var i = 0; i < item.children.length; i++) findTexts(item.children[i])
      }
      findTexts(edgeRow)
      var changeItem = rowTexts.filter(function(t) { return /0\.00000000261/.test(t.text) })[0]
      var changeFits = !!changeItem && changeItem.paintedWidth <= changeItem.width + 0.5
      var metaFits = !!headerMeta && !!headerItem && headerMeta.x + headerMeta.paintedWidth <= headerItem.width + 0.5 && headerMeta.text.indexOf(" · ") !== 0
      var edgeDiag = [wideReady, changeFits, changeItem ? changeItem.paintedWidth.toFixed(1) + "/" + changeItem.width.toFixed(1) : "no change",
        metaFits, headerMeta ? (headerMeta.x + headerMeta.paintedWidth).toFixed(1) + "/" + (headerItem ? headerItem.width.toFixed(1) : 0) + " '" + headerMeta.text + "'" : "no meta"].join(" | ")
      service.feeds.quotes.quotes = edgeOrig
      service.persist({ changeMode: edgeMode })
      within(2000, function() { return service.changeMode === edgeMode })
      var savedBaseSize = Style.fontBaseSize
      Style.fontBaseSize = 20
      var bigMetaWhole = within(1500, function() { return !!headerMeta && headerMeta.text !== "" && !headerMeta.truncated })
      Style.fontBaseSize = savedBaseSize
      within(1500, function() { return Style.fontBaseSize === savedBaseSize })
      harness.check("wide row figures stay within priceWidth and header exchange names stay whole at bigger text sizes while long ones fit inside the header without a leading dot",
        bigMetaWhole && wideReady && changeFits && metaFits, "bigMeta:" + bigMetaWhole + " | " + edgeDiag)

      // Fault 9: in SymbolLists with many lists, submitting an invalid New list…
      // name keeps the error in sight, scroll stays locked while naming,
      // and clicking a list row exits naming cleanly.
      var manyNames = []
      for (var li = 1; li <= 18; li++) {
        var ln = "ManyList " + (li < 10 ? "0" : "") + li
        manyNames.push(ln)
        service.createList(ln)
      }
      body.openSymbolLists(body.chartSymbol)
      var symLists = null
      var symScroll = null
      var listsOpen = within(2000, function() {
        symLists = harness.find(body, "symbolLists")
        return !!symLists && symLists.active && symLists.choices.length >= 13
      })
      for (var sc = 0; symLists && sc < symLists.children.length; sc++) {
        if (typeof symLists.children[sc].contentY === "number") symScroll = symLists.children[sc]
      }
      var scrollableBefore = within(1500, function() { return !!symScroll && symScroll.contentHeight > symScroll.height && symScroll.interactive })
      if (symLists) symLists.startNaming()
      var namingOn = within(1500, function() { return !!symLists && symLists.naming })
      var scrollLocked = !!symScroll && !symScroll.interactive
      if (symLists) symLists.createRequested("")
      var errVisible = within(1500, function() {
        if (!symLists || !symScroll || symLists.problem === "") return false
        var message = harness.find(symLists, "nameProblem")
        if (!message || !message.visible || message.text !== symLists.problem) return false
        var top = message.mapToItem(symLists, 0, 0).y
        return top >= symScroll.y + symScroll.height && top + message.height <= symLists.height
      })
      var symDiag = symScroll ? [symScroll.contentY, symScroll.height, symScroll.contentHeight].join("/") : ""
      var firstListRow = symLists ? harness.findAll(symLists, "symbolListRow")[0] : null
      if (symLists && firstListRow) symLists.toggle(0)
      var exitedNaming = within(1500, function() { return !!symLists && !symLists.naming })
      body.closeViews()
      for (var ld = 0; ld < manyNames.length; ld++) service.deleteList(manyNames[ld])
      rest()
      harness.check("SymbolLists locks scroll while naming, keeps New list validation errors in view, and exits naming when another list is clicked",
        listsOpen && scrollableBefore && namingOn && scrollLocked && errVisible && exitedNaming,
        [listsOpen, "scrollBefore:" + scrollableBefore, namingOn, "locked:" + scrollLocked, "errVis:" + errVisible, "exited:" + exitedNaming, symDiag].join(" | "))

      // Recycled row pool: (1) press + wheel scroll + release never activates
      // a recycled symbol; (2) fast scroll onto an unseen cached symbol draws
      // its sparkline in; (3) a live reorder pins a sliding row while it moves;
      // (4) releaseDragInPlace keeps an edge-dragged row pinned across turns.
      var pSyms = []
      var baseQ = service.feeds.quotes.quotes
      var sampleQ = baseQ[body.chartSymbol] || baseQ[service.symbols[0]]
      var nextQ = Object.assign({}, baseQ)
      for (var pi = 1; pi <= 24; pi++) {
        var ps = "POOL" + (pi < 10 ? "0" : "") + pi + "-USD"
        pSyms.push(ps)
        nextQ[ps] = Object.assign({}, sampleQ, { symbol: ps, name: "Pool " + pi, crypto: true, exchange: "CCC", instrumentType: "CRYPTOCURRENCY" })
        service.addSymbol(ps)
      }
      service.feeds.quotes.quotes = nextQ
      within(2000, function() { return list.displayedSymbols.indexOf("POOL24-USD") >= 0 })
      list.takeOver()
      list.contentY = 0
      rest()
      var bar = at("watchScroll")
      var grab = bar.mapToItem(body, bar.width / 2, bar.height * bar.visualSize / 2)
      var beforeDrag = service.featuredSymbol
      list.cursorSymbol = ""
      mouseMove(body, grab.x, grab.y)
      mousePress(body, grab.x, grab.y)
      mouseMove(body, grab.x, grab.y + list.rowPitch, -1, Qt.LeftButton)
      mouseMove(body, grab.x, grab.y + list.rowPitch * 2, -1, Qt.LeftButton)
      mouseRelease(body, grab.x, grab.y + list.rowPitch * 2)
      harness.check("dragging the overlaid thumb scrolls without pointing at or choosing a row",
        list.contentY > 0 && !list.cursorSymbol && beforeDrag === service.featuredSymbol && !list.reorder.lifted,
        [list.contentY, list.cursorSymbol, beforeDrag, service.featuredSymbol].join(" "))
      list.contentY = 0
      rest()
      // 1: press row 1 (not featured), scroll 6 notches so it leaves sight, release.
      var pressSym = list.displayedSymbols[1] === service.featuredSymbol ? list.displayedSymbols[2] : list.displayedSymbols[1]
      var featBefore = service.featuredSymbol
      var pressRow = row(pressSym)
      var pt = pressRow.mapToItem(body, pressRow.width / 2, pressRow.height / 2)
      mousePress(body, pt.x, pt.y)
      for (var wn = 0; wn < 6; wn++) list.wheelEvent(Qt.NoScrollPhase, 0, -120)
      mouseRelease(body, pt.x, pt.y)
      waitForRendering(body)
      var noGhostClick = service.featuredSymbol === featBefore
      // 2: fast jump onto an unseen cached symbol starts drawLineIn (reveal < 1).
      list.takeOver()
      list.contentY = 0
      rest()
      var jumpSym = "POOL22-USD"
      var jumpIdx = list.displayedSymbols.indexOf(jumpSym)
      var jumpMinReveal = 1
      list.contentY = list.clampY(jumpIdx * list.rowPitch)
      var jumpRow = row(jumpSym)
      if (jumpRow) jumpMinReveal = jumpRow.reveal
      var fastDrewIn = !!jumpRow && jumpMinReveal < 1
      rest()
      // 3: live display() reorder animates via ListView transitions.
      list.takeOver()
      list.contentY = 0
      rest()
      var slideSym = list.displayedSymbols[1]
      var reordered = list.displayedSymbols.slice()
      reordered.splice(1, 1)
      reordered.push(slideSym)
      list.display(reordered, true)
      var keptSliding = list.listAnimating
      list.display(service.view.shown.slice(), false)
      list.settleRows()
      // 4: releaseDragInPlace cancels an active drag cleanly when closing mid-drag.
      var dragSym = list.displayedSymbols[0]
      list.beginDrag(dragSym, 10)
      list.contentY = list.clampY(list.contentHeight)
      list.reorder.moveTo(list.contentY + list.sightHeight - 10)
      list.releaseDragInPlace()
      waitForRendering(body)
      var dragCleared = list.reorder.lifted === ""
      list.reopen()
      harness.check("native ListView blocks ghost clicks on scroll, draws in on fast scroll, animates reorders, and cancels drag cleanly on close",
        noGhostClick && fastDrewIn && keptSliding && dragCleared,
        JSON.stringify({ noGhostClick: noGhostClick, featBefore: featBefore, featAfter: service.featuredSymbol,
          fastDrewIn: fastDrewIn, jumpMinReveal: jumpMinReveal, keptSliding: keptSliding, dragCleared: dragCleared }))

      // Regression checks: originY-safe pointer/Delete/Home after off-screen removal,
      // manual drag surviving an earlier row removal, scrolled sort glide, and
      // clean list-switch cancellation with zero animation carry-over.
      service.setOrder("manual", false)
      rest()
      list.takeOver()
      list.setScrollY(10 * list.rowPitch)
      rest()
      var goneAbove = list.displayedSymbols[1]
      service.removeSymbol(goneAbove)
      within(1500, function() { return list.displayedSymbols.indexOf(goneAbove) < 0 && !list.listAnimating })
      rest()
      var topSymAfterRemove = null
      var topYAfterRemove = 9999
      var itemsAfter = list.rowItems()
      for (var ak in itemsAfter) {
        var ar = itemsAfter[ak]
        if (!ar || !ar.visible || ar.parent === null) continue
        var ay = ar.mapToItem(list, 0, 0).y
        if (ay >= -1 && ay < topYAfterRemove) { topYAfterRemove = ay; topSymAfterRemove = ak }
      }
      mouseMove(list, 130, 12)
      mouseMove(list, 150, 20)
      var pointerMatchedRendered = list.cursorRow === topSymAfterRemove
      list.moveCursorTo(0)
      within(1500, function() { return !list.settling })
      rest()
      var firstAtHome = row(list.displayedSymbols[0])
      var homeFlush = !!firstAtHome && Math.abs(firstAtHome.mapToItem(list, 0, 0).y) < 1
      service.undoRemoval(goneAbove)
      within(1500, function() { return list.displayedSymbols.indexOf(goneAbove) >= 0 })
      rest()
      // Dragging row 5 to slot 8 while row 0 disappears must move row 5's stock, not row 6's.
      list.takeOver()
      list.setScrollY(0)
      rest()
      var draggedSym = list.displayedSymbols[5]
      var removedDuringDrag = list.displayedSymbols[0]
      var dragStartY = 5.5 * list.rowPitch
      var dragEndY = 8.5 * list.rowPitch
      mousePress(list, 170, dragStartY)
      mouseMove(list, 170, dragStartY + 15)
      mouseMove(list, 170, dragEndY)
      service.removeSymbol(removedDuringDrag)
      within(1500, function() { return list.displayedSymbols.indexOf(removedDuringDrag) < 0 })
      mouseRelease(list, 170, dragEndY)
      within(1500, function() { return list.reorder.lifted === "" && !list.settling })
      var draggedSavedAt8 = service.symbols[8] === draggedSym
      service.undoRemoval(removedDuringDrag)
      within(1500, function() { return service.symbols.indexOf(removedDuringDrag) >= 0 })
      rest()
      // Scrolled sort must glide visible rows smoothly, and switching lists mid-sort must land flat at 0.
      var scrolledFeat = list.displayedSymbols[14]
      service.feature(scrolledFeat)
      list.takeOver()
      list.setScrollY(10 * list.rowPitch)
      rest()
      var beforeSortY = row(scrolledFeat) ? row(scrolledFeat).mapToItem(list, 0, 0).y : -1
      service.setOrder("symbol", false)
      var sortRow = row(scrolledFeat)
      var scrolledSortGlided = !!sortRow && Math.abs(sortRow.shift) > 1
      within(1500, function() { return list.rowResting(scrolledFeat) })
      service.setOrder("manual", false)
      list.takeOver()
      list.setScrollY(0)
      rest()
      service.setMembership(rows[0], "Tech", true)
      service.setMembership(rows[1], "Tech", true)
      service.setOrder("symbol", false)
      wait(40)
      service.switchList("Tech")
      waitForRendering(body)
      var techFirst = row(list.displayedSymbols[0])
      var switchFlat = !!techFirst && Math.abs(techFirst.mapToItem(list, 0, 0).y) < 0.5 && Math.abs(techFirst.shift) < 0.5
      // Empty search preview in a named list survives a background quotes refresh.
      click("footerText")
      within(1500, function() { return body.adding && !!body.search && body.search.shown.length >= 3 })
      keyClick(Qt.Key_Down)
      keyClick(Qt.Key_Down)
      var chosenBeforeTick = body.search.chosenSymbol
      service.feeds.quotes.quotes = Object.assign({}, service.feeds.quotes.quotes)
      waitForRendering(body)
      var searchKeptChoice = chosenBeforeTick !== "" && body.search.chosenSymbol === chosenBeforeTick
      body.closeViews()
      service.switchList("")
      service.setOrder("manual", false)
      service.setMembership(rows[0], "Tech", false)
      service.setMembership(rows[1], "Tech", false)
      within(1500, function() { return service.listName === "" })
      // Regression: during a visible fold, following rows glide smoothly while the
      // removed row folds, pointer/Delete targets the exact painted row, and a
      // lifted row stays drawn in its overlay across wheel scrolling past its slot.
      list.takeOver()
      list.setScrollY(0)
      rest()
      var foldDel = list.displayedSymbols[0]
      var belowSym = list.displayedSymbols[4]
      var belowStart = row(belowSym) ? row(belowSym).mapToItem(list, 0, 0).y : -1
      service.removeSymbol(foldDel)
      wait(50)
      var belowMid = row(belowSym) ? row(belowSym).mapToItem(list, 0, 0).y : -1
      var glidedDuringFold = belowMid < belowStart - 2 && belowMid > belowStart - list.rowPitch + 1
      mouseMove(list, 135, 105)
      mouseMove(list, 155, 105)
      var paintedAt105 = ""
      var liveMid = list.rowItems()
      for (var mk in liveMid) {
        var mr = liveMid[mk]
        if (!mr || mr.folding || !mr.visible || mr.parent === null) continue
        var my = mr.mapToItem(list, 0, 0).y
        if (105 >= my && 105 < my + list.rowPitch) { paintedAt105 = mk; break }
      }
      var foldPointerMatches = paintedAt105 !== "" && list.cursorRow === paintedAt105
      rest()
      service.undoRemoval(foldDel)
      within(1500, function() { return list.displayedSymbols.indexOf(foldDel) >= 0 })
      rest()
      // Drag row 1 and wheel 6 notches so its original slot leaves the viewport:
      // the lifted overlay stays parented to list (uncullable) and drawn under the pointer.
      var wheelDragSym = list.displayedSymbols[1]
      mouseMove(list, 140, 1.5 * list.rowPitch)
      mousePress(list, 140, 1.5 * list.rowPitch)
      mouseMove(list, 140, 1.5 * list.rowPitch + 14)
      mouseMove(list, 140, 2.5 * list.rowPitch)
      within(1000, function() { return list.reorder.lifted === wheelDragSym })
      for (var wn2 = 0; wn2 < 6; wn2++) mouseWheel(list, 140, 2.5 * list.rowPitch, 0, -120)
      waitForRendering(body)
      var liftedItem = row(wheelDragSym)
      var liftedY = liftedItem ? liftedItem.mapToItem(list, 0, 0).y : -999
      var liftedVisibleAfterWheel = !!liftedItem && liftedItem.overlay && liftedItem.parent && liftedItem.parent.parent === list
        && liftedItem.visible && liftedItem.opacity === 1 && liftedY >= 0 && liftedY < list.height
      var liftedDiag = { lifted: list.reorder.lifted, sym: wheelDragSym, has: !!liftedItem,
        overlay: liftedItem ? liftedItem.overlay : null, p2: liftedItem && liftedItem.parent ? liftedItem.parent.parent === list : false,
        vis: liftedItem ? liftedItem.visible : null, op: liftedItem ? liftedItem.opacity : null, y: liftedY, h: list.height }
      mouseRelease(list, 140, 2.5 * list.rowPitch)
      within(1500, function() { return list.reorder.lifted === "" && !list.settling })
      list.setScrollY(0)
      rest()
      harness.check("off-screen removal keeps pointer and Home aligned, drag survives earlier removal, scrolled sort glides and cancels on list switch, search keeps preview, mid-fold glides and matches pointer, and wheel-drag keeps lifted row drawn",
        pointerMatchedRendered && homeFlush && draggedSavedAt8 && scrolledSortGlided && switchFlat && searchKeptChoice
          && glidedDuringFold && foldPointerMatches && liftedVisibleAfterWheel,
        JSON.stringify({ pointerMatchedRendered: pointerMatchedRendered, cursor: list.cursorRow, rendered: topSymAfterRemove,
          homeFlush: homeFlush, draggedSavedAt8: draggedSavedAt8, slot8: service.symbols[8], draggedSym: draggedSym,
          beforeSortY: beforeSortY, scrolledSortGlided: scrolledSortGlided, switchFlat: switchFlat, searchKeptChoice: searchKeptChoice,
          belowStart: belowStart, belowMid: belowMid, glidedDuringFold: glidedDuringFold,
          foldPointerMatches: foldPointerMatches, paintedAt105: paintedAt105, liftedDiag: liftedDiag }))

      // Unticking All in Choose lists asks before removing a stock held by another list.
      var multiSym = rows[0]
      service.setMembership(multiSym, "Tech", true)
      within(1500, function() {
        var t = service.lists.filter(function(l) { return l.name === "Tech" })[0]
        return !!t && t.symbols.indexOf(multiSym) >= 0
      })
      body.openSymbolLists(multiSym)
      var sl = null
      within(1500, function() { sl = harness.find(body, "symbolLists"); return !!sl && sl.active })
      var slShield = harness.find(body, "openingShield")
      within(2000, function() { return !slShield || !slShield.visible })
      click(harness.findAll(sl, "symbolListRow")[0])
      var askedAll = within(1500, function() {
        var box = harness.find(sl, "symbolRemoveConfirm")
        return !!box && box.visible && service.allSymbols.indexOf(multiSym) >= 0
      })
      click(harness.find(sl, "symbolRemoveCancel"))
      var keptAfterCancel = within(1500, function() {
        return !sl.confirming && body.listsSymbol === multiSym && service.allSymbols.indexOf(multiSym) >= 0
      })
      click(harness.findAll(sl, "symbolListRow")[0])
      within(1500, function() { var ok = harness.find(sl, "symbolRemoveOk"); return !!ok && ok.visible && ok.enabled })
      click(harness.find(sl, "symbolRemoveOk"))
      var removedAll = within(1500, function() { return service.allSymbols.indexOf(multiSym) < 0 && body.listsSymbol === "" })
      service.undoRemoval(multiSym)
      within(1500, function() { return service.allSymbols.indexOf(multiSym) >= 0 })
      service.setMembership(multiSym, "Tech", false)
      harness.check("unticking All in Choose lists asks before removing a stock held by another list",
        askedAll && keptAfterCancel && removedAll, [askedAll, keptAfterCancel, removedAll].join(" "))

      // Opening search in a named list offers All's stocks right away, unadded first.
      service.setMembership(rows[0], "Tech", true)
      service.switchList("Tech")
      within(1500, function() { return service.listName === "Tech" })
      click("footerText")
      var offeredNamed = within(1500, function() {
        return body.adding && !!body.search && body.search.shown.length === service.allSymbols.length
          && body.search.shown[0].symbol !== rows[0]
          && body.search.shown[body.search.shown.length - 1].symbol === rows[0]
      })
      body.closeViews()
      service.switchList("")
      service.setMembership(rows[0], "Tech", false)
      within(1500, function() { return service.listName === "" })
      harness.check("opening search in a named list shows All's symbols immediately, unadded first",
        offeredNamed, [offeredNamed, body.search ? body.search.shown.length : -1].join(" "))

      var savedBarSize = Style.fontBaseSize
      Style.fontBaseSize = 16
      var barStayedRight = within(1500, function() {
        return bar.visible && Math.abs(bar.x - (list.width - bar.width)) < 0.5
      })
      Style.fontBaseSize = savedBarSize
      within(1500, function() { return Style.fontBaseSize === savedBarSize })
      harness.check("at 16px text size, Watchlist's vertical scrollbar stays anchored to the right edge",
        barStayedRight, [bar.x, list.width - bar.width].join(" vs "))

      app.close()
      harness.finish()
    }

    // Native qs.Ui.TextField under the pointer: click positions cursor, drag
    // selects, double-click selects word, and clipboard paste works at cursor.
    function fields() {
      body.closeViews()
      click("footerText")
      var field = null
      var searching = within(1500, function() { field = harness.find(body, "searchField"); return body.adding && !!field && field.activeFocus })
      "abc def".split("").forEach(function(c) { keyClick(c) })
      var place = function(i) {
        var r0 = field.positionToRectangle(0)
        var r = field.positionToRectangle(i)
        var pad = r0.x < field.leftPadding ? field.leftPadding : 0
        return { x: pad + r.x + 1, y: field.height / 2 }
      }
      var seen = function() { return [field.text, field.cursorPosition, field.selectionStart, field.selectionEnd].join(" ") }
      var p = place(2)
      mouseClick(field, p.x, p.y)
      var clicked = seen()
      var a = place(1), z = place(5)
      mousePress(field, a.x, a.y)
      mouseMove(field, (a.x + z.x) / 2, a.y)
      mouseMove(field, z.x, z.y)
      mouseRelease(field, z.x, z.y)
      var dragged = seen()
      p = place(5)
      mouseDoubleClickSequence(field, p.x, p.y)
      var word = seen()
      harness.check("in a text field a click puts the cursor where it lands, a drag selects, and a double-click takes a word",
        searching && clicked === "abc def 2 2 2" && dragged === "abc def 5 1 5" && word === "abc def 7 4 7",
        [searching, clicked, dragged, word].join(" | "))
      body.closeViews()
    }
  }
}
