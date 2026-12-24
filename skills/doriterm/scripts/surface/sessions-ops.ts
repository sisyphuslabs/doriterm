// Sessions: terminals a restart stopped, restored into their panes, dismissed or peeked at.
import type { Doriterm } from "../sdk.ts";
import { op } from "../vendor/surface/surface.ts";
import { s } from "../vendor/surface/schema.ts";

const addresses = s.array(s.string(), {
  description: "Terminal addresses from sessions_list (t4, machine/t4).",
});

export const sessionsOps = (dt: Doriterm) => ({
  list: op({
    description:
      "Terminals a restart stopped: folder, command, whether it re-runs (a bare shell or an agent) and the pane that showed it.",
    input: s.object({ on: s.optional(s.string({ description: "Only this machine's." })) }),
    annotations: { readOnly: true },
    run: ({ on }) => dt.sessions.list(on === undefined ? {} : { on }),
  }),
  restore: op({
    description:
      "Start each again in its folder, in the pane its stopped terminal held (workspace_undo takes the pane back). A bare shell or an agent re-runs; any other command is only typed back for the person, never run.",
    input: s.object({ addresses, dryRun: s.optional(s.boolean()) }),
    annotations: { idempotent: false, destructive: false },
    run: ({ addresses: picked, dryRun }) =>
      dt.sessions.restore(picked, dryRun === undefined ? {} : { dryRun }),
  }),
  dismiss: op({
    description:
      "Remove their records, so they leave Sessions on every device; they can no longer be restored or peeked at.",
    input: s.object({ addresses }),
    annotations: { idempotent: false, destructive: true },
    run: ({ addresses: picked }) => dt.sessions.dismiss(picked),
  }),
  peek: op({
    description: "The last lines a terminal printed (default 40); nothing is restored or sent.",
    input: s.object({ address: s.string(), lines: s.optional(s.integer()) }),
    annotations: { readOnly: true },
    run: ({ address, lines }) => dt.sessions.peek(address, lines === undefined ? {} : { lines }),
  }),
});
