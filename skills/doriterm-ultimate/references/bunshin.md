# herdr-bunshin

Import `connect` from `scripts/herdr-bunshin.ts`; below, `bunshin` is that client and `m` is
`await bunshin.machines.get(name)`. Error kinds and the shared dialect are in `sdk.md`.

`herdr-bunshin.ts` is a fleet client over hc: machines with an executor, tasks, durable results,
events, policies and capability tokens. `dt.bunshin` is the same client; `connect({ executor, onRequest,
eventQueueLimit, reportError })` makes another.

- The executor. On first use the client installs a small Bun program on each machine through hc
  and runs it in a terminal named `herdr-bunshin` (`~/.local/state/herdr-bunshin`). It keeps what
  a call must leave behind: the op ledger, durable results, artifacts, the device policy, pty
  recordings, the event log and the machine's token key. A machine without Bun 1.4 runs calls on
  the caller side as plain hc RPC, and what needs the executor throws `CapabilityUnavailableError`
  saying so. `connect({ executor: "off" })` keeps every call on the caller side.
- Fleet: `bunshin.machines.list()`, `bunshin.machines.get(idOrAlias)`, `bunshin.machines.find({
  os, arch, tag })`, `bunshin.machines.fanout(targets, fn, { concurrency, dedup, timeoutSeconds,
  cancelOnTimeout, tag })` and `bunshin.events({ topics, machineIds })`. `find` answers exactly
  one machine: a query several machines match is an `AmbiguousMachineLookupError` whose `matches`
  and hint name them; take several with `list().filter(...)` or `fanout`. The fanout returns the
  shape of `dt.machines.fanout`: `machine` is the alias, `skipped` is always there, and its
  `reason` is `offline` or, with `dedup: "first"`, `duplicate`. With `timeoutSeconds`, a
  target that runs out is a `FanoutTimeoutError`; with `cancelOnTimeout` true (the default) its signal is aborted
  and the fanout goes on at once, with false its lane waits for the callback first. With
  `cancelOnTimeout` true the machine the callback receives is bound to the target's signal.
  Once it aborts, a new call on that machine, and on a handle it spawned, rejects with the
  signal's reason (an `AbortError` by default); a call already running finishes.
- Events: `device` (a machine came, went or was removed, seen by the client), `job` (one per
  settled executor call, with its `opId` and `machineId`) and `message` (one per accepted
  `m.message`). Each stream numbers its events from 1 and marks `gap` when it dropped some.
- Tasks and results: `m.withTask(taskId)`, `step(name, fn)` and `taskJournal()` behave as
  bunshin's. A repeated call answers its stored outcome; a mutating call cut mid-run is
  `indeterminate` and never runs again. Every executor call has a request id (`onRequest` hears
  it); `bunshin.resultOf(requestId)` answers `in-flight` or `terminal` after the caller has
  gone, and `bunshin.resolveDurableResult(result)` reads a result above 64 KiB.
- Run: `m.exec(command, { cwd, env, stdin, timeoutSeconds })` for a command that ends (any length
  on the executor; a string or an argv, the result as on a Doriterm machine, a run past its limit
  `timedOut: true`; with `stdin` it runs on the caller side), `m.spawn(command, { cwd })` for one
  that keeps running. Its handle has `status()`, `wait()`, `wait({ until, timeoutSeconds })`, `output()`, `write(data, { expectActivityMs })` and
  `kill()`. On the executor the command is a recorded pty that is still an hc terminal: bytes
  come as written (a pty turns `\n` into `\r\n`), input needs no newline, `starting` and
  `waiting_input` are reported, and it survives `m.restartAgent()`, which restarts only the
  executor. On the caller side output is read from the terminal's screen, so trailing spaces and
  blank lines are gone and input must end in a newline.
- Terminal tools (`m.exec_command`, `m.write_stdin`, `m.wait_for_command` with `last_seq`,
  `m.kill_terminal`) read any terminal by address, refuse to type into, kill or remove the
  person's own (`protected`), and never remove a terminal this client did not start.
- Files, all under `m.files`: `read(path, { startLine, endLine })` (text),
  `readBytes(path, { limitBytes })`, `readHandle(path)`, `write(path, content)` (atomic; creates
  missing parents; large content goes as a checked artifact), `edit(path, { oldText, newText,
  replaceAll })` with the rules of `box.files.edit`, `list(path)`, `delete(path, { recursive })`,
  `glob(pattern)` and `grep(path, pattern)`. A folder moves as one archive: `tar -czf` it on one
  side, `write` or `readBytes` the archive, and `tar -xzf` it on the other side with `m.exec`.
- Policy: `bunshin.setPolicy(machineId, policy)` and `bunshin.getPolicy(machineId)` keep tags,
  alias and `pathAppend` on the device; rows, `bunshin.machines.fanout(targets, fn, { tag })` and
  `m.exec` follow them.
- Capability tokens: `bunshin.mintCapabilityToken(input)` asks the named machine's executor to
  mint one with its own key, and `m.withToken(token)` sends it with every executor call. The
  executor checks it before anything runs and refuses with a `HubTransportError` whose `code` is
  `capability_denied` and `detail.code` the reason. A token-scoped call that would run on the
  caller side is a `CapabilityUnavailableError` instead. A token narrows herdr-bunshin calls,
  not a program that holds the hc socket.
- `m.invoke(op, args)` serves bunshin's invoke ops; `bunshin.listTools(idOrAlias)` and
  `m.tool(op)` give exactly what is served (`doctor.report` included). `service.restart`,
  `release`, `bridge.*` and an unknown name throw `CapabilityUnavailableError` directly, with why.
- Limits: results live on the executor, so an offline machine cannot answer `resultOf`, and no
  call is promised exactly once.

Any other failing machine call rejects with `BunshinSessionError` whose `cause` is the error
underneath and whose `kind` and `code` are the cause's. Every error is a `BunshinError` with
`kind`, `code`, `hint` and `retryable` (`isKind(error, kind)` from the same file); the named
classes are bunshin's, exported from the same file: `MachineNotFoundError`,
`AmbiguousMachineLookupError`, `ReadLimitError`, `FanoutOptionsError`,
`FanoutDuplicateTargetError`, `FanoutTimeoutError`, `CommandKilledError`,
`CommandHandleLostError`, `StdinActivityTimeoutError`, `ComposedToolInputError`,
`TaskContextRequiredError`, `HubTransportError`, `InvokeDeadlineError`, `LedgerMismatchError`,
`DurableResultEnvelopeError`, `CapabilityTokenMintError`, `FleetEventsError`,
`CapabilityUnavailableError` and `BunshinSessionError`.

