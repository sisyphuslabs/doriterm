// A space's inspector column and its Files tab in the Doriterm window.
import type { Doriterm } from "../sdk.ts";
import { op } from "../vendor/surface/surface.ts";
import { s } from "../vendor/surface/schema.ts";

const at = {
  on: s.optional(
    s.string({ description: "Whose window: a machine from machines_list (default: local)." }),
  ),
  space: s.optional(s.string({ description: "A space by name or id (default: the first)." })),
};
const filesAt = {
  ...at,
  folder: s.optional(
    s.string({ description: "The folder Files lists (default: the space's folder)." }),
  ),
};
const paths = s.array(
  s.string({ description: "A path inside the Files folder, absolute or relative to it." }),
);
const defined = (given: object) =>
  Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined));
const write = { idempotent: true, destructive: false } as const;

export const inspectorOps = (dt: Doriterm) => ({
  state: op({
    description:
      "A space's inspector: open, tab, and its Files state (folder, expanded, selected, filter).",
    input: s.object(filesAt),
    annotations: { readOnly: true },
    run: (given) => dt.inspector.state(defined(given)),
  }),
  show: op({
    description: "Open a space's inspector on a tab: files, changes or worktrees (default files).",
    input: s.object({
      ...at,
      tab: s.optional(s.enum(["files", "changes", "worktrees"] as const)),
    }),
    annotations: write,
    run: (given) => dt.inspector.show(defined(given)),
  }),
  hide: op({
    description: "Close a space's inspector.",
    input: s.object(at),
    annotations: write,
    run: (given) => dt.inspector.hide(defined(given)),
  }),
});

export const inspectorFilesOps = (dt: Doriterm) => ({
  expand: op({
    description: "Open folders in the Files tree.",
    input: s.object({ paths, ...filesAt }),
    annotations: write,
    run: ({ paths: given, ...where }) => dt.files.expand(given, defined(where)),
  }),
  collapse: op({
    description: "Close folders in the Files tree.",
    input: s.object({ paths, ...filesAt }),
    annotations: write,
    run: ({ paths: given, ...where }) => dt.files.collapse(given, defined(where)),
  }),
  select: op({
    description: "Select files in the Files tree (replaces the selection).",
    input: s.object({ paths, ...filesAt }),
    annotations: write,
    run: ({ paths: given, ...where }) => dt.files.select(given, defined(where)),
  }),
  reveal: op({
    description:
      "Show a file in Files: opens the inspector on Files, every folder above the file, and selects it.",
    input: s.object({
      path: s.string({
        description: "A path inside the Files folder, absolute or relative to it.",
      }),
      ...filesAt,
    }),
    annotations: write,
    run: ({ path, ...where }) => dt.files.reveal(path, defined(where)),
  }),
  filter: op({
    description: "Filter the Files tree by a query; an empty query clears the filter.",
    input: s.object({ query: s.string(), ...filesAt }),
    annotations: write,
    run: ({ query, ...where }) => dt.files.filter(query, defined(where)),
  }),
});
