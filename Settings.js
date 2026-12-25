.pragma library
.import "Format.js" as Format
.import "History.js" as History
// Settings in, settings out. Each rule takes settings as `fileSettings`
// returns them, changes none it is given, and normalises its result once:
// normalising at every step, a save of 150 symbols in 12 lists normalised
// each list four to nine times.

function nextChangeMode(mode) {
  return mode === "pct" ? "abs" : "pct"
}

// Caps far past real use so a hand edit can't freeze sorting, overflow
// curl's argument limit, or stall layout on an oversized name.
var MOST_SYMBOLS = 1000
var MOST_LISTS = 100
var MOST_SYMBOL = 32
var MOST_LIST_NAME = 120

// A hand edit can give an object with a length, as {"length": 1e12}: only
// a list is read as one, so a few bytes can't hold the shell's thread. A
// symbol holding half a UTF-16 pair, as a tool that cuts an emoji leaves
// one, can't go in a URL: kept, it would stop every price refresh.
function normalizeSymbols(value) {
  var list = []
  if (typeof value === "string") list = value.split(/[\s,]+/)
  else if (Array.isArray(value)) list = value
  var out = []
  var seen = Object.create(null)
  for (var i = 0; i < list.length && out.length < MOST_SYMBOLS; i++) {
    if (typeof list[i] !== "string") continue
    var s = list[i].trim().toUpperCase()
    if (Format.validSymbol(s, MOST_SYMBOL) && seen[s] !== true) {
      seen[s] = true
      out.push(s)
    }
  }
  return out
}

function canRemove(symbols) {
  return !!symbols && symbols.length > 1
}

var ORDERS = ["manual", "symbol", "pct"]

function normalizeOrder(value) {
  if (value === "name") return "symbol"
  if (value === "abs") return "pct"
  return ORDERS.indexOf(value) >= 0 ? value : "manual"
}

function normalizeRange(value) {
  if (value === "2Y") return "1Y"
  if (value === "10Y") return "5Y"
  return History.historyRanges().indexOf(value) >= 0 ? value : "1D"
}

function normalizeReversed(order, value) {
  return normalizeOrder(order) !== "manual" && value === true
}

// A hand edit can give a section as an object with a length, as for the
// symbols.
function barEntryFor(config, id) {
  if (!config || !config.bar || !config.bar.layout) return null
  var sections = ["left", "center", "right", "tray"]
  for (var s = 0; s < sections.length; s++) {
    var arr = config.bar.layout[sections[s]]
    if (!Array.isArray(arr)) continue
    for (var i = 0; i < arr.length; i++) {
      if (arr[i] && arr[i].id === id) return arr[i]
    }
  }
  return null
}

// The lists file, from the home folder: Omarchy's config folder holds one
// for a plugin, named by its id.
function listsFile(pluginId) {
  return ".config/omarchy/" + pluginId + ".json"
}

function normalizeRefreshInterval(value) {
  if (typeof value !== "number" && typeof value !== "string" || value === "") return 60
  var n = Math.floor(Number(value))
  if (n !== n) return 60
  if (n < 30) return 30
  if (n > 900) return 900
  return n
}

// The lists file's text: one JSON object, read through `fileSettings`, or
// null for anything else, which is never written over.
function readListsFile(text) {
  try {
    var parsed = JSON.parse(String(text || "").trim())
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null
    return fileSettings(parsed)
  } catch (e) {
    return null
  }
}

function pinnedSymbol(value, symbols) {
  var symbol = typeof value === "string" ? value.trim().toUpperCase() : ""
  return symbols.indexOf(symbol) >= 0 ? symbol : ""
}

// `symbols`, `order` and `reversed` are All's, as version 1 wrote them; a
// named list is a subset of All.
function fileSettings(src) {
  var from = src || {}
  var lists = normalizeLists(from.lists)
  var own = normalizeSymbols(from.symbols)
  var combined = own.length ? own.slice() : ["NVDA", "GOOGL", "MSFT", "SPY", "SPCX", "BTC-USD"]
  for (var i = 0; i < lists.length; i++) {
    var members = lists[i].symbols
    for (var m = 0; m < members.length; m++) combined.push(members[m])
  }
  var symbols = normalizeSymbols(combined)
  var kept = Object.create(null)
  for (var s = 0; s < symbols.length; s++) kept[symbols[s]] = true
  for (var j = 0; j < lists.length; j++) {
    if (lists[j].symbols.some(function(sym) { return kept[sym] !== true })) {
      lists[j] = copyWith(lists[j], { symbols: lists[j].symbols.filter(function(sym) { return kept[sym] === true }) })
    }
  }
  return copyWith(from, {
    version: 1,
    symbols: symbols,
    pinned: pinnedSymbol(from.pinned, symbols),
    featured: Format.validSymbol(from.featured, MOST_SYMBOL) ? from.featured : "",
    order: normalizeOrder(from.order || "manual"),
    reversed: normalizeReversed(from.order, from.reversed),
    changeMode: from.changeMode === "abs" ? "abs" : "pct",
    style: from.style === "retro" ? "retro" : "smooth",
    refreshIntervalSec: normalizeRefreshInterval(from.refreshIntervalSec),
    lists: lists,
    list: listIndex(lists, from.list) >= 0 ? lists[listIndex(lists, from.list)].name : "",
    range: normalizeRange(from.range),
    hinted: from.hinted === true,
    sounds: from.sounds === true,
    updateCheck: from.updateCheck !== false
  })
}

// Scalar view/preference keys that never alter `symbols` or `lists`, so
// persisting them skips re-normalizing every list and symbol.
var SCALAR_KEYS = Object.assign(Object.create(null), {
  pinned: true, featured: true, list: true, range: true, style: true,
  changeMode: true, refreshIntervalSec: true, hinted: true, sounds: true, updateCheck: true
})

// Fast path over already-normalized settings: when `values` touches only scalar
// keys, normalize only those keys and return `settings` unchanged when no value
// differs; otherwise fall back to full `fileSettings`.
function withValues(settings, values) {
  if (!settings || !values) return fileSettings(copyWith(settings || {}, values || {}))
  var keys = Object.keys(values)
  for (var i = 0; i < keys.length; i++) {
    if (!SCALAR_KEYS[keys[i]]) return fileSettings(copyWith(settings, values))
  }
  var patch = {}
  var changed = false
  for (var j = 0; j < keys.length; j++) {
    var k = keys[j]
    var raw = values[k]
    var v
    if (k === "featured") v = Format.validSymbol(raw, MOST_SYMBOL) ? raw : ""
    else if (k === "pinned") v = pinnedSymbol(raw, settings.symbols)
    else if (k === "list") {
      var idx = listIndex(settings.lists, raw)
      v = idx >= 0 ? settings.lists[idx].name : ""
    } else if (k === "range") v = normalizeRange(raw)
    else if (k === "style") v = raw === "retro" ? "retro" : "smooth"
    else if (k === "changeMode") v = raw === "abs" ? "abs" : "pct"
    else if (k === "refreshIntervalSec") v = normalizeRefreshInterval(raw)
    else if (k === "hinted") v = raw === true
    else if (k === "sounds") v = raw === true
    else if (k === "updateCheck") v = raw !== false
    patch[k] = v
    if (settings[k] !== v) changed = true
  }
  return changed ? copyWith(settings, patch) : settings
}

// A copy of `from` with `values` over it, every key in the order it came.
// Object.assign would take a key named "__proto__", as a hand edit may
// give one, as the copy's prototype, and the next save would leave it out.
function copyWith(from, values) {
  var out = {}
  ;[from, values].forEach(function(source) {
    Object.keys(source).forEach(function(key) {
      Object.defineProperty(out, key, { value: source[key], enumerable: true, writable: true, configurable: true })
    })
  })
  return out
}

// A hand edit can leave a list with no name, the name All, or another
// list's name in another case. It keeps all it holds under the first free
// name like its own: "List" for no name, then "All 2", "growth 2", "List
// 3". Lists named well keep theirs, so they are named first. Names are
// weighed by their upper case, as `listIndex` weighs them, each once, and
// each name's next number is kept, so thousands of lists of one name read
// at once. Kept as an object's keys, each after a letter so none is
// "__proto__": Qt's Set looks through every key it holds.
function normalizeLists(value) {
  if (!Array.isArray(value)) return []
  var lists = []
  for (var i = 0; i < value.length && lists.length < MOST_LISTS; i++) if (value[i] && typeof value[i] === "object") lists.push(value[i])
  var taken = { kALL: true }
  var names = lists.map(function(list) {
    var name = listName(list.name).slice(0, MOST_LIST_NAME)
    if (!name || taken["k" + name.toUpperCase()] === true) return null
    taken["k" + name.toUpperCase()] = true
    return name
  })
  var next = {}
  return lists.map(function(list, i) {
    var name = names[i]
    if (name === null) {
      var base = listName(list.name).slice(0, MOST_LIST_NAME) || "List"
      var n = next["k" + base.toUpperCase()] || 1
      for (; ; n++) {
        var suffix = n === 1 ? "" : " " + n
        name = base.slice(0, MOST_LIST_NAME - suffix.length) + suffix
        if (taken["k" + name.toUpperCase()] !== true) break
      }
      next["k" + base.toUpperCase()] = n + 1
      taken["k" + name.toUpperCase()] = true
    }
    return copyWith(list, { name: name, symbols: normalizeSymbols(list.symbols), order: normalizeOrder(list.order || "manual"),
      reversed: normalizeReversed(list.order, list.reversed) })
  })
}

function listName(value) {
  return typeof value === "string" ? value.replace(Format.CONTROL_OR_BIDI, "").replace(/\s+/g, " ").trim() : ""
}

function listIndex(lists, name) {
  var key = listName(name).toUpperCase()
  if (!key) return -1
  for (var i = 0; i < lists.length; i++) if (lists[i].name.toUpperCase() === key) return i
  return -1
}

function listNameProblem(name, lists) {
  var n = listName(name)
  if (!n) return "Name the watchlist"
  if (n.length > MOST_LIST_NAME) return "Name is too long"
  if (n.toUpperCase() === "ALL") return "All already exists"
  if (listIndex(lists, n) >= 0) return n + " already exists"
  if (lists && lists.length >= MOST_LISTS) return "At most " + MOST_LISTS + " watchlists"
  return ""
}

function currentList(settings) {
  var i = listIndex(settings.lists, settings.list)
  return i >= 0 ? settings.lists[i] : null
}

function listSymbols(settings) {
  var list = currentList(settings)
  return list ? list.symbols : settings.symbols
}

function listOrder(settings) {
  var list = currentList(settings)
  return list ? list.order : settings.order
}

function listReversed(settings) {
  var list = currentList(settings)
  return list ? list.reversed : settings.reversed
}

function listChoices(settings) {
  var out = [{ name: "", label: "All", count: settings.symbols.length, symbols: settings.symbols }]
  for (var i = 0; i < settings.lists.length; i++) {
    var list = settings.lists[i]
    out.push({ name: list.name, label: list.name, count: list.symbols.length, symbols: list.symbols })
  }
  return out
}

function withList(settings, name, change) {
  var i = listIndex(settings.lists, name)
  if (i < 0) {
    var all = change({ symbols: settings.symbols, order: settings.order, reversed: settings.reversed })
    return fileSettings(copyWith(settings, { symbols: all.symbols, order: all.order, reversed: all.reversed }))
  }
  var lists = settings.lists.slice()
  lists[i] = change(lists[i])
  return fileSettings(copyWith(settings, { lists: lists }))
}

function withSymbolAdded(settings, symbol, name) {
  var s = typeof symbol === "string" ? symbol.trim().toUpperCase() : ""
  if (!Format.validSymbol(s, MOST_SYMBOL)) return settings
  if (settings.symbols.indexOf(s) < 0 && settings.symbols.length >= MOST_SYMBOLS) return settings
  var target = name !== undefined ? name : settings.list
  return withList(settings, target, function(list) {
    return copyWith(list, { symbols: list.symbols.concat([s]) })
  })
}

// The row after `symbol` in `shown`, or before it from the last row.
function neighbour(shown, symbol) {
  var at = (shown || []).indexOf(symbol)
  return at < 0 ? "" : shown[at === shown.length - 1 ? at - 1 : at + 1] || ""
}

// The stock on the chart leaving the rows shown hands the chart to its
// neighbour there.
function withMembership(settings, symbol, name, member, shown) {
  var without = function(list) { return list.filter(function(s) { return s !== symbol }) }
  var charted = String(settings.featured).toUpperCase() === symbol
  var i = listIndex(settings.lists, name)
  if (i >= 0) {
    var next = withList(settings, name, function(list) {
      return copyWith(list, { symbols: member ? list.symbols.concat([symbol]) : without(list.symbols) })
    })
    var after = neighbour(shown, symbol)
    if (!member && charted && after && i === listIndex(settings.lists, settings.list)) next.featured = after
    return next
  }
  // Every symbol is in All already.
  if (member || !canRemove(settings.symbols) || settings.symbols.indexOf(symbol) < 0) return settings
  var symbols = without(settings.symbols)
  return fileSettings(copyWith(settings, { symbols: symbols, featured: charted ? neighbour(shown, symbol) || symbols[0] : settings.featured,
    lists: settings.lists.map(function(list) { return copyWith(list, { symbols: without(list.symbols) }) }) }))
}

// `before`: the settings before the removal; `left`: the stock it left featured.
function withRemovalUndone(settings, before, symbol, left) {
  var restore = function(now, was) {
    var at = was.indexOf(symbol)
    if (at < 0 || now.indexOf(symbol) >= 0) return now
    var out = now.slice()
    out.splice(Math.min(at, out.length), 0, symbol)
    return out
  }
  var lists = settings.lists.map(function(list) {
    var j = listIndex(before.lists, list.name)
    return j < 0 ? list : copyWith(list, { symbols: restore(list.symbols, before.lists[j].symbols) })
  })
  var upper = function(value) { return String(value || "").toUpperCase() }
  var back = upper(before.featured) === symbol && upper(left) !== symbol && upper(settings.featured) === upper(left)
  return fileSettings(copyWith(settings, { symbols: restore(settings.symbols, before.symbols), lists: lists,
    pinned: !settings.pinned && before.pinned === symbol && settings.symbols.indexOf(symbol) < 0 ? symbol : settings.pinned,
    featured: back ? symbol : settings.featured }))
}

function withListOrder(settings, order, name, reversed) {
  var target = name !== undefined ? name : settings.list
  if (target !== "" && listIndex(settings.lists, target) < 0) return settings
  return withList(settings, target, function(list) {
    return copyWith(list, { order: normalizeOrder(order), reversed: normalizeReversed(order, reversed) })
  })
}

function withManualOrder(settings, symbols, name) {
  var target = name !== undefined ? name : settings.list
  if (target !== "" && listIndex(settings.lists, target) < 0) return settings
  return withList(settings, target, function(list) {
    var moved = normalizeSymbols(symbols)
    if (moved.length !== list.symbols.length) return list
    var held = Object.create(null)
    for (var i = 0; i < list.symbols.length; i++) held[list.symbols[i]] = true
    var same = moved.every(function(s) { return held[s] === true })
    return same ? copyWith(list, { symbols: moved, order: "manual", reversed: false }) : list
  })
}

// A new list is shown, empty, to fill. Made from a stock's lists, it holds
// that stock, and the list on show stays.
function withListCreated(settings, name, symbol) {
  if (listNameProblem(name, settings.lists) !== "") return settings
  var list = { name: listName(name), symbols: symbol ? [symbol] : [], order: "manual", reversed: false }
  return fileSettings(copyWith(settings, { lists: settings.lists.concat([list]), list: symbol ? settings.list : list.name }))
}

function renameProblem(settings, name, newName) {
  return listNameProblem(newName, settings.lists.filter(function(list) { return list.name !== name }))
}

function withListRenamed(settings, name, newName) {
  var i = listIndex(settings.lists, name)
  if (i < 0 || renameProblem(settings, settings.lists[i].name, newName) !== "") return settings
  var lists = settings.lists.slice()
  lists[i] = copyWith(lists[i], { name: listName(newName) })
  var current = settings.list === settings.lists[i].name ? lists[i].name : settings.list
  return fileSettings(copyWith(settings, { lists: lists, list: current }))
}

function withListMoved(settings, name, delta) {
  var from = listIndex(settings.lists, name)
  if (from < 0) return settings
  return fileSettings(copyWith(settings, { lists: movedSymbols(settings.lists, from, from + delta) }))
}

function withListDeleted(settings, name) {
  var i = listIndex(settings.lists, name)
  if (i < 0) return settings
  var lists = settings.lists.slice()
  lists.splice(i, 1)
  return fileSettings(copyWith(settings, { lists: lists }))
}

// Both as `fileSettings` returns them, so their keys come in one order.
function settingsEqual(left, right) {
  return left === right || JSON.stringify(left) === JSON.stringify(right)
}

function listsHeld(settings) {
  return JSON.stringify([settings.symbols, settings.lists.map(function(list) { return [list.name, list.symbols] })])
}

// The settings rode the plugin ID's bar entry before the lists file.
function settingsFromBar(config, id) {
  var bar = barEntryFor(config, id)
  if (!bar || (typeof bar.symbols !== "string" && !Array.isArray(bar.symbols)) || !bar.symbols.length) return null
  var from = {}
  for (var key in fileSettings(null)) if (key in bar) from[key] = bar[key]
  return fileSettings(from)
}

function movedSymbols(symbols, from, to) {
  var list = symbols.slice()
  if (from < 0 || from >= list.length || to < 0 || to >= list.length) return list
  var item = list.splice(from, 1)[0]
  list.splice(to, 0, item)
  return list
}

var VALID_PLUGIN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

function validPluginId(id) {
  if (typeof id !== "string" || !VALID_PLUGIN_ID.test(id)) return false
  return id.indexOf("..") < 0
}


// ---- Release checks

// `omarchy plugin update` moves to main, which moves only at a release, so
// main's manifest names the newest Stonks.

var MANIFEST_URL = "https://raw.githubusercontent.com/gmchande/omarchy-stonks/main/manifest.json"

// A clone `omarchy plugin update` moves to main: one whose origin, in its
// `.git/config`, is this repo on GitHub, by any URL git takes for it,
// quoted or not. A fork's clone updates from the fork, so main's version
// isn't its to offer.
function updatesFromMain(config) {
  var origin = false
  return String(config).split("\n").some(function(line) {
    var section = line.match(/^\s*\[(.*)\]\s*$/)
    if (section) {
      origin = /^remote\s+"origin"$/i.test(section[1].trim())
      return false
    }
    var url = origin ? line.match(/^\s*url\s*=\s*"?([^"\s;#]+)"?\s*(?:[;#].*)?$/i) : null
    return !!url && /^(?:https:\/\/|ssh:\/\/git@|git:\/\/|git@)github\.com[:\/]gmchande\/omarchy-stonks(\.git)?\/?$/i.test(url[1])
  })
}

// What the footer says of saving and updating, from `state`, { unreadable,
// saveFailed, editsUnsaved, updatedTo, releasedTo }: the lists file can't be
// read, a save didn't land, changes made meanwhile wait, Stonks was updated
// to `updatedTo` and wants the shell restarted, a newer `releasedTo` is out.
// A save that didn't land is said ahead of the update, since a restart would
// lose the changes. Where the fix won't fit beside the notice, it drops "or
// remove" and keeps the file's full path, `listsFile`.
function footerNotice(state, listsFile) {
  var updatedTo = state.updatedTo || ""
  var unsaved = state.unreadable ? !!state.editsUnsaved : !!state.saveFailed
  var restartable = !unsaved && !state.unreadable
  return {
    unreadable: !!state.unreadable,
    saveFailed: !!state.saveFailed,
    updatedTo: updatedTo,
    text: unsaved ? "Your changes aren't saved" : state.unreadable ? "Couldn't load your watchlists"
      : updatedTo !== "" ? "Updated to " + updatedTo + " · click to restart the shell" : "",
    actions: state.unreadable ? ["fix or remove " + listsFile, "fix " + listsFile] : unsaved ? ["click to try again"] : [],
    updateOffer: state.releasedTo && updatedTo === "" ? state.releasedTo : "",
    restartable: restartable
  }
}

var VERSION = /^\d+(\.\d+)*$/
var MAX_VERSION = 32

function validVersion(version) {
  return typeof version === "string" && version.length <= MAX_VERSION && VERSION.test(version)
}

function manifestVersion(text) {
  var version
  try { version = JSON.parse(text).version } catch (e) { return "" }
  return validVersion(version) ? version : ""
}

function isNewer(version, than) {
  if (!validVersion(version) || !validVersion(than)) return false
  var a = version.split(".").map(Number)
  var b = than.split(".").map(Number)
  for (var i = 0; i < Math.max(a.length, b.length); i++) {
    var x = a[i] || 0
    var y = b[i] || 0
    if (x !== y) return x > y
  }
  return false
}
