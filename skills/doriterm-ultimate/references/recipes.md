# Recipes for remote work

The remote tasks agents repeat all day, each as SDK calls that return values. The output under each
recipe is from a real run on a macOS and a Linux machine, with names, hosts and paths replaced. `sdk.md` is the
authority for what each call returns; this file shows how the calls fit together.

Set up once per script or eval cell, and close in a `finally`:

```js
const SKILL = `${process.env.HOME}/.agents/skills/doriterm-ultimate/scripts`
const { connect } = await import(`${SKILL}/sdk.ts`)
const dt = connect()
try {
  const box = await dt.machines.get("build")   // "local" is this machine
  // ... the recipes below
} finally {
  await dt.close()
}
```

## Which machine am I, and what else is there

One call answers both. The row with `local: true` is this machine, and its `host` is the name
its core goes by; the other rows are the roster.

```js
const roster = await dt.machines.list()
```

```json
[
  { "name": "local", "host": "workstation", "state": "connected", "version": "0.1.22", "local": true },
  { "name": "build", "host": "build", "state": "connected", "version": "0.1.22", "local": false },
  { "name": "old-vm", "host": "old-vm", "state": "unreachable", "version": "0.1.21", "local": false }
]
```

A machine whose `state` is not `connected` cannot run anything; say so instead of retrying it.

## Probe the fleet

`box.stats()` returns one typed object per machine, the same keys on macOS and Linux. Run it
through `dt.machines.fanout`, and report the skipped and rejected machines beside the results.

```js
const { fulfilled, rejected, skipped } = await dt.machines.fanout("all", (box) => box.stats())
```

```json
{
  "fulfilled": [
    { "machine": "linux", "value": {
      "os": "Linux", "cores": 14, "load1": 22.8, "loadPerCore": 1.63,
      "memory": { "totalBytes": 96804216832, "availableBytes": 70236057600 },
      "disk": { "totalBytes": 870720290816, "availableBytes": 74758066176 },
      "containers": 3, "bun": "1.4.5", "omo": "omo 5.2.0" } },
    { "machine": "mac", "value": {
      "os": "Darwin", "cores": 18, "load1": 3.75, "loadPerCore": 0.21,
      "memory": { "totalBytes": 137438953472, "availableBytes": 76479954944 },
      "disk": { "totalBytes": 1995165736960, "availableBytes": 312766345216 },
      "containers": 0, "bun": "1.4.5", "omo": "omo 5.2.0" } }
  ],
  "rejected": [{ "machine": "no-such-machine", "error": "DoritermError: no machine named no-such-machine" }],
  "skipped": [{ "machine": "old-vm", "reason": "unreachable" }]
}
```

- `containers` is `undefined` when docker is absent or its daemon did not answer, and `0` when it
  answered with none. `bun` and `omo` are `undefined` when the tool is not on that core's `PATH`.
- `disk` is the filesystem holding `/`. On macOS, `memory.availableBytes` is free, inactive and
  speculative pages, since macOS has no `MemAvailable`.
- A script that times out, is cut, or lacks a number is `bad_reply`; it never becomes a row of
  `NaN`.
- From a shell, the same fan-out is `bun cli.ts machines stats --on all`; MCP serves it as
  `machines_stats`.

For a fact `stats` does not carry, return one JSON line (below).

## A long job: start, wait, exit code, last lines, stop

`scripts/examples/long-job.ts` replaces `nohup`, `pgrep` and sleep loops. `startJob` starts the
command in an hc terminal named after the job and labelled `dori.job=<name>`, so it can be found
again after this session has moved on.

```js
const { startJob, waitForExit, stopJob } = await import(`${SKILL}/examples/long-job.ts`)
const term = await startJob(box, "nightly-export", "./export.sh")
const first = await term.wait({ timeoutSeconds: 240 })     // keep it inside the cell's budget
const end = await waitForExit(term, { lines: 3 })           // once first.ended, or in the background
await stopJob(dt, "nightly-export")                         // close it by name, live or finished
```

With a test job (`echo "tick $i"` four times, a second apart, then `exit 7`) and a one-second
first wait, both machines gave:

```json
{ "first": { "ended": false, "reason": "timeout" },
  "end": { "address": "mac/t3r8", "reason": "exit", "state": "finished", "exitCode": 7,
           "tail": "tick 2\ntick 3\ndone" },
  "stopped": ["linux/t73p", "mac/t3r8"] }
```

- `term.wait` blocks on the core, not in your code. It returns `reason: "timeout"` when it checks
  in before the job ends; `waitForExit` then waits again, so there is no sleep anywhere.
- When the job ends, `exitCode` is on `term.get()` and on the wait's answer. A reason other than
  `exit` (`blocked`, `error`) ends the wait too; `waitForExit` returns it rather than wait for
  ever.
- `term.read(n)` returns the screen's text with its blank rows trimmed, plus `n` lines of history
  above it. It is not "the last n lines"; `waitForExit` keeps the last `n`.
- `box.terminals()` lists live terminals only. A job that has ended is found by its label with
  `dt.terminals.list({ all: true, labels: { "dori.job": "nightly-export" } })`, which is what
  `stopJob` does before it calls `term.close()` on each. The person's own terminals are refused
  (`protected`), even when they carry the label.

## Waiting past the cell's budget

An eval cell runs for at most 300 s. A wait or a fan-out awaited in a cell dies with the cell at
that point while the remote work keeps running, and the result is lost. A waiting cell
also holds every message sent to you until it returns. So wait in the cell once, and only
for what fits (the `timeoutSeconds: 240` above). For a longer wait, run the waiting half as a
program in the background and let a monitor wake you:

```sh
bun ~/.agents/skills/doriterm-ultimate/scripts/examples/long-job.ts wait mac/t3r9
```

In omo, start it with `tool.monitor` given that command and the filter `^JOB_END`, then keep
working; the event arrives when the job ends. The program prints one line and exits 0 once the
job has ended, whatever the job's own code (that is `exitCode` in the line); it exits 1 when the
wait ended with the job still live (`state` is `live`):

```text
JOB_END {"address":"mac/t3r9","reason":"exit","state":"finished","exitCode":5,"tail":"..."}
```

The program is `waitForExit` with no time limit of its own: each `term.wait` checks in after
hc's wait timeout (180 s unless configured) and the next one starts at once.

## When a machine's exec slots are full

A core runs at most 16 `exec` calls at once. Past that it refuses the next one, and the SDK
throws kind `busy`, code `exec_slots_full`. The machine answers; only calls that run through exec wait for a slot:
`box.exec`, `box.stats()`, every `box.files` call but `read`, `write` and `edit` (those three are
hc's own file calls), herdr-bunshin's `m.exec`, and the teardown receipt.
During one such window (16 slots taken for 28 minutes on two machines) these still worked on the
same machines:

| Needs | Still works |
|---|---|
| read a file | `box.files.read(path)` |
| write one file | `box.files.write(path, content)` |
| run something | `box.spawn(command, { name })` or `startJob(box, name, command)`: a terminal, no exec slot |
| wait for it | `term.wait({ timeoutSeconds })`, or the `wait` program under a monitor |

```js
const { isKind, hasCode } = await import(`${SKILL}/sdk.ts`)
try {
  await box.exec(["true"])
} catch (error) {
  if (!hasCode(error, "exec_slots_full")) throw error
  const term = await box.spawn(["true"], { name: "probe-1" })   // no exec slot
  await term.wait({ timeoutSeconds: 60 })
}
```

Do not poll for a slot. A loop such as `until hc exec --on build 'grep -q done log'; do sleep
60; done` takes a slot on every turn and ran for 2,211 s on one machine while others waited for
the slots it took. Start the work as a job and wait on its terminal (`term.wait`), or wait on the
marker line with `term.wait({ output: "<marker>" })`.

## Files: push a script, read a file, pull a result

Send a script through stdin instead of quoting it into a command line. Arguments go after `--`,
and the exit code comes back as a number:

```js
const out = await box.exec("sh -s -- alpha", { stdin: 'printf "%s %s\\n" "$(uname -s)" "$1"\nexit 3\n' })
// mac:   { exitCode: 3, stdout: "Darwin alpha\n" }
// linux: { exitCode: 3, stdout: "Linux alpha\n" }
```

`box.exec(["prog", "arg"])` runs without a shell at all, so nothing needs quoting.

Read a text file whole with `box.files.read(path)`, however many replies it takes;
`box.files.read(path, { startLine, endLine })` reads a slice of lines and `box.files.readBytes(path)`
the bytes of a file of any size. Checked copies go through the herdr-bunshin client.
Pass `executor: "off"`: by default the first call installs that client's executor program on the
machine.

```js
const { connect: connectFleet } = await import(`${SKILL}/herdr-bunshin.ts`)
const bunshin = connectFleet({ executor: "off" })
const m = await bunshin.machines.get("build")
const blob = await m.files.readHandle("/srv/out/blob.bin")              // { sha256, size, fetch() }
await bunshin.close()
```

- `m.files.readBytes(path, { limitBytes })` is the chunked fallback for one large file: it reads 4 MiB
  chunks with `dd` and checks the total size (default limit 64 MiB). `m.files.readHandle` adds the sha256. A 5,000,000-byte file read this way matched the
  machine's own `sha256sum` (Linux) and `shasum -a 256` (macOS).
- To put files there: `box.files.write(path, content)` for one file. A folder goes as one archive:
  pack it locally (`tar -czf`), `box.files.write` the archive, then `box.exec(["tar", "-xzf", archive,
  "-C", dir])`. To bring a folder back, `tar -czf` it with `box.exec` and `m.files.readBytes` the
  archive.

## Send a message without shell quoting

A message typed into `hc send "..."` or an `ssh ... "hc send ..."` line passes through one or
two shells, and quoting has removed words and field names from reports more than once. Send the
text as a value instead; no shell reads it:

```js
const report = `T-7 attempt 2: verify green at ${head}; result ${resultPath}`
await dt.terminal("build/t7").send(report, { key: "T-7.2", expect: { name: "relay-fix" } })
```

For a long brief or a result, write it to a file and send only its path and sha256; the reader
checks the sum before acting:

```js
const brief = "/srv/runs/r12/T-7.2.brief.md"
await box.files.write(brief, text)
const sha = new Bun.CryptoHasher("sha256").update(text).digest("hex")
await dt.terminal("build/t7").send(`brief build:${brief} sha256 ${sha}`, { key: "T-7.2" })
```

Name the file as `<machine>:<path>`: the same path can exist on two machines as separate trees,
and a lane once lost its first turn looking for its brief on the wrong one.

## The end of a remote log, and whether it grew

The last lines of a log are one `exec` with an argv, so nothing is quoted and only those lines
travel:

```js
const log = "/srv/app/app.log"
const end = (await box.exec(["tail", "-n", "20", log])).stdout
```

Has it grown since line `K`? Count the lines on the far side, then read only the new ones:

```js
const now = Number((await box.exec(["wc", "-l", log])).stdout.trim().split(/\s+/)[0])
const fresh = now > K ? await box.files.read(log, { startLine: K + 1 }) : ""
```

Ask for `startLine: K + 1` only when `now > K`: a start past the end is not an empty answer but
`usage` (hc's code `invalid_params`, "offset 50001: the file has 50000 lines"). A file that
grows between the two calls only means `fresh` may hold more than `now - K` lines.

## Is it still running, and since when

For a job you started, ask its terminal. The row carries the program's `pid` on that machine and
when it started and finished (ms since the epoch); no `pgrep` is involved:

```js
const row = await term.get()
const alive = row.state === "live"
const ranSeconds = ((row.finishedAtMs ?? Date.now()) - (row.createdAtMs ?? Date.now())) / 1000
```

A `sleep 30` job read `{ state: "live", pid: 93043, ranSeconds: 3 }` on the Mac three seconds in;
after `term.kill()`, the row read `state: "finished"` with `finishedAtMs - createdAtMs` of 3,840 ms
(Linux: 4,647 ms). `createdAtMs` is the machine's own clock, so `Date.now() - createdAtMs` from another
machine is off by any clock skew between them.

For a pid you were given, `scripts/examples/process.ts` makes one `ps` call that reads the same on
macOS and Linux (`ps -o etime=`, parsed here, because Linux's `etimes` does not exist on macOS):

```js
const { processInfo } = await import(`${SKILL}/examples/process.ts`)
await processInfo(box, 93043)   // { alive: true, elapsedSeconds: 3, command: "sleep 30" }
await processInfo(box, 1)       // { alive: true, elapsedSeconds: 170908, command: "/sbin/launchd" }
```

After the kill, the same pid gave `{ alive: false }` on both machines. On Linux the job's own pid
read `command: "sh -c sleep 30"`: hc started the line through `sh -c` there, so the pid a terminal
reports may be that shell, not the program it runs. A failing `ps` (exit other than 1 with no row)
is kind `bug` (code `bad_reply`), never `alive: false`.

## Return one JSON line, and check the flags first

When you need a value `stats` does not carry, have the remote side print exactly one line of JSON
and parse the whole of stdout; there is nothing to cut with `tail`. Check `timedOut`, `truncated`
and the exit code before you trust it:

```js
const out = await box.exec(`printf '{"os":"%s","user":"%s"}\n' "$(uname -s)" "$(id -un)"`)
if (out.timedOut || out.truncated || out.exitCode !== 0) {
  throw new Error(`${box.name}: exit ${out.exitCode}, timed out ${out.timedOut}: ${out.stderr}`)
}
const row = JSON.parse(out.stdout)   // { os: "Darwin", user: "me" }
```

Both flags fired for real, and neither failure shows in the exit code:

| Command | `timedOut` | `truncated` | `exitCode` | stdout |
|---|---|---|---|---|
| `sleep 5` with `timeoutSeconds: 1` | true | false | undefined | empty, after 1,010 ms |
| 9,000,000 bytes of output | false | true | 0 | cut at 8,388,608 bytes |

hc ends an `exec` call after 60 s by default and 600 s at most; anything longer is a long job.

## Containers, systemd user units and launchd agents as values

`scripts/examples/services.ts` reads all three in one shell call:

```js
const { services } = await import(`${SKILL}/examples/services.ts`)
const { fulfilled, rejected, skipped } = await dt.machines.fanout(["mac", "linux"], (box) => services(box))
```

Each machine gives `{ containers, units, launchd }`; a source that is absent or failed is
`undefined`, so "no docker" and "no containers" stay apart:

```json
{ "linux": {
    "containers": [{ "name": "web-1", "image": "nginx:1.27", "state": "running", "status": "Up 10 minutes" }],
    "units": [{ "unit": "at-spi-dbus-bus.service", "active": "active", "sub": "running", "description": "Accessibility services bus" }],
    "launchd": undefined },
  "mac": {
    "containers": [],
    "units": undefined,
    "launchd": [{ "label": "com.apple.progressd", "pid": 982, "lastExit": 0 }] } }
```

The Linux machine had 3 containers and 43 user units; the Mac had none running and 567 launchd
agents. `pid` is `undefined` for an agent that is not running, and a negative `lastExit` is the
signal that ended it.

## Checkout state across machines

`scripts/examples/checkout.ts` reads one repository path on each machine: head, branch, whether
it is dirty, and how far it is ahead of and behind its upstream, as values.

```js
const { checkouts } = await import(`${SKILL}/examples/checkout.ts`)
const { fulfilled, rejected, skipped } = await checkouts(dt, ["mac", "linux"], "~/.agents/skills")
```

```json
{ "machine": "linux", "value": {
    "path": "~/.agents/skills", "repo": true, "root": "~/.agents/skills", "head": "7ef4350...",
    "branch": "main", "dirty": true, "changed": 61, "upstream": "origin/main", "behind": 33, "ahead": 0 } }
```

Both machines gave the same row (`root` and `head` shortened here). A test clone with one fetched
commit on its upstream and one untracked file read `behind: 1, ahead: 0, dirty: true, changed: 1`
on both.

- A path that is not a repository is `{ path, repo: false, exists: true }`, and a missing one
  `{ path, repo: false, exists: false }`; neither is an empty row. An install of this
  skill that is a git clone answers `repo: true` with its `head`, `behind` and `ahead`: that is
  how an old install is told from a current one.
- `~/` at the start of the path is the far machine's home. The path reaches the script through
  `env`, where no shell would expand it; before that was handled, `~/.agents/skills` read as
  `repo: false` on both machines.
- `behind` and `ahead` count against the upstream as last fetched: the call reads and never
  fetches. They are undefined when the branch has no upstream, and `branch` is undefined on a
  detached head.
- The far side prints `key=value` lines rather than JSON, since a branch or path may hold a
  character JSON would need escaped; the example parses them into the row above.

## Teardown receipt

After a job, remove its folder on every machine and read back, per machine, that the folder is
gone and no process matches. `scripts/examples/teardown.ts` does both in one call per machine:

```js
const { teardown } = await import(`${SKILL}/examples/teardown.ts`)
await stopJob(dt, "nightly-export")
const receipt = await teardown(dt, { mac: macDir, linux: linuxDir }, "[n]ightly-export")
```

```json
{ "fulfilled": [
    { "machine": "linux", "value": { "dir": "gone", "processes": 0 } },
    { "machine": "mac", "value": { "dir": "gone", "processes": 0 } } ],
  "rejected": [], "skipped": [] }
```

The folder and the pattern reach the remote script through `env`, never its text. `pgrep -f`
reads every process's command line, and the `sh -c` that runs a script is one of them. A receipt
script that named the job in its own text counted 2 processes on Linux for a job that had ended,
even with a `[n]ightly` bracket pattern, because the job's name sat in the script's `rm -rf` line.
Passed through `env`, both machines counted 0. A folder that is not absolute and at least two
folders deep is refused before anything runs, and a machine without `pgrep` is an error, not a
count of 0.

## A run ledger

Keep the ledger `orchestration.md` asks for in a file in the run folder. `scripts/examples/run-ledger.ts` records each launch, checks the entries
against hc, and closes an entry with a receipt read back from the machine:

```js
const { runLedger } = await import(`${SKILL}/examples/run-ledger.ts`)
const { record, reconcile, close } = runLedger(`${runDir}/ledger.jsonl`)
const term = await box.spawn("omo", { name: "relay-fix" })
record({ address: term.address, name: "relay-fix", pid: (await term.get()).pid, task: "T-7",
  attempt: 1, writes: ["branch fix/t-7"], result: `${runDir}/T-7.1.json`, dirs: [work], jobs: [] })
const states = await reconcile(dt)          // live, finished, gone, or replaced (another occupant)
const receipt = await close(dt, term.address)
```

- `close` ends the terminal only while it holds the recorded occupant (same name and `pid`); a
  replaced one is left in place and the receipt says `kept: another occupant`. It then stops the
  entry's jobs by name, removes its folders and reads back each one: `{ terminal, dirs: { <dir>:
  "gone" }, jobs: { <job>: [addresses] } }`.
- Record the launch from its response, even when the agent then fails to start, so it is
  still cleaned up. Rows are only appended; the file is the run's history as well as its state.
- A terminal or job name is 1 to 32 of `a-z 0-9 - _ .`, starting with a letter or digit, and not
  shaped like an id (`t7`). hc checks it only at launch, after you may have made folders for the
  job. Check it first with `checkTerminalName(name)` from `sdk.ts`; `record` does.

## Editing a remote file

Both clients edit with one call, `files.edit`:

```js
await box.files.edit(path, { oldText: "alpha", newText: "beta" })                    // exactly once
await box.files.edit(path, { oldText: "alpha", newText: "beta", replaceAll: true })  // every match
await box.files.edit(path, [{ oldText: "a", newText: "b" }, { oldText: "c", newText: "d" }])
```

Without `replaceAll`, an `oldText` that occurs twice is `usage` ("the old text is in the file 2
times") and the file is left as it was; a list applies all edits or none. The same call works on a
herdr-bunshin machine (`m.files.edit`).

## The old way, and the SDK call

| Old way | SDK |
|---|---|
| `hc exec --on build -- cmd`, `ssh build 'cmd'` | `box.exec("cmd")`, or `box.exec(["prog", "arg"])` with no shell |
| `ssh build 'bash -s' < script.sh` | `box.exec("sh -s -- args", { stdin })` |
| a loop of `ssh` over hosts | `dt.machines.fanout(selector, (box) => ...)`, then report `rejected` and `skipped` |
| `ssh build 'nproc; uptime; free; df -h; docker ps'` | `box.stats()` |
| `scp build:/path .` | `box.files.read(path)`, `m.files.readBytes(path)`; a folder: `tar -czf` via `box.exec`, then `readBytes` |
| `scp file build:/path` | `box.files.write(path, content)`; a folder: `write` one archive, then `tar -xzf` via `box.exec` |
| `nohup cmd &`, `hc run --on build -- cmd` | `startJob(box, name, cmd)` or `box.spawn(cmd, { name, labels })` |
| `until ...; do sleep 5; done` | `term.wait({ timeoutSeconds })`; past the cell budget, the `wait` program under a monitor |
| `hc send`, `hc read` | `term.send(text, { wait, key, expect })`, `term.read(lines)` |
| `until hc exec ...; do sleep 60; done` | `startJob` then `term.wait`, or `term.wait({ output })` on a marker |
| `pgrep -f job`, `pkill -f job` | `stopJob(dt, name)`, then the teardown receipt |
| `cmd \| tail -n 20` to find a status | one JSON line, or `waitForExit(term, { lines })` |
| `ssh build 'tail -n 20 app.log'` | `box.exec(["tail", "-n", "20", log])` |
| `wc -l app.log` now and later, to see if it grew | `box.exec(["wc", "-l", log])`, then `box.files.read(log, { startLine: K + 1 })` |
| `pgrep -f job`, `ps aux \| grep job` to see if it runs | `term.get()` (`state`, `pid`, `createdAtMs`) for your job; `processInfo(box, pid)` for a given pid |
| `ps -o etimes= -p PID` (Linux only) | `processInfo(box, pid).elapsedSeconds`, same on macOS |
| `ssh build 'cd repo && git status && git log -1'` per host | `checkouts(dt, selector, path)`: `{ head, branch, dirty, behind }` per machine |

## Two traps no recipe above covers

- On Debian and Ubuntu, `sh` is dash, and its `command -v a b c` checks only `a`. Test one tool per
  `command -v`.
- A monitor that prints the same line twice wakes you once: identical lines are deduplicated, so
  a second `READY` or `tick` is dropped. Put a timestamp or a counter in every line a watch
  prints (`printf 'TICK %s\n' "$(date -u +%H:%M:%SZ)"`).
