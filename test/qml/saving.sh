#!/usr/bin/env bash
# A save and the next read: a change made through the real service is in
# the lists file, the file is its owner's alone, and a fresh start reads
# what was saved; a file that can't be read is never written over, the
# footer says what to do, and once fixed it is read again; a save that
# can't land is said and lands when tried again, and an update's restart
# waits for it; an unheard external edit or malformed JSON before flush is
# preserved; a file too large, not UTF-8, or a folder is never written
# over; a file that appears, or is edited by hand, is read; every older
# release's file reads whole; dotfiles symlinks stay intact; Updates defers
# .git/config until check(); and a sound whose file couldn't be written is
# written once it can be. HOME and HTTP are scratch.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
plugin_tree saving.qml
scratch_home v1-data.json grvc.stonks.json
export STONKS_DATA_FILES="$(ls "$plugin"/test/data-files/*.json | tr '\n' ' ')"
export QT_QPA_PLATFORM=offscreen
run_qs 120
# The seven saves the walk refuses warn once each, and FileView logs the
# five unwritable-directory open failures before firing saveFailed.
lost='stonks: failed to write .*grvc\.stonks\.json'
count=$(rg -c "$lost" "$work/log" || true)
if [ "${count:-0}" != 7 ]; then
  echo "FAIL expected seven warnings of a lost save, got ${count:-0}"
  code=1
fi
unwritable='WARN scene: QML FileView at @plugin/ListsFile\.qml.*Write of .*grvc\.stonks\.json failed'
count=$(rg -c "$unwritable" "$work/log" || true)
if [ "${count:-0}" != 5 ]; then
  echo "FAIL expected five FileView write warnings on unwritable folder, got ${count:-0}"
  code=1
fi
sed -i "\\|$unwritable|d" "$work/log"
# The sound the walk can't write warns once: one that didn't land isn't
# tried again until it's wanted.
chime='WARN scene: QML FileView at @plugin/QuotesCache\.qml.*Write of .*v1-chime-lead150-smooth-0\.wav failed'
count=$(rg -c "$chime" "$work/log" || true)
if [ "${count:-0}" != 1 ]; then
  echo "FAIL expected one warning of a lost sound, got ${count:-0}"
  code=1
fi
sed -i "\\|$chime|d" "$work/log"
# Queued async writes must never drop an active FileView operation.
if rg -q 'got operation finished from dropped operation' "$work/log"; then
  echo "FAIL async writes dropped a FileView operation"
  code=1
fi
finish "SAVING DONE"
