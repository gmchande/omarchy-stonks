.pragma library
.import "Settings.js" as Settings
// The commands Stonks runs, as the argument lists a Process takes, each beside
// the rule that reads what it prints.

// Every finite command runs under `timeout`. Single-binary commands pass
// straight to `timeout -k 1` with no extra shell or `setpriv` fork; shell
// pipelines (`sh -c` / `bash -c`) keep `setpriv --pdeathsig USR1` so killing
// `timeout` tears down the whole pipeline process group cleanly.
function bounded(seconds, argv) {
  var isShell = (argv[0] === "sh" || argv[0] === "bash") && argv[1] === "-c"
  if (!isShell) return ["timeout", "-k", "1", String(seconds)].concat(argv)
  return ["timeout", "-k", "1", String(seconds), "setpriv", "--pdeathsig", "USR1", "--", argv[0], "-c",
    "read -r _ _ _ parent group _ < /proc/$$/stat && [ \"$parent\" = \"$group\" ] || exit 125\n"
    + "trap 'kill -KILL 0' USR1\n"
    + "exec 3<&0\n"
    + "(\n" + argv[2] + "\n) <&3 3<&- &\n"
    + "wait $!", argv[3] || argv[0]].concat(argv.slice(4))
}

// FileView preserves permissions on atomic replacement. Tightens an existing
// non-symlink lists file to 0600, or reserves an empty 0600 file before the
// first write so the file is 0600 from the first byte written.
function privateLists(path) {
  return bounded(5, ["sh", "-c",
    "umask 077\n"
    + "[ ! -L \"$1\" ] || exit 1\n"
    + "dir=${1%/*}\n"
    + "[ ! -L \"$dir\" ] && mkdir -p -- \"$dir\" || exit 1\n"
    + "if [ -f \"$1\" ]; then chmod -h 600 -- \"$1\"\n"
    + "else [ ! -e \"$1\" ] && set -C && : > \"$1\"; fi",
    "sh", path])
}

function privateCache(folder, path) {
  return bounded(5, ["sh", "-c",
    "umask 077\n"
    + "[ ! -L \"$1\" ] && mkdir -p -m 700 -- \"$1\" && chmod -h 700 -- \"$1\" || exit 1\n"
    + "[ ! -L \"$2\" ] || exit 1\n"
    + "if [ -f \"$2\" ]; then chmod -h 600 -- \"$2\"\n"
    + "else [ ! -e \"$2\" ] && set -C && : > \"$2\"; fi",
    "sh", folder, path])
}

// Reads [output] directory= from omasnap.conf (loaded asynchronously via
// FileView), matching Omasnap's output folder setting without a full QSettings
// parser. Strips BOM, ignores comments, handles optional quotes, and rejects
// comma-separated lists or typed @Variant/@ByteArray values.
function omasnapFolder(text) {
  var lines = String(text || "").replace(/^\ufeff/, "").split(/\r?\n/)
  var section = ""
  var found = ""
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim()
    if (line === "" || line.charAt(0) === ";" || line.charAt(0) === "#") continue
    if (line.charAt(0) === "[") {
      var close = line.indexOf("]")
      section = (close < 0 ? line.slice(1) : line.slice(1, close)).trim()
      continue
    }
    if (section !== "output") continue
    var eq = line.indexOf("=")
    if (eq < 0 || line.slice(0, eq).trim() !== "directory") continue
    var raw = line.slice(eq + 1).trim()
    var val = ""
    if (raw.charAt(0) === "\"") {
      var end = raw.indexOf("\"", 1)
      val = end > 0 ? raw.slice(1, end).replace(/\\t/g, "\t").replace(/\\([\\"])/g, "$1") : raw.slice(1)
    } else {
      var semi = raw.indexOf(";")
      if (semi >= 0) raw = raw.slice(0, semi)
      if (raw.indexOf(",") >= 0) { found = ""; continue }
      val = raw.replace(/\\t/g, "\t").trim()
    }
    if (val.indexOf("@String(") === 0 && val.slice(-1) === ")") val = val.slice(8, -1)
    else if (/^@(ByteArray|Variant|DateTime|Rect|Size|Point)\(/.test(val) || val === "@Invalid()") { found = ""; continue }
    found = val.trim()
  }
  return found
}

// Reads XDG_PICTURES_DIR="..." from ~/.config/user-dirs.dirs as plain text.
function userDirsPictures(text) {
  var lines = String(text || "").split(/\r?\n/)
  var found = ""
  for (var i = 0; i < lines.length; i++) {
    var m = /^XDG_PICTURES_DIR="(.*)"\s*$/.exec(lines[i])
    if (m) found = m[1]
  }
  return found
}

// Process 1 of 2 for screenshots: resolves editor and target folder (for
// Omarchy 4.5 Omasnap or Omarchy 4.0 Tensaku), validates and creates the
// folder, and reserves a private timestamped PNG before the asynchronous grab.
function screenshotPrepare(symbol, stamp, omasnapDir, xdgPictures, legacyPictures) {
  if (!/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/.test(String(stamp || ""))) return []
  return bounded(5, ["sh", "-c",
    "if command -v omasnap > /dev/null; then\n"
    + "  editor=omasnap\n"
    + "  conf=$3\n"
    + "  case $conf in '~') conf=$HOME ;; '~/'*) conf=$HOME${conf#'~'} ;; esac\n"
    + "  pic=${4:-$HOME/Pictures}\n"
    + "  dir=${OMASNAP_SCREENSHOT_DIR:-${OMARCHY_SCREENSHOT_DIR:-${conf:-$pic/Screenshots}}}\n"
    + "else\n"
    + "  editor=${OMARCHY_SCREENSHOT_EDITOR:-tensaku-edit}\n"
    + "  dir=${OMARCHY_SCREENSHOT_DIR:-$5}\n"
    + "  case $dir in '$HOME'*) dir=$HOME${dir#'$HOME'} ;; '${HOME}'*) dir=$HOME${dir#'${HOME}'} ;; esac\n"
    + "  dir=${dir:-$HOME/Pictures}\n"
    + "fi\n"
    + "nl='\n'\n"
    + "case $dir in /*) ;; *) exit 1 ;; esac\n"
    + "case $editor in ''|*\"$nl\"*) exit 1 ;; esac\n"
    + "case $dir in *\"$nl\"*) exit 1 ;; esac\n"
    + "mkdir -p -- \"$dir\" && [ -w \"$dir\" ] || exit 1\n"
    + "file=$dir/stonks-$1-$2.png\n"
    + "n=1\n"
    + "while [ -e \"$file\" ] || [ -L \"$file\" ] || ! (umask 077 && set -C && : > \"$file\") 2>/dev/null; do\n"
    + "  [ -e \"$file\" ] || [ -L \"$file\" ] || exit 1\n"
    + "  n=$((n + 1))\n"
    + "  [ \"$n\" -le 1000 ] || exit 1\n"
    + "  file=$dir/stonks-$1-$2-$n.png\n"
    + "done\n"
    + "printf '%s\\n%s\\n' \"$editor\" \"$file\"\n",
    "sh", symbol, stamp, omasnapDir, xdgPictures, legacyPictures])
}

// { editor, file }, or null for an answer that names no whole file.
function readScreenshotPrepare(text) {
  var printed = String(text).replace(/\n$/, "")
  var cut = printed.indexOf("\n")
  var file = printed.slice(cut + 1)
  if (cut < 1 || file.charAt(0) !== "/" || file.indexOf("\n") >= 0) return null
  return { editor: printed.slice(0, cut), file: file }
}

// A failed grab or save leaves the reservation empty.
function screenshotDiscard(file) {
  return bounded(5, ["sh", "-c", "[ ! -L \"$1\" ] && [ -f \"$1\" ] && [ ! -s \"$1\" ] && rm -- \"$1\"", "sh", file])
}

// Process 2 of 2 for screenshots: copies the saved PNG to the clipboard and
// announces it with Omarchy's click-to-edit notification. Exits 2 if wl-copy
// fails, 0 once copied (notification is best effort).
function screenshotFinish(file, editor) {
  return bounded(5, ["sh", "-c",
    "wl-copy --type image/png < \"$1\" || exit 2\n"
    + "omarchy-notification-send 'Screenshot saved to clipboard and file' 'Click to edit'"
    + " --image \"$1\" --exec \"$2\" \"$1\" || true\n",
    "sh", file, editor])
}

// Qt reads each byte that isn't UTF-8 as U+FFFD, three bytes, and drops a
// byte-order mark at the start, three bytes: a text holding U+FFFD is the
// file's whole only if it comes to the bytes read, or three fewer.
function wholeText(text, bytes) {
  if (text.indexOf("\ufffd") < 0) return true
  var made = fileBytes(text)
  return made === bytes || made === bytes - 3
}

// How many bytes `text` takes in a file, as UTF-8.
function fileBytes(text) {
  var bytes = 0
  for (var i = 0; i < text.length; i++) {
    var c = text.charCodeAt(i)
    if (c < 0x80) bytes += 1
    else if (c < 0x800) bytes += 2
    else if (c >= 0xd800 && c < 0xdc00 && i + 1 < text.length) { bytes += 4; i++ }
    else bytes += 3
  }
  return bytes
}

// A file of the plugin's as a path a command can take, from the URL QML
// resolves it to.
function pluginPath(url, shellDir) {
  var s = String(url)
  if (s.indexOf("qs:@/qs/") === 0) return shellDir + "/" + decodeURIComponent(s.slice(8))
  return decodeURIComponent(s.replace(/^(qs|file):\/\//, ""))
}

// Checks Omarchy's Do Not Disturb flag; mic activity is checked in-process via
// PipeWire.
function dndCheck() {
  return bounded(3, ["omarchy-shell", "notifications", "isDnd"])
}

function play(file) {
  if (!file) return []
  return bounded(4, ["pw-play", "--media-role", "Notification", "--latency", "30ms", file])
}

function chimePlayer(names, folder) {
  return ["sh", "-c", "while read -r name; do case $name in " + names + ") "
    + "( timeout -k 1 2 pw-play --media-role Notification --latency 30ms \"$1/$name\" & ) ;; esac; done", "sh", folder]
}

function restartShell() {
  return ["omarchy", "restart", "shell"]
}

// Updates the plugin in Omarchy's floating presentation terminal, validating
// `pluginId` strictly and passing it as positional argument `$1` rather than
// interpolating it into shell syntax.
function update(pluginId, restart) {
  if (!Settings.validPluginId(pluginId)) return []
  return ["omarchy", "launch", "floating", "terminal", "with", "presentation",
    "bash -c 'p=\"$HOME/.config/omarchy/plugins/$1\"; exec 9< \"$p\" && flock -n 9"
    + " || { echo \"Stonks is already updating in another terminal.\"; exit 1; };"
    + " was=$(git -C \"$p\" rev-parse HEAD); GIT_PAGER= omarchy plugin update \"$1\""
    + (restart ? " && [[ $(git -C \"$p\" rev-parse HEAD) != \"$was\" ]] && omarchy-shell \"$1\" restartIfSaved" : "")
    + "' bash '" + pluginId + "'"]
}
