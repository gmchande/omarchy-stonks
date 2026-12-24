import QtQuick
import Quickshell
import Quickshell.Io
import "MockBridge.js" as MockBridge

// The root every flow harness stands on. A harness is
// `Harness { id: harness; marker: "LISTS DONE" ... }` and calls these
// unqualified. lib.sh's finish fails a run that never printed its marker.
ShellRoot {
  id: harness

  property string marker
  property int failures: 0
  // A walk that reaches its end having checked nothing fails. A picture
  // maker checks nothing, and says so.
  property bool walk: true
  property int checked: 0

  // Installed at root initialization before any child Service starts fetching.
  readonly property var mockHttp: MockBridge.install(harness)

  function env(name) { return String(Quickshell.env(name) || "") }

  // Lightweight pooled one-shot deferral for MockHttp async XHR delivery.
  property var _deferPool: []
  function defer(ms, fn) {
    var timer = _deferPool.length > 0 ? _deferPool.pop()
      : Qt.createQmlObject('import QtQuick; Timer { repeat: false }', harness)
    var done = false
    var fire = function() {
      if (done) return
      done = true
      timer.triggered.disconnect(fire)
      if (_deferPool.length < 32) _deferPool.push(timer)
      else timer.destroy()
      fn()
    }
    timer.triggered.connect(fire)
    timer.interval = Math.max(0, ms)
    timer.start()
    return function() {
      if (done) return
      done = true
      timer.stop()
      timer.triggered.disconnect(fire)
      if (_deferPool.length < 32) _deferPool.push(timer)
      else timer.destroy()
    }
  }

  function check(label, ok, detail) {
    console.log((ok ? "PASS " : "FAIL ") + label + (!ok && detail !== undefined ? " — " + detail : ""))
    checked++
    if (!ok) failures++
  }

  // The first item named `name` under `item`, through a panel's or a
  // window's contentItem too. A Flickable's contentItem is already one of
  // its children, so it is walked once.
  function find(item, name) {
    if (!item) return null
    if (item.objectName === name) return item
    for (var i = 0; i < item.children.length; i++) {
      var found = find(item.children[i], name)
      if (found) return found
    }
    return item.contentItem && item.contentItem.parent !== item ? find(item.contentItem, name) : null
  }

  function findAll(item, name, into) {
    var out = into || []
    if (!item) return out
    if (item.objectName === name) out.push(item)
    for (var i = 0; i < item.children.length; i++) findAll(item.children[i], name, out)
    if (item.contentItem && item.contentItem.parent !== item) findAll(item.contentItem, name, out)
    return out
  }

  // Whether a column has placed `items`, each below the one before: a
  // Repeater's new items sit at its top until the next frame, where a click
  // meant for the first lands on the last.
  function inPlace(items) {
    for (var i = 1; i < items.length; i++) {
      var prev = items[i - 1].mapToItem(null, 0, items[i - 1].height).y
      var cur = items[i].mapToItem(null, 0, 0).y
      if (cur < prev - 0.5) return false
    }
    return true
  }

  // The words a row of texts draws, its shown ones joined by spaces; "" while
  // the row is hidden.
  function rowWords(row) {
    if (!row || !row.visible) return ""
    return row.children.filter(function(child) { return child.visible && child.text })
      .map(function(child) { return child.text }).join(" ")
  }

  // A fresh view per read: a FileView that has loaded once returns its old
  // text straight after reload().
  function readFile(path) {
    var view = Qt.createQmlObject('import Quickshell.Io; FileView { blockLoading: true; printErrors: false }', harness)
    view.path = path
    var text = String(view.text() || "")
    view.destroy()
    return text
  }

  function fileExists(path) {
    var view = Qt.createQmlObject('import Quickshell.Io; FileView { blockLoading: true; printErrors: false }', harness)
    view.path = path
    view.text()
    var ok = view.loaded
    view.destroy()
    return ok
  }

  // The tree's manifest (plugin_tree), as the shell hands it to the plugin.
  function pluginManifest() {
    return JSON.parse(readFile(String(Qt.resolvedUrl("plugin/manifest.json")).replace(/^file:\/\//, "")))
  }

  // How many times the mock HTTP transport answered `name`.
  function calls(name) {
    return mockHttp ? mockHttp.calls(name) : 0
  }

  function finish() {
    if (walk && checked === 0) {
      console.log("FAIL the walk checked nothing")
      failures++
    }
    console.log(marker)
    exit.exitCode = failures ? 1 : 0
    exit.start()
  }

  HarnessExit { id: exit }
}
