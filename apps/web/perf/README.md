# Scenario harness and budgets (#3459)

Phone scenarios measured from outside the app, base against candidate on one machine.

## What a scenario reports

Each `*.perf.ts` test wraps one interaction in `measure(page, name, action)` and writes one JSON record per round:

| Field                                                | Meaning                                                                           | Engines            |
| ---------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------ |
| `cpuMs`                                              | top-level task time on the renderer main thread (CDP Tracing), throttled time     | Chromium           |
| `restyled`                                           | elements restyled, summed over every `UpdateLayoutTree`                           | Chromium           |
| `forced`                                             | style and layout passes started from script (they carry a JS stack)               | Chromium           |
| `missed60`, `missed120`                              | display slots skipped past the page's steady cadence, at 60 and 120 Hz            | all                |
| `worstFrameMs`                                       | longest frame interval                                                            | all                |
| `inpMs`                                              | slowest interaction's event duration (Event Timing)                               | all that report it |
| `inpDelayMs`, `inpProcessingMs`, `inpPresentationMs` | INP split into input delay, handlers and the wait for paint (they sum to `inpMs`) | all that report it |
| `longFrames`                                         | long animation frames (LoAF; frames over 50 ms where LoAF is missing)             | all                |
| `blockingMs`                                         | LoAF blocking time: frame time past 50 ms during which input waited               | Chromium (LoAF)    |
| `readyMs`                                            | a wait's length: navigation to prompt, or connection drop to typed output         | all                |
| `heapMB`                                             | JS heap after a full garbage collection                                           | Chromium           |

Each run's JSON also keeps `attribution` (#3459 M4): the INP interaction's event and target with the scripts of the
long frames it overlapped, and the five scripts that ran longest across every long frame. A script is named
`function file:offset`, the file without Vite's content hash so base and candidate name the same code alike. `perf.md`
has an Attribution table: per build and scenario, the slowest round's INP and the top scripts summed over all rounds.

Profiles: `chromium-phone` (393x852 @3x, touch, 4x CPU throttle, `PERF_THROTTLE` changes it) and `webkit-phone` (same size, 1x).

Scenarios: `agents-fling`, `settings-{Keybindings,Terminal,Appearance,Machines}-scroll`, `agent-open`, `agent-back`,
`edge-swipe-back` (Chromium), `space-tab-open`, `terminal-open`, `jump-open`, `keybar-hscroll`, `keybar-taps`, `cold-load`,
`reconnect`.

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

`perf.md` in the out dir holds every run and the verdict; the run exits 1 when a gated metric regresses
(`gates` in budgets.json): pairing each round with the baseline's, the median per-round ratio passes `ratio` and the
median per-round difference passes `floor`, that is `max(ratio x base, base + floor)` round by round; with no round on
both sides, the two medians. The verdict table shows those paired statistics, its pair count and both thresholds, beside
the descriptive medians (#4587).

## Two commits on every ranked path

```sh
# from apps/web, on a Linux machine with nothing else to do; about three hours. --short runs one round of each step.
bun run perf:commits --before 83c4eaa61 --after origin/dev --out /tmp/perf-commits
```

`perf/commits/run.ts` builds both commits, then measures cold load, reconnect, the phone scenarios, the render bench,
desktop launch and memory, the host's round trip and an idle workspace, in rounds of `before`, `after` and `after`
again. `report.md` has one line per path. A difference counts when at least five of six rounds agree and it
is more than twice the usual one between the two equal builds (`commits/verdict.ts`); `rounds.jsonl` holds each attempt's time,
load and what ran beside it. The same tests measure both commits, and both pages run against this checkout's host.

## In CI

`.github/workflows/perf.yml` (#3459 M2) runs `perf/run.ts` with a matrix from `perf/matrix.ts`:

- **Pull request smoke** (`Perf smoke (phone scenarios)`): every pull request into `dev` that changes the web client runs
  `agent-open`, `space-tab-open`, `settings-Keybindings-scroll` and `type-latin` on `chromium-phone`, 5 rounds, its base
  commit against its head. A gated metric past its limit fails the check.
- **Nightly full matrix** (`Perf nightly (full matrix)`, 03:41 UTC, or by hand with a `baseline` ref): every scenario
  on `chromium-phone` and `webkit-phone`, 5 rounds, `dev` against the last published release. `render-bench.yml`
  benches 1, 15 and 50 panes on the same nights.

`bun perf/matrix.ts smoke|nightly` prints a matrix's `run.ts` arguments. It first lists the harness's tests and exits 1
naming any scenario a matrix asks for that no longer exists, so renaming a scenario cannot silently shrink the smoke.
Both jobs upload `perf.md` and `perf.json`, and the run summary carries the verdict.

## Bundle budget

`bun perf/bundle-budget.ts [--dist DIST]` (#3495) sums the gzip size of the JS and CSS the first visit loads before the
app runs and fails over `budgets.B10.limit`. CI runs it in the Check job after the web build.
