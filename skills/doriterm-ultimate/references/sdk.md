# The doriterm-ultimate SDK

Bun 1.4 runs the `.ts` sources directly, with nothing to install (the same calls also run as a
command line and an MCP server: "CLI and MCP server" below). In a Bun TypeScript script:

```js
const { connect, isKind } = await import(`${process.env.HOME}/.agents/skills/doriterm-ultimate/scripts/sdk.ts`)
const { connect: connectFleet } = await import(`${process.env.HOME}/.agents/skills/doriterm-ultimate/scripts/herdr-bunshin.ts`)
await using dt = connect()
await using bunshin = connectFleet()
```

Every call is JSON-RPC over a unix socket: hc on its core socket, the host on `host.sock` in its
state dir. Nothing starts `hc`, `doriface-host`, ssh or tar. The core socket is, in order: the
`socket` option, `$HC_SOCKET`, the `socket` key of `~/.config/herdr-core/config.toml`, then hc's
default for the session; a `session` option picks that session's own socket and skips the two
in the middle. `connect({ hc: { socket, session }, rpc, events, caller, home, hostStateDir,
skillStateDir })` makes a second client, for a test core, another home or another host state
dir. The undo journal is `journal.json` in `skillStateDir`, else in `$DORITERM_ULTIMATE_STATE`, else
in `~/.local/state/doriterm-ultimate`; `references/mesh.md` has the order for the host state dir.

Below, `box` is a machine handle (`await dt.machines.get(name)`), `term` a terminal handle
(`dt.terminal(address)`) and `m` a herdr-bunshin machine (`await bunshin.machines.get(name)`).
Both machine handles speak one dialect ("The box dialect" below): `exec`, `spawn` and `files.*`.

Beside this file in `references/`: the window calls are in `window.md`, browsers and ports in
`browser.md`, herdr-bunshin in `references/bunshin.md`, and remote GUI apps in `gui.md`.

## Resource lifetime

Both clients implement `Symbol.asyncDispose`: `await using` closes their event subscriptions
at scope exit, including return and exceptions. Explicit `close()` is also safe to repeat.
Closing a client leaves remote jobs, executors, terminals and durable results running or stored;
it ends its event sources and makes newly requested sources empty. Other RPC methods remain
usable. A borrowed terminal handle is never disposed automatically.

`dt.events()` and `bunshin.events()` support `await using` too. Disposing a fleet event source
ends all of its listeners and iterators; disposing one iterator leaves its siblings active.
Closing drops queued events and settles pending reads as done. An executor long poll already
sent may finish remotely; its reply is discarded and no next poll is started.

```js
await using events = dt.events({ childrenOf: process.env.HC_TERMINAL_ID })
for await (const event of events) {
  console.log(event)
  if (event.kind === "event") break
}
```

Use a fresh `connect()` for scoped ownership, never `await using` on the shared default export.
A client shared across eval cells is a `const dt = connect()` that the owning task closes in a
`finally` (`await dt.close()`; for a direct event iterator, await its `return()`). Scope exit means execution has ended, not that a background cell
returned its handle. Forced process termination cannot run JavaScript cleanup.

An injected `connect({ events })` factory receives `(filter, signal)`. Its producer must
release resources and unblock pending reads when that signal aborts, including generators
waiting for external input. Client close aborts the signal before awaiting iterator cleanup
and starts fleet shutdown independently. Cleanup failures are reported after all subscriptions
have been asked to close.

## Raw hc: `dt.hc`

`dt.hc` is generated from the core's own schema (`scripts/schema/hc.openrpc.json`; `dt.hc.coverage()` names its release):
one typed function per method, grouped as in the schema (`dt.hc.terminal.run`,
`dt.hc.machine.exec`, `dt.hc.doc.get`). A reply that does not fit the schema is kind `bug` (code
`bad_reply`). A
call that would type into, interrupt, relabel, kill or remove the person's own terminal, a
`doc.set` of the layout document that would move, rename or drop a tab showing one, and
`server.stop` or `server.restart` on a core that hosts one are refused with `protected` before
they reach the core. Params go by name: anything that is not an object
on the wire is a `usage` error, and so is a param the method's schema does not list (a typed
call checks the names the client was generated with; `callAny` sends them unchecked).

- `dt.hc.callAny(name, params)` calls any method by name and returns the reply unchecked, so a
  method a newer hc adds works before the client is regenerated.
- `dt.hc.supports(name)` and `dt.hc.methods()` ask the running core; `dt.hc.require(name)`
  throws `unsupported` when it lacks the method. `dt.hc.coverage()` returns `{ generatedFor,
  running, added, removed }`.
- After an hc upgrade, run `bun run gen:hc:refresh` in `scripts/`; `bun run verify` fails while
  the generated client is stale.

## Machines

`"local"` is this machine; the other names are the core's roster, mesh members included.

| Call | Result |
|---|---|
| `dt.machines.list()` | rows `{ name, host, state, version, local, why }`; `state` is `connected`, `connecting`, `needs_login` or `unreachable` |
| `dt.machines.get(name)` | a machine handle; an unknown name is `not_found` |
| `dt.machines.fanout(selector, fn, { timeoutSeconds })` | `{ fulfilled: [{ machine, value }], rejected: [{ machine, error }], skipped: [{ machine, reason }] }` |
| `dt.machines.add({ target \| via, name })`, `dt.machines.rename`, `dt.machines.remove`, `dt.machines.reconnect` | hc machines over plain ssh, with no host and no mesh; `remove` drops the registration, the machine itself stays |

A selector is `"all"`, `"remote"`, an array of names, or a predicate on the row. A machine that
is not connected is skipped; an unknown name, or a callback that throws, is rejected; with
`timeoutSeconds`, a callback still running at the limit is rejected with kind `timeout` (its work
may still be running). The three lists add up to what you asked for, so report the skipped ones.
`machine` is always the machine's name, and `skipped` is always there (empty when nothing was
skipped); a skipped machine's `reason` is its roster state (`connecting`, `needs_login`,
`unreachable`). herdr-bunshin's fanout returns this same shape.

- `box.exec(command, { cwd, env, stdin, timeoutSeconds })` runs a command to its end and returns
  `{ exitCode, signal, stdout, stderr, timedOut, truncated, elapsedMs }`. A string goes to the
  machine's shell; an array is argv and no shell reads it. A non-zero exit is a result, not an
  error. hc ends the command and everything it started after 60 s by default and 600 s at most.
  The command gets that core's environment, so test for a tool with `command -v` or call it by
  full path. A core runs at most 16 execs at once; past that, `exec`, `stats` and every call built
  on exec are `busy` (code `exec_slots_full`) while the machine still answers
  (`references/recipes.md`, "When a machine's exec slots are full").
- `box.stats()` returns `{ os, cores, load1, loadPerCore, memory: { totalBytes, availableBytes },
  disk: { totalBytes, availableBytes }, containers, bun, omo }`, the same keys on macOS and Linux;
  `containers`, `bun` and `omo` are undefined where the tool is absent. A probe that times out,
  is cut or lacks a number is `bad_reply` (kind `bug`). `references/recipes.md` has it across a fleet.
- `box.git.status(folder)` returns `{ branch, ahead, behind, root, files }`, each file `{ path, status,
  added, removed }` with status one of M A D R U ?; `box.git.diff(folder, { path })` the unified diff
  against HEAD; `box.git.worktrees.list(folder)` the worktrees, main first. A folder that is not a
  repository fails with `wrong_state`.
- The Changes panel's writes: `box.git.stage(folder, paths)`, `box.git.unstage(folder, paths)`,
  `box.git.discard(folder, paths)` (returns `{ saved }`, a ref keeping what was dropped: `git restore
  --source=<saved> -- <path>` brings it back), `box.git.commit(folder, { message, paths })` (returns
  `{ sha }`), `box.git.checkout(folder, branch, { create })`, `box.git.worktrees.add(folder, path, {
  branch, create })` and `box.git.worktrees.remove(folder, path, { force })`. Paths are relative to the
  work tree, never outside it; a branch starting with `-` or failing `git check-ref-format` is `usage`.
  Each goes to hc's own `git.*` method when the core has it (herdr-core#485), with this terminal as
  `caller`, so hc checks the person's grant for an agent's commit, checkout or worktree removal
  (`needs_grant`). On a core without it, stage, unstage, discard and `worktrees.add` run git through
  `machine.exec` with fixed flags, and commit, checkout and `worktrees.remove` fail with `unsupported`
  (`needs_hc`): only hc can check the grant, so a person does those from the Changes panel.
- `box.files.read(path, { startLine, endLine })` returns the text: the whole file, however many
  replies that takes, or the lines `startLine..endLine` (1-based, inclusive). A file whose line
  count changes while it is read in parts is `busy` (code `file_changed`; a rewrite that keeps
  the count is not seen: hc's reply carries nothing else to compare). `box.files.readBytes(path)`
  returns the bytes of the whole file, however large, read in ranges of one reply each; a file
  whose size changes while it is read is `busy` (code `file_changed`).
- `box.files.write(path, content)` replaces the file and creates missing parent folders; it
  returns `{ path, bytes }`.
- `box.files.edit(path, { oldText, newText, replaceAll })`, or an array of such edits: each
  `oldText` must occur exactly once in the file as it was, unless `replaceAll: true` changes
  every occurrence. All edits apply or none; a missing, repeated or empty `oldText` is `usage`
  and the file is left as it was.
- `box.files.list(path)` returns `[{ name, kind, bytes }]` (`kind` is `file`, `dir`, `link` or
  `other`), sorted by name; `box.files.delete(path, { recursive })` deletes a file, and a folder
  only with `recursive: true`. A missing path is `not_found`.
- `box.files.glob(pattern, { limit })` returns `{ pattern, matches, truncated }`: sorted paths, a
  `*` within one folder and `**` across folders, relative to the home for a relative pattern; a
  pattern ending in `/` matches folders only, each named with its slash.
  `box.files.grep(path, pattern, { limit })` searches a file or a folder for an extended regex and
  returns `{ path, matches: [{ path, byteOffset, snippet, utf8Lossy }], truncated }`; a bad pattern
  is `failed` and a missing path `not_found`. Both stop at `limit` (default and most 10000) and say
  `truncated`; they are the same code as herdr-bunshin's `m.files.glob` / `grep`.
- `box.spawn(command, { name, cwd, labels, env, keep, outliveParent, notify, removeOnExit })`
  starts a command that keeps running and returns its terminal handle at once; use it for anything
  that outlasts an `exec` call. With `keep`, a terminal lost to a crash or a shutdown comes back
  in place: through the program's own resume command when it reported one, else as a shell. It
  keeps running when the agent that started it ends (it only
  loses its owner): every SDK path that starts a terminal (`dt.run`, `box.spawn`,
  `dt.hc.terminal.run`, herdr-bunshin `m.spawn` and a long `m.exec`) sends hc
  `outlive_parent: true`, where hc alone would end it with its parent. Pass
  `outliveParent: false` (`outlive_parent: false` to `dt.hc`) only for a child that must end
  with you. `box.terminals({ all, labels })` lists that machine's terminals, live ones unless
  `all`; it is a call itself, not a namespace with a list in it.

## Terminals

`dt.terminals.list({ on, all, labels })`, `dt.terminals.get(address)`, `dt.terminal(address)` and
`dt.run(command, options)`, which takes the options of `box.spawn` plus `on`. `on` is a machine
name (`local` for this one) and the one option that picks a machine, here and in every workspace
call; a name the core does not know is `not_found` (code `machine_unknown`). A
row is `{ address, machine, name, state, status, labels, cwd, parent, program, title, turn,
exitCode, signal, signalName, pid, createdAtMs, finishedAtMs }`: `machine` is its name
on the roster (`local` for this machine), `pid` is the program's on its machine, and the two times
are ms since the epoch on that machine's clock. Every call that takes an address takes `local/t3`
for this machine's `t3`, as it takes `build/t3` for build's; `dt.hc` passes addresses to hc as given.

- Read: `term.get()`, `term.read(lines)`, `term.wait({ output, timeoutSeconds })`. `read` returns
  the screen's text with its blank rows trimmed, plus `lines` lines of history above it, not the
  last `lines` lines. `wait` answers `{ ended, reason, status, exitCode, signal, signalName }`;
  `reason: "timeout"` means it checked in before the program ended, so wait again in your next
  tool call: a wait holds the call, and messages to you arrive only when it ends. Loop waits only
  inside a program you run in the background (the worker below). A program a
  signal ended (an interrupt, a kill) has no `exitCode`: `signal` is its number (2 after
  `term.interrupt()`) and `signalName` its name (`SIGINT`) for the numbers every system shares
  (1, 2, 3, 6, 9, 14, 15); `reason` is still `"exit"`.
- Act: `term.send(text, { wait, force, ifStatus, timeoutSeconds, expect, key })`,
  `term.keys(...names)`, `term.interrupt()` and `term.label(labels)`. `send` answers
  `{ started, turn, wait, duplicate }`. `expect: { name, labels, pid }` is the occupant you
  recorded; any difference is `wrong_state` (code `occupant_mismatch`) and nothing is typed. hc
  keeps no agent session id, so the program's `pid` from the launch is what tells a relaunched
  occupant from the recorded one. `key` delivers once: the send leaves the label
  `dori.sent.<key>` on the terminal before it types, and a later send with that key answers
  `duplicate: true` and types nothing, also after a send whose reply was lost. A key is 1 to 64
  letters, digits, `.`, `_`, `:` or `-` (`<task>.<attempt>` works); it is refused on the
  person's own terminal, which is never relabelled. Two senders racing with one key are not
  stopped: the key stops repeats, not concurrent writers.
- End: `term.kill()` ends the running program and keeps its row; `term.remove()` drops the row of
  a terminal that has ended (the record goes, nothing is killed; on one that still runs it is
  `wrong_state` and sends nothing); `term.close()` does both: kills it if it still runs, then
  removes it.
- Each act and end call checks the terminal first and refuses the person's own (`protected`),
  finished or not.

### Output waits see future output, not the screen

`term.wait({ output: "READY" })` only considers output emitted **after the wait
starts**. It does not search text already visible through `term.read()`. Sending a
fast command and then starting an output wait can miss its marker and time out,
even when the marker is on screen. Start the wait before sending when waiting
for new output; this is not a cursor-based replay or an atomic send-and-wait.

For a finite sequence of scenarios, prefer one bounded worker program per
machine and wait for its exit. Exit state remains observable even if the worker
finishes before the wait starts:

```ts
const term = await box.spawn(["sh", "-c", "printf 'worker completed\\n'; exit 0"], {
  name: "qa-worker",
});
// Bound the whole wait: a hung worker must not block the cleanup forever.
const deadline = Date.now() + 15 * 60_000;
try {
  let outcome = await term.wait({ timeoutSeconds: 120 });
  while (outcome.reason === "timeout" && Date.now() < deadline)
    outcome = await term.wait({ timeoutSeconds: 120 });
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

A coordinator that uses this pattern also turns its own SIGINT/SIGTERM into this
interrupt-then-cleanup path, because a process killed by a signal it does not handle runs no
`finally`.

`dt.events({ terminal, childrenOf, labels })` is an async iterator over the core's event stream.
It yields `{ kind, value }`: first `snapshot`, then `event` for each change, `missed` when the
core says you fell behind (a fresh snapshot follows), and `notification` (with `method`) for
anything newer than this SDK. Stop it with `break` or `return()`; the socket closes at once.
When you read too slowly, the stream drops its backlog, yields one `missed` and continues from a
fresh `snapshot`. A subscription the core refuses rejects with the core's kind; an event that
arrives before the first snapshot, a second answer or an answer with no snapshot is `bad_reply`. A stream the core
ends, or one that stays silent (no snapshot in 60 s, or no line at all for 45 s), rejects with
kind `unreachable` (code `hc_stream_lost`): subscribe again and re-read the state.

## Agent tree

The Doriterm app's Agents list nests each agent under the one that started it, as hc records
(`parent`: the calling terminal by default, `box.spawn(command, { parent })` or `{ noParent: true }`
to choose). `dt.agents` reads the same tree by the same rules: live terminals once, depth first,
siblings in start order; a child whose parent ended, a self-parent or a cycle is a top-level row.

| Call | Does |
|---|---|
| `dt.agents.tree()` | every row: `terminal`, `kind` (the app's icon key: `claude`, `codex`, `omo`, ... or null), `status` (the program's own report as the app reads it: `working`, `blocked` (for `error` too), `done` or `idle`; a program that never reported one, a plain `sleep` as much as an agent at its prompt, reads `idle`, as in the app, so `kind` is what tells them apart), `urgency` (the most urgent of the row and its live descendants, a child's `done` counting as idle), `depth`, `parent`, `children`, `descendants`, `opener` (`person` for a terminal the Doriterm app opened, `agent` for one an agent or a program started), `protected` (`opener` is `person`); a `blocked` row also has `why` (`permission`, `question` or `auth`, when the program said) and `message`, its own words |
| `dt.agents.children(address, { deep })` | its direct sub-agents, or with `deep` the whole subtree |
| `dt.agents.stop(address)` | ends it and every sub-agent under it, deepest first; refused before anything ends when one is the person's own |
| `dt.agents.waiting({ on, days })` | every agent waiting on a person, on the machines `on` names (all by default): `{ rows, failed }`. A row is a live terminal whose program said `blocked` (`terminal`, `why`, `text`), or an omo session, live or parked, with an open question in its record (only omo writes such records, so these rows need omo on that machine; `omo.md`) (written in the last `days`, 14 by default): `thread`, `name`, `since` (when it asked), `requestId`, `questions` (`header`, `question`, `options`, `multiSelect`), `recordWrittenAt` (the record's last write) `holds` (the session's own holds from its latest lifecycle record, such as `unattended` or `goal_paused`: an answer waits behind them and is refused `held`) and `listed` (whether omo's thread list carries the session; undefined when the list could not be read, which also lands in `failed` as `threads_unlisted`); each with `machine`, `opener` (`person` or `agent`; a session counts as `person` when a terminal a person opened runs in its folder) and `protected`. A machine whose records could not be read is in `failed` (`machine`, `code`, `message`, and the error's `hint`, which on a machine without omo says why the call needs it; `omo.md`), never an empty list. **A request whose thread is not listed, or whose seat or lane has a newer session, is stale: do not answer it** |
| `dt.agents.answer(target, answer, { comment, asked })` | answers exactly one waiting request (a session through omo's thread SDK, which delivers once per request id; `omo.md`) (a row, a terminal address, a thread id or 8+ character prefix, or a request id) and reads back that it closed: `{ delivered, closed, message }`. `answer` is an option label, several labels, or free text (with several questions, `{ <header>: answer }`). A session gets the message its engine writes for a later answer, through `omo thread send` keyed by the request id, after a fresh read shows the request still open. Refused `not_open` (answered or left meanwhile; nothing sent), `unknown_target` (nothing waits there), `protected` (the person's own, without `asked`: their words, logged with the grants), `not_delivered` (the thread SDK's own refusal code), `held` (delivered, but the session holds it behind the person's hold, for example a paused goal on an unattended session; the request stays open until they release it: never resend), `not_closed` (delivered, but the request still reads open: read the session before anything else). **An answer wakes the session**: it starts a turn on that session's own brief, so a session that was replaced since it asked (an old seat or lane) acts again. Leave such a request unanswered: omo has no call that withdraws an open question without a turn (oh-my-openagent#16043) |

The app keeps which rows are folded in each browser, not in the core, so no SDK call reads or sets
it.

## Files pasted on another machine

When a person drops or pastes a file over 8 MB into a terminal and the file sits on another machine of their mesh,
Doriterm does not upload it. It types one reference instead (sisyphuslabs/doriterm#3224):

```
doriterm://file/<machine>/<absolute path>?core=<core id>&size=<bytes>&sha256=<hex>&mtime=<ms since the epoch>
```

The path segments are %-encoded where needed (`%20` for a space). `core` is the holding machine's permanent core id
and is what resolves; `<machine>` is its name for people. A reference resolves only on a core that lists that core id
in its own `machine.list`, that is, on a machine of the same mesh. It holds no secret and names no URL.

- `dt.files.parseRef(text)` returns the first reference in `text` as `{ machine, path, core, size, sha256, mtime }`,
  or `null` when there is none (quotes around it are fine).
- `dt.files.fetch(refOrText, { to })` returns `{ path, bytes, sha256 }` once the bytes on this machine match the
  reference's size and sha256. A file on another machine is read over hc in ranges, streamed to `to` (default: a folder
  per sha256 under the temp dir) through a `.part` file and renamed when it checks out. A file this core holds is
  checked where it is and its own path returned, unless `to` asks for a copy. A file already at `to` with the same
  bytes is not read again. Errors: `wrong_state` / `file_changed` (the file changed since it was pasted: ask for it
  again), `unreachable` / `machine_unreachable` (this core does not list that machine), `not_found`, `usage` /
  `bad_ref`.

```ts
const ref = dt.files.parseRef(prompt)
if (ref !== null) {
  const { path } = await dt.files.fetch(ref)    // read `path` like any local file
}
```

The CLI's `files fetch --ref <text> [--to path]` and `files parse-ref`, and the MCP tools `files_fetch` and
`files_parse_ref`, run the same calls.

## Host and mesh

- `dt.host.status()` returns `{ stateDir, running, relay }`: `running` is whether `host.sock`
  answered, `relay` the last state the host logged (`connected`, `connecting`, `reconnecting`,
  `stopped`, or undefined). The log is the app's or the setup skill's log file, else the
  `doriface-host` systemd user unit's journal that the Linux installer writes, read through the core.
- `dt.host.devices()` lists paired phones and browsers `{ id, name, pairedAt }`.
- `dt.mesh.status()` returns `{ meshId, self, sync, members, revoked, pending }`, each member
  `{ hostId, name, fingerprint, admittedBy, line, lineReason, lastSync, owed, self }`.
  `dt.mesh.member(nameOrHostId)` returns the one member a name resolves to.
- `dt.mesh.invite`, `dt.mesh.join`, `dt.mesh.enroll`, `dt.mesh.previewRevoke`, `dt.mesh.revoke`,
  `dt.mesh.rename`, `dt.mesh.previewLeave` and `dt.mesh.leave` are in `mesh.md`.

## Errors

Both SDKs throw one error class each (`DoritermError`, `BunshinError`) with `kind`, `code`,
`message`, `hint` and `retryable`. Branch on `kind`, one of the shared list below;
`isKind(error, kind)` narrows it. `code` is the precise name (`machine_unknown`, `hc_timeout`,
`edit_failed`, ...); `hasCode(error, code)` tests it when the origin matters.

| `kind` | Next action |
|---|---|
| `usage` | fix the call; the hint says how |
| `not_found` | the name or path does not exist |
| `name_taken` | pick another name |
| `not_ours` | it exists but this SDK did not create it; leave it alone |
| `protected` | a person opened it; do not touch it |
| `auth` | a credential is missing or refused |
| `quota` | a limit; reuse something or wait |
| `busy` | another operation is running; wait and retry (`exec_slots_full`: use a call that takes no exec slot meanwhile) |
| `wrong_state` | change the state first; the hint names the call |
| `timeout` | it did not finish in time; the work may still be running |
| `unreachable` | the machine, core or host did not answer; nothing was changed |
| `outcome_unknown` | the request may have happened; read state before repeating |
| `unsupported` | this handle cannot do it; the hint lists what it can |
| `too_large` | split the input or use the artifact path |
| `failed` | the other side refused; `code` and `message` say why |
| `bug` | an SDK invariant broke (a reply of the wrong shape, a corrupt state file); report it |

Every error has a non-empty `hint` naming what to call or check next; a core error that gave
none carries its kind's next step from this table. `unreachable`, `timeout` and `busy` are `retryable`. An options object with a key the call
does not take is `usage`, and the hint names the right key.

## The box dialect

`box` (Doriterm) and `m` (herdr-bunshin) share one dialect: `exec(command, { cwd, env, stdin,
timeoutSeconds })`, `spawn(command)`, and every file call under `files`. A frequent wrong guess
(`box.run`, `box.readFile`, `box.fs`, `box.rm`, `box.files.remove`, an option `timeout`,
`workdir`, `input` or `background`, ...) throws `usage` naming the call to make; a lifecycle
call (`destroy`, `suspend`, ...) is `unsupported`, since a machine has none. A remote path that starts with
`~` is refused as `usage` (code `tilde_path`) before anything is read or written: no shell
expands it, and a relative path already starts in the far home.

## CLI and MCP server

`scripts/cli.ts` is built from one definition (`scripts/surface/`), so the command line, the MCP
tools and the SDK cannot drift apart. Every hc method in `schema/hc.openrpc.json` is a command
(`hc terminal list`) and a tool (`hc_terminal_list`) whose input is the method's params; the
streams (`terminal.attach`, `events.subscribe`), `server.stop`, `server.restart`, `hello` and
`rpc.discover` are left out. Beside them sit the calls where the SDK adds logic: `machines list`,
`machines exec` and `machines stats` (fan-outs in the shape of `dt.machines.fanout`, each value
under `value` and each error as its message), every
`workspace` call with `dryRun` and undo, the `panes`, `sessions` and per-kind pane calls, `host status`, `host devices`, `mesh status` and
`mesh member`. Mesh calls that cannot be taken back, or that hand out a join link, stay SDK-only.
The guard runs under all of it: the person's terminals are `protected` here too.

- Command line: `bun cli.ts <group> <command> --flag value`. Commands are kebab-case like their
  flags (`workspace ensure-space --dry-run`; its MCP tool stays `workspace_ensureSpace`), and a
  camelCase command is refused with a hint naming the kebab form. A list flag repeats
  (`--tabs a --tabs b`), `--json '{...}'` or `--input file` (`-` for stdin) gives the whole input,
  `--help` works at every level and names each command's MCP tool. The result prints as JSON;
  a failure prints `error: <kind>: <message>` and a hint on stderr and exits 1 (2 for a usage
  error).
- MCP over stdio: `bun cli.ts mcp`. A client config:
  `{ "command": "bun", "args": ["<home>/.agents/skills/doriterm-ultimate/scripts/cli.ts", "mcp"] }`.
- MCP over HTTP: `bun cli.ts mcp --http --token-env NAME [--port 0] [--path /mcp]` prints its URL
  on stderr and serves until SIGINT or SIGTERM. It serves loopback only, and every request must
  carry `Authorization: Bearer <$NAME>` (`--token-env` is required); a foreign `Origin` is refused.
- `--read-only` serves only tools that change nothing; `--only` and `--exclude` take comma-separated
  tool-name patterns with `*` (`--only 'hc_terminal_*,workspace_*'`).
- It speaks MCP 2026-07-28 (stateless: `server/discover`, `_meta` on every request, the HTTP
  `Mcp-Method`/`Mcp-Name` headers checked) and the `initialize`-based revisions back to 2024-11-05,
  so older clients connect too. Tool results carry the JSON as text and, for objects, as
  `structuredContent`; an SDK error is a tool result with `isError` and the error's kind and hint.

The SDK itself still never listens or starts a process; only `cli.ts` does, when asked.

## Changing the scripts

```sh
cd ~/.agents/skills/doriterm-ultimate/scripts && bun install && bun run verify
```

The CLI and MCP layer is vendored from agent-skills `skill-creator/surface` into
`scripts/vendor/surface`: change it there and copy it again with that folder's `vendor.ts`, never
in place. `verify` checks, in order: the generated hc client against the schema, the vendored
copy against its `SOURCE.json`, types, lint (which bans
starting a process or listening in the SDK, and type assertions), format, the 250-line limit, that
these documents name only calls that exist, and the tests. The test step fails when a run leaves
a file, a socket or a process behind.
