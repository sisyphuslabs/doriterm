// Panes inside a tab, served beside the other workspace_* tools: split, move, swap, resize,
// equalize, lay out as a row or column, hide. Each takes dryRun and comes back with workspace_undo.
import type { Doriterm } from "../sdk.ts";
import { op } from "../vendor/surface/surface.ts";
import { s } from "../vendor/surface/schema.ts";

const where = {
  on: s.optional(
    s.string({ description: "Whose window: a machine from machines_list (default: local)." }),
  ),
  machine: s.optional(s.string({ description: "The older name for on." })),
};
const dryRun = s.optional(s.boolean({ description: "Return the plan and write nothing." }));
const asked = s.optional(
  s.string({
    description:
      "The person's own words asking for this change; needed when the tab shows their terminal.",
  }),
);
const PANE =
  "A pane: the terminal it shows (t3, machine/t3) or its pane id; a tab name or id for a tab's only pane.";
const side = s.optional(
  s.enum(["left", "right", "up", "down"] as const, {
    description: "Where the new or moved pane goes (default: right).",
  }),
);
const axis = s.enum(["row", "column"] as const);
const change = { idempotent: false, destructive: false } as const;

type Common = {
  readonly on?: string | undefined;
  readonly machine?: string | undefined;
  readonly dryRun?: boolean | undefined;
  readonly asked?: string | undefined;
  readonly side?: "left" | "right" | "up" | "down" | undefined;
  readonly axis?: "row" | "column" | undefined;
};
const opts = (given: Common) =>
  Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined));

export const paneOps = (dt: Doriterm) => {
  const ws = dt.workspace;
  return {
    split: op({
      description: "Split a pane in half and show a terminal in the new half.",
      input: s.object({
        pane: s.string({ description: PANE }),
        terminal: s.string({ description: "The terminal the new pane shows (shown nowhere yet)." }),
        side,
        asked,
        ...where,
        dryRun,
      }),
      annotations: change,
      run: ({ pane, terminal, ...rest }) => ws.split(pane, terminal, opts(rest)),
    }),
    movePane: op({
      description: "Move a pane beside another, in its tab or another; a tab left empty goes.",
      input: s.object({
        pane: s.string({ description: PANE }),
        beside: s.string({ description: PANE }),
        side,
        asked,
        ...where,
        dryRun,
      }),
      annotations: change,
      run: ({ pane, beside, ...rest }) => ws.movePane(pane, beside, opts(rest)),
    }),
    swapPanes: op({
      description: "Trade two panes' places, in one tab or across two.",
      input: s.object({
        a: s.string({ description: PANE }),
        b: s.string({ description: PANE }),
        asked,
        ...where,
        dryRun,
      }),
      annotations: change,
      run: ({ a, b, ...rest }) => ws.swapPanes(a, b, opts(rest)),
    }),
    resizePane: op({
      description:
        "Give a pane a share (0 to 1) of its row or column; the others keep their proportions.",
      input: s.object({
        pane: s.string({ description: PANE }),
        share: s.number({ description: "Its share of the line, between 0 and 1." }),
        axis: s.optional(axis),
        asked,
        ...where,
        dryRun,
      }),
      annotations: change,
      run: ({ pane, share, ...rest }) => ws.resizePane(pane, share, opts(rest)),
    }),
    equalize: op({
      description: "Share every row and column of a tab evenly.",
      input: s.object({
        tab: s.string({ description: "A tab id or name, or a pane in it." }),
        asked,
        ...where,
        dryRun,
      }),
      annotations: change,
      run: ({ tab, ...rest }) => ws.equalize(tab, opts(rest)),
    }),
    setAxis: op({
      description:
        "Lay out a tab (by tab id or name) or the line holding a pane as a row (side by side) or a column (stacked).",
      input: s.object({ target: s.string(), axis, asked, ...where, dryRun }),
      annotations: change,
      run: ({ target, axis: to, ...rest }) => ws.setAxis(target, to, opts(rest)),
    }),
    hidePane: op({
      description:
        "Take a pane out of its tab; its terminal keeps running. The person's own pane is refused.",
      input: s.object({ pane: s.string({ description: PANE }), asked, ...where, dryRun }),
      annotations: change,
      run: ({ pane, ...rest }) => ws.hidePane(pane, opts(rest)),
    }),
  };
};
