// The Changes inspector's diff for a file of a space's work tree.
import type { Doriterm } from "../sdk.ts";
import { op } from "../vendor/surface/surface.ts";
import { s } from "../vendor/surface/schema.ts";

const defined = (given: object) =>
  Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined));

export const gitOps = (dt: Doriterm) => ({
  show: op({
    description:
      "Show a file's diff as the Changes inspector does: the space's inspector opens on Changes with the file selected, and the diff shows in one diff pane (beside a pane, or its own tab; an open diff pane is reused). workspace_undo takes the pane back.",
    input: s.object({
      path: s.string({
        description: "A path in the work tree, relative to it or absolute inside it.",
      }),
      on: s.optional(s.string({ description: "Whose window (default: local)." })),
      space: s.optional(s.string({ description: "A space by name or id (default: the first)." })),
      folder: s.optional(s.string({ description: "The work tree (default: the space's folder)." })),
      mode: s.optional(s.enum(["inline", "split"] as const)),
      beside: s.optional(s.string({ description: "A pane to split for a new diff pane." })),
      side: s.optional(s.enum(["left", "right", "up", "down"] as const)),
      asked: s.optional(
        s.string({ description: "The person's words, to split a tab showing their terminal." }),
      ),
      dryRun: s.optional(s.boolean()),
    }),
    annotations: { idempotent: true, destructive: false },
    run: ({ path, ...given }) => dt.git.show(path, defined(given)),
  }),
});
