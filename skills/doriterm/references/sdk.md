# The Doriterm SDK

Bun 1.5 runs the `.ts` sources directly: nothing to install. Same calls as CLI and MCP server (below).

```js
const { connect, isKind } = await import(`${process.env.HOME}/.agents/skills/doriterm/scripts/sdk.ts`);
const { connect: connectFleet } = await import(`${process.env.HOME}/.agents/skills/doriterm/scripts/herdr-bunshin.ts`);
await using dt = connect();
await using bunshin = connectFleet();
```

Transport: JSON-RPC over unix sockets (hc: core socket; host: `host.sock` in its state dir). Starts NO `hc`, `doriface-host`, ssh or tar.

- Core socket order: `socket` option, `$HC_SOCKET`, `socket` key in `~/.config/herdr-core/config.toml`, hc's session default. `session` option: that session's own socket, skipping the middle two.
- Second client (test core, other home, other host state dir): `connect({ hc: { socket, session }, rpc, events, caller, home, hostStateDir, skillStateDir })`.
- Undo journal `journal.json`: in `skillStateDir`, else `$DORITERM_SKILL_STATE`, else `~/.local/state/doriterm`. Host state dir order: `mesh.md`.
- Names: `box` = `await dt.machines.get(name)`; `term` = `dt.terminal(address)`; `m` = `await bunshin.machines.get(name)` (herdr-bunshin). `box` and `m` share one dialect: `exec`, `spawn`, `files.*`.
- Other files: `window.md`, `browser.md` (browsers, ports), `references/bunshin.md`, `gui.md` (remote GUI apps).

## Resource lifetime

- Both clients have `Symbol.asyncDispose`: `await using` closes event subscriptions at scope exit (return, throw). `close()` is repeatable.
- Close ends ONLY event sources (later ones: empty). Remote jobs, executors, terminals, durable results stay; other RPC still works. Borrowed terminal handles are never auto-disposed.
- `dt.events()`, `bunshin.events()` take `await using` too: `await using events = dt.events({ childrenOf: process.env.HC_TERMINAL_ID })`, then `for await (const event of events)`. Disposing a fleet source ends all its listeners and iterators; disposing one iterator leaves siblings. Close drops queued events, settles pending reads as done. Close also ends the executor poll a fleet source holds; one client's sources share one poll per machine.
- Scoped ownership: fresh `connect()`; NEVER `await using` the shared default export. Client shared across eval cells: `const dt = connect()`, owner closes in `finally` (`await dt.close()`; direct event iterator: await `return()`). Scope exit = execution ended, not "background cell returned its handle". Forced kill: no JS cleanup.
- Injected `connect({ events })` factory gets `(filter, signal)`. On abort the producer MUST release resources and unblock pending reads (generators waiting on external input too). Close aborts the signal before awaiting iterator cleanup, starts fleet shutdown independently, reports cleanup failures after all subscriptions were asked to close.

## Low-level escape hatch: `dt.hc`

Prefer typed handles. For a newer core method: `dt.hc`, generated from the running core schema: `dt.hc.supports(name)`, `dt.hc.require(name)`, `dt.hc.methods()`, `dt.hc.callAny(name, params)`, `dt.hc.coverage()`. Object-shaped calls; replies untrusted. Protected person-owned terminals and cores: refused before dispatch.

## Machines

`"local"` = this machine; other names = the core's roster, mesh members included.

| Call | Result |
|---|---|
| `dt.machines.list()` | rows `{ name, host, state, version, local, why }`; `state`: `connected`, `connecting`, `needs_login`, `unreachable` |
| `dt.machines.get(name)` | machine handle; unknown: `not_found` |
| `dt.machines.fanout(selector, fn, { timeoutSeconds })` | `{ fulfilled: [{ machine, value }], rejected: [{ machine, error }], skipped: [{ machine, reason }] }` |
| `dt.machines.add({ target \| via, name })`, `dt.machines.rename`, `dt.machines.remove`, `dt.machines.reconnect` | hc machines over plain ssh: no host, no mesh. `remove` drops the registration only |

Fanout:

- Selector: `"all"`, `"remote"`, names array, or row predicate.
- Not connected: skipped, `reason` = roster state (`connecting`, `needs_login`, `unreachable`). Unknown name or throwing callback: rejected. Callback past `timeoutSeconds`: rejected, kind `timeout`; its work may still run.
- The three lists sum to what you asked: **report the skipped ones**. `machine` = name, always; `skipped` always present (maybe empty). herdr-bunshin's fanout: same shape.

`box`:

- `box.exec(command, { cwd, env, stdin, timeoutSeconds, signal })` runs to the end → `{ exitCode, signal, stdout, stderr, timedOut, truncated, elapsedMs }`. Aborting `signal` (a Doriterm machine's only) ends the command. What it left in the background (`nohup ... &`) ends with it: use `box.spawn`.
  - String = machine's shell. Array = argv, no shell.
  - Non-zero exit = result, not error.
  - hc ends the command and everything it started after 60 s (default), 600 s max. Output cap 8 MiB (`truncated: true`).
  - Runs in that core's environment: probe tools with `command -v` or use full paths.
  - Max 16 execs at once per core; beyond: `exec`, `stats` and every exec-built call are `busy` (code `exec_slots_full`), machine still answers.
- `box.stats()` → `{ os, cores, load1, loadPerCore, memory: { totalBytes, availableBytes }, disk: { totalBytes, availableBytes }, containers, bun, omo }`. Same keys on macOS and Linux; `containers`, `bun`, `omo` undefined where the tool is absent. Probe timed out, cut or missing a number: `bad_reply` (kind `bug`). Fleet-wide: `recipes.md`.
- Git reads (not a repository: `wrong_state`):
  - `box.git.status(folder)` → `{ branch, ahead, behind, root, files }`; file `{ path, status, added, removed }`, status M A D R U ?.
  - `box.git.diff(folder, { path })` → unified diff against HEAD; `path` as `status` gives it.
  - `box.git.worktrees.list(folder)` → worktrees, main first.
- Git writes (the Changes panel's): `box.git.stage(folder, paths)`, `box.git.unstage(folder, paths)`, `box.git.discard(folder, paths)` → `{ saved }` (ref keeping what was dropped; `git restore --source=<saved> -- <path>` restores; it stays in the repository, a discarded secret too: `git for-each-ref refs/doriterm/discarded` lists them, `git update-ref -d <saved>` drops one, and git deletes its content at a later clean-up. `git gc --prune=now` does it at once, ONLY when the person asks for it: it also deletes every dropped stash and lost commit of theirs for good), `box.git.commit(folder, { message, paths })` → `{ sha }`, `box.git.checkout(folder, branch, { create })`, `box.git.worktrees.add(folder, path, { branch, create })`, `box.git.worktrees.remove(folder, path, { force })`.
  - Paths: relative to the work tree, never outside. Branch starting with `-` or failing `git check-ref-format`: `usage`.
  - Core with hc's `git.*` (herdr-core#485): writes go there with this terminal as `caller`; hc checks the person's grant for an agent's commit, checkout, worktree removal (`needs_grant`).
  - Core without: stage, unstage, discard, `worktrees.add` run git via `machine.exec` with fixed flags. Commit, checkout, `worktrees.remove`: `unsupported` (`needs_hc`), since only hc can check the grant; a person does those from the Changes panel.
- Files:
  - `box.files.read(path, { startLine, endLine })` → text: whole file (any number of replies) or lines `startLine..endLine` (1-based, inclusive). Not UTF-8: `usage` / `not_text`; use `readBytes`. Line count changed mid-read: `busy` (code `file_changed`). A rewrite keeping the count goes unseen (hc's reply has nothing else to compare).
  - `box.files.readBytes(path)` → whole file's bytes, any size, one reply per range. Changed mid-read: `busy` (`file_changed`).
  - `box.files.write(path, content)` → `{ path, bytes }`. Replaces the file, creates missing parents.
  - `box.files.edit(path, { oldText, newText, replaceAll })`, or an array of edits. Each `oldText` must occur exactly once in the original file, unless `replaceAll: true`. All apply or none. Missing, repeated or empty `oldText`: `usage`, file untouched.
  - `box.files.list(path)` → `[{ name, kind, bytes }]` by name; `kind`: `file`, `dir`, `link`, `other`.
  - `box.files.delete(path, { recursive })`: folder ONLY with `recursive: true`. Missing path: `not_found`.
  - `box.files.glob(pattern, { limit })` → `{ pattern, matches, truncated }`, sorted. `*` within a folder, `**` across. Relative pattern: from the home. Trailing `/`: folders only, each named with its slash.
  - `box.files.grep(path, pattern, { limit })` → `{ path, matches: [{ path, byteOffset, snippet, utf8Lossy }], truncated, skipped? }`; `skipped`: what it could not read. File or folder, extended regex. Bad pattern: `failed`; missing path: `not_found`.
  - `glob`, `grep` stop at `limit` (default 10000), set `truncated`. Same code as herdr-bunshin's `m.files.glob` / `grep`.
- `box.spawn(command, { name, cwd, labels, env, keep, outliveParent, notify, removeOnExit })` starts a long-running command, returns its terminal handle at once. Use for anything outlasting an `exec`. `removeOnExit`: its row goes when its program ends, `term.kill()` included.
  - `keep`: terminal lost to a crash or shutdown comes back in place, via the program's own resume command if it reported one, else as a shell.
  - Outlives the agent that started it (only loses its owner): every SDK start path (`dt.run`, `box.spawn`, `dt.hc.terminal.run`, herdr-bunshin `m.spawn`, a long `m.exec`) sends hc `outlive_parent: true`; hc alone would end it with its parent. `outliveParent: false` (`outlive_parent: false` to `dt.hc`) ONLY for a child that must end with you.
- `box.terminals({ all, labels })` = `box.terminals.list({ all, labels })`: that machine's terminals, live only unless `all`. `box.terminals.get(id)`: one.

## Terminals

`dt.terminals.list({ on, all, labels })`, `dt.terminals.get(address)`, `dt.terminal(address)`, `dt.run(command, options)` (`box.spawn` options plus `on`).

- `on`: machine name (`local` = this one); the ONE option that picks a machine, here and in every workspace call. Unknown: `not_found` (code `machine_unknown`).
- Row: `{ address, machine, name, state, status, labels, cwd, parent, program, title, turn, exitCode, signal, signalName, pid, createdAtMs, finishedAtMs }`. `machine` = roster name (`local` for this one). `pid` = the program's, on its machine. Times: epoch ms on that machine's clock.
- Addresses: `local/t3` = this machine's `t3`, like `build/t3` for build's. `dt.hc` passes addresses to hc as given.
- Read: `term.get()`, `term.read(lines)`, `term.wait({ output, timeoutSeconds })`.
  - `read` → screen text, blank rows trimmed, PLUS `lines` lines of history above. NOT the last `lines` lines.
  - `wait` → `{ ended, reason, status, exitCode, signal, signalName }`. `reason: "timeout"` (a check-in) or `"message"` (someone wrote to you) = the program goes on: wait again in your NEXT tool call. Others: `exit`, `status` (it stopped working or is blocked), `output`, `not_started`. Loop waits only inside a background program (the worker below).
  - Signal-ended (interrupt, kill): no `exitCode`; `signal` = number (2 after `term.interrupt()`), `signalName` = name (`SIGINT`) for the shared numbers (1, 2, 3, 6, 9, 14, 15); `reason` still `"exit"`.
- Act: `term.send(text, { wait, force, ifStatus, timeoutSeconds, expect, key })`, `term.keys(...names)` (`"down", "enter"` — variadic key names, never an array or ANSI escape), `term.interrupt()`, `term.label(labels)`.
  - `send` → `{ started, turn, wait, duplicate }`.
  - `expect: { name, labels, pid }` = the occupant you recorded. Any difference: `wrong_state` (code `occupant_mismatch`), nothing typed. hc keeps no agent session id: the launch `pid` tells a relaunched occupant from the recorded one.
  - `key` = deliver once. A claim label `dori.sent.<key>/<id>` lands BEFORE typing; a repeat or racing send → `duplicate: true`, nothing typed, even after a lost reply. `duplicate` = key taken, NOT proof of delivery (its sender may have been refused or died first): `term.read()`, and if the text is missing send under a new key. hc refused the send (`blocked`, `status_mismatch`, `finished`, `still_starting`): key free again. `still_starting` (`busy`): the program's first output has not settled in 5 s; wait for its ready line, then send again. 1 to 64 letters, digits, `.`, `_`, `:`, `-` (`<task>.<attempt>` works). Refused on the person's own terminal (never relabelled).
- End: `term.kill()` ends the program, keeps the row. `term.remove()` drops an ended terminal's row (kills nothing; on a running one: `wrong_state`, nothing sent). `term.close()` = kill if running, then remove. Neither ends a child that left the terminal's session (`setsid`, a daemon): stop it by its pid.
- Every act and end call checks first and refuses the person's own (`protected`), finished or not.

### Output waits see FUTURE output, not the screen

`term.wait({ output: "READY" })` matches only output emitted **after the wait starts**, never text already visible to `term.read()`. Send a fast command, then wait: it can time out with the marker on screen. **Start the wait BEFORE sending.** No cursor replay, no atomic send-and-wait.

Finite scenario sequence: one bounded worker program per machine, wait for its exit. Exit state stays observable even if the worker finishes before the wait starts.

```ts
const term = await box.spawn(["sh", "-c", "printf 'worker completed\\n'; exit 0"], {
  name: "qa-worker",
});
// Bound the whole wait: a hung worker must not block the cleanup forever.
const deadline = Date.now() + 15 * 60_000;
try {
  let outcome = await term.wait({ timeoutSeconds: 120 });
  while (["timeout", "message"].includes(outcome.reason) && Date.now() < deadline) outcome = await term.wait({ timeoutSeconds: 120 });
  if (!outcome.ended) {
    await term.interrupt(); // a worker that handles SIGINT can stop its own children
    await term.wait({ timeoutSeconds: 30 });
  }
  const row = await term.get();
  if (row.state !== "finished" || row.exitCode !== 0) {
    throw new Error(`worker failed: ${await term.read(30)}`);
  }
} finally {
  await term.close();
}
```

A coordinator using this pattern also routes its own SIGINT/SIGTERM into this interrupt-then-cleanup path: a process killed by an unhandled signal runs no `finally`.

### Events

`dt.events({ terminal, childrenOf, labels })`: async iterator over the core's event stream. The first `next()` subscribes; nothing before it is delivered.

- Yields `{ kind, value }`: `snapshot` first, then `event` per change, `missed` when you fell behind (events were dropped by the core or by a slow reader; `value.reason` says which; a fresh `snapshot` follows), `notification` (with `method`) for anything newer than this SDK.
- Stop: `break` or `return()`; the socket closes at once.
- Refused subscription: rejects with the core's kind. `bad_reply`: event before the first snapshot, a second answer, or an answer with no snapshot.
- Stream ended by the core, or silent (no snapshot in 60 s, no line for 45 s): rejects `unreachable` (code `hc_stream_lost`). Resubscribe and re-read state.

## Agent tree

The app's Agents list nests each agent under its starter, as hc records. `parent` defaults to the calling terminal; choose with `box.spawn(command, { parent })` or `{ noParent: true }`. `dt.agents` reads the same tree, same rules: live terminals once, depth first, siblings in start order. Top-level: a child whose parent ended, a self-parent, a cycle.

- `dt.agents.tree()` → rows:
  - `terminal`, `depth`, `parent`, `children`, `descendants`.
  - `kind`: the app's icon key (`claude`, `codex`, `omo`, ...) or null.
  - `status`: the program's own report as the app reads it: `working`, `blocked` (also for `error`), `done`, `idle`. A tool or sub-agent it reports on raises it to `blocked`, or from `idle` to `working`. Never reported: `unknown` for an agent (`kind`), `idle` for anything else (a plain `sleep`).
  - `urgency`: most urgent of the row and its live descendants; a child's `done` counts as idle.
  - `opener`: `person` (the Doriterm app opened it) or `agent` (an agent or program started it). `protected` = `opener` is `person`.
  - `blocked` rows add `why` (`permission`, `question`, `auth`, when the program said) and `message`, its own words.
- `dt.agents.children(address, { deep })` → direct sub-agents; `deep`: whole subtree.
- `dt.agents.stop(address)` ends it and every sub-agent, a depth at a time, deepest first. Refused before anything ends if one is the person's own.
- `dt.agents.waiting({ on, days })` → `{ rows, failed }`: every agent waiting on a person, on the machines `on` names (default all).
  - Terminal row (live terminal whose program said `blocked`): `terminal`, `why`, `text`.
  - Session row (omo session, live or parked, with an open question in its record written in the last `days`, default 14): `thread`, `name`, `since` (when it asked), `requestId`, `questions` (`header`, `question`, `options`, `multiSelect`), `recordWrittenAt` (record's last write), `holds`, `listed`. Only omo writes such records: these rows need omo on that machine (`omo.md`).
  - `holds`: the session's own holds from its latest lifecycle record (`unattended`, `goal_paused`, ...). An answer waits behind them, refused `held`.
  - `listed`: whether omo's thread list carries the session. Undefined when the list was unreadable, which also lands in `failed` as `threads_unlisted`.
  - Every row: `machine`, `opener` (`person` or `agent`; a session counts as `person` when a person-opened terminal runs in its folder), `protected`.
  - `failed`: machines whose records were unreadable (`machine`, `code`, `message`, `hint`), never an empty list. Without omo, `hint` says why the call needs it (`omo.md`).
  - **STALE = thread not listed, or its seat or lane has a newer session. DO NOT ANSWER A STALE REQUEST.**
- `dt.agents.answer(target, answer, { comment, asked })` answers exactly ONE waiting request and reads back that it closed → `{ delivered, closed, message }`.
  - `target`: a row, terminal address, thread id or 8+ character prefix, or request id.
  - `answer`: option label, several labels, or free text; several questions: `{ <header>: answer }`.
  - Sessions go through omo's thread SDK, once per request id (`omo.md`): after a fresh read shows the request still open, the session gets the message its engine writes for a later answer, via `omo thread send` keyed by the request id.
  - Refusals: `not_open` (answered, left or asking something else by now; nothing sent), `unknown_target` (nothing waits there), `protected` (the person's own without `asked`: their words, logged with the grants), `not_delivered` (the thread SDK's own refusal code), `held` (delivered but behind the person's hold, e.g. a paused goal on an unattended session; open until they release it: NEVER resend), `not_closed` (delivered but still reads open: read the session before anything else).
  - **An answer WAKES the session**: a turn starts on that session's own brief, so a session replaced since it asked (old seat or lane) acts again. Leave such a request unanswered: omo has no call that withdraws an open question without a turn (oh-my-openagent#16043).

Folded rows live per browser in the app, not the core: no SDK call reads or sets them.

## Files pasted on another machine

A file over 8 MB dropped or pasted into a terminal, sitting on another machine of the person's mesh, is NOT uploaded. Doriterm types one reference (sisyphuslabs/doriterm#3224):

```
doriterm://file/<machine>/<absolute path>?core=<core id>&size=<bytes>&sha256=<hex>&mtime=<ms since the epoch>
```

Path segments %-encoded where needed (`%20` = space). `core` (the holder's permanent core id) is what resolves; `<machine>` is its name for people. Resolves ONLY on a core listing that core id in its own `machine.list`: same mesh. No secret, no URL.

- `dt.files.parseRef(text)` → first reference in `text` as `{ machine, path, core, size, sha256, mtime }`, or `null`. Quotes around it are fine.
- `dt.files.fetch(refOrText, { to })` → `{ path, bytes, sha256 }` once local bytes match the reference's size and sha256.
  - Remote file: read over hc in ranges, streamed to `to` (default: a folder per sha256 under the temp dir) through a `.part` file, renamed when it checks out.
  - File this core holds: checked in place, own path returned, unless `to` asks for a copy. Same bytes already at `to`: not re-read.
  - Errors: `wrong_state` / `file_changed` (changed since pasted: ask again), `unreachable` / `machine_unreachable` (this core does not list that machine), `not_found`, `usage` / `bad_ref`.

```ts
const ref = dt.files.parseRef(prompt);
if (ref !== null) {
  const { path } = await dt.files.fetch(ref); // read `path` like any local file
}
```

CLI: `files fetch --ref <text> [--to path]`, `files parse-ref`. MCP: `files_fetch`, `files_parse_ref`.

## Host and mesh

- `dt.host.status()` → `{ stateDir, running, answered, relay }`. `running` = `host.sock` took the request; `answered` false on a running host: it is stuck (known after 30 s) or was just stopping. `relay` = last state the host logged: `connected`, `connecting`, `reconnecting`, `stopped`, or undefined. Log source: on macOS the newest host log in `~/Library/Logs/`; on Linux the file the `doriface-host` systemd user unit names (setup skill), else that unit's journal (installer), read through the core.
- `dt.host.devices()` → paired phones and browsers `{ id, name, pairedAt }`.
- `dt.mesh.status()` → `{ meshId, self, sync, members, revoked, pending }`; member `{ hostId, name, fingerprint, admittedBy, line, lineReason, lastSync, owed, self }`. `dt.mesh.member(nameOrHostId)` → the one member a name resolves to.
- In `mesh.md`: `dt.mesh.invite`, `dt.mesh.join`, `dt.mesh.enroll`, `dt.mesh.previewRevoke`, `dt.mesh.revoke`, `dt.mesh.rename`, `dt.mesh.previewLeave`, `dt.mesh.leave`.

## Errors

Each SDK throws one class (`DoritermError`, `BunshinError`): `kind`, `code`, `message`, `hint`, `retryable`. Branch on `kind`; `isKind(error, kind)` narrows. `code` = precise name (`machine_unknown`, `hc_timeout`, `edit_failed`, ...); `hasCode(error, code)` tests it when the origin matters.

| `kind` | Next action |
|---|---|
| `usage` | fix the call; the hint says how |
| `not_found` | the name or path does not exist |
| `name_taken` | pick another name |
| `not_ours` | exists, but this SDK did not create it: leave it alone |
| `protected` | a person opened it: do not touch |
| `auth` | credential missing or refused |
| `quota` | a limit: reuse something or wait |
| `busy` | another operation is running: wait and retry (`exec_slots_full`: meanwhile use a call that takes no exec slot) |
| `wrong_state` | change the state first; the hint names the call |
| `timeout` | not finished in time; the work may still be running |
| `unreachable` | machine, core or host did not answer; nothing changed |
| `outcome_unknown` | the request may have happened: read state before repeating |
| `unsupported` | this handle cannot do it; the hint lists what it can |
| `too_large` | split the input or use the artifact path |
| `failed` | the other side refused; `code` and `message` say why |
| `bug` | SDK invariant broke (wrong-shape reply, corrupt state file): report it |

Every error has a non-empty `hint` naming what to call or check next; a core error without one gets its kind's next step from this table. `retryable`: `unreachable`, `timeout`, `busy`. Options key the call does not take: `usage`, hint names the right key.

## The box dialect

`box` (Doriterm) and `m` (herdr-bunshin) share: `exec(command, { cwd, env, stdin, timeoutSeconds })`, `spawn(command)`, every file call under `files`.

- Frequent wrong guess (`box.run`, `box.readFile`, `box.fs`, `box.rm`, `box.files.remove`, option `timeout`, `workdir`, `input`, `background`, ...): `usage`, naming the right call.
- Lifecycle call (`destroy`, `suspend`, ...): `unsupported`; a machine has none.
- Remote path starting with `~`: `usage` (code `tilde_path`) before anything is read or written. No shell expands it, and a relative path already starts in the far home.

## CLI and MCP server

`scripts/cli.ts` is built from one definition (`scripts/surface/`): command line, MCP tools and SDK cannot drift apart. The SDK itself never listens or starts a process; only `cli.ts` does, when asked.

- hc methods: every method in `schema/hc.openrpc.json` is a command (`hc terminal list`) and a tool (`hc_terminal_list`) taking the method's params. Left out: the streams (terminal.attach, events.subscribe), `server.stop`, `server.restart`, `hello`, `rpc.discover`.
- SDK-logic calls: `machines list`, `machines exec`, `machines stats` (fan-outs shaped like `dt.machines.fanout`, each value under `value`, each error as its message); every `workspace` call with `dryRun` and undo, but not `workspace.open`; `panes`, `sessions` and per-kind pane calls; `host status`, `host devices`; `mesh status`, `mesh member`, `mesh invite` (writes a join link to a private file and names it), `mesh join` (also as `join`).
- **No approval step stands before the join-link tools.** To serve without them: `--exclude 'mesh_invite,mesh_join,join'`.
- SDK-only: mesh calls that cannot be taken back (`revoke`, `leave`).
- The guard runs under all of it: the person's terminals are `protected` here too.
- Command line: `bun cli.ts <group> <command> --flag value`.
  - Commands and flags are kebab-case (`workspace ensure-space --dry-run`; its MCP tool stays `workspace_ensureSpace`). A camelCase command is refused with a hint naming the kebab form.
  - List flag repeats (`--tabs a --tabs b`). Whole input: `--json '{...}'` or `--input file` (`-` = stdin), except where a command has its own `--input` (`hc machine exec`: base64 stdin). `--help` works at every level and names each command's MCP tool.
  - Result prints as JSON. Failure: `error: <kind>: <message>` plus a hint on stderr, exit 1 (2 for a usage error). Whole result printed, but exit 1: `machines exec` when a machine was rejected or skipped or the command failed, `sessions restore` when a session was not restored.
- MCP stdio: `bun cli.ts mcp`. Client config: `{ "command": "bun", "args": ["<home>/.agents/skills/doriterm/scripts/cli.ts", "mcp"] }`. Cancelling a call sends no reply; `machines_exec` and every `hc_*` call hang up on hc, which ends an exec, and other tools run to their end. Closing stdin cancels nothing.
- MCP HTTP: `bun cli.ts mcp --http --token-env NAME [--port 0] [--path /mcp]` prints its URL on stderr, serves until SIGINT or SIGTERM. Loopback only. Every request needs `Authorization: Bearer <$NAME>` (`--token-env` is required). Foreign `Origin`: refused.
- `--read-only`: only tools that change nothing. `--only`, `--exclude`: comma-separated tool-name patterns with `*` (`--only 'hc_terminal_*,workspace_*'`).
- Protocol: MCP 2026-07-28 (stateless: `server/discover`, `_meta` on every request, HTTP `Mcp-Method`/`Mcp-Name` headers checked) plus the `initialize`-based revisions back to 2024-11-05, so older clients connect. Tool results carry the JSON as text and, for objects, as `structuredContent`. An SDK error is a tool result with `isError` and the error's kind and hint.

## Changing the scripts

```sh
cd ~/.agents/skills/doriterm/scripts && bun install && bun run verify
```

The CLI and MCP layer is vendored from agent-skills `skill-creator/surface` into `scripts/vendor/surface`: change it there, re-copy with that folder's `vendor.ts`, NEVER edit in place. `verify` checks, in order: generated hc client against the schema, vendored copy against its `SOURCE.json`, types, lint (bans starting a process or listening in the SDK, and type assertions), format, the 250-line limit, that these documents name only calls that exist, the tests. The test step fails when a run leaves a file, a socket or a process behind.
