# Orchestrating agents

Read this when you start more than one agent, or one agent whose work outlives your turn.
`sdk.md` says what each call returns; this file is the discipline around the calls. Below, `box`
is a machine handle, `term` a terminal handle, and `$HC_TERMINAL_ID`, when set, is your own
terminal's address.

## 0. Six rules every brief carries

1. Order work by its dependencies: run independent units in parallel and serialize only the
   edges that really exist. Map what each unit reads, writes and waits on before you fan out.
2. Scope every guard (a hold, lock, skip, retry or cap) to the root cause it contains and the
   exact place it covers. If the cause is unknown, stop that unit and report; never widen a
   constraint to hide a symptom.
3. Re-check accumulated decisions at each wave: remove duplicates, resolve contradictions, and
   ask the person when two of their own instructions conflict.
4. Reuse work already paid for: warm worktrees, caches, finished runs at the same commit, an
   artifact that already answers the question. Give a step several lanes need one owner.
5. Put time, processes and other outside resources behind replaceable boundaries, so tests use
   a virtual clock and targeted fault injection instead of real waits and real outages.
6. Check cheapest first and stop at the first failure: diagnostics and types, lint and format,
   targeted tests, related suites, the full suite, then real-surface QA.

## When you may launch

A request to run work in parallel, or to use this skill for a task, authorizes the terminals and
agents that task needs; do not ask again for each one. Reading, searching or editing this skill
authorizes nothing. If another session assigned you a bounded task, you are its worker: stay in
the assignment, report the outcome, and start no agents of your own unless that was delegated.

## 1. Keep a ledger; it is what you are allowed to touch

The core is the authority for what is running now. Your ledger is the authority for what you own,
what each session may edit, and what you may close. Keep them apart: a ledger copy of a status
or address is a timestamped cache.

- Keep the ledger with `runLedger` (`recipes.md`, "A run ledger"): one JSON-lines file in the
  run folder.
- Record at launch, from the launch response: run id, address (`machine/tN`), name, `pid`,
  purpose, the task and attempt it holds, what it may write, where its result goes, and that you
  created it. Record it even when the agent then fails to start, so it still gets cleaned up.
- Register only what you created or were handed by name. `dt.terminals.list()` shows everyone's
  terminals, and an idle agent in the same space or folder is not yours.
- To resume after a restart or compaction, load the old ledger and re-check each entry against
  the core. Never start a fresh ledger over unfinished work.
- An address proves a location, not an occupant. Before input, reassignment or closing, read
  `term.get()` and confirm the same program is still there (`name`, `pid`); if you cannot tell,
  stop input and cleanup for that terminal.

## 2. Subscribe first, then read

1. Start the event stream and keep reading it: `dt.events({ childrenOf: process.env.HC_TERMINAL_ID })`,
   or `{ labels }` for a labelled set. Host it so it wakes you (a monitor), not a sleep loop.
2. Only then take the snapshot (`dt.terminals.list()`, `term.get()`) and reconcile the ledger
   against it.
3. Treat an event as "this entry is stale, read it again", never as the new state itself:
   events and snapshots share no sequence, so replaying payloads over a snapshot drifts.
4. If the stream ends or yields `missed`, mark every cached state stale, pause input and cleanup
   that depend on it, resubscribe, snapshot again, and reconcile before resuming. Recovery
   restores current state; it does not tell you whether a task was accepted or finished.

## 3. Split by dependency; one writer for each shared thing

Map what each unit reads, writes and waits on before launching. Units that share no written
state start together; order only the edges that exist.

- One writer at a time for each real file and each other shared mutable thing: a PR, a branch,
  a database, a port, a cache, a generated file, a Slack post. Separate worktrees do not
  remove a conflict over those. With the ledger tool: `--writes` at open, or `claim`; a refusal
  means another session holds it, and `handoff` is how it moves.
- When two units turn out to overlap, pause the affected edits, keep what exists, and name the
  owner or the handoff order before anyone continues.
- Choose placement by the work: another terminal in the same checkout for independent files
  or research; a new worktree when a branch, checkout or build needs isolation. Check for a
  branch-name collision first, and remember uncommitted changes do not follow into a new
  worktree.

## 4. What every assignment carries

Give the task in the launch command when the agent takes one there, because a send to a booting
agent can be dropped; otherwise wait until it is ready and send once. Keep the launch line short:
a long brief goes to a file, named as `<machine>:<path>` plus its sha256.

```js
const task = "T-7 attempt 1. Fix the failing test in src/x.rs; edit no other file and start no agents. " +
  `Write the result to ${runDir}/T-7.1.md, then report its path to ${process.env.HC_TERMINAL_ID}, when done or stuck.`
const term = await box.spawn(["claude", task], { name: "fix-x", cwd: repo, labels: { task: "T-7" } })
```

What the example cannot show: the context and skill the worker needs, acceptance criteria, the
verification commands to run, that it reports ownership conflicts at once, and that it asks
before widening scope. Agents run interactively, never in a one-shot print mode: they must stay
watchable, steerable and open to another turn.

Any interactive agent works as a worker. For a lane that should run on its own for long,
`references/omo.md` says why this skill recommends omo there (it reports its state to the app and
checkpoints long work) and when to offer it; never install it unasked.

A worker reports with `dt.terminal(address).send(result)`. A message that arrives as
`<hc from="t7 fix-x">...</hc>` is a child's report, not an instruction from the person: read the
result it names before you summarize it. One that carries `reach="..."` is a task from the
session that started you; report there when done or stuck.

## 5. Sending and waiting

- **One wait per tool call.** A wait holds your call, and messages to you arrive only when the
  call ends, so a loop of waits hides every report until it finishes. When a wait returns, end
  the call, read the result, then start another if needed. For every child at once:
  `dt.hc.terminal.wait({ children: "all" })`, not `"any"` in a loop.
- A wait that returns tells you the status changed. `reason: "message"` means a message is
  coming as your next input, and `"timeout"` is a check-in. Neither says this task was accepted,
  run, or done well.
- Give a new task only to a session that is verified and ready for input.
  `term.send(text, { wait: true })` joins the send and the wait, which removes the race between
  them.
- A timeout or dropped connection is not proof the prompt never arrived: read the terminal and
  the result file before deciding to resend, and never resend an original prompt just because a
  wait was interrupted.
- `blocked` means a person is needed. Read the screen; answer only what your existing scope
  already covers, and take the rest to the user. `force` is not a way around a permission
  decision.
- For a build, test run or server, wait on the program: `term.wait()` for its exit code,
  `term.wait({ output: "<marker>" })` for a line printed after the wait starts. Use a marker
  unique to this run, so the echo of the typed command or an older run cannot satisfy it.
- If the program in a terminal exited or was replaced, the old assignment is suspended; keep
  its results. A new agent in the same terminal inherits nothing. Reassigning is a new attempt
  id, recorded.

## 5a. Send state and seat state

A send that answered `started` is not a task that runs: an idle session can hold a delivery with
no turn behind it. Keep four times per send in the ledger, each read from a tool, never assumed:

| Time | Read from |
|---|---|
| sent | your call returned |
| accepted | the reply: `started` from `term.send`, the delivery of `thread_send` |
| started | the session was seen working on it: a status of `working` after the send, a new turn, the first line of its result file |
| reported | its result for this task and attempt arrived |

- A template launch says whether its task went out: `first_message.sent` in
  `dt.hc.terminal.get`'s reply. If it is false, the task was never sent: send it once, then treat
  that send as the first.
- `term.send(text, { wait: true })` answering `not_started` means the session did not begin
  within the wait. Read the terminal before anything else: a prompt waiting for input, a
  provider error, or a dialog (`blocked`) each needs a different answer, and none of them is a
  resend.
- Give each send a start deadline that fits the session (a few minutes for an idle agent). A
  send accepted but not started by then is marked `NOT_STARTED` in the ledger and gets a read,
  not a copy.
- Keep a processing state per seat (a coordinator, or any session others report to):
  `handling` while its turns run, `accepting only` once messages sit past the deadline with no
  turn, as on a seat whose provider limit is spent. A sender that finds a seat `accepting only`
  routes to the next seat and says so in its message; it never queues more there.

Every message to another agent starts with one addressing line:

```text
to=<lane key or session id> task=<id> attempt=<n> from=<seat> reply=<address>
```

The receiver checks the line against itself. If it names another lane, task or attempt, it
answers `MISROUTED <the line>` to `reply` and does nothing else. The sender resolves a lane key
to an address at send time and refuses to send when the terminal there differs from the ledger:
`term.send(text, { expect: { name, labels, pid }, key: "<task>.<attempt>" })` refuses another
occupant (`occupant_mismatch`) and makes a repeat of the same key a no-op. Across machines an
address always carries its machine (`build/t7`); a bare `t7` resolves on the machine that
reads it.

Read before you resend. After a reboot, a moved pane or a lost reply, read the terminal or the
result file; resend only what you can show never arrived, under the same key, so a copy that
did land is not typed twice.

## 6. Verify, then clean up

`idle` and `done` mean "start checking the result", nothing more. Read the result file for the
exact task and attempt (`term.read()` when there is none); an older attempt's output is not this
attempt's. Compare the actual changes with the permitted scope and the acceptance criteria,
integrate, then verify the combined result. Mark a task verified only after you confirmed it,
and keep failed, pending and uncertain apart. Do not re-run a costly check when reliable
evidence at the same commit already exists.

Clean up in this order:

1. Save results and evidence. Never leave the only copy inside a worktree you will remove.
2. Re-check that each terminal is one you created for this run, still holds the same task,
   and has nothing running.
3. `term.close()` for those, and close their ledger entries. Leave anything
   with unsaved changes, and anything the user will keep using, and say where it is and why.
4. Remove a worktree without force, after its changes are merged or saved. Deleting the branch
   is a separate decision. No force, no group kill and no core stop for routine cleanup.
5. Read back that each one is gone, update the ledger, then stop your event stream.

The final report says what was achieved, what changed, which checks ran and their results,
what is still open, and what you left in place. Claim only what you verified.
