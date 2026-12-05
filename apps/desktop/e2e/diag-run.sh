#!/bin/sh
echo "DIAG pboard at start: $(pgrep -lx pboard || echo none)"
osascript -l JavaScript e2e/diag-watch.js > "${RUNNER_TEMP:-/tmp}/pb-watch.log" 2>&1 &
watcher=$!
playwright test
rc=$?
kill "$watcher"
echo "===== DIAG pasteboard watch log"
cat "${RUNNER_TEMP:-/tmp}/pb-watch.log"
exit $rc
