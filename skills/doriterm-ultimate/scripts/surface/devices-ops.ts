// The Devices hub: every machine and paired device in one tab of the Doriterm window.
import type { Doriterm } from "../sdk.ts";
import { op } from "../vendor/surface/surface.ts";
import { s } from "../vendor/surface/schema.ts";

const at = {
  on: s.optional(
    s.string({ description: "Whose window: a machine from machines_list (default: local)." }),
  ),
  dryRun: s.optional(s.boolean({ description: "Return the plan and write nothing." })),
};
const defined = (given: object) =>
  Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined));

export const devicesOps = (dt: Doriterm) => ({
  close: op({
    description:
      "Close the window's Devices pane (its tab goes with it when alone); nothing when none is open. workspace_undo takes it back.",
    input: s.object(at),
    annotations: { idempotent: true, destructive: false },
    run: (given) => dt.devices.close(defined(given)),
  }),
  show: op({
    description:
      "Show the Devices hub as a tab of the window, once: an existing Devices tab is kept, else one is added to the first space. workspace_undo takes it back.",
    input: s.object({
      on: s.optional(
        s.string({ description: "Whose window: a machine from machines_list (default: local)." }),
      ),
      dryRun: s.optional(s.boolean({ description: "Return the plan and write nothing." })),
    }),
    annotations: { idempotent: true, destructive: false },
    run: ({ on, dryRun }) =>
      dt.devices.show({
        ...(on === undefined ? {} : { on }),
        ...(dryRun === undefined ? {} : { dryRun }),
      }),
  }),
});
