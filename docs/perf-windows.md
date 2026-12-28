# Windows baseline (perf-windows)

`.github/workflows/perf-windows.yml` measures the packaged desktop app on GitHub's `windows-2025` (x64) and
`windows-11-arm` (arm64) runners, with a Linux x64 run of the same probes as the reference column (#3459, ticket W1).
It runs on a push to a `perf/w2-w1-*` or `perf/windows/*` branch that touches it, and by hand (Actions > Perf
Windows > Run workflow).

## What it measures

Per runner, all in one job on one VM:

| Probe              | Script                                       | Numbers                                                                                                                                                                                                                                                                                                            |
| ------------------ | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| PTY alone          | `apps/host/scripts/pty-probe.ts`             | herdr-core and ConPTY (Linux: the kernel pty) with no host and no page: flood throughput of an 8 MiB file printed by `type` / `cat` (less a run that prints nothing), and key echo latency in a bare `cmd` / `sh`                                                                                                  |
| Cold launch        | `apps/desktop/scripts/perf/launch-timing.ts` | from the spawn: browser process up, window (navigation start), first contentful paint, app mounted, local host up, first prompt in the restored terminal. A returning user's launch: the seed launch (Use this computer, one terminal) is not counted                                                              |
| GPU path           | `app-probe.ts`                               | Chromium's `SystemInfo.getInfo` (devices, feature status, driver workarounds), the WebGL2 renderer name with and without `failIfMajorPerformanceCaveat`, and what the terminals drew with (`webgl` or `dom`, `apps/web/src/terminal/renderer-choice.ts`)                                                           |
| Memory             | `process-memory.ts`                          | working set and private bytes of every Electron process, the host, and the hc core with its shells, idle with 1 and with 15 terminals                                                                                                                                                                              |
| Typing             | `page-probes.ts`                             | key to glyph in the page: keydown timestamp to the first frame whose terminal text changed (B2)                                                                                                                                                                                                                    |
| Render bench       | `render-in-app.ts`                           | the render bench (#670) inside the app at 1/15/50 panes (1/15 on Windows, below): frame p95, main-thread busy, long tasks, hidden-tab busy, drawn MiB/s, heap                                                                                                                                                      |
| Text at each scale | `text-at-scale.ts`                           | with a fixed sample (Hangul, CJK, box drawing, SGR styles) printed in the restored terminal at 100 / 125 / 150 / 175%: a screenshot, the cell and row size in device pixels, how far any row starts off the device pixel grid, and the platform faces that drew each sample line (DirectWrite's choice on Windows) |

### Comparing PTY output

Keep the shell flood for historical comparisons. Windows `type` and Linux `cat` can write the same file in very different
chunks. Two additional runs use the same Bun writer on each OS, with 79-byte and 65,536-byte writes. Each subtracts
a run that starts the writer and reads the same file without writing it. The requested size limits each write. The PTY may
split or combine writes on read. Compare like sizes across systems. A difference between producers
on the same build does not measure an application speedup.

To repeat the bulk run, pass `--write-bytes 65536 --out pty-write-65536.json` to `apps/host/scripts/pty-probe.ts`.
The shell and controlled runs keep separate flood and echo results in the report.

Each display scale is first set for real (`dpi.ps1`: the Settings app's logical DPI override, read back from a
per-monitor-aware process). Where the runner does not take it, the app is launched with
`--force-device-scale-factor` and the table says so.

The text at each scale is a gate (#3459 W2): a launch whose cell or row is not a whole number of device pixels, whose
rows start off the device pixel grid by more than a LayoutUnit's truncation, or whose sample is not on screen fails the
probe. It is read under a real device scale factor only: CDP's device-pixel-ratio emulation lays rows out in CSS px
LayoutUnits, so there stacked rows drift up to half a device pixel at 1.75 where the same page under
`--force-device-scale-factor` lands every row on the grid.

On `windows-11-arm` (display 1024x768) a forced 175% leaves a 334x250 CSS px screen and a 794x455 CSS px window, still
the desktop shell.

On a hosted Windows runner the bench stops at 15 panes. With 50 live terminals, one console host per pane, the runner's service session ran out of resources, and every later process start failed with 0xC0000142 (DLL init failed). That reads as the non-interactive desktop heap. A signed-in desktop has a much larger one, so this says nothing about 50 panes on a user's machine.

App launches keep off the release relay as the e2e launches do (#2399): `relay-guard.ts` starts `e2e/host-rig.ts`'s
stand-in relay and hands the app a compiled guard wrapper as its host. That wrapper is one extra process start before
the host on every launch, for every label alike.

## A/A and A/B

Every comparison is two labels in one job, launched round by round in alternating order (A B, B A, ...). With nothing
else set, the two labels are copies of one build (`a1`, `a2`): the gap between them is the noise floor. Dispatch inputs
make it an A/B (`base`, `cand`):

- `electron_b: 45.6.1` packages the same source with another Electron (electron-builder's `electronVersion`); add
  `electron_a` to pin the other side.
- `ref_b: <branch or SHA>` builds another git ref as B (`ref_a` replaces A's).

For example: `gh workflow run perf-windows.yml --ref <branch> -f electron_b=45.6.1 -f scales=100 -f rounds=7`.

`apps/desktop/scripts/perf/report.ts` turns the artifacts into the table (medians per label, spread, gap); the run
summary and the `windows-baseline` artifact carry it. A bench run that failed is left out of its pane count's medians,
so the table names it below the numbers and the report exits 1: the run goes red instead of passing on fewer rounds.
