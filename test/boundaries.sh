#!/usr/bin/env bash
# Boundaries in the production source that no flow can see: who may run a
# command, read or write a file, or make a request, as the README's "What it
# runs" says; that the rule files stay pure; that every Text uses PlainText;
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

# External commands run only in updates, sounds, camera, text field paste,
# and one-time 0600/0700 setup in ListsFile and QuotesCache.
only '\bProcess\s*\{' Updates.qml Sounds.qml Camera.qml Field.qml ListsFile.qml QuotesCache.qml
only '\bFileView\s*\{' Service.qml ListsFile.qml QuotesCache.qml Updates.qml TrendColors.qml Sounds.qml Camera.qml
only '\bSettings\s*\{|^import QtCore' Camera.qml
# Every animation's length goes through the shell's timing (`Motion.duration`
# or `Style.duration`), so nothing moves while Omarchy's animations are off.
only '\bduration:[ \t]*+(?!Motion\.duration\(|Style\.duration\()' ChartMotion.qml

# Only the camera grabs and saves a picture, puts it on the clipboard, and
# sends a notification; only the text field reads the clipboard.
only 'grabToImage|saveToFile|wl-copy|omarchy-notification-send|notify-send' Camera.qml
only 'wl-paste|Commands\.(pastedText|primaryCopy)' Field.qml
only '\.exec\s*\(|pw-play|pw-dump|pw-cat|Commands\.(bellCheck|chimePlayer)\b' Sounds.qml
none '\.exec\s*\((?!Commands\.bounded\(4, \["pw-play",)' Sounds.qml
none '(?<!timeout -k 1 2 )pw-play --' Sounds.qml Commands.js
# Every finite command runs under Commands.bounded: single binaries directly
# under timeout -k 1, shell pipelines under timeout -k 1 + setpriv --pdeathsig.
rg -qUP 'return \["timeout", "-k", "1", String\(seconds\)\]\.concat\(argv\)' Commands.js \
  || fail "Commands.js: bounded does not run single binaries under timeout -k 1"
rg -qUP 'return \["timeout", "-k", "1", String\(seconds\), "setpriv", "--pdeathsig", ' Commands.js \
  || fail "Commands.js: bounded does not guard shell pipelines with setpriv --pdeathsig"
none 'command:\s*\[' Camera.qml QuotesCache.qml ListsFile.qml Sounds.qml
for made in publishLists isSymlink cachePrepare cacheChmod screenshotPrepare screenshotFinish soundSurvey bellCheck pastedText primaryCopy silenceStream; do
  rg -qUP "function $made\\([^)]*\\) \\{\\n  return bounded\\(" Commands.js || fail "Commands.js: $made does not run under bounded"
done
# Hyprland's dispatcher can start a program too: only the plugin's entry
# reaches Hyprland, to hand it on, and the one dispatch is the window
# host's, which focuses the window.
only '^import Quickshell\.Hyprland' Plugin.qml
only '\.dispatch\s*\(' WindowHost.qml
none '\.dispatch\s*\((?!"hl\.dsp\.focus\()' WindowHost.qml

# In-process HTTP lives exclusively in Http.js, enforcing strict https:// host
# allowlisting, responseURL redirect checks, and onreadystatechange cleanup.
none 'execDetached|XMLHttpRequest|https?://' *.qml
no_xhr_js=()
for file in *.js; do [ "$file" = Http.js ] || no_xhr_js+=("$file"); done
none 'XMLHttpRequest' "${no_xhr_js[@]}"
for token in ALLOWED_HOSTS allowedUrl responseURL 'onreadystatechange = null'; do
  rg -q -F -- "$token" Http.js || fail "Http.js: missing required HTTP guard '$token'"
done

# Every production QML Text element sets textFormat: Text.PlainText (or uses
# StonksText, which sets it by default) to prevent Qt AutoText markup injection.
text_hits=$(python3 - <<'PY'
import glob, re
for path in sorted(glob.glob("*.qml")):
    if path == "StonksText.qml":
        continue
    src = open(path, encoding="utf-8").read()
    for m in re.finditer(r'(?<![A-Za-z0-9_.])Text\s*\{', src):
        start = m.start()
        depth = 0
        i = m.end() - 1
        while i < len(src):
            if src[i] == '{': depth += 1
            elif src[i] == '}':
                depth -= 1
                if depth == 0: break
            i += 1
        block = src[start:i + 1]
        if not re.search(r'\btextFormat\s*:\s*Text\.PlainText\b', block):
            ln = src[:start].count('\n') + 1
            print(f"{path}:{ln}")
PY
)
[ -z "$text_hits" ] || while read -r hit; do
  fail "$hit: Text lacks textFormat: Text.PlainText (use StonksText or set textFormat)"
done <<< "$text_hits"

# GitHub's address is the release rule's alone: no other file names it.
others=()
for file in *.js; do [ "$file" = Release.js ] || [ "$file" = Http.js ] || others+=("$file"); done
none 'github(usercontent)?\.com' *.qml "${others[@]}"
# Stonks asks no site but those the README's "What it runs" names.
sites=$(awk '/^\*\*Sites\*\*/,/^\*\*Files/' README.md | rg -o '^- `([^`]+)`' -r '$1')
while read -r host; do
  [ -z "$host" ] || grep -qxF -- "$host" <<< "$sites" || fail "$host: a site the README's \"What it runs\" doesn't name"
done <<< "$(rg -o --no-filename 'https?://([^/"]+)' -r '$1' -- *.js | sort -u)"

# The programs Stonks runs, and the README's "Commands" names them all and
# no others.
programs="timeout setpriv sh bash mkdir chmod stat readlink sha256sum mktemp ln mv rm dd head md5sum date pw-play pw-cat pw-dump
  omarchy-shell wl-copy wl-paste omarchy-notification-send omasnap tensaku-edit omarchy git flock"
programs=$(tr -s ' \n' '\n' <<< "$programs" | sed '/^$/d' | sort -u)
named=$(awk '/^\*\*Commands\*\*/,/^\*\*Sites\*\*/' README.md | rg -o '`[a-z][a-z0-9-]*' | tr -d '`' | sort -u)
scripted() {
  rg -U -o --no-filename -P '(?m)(?:"-c"|"presentation"),[\s\S]*?(?:,\s*"(?:ba)?sh"\s*,|"\s*\]\s*$)' -- *.qml *.js \
    | sed -E 's/^("-c"|"presentation"),/"\\n",/' \
    | rg -o -P '"(?:\\.|[^"\\])*"' | sed -E 's/^"//; s/"$//' | tr '\n' ' ' \
    | sed -E 's/\$\{[^}]*\}//g; s/\$\(\(([^)]*)\)\)//g; s/\\n/\n/g; s/\\"/"/g; s/\$\(/\n/g; s/(&&|\|\||[;|{(!`])/\n/g; s/\b(then|do|else|exec)\b/\n/g' \
    | sed -E 's/^[[:space:]]+//; s/^timeout( +-[a-z-]+( +[0-9]+)?)* +[0-9.]+ +//' \
    | rg -o -P '^[a-z][a-z0-9-]*(?![=a-z0-9-])' \
    | rg -vx 'case|cd|command|continue|done|echo|esac|exit|false|fi|for|if|kill|printf|read|return|set|test|trap|true|umask|wait|while'
}
started=$( { rg -o --no-filename -P '(?:command:\s*|return\s+|\.exec\s*\(|bounded\([^,\[]+,\s*)\["([a-z][a-z0-9-]*)"' -r '$1' -- *.qml *.js
  rg -o --no-filename -P '"timeout", "-k", "1", String\([^)]*\)\)?, "([a-z][a-z0-9-]*)"' -r '$1' -- *.qml *.js
  scripted; } | sort -u)
while read -r program; do
  [ -z "$program" ] || grep -qxF -- "$program" <<< "$programs" || fail "$program: a program the code starts that boundaries.sh's list doesn't name"
done <<< "$started"
while read -r program; do
  grep -qxF -- "$program" <<< "$named" || fail "$program: a program Stonks runs that the README's \"Commands\" doesn't name"
  rg -qw -- "$program" *.qml *.js || fail "$program: a program the README names that no code runs"
done <<< "$programs"
while read -r program; do
  [ -z "$program" ] || grep -qxF -- "$program" <<< "$programs" || fail "$program: a program the README's \"Commands\" names that Stonks doesn't run"
done <<< "$named"
# No production QML assigns Process.command dynamically at runtime.
while read -r hit; do
  [ -n "$hit" ] && fail "$hit: dynamic .command = assignment is not allowed"
done <<< "$(rg -n '\.command\s*=' -- *.qml)"

# The rule files (every *.js here) are data rules: no Qt, no wall clock of
# their own, and no colour of their own.
none '\bQt\.|\bQuickshell\b|Date\.now\(|\bDate\s*\(\s*\)' *.js
none "([\"'])#[0-9a-fA-F]{3,8}\\1" *.js
# Colours come from the shell's Color singleton.
none "([\"'])#[0-9a-fA-F]{3,8}\\1|Qt\\.(rgba|hsla|hsva)\\(\\s*[0-9.]|(?i)(\\b\\w*color|fillstyle|strokestyle|property\\s+color\\s+\\w+)\\s*[:=]\\s*([\"'])(?!transparent\\4)[^\"'\\n]+\\4\\s*;?\\s*$" *.qml
# Secondary text is mixed toward its ground (Tones.dim): Qt.darker gets
# louder on a light theme.
code_only='\x22(?:\\.|[^\x22\\\n])*\x22(*SKIP)(*F)|\x27(?:\\.|[^\x27\\\n])*\x27(*SKIP)(*F)|/\*[\s\S]*?\*/(*SKIP)(*F)|//.*(*SKIP)(*F)'
hits=$(rg -U -n -o -P "$code_only|\\bQt\\.darker\\b|\\bTextField(?=\\s*\\{)" -- *.qml)
code=$?
[ "$code" -le 1 ] || fail "rg could not check for Qt.darker"
[ "$code" -ne 0 ] || while IFS=: read -r file line match; do
  case $match in
    Qt.darker) fail "$file:$line: Qt.darker gets louder on a light theme. Mix secondary text toward its ground with Tones.dim." ;;
    *) [ "$file" = Field.qml ] || fail "$file:$line: the shell's TextField draws its hint with Qt.darker, which gets louder on a light theme. Use Field, which mixes it toward its ground with Tones.dim." ;;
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
