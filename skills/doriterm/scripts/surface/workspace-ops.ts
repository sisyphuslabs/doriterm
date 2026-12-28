// The Doriterm window's layout, through the SDK's planner and change journal: every change takes
// dryRun (returns the plan, writes nothing), leaves the person's own terminals alone, and can be
// taken back with workspace_undo.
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
const SPACE =
  'A space\'s id (workspace_spaces) or its name; unnamed spaces share the name "", so take the id.';
const TAB = "A tab id, a terminal address (machine/t3 acts on that machine) or a tab name.";
const at = (given: {
  readonly on?: string | undefined;
  readonly machine?: string | undefined;
  readonly dryRun?: boolean | undefined;
}) => ({
  ...(given.on === undefined ? {} : { on: given.on }),
  ...(given.machine === undefined ? {} : { machine: given.machine }),
  ...(given.dryRun === undefined ? {} : { dryRun: given.dryRun }),
});
const change = { idempotent: false, destructive: false } as const;
const place = (what: string) => ({
  before: s.optional(s.string({ description: `Put it just before this ${what}.` })),
  after: s.optional(s.string({ description: `Put it just after this ${what}.` })),
  at: s.optional(s.integer({ description: "Put it at this index from 0 (past the end: last)." })),
});
const placeOf = (given: {
  readonly before?: string | undefined;
  readonly after?: string | undefined;
  readonly at?: number | undefined;
}) => ({
  ...(given.before === undefined ? {} : { before: given.before }),
  ...(given.after === undefined ? {} : { after: given.after }),
  ...(given.at === undefined ? {} : { at: given.at }),
});

export const workspaceOps = (dt: Doriterm) => {
  const ws = dt.workspace;
  return {
    spaces: op({
      description:
        "Spaces, their tabs and the terminals each tab shows; protected marks the person's own terminals.",
      input: s.object(where),
      annotations: { readOnly: true, idempotent: true },
      run: (given) => ws.spaces(at(given)),
    }),
    history: op({
      description: "The change journal for that machine's window: { done, undone }.",
      input: s.object(where),
      annotations: { readOnly: true, idempotent: true },
      run: (given) => ws.history(at(given)),
    }),
    ensureSpace: op({
      description:
        "Create a space when no space has that name; with before, after or at it is created there, and an existing one is moved there.",
      input: s.object({
        name: s.string(),
        folder: s.optional(s.string()),
        ...place("space"),
        ...where,
        dryRun,
      }),
      annotations: { idempotent: true, destructive: false },
      run: ({ name, folder, ...rest }) =>
        ws.ensureSpace(name, {
          ...at(rest),
          ...placeOf(rest),
          ...(folder === undefined ? {} : { folder }),
        }),
    }),
    moveSpace: op({
      description: "Move a space before or after another space, or to an index.",
      input: s.object({
        name: s.string({ description: SPACE }),
        ...place("space"),
        ...where,
        dryRun,
      }),
      annotations: change,
      run: ({ name, ...rest }) => ws.moveSpace(name, { ...at(rest), ...placeOf(rest) }),
    }),
    show: op({
      description:
        "Show a terminal as a tab in a space, once. The person's own terminal is refused.",
      input: s.object({
        terminal: s.string({ description: "Terminal address." }),
        space: s.string({ description: SPACE }),
        name: s.optional(s.string({ description: "Tab name (default: the terminal's name)." })),
        ...place("tab"),
        ...where,
        dryRun,
      }),
      annotations: { idempotent: true, destructive: false },
      run: ({ terminal, space, name, ...rest }) =>
        ws.show(terminal, space, {
          ...at(rest),
          ...placeOf(rest),
          ...(name === undefined ? {} : { name }),
        }),
    }),
    hide: op({
      description: "Remove a tab from the window; its terminal keeps running.",
      input: s.object({ tab: s.string({ description: TAB }), ...where, dryRun }),
      annotations: change,
      run: ({ tab, ...rest }) => ws.hide(tab, at(rest)),
    }),
    move: op({
      description:
        "Move tabs to a space as one block in the given order; with before, after or at they go there (within their own space too, which reorders it). A missing space is refused unless create is true. The person's own tabs move only with asked.",
      input: s.object({
        tabs: s.array(s.string({ description: TAB })),
        space: s.string({ description: SPACE }),
        create: s.optional(s.boolean()),
        ...place("tab"),
        asked: s.optional(
          s.string({
            description:
              "The person's own words asking for this move; lets their own tabs be moved, and is kept in the journal.",
          }),
        ),
        ...where,
        dryRun,
      }),
      annotations: change,
      run: ({ tabs, space, create, asked, ...rest }) =>
        ws.move(tabs, space, {
          ...at(rest),
          ...placeOf(rest),
          ...(create === undefined ? {} : { create }),
          ...(asked === undefined ? {} : { asked }),
        }),
    }),
    renameTab: op({
      description: "Rename one tab.",
      input: s.object({ tab: s.string({ description: TAB }), name: s.string(), ...where, dryRun }),
      annotations: change,
      run: ({ tab, name, ...rest }) => ws.renameTab(tab, name, at(rest)),
    }),
    renameSpace: op({
      description: "Rename a space that shows none of the person's terminals.",
      input: s.object({
        from: s.string({ description: SPACE }),
        to: s.string(),
        ...where,
        dryRun,
      }),
      annotations: change,
      run: ({ from, to, ...rest }) => ws.renameSpace(from, to, at(rest)),
    }),
    removeSpace: op({
      description: "Remove an empty space.",
      input: s.object({ name: s.string({ description: SPACE }), ...where, dryRun }),
      annotations: change,
      run: ({ name, ...rest }) => ws.removeSpace(name, at(rest)),
    }),
    syncNames: op({
      description:
        "Name each lane's tab after its terminal (lanes in the unnamed, Home, dori and *-dori spaces only).",
      input: s.object({ ...where, dryRun }),
      annotations: change,
      run: (given) => ws.syncNames(at(given)),
    }),
    organize: op({
      description:
        "Sort lanes into their <project>-dori spaces by the rules in ~/.config/doriterm/organize.json, then sync names. Run with dryRun first and read the plan.",
      input: s.object({
        prune: s.optional(
          s.boolean({
            description: "Also remove the Home, dori or *-dori spaces this run emptied.",
          }),
        ),
        ...where,
        dryRun,
      }),
      annotations: change,
      run: ({ prune, ...rest }) =>
        ws.organize({ ...at(rest), ...(prune === undefined ? {} : { prune }) }),
    }),
    undo: op({
      description:
        "Take back the last change to that machine's window (steps whose tab changed since are skipped and listed).",
      input: s.object({ ...where, dryRun }),
      annotations: change,
      run: (given) => ws.undo(at(given)),
    }),
    redo: op({
      description: "Apply again the change undo last took back.",
      input: s.object({ ...where, dryRun }),
      annotations: change,
      run: (given) => ws.redo(at(given)),
    }),
  };
};
