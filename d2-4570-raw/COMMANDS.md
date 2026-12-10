# D2 (#3494) Electron 45.2.1 vs 45.7.0: raw records and exact commands

Box: one Linux x86_64 VM, 8 vCPU / 16 GiB, Xvfb; bun 1.4.5, herdr-core 0.1.23, node v22.23.3.
Builds, each from a `git archive` of the ref, on the box:
```
bun install --frozen-lockfile && cd apps/desktop && bun run pack   # electron-builder --dir -> dist/release/linux-unpacked/Doriterm
```
A/A uses a second copy of A: `cp -a <A>/apps/desktop/dist/release/linux-unpacked /data/d2/a-copy`.
Everything runs from the B tree's `apps/desktop` (the harness and probe are identical in A and B).

## Cold launch (`launch/`), A = dev f1425772 (45.2.1), B = 03235c72 (45.7.0; e8fb012f only adds dev)
```
run() { # out ab cache rounds
  DORIFACE_E2E_EXECUTABLE="$EA" DORITERM_COLD_LAUNCH_AB="$2" DORITERM_COLD_LAUNCH_CACHE="$3" \
  DORITERM_COLD_LAUNCH_ROUNDS="$4" DORITERM_COLD_LAUNCH_OUT="$1.jsonl" CI=1 \
  xvfb-run --auto-servernum bunx playwright test e2e/cold-launch.e2e.ts --workers=1 --timeout=0; }
run ab-warm2 "$EA:$EB" "" 24;  run aa-warm2 "$EA:$EA" "" 24     # pass 1
run ab-cold  "$EA:$EB" cold 8; run aa-cold  "$EA:$EA" cold 8
run ab-warm3 "$EA:$EB" "" 24;  run aa-warm3 "$EA:$EA" "" 24     # pass 2
```
Tables: `launch/pool.py` (warm, both passes pooled; bootstrap CI95 for B-A and A/A), cold via the same medians.

## Idle memory (`memory/`), A = dev 960b1d8e (45.2.1), B = e8fb012f (45.7.0)
```
for n in 1 15; do for p in "ab:$EA:$EB" "aa:$EA:$EA2"; do k=${p%%:*}; ab=${p#*:}
  DORIFACE_E2E_EXECUTABLE="$EA" DORITERM_COLD_LAUNCH_AB="$ab" DORITERM_COLD_LAUNCH_ROUNDS=4 \
  DORITERM_COLD_LAUNCH_TERMINALS=$n DORITERM_COLD_LAUNCH_IDLE_MS=30000 DORITERM_COLD_LAUNCH_OUT=mem-$k-$n.jsonl CI=1 \
  xvfb-run --auto-servernum bunx playwright test e2e/cold-launch.e2e.ts --workers=1 --timeout=0
done; done
```
`memory.electronPssKiB` / `electronRssKiB`: all Electron processes of the app, 30 s after the first prompt.

## Render bench in the packaged app (`render/`), same A and B as memory
Probe with #3670 applied (first-run telemetry choice answered).
```
one() { # name panes rounds l1 e1 l2 e2
  xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/perf/app-probe.ts --app "$4=$5" --app "$6=$7" --hc "$HC_BIN" \
    --state state-$1 --out $1 --rounds $3 --bench-rounds $3 --panes $2 --phases bench; }
one ab15 15 4 base "$EA" cand "$EB";  one aa15 15 4 a1 "$EA" a2 "$EA2"
one ab1  1  8 base "$EA" cand "$EB";  one aa1  1  8 a1 "$EA" a2 "$EA2"
```
`render/ab` and `render/aa` are the first combined run (`--panes 1,15 --phases memory,bench`, 4 rounds): its 15-pane benches all failed on both builds (#3675) and its memory is the probe's RSS read; kept for completeness.
