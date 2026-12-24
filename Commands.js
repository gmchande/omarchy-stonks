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

var SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]

function sha256Bytes(buf) {
  var src = buf instanceof Uint8Array ? buf : new Uint8Array(buf || 0)
  var len = src.length
  var bitLen = len * 8
  var total = (len + 9 + 63) & ~63
  var padded = new Uint8Array(total)
  padded.set(src)
  padded[len] = 0x80
  var hi = Math.floor(bitLen / 0x100000000)
  var lo = bitLen >>> 0
  padded[total - 8] = (hi >>> 24) & 255
  padded[total - 7] = (hi >>> 16) & 255
  padded[total - 6] = (hi >>> 8) & 255
  padded[total - 5] = hi & 255
  padded[total - 4] = (lo >>> 24) & 255
  padded[total - 3] = (lo >>> 16) & 255
  padded[total - 2] = (lo >>> 8) & 255
  padded[total - 1] = lo & 255

  var h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a
  var h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19
  var w = new Int32Array(64)
  for (var off = 0; off < total; off += 64) {
    for (var i = 0; i < 16; i++) {
      var p = off + i * 4
      w[i] = (padded[p] << 24) | (padded[p + 1] << 16) | (padded[p + 2] << 8) | padded[p + 3]
    }
    for (var j = 16; j < 64; j++) {
      var x = w[j - 15], y = w[j - 2]
      var s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)
      var s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) | 0
    }
    var a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7
    for (var k = 0; k < 64; k++) {
      var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      var ch = (e & f) ^ (~e & g)
      var t1 = (h + S1 + ch + SHA256_K[k] + w[k]) | 0
      var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
      var maj = (a & b) ^ (a & c) ^ (b & c)
      var t2 = (S0 + maj) | 0
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0
  }
  var out = ""
  var hs = [h0, h1, h2, h3, h4, h5, h6, h7]
  for (var n = 0; n < 8; n++) out += (hs[n] >>> 0).toString(16).padStart(8, "0")
  return out
}

function utf8Bytes(text) {
  var str = String(text || "")
  var out = new Uint8Array(fileBytes(str))
  var pos = 0
  for (var i = 0; i < str.length; i++) {
    var c = str.charCodeAt(i)
    if (c < 0x80) {
      out[pos++] = c
    } else if (c < 0x800) {
      out[pos++] = 0xc0 | (c >> 6)
      out[pos++] = 0x80 | (c & 0x3f)
    } else if (c >= 0xd800 && c < 0xdc00 && i + 1 < str.length) {
      var cp = 0x10000 + ((c - 0xd800) << 10) + (str.charCodeAt(++i) - 0xdc00)
      out[pos++] = 0xf0 | (cp >> 18)
      out[pos++] = 0x80 | ((cp >> 12) & 0x3f)
      out[pos++] = 0x80 | ((cp >> 6) & 0x3f)
      out[pos++] = 0x80 | (cp & 0x3f)
    } else {
      out[pos++] = 0xe0 | (c >> 12)
      out[pos++] = 0x80 | ((c >> 6) & 0x3f)
      out[pos++] = 0x80 | (c & 0x3f)
    }
  }
  return out
}

function sha256Text(text) {
  return sha256Bytes(utf8Bytes(text))
}

// Publishes ~/.config/omarchy/<id>.json atomically at 0600 (umask 077) with
// SHA-256 compare-and-swap against `expectedHash`, preserving dotfiles symlinks
// while refusing dangling symlinks, non-regular files, and non-owner or
// read-only files. Exits: 0 landed, 2 conflict (file changed or appeared
// concurrently), 3 refused (dangling symlink / non-regular), 1 write error.
function publishLists(path, mode, expectedHash) {
  return bounded(5, ["sh", "-c",
    "p=$1; mode=$2; want=$3\n"
    + "[ -n \"$STONKS_TEXT\" ] || exit 1\n"
    + "if [ \"$mode\" = create ]; then\n"
    + "  [ ! -L \"$p\" ] || { [ -e \"$p\" ] && exit 2 || exit 3; }\n"
    + "  [ ! -e \"$p\" ] || exit 2\n"
    + "  t=$p\n"
    + "else\n"
    + "  if [ -L \"$p\" ]; then\n"
    + "    [ -e \"$p\" ] || exit 3\n"
    + "    t=$(readlink -f -- \"$p\") || exit 3\n"
    + "  else\n"
    + "    [ -e \"$p\" ] || exit 2\n"
    + "    t=$p\n"
    + "  fi\n"
    + "  [ -f \"$t\" ] && [ ! -L \"$t\" ] || exit 3\n"
    + "  [ -O \"$t\" ] && [ -w \"$t\" ] || exit 1\n"
    + "  got=$(sha256sum -- \"$t\" 2>/dev/null) || exit 1\n"
    + "  [ \"${got%% *}\" = \"$want\" ] || exit 2\n"
    + "fi\n"
    + "dir=${t%/*}; [ \"$dir\" != \"$t\" ] || dir=.\n"
    + "umask 077\n"
    + "tmp=$(mktemp \"$dir/.stonks-lists.XXXXXX\") || exit 1\n"
    + "trap 'rm -f -- \"$tmp\"' EXIT\n"
    + "printf '%s' \"$STONKS_TEXT\" > \"$tmp\" || exit 1\n"
    + "if [ \"$mode\" = create ]; then\n"
    + "  if ln -- \"$tmp\" \"$t\" 2>/dev/null; then\n"
    + "    rm -f -- \"$tmp\"; trap - EXIT; exit 0\n"
    + "  fi\n"
    + "  [ ! -e \"$t\" ] && [ ! -L \"$t\" ] || exit 2\n"
    + "  dd if=\"$tmp\" of=\"$t\" conv=excl status=none 2>/dev/null && { rm -f -- \"$tmp\"; trap - EXIT; exit 0; }\n"
    + "  [ ! -e \"$t\" ] && [ ! -L \"$t\" ] || exit 2\n"
    + "  exit 1\n"
    + "fi\n"
    + "ours=$(sha256sum -- \"$tmp\" 2>/dev/null) || exit 1\n"
    + "mv -T --exchange -- \"$tmp\" \"$t\" 2>/dev/null || exit 1\n"
    + "after=$(sha256sum -- \"$tmp\" 2>/dev/null) || after=''\n"
    + "if [ \"${after%% *}\" != \"$want\" ]; then\n"
    + "  live=$(sha256sum -- \"$t\" 2>/dev/null) || live=''\n"
    + "  if [ \"${live%% *}\" = \"${ours%% *}\" ] && mv -T --exchange -- \"$tmp\" \"$t\" 2>/dev/null; then\n"
    + "    rm -f -- \"$tmp\"; trap - EXIT; exit 2\n"
    + "  fi\n"
    + "  trap - EXIT\n"
    + "  printf 'stonks: preserved displaced watchlist at %s\\n' \"$tmp\" >&2\n"
    + "  exit 1\n"
    + "fi\n"
    + "rm -f -- \"$tmp\"; trap - EXIT; exit 0\n",
    "sh", path, mode, expectedHash || ""])
}

// Exits 0 if `path` is a symlink (used only when FileView reports FileNotFound
// so a dangling symlink is refused rather than treated as missing).
function isSymlink(path) {
  return bounded(5, ["sh", "-c", "[ -L \"$1\" ]", "sh", path])
}

// Ensures the cache folder is a non-symlink 0700 directory and the target file
// (when given) is not a symlink; prints "600" when the target already exists
// as a user-owned regular file with mode 0600 so chmod can be skipped.
function cachePrepare(folder, filePath) {
  return bounded(5, ["sh", "-c",
    "d=$1; f=$2\n"
    + "[ ! -L \"$d\" ] || exit 1\n"
    + "if [ ! -d \"$d\" ]; then\n"
    + "  mkdir -p -m 700 -- \"$d\" || exit 1\n"
    + "fi\n"
    + "[ ! -L \"$d\" ] && [ -d \"$d\" ] && [ -O \"$d\" ] || exit 1\n"
    + "dm=$(stat -c %a -- \"$d\" 2>/dev/null) || exit 1\n"
    + "[ \"$dm\" = 700 ] || chmod 700 -- \"$d\" || exit 1\n"
    + "if [ -n \"$f\" ]; then\n"
    + "  [ ! -L \"$f\" ] || exit 1\n"
    + "  if [ -e \"$f\" ]; then\n"
    + "    [ -f \"$f\" ] && [ -O \"$f\" ] || exit 1\n"
    + "    fm=$(stat -c %a -- \"$f\" 2>/dev/null) || exit 1\n"
    + "    [ \"$fm\" = 600 ] && printf '600\\n'\n"
    + "  fi\n"
    + "fi\n"
    + "exit 0\n",
    "sh", folder, filePath || ""])
}

// Makes newly created cache files 0600 without ever following a symlink.
function cacheChmod(paths) {
  return bounded(5, ["sh", "-c",
    "rc=0\n"
    + "for f in \"$@\"; do\n"
    + "  [ ! -L \"$f\" ] && [ -f \"$f\" ] && chmod 600 -- \"$f\" || rc=1\n"
    + "done\n"
    + "exit \"$rc\"\n",
    "sh"].concat(paths))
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
