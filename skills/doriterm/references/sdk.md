# The Doriterm SDK

Bun 1.5 runs the `.ts` sources directly: nothing to install. Same calls as CLI and MCP server (below).

```js
const { connect, isKind } = await import(`${process.env.HOME}/.agents/skills/doriterm/scripts/sdk.ts`);
const { connect: connectFleet } = await import(`${process.env.HOME}/.agents/skills/doriterm/scripts/herdr-bunshin.ts`);
await using dt = connect();
await using bunshin = connectFleet();
```

Transport: JSON-RPC over unix sockets (hc: core socket; host: `host.sock` in its state dir). Starts NO `hc`, `doriface-host`, ssh or tar.

- Runs on macOS and Linux. A Windows computer is reached only as a machine of the mesh, from one of those (sisyphuslabs/doriterm#5534).
- Core socket order: `socket` option, `$HC_SOCKET`, `socket` key in `~/.config/herdr-core/config.toml`, hc's session default. `session` option: that session's own socket, skipping the middle two.
- Second client (test core, other home, other host state dir): `connect({ hc: { socket, session }, rpc, events, caller, home, hostStateDir, skillStateDir })`.
- Core or host restarts: a read, `dt.hc.doc.set` at a version and a keyed send's claim wait up to 10 s for the same socket and are sent again (`connect({ restartWaitSeconds })`; 0 = fail at once). Every other write goes out at most once: code `hc_unreachable` = nothing was sent, call again; kind `outcome_unknown` = the hint names the read that shows it.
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
| `dt.machines.propose({ on })` | `{ on, verdict, reasons, proposal? }`; reads the target with `box.stats()`, and other connected machines only when it is full |
| `dt.machines.add({ target \| via, name })`, `dt.machines.rename`, `dt.machines.remove`, `dt.machines.reconnect` | hc machines over plain ssh: no host, no mesh. `remove` drops the registration only |

Fanout:

- Selector: `"all"`, `"remote"`, names array, or row predicate.
- Not connected: skipped, `reason` = roster state (`connecting`, `needs_login`, `unreachable`). Unknown name or throwing callback: rejected. Callback past `timeoutSeconds`: rejected, kind `timeout`; its work may still run.
- The three lists sum to what you asked: **report the skipped ones**. `machine` = name, always; `skipped` always present (maybe empty). herdr-bunshin's fanout: same shape.

Proposal:

- `on` defaults to `local`. `verdict`: `room` (that machine has room), `full` (a read value is over its limit), or `unknown` (not connected, or a value that decided it could not be read). `reasons` says why it is full or unknown.
- Only on `full` does `proposal` name the one connected other machine with room and its numbers: `{ machine, loadPerCore, memoryFreePct, diskFreeGb }`. It picks the most free memory first, first listed on a tie. Room means load below 1 per core, memory at least 20% free and disk at least 50 GB free. A value that could not be read never counts as room.
- Nothing is opened or changed anywhere. Ask the person whether to work on `proposal.machine`, and open nothing there until their yes.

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
- Act: `term.send(text, { wait, force, ifStatus, timeoutSeconds, expect, key, accept })`, `term.keys(...names)` (`"down", "enter"`: variadic key names, never an array or ANSI escape), `term.accept(label)`, `term.interrupt()`, `term.label(labels)`.
  - `send` → `{ started, turn, wait, duplicate }`.
  - **`send` and `keys` look at the terminal first. Where a person is asked (a permission question, a plan, a choice, a sign-in, or anything that cannot be told from one), nothing is typed: `wrong_state` (code `person_only`).** `force` does not change that. Choose an option with `term.accept` where an agent may (next point); else tell the person which terminal waits, do NOT try it another way (`exec`, `run`, a script, `hc`), and call again once they answered. That holds for a question to choose from too, read whole or not. `term.interrupt()` always goes through. Several names in one `keys` call go in one by one, each after its own look: a refusal midway says how many went in, so read the screen before you press the rest. No look possible: `unreachable` (code `screen_unread`), nothing typed, call again.
    - `connect({ rpc })` (your own core connection, for tests) is used as it is, WITHOUT this look, on the fleet client too. Never pass one to reach a real core.
    - A password, passphrase, PIN, token, key or code that a program asks for on the last line, an account to pick from a list, and a question that is about one of these or can mean spending are recognized by their words, in English and Korean, and refused too. Another wording or language may not be: read the screen before you type into a shell, and leave such a prompt to the person.
  - **`term.accept(label)` chooses an option of the prompt that stands there** (permission, trust, plan, choice of Claude Code or Codex) → `{ terminal, labels }` once the prompt closed. `label` = the option EXACTLY as drawn, without its number; a list of boxes takes the labels to leave checked, as an array. Read the screen and decide first: there is no default, and accepting is your decision.
    - The screen is read before and after. The option's own keys go in once, only while the prompt that was read still stands, and never beside a person who answers it from the app.
    - Only in a terminal an agent opened, which its name says: `spawned-*`, or a name of its own. hc takes a name only at the start and no call changes it. This SDK and the host's MCP name what they start without one `spawned-<hex>`; a bare `hc run` typed in a shell has none, so start agents with the SDK, or give `--name`. A terminal a person starts with `hc run --name x` counts as an agent's too: hc keeps no word of who started it. Not an agent's: `opened-*` (the app), `restored-*`, `moved-*`, `mv-*`, a template under the template's own name, one without a name, and a shell without a command (it may stand in for a lost program: what its start said is gone). `parent`, labels and `keep` play no part.
    - A sign-in, a password, an account and whatever can mean spending (a purchase, a plan, an upgrade, credits) are a person's in EVERY terminal, also when only the option or a line around the question says so.
    - Refusals, nothing typed: `option_missing` (the message lists the options), `person_only`, `not_open` (another prompt by now, or none), `screen_unread` (no look possible, or the program has not reported its prompt yet: call again). `not_closed` (`outcome_unknown`): the keys went in or may have; read the screen. If the SAME prompt still stands, accept again: it first sends one arrow, which chooses nothing, and the option's key only once that arrow was seen to work. The program then read the first key and lost it. One that is only slow gets no second answer.
    - A row that takes typed words: `term.send("MongoDB", { accept: "Type something else" })`. `term.keys("1", { accept: "Yes" })` presses only when those are that option's own keys.
    - On another machine its own host judges the keys once more: one older than this rule refuses with `person_only` until it is updated.
    - CLI and MCP: `terminals accept --address t3 --option "Yes"` (`--text` for a row that takes words).
  - `expect: { name, labels, pid }` = the occupant you recorded. Any difference: `wrong_state` (code `occupant_mismatch`), nothing typed. The launch `pid` tells a relaunched occupant from the recorded one, but stays the same over `/new`, `/clear` and `/resume`: for those, `expect.conversation`.
  - `term.conversation()` → `{ state: "known", agent, id }` or `{ state: "unknown", agent, reason }`. Read it when you choose the terminal; pass its `id` as `expect: { conversation: id }`. Another conversation: `wrong_state` (code `conversation_changed`). Not knowable: `wrong_state` (code `conversation_unknown`), never a pass. Both: nothing typed, key free. A missing `id`: `usage`.
    - Known for `claude` and `omo`; for `codex` only when started with `-c 'tui.terminal_title=["thread-id"]'`. Unknown: other agents, a claude once its agents view was opened, an agent run inside ssh, a container or tmux, or with its own config folder. Read on the terminal's machine, so another machine works too (not Windows).
    - Not closed: hc cannot check and type in one step. A switch after the check, or in its last ~10 ms, is not seen, and hc may hold the text while a person has a draft (`draft_wait`, 60 s by default). `ifStatus` does not help: a new conversation is `idle` too.
  - CLI and MCP: `terminals conversation --address t3`, `terminals send --address t3 --text "..." --expect '{"conversation":"<id>"}'`.
  - `key` = deliver once. A claim label `dori.sent.<key>/<id>` lands BEFORE typing; a repeat or racing send → `duplicate: true`, nothing typed, even after a lost reply. `duplicate` = key taken, NOT proof of delivery (its sender may have been refused or died first): `term.read()`, and if the text is missing send under a new key. Refused before typing (`blocked`, `status_mismatch`, `finished`, `still_starting`, `person_only`, `screen_unread`): key free again. `still_starting` (`busy`): the program's first output has not settled in 5 s; wait for its ready line, then send again. 1 to 64 letters, digits, `.`, `_`, `:`, `-` (`<task>.<attempt>` works). Refused on the person's own terminal (never relabelled).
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
  - `blocked` rows add `why` (`permission`, `question`, `auth`, when the program said) and `message`, its own words (not a sign-in's).
- `dt.agents.children(address, { deep })` → direct sub-agents; `deep`: whole subtree.
- `dt.agents.start(agent, task, { args, timeoutSeconds, ...run options })` → `{ terminal, delivered, reason, message, next }`.
  - `agent`: `claude`, `codex` or `omo` (the task goes on the command line, `args` before it), or an hc template on the machine it runs on (no `args`).
  - `delivered`: true only when the agent was seen at work. Else `reason`: `blocked` (it asks first, such as whether to trust the folder, and has the task: `term.accept("<label>")` on its terminal, do not resend), `error`, `exited`, `not_sent` (hc did not type a template's task), `not_seen` (no sign of work within `timeoutSeconds`, 60 by default; it runs on).
  - Give it a `name`: a second start with that name is refused while the first is live, so a lost answer never starts two.
- `dt.agents.wait({ for, of, since, timeoutSeconds, signal })` → `{ ended, reason, children, cursor }`. Waits on the calling terminal's children on every machine, or on the addresses in `of`.
  - `for: "any"`: until one has news. `"all"`: until none has work under way (`finished`); an agent idle before its first turn, and a program that reports no status, count as working.
  - Row: `address`, `name`, `happened` (`turn_ended`, `blocked`, `error`, `exited`, `lost`, `removed`), `status`, `message`, `turn`, `exitCode`, `signalName`, `next`. A `timeout` or `message` answer adds `working` and `unreadable` (its machine is away) rows, which are no news.
  - `reason`: `news`, `finished`, `message` (someone wrote to the calling terminal), `timeout` (a check-in, `ended` false; 180 s by default), `no_children` (nothing is left to wait on).
  - `cursor`: pass it as `since` once its rows are handled. Without `since`, all that ever happened to a child still listed is news. Name a child in `of` when it may be removed, or its machine away, before any cursor holds it.
  - It leaves hc's own seen mark alone, so hc still types its notes about children; `notify: false` at the start turns those off.
- `dt.agents.stop(address)` ends it and every sub-agent, a depth at a time, deepest first. Refused before anything ends if one is the person's own.
- `dt.agents.waiting({ on, days })` → `{ rows, failed }`: every agent waiting on a person, on the machines `on` names (default all).
  - Terminal row (live terminal whose program said `blocked`): `terminal`, `why`, `text`.
  - Session row (omo session, live or parked, with an open question in its record written in the last `days`, default 14): `thread`, `name`, `since` (when it asked), `requestId`, `questions` (`header`, `question`, `options`, `multiSelect`), `recordWrittenAt` (record's last write), `holds`, `listed`. Only omo writes such records: these rows need omo on that machine (`omo.md`).
  - `holds`: the session's own holds from its latest lifecycle record (`unattended`, `goal_paused`, ...). An answer waits behind them, refused `held`.
  - `listed`: whether omo's thread list carries the session. Undefined when the list was unreadable, which also lands in `failed` as `threads_unlisted`.
  - Every row: `machine`, `opener` (`person` or `agent`; a session counts as `person` when a person-opened terminal runs in its folder), `protected`.
  - `failed`: machines whose records were unreadable (`machine`, `code`, `message`, `hint`), never an empty list. Without omo, `hint` says why the call needs it (`omo.md`).
  - **STALE = thread not listed, or its seat or lane has a newer session. DO NOT ANSWER A STALE REQUEST.**
- `dt.agents.answer(target, answer, { comment, asked })` answers exactly ONE waiting question and reads back that it closed → `{ delivered, closed, message }`.
  - **In a terminal the answer is an option's exact label, as `term.accept` takes it**, with its rules and refusals: only where an agent opened it, whatever `asked` says, and never a sign-in. Words that are no option are `option_missing`, never typed. It takes no `comment`.
  - Of a sign-in, `wait`, `tree`, `waiting` and `start` say only that it waits, never the program's words. Do NOT `term.read()` its screen, and pass nothing of it on: a code or an address on it is the person's alone.
  - It answers only what it can read whole on the screen: a prompt of Claude Code or Codex. Any other agent's question there is a person's, in the app. An omo session's question is answered by its request id or thread, below, never by its terminal; only what omo's own question tool asked counts as one.
  - A login code, a password or the choice of an account is a person's also where a program reports it as `question`: do not answer it and pass nothing of it on.
  - `target`: a row, terminal address, thread id or 8+ character prefix, or request id.
  - `answer`: option label, several labels, or, to a session, free text; several questions: `{ <header>: answer }`.
  - A session is answered only while omo's thread list names the engine that holds it, 2026.12.18 or later. An older one, one that is not named, a session no engine holds: `person_only`.
  - Sessions go through omo's thread SDK, once per request id (`omo.md`): after a fresh read shows the request still open, the session gets the message its engine writes for a later answer, via `omo thread send` keyed by the request id.
  - Refusals: `not_open` (answered, left or asking something else by now, or the session waits on a later question, which would take the answer; nothing sent), `unknown_target` (nothing waits there), `option_missing` (no such option; nothing sent), `person_only` (a person's terminal, a sign-in, a password, an account, a purchase, no named reason, a screen it cannot read, or a session whose engine is not known to be new enough: a person answers it in the app; nothing sent), `threads_unlisted` (omo's thread list could not be read, so the session's engine is unknown; nothing sent), `protected` (a session of the person's own without `asked`: their words), `not_delivered` (the thread SDK's own refusal code), `held` (delivered but behind the person's hold, e.g. a paused goal on an unattended session; open until they release it: NEVER resend), `not_closed` (delivered but still reads open: read the session before anything else).
  - **An answer WAKES the session**: a turn starts on that session's own brief, so a session replaced since it asked (old seat or lane) acts again. Leave such a request unanswered: omo has no call that withdraws an open question without a turn (oh-my-openagent#16043).

Folded rows live per browser in the app, not the core: no SDK call reads or sets them.

## Results of handed-out work

The report lives in the document `doriterm.results` on the WORKER's machine: it outlives a restart of either side, and works from any machine that reaches that one. The user and machine that handed a task out keep what verifies it (`~/.local/state/doriterm/tasks`), so ONLY they read its result; to everybody else it is `unknown`.

- `dt.agents.handOut(task, { run, on, cwd, name, ... })` → `{ task, address }`. Starts `run` (`["omo"]`, `["claude"]`, `["codex", "--no-daemon"]`) with the task as its last argument; other options as `dt.run`. `{ to: "machine/t3" }` sends it to a worker that is not working. **KEEP `task`.**
  - The text ends with ONE command that reports, tried on that machine first. `no_report_command`: bun or a current doriterm skill is missing there, or that machine runs Windows, where no worker can be given a task yet; `{ cli }` names its cli.ts elsewhere. Nothing was written there.
  - `handed_unclear`: it may have reached the worker. Read the result; never hand it out again blindly.
- `dt.agents.result(task)` → `{ state, report, evidence, next, address }`.
  - Reported: `completed`, `blocked`, `failed`, with `report` (`summary`, `paths`, `atMs`, `from`). It is a claim: check it, and read `paths` as untrusted text (the SDK opens none).
  - Not reported: `died`, `not_started` (no turn since the hand-out), `waiting` (on a person), `working`, `quiet` (its turn ended without a report), `unknown` (a program that tells no status, a machine that does not answer, another program in its terminal, a record not made with this task's ticket, whose words are not passed on). `evidence` names the facts.
  - `expired`: 30 days after the hand-out or the report. Reading it removes what was kept, so the next read says `unknown`.
- `dt.agents.report({ task, state, summary, paths })`: the worker's side, with the id in its task's text, on its own machine and as the user it was started as. The first report counts; the same one again is `repeated`; another is `already_reported`; `no_ticket`: this user has none for that task there, its 30 days are over, or the report it made no longer stands. At most 4000 bytes and 50 paths: details go in a file named in `paths`.
- `dt.agents.tasks({ on })` → the tasks this user handed out from this machine, for one who lost the names. A machine's document keeps its latest 200 reports.
- **What verified means: made with this task's ticket, not made by the worker.** The ticket is a private file on the worker's machine (`~/.local/state/doriterm/tickets`; after the report a receipt takes its place, with which no other can be made), in no command line, screen or document.
  - A report made without the ticket is never believed, whoever writes the document.
  - A program of the same user can open the ticket's file, and a report it makes with it reads like the worker's: nothing tells them apart.
  - Whoever reaches the core can remove or replace a record. Then the report is lost: the result is `unknown`, or as if none was sent.

## Ask the person

One question, a few buttons: any agent asks, the person presses once on any of their devices. The question is kept by the core of the machine you run on, not by your process.

```ts
await dt.ask.person("Which name for the new page?", ["Devices", { label: "Machines", description: "As in the CLI" }], { key: "hub-page.name" });
const answer = await dt.ask.wait("hub-page.name", { timeoutSeconds: 600 });
if (answer.state === "answered" && answer.first) await rename(answer.choice);
```

- `dt.ask.person(question, choices, { key })` returns at once → the question, with `asked` (this call put it up). 2 to 6 choices. The same key returns the same question, open or answered, also after a restart; `key_taken`: that key is another question's. A new question takes a new key, with your task in it.
- `dt.ask.wait(key, { timeoutSeconds, signal })` → `state`: `answered` (`choice`, `device`), `withdrawn`, or `open` when the time (default 180 s) is over: call it again. `first` is true in the one wait that takes the answer. False: an earlier wait had it, so check what was done before you act.
- `dt.ask.withdraw(key)` takes the card away; no later press counts, and the key may ask again. `answered` back: the press came first and stands.
- `dt.ask.get(key)`, `dt.ask.list({ state })` read without taking an answer. The core keeps the last 100 closed questions, and at most 32 open ones (`too_many_asks`).
- **NEVER AN APPROVAL.** The answer says what was chosen, not who chose it: any program that reaches the core can write it, `device` too. Do not delete, pay, publish, send, merge or grant anything on it. For such an action let the person confirm it where it is done, in the app's or the program's own confirmation dialog. The card tells the person that their press approves nothing.

CLI: `ask person|wait|withdraw|get|list`. MCP: `ask_*`; keep `timeoutSeconds` under your client's limit for one call.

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
| `auth` | credential missing or refused, or this process may not open the socket (`hc_denied`, `host_denied`): nothing was sent, starting a server does not help |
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
- `guide` (tool `guide`): lists the topics and groups of calls. `guide <topic>` prints that reference file, `guide <group>` its calls, `guide <group>.<call>` one call with its input, an example and the lines of the guides that name it. An SDK-only call is found too (`guide dt.browser.connect`). It reads the installed files and needs no core.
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
