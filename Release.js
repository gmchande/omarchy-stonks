.pragma library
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
    return !!url && /github\.com[:\/]gmchande\/omarchy-stonks(\.git)?\/?$/i.test(url[1])
  })
}

// The id every user's install has. A copy run under another, beside it,
// wears a mark on its pill (`otherCopy`), so the two tell apart; a user
// never sees it.
var RELEASED_ID = "grvc.stonks"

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
    text: unsaved ? "Your changes aren't saved" : state.unreadable ? "Couldn't load your lists"
      : updatedTo !== "" ? "Updated to " + updatedTo + " · click to restart the shell" : "",
    actions: state.unreadable ? ["fix or remove " + listsFile, "fix " + listsFile] : unsaved ? ["click to try again"] : [],
    updateOffer: state.releasedTo && updatedTo === "" ? state.releasedTo : "",
    restartable: restartable
  }
}

function otherCopy(id) {
  return !!id && id !== RELEASED_ID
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
