.pragma library
.import "Settings.js" as Settings
// The commands Stonks runs that carry shell code, as the argument lists a
// Process takes, each beside the rule that reads what it prints.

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
// folder, and picks a non-colliding timestamped PNG path.
function screenshotPrepare(symbol, omasnapDir, xdgPictures, legacyPictures) {
  return bounded(5, ["sh", "-c",
    "if command -v omasnap > /dev/null; then\n"
    + "  editor=omasnap\n"
    + "  conf=$2\n"
    + "  case $conf in '~') conf=$HOME ;; '~/'*) conf=$HOME${conf#'~'} ;; esac\n"
    + "  pic=${3:-$HOME/Pictures}\n"
    + "  dir=${OMASNAP_SCREENSHOT_DIR:-${OMARCHY_SCREENSHOT_DIR:-${conf:-$pic/Screenshots}}}\n"
    + "else\n"
    + "  editor=${OMARCHY_SCREENSHOT_EDITOR:-tensaku-edit}\n"
    + "  dir=${OMARCHY_SCREENSHOT_DIR:-$4}\n"
    + "  case $dir in '$HOME'*) dir=$HOME${dir#'$HOME'} ;; '${HOME}'*) dir=$HOME${dir#'${HOME}'} ;; esac\n"
    + "  dir=${dir:-$HOME/Pictures}\n"
    + "fi\n"
    + "nl='\n'\n"
    + "case $dir in /*) ;; *) exit 1 ;; esac\n"
    + "case $dir in *\"$nl\"*) exit 1 ;; esac\n"
    + "mkdir -p -- \"$dir\" && [ -w \"$dir\" ] || exit 1\n"
    + "stamp=$(date +%Y-%m-%d_%H-%M-%S)\n"
    + "file=$dir/stonks-$1-$stamp.png\n"
    + "n=1\n"
    + "while [ -e \"$file\" ] || [ -L \"$file\" ]; do\n"
    + "  n=$((n + 1))\n"
    + "  [ \"$n\" -le 1000 ] || exit 1\n"
    + "  file=$dir/stonks-$1-$stamp-$n.png\n"
    + "done\n"
    + "printf '%s\\n%s\\n' \"$editor\" \"$file\"\n",
    "sh", symbol, omasnapDir, xdgPictures, legacyPictures])
}

// { editor, file }, or null for an answer that names no whole file.
function readScreenshotPrepare(text) {
  var printed = String(text).replace(/\n$/, "")
  var cut = printed.indexOf("\n")
  var file = printed.slice(cut + 1)
  if (cut < 1 || file.charAt(0) !== "/" || file.indexOf("\n") >= 0) return null
  return { editor: printed.slice(0, cut), file: file }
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

// The sounds': once a run, the md5s of what the sounds are made from, each
// look's stamp, and the files no newer than it.
function soundSurvey(pluginFolder, cacheFolder) {
  return bounded(5, ["sh", "-c", "{ cd -- \"$1\" && md5sum -- ChartSound.js Sounds.qml Waking.js sounds/*/*.wav && cd -- \"$2\" || exit 0\n"
    + "for look in smooth retro; do\n"
    + "  [ -f \"stamp-$look\" ] || continue\n"
    + "  printf 'stamp %s %s\\n' \"$look\" \"$(head -c 64 -- \"stamp-$look\")\"\n"
    + "  for f in chime-*\"$look\"-*.wav lead-\"$look\"-*.wav; do\n"
    + "    [ -f \"$f\" ] && ! [ \"$f\" -nt \"stamp-$look\" ] && printf 'have %s\\n' \"$f\"\n"
    + "  done\n"
    + "done; } | head -c 65536", "sh", pluginFolder, cacheFolder])
}

function readSoundSurvey(text, fixed) {
  var sums = { smooth: [], retro: [] }
  var stamps = {}
  var have = {}
  String(text).split("\n").forEach(function(line) {
    var sum = line.match(/^[0-9a-f]{32}  (.+)$/)
    var own = sum ? sum[1].match(/^sounds\/(smooth|retro)\//) : null
    var word = line.split(" ")
    if (own) sums[own[1]].push(line)
    else if (sum) ["smooth", "retro"].forEach(function(look) { sums[look].push(line) })
    else if (word[0] === "stamp" && word.length === 3) stamps[word[1]] = word[2]
    else if (word[0] === "have" && word.length === 2) have[word[1]] = true
  })
  ;["smooth", "retro"].forEach(function(look) { if (sums[look].length !== 3 + fixed) sums[look] = null })
  return { sums: sums, stamps: stamps, have: have }
}

function bellCheck() {
  return bounded(8, ["bash", "-c", "[ \"$(timeout --foreground -k 1 2 omarchy-shell notifications isDnd 2> /dev/null)\" = off ] || exit 1\n"
    + "set -o pipefail; timeout --foreground -k 1 3 pw-dump | head -c 4000001"])
}

function recording(dump) {
  var nodes
  try { nodes = JSON.parse(dump) } catch (e) { return true }
  return !Array.isArray(nodes) || nodes.some(function(node) {
    var props = node.info && node.info.props || {}
    return node.type === "PipeWire:Interface:Node" && props["media.class"] === "Stream/Input/Audio"
      && node.info.state === "running" && String(props["stream.capture.sink"]) !== "true"
  })
}

function chimePlayer(names, folder) {
  return ["sh", "-c", "while read -r name; do case $name in " + names + ") "
    + "( timeout -k 1 2 pw-play --media-role Notification --latency 30ms \"$1/$name\" & ) ;; esac; done", "sh", folder]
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

function pastedText(primary, cap) {
  return bounded(2, ["bash", "-c", "set -o pipefail; wl-paste " + (primary ? "--primary " : "")
    + "--no-newline --type text | head -c " + (cap + 1)])
}

function readPastedText(code, bytes, text, cap) {
  if (code !== 0 || bytes > cap) return null
  return String(text).replace(/\r\n|[\r\n\u2028\u2029]/g, " ")
}

function primaryCopy() {
  return bounded(5, ["wl-copy", "--primary"])
}

function silenceStream(seconds) {
  return bounded(seconds, ["sh", "-c", "pw-cat -v --playback --raw --rate 24000 --channels 1 --format s16"
    + " --media-role Notification --latency 30ms /dev/zero 2>&1 > /dev/null | dd bs=1 count=65536 status=none"])
}
