#!/bin/sh
rc=0
for round in 1 2 3 4; do
  echo "===== DIAG round $round pboard: $(pgrep -lx pboard || echo none)"
  osascript -l JavaScript e2e/diag-watch.js > "${RUNNER_TEMP:-/tmp}/pb-watch-$round.log" 2>&1 &
  watcher=$!
  playwright test || rc=1
  kill "$watcher"
  echo "===== DIAG round $round pasteboard watch log"
  cat "${RUNNER_TEMP:-/tmp}/pb-watch-$round.log"
done
exit $rc
