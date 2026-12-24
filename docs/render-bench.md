# Render bench and the release gate

#670. herdr profiles full rendering at 1, 15 and 50 panes and runs a release smoke bench against the current stable binary before every release; Doriterm does the same for its web client, which is what the desktop app and the PWA draw terminals with.

## Running it

```sh
bun run bench:render                       # 1, 15 and 50 panes, the web app built from this checkout
bun run bench:render -- --panes 50 --rounds 3
bun run bench:render -- --build v0.1.2=/path/to/old/dist --build candidate=/path/to/new/dist --rounds 5 --compare v0.1.2
```

It needs `hc` on `PATH` (or `HC_BIN`) and Playwright's Chromium (`bunx playwright install chromium` in `apps/web`), as the web e2e suite does. It prints one table row per run (only this invocation's: the runs folder is emptied at the start) and writes `render-bench.json` (every run) and `render-bench.md` (the table and, with `--compare`, the verdict) to `--out` (default `apps/web/bench-out`). With `--compare` it exits 1 when a gated metric regressed. `--merge DIR` (repeatable) runs nothing and writes the same files over the runs earlier benches left in each `DIR/runs`, requiring all builds for a pane count to come from one directory. Pass `--rounds N` when merging to check that all N rounds arrived. Without it, the first baseline group supplies the expected count.

## Method

`apps/web/bench/render.bench.ts`, one Playwright test per pane count, against the e2e suite's real host and hc core (one worker, so nothing else runs on that core):

1. N terminals start on the core, each running the same `sh` program, plus one idle terminal. The core's herdr-app layout is seeded with two tabs: `bench`, the N terminals in a grid of near-equal rows (`gridOf`: 1; 5×3; 9,9,8,8,8,8 for 50), and `idle`, the idle terminal. The window is 1920×1080.
2. Every program prints a ready line and waits. Once every pane shows it, the bench starts recording and creates the go file: every program then prints the same ten-line chunk (about 800 bytes: build-log lines, a third of them in colour) every 100 ms for 60 ticks (100 lines a second per pane, about 6 s), then an end line, then a done file.
3. Visible phase, from the go file to every pane showing its end line:
   - **Frame p50 / p95 / max**: intervals between `requestAnimationFrame` callbacks from a probe added before the app's own scripts (so any build is measured the same way), nearest-rank; the run is refused under 20 frames.
   - **Main busy**: Chromium's main-thread `TaskDuration` over wall time (`Performance.getMetrics` over CDP). A share cannot pass 100%, so where its limit does (50 panes, where the main thread is already 97-98% busy) the verdict reports the row ungated rather than passed (#844).
   - **Long tasks**: count and total of `longtask` entries. The total is gated: it keeps growing after the main thread is saturated, where main busy cannot (#844).
   - **Catch-up ms**: from the last program finishing to every pane showing its end line: how far drawing trails the output.
   - **Heap MB, DOM nodes**: `JSHeapUsedSize` and `Nodes` once recording has stopped and a full garbage collection (`HeapProfiler.collectGarbage`) has run: what the page keeps. Read without that collection they depended on when the collector last ran and swung about 30 MB between runs of one build (#1037).
4. Hidden phase: the `idle` tab is selected, the same workload runs again, and **Hidden busy** is the main-thread share while the `bench` tab is not shown (the document itself stays visible: B15, not a hidden page); then the `bench` tab is selected and **Show catch-up ms** is the time until every pane shows the hidden phase's end line.
5. Prompt phase (#986): every pane in view, the programs write the same chunks again, and the `bench` tab's close button is clicked 5 times (Cancel after each; confirm-close-surface is `always`, so the question comes every time). **Close prompt ms** is each click's time from the browser's `pointerdown` timestamp to the first DOM mutation that shows the dialog, in the page's own clock (`bench/close-prompt.ts`): time the click waited behind the main thread counts, the driver's round trip does not. The first click waits until every pane shows output of this phase, and the programs keep writing until the bench creates a stop file after the last click, so every click lands while the page draws their output, however long the clicks take. This is #560's budget, which the Web e2e case `flood-input.e2e.ts` used to assert on whatever runner the suite shared; there it measured how much CPU the page got, so that case now only holds that every click is answered (within 10 s).
6. Unpaced phase (#844), after the prompt one with the `bench` tab still shown: every program prints ten times the paced workload (600 chunks, about 480 KB a pane) with no pause, and **Drawn KiB/s** is those bytes over the time from the go file until every pane shows the phase's end line: the client's drawing throughput. (Over the paced phase it mostly measured the fixed 6 s of ticks, so it repeated Catch-up ms.)

The paced phases (visible, hidden and prompt) start one `sleep` per tick in each program; at 50 panes that is 500 short processes a second on the machine, the same for every build.

## A hidden document

`bun run bench:hidden` (`apps/web/bench/hidden-document.bench.ts`, B19) measures the other way a page goes out of view: the panes' tab stays selected and another browser tab is in front, so the document is `hidden`, runs no animation frame and has its timers slowed by the browser. It reports the main-thread share while every program is quiet and while each streams the workload, and the time from showing the page until every pane has its program's last line. Playwright keeps the pages it drives visible, so this bench drives full Chromium over CDP itself and fails with `unsupported` where the document does not go hidden. `BENCH_PANES` sets the pane counts and `BENCH_WEB_DIST` serves a prebuilt app. No release gate reads it.

## The release gate

`.github/workflows/render-bench.yml`, called by `release.yml` beside the desktop builds, the draft release and its smokes, so it adds no time while it is shorter than them (#2678) (and runnable by hand, or by pushing a `bench/**` branch):

- the candidate's web app is built from the release commit, and the baseline's from the tag of the last published release (`gh release view`: never a draft or a prerelease);
- each pane count runs on a runner of its own, and on it the candidate's bench drives both builds (same spec, host and core: only the web app differs), every round running each build once and alternating which goes first, so drift on the runner falls on both; a report job merges the pane counts' runs (`bench/run.ts --merge`) into one table and one verdict (#3846);
- `bench/run.ts --compare` pairs the first candidate with the first baseline, the second with the second, and so on within each pane count. Timestamped filenames preserve round order within each build even when the run order alternates. The report shows both build medians for context. The gate evaluates the **median of the paired ratios** against `apps/web/bench/thresholds.json`. A missing partner or a pane count spread over two input directories fails the comparison.
- a failure fails the release before its checksums are signed, so the draft is never published; once the bench and the smokes pass, `release.yml`'s `attach-bench` job attaches the table and every run to the draft as `Doriterm-<version>-render-bench.md` and `.json`, lists them in `SHA256SUMS.txt` and names them in the notes, and Sign waits for it.

### How a pair is scored

For a baseline `b` and candidate `c`, the ratio is `c / b`. Drawn bytes per second fails below 0.85×. For metrics where larger values are worse, an absolute floor `f` also applies. With a ratio limit `r`, use `1 + (c - b) / max(b, f / (r - 1))`. This equals `c / b` where the ratio sets the limit. For small or zero baselines the score crosses `r` only when the increase exceeds `f`. For example, long-task time going from 0 to 500 ms scores exactly 2× and passes. The raw median Close prompt time still has a separate 200 ms cap. Main busy remains ungated when its limit at the median baseline reaches 100% (#844).

In #4025, run `49956168314` switched speeds during the third pair. The baseline frame p95 values were 33.4, 33.4, 33.4, 50 and 50 ms. The candidate measured 33.4, 33.4, 50.1, 50 and 50 ms. Four pairs matched. The paired median is 1.00× and passes the unchanged 1.25× limit, even though the two build medians were 33.4 and 50 ms. A sustained change from 33.4 to 50.1 ms in every pair still fails (#3676).

## On pull requests

The same workflow runs on a pull request into `dev` that changes `apps/web`, `packages/ui`, `packages/ghostty-wasm`, `patches` or `bun.lock` (and on one that changes the workflow): the pull request's merge commit against the last published release, at 50 panes only, 5 rounds, with the same thresholds, as the check `Render bench (50 panes)`. 50 panes is where the release gate has caught every regression so far; 1 and 15 panes stay with the release. v0.1.48's regression (#3676: a `will-change` on every terminal's scrollbar, one forced composited layer per pane, drawn bytes per second down a fifth at 50 panes) reached the release gate through a merged pull request because no pull request check ran this bench. A newer push to the pull request cancels its running bench, and a draft runs none.

## Nightly

Every night (03:11 UTC) the workflow benches `dev` at 1, 15 and 50 panes against the last published release, with the same thresholds, and measures keystroke latency through the relay. The pane counts a pull request does not bench are measured between releases too. A red night names the drift before a release gate finds it. Beside it, `.github/workflows/perf.yml` runs the phone scenario harness's full matrix (`apps/web/perf/README.md`, #3459 M2).

## Noise floor

Measured on 2026-11-06 on GitHub's `ubuntu-24.04` runner, the one the release workflow uses: the same build benched against itself (`self-a` against `self-b`, Render bench run 42196735742, branch `bench/670-noise`), 5 rounds, medians per pane count. Each limit in `apps/web/bench/thresholds.json` records the spread it was set from.

| Panes | Frame p95 ms (a / b) | Main busy (a / b) | Catch-up ms (a / b) | Drawn KiB/s, paced (a / b) | Heap MB (a / b) | Hidden busy (a / b) | Show catch-up ms (a / b) |
| ----- | -------------------- | ----------------- | ------------------- | -------------------------- | --------------- | ------------------- | ------------------------ |
| 1     | 16.7 / 16.8          | 8.8% / 9.3%       | 7 / 9               | 7.72 / 7.71                | 18.2 / 22.0     | 1.2% / 1.3%         | 108 / 113                |
| 15    | 16.8 / 16.8          | 49.4% / 51.1%     | 54 / 13             | 115.1 / 115.6              | 43.6 / 35.5     | 2.8% / 2.9%         | 251 / 213                |
| 50    | 100.0 / 100.1        | 98.4% / 98.3%     | 213 / 215           | 371.2 / 371.3              | 95.5 / 101.3    | 8.1% / 7.8%         | 473 / 651                |

What the noise says:

- Frame intervals come in whole 60 Hz frames (16.7 ms steps). A single run's p95 at 50 panes spread over two steps (83 to 117 ms), but the median over 5 rounds moved 0.1 ms. The limit is the larger of 1.25 times the baseline and the baseline plus 4 ms: at a baseline of three frames or fewer (50 ms or less, as at 1 and 15 panes and v0.1.2's 50) a one-frame shift of the median fails; at a 66.7 ms baseline the limit is 83.4 ms, so a one-frame shift sits at the line; at 100 ms (the noise run's 50-pane baseline) the limit is 125 ms and one frame passes, two fail.
- Catch-up is read at a 50 ms poll, so single runs land near 5 or 55 ms; its floor is 100 ms.
- The Drawn KiB/s column is what this run measured over the paced visible phase, where it mostly measured the fixed 6 s of ticks. Since #844 the gate reads Drawn KiB/s over the unpaced phase; its noise, and the limit set from it, are in the #844 section below.
- The heap column above was read before the bench collected garbage first; it depended on when the collector last ran, and across release runs one build's 50-pane median moved about 30 MB (v0.1.3: 60.9 then 99.8 MB; v0.1.4: 94.0 then 67.9 MB), which stopped v0.1.5 on noise (#1037). Read after a full collection (Render bench runs 42306731684, `bench/1037-heap-after-gc-noise`, and 42306731425, v0.1.4 against dev `9ec0795b`), every round of a build lands within 0.7 MB (50 panes: 40.1 to 40.7 MB A/A, medians 40.2 / 40.1; v0.1.4 39.9 to 40.5, dev 40.1 to 40.8) and DOM nodes do not move at all within a build. The heap floor stays 15 MB.
- The time to catch up once a hidden tab is shown moved 178 ms at 50 panes; its floor is 300 ms.
- Close prompt ms, A/A on `ubuntu-24.04` (Render bench run 42338764501, `bench/986-close-prompt-noise`, 5 rounds): medians 9.4 / 9.5 ms at 1 pane, 22.2 / 22.5 at 15 and 76.3 / 65.1 at 50 (single runs' medians 55 to 80 ms, single clicks 46 to 111 ms at 50 panes). The same A/A on a loaded Linux host measured 142.5 / 107.3 ms at 50 panes (runs' medians 83 to 186). The medians moved 1.33x at most, so the regression limit is 1.5x and 50 ms above the baseline; the 200 ms cap is 2.6x the release runner's 50-pane median.
- The absolute numbers differ between runners: this run's 50-pane frame p95 was 100 ms, while another `ubuntu-24.04` job measured 50 to 67 ms the same day. That is why the gate compares two builds on one runner and never with a stored number.

The first comparison with the last release (Render bench run 42196737507, `v0.1.2` against the branch at dev `b5e2fec4`, 5 rounds) failed at 50 panes: frame p95 50.1 to 66.7 ms (every candidate round 66.7, four of five `v0.1.2` rounds 50), with the median long tasks per run up from 13 (756 ms) to 28 (1,695 ms). The other 20 gated medians were within their limits. That regression on dev is tracked apart from this bench.

### Long tasks and drawing throughput (#844)

Measured on 2026-11-07 on `ubuntu-24.04`, 5 rounds: A/A Render bench run 42328540413 (`bench/844-gates-noise`), and A/B run 42328540737 (`bench/844-gates` against v0.1.5, whose shipped web code is the same as the candidate's, so that run is a second A/A).

| Panes | Long-task ms, A/A (a / b) | Long-task ms, v0.1.5 / candidate | Drawn KiB/s unpaced, A/A (a / b) |
| ----- | ------------------------- | -------------------------------- | -------------------------------- |
| 1     | 0 / 0                     | 0 / 0                            | 840 / 777                        |
| 15    | 0 / 0                     | 0 / 0                            | 4,041 / 3,986                    |
| 50    | 1,580 / 1,370             | 1,521 / 2,198                    | 3,877 / 3,858                    |

- Long-task time at 50 panes moves a lot between runs of the same code: single rounds ran from 1,136 to 2,490 ms and the medians of two identical builds differed 1.45x. Its limit is twice the baseline and at least 500 ms above it: identical builds pass, and #842's comparison (756 to 1,695 ms, 2.24x) fails. At 1 and 15 panes there are no long tasks, so the floor is what gates.
- Unpaced drawing at 1 pane is the noisiest (a single pane's 480 KB draws in about half a second; rounds ran from 774 to 884 KiB/s), so its limit is 0.85 times the baseline. Both ends of that window are read on a 50 ms poll: each program waits for the go file with `sleep 0.05`, and the bench checks every pane for the end line every 50 ms. Each poll can add up to about 10% to a window of about 0.55 s, which likely accounts for most of that spread; at 15 and 50 panes A/A medians moved under 1.5%.
- Those runs had the unpaced phase right after the hidden one. In the merged order, after the prompt phase, A/A run 42566564456 (2026-11-09, dev `47bfb6b5`, same setup) drew 838 / 814 KiB/s at 1 pane (rounds 744 to 846), 3,989 / 3,952 at 15 and 4,002 / 3,967 at 50: medians 2.9%, 0.9% and 0.9% apart.
- Main busy at 50 panes stays in the table, ungated; at 1 and 15 panes (7% and 39% busy) it still gates.

## WebGL against the DOM (#2810)

Terminals draw with @wterm's WebGL2 renderer where a GPU draws it, and with the DOM everywhere else: a WebGL2 that only a software rasterizer provides (SwiftShader, llvmpipe) costs a core per page and fell behind typed-ahead frames (`predictive-echo-confirm.e2e.ts` on SwiftShader, while it passes on a GPU and with the DOM), and @wterm falls back to the DOM by itself when WebGL2 is missing or its context is lost. `VITE_TERMINAL_RENDERER=dom` builds the DOM one, so the bench can compare the two builds. A WebGL build keeps no row text in the DOM, so each terminal registers its core's screen in `window.__dorifaceTerminalScreens` when a page sets it (the bench's probe does; nothing does in the product), and every wait reads that and then lets one more frame pass, for either build. `BENCH_VIEWPORT` (`WIDTHxHEIGHT`) runs the bench at another size and `BENCH_CHROMIUM_ARGS` launches the browser with GPU flags: headless Chromium draws WebGL with SwiftShader otherwise, and SwiftShader passes `failIfMajorPerformanceCaveat` (measured on Linux and macOS), so a software WebGL cannot be told apart by that flag.

Before the fixes below, measured on 2026-11-25 on an Apple M5 Max (`--use-angle=metal --enable-gpu --ignore-gpu-blocklist`, GL renderer `ANGLE Metal Renderer: Apple M5 Max`), the dom and webgl builds of one commit, 3 alternating rounds, medians, 1920x1080. Every gated metric was within its limit:

| Panes | Main busy, dom / webgl | Drawn MB/s unpaced, dom / webgl | Frame p95 ms, dom / webgl | Show catch-up ms, dom / webgl |
| ----- | ---------------------- | ------------------------------- | ------------------------- | ----------------------------- |
| 1     | 6.0% / 4.3%            | 0.84 / 0.82                     | 16.7 / 16.8               | 71 / 24                       |
| 15    | 17.4% / 10.9%          | 7.6 / 12.2                      | 16.8 / 16.7               | 12 / 8                        |
| 50    | 32.2% / 14.5%          | 14.1 / 22.2                     | 16.7 / 16.7               | 41 / 13                       |

The same build pair at one pane, phone width (390x844, iPhone 14 emulation) and 1920x1080, 25 keys each, keydown to the first frame showing the echo: p50 23.5 / 22.1 ms (phone, dom / webgl) and 24.1 / 23.5 ms (desktop); the two renderers draw one terminal alike.

That measurement also found where WebGL drew differently from the DOM, each fixed in `patches/@wterm%2Fdom@0.6.1.patch` and held by a spec that runs in WebGL (the whole e2e suite now does):

- Wide glyphs were drawn at their face's own width, narrower than two cells: the host's wide-glyph scale (`setWideGlyphScale`, face-scales.ts) only reached the DOM rows. The atlas now draws each wide glyph at that scale (`terminal-wide-extent.e2e.ts`, WebGL against DOM).
- On macOS, Latin looked heavier: the page draws text with `-webkit-font-smoothing: antialiased`, canvas text keeps the platform's stem dilation (about 20% more ink on the same words). The shader thins light-on-dark coverage there, by an exponent that matched the DOM's stems; on Linux the two already matched.
- After a synchronized full redraw (`ESC[3J` and the transcript again, a model switch) a phone's view was left above the bottom: a GPU frame scrolled to the new end while the history spacers kept the old row count. GPU frames now size them to the core's count (`phone-full-redraw-bottom.e2e.ts`).
- The rows' text, which selection, find and screen readers read, waited for output to go quiet: under steady output it never caught up. The focused terminal's text now catches up at least once a second, and a touch or pen brings it current at the first contact, as a mouse press did. Other panes still wait for quiet, which keeps 50 busy panes cheap.

The numbers after the fixes are on #2831.
