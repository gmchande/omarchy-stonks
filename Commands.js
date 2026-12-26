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

// FileView preserves permissions on atomic replacement, and writes through a
// symlink to its target, leaving the link in place.
// - A lists file that is a symlink, as a dotfiles folder linked file by file
//   leaves it, stands for its target where that is a regular file the reader
//   owns in a folder the reader owns: the target is the file tightened. Any
//   other link is refused: a dangling one, one to a device, a folder or a
//   pipe, or one to someone else's file or folder.
// - When `createOnly` is false (existing file): verifies a user-owned parent
//   directory (allowing a dotfiles symlink to a real directory) and tightens
//   the existing file to 0600 (exits 3 if the file vanished meanwhile).
// - When `createOnly` is true (missing file): creates the parent directory if
//   needed and reserves an empty 0600 file exclusively (exits 3 if a file
//   appeared meanwhile so Storage reloads and validates it without
//   overwriting).
function privateLists(path, createOnly) {
  if (!path) return []
  return bounded(5, ["sh", "-c",
    "umask 077\n"
    + "dir=${1%/*}\n"
    + "if [ -d \"$dir\" ]; then [ -O \"$dir\" ] || exit 1\n"
    + "else [ ! -L \"$dir\" ] && mkdir -p -- \"$dir\" && [ -d \"$dir\" ] && [ -O \"$dir\" ] || exit 1; fi\n"
    + "file=$1\n"
    + "if [ -L \"$1\" ]; then\n"
    + "  file=$(realpath -e -- \"$1\" 2>/dev/null) && [ -f \"$file\" ] && [ ! -L \"$file\" ] && [ -O \"$file\" ] && [ -O \"${file%/*}\" ] || exit 1\n"
    + "fi\n"
    + (createOnly
      ? "if [ -f \"$file\" ] && [ ! -s \"$file\" ]; then [ -O \"$file\" ] && chmod -h 600 -- \"$file\" || exit 1\n"
        + "elif [ -e \"$file\" ]; then exit 3\n"
        + "else (set -C && : > \"$file\") 2>/dev/null || { [ ! -L \"$file\" ] && [ -e \"$file\" ] && exit 3 || exit 1; }; fi"
      : "if [ -f \"$file\" ]; then [ -O \"$file\" ] && chmod -h 600 -- \"$file\" || exit 1\n"
        + "elif [ ! -e \"$file\" ]; then exit 3\n"
        + "else exit 1; fi"),
    "sh", path])
}

function privateCache(folder, path) {
  if (!folder || !path) return []
  return bounded(5, ["sh", "-c",
    "umask 077\n"
    + "[ ! -L \"$1\" ] && mkdir -p -m 700 -- \"$1\" && chmod -h 700 -- \"$1\" && [ -d \"$1\" ] && [ -O \"$1\" ] || exit 1\n"
    + "[ ! -L \"$2\" ] || exit 1\n"
    + "if [ -f \"$2\" ]; then [ -O \"$2\" ] && chmod -h 600 -- \"$2\" || exit 1\n"
    + "else [ ! -e \"$2\" ] && set -C && : > \"$2\" || exit 1; fi",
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

function validShotSymbol(symbol) {
  var s = String(symbol || "")
  return /^[a-z0-9][a-z0-9.-]{0,31}$/.test(s) && s.indexOf("..") < 0
}

function validShotStamp(stamp) {
  return /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/.test(String(stamp || ""))
}

// Allows either an executable name (omasnap, tensaku-edit) or an absolute
// executable path (/usr/bin/satty, Omarchy 4.0.6's default), passed as one
// direct argv word with no shell expansion.
function validEditor(editor) {
  var e = String(editor || "")
  if (e.length === 0 || e.length > 256 || e.indexOf("..") >= 0 || e.slice(-1) === "/") return false
  return /^(?:[A-Za-z0-9][A-Za-z0-9._-]{0,63}|\/[A-Za-z0-9._\/-]+)$/.test(e)
}

// Process 1 of 3 for screenshots: resolves editor and target folder (allowing a
// symlinked screenshots folder to a real writable directory while keeping
// no-follow enforcement on the final target PNG) and reserves a private 0600
// staging PNG inside Stonks' 0700 cache directory.
function screenshotPrepare(symbol, stamp, omasnapDir, xdgPictures, legacyPictures, cacheDir) {
  if (!validShotSymbol(symbol) || !validShotStamp(stamp)) return []
  var cache = String(cacheDir || "")
  if (!cache || cache.charAt(0) !== "/" || cache.indexOf("\n") >= 0) return []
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
    + "  case $dir in '$HOME') dir=$HOME ;; '$HOME/'*) dir=$HOME${dir#'$HOME'} ;; '${HOME}') dir=$HOME ;; '${HOME}/'*) dir=$HOME${dir#'${HOME}'} ;; esac\n"
    + "  dir=${dir:-$HOME/Pictures}\n"
    + "fi\n"
    + "nl='\n'\n"
    + "case $dir in /*) ;; *) exit 1 ;; esac\n"
    + "case $dir in *\"$nl\"*) exit 1 ;; esac\n"
    + "case $editor in ''|-*|*..*|*/|*[!A-Za-z0-9._/-]*) exit 1 ;; /*) ;; */*) exit 1 ;; esac\n"
    + "if [ ! -d \"$dir\" ]; then [ ! -L \"$dir\" ] && mkdir -p -- \"$dir\" || exit 1; fi\n"
    + "[ -d \"$dir\" ] && [ -w \"$dir\" ] || exit 1\n"
    + "cache=$6\n"
    + "case $cache in /*) ;; *) exit 1 ;; esac\n"
    + "case $cache in *\"$nl\"*) exit 1 ;; esac\n"
    + "umask 077\n"
    + "[ ! -L \"$cache\" ] && mkdir -p -m 700 -- \"$cache\" && chmod -h 700 -- \"$cache\" && [ -d \"$cache\" ] && [ -O \"$cache\" ] || exit 1\n"
    + "stage=$cache/shot-$1-$2.png\n"
    + "n=1\n"
    + "while [ -e \"$stage\" ] || [ -L \"$stage\" ] || ! (umask 077 && set -C && : > \"$stage\") 2>/dev/null; do\n"
    + "  [ -e \"$stage\" ] || [ -L \"$stage\" ] || exit 1\n"
    + "  n=$((n + 1))\n"
    + "  [ \"$n\" -le 1000 ] || exit 1\n"
    + "  stage=$cache/shot-$1-$2-$n.png\n"
    + "done\n"
    + "printf '%s\\n%s\\n%s\\n' \"$editor\" \"$stage\" \"$dir\"\n",
    "sh", symbol, stamp, omasnapDir, xdgPictures, legacyPictures, cache])
}

// { editor, stage, dir }, or null for an incomplete or invalid answer.
function readScreenshotPrepare(text) {
  var lines = String(text || "").replace(/\n$/, "").split("\n")
  if (lines.length !== 3) return null
  var editor = lines[0], stage = lines[1], dir = lines[2]
  if (!validEditor(editor) || stage.charAt(0) !== "/" || dir.charAt(0) !== "/") return null
  return { editor: editor, stage: stage, dir: dir }
}

// A failed grab or save removes the empty staging reservation.
function screenshotDiscard(stage) {
  if (!stage || String(stage).charAt(0) !== "/") return []
  return bounded(5, ["sh", "-c", "[ ! -L \"$1\" ] && [ -f \"$1\" ] && [ ! -s \"$1\" ] && rm -- \"$1\"", "sh", stage])
}

// Process 2 of 3 for screenshots: copies the PNG to the clipboard strictly
// from Stonks' 0700 staging file, then atomically places it into the verified
// target folder via hardlink (`ln`) + `rm` (or O_EXCL copy across filesystems),
// printing the committed path. Exits 0 on save+copy, 2 on save with copy
// failure, or 1 if commit fails.
function screenshotCommit(stage, dir, symbol, stamp) {
  if (!stage || String(stage).charAt(0) !== "/" || !dir || String(dir).charAt(0) !== "/") return []
  if (!validShotSymbol(symbol) || !validShotStamp(stamp)) return []
  return bounded(5, ["sh", "-c",
    "[ ! -L \"$1\" ] && [ -f \"$1\" ] && [ -O \"$1\" ] || exit 1\n"
    + "copied=0\n"
    + "wl-copy --type image/png < \"$1\" >/dev/null 2>&1 || copied=1\n"
    + "[ -d \"$2\" ] && [ -w \"$2\" ] || { rm -f -- \"$1\"; exit 1; }\n"
    + "dest=$2/stonks-$3-$4.png\n"
    + "n=1\n"
    + "while :; do\n"
    + "  if [ ! -e \"$dest\" ] && [ ! -L \"$dest\" ]; then\n"
    + "    if ln -T -- \"$1\" \"$dest\" 2>/dev/null; then\n"
    + "      rm -- \"$1\" 2>/dev/null || true\n"
    + "      break\n"
    + "    fi\n"
    + "    if [ ! -e \"$dest\" ] && [ ! -L \"$dest\" ]; then\n"
    + "      [ -d \"$2\" ] && [ -w \"$2\" ] || { rm -f -- \"$1\"; exit 1; }\n"
    + "      (\n"
    + "        umask 077\n"
    + "        set -C\n"
    + "        exec > \"$dest\" 2>/dev/null || exit 11\n"
    + "        cat -- \"$1\" || { rm -f -- \"$dest\" 2>/dev/null || true; exit 12; }\n"
    + "      )\n"
    + "      rc=$?\n"
    + "      if [ \"$rc\" -eq 0 ]; then rm -- \"$1\" 2>/dev/null || true; break; fi\n"
    + "      if [ \"$rc\" -eq 12 ]; then rm -f -- \"$1\" 2>/dev/null || true; exit 1; fi\n"
    + "    fi\n"
    + "  fi\n"
    + "  [ -e \"$dest\" ] || [ -L \"$dest\" ] || { rm -f -- \"$1\" 2>/dev/null || true; exit 1; }\n"
    + "  n=$((n + 1))\n"
    + "  [ \"$n\" -le 1000 ] || { rm -f -- \"$1\" 2>/dev/null || true; exit 1; }\n"
    + "  dest=$2/stonks-$3-$4-$n.png\n"
    + "done\n"
    + "printf '%s\\n' \"$dest\"\n"
    + "[ \"$copied\" -eq 0 ] || exit 2\n",
    "sh", stage, dir, symbol, stamp])
}

function readScreenshotCommit(text) {
  var file = String(text || "").replace(/\n$/, "")
  return file.charAt(0) === "/" && file.indexOf("\n") < 0 ? file : ""
}

// Process 3 of 3 for screenshots: direct argv click-to-edit notification (no shell).
function screenshotNotify(file, editor) {
  if (!file || String(file).charAt(0) !== "/" || !validEditor(editor)) return []
  return bounded(5, ["omarchy-notification-send", "Screenshot saved to clipboard and file", "Click to edit",
    "--image", file, "--exec", editor, file])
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
  return bounded(4, ["pw-play", "--media-role", "Notification", "--latency", "30ms", "--", file])
}

// Continuous silent raw PCM stream holding PipeWire awake during scrubbing/replay.
// Uses setpriv --pdeathsig TERM so a crashed or killed shell never leaves pw-play
// holding the audio sink awake.
function silence() {
  return ["setpriv", "--pdeathsig", "TERM", "--", "pw-play", "-a", "--rate", "24000", "--channels", "1", "--format", "s16",
    "--media-role", "Notification", "--latency", "30ms", "--", "/dev/zero"]
}

function restartShell() {
  return ["omarchy", "restart", "shell"]
}

// Updates the plugin in Omarchy's floating presentation terminal, validating
// `pluginId` strictly and passing it as positional argument `$1`. Positional
// `$1` is used rather than an environment variable because `omarchy launch
// floating terminal` goes through `uwsm-app` and `xdg-terminal-exec`, where
// single-instance terminal daemons drop caller environment variables.
// The terminal ends on "Failed" for any exit but 0, so only a failed update
// exits so: one turned down, or already current, changed nothing and is done.
function update(pluginId, restart) {
  if (!Settings.validPluginId(pluginId)) return []
  return ["omarchy", "launch", "floating", "terminal", "with", "presentation",
    "bash -c 'p=\"$HOME/.config/omarchy/plugins/$1\"; exec 9< \"$p\" && flock -n 9"
    + " || { echo \"Stonks is already updating in another terminal.\"; exit 1; };"
    + " was=$(git -C \"$p\" rev-parse HEAD); GIT_PAGER= omarchy plugin update \"$1\""
    + (restart ? " || exit; [[ $(git -C \"$p\" rev-parse HEAD) == \"$was\" ]] || omarchy-shell \"$1\" restartIfSaved" : "")
    + "' bash '" + pluginId + "'"]
}
