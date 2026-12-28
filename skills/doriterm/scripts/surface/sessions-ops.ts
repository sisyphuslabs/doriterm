// Sessions: terminals a restart stopped, restored into their panes, dismissed or peeked at.
import type { Doriterm } from "../sdk.ts";
import { describeError, op } from "../vendor/surface/surface.ts";
import { s } from "../vendor/surface/schema.ts";

const addresses = s.array(s.string(), {
  description: "Terminal addresses from sessions_list (t4, machine/t4).",
});
const asked = s.optional(
  s.string({
    description: "The person's own words asking for this; needed for a terminal they opened.",
  }),
);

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
      "Start each again in its folder, in the pane its stopped terminal held (workspace_undo takes the pane back). A bare shell or an agent re-runs; any other command is only handed back as text, never sent.",
    input: s.object({
      addresses,
      dryRun: s.optional(s.boolean()),
      again: s.optional(
        s.boolean({
          description:
            "Start one whose earlier restore never told how it went. Read the terminals first: it may run.",
        }),
      ),
      asked,
    }),
    annotations: { idempotent: false, destructive: false },
    run: async ({ addresses: picked, dryRun, again, asked: words }) =>
      (
        await dt.sessions.restore(picked, {
          ...(dryRun === undefined ? {} : { dryRun }),
          ...(again === undefined ? {} : { again }),
          ...(words === undefined ? {} : { asked: words }),
        })
      ).map((row) => ("error" in row ? { ...row, error: describeError(row.error) } : row)),
    exitStatus: (rows) => (rows.some((row) => "error" in row) ? 1 : 0),
  }),
  dismiss: op({
    description:
      "Remove their records, so they leave Sessions on every device; they can no longer be restored or peeked at.",
    input: s.object({ addresses, asked }),
    annotations: { idempotent: false, destructive: true },
    run: ({ addresses: picked, asked: words }) =>
      dt.sessions.dismiss(picked, words === undefined ? {} : { asked: words }),
  }),
  peek: op({
    description: "The last lines a terminal printed (default 40); nothing is restored or sent.",
    input: s.object({ address: s.string(), lines: s.optional(s.integer()) }),
    annotations: { readOnly: true },
    run: ({ address, lines }) => dt.sessions.peek(address, lines === undefined ? {} : { lines }),
  }),
});
