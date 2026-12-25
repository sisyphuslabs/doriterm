# Host operations through the SDK

Use the host and mesh handles of `dt` (`connect()`), not command-line host syntax. Installing or updating a host is external bootstrap work, done by the person or an explicitly requested installer; runtime inspection and mesh changes stay in the SDK. Detail: `mesh.md`.

```ts
// Inspect: host socket and relay, paired devices, mesh.
const host = await dt.host.status();
const devices = await dt.host.devices();
const mesh = await dt.mesh.status();

// Enroll and invite. Keep invite paths private.
await dt.mesh.enroll("user@box", { dryRun: true });
const enrolled = await dt.mesh.enroll("user@box");
const { file } = await dt.mesh.invite();
await dt.mesh.join(file); // on the joining machine, with its own path of the carried file

// Destructive: resolve the exact member, show the preview, get approval, pass the UNCHANGED preview.
const preview = await dt.mesh.previewRevoke("old-box");
await dt.mesh.revoke(preview);
const leave = await dt.mesh.previewLeave();
await dt.mesh.leave(leave);
await dt.mesh.rename("old-box", "new-box");
```

- `enroll` uses the SDK's machine transport and waits for the resulting member: inspect its result, then `dt.mesh.status()`.
- **A revoke or leave is PERMANENT**: recovery needs re-enrollment.
- **NEVER print join links or host keys.**
