#!/bin/sh
specs="e2e/agent-browser-pane.e2e.ts e2e/app-region.e2e.ts e2e/browser-pane-cells.e2e.ts e2e/browser-pane.e2e.ts e2e/csp-styles.e2e.ts e2e/file-paths.e2e.ts"
rc=0
for round in 1 2 3 4 5 6 7 8 9 10; do
  echo "===== DIAG round $round"
  if ! playwright test $specs; then
    rc=1
    echo "===== DIAG round $round FAILED"
  fi
done
exit $rc
