// The E2B side of the dispatcher (dispatcher.ts's Sandboxes): a sandbox from the doriterm-ci template that starts the
// job's JIT runner, and its end. Kept apart so the dispatcher's tests never load the E2B SDK.
import { Sandbox } from "e2b";
import type { Sandboxes } from "./dispatcher.ts";
import { TEMPLATE } from "./naming.ts";
import { HARD_TIMEOUT_MS } from "./sweep.ts";

export function e2bSandboxes(): Sandboxes {
  const made = new Map<string, Sandbox>();
  return {
    create: async (metadata, idempotencyKey) => {
      // The same key on every attempt: a create whose reply was lost returns the sandbox it made, never a second one.
      const sandbox = await Sandbox.create(TEMPLATE, { timeoutMs: HARD_TIMEOUT_MS, metadata, idempotencyKey });
      made.set(sandbox.sandboxId, sandbox);
      return sandbox.sandboxId;
    },
    startRunner: async (sandboxId, jit) => {
      const sandbox = made.get(sandboxId) ?? (await Sandbox.connect(sandboxId));
      made.delete(sandboxId);
      await sandbox.commands.run('cd ~/actions-runner && exec ./run.sh --jitconfig "$JIT"', {
        background: true,
        envs: { JIT: jit },
      });
    },
    kill: async (sandboxId) => {
      made.delete(sandboxId);
      await Sandbox.kill(sandboxId);
    },
  };
}
