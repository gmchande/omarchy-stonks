#!/usr/bin/env bash
# Boundaries in the production source that no flow can see: who may run a
# command, read or write a file, or make a request (matching the README's
# "Data and updates" hosts and the allowed external programs list below);
# that every Text uses PlainText;
# that colours come from the theme; that every animation keeps the shell's
# timing; that the bar entry holds only the pill's forms; and that no file
# takes QtQuick's Sprite name.
# Prints a FAILED line per breach and exits non-zero on any.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
failed=0
fail() { echo "FAILED $*"; failed=1; }

# only PATTERN FILE...: PATTERN (PCRE, across lines) appears in production
# QML only in FILEs.
only() {
  local pattern=$1 files file
  shift
  files=$(rg -lUP -e "$pattern" -- *.qml)
  [ $? -le 1 ] || fail "rg could not check '$pattern'"
  for file in $files; do
    [[ " $* " == *" $file "* ]] || fail "$file: '$pattern' belongs only in $*"
  done
}
# none PATTERN FILE...: PATTERN (PCRE) appears in none of FILEs.
none() {
  local pattern=$1 hits code hit
  shift
  hits=$(rg -nP -e "$pattern" -- "$@")
  code=$?
  [ "$code" -le 1 ] || fail "rg could not check '$pattern' in $*"
  [ "$code" -eq 0 ] || return 0
  while read -r hit; do fail "$hit: '$pattern' is not allowed here"; done <<< "$hits"
}

# External commands run only in updates, sounds, camera,
# and 0600/0700 setup in Storage.
only '\.startDetached\s*\(' Plugin.qml
only '\bProcess\s*\{' Plugin.qml Sounds.qml Camera.qml Storage.qml Field.qml Service.qml
only '\bFileView\s*\{' Service.qml Storage.qml Plugin.qml Look.qml Sounds.qml Camera.qml
only '\bSettings\s*\{|^import QtCore' Camera.qml
# Every animation's length goes through the shell's timing (`Layout.duration`
# or `Style.duration`), so nothing moves while Omarchy's animations are off.
only '\bduration:[ \t]*+(?!Layout\.duration\(|Style\.duration\()' ChartMotion.qml

# Only the camera grabs and saves a picture, puts it on the clipboard, and
# sends a notification.
only 'grabToImage|saveToFile|wl-copy|omarchy-notification-send|notify-send' Camera.qml
none '\bQuickshell\b|\.startDetached\s*\(|grabToImage|saveToFile' *.js
none '\.loadImage\s*\(' *.qml *.js
only '\.exec\s*\(|pw-play|Commands\.(dndCheck|silence|play)\b' Sounds.qml
none '\.exec\s*\((?!Commands\.play\(file\)\)\s*$)' Sounds.qml
none 'pw-play' Sounds.qml
# Every finite command runs under Commands.bounded: single binaries directly
# under timeout -k 1, shell pipelines under timeout -k 1 + setpriv --pdeathsig.
rg -qUP 'return \["timeout", "-k", "1", String\(seconds\)\]\.concat\(argv\)' Commands.js \
  || fail "Commands.js: bounded does not run single binaries under timeout -k 1"
rg -qUP 'return \["timeout", "-k", "1", String\(seconds\), "setpriv", "--pdeathsig", ' Commands.js \
  || fail "Commands.js: bounded does not guard shell pipelines with setpriv --pdeathsig"
for made in curlFetch screenshotPrepare screenshotCommit screenshotNotify screenshotDiscard dndCheck privateCache readLists publishLists readSaved pastedText play; do
  rg -qUP "function $made\\([^)]*\\) \\{(?:\\n  (?:if|var) [^\\n]+)*\\n  return bounded\\(" Commands.js || fail "Commands.js: $made does not run under bounded"
done
# Hyprland's dispatcher can start a program too: only the plugin's entry
# reaches Hyprland, to hand it on, and the one dispatch is the window
# host's, which focuses the window.
only '^import Quickshell\.Hyprland' Plugin.qml
only '\.dispatch\s*\(' Plugin.qml
none '\.dispatch\s*\((?!"hl\.dsp\.focus\()' Plugin.qml

# Dynamic QML/JS evaluation, external URL opening, and WebView are forbidden
# everywhere; Qt.createQmlObject is allowed only in Service.qml (for the
# optional Quickshell.Networking probe).
none '\bQt\.openUrlExternally\b|\beval\s*\(|\bFunction\s*\(|\bWebView\b' *.qml *.js
only '\bQt\.createQmlObject\b' Service.qml
none '\bQt\.createQmlObject\b' *.js

# Production HTTP goes strictly through Http.js + Commands.curlFetch with
# redirects left disabled (-q first, no location/-L, max-redirs = 0,
# proto = "=https") and strict https:// host allowlisting; Qt's
# auto-redirecting XMLHttpRequest is banned.
none 'execDetached|XMLHttpRequest' *.qml *.js
none '\bcurl\b[^\n|]*(?:--location(?:-trusted)?|\s-L\b)|\blocation(?:-trusted)?\s*=' Http.js Commands.js
none 'https?://' *.qml
for token in ALLOWED_HOSTS allowedUrl curlConfig 'proto = "=https"' 'max-redirs = 0'; do
  rg -q -F -- "$token" Http.js || fail "Http.js: missing required HTTP guard '$token'"
done

# Ignore comments, quoted text, and regex literals while preserving line
# numbers. Enforce PlainText by construction (StonksText only; no raw Text,
# Label, TextEdit, TextArea, Image, ToolTip, or WebView; no non-PlainText
# textFormat anywhere; no direct placeholderText outside Field.qml) and keep
# Process command bindings restricted to direct Commands.* builders.
qml_hits=$(bun -e '
import fs from "fs";
const comments = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)/;
const strings = /"(?:\\.|[^"\\])*"|\x27(?:\\.|[^\x27\\])*\x27|\x60(?:\\.|[^\x60\\])*\x60/;
const regex = /(?<=(?:^|[(:,=!?;{\[&|]|\breturn)\s*)\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\/[a-z]*/;
const quoted = new RegExp([comments, strings, regex].map(re => re.source).join("|"), "gm");
const command = /^Commands\.(?:curlFetch|readLists|publishLists|readSaved|privateCache|pastedText|screenshotPrepare|screenshotCommit|screenshotNotify|screenshotDiscard|play|silence|dndCheck|restartShell|update)\([\w., \t]*\)$/;
const bannedTypes = /\b(?:(Text)|(Label|TextEdit|TextArea|Image|AnimatedImage|BorderImage|SizedImage|BackgroundMedia|ToolTip|WebView))\s*\{/g;
for (const path of fs.readdirSync(".").filter(f => f.endsWith(".qml")).sort()) {
  const code = fs.readFileSync(path, "utf8").replace(quoted, (s, comment) => s.replace(/[^\n]/g, comment ? " " : "#"));
  const report = (at, reason) => console.log(path + ":" + code.slice(0, at).split("\n").length + ": " + reason);
  for (const m of code.matchAll(bannedTypes)) {
    if (m[1]) {
      if (path !== "StonksText.qml") report(m.index, "use StonksText instead of raw Text");
    } else {
      report(m.index, m[2] + " is not allowed");
    }
  }
  for (const m of code.matchAll(/\bplaceholderText\s*(?::|=(?!=))/g)) {
    if (path !== "Field.qml") report(m.index, "use Field hintText instead of placeholderText");
  }
  for (const m of code.matchAll(/\btextFormat\s*(:|=(?!=))\s*/g)) {
    const rest = code.slice(m.index + m[0].length);
    const value = rest.match(/^[^;\n})]*/)[0].trimEnd();
    const ended = /^\s*(?:[;})]|$|(?!(?:in|instanceof)\b)\w)/.test(rest.slice(value.length));
    if (path !== "StonksText.qml" && path !== "Field.qml") {
      report(m.index, "textFormat belongs only in StonksText.qml and Field.qml");
    } else if (!ended || value !== "Text.PlainText") {
      report(m.index, "non-PlainText textFormat is not allowed");
    }
  }
  for (const assignment of code.matchAll(/\bcommand\s*=(?!=)/g))
    report(assignment.index, "dynamic command assignment");
  for (const m of code.matchAll(/\bcommand\s*:\s*/g)) {
    const rest = code.slice(m.index + m[0].length);
    const value = rest.match(/^[^;\n}]*/)[0].trimEnd();
    const ended = /^\s*(?:[;}]|$|(?!(?:in|instanceof)\b)\w)/.test(rest.slice(value.length));
    if (!ended || !command.test(value)) report(m.index, "unsafe command binding");
  }
}
')
[ $? -eq 0 ] || fail "Bun QML check failed"
[ -z "$qml_hits" ] || while IFS= read -r hit; do fail "$hit"; done <<< "$qml_hits"

# GitHub's address is the release rule's alone: no other file names it.
others=()
for file in *.js; do [ "$file" = Settings.js ] || [ "$file" = Http.js ] || others+=("$file"); done
none 'github(usercontent)?\.com' *.qml "${others[@]}"
# Stonks asks no site but those README.md's "Data and updates" section names,
# every host in Http.ALLOWED_HOSTS is documented there, and every allowed host
# is actually called by production JS.
sites=$(awk '/^## Data and updates/,0' README.md | rg -o '`([a-z0-9.-]+\.[a-z]{2,})`' -r '$1' | sort -u)
allowed_hosts=$(bun -e 'import { load } from "./test/load.js"; for (const h of Object.keys(load("Http.js").ALLOWED_HOSTS).sort()) console.log(h)')
[ $? -eq 0 ] || fail "Bun host check failed"
used_hosts=$(rg -o --no-filename 'https?://([^/"]+)' -r '$1' -- *.js | sort -u)
while read -r host; do
  [ -z "$host" ] || grep -qxF -- "$host" <<< "$sites" || fail "$host: a site README.md's \"Data and updates\" doesn't name"
done <<< "$( { echo "$used_hosts"; echo "$allowed_hosts"; } | sort -u)"
while read -r host; do
  [ -z "$host" ] || grep -qxF -- "$host" <<< "$allowed_hosts" || fail "$host: a site README.md names that Http.ALLOWED_HOSTS doesn't allow"
done <<< "$sites"
while read -r host; do
  [ -z "$host" ] || grep -qxF -- "$host" <<< "$used_hosts" || fail "$host: an Http.ALLOWED_HOSTS host that no production *.js file calls"
done <<< "$allowed_hosts"

# The external programs Stonks is allowed to start, enforced directly against
# all production QML and JS sources.
programs="timeout setpriv sh bash curl stdbuf mkdir chmod realpath stat dd mktemp mv rm ln cat head
  pw-play omarchy-shell wl-copy wl-paste omarchy-notification-send omasnap tensaku-edit omarchy git flock"
programs=$(tr -s ' \n' '\n' <<< "$programs" | sed '/^$/d' | sort -u)
scripted() {
  rg -U -o --no-filename -P '(?m)(?:"-[a-z]*c"|"presentation"),[\s\S]*?(?:,\s*"(?:[^"]*/)?(?:ba)?sh"\s*[,\]]|(?<!\\)"\s*\])' -- *.qml *.js \
    | sed -E 's/("-[a-z]*c"|"presentation"),/"\\n",/g' \
    | rg -o -P '"(?:\\.|[^"\\])*"' | sed -E 's/^"//; s/"$//' | tr '\n' ' ' \
    | sed -E 's/\$\{[^}]*\}//g; s/\$\(\(([^)]*)\)\)//g; s/\\n/\n/g; s/\\"/"/g; s/\$\(/\n/g; s/(&&|\|\||[;|{(!`])/\n/g; s/\b(if|elif|while|then|do|else|exec)\b/\n/g' \
    | sed -E 's/^[[:space:]]+//; :lead; s/^[A-Za-z_][A-Za-z0-9_]*=("[^"]*"|'"'"'[^'"'"']*'"'"'|[^[:space:]"'"'"']*)[[:space:]]+//; t lead; s/^command([[:space:]]+(-p|--))+[[:space:]]+//; t lead; s/^command[[:space:]]+([^-])/\1/; t lead; s/^timeout( +-[a-z-]+( +[0-9]+)?)* +[0-9.]+ +//; t lead' \
    | rg -o -P '^[a-z][a-z0-9-]*(?![=a-z0-9-])' \
    | rg -vx 'break|case|cd|command|continue|done|echo|esac|exit|false|fi|for|if|kill|printf|read|return|set|test|trap|true|umask|wait|while'
}
started=$( { rg -o --no-filename -P '(?:command:\s*|return\s+|\.exec\s*\(|bounded\([^,\[]+,\s*)\["(?:[^"]*/)?([a-z][a-z0-9-]*)"' -r '$1' -- *.qml *.js
  rg -o --no-filename -P '"timeout", "-k", "1", String\([^)]*\)\)?, "(?:[^"]*/)?([a-z][a-z0-9-]*)"' -r '$1' -- *.qml *.js
  # The notification launches the selected editor.
  rg -o --no-filename -P 'editor=(?:\$\{OMARCHY_SCREENSHOT_EDITOR:-)?([a-z][a-z0-9-]*)' -r '$1' Commands.js
  scripted; } | sort -u)
while read -r program; do
  [ -z "$program" ] || grep -qxF -- "$program" <<< "$programs" || fail "$program: a program the code starts that boundaries.sh's list doesn't name"
done <<< "$started"
while read -r program; do
  grep -qxF -- "$program" <<< "$started" || fail "$program: a program in boundaries.sh's list that no code runs"
done <<< "$programs"

# The rule files (every *.js here) are data rules: no Qt, no wall clock of
# their own, and no colour of their own.
none '\bQt\.|\bQuickshell\b|Date\.now\(|\bDate\s*\(\s*\)' *.js
none "([\"'])#[0-9a-fA-F]{3,8}\\1" *.js
# Colours come from the shell's Color singleton.
none "([\"'])#[0-9a-fA-F]{3,8}\\1|Qt\\.(rgba|hsla|hsva)\\(\\s*[0-9.]|(?i)(\\b\\w*color|fillstyle|strokestyle|property\\s+color\\s+\\w+)\\s*[:=]\\s*([\"'])(?!transparent\\4)[^\"'\\n]+\\4\\s*;?\\s*$" *.qml
# Secondary text is mixed toward its ground (Layout.dim): Qt.darker gets
# louder on a light theme. Theme colours always read as Commons.Color (bare
# Color resolves to Qt's type).
code_only='\x22(?:\\.|[^\x22\\\n])*\x22(*SKIP)(*F)|\x27(?:\\.|[^\x27\\\n])*\x27(*SKIP)(*F)|/\*[\s\S]*?\*/(*SKIP)(*F)|//.*(*SKIP)(*F)'
hits=$(rg -U -n -o -P "$code_only|\\bQt\\.darker\\b|\\bTextField(?=\\s*\\{)|(?<![A-Za-z0-9_.])Color\\." -- *.qml)
code=$?
[ "$code" -le 1 ] || fail "rg could not check for Qt.darker / bare Color"
[ "$code" -ne 0 ] || while IFS=: read -r file line match; do
  case $match in
    Qt.darker) fail "$file:$line: Qt.darker gets louder on a light theme. Mix secondary text toward its ground with Layout.dim." ;;
    Color.) fail "$file:$line: bare Color. resolves to Qt's type; read Omarchy's theme colours as Commons.Color." ;;
    *) [ "$file" = Field.qml ] || fail "$file:$line: the shell's TextField draws its hint with Qt.darker, which gets louder on a light theme. Use Field, which mixes it toward its ground with Layout.dim." ;;
  esac
done <<< "$hits"
# The bar entry holds only the pill's forms.
jq -e '.barWidget.defaults | keys == ["barStyle"]' manifest.json > /dev/null \
  || fail "manifest.json: the bar entry's defaults hold more than barStyle"
jq -e '[.barWidget.schema[].key] == ["barStyle", "barStyleRight", "barStyleVertical"]' manifest.json > /dev/null \
  || fail "manifest.json: the bar entry's schema holds more than barStyle, barStyleRight, and barStyleVertical"
# QtQuick owns Sprite: a Sprite.qml here would resolve as QtQuick's type.
[ -e Sprite.qml ] && fail "Sprite.qml: QtQuick owns the Sprite type"
# A harness that builds the whole plugin hands it a stand-in for Hyprland.
hits=$(rg -n 'Stonks\.Plugin \{' -- test/qml | rg -v 'hyprland: ')
[ -z "$hits" ] || while read -r hit; do
  fail "$hit: a harness hands the plugin a stand-in for Hyprland (hyprland: ...)"
done <<< "$hits"
# HarnessExit.qml is the only place under test/ that exits Quickshell.
hits=$(rg -n -g '*.{qml,js}' -g '!HarnessExit.qml' -e '\bQt\.(exit|quit)\b' -- test)
code=$?
[ "$code" -le 1 ] || fail "rg could not check test/ for Qt.exit"
[ "$code" -ne 0 ] || while read -r hit; do
  fail "$hit: a harness quits only by setting exitCode on its HarnessExit and starting it"
done <<< "$hits"
# GitHub's checks (.github/workflows/) name only files a clone holds.
hits=$(rg -noP '(?<![\w$/.*-])[\w.-]+(?:/[\w.-]+)*\.(?:sh|js|mjs|json|desktop|qml|py)\b' -- .github/workflows)
code=$?
[ "$code" -le 1 ] || fail "rg could not check .github/workflows for the files it names"
[ "$code" -ne 0 ] || while IFS=: read -r workflow line path; do
  git ls-files --error-unmatch -- ":(literal)$path" > /dev/null 2>&1 && [ -e "$path" ] \
    || fail "$workflow:$line: names $path, which a clone doesn't hold"
done <<< "$hits"

exit "$failed"
