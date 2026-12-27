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

// Qt reads each byte that isn't UTF-8 as U+FFFD (3 bytes) and drops a leading
// UTF-8 BOM (3 bytes): text holding U+FFFD is whole only when its UTF-8 byte
// count matches the bytes read (or 3 fewer).
function wholeText(text, bytes) {
  if (text.indexOf("\ufffd") < 0) return true
  var made = fileBytes(text)
  return made === bytes || made === bytes - 3
}

// Bounded HTTPS batch runner (`Http.js` + `Service.qml`): `curl -q -K -` reads
// allowlisted HTTPS URLs, headers, and limits over stdin so nothing appears in
// `/proc/<pid>/cmdline`, `~/.curlrc` (`-q`) is ignored, and redirects stay off;
// `stdbuf -o0 head -c` caps decompressed stdout.
function curlFetch(urlCount, totalCap) {
  var n = urlCount > 0 ? Math.min(10, Math.floor(urlCount)) : 0
  var cap = totalCap > 0 ? Math.min(64 * 1024 * 1024, Math.floor(totalCap)) : 0
  if (n === 0 || cap === 0) return []
  return bounded(10 * n + 5, ["sh", "-c",
    "curl -q -K - | exec stdbuf -o0 head -c \"$1\"", "sh", String(cap)])
}

// Reads the watchlists file off the shell's thread (`Storage`): resolves a
// dotfiles symlink where the target is a regular file owned by the reader in a
// folder owned by the reader (refusing dangling links, devices, pipes,
// folders, and links into folders owned by others), reads at most `cap + 1`
// bytes with `O_NONBLOCK` so a FIFO or huge file can never stall or exhaust
// shell memory, and confirms `stat` and link target held across the read.
// Never changes permissions on read.
// Exits: 0 = ok (stdout = bytes, stderr = "meta <rev> <writable>"),
//        2 = changed mid-read, 3 = missing, 4 = refused.
function readLists(path, cap) {
  if (!path) return []
  return bounded(5, ["sh", "-c",
    "path=$1; cap=$2; dir=${path%/*}\n"
    + "if [ -L \"$path\" ]; then\n"
    + "  [ -d \"$dir\" ] && [ -O \"$dir\" ] || exit 4\n"
    + "  link=1\n"
    + "  target=$(realpath -e -- \"$path\" 2>/dev/null) || exit 4\n"
    + "  [ -f \"$target\" ] && [ ! -L \"$target\" ] && [ -O \"$target\" ] && [ -O \"${target%/*}\" ] || exit 4\n"
    + "else\n"
    + "  link=0\n"
    + "  if [ ! -d \"$dir\" ]; then [ ! -e \"$dir\" ] && [ ! -L \"$dir\" ] && exit 3 || exit 4; fi\n"
    + "  [ -O \"$dir\" ] || exit 4\n"
    + "  [ -e \"$path\" ] || exit 3\n"
    + "  [ -f \"$path\" ] && [ -O \"$path\" ] || exit 4\n"
    + "  target=$path\n"
    + "fi\n"
    + "[ -w \"$target\" ] && writable=1 || writable=0\n"
    + "rev1=$(stat -c '%d:%i:%h:%s:%.9Y:%04a:%u:%g:%.9Z' -- \"$target\" 2>/dev/null) || exit 4\n"
    + "dd if=\"$target\" iflag=nonblock,count_bytes bs=65536 count=\"$((cap + 1))\" status=none || exit 4\n"
    + "rev2=$(stat -c '%d:%i:%h:%s:%.9Y:%04a:%u:%g:%.9Z' -- \"$target\" 2>/dev/null) || exit 4\n"
    + "[ \"$rev1\" = \"$rev2\" ] || exit 2\n"
    + "if [ \"$link\" = 1 ]; then\n"
    + "  t2=$(realpath -e -- \"$path\" 2>/dev/null) || exit 2\n"
    + "  [ \"$t2\" = \"$target\" ] || exit 2\n"
    + "else\n"
    + "  [ ! -L \"$path\" ] || exit 2\n"
    + "fi\n"
    + "printf 'meta %s:%s %s\\n' \"$link\" \"$rev2\" \"$writable\" >&2",
    "sh", path, String(cap)])
}

function readListsAnswer(code, bytes, text, stderr, cap) {
  if (code === 3) return { kind: "missing" }
  if (code === 2) return { kind: "changed" }
  if (code !== 0 || bytes > cap || !wholeText(String(text), bytes)) return { kind: "refused" }
  var m = String(stderr || "").match(/(?:^|\n)meta (\S+) ([01])(?:\n|$)/)
  if (!m) return { kind: "changed" }
  return { kind: "ok", text: String(text), rev: m[1], writable: m[2] === "1" }
}

// Publishes the watchlists file into a private 0600 temp file beside the
// target and commits it atomically: `create` hard-links exclusively (`ln`) so
// an unexpected colliding file is never clobbered; `replace` verifies
// ownership, writability (`[ -w ]`, never overriding a read-only watchlist),
// and `STONKS_REV` before staging and right before `mv --exchange`, then
// verifies the displaced file's metadata matches `STONKS_REV` (aside from
// ctime, which `RENAME_EXCHANGE` updates) — swapping the displaced file back
// if an external save landed in between. `STONKS_TEXT` and `STONKS_REV` travel
// via process environment rather than argv.
// Exits: 0 = landed ("<rev>"), 2 = conflict, 1 = error/refused.
function publishLists(path, mode) {
  if (!path || (mode !== "create" && mode !== "replace")) return []
  return bounded(5, ["sh", "-c",
    "path=$1; mode=$2; dir=${path%/*}\n"
    + "[ -n \"$STONKS_TEXT\" ] || exit 1\n"
    + "if [ -d \"$dir\" ]; then [ -O \"$dir\" ] || exit 1\n"
    + "else [ ! -L \"$dir\" ] && mkdir -p -- \"$dir\" && [ -d \"$dir\" ] && [ -O \"$dir\" ] || exit 1; fi\n"
    + "if [ \"$mode\" = create ]; then\n"
    + "  [ ! -e \"$path\" ] && [ ! -L \"$path\" ] || exit 2\n"
    + "  stage=$path\n"
    + "else\n"
    + "  [ -n \"$STONKS_REV\" ] || exit 2\n"
    + "  if [ -L \"$path\" ]; then\n"
    + "    link=1\n"
    + "    stage=$(realpath -e -- \"$path\" 2>/dev/null) || exit 1\n"
    + "    [ -O \"${stage%/*}\" ] || exit 1\n"
    + "  else\n"
    + "    link=0\n"
    + "    [ -e \"$path\" ] || exit 2\n"
    + "    stage=$path\n"
    + "  fi\n"
    + "  [ -f \"$stage\" ] && [ ! -L \"$stage\" ] && [ -O \"$stage\" ] && [ -w \"$stage\" ] || exit 1\n"
    + "  rev=$(stat -c '%d:%i:%h:%s:%.9Y:%04a:%u:%g:%.9Z' -- \"$stage\" 2>/dev/null) || exit 2\n"
    + "  [ \"$link:$rev\" = \"$STONKS_REV\" ] || exit 2\n"
    + "fi\n"
    + "umask 077 && tmp=$(mktemp -- \"$stage.XXXXXX\") || exit 1\n"
    + "trap '[ -n \"$tmp\" ] && rm -f -- \"$tmp\"' EXIT\n"
    + "trap 'exit 143' INT TERM\n"
    + "printf '%s' \"$STONKS_TEXT\" > \"$tmp\" || exit 1\n"
    + "ours=$(stat -c '%d:%i:%h:%s:%.9Y:%04a:%u:%g' -- \"$tmp\" 2>/dev/null) || exit 1\n"
    + "if [ \"$mode\" = create ]; then\n"
    + "  if ! ln -- \"$tmp\" \"$path\" 2>/dev/null; then\n"
    + "    [ -e \"$path\" ] || [ -L \"$path\" ] && exit 2\n"
    + "    exit 1\n"
    + "  fi\n"
    + "  trap '' INT TERM\n"
    + "  rm -f -- \"$tmp\"\n"
    + "  tmp=\n"
    + "  newrev=$(stat -c '%d:%i:%h:%s:%.9Y:%04a:%u:%g:%.9Z' -- \"$path\" 2>/dev/null) || exit 0\n"
    + "  [ \"${newrev%:*}\" = \"$ours\" ] && printf '0:%s\\n' \"$newrev\"\n"
    + "  exit 0\n"
    + "fi\n"
    + "if [ -L \"$path\" ]; then\n"
    + "  link2=1\n"
    + "  target2=$(realpath -e -- \"$path\" 2>/dev/null) || exit 1\n"
    + "else\n"
    + "  link2=0\n"
    + "  target2=$path\n"
    + "fi\n"
    + "[ \"$link2\" = \"$link\" ] && [ \"$target2\" = \"$stage\" ] || exit 2\n"
    + "[ -f \"$stage\" ] && [ ! -L \"$stage\" ] && [ -O \"$stage\" ] && [ -w \"$stage\" ] || exit 1\n"
    + "rev2=$(stat -c '%d:%i:%h:%s:%.9Y:%04a:%u:%g:%.9Z' -- \"$stage\" 2>/dev/null) || exit 2\n"
    + "[ \"$link:$rev2\" = \"$STONKS_REV\" ] || exit 2\n"
    + "staged=$tmp\n"
    + "tmp=\n"
    + "trap '' INT TERM\n"
    + "if ! mv --exchange -- \"$staged\" \"$stage\" 2>/dev/null; then\n"
    + "  rm -f -- \"$staged\"\n"
    + "  [ ! -e \"$stage\" ] && [ ! -L \"$stage\" ] && exit 2\n"
    + "  exit 1\n"
    + "fi\n"
    + "displaced=$(stat -c '%d:%i:%h:%s:%.9Y:%04a:%u:%g' -- \"$staged\" 2>/dev/null) || displaced=\n"
    + "if [ \"$link\" = 1 ]; then\n"
    + "  t3=$(realpath -e -- \"$path\" 2>/dev/null) || t3=\n"
    + "else\n"
    + "  [ ! -L \"$path\" ] && t3=$path || t3=\n"
    + "fi\n"
    + "if [ \"$link:$displaced\" = \"${STONKS_REV%:*}\" ] && [ \"$t3\" = \"$stage\" ]; then\n"
    + "  rm -f -- \"$staged\"\n"
    + "  newrev=$(stat -c '%d:%i:%h:%s:%.9Y:%04a:%u:%g:%.9Z' -- \"$stage\" 2>/dev/null) || exit 0\n"
    + "  [ \"${newrev%:*}\" = \"$ours\" ] && printf '%s:%s\\n' \"$link\" \"$newrev\"\n"
    + "  exit 0\n"
    + "fi\n"
    + "cur=$(stat -c '%d:%i:%h:%s:%.9Y:%04a:%u:%g' -- \"$stage\" 2>/dev/null) || cur=\n"
    + "if [ \"$cur\" = \"$ours\" ] && mv --exchange -- \"$staged\" \"$stage\" 2>/dev/null; then\n"
    + "  back=$(stat -c '%d:%i:%h:%s:%.9Y:%04a:%u:%g' -- \"$staged\" 2>/dev/null) || back=\n"
    + "  if [ \"$back\" = \"$ours\" ]; then\n"
    + "    rm -f -- \"$staged\"\n"
    + "    exit 2\n"
    + "  fi\n"
    + "fi\n"
    + "printf 'stonks: preserved displaced watchlist at %s\\n' \"$staged\" >&2\n"
    + "exit 1",
    "sh", path, mode])
}

function readPublishedLists(text) {
  var rev = String(text || "").trim()
  return /^[01]:\S+$/.test(rev) ? rev : ""
}

// Byte-bounded, non-blocking regular-file reader for boot cache seed and
// first-run shell.json migration (refuses symlinks, FIFOs, devices, and files
// owned by other users; caps the read itself at `cap + 1` bytes).
function readSaved(path, cap) {
  if (!path) return []
  return bounded(5, ["sh", "-c",
    "dir=${1%/*}\n"
    + "[ ! -L \"$dir\" ] && [ ! -L \"$1\" ] || exit 4\n"
    + "[ -e \"$1\" ] || exit 3\n"
    + "[ -f \"$1\" ] && [ -O \"$1\" ] || exit 4\n"
    + "exec dd if=\"$1\" iflag=nonblock,count_bytes bs=65536 count=\"$2\" status=none",
    "sh", path, String((Number(cap) > 0 ? Math.floor(Number(cap)) : 0) + 1)])
}

function readSavedFile(code, bytes, text, cap) {
  if (code === 0 && bytes <= cap && wholeText(String(text), bytes)) return { text: String(text) }
  if (code === 3) return { missing: true }
  return { refused: true }
}

// Off-thread Wayland clipboard / primary-selection reader (`Field`): bounded
// to 2 s and `cap + 1` bytes so a streaming or oversized clipboard provider
// never blocks the shell's GUI thread or exhausts its memory.
function pastedText(primary, cap) {
  var limit = cap > 0 ? Math.floor(cap) : 4096
  return bounded(2, ["bash", "-c", "set -o pipefail; wl-paste " + (primary ? "--primary " : "")
    + "--no-newline --type text | head -c " + (limit + 1)])
}

function readPastedText(code, bytes, text, cap) {
  if (code !== 0 || bytes > cap || !wholeText(String(text), bytes)) return null
  return String(text).replace(/\r\n|[\r\n\u2028\u2029]/g, " ")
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
// no-follow enforcement on the final target PNG), prunes abandoned staging
// reservations older than 10 minutes, and reserves a private 0600 staging PNG
// inside Stonks' 0700 cache directory.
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
    + "now=${EPOCHSECONDS:-0}\n"
    + "if [ \"$now\" -gt 0 ] && command -v stat > /dev/null; then\n"
    + "  for old in \"$cache\"/shot-*.png; do\n"
    + "    [ -f \"$old\" ] && [ ! -L \"$old\" ] && [ -O \"$old\" ] || continue\n"
    + "    mt=$(stat -c %Y -- \"$old\" 2>/dev/null) || continue\n"
    + "    [ $((now - mt)) -ge 600 ] && rm -f -- \"$old\"\n"
    + "  done\n"
    + "fi\n"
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
