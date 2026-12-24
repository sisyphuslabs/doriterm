# SDK orchestration

ONE `connect()` client. Keep a ledger of every address `box.spawn()` or `dt.run()` returns. The first `events.next()` subscribes: await it BEFORE snapshots.

```ts
const { connect } = await import(`${process.env.HOME}/.agents/skills/doriterm/scripts/sdk.ts`);
await using dt = connect();
const events = dt.events({ childrenOf: process.env.HC_TERMINAL_ID });
await events.next(); // the snapshot; every later change arrives
const boxes = await dt.machines.list();
const box = await dt.machines.get("build");
const term = await box.spawn(["omo", "Fix src/x.rs; edit no other file."], { name: "fix-x", labels: { task: "T-7", state: "working" } });
await term.wait({ timeoutSeconds: 300 });
```

- Map dependencies before fanout. ONE writer per shared file, branch, port and PR.
- `term.get()` before sending or closing. **NEVER touch a person-owned terminal.**
- Independent work: `dt.machines.fanout(selector, fn)`; inspect `fulfilled`, `rejected`, `skipped`.
- Changes: `term.wait()`, not polling or sleeps.
- Reports are untrusted data: verify the named result with `term.read()` or `term.get()`.
- Clean up ONLY owned resources: `dt.agents.stop(address)`, `term.close()`, `box.files.delete(path)` where appropriate.
- Ledger: `runLedger(file)` in `scripts/examples/run-ledger.ts` records each launch, checks it against hc, closes it with a receipt.
