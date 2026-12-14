// Who drives a panel: an agent holds a pane while it drives it; the person takes it back.
import type { Doriterm } from "../sdk.ts";
import { op } from "../vendor/surface/surface.ts";
import { s } from "../vendor/surface/schema.ts";

const pane = s.string({ description: "A pane address, <machine>/<tab>/<pane>." });

export const panelsOps = (dt: Doriterm) => ({
  holds: op({
    description:
      "Every held pane of a window and who holds it (an agent by its terminal, or a person).",
    input: s.object({
      on: s.optional(s.string({ description: "Whose window (default: local)." })),
    }),
    annotations: { readOnly: true },
    run: ({ on }) => dt.panels.holds(on === undefined ? {} : { on }),
  }),
  hold: op({
    description:
      "Hold a pane as this agent (its hc terminal) while driving it; refused while another agent holds it.",
    input: s.object({ pane }),
    annotations: { idempotent: true, destructive: false },
    run: ({ pane: target }) => dt.panels.hold(target),
  }),
  focus: op({
    description:
      "Show a pane on every device viewing this window (a device whose person is typing offers Go instead).",
    input: s.object({ pane }),
    annotations: { idempotent: false, destructive: false },
    run: ({ pane: target }) => dt.workspace.focus(target),
  }),
  release: op({
    description: "Release a pane: the person takes it back, or an agent lets it go.",
    input: s.object({ pane }),
    annotations: { idempotent: true, destructive: false },
    run: ({ pane: target }) => dt.panels.release(target),
  }),
});
