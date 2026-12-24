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
scratch_home v1-data.json grvc.stonks.json
echo off > "$STONKS_FAKE_STATE/dnd"
export STONKS_DATA_FILES="$plugin/test/data-files/1.0.0.json $plugin/test/data-files/1.4.6.json"
export QT_QPA_PLATFORM=offscreen
run_qs "${STONKS_QS_TIMEOUT:-120}"
if rg -q 'got operation finished from dropped operation' "$work/log"; then
  echo "FAIL async writes dropped a FileView operation"
  code=1
fi
finish "UI DONE"
