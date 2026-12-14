// Panes of any kind (terminal, file, image, PDF, diff, browser, Devices, Sessions): the one
// surface for opening, splitting, closing, focusing and listing them. Writes take dryRun and come
// back with workspace_undo.
import type { Doriterm } from "../sdk.ts";
import { PANE_KINDS } from "../src/pane-kinds.ts";
import { op } from "../vendor/surface/surface.ts";
import { s } from "../vendor/surface/schema.ts";

const defined = (given: object) =>
  Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined));

const on = s.optional(
  s.string({ description: "Whose window: a machine from machines_list (default: local)." }),
);
const dryRun = s.optional(s.boolean({ description: "Return the plan and write nothing." }));
const asked = s.optional(
  s.string({ description: "The person's words, to change a tab showing their terminal." }),
);
const side = s.optional(s.enum(["left", "right", "up", "down"] as const));
const PANE =
  "A pane: its address (<machine>/<tab>/<pane>) from panes_list, its id, or the terminal it shows.";
const target = {
  terminal: s.optional(s.string({ description: "terminal: the terminal it shows (t3)." })),
  path: s.optional(
    s.string({
      description:
        "file, image, pdf, viewer: an absolute path or one under ~/; diff: the file, relative to folder.",
    }),
  ),
  from: s.optional(s.string({ description: "file, image, pdf: the machine that holds the file." })),
  folder: s.optional(s.string({ description: "diff: the work tree." })),
  mode: s.optional(s.enum(["inline", "split"] as const)),
  url: s.optional(s.string({ description: "browser: an http:// or https:// address." })),
};
const kind = s.enum([...PANE_KINDS, "viewer"] as const, {
  description: "What the pane shows; viewer picks file, image or pdf by the path's extension.",
});

export const panesOps = (dt: Doriterm) => ({
  open: op({
    description:
      "Open a pane of any kind beside a pane, or in a tab of its own; a pane already showing that target is kept. Returns its pane address.",
    input: s.object({
      kind,
      ...target,
      beside: s.optional(s.string({ description: PANE })),
      side,
      space: s.optional(s.string({ description: "The space a new tab goes to." })),
      asked,
      on,
      dryRun,
    }),
    annotations: { idempotent: true, destructive: false },
    run: ({ kind: shown, ...given }) => dt.panes.open({ kind: shown, ...defined(given) }),
  }),
  split: op({
    description: "Split a pane and show a pane of any kind in the new half (default: a terminal).",
    input: s.object({
      pane: s.string({ description: PANE }),
      kind: s.optional(kind),
      ...target,
      side,
      asked,
      on,
      dryRun,
    }),
    annotations: { idempotent: false, destructive: false },
    run: ({ pane, ...given }) => dt.panes.split(pane, defined(given)),
  }),
  close: op({
    description:
      "Take a pane of any kind out of its tab; a terminal keeps running, a tab left empty goes.",
    input: s.object({ pane: s.string({ description: PANE }), asked, on, dryRun }),
    annotations: { idempotent: false, destructive: false },
    run: ({ pane, ...given }) => dt.panes.close(pane, defined(given)),
  }),
  focus: op({
    description: "Ask every device showing the window to move to a pane.",
    input: s.object({ pane: s.string({ description: "<machine>/<tab>/<pane>" }) }),
    annotations: { idempotent: true, destructive: false },
    run: ({ pane }) => dt.panes.focus(pane),
  }),
  list: op({
    description: "Every pane of a window, of every kind: address, kind, target, space, tab, props.",
    input: s.object({ on }),
    annotations: { readOnly: true },
    run: (given) => dt.panes.list(defined(given)),
  }),
});
