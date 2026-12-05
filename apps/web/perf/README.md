# Scenario harness and budgets (#3459)

Phone scenarios measured from outside the app, base against candidate on one machine.

## What a scenario reports

Each `*.perf.ts` test wraps one interaction in `measure(page, name, action)` and writes one JSON record per round:

| Field                   | Meaning                                                                       | Engines            |
| ----------------------- | ----------------------------------------------------------------------------- | ------------------ |
| `cpuMs`                 | top-level task time on the renderer main thread (CDP Tracing), throttled time | Chromium           |
| `restyled`              | elements restyled, summed over every `UpdateLayoutTree`                       | Chromium           |
| `forced`                | style and layout passes started from script (they carry a JS stack)           | Chromium           |
| `missed60`, `missed120` | display slots skipped past the page's steady cadence, at 60 and 120 Hz        | all                |
| `worstFrameMs`          | longest frame interval                                                        | all                |
| `inpMs`                 | slowest interaction's event duration (Event Timing)                           | all that report it |
| `longFrames`            | long animation frames (LoAF; frames over 50 ms where LoAF is missing)         | all                |
| `heapMB`                | JS heap after a full garbage collection                                       | Chromium           |

Profiles: `chromium-phone` (393x852 @3x, touch, 4x CPU throttle, `PERF_THROTTLE` changes it) and `webkit-phone` (same size, 1x).

Scenarios: `agents-fling`, `settings-{Keybindings,Terminal,Appearance,Machines}-scroll`, `agent-open`, `agent-back`,
`edge-swipe-back` (Chromium), `space-tab-open`, `terminal-open`, `jump-open`, `keybar-hscroll`, `keybar-taps`.

## Running

Needs what the e2e suite needs (`hc` on PATH, Playwright browsers). From `apps/web`:

```sh
# base against candidate, both built here, interleaved over 5 rounds, gated by budgets.json
bun run perf --ref base=origin/dev --ref candidate=HEAD --rounds 5 --compare base \
  --project chromium-phone --project webkit-phone --out /tmp/perf-ab
# A/A: the same build under two labels; the spread of its medians is the noise floor
bun run perf --build a=/tmp/perf-ab/dist-base --build b=/tmp/perf-ab/dist-base --rounds 5 --compare a --out /tmp/perf-aa
# one scenario, with a video per run
PERF_VIDEO=1 bun run perf --build candidate=dist --rounds 1 --grep agents-fling
```

`perf.md` in the out dir holds every run and the verdict; the run exits 1 when a gated median passes
`max(ratio x base, base + floor)` (`gates` in budgets.json).

## Bundle budget

`bun run perf:bundle [dist]` sums the gzip size of the JS and CSS `index.html` loads before the app runs and fails over
`budgets.B10.gate`. CI runs it in the Check job after the web build. A PR that shrinks the graph lowers the gate; one
that must grow it raises the gate in the same PR and says why.
