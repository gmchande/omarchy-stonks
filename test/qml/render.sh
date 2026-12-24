#!/usr/bin/env bash
# Renders StonksBody and ShareCard offscreen from fixtures for pictures.sh and
# spot-checking core states.
# Usage: test/qml/render.sh [state ...]
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
out="${STONKS_VISUAL_DIR:-$plugin/out/render}"
mkdir -p "$out"
plugin_tree render.qml

export QT_QPA_PLATFORM=offscreen
export STONKS_VISUAL_CALENDARS="$plugin/calendars.json"

default_states="theme-smooth-tokyo-night theme-retro-tokyo-night popup-lists-menu-retro popup-lists-symbol-retro share-of-sweep-2026-10-07-1455-spy-smooth share-of-sweep-2026-10-07-1455-spy-retro popup-order-menu-smooth popup-more-smooth popup-search-smooth popup-lists-manage-smooth popup-nest-1d-smooth"
if [ $# -eq 0 ]; then
  states=$default_states
else
  states=""
  for name in "$@"; do
    if [[ $name != *[*?[]* ]]; then states="$states $name"; continue; fi
    matched=""
    for state in $default_states; do [[ $state == $name ]] && matched="$matched $state"; done
    [ -n "$matched" ] || { echo "FAIL no state matches $name"; exit 1; }
    states="$states$matched"
  done
fi

themes=$( (ls /usr/share/omarchy/themes; if [ -n "${STONKS_VISUAL_THEMES:-}" ]; then ls "$STONKS_VISUAL_THEMES"; fi) | awk '{ print length, $0 }' | sort -rn | cut -d' ' -f2-)
theme_dir="$HOME/.local/state/omarchy/current"
mkdir -p "$theme_dir"

for state in $states; do
  dest="$out/$state.png"
  shot="$work/$state.png"
  theme=tokyo-night
  for t in $themes; do [[ $state == *-"$t" ]] && { theme=$t; break; }; done
  theme_path="/usr/share/omarchy/themes/$theme"
  [ -d "$theme_path" ] || theme_path="$STONKS_VISUAL_THEMES/$theme"
  ln -sfn "$theme_path" "$theme_dir/theme"
  if [[ $state =~ -size-([0-9]+)$ ]]; then printf '[font]\nbase-size = %s\n' "${BASH_REMATCH[1]}" > "$HOME/.config/omarchy/shell.toml"
  else rm -f "$HOME/.config/omarchy/shell.toml"; fi
  echo "render $state ($theme) -> $dest"
  rm -f "$dest"
  PATH="$here/bin:$PATH" STONKS_ROUNDING=0 STONKS_VISUAL_STATE="$state" STONKS_VISUAL_OUT="$shot" quickshell_run 15 "$work/$state.log" -p "$root"
  code=$qs_code
  warnings=$(stonks_warnings "$work/$state.log")
  if [[ $code -ne 0 || ! -s $shot || -n $warnings ]] || rg -q 'FAIL[ !]|TypeError|ReferenceError|\bError:' "$work/$state.log"; then
    echo "FAIL $state (exit $code)"
    rg 'FAIL[ !]|ERROR|error:|TypeError|ReferenceError|\bError:' "$work/$state.log" | head -30 || true
    [[ -n $warnings ]] && echo "Qt warnings from the plugin's files:" && head -30 <<< "$warnings"
    tail -20 "$work/$state.log"
    exit 1
  fi
  echo "OK $state ($(wc -c < "$shot") bytes)"
  mv "$shot" "$dest"
done
