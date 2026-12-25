#!/usr/bin/env bash
# End-to-end real-UI walk through Plugin, Panel (in CardWindow), App,
# BarWidget, Service, Storage, Camera, and Sounds. Covers keys, mouse,
# Sort/Unit & More menus, Search, Lists, Watchlist ListView physics/scroll,
# 2400x1350 screenshots, data safety + historical files, and 154-stock
# delegate/fetch budgets — failing on any Qt runtime warning.
# Set STONKS_UI_SCALE2=1 with QT_SCALE_FACTOR=2 to run only the scale-2
# screenshot dimension check.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
plugin_tree ui.qml
card_window
install_plugin
scratch_home v1-data.json grvc.stonks.json
# Simulate an upgrade from files created under umask 022.
mkdir -p "$XDG_CACHE_HOME/grvc.stonks"
echo '{"version":1,"quotes":{}}' > "$XDG_CACHE_HOME/grvc.stonks/quotes.json"
chmod 755 "$XDG_CACHE_HOME/grvc.stonks"
chmod 644 "$XDG_CACHE_HOME/grvc.stonks/quotes.json" "$HOME/.config/omarchy/grvc.stonks.json"
cp "$HOME/.config/omarchy/grvc.stonks.json" "$HOME/.config/omarchy/target.json"
ln -s target.json "$HOME/.config/omarchy/test.link.json"
mkdir -p "$XDG_CACHE_HOME/test.link"
echo '{}' > "$XDG_CACHE_HOME/test.link/target.json"
ln -s target.json "$XDG_CACHE_HOME/test.link/quotes.json"
chmod 644 "$HOME/.config/omarchy/target.json" "$XDG_CACHE_HOME/test.link/target.json"
echo off > "$STONKS_FAKE_STATE/dnd"
data_files=("$plugin"/test/data-files/*.json)
export STONKS_DATA_FILES="${data_files[*]}"
export QT_QPA_PLATFORM=offscreen
run_qs "${STONKS_QS_TIMEOUT:-120}"
if rg -q 'got operation finished from dropped operation' "$work/log"; then
  echo "FAIL async writes dropped a FileView operation"
  code=1
fi
finish "UI DONE"
