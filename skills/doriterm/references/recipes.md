# SDK recipes

```ts
const { connect, isKind, hasCode } = await import(`${process.env.HOME}/.agents/skills/doriterm/scripts/sdk.ts`);
await using dt = connect();
```

## Fleet probe

```ts
const { fulfilled, rejected, skipped } = await dt.machines.fanout("all", async (box) => ({
  name: box.name,
  stats: await box.stats(),
  status: await box.exec(["git", "-C", "/repo", "status", "--short"]),
}));
```

## Persistent job

```ts
const box = await dt.machines.get("build");
const term = await box.spawn("bun run build", { name: "build", labels: { job: "build" }, cwd: "/repo" });
const outcome = await term.wait({ timeoutSeconds: 600 });
const tail = await term.read(40);
```

Marker: `term.wait({ output: "READY" })`. ONE wait per tool call. A job that must outlive the caller belongs in `box.spawn`, not a short `box.exec`.

## Files

```ts
await box.files.write("/tmp/task.ts", source);
await box.files.edit("/repo/x.ts", { oldText: "alpha", newText: "beta" });
const text = await box.files.read("/repo/x.ts");
const matches = await box.files.grep("/repo", "needle");
```

`replaceAll: true` only when intended; edits are atomic. Binary transfers: `readBytes`/`write`. File references: `dt.files.fetch("doriterm://file/...")`.

## Errors and teardown

Catch `DoritermError`; inspect `kind`, `code`, `isKind()`, `hasCode()`. Full receipt: read the terminal and machine state after each operation. Stop ONLY owned jobs; keep cleanup idempotent.

## Shipped examples

Import from `scripts/examples/`:

- `long-job.ts`: `waitForExit(term)` → exit code and last lines; `bun long-job.ts wait <address>` waits as a background program.
- `run-ledger.ts`: what a run started, and its cleanup.
- `checkout.ts`: a repository's head, branch, dirty and behind, per machine.
- `process.ts`: is a pid alive, since when, what is it.
- `services.ts`: containers, systemd user units, launchd agents.
- `teardown.ts`: removes a job's folder per machine and reads back that it and its processes are gone.
