// Browser panes of the Doriterm window.
import type { Doriterm } from "../sdk.ts";
import { op } from "../vendor/surface/surface.ts";
import { s } from "../vendor/surface/schema.ts";

const defined = (given: object) =>
  Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined));

export const browserOps = (dt: Doriterm) => ({
  open: op({
    description:
      "Open a web page (http or https) in a browser pane, beside a pane or in its own tab, as a link set to open in the browser pane does; a pane already showing that page is kept. Returns its pane address (drive it with dt.browser.connect). workspace_undo takes it back.",
    input: s.object({
      url: s.string({ description: "An http:// or https:// address." }),
      on: s.optional(s.string({ description: "Whose window (default: local)." })),
      beside: s.optional(
        s.string({ description: "A pane to split; without it the page gets its own tab." }),
      ),
      side: s.optional(s.enum(["left", "right", "up", "down"] as const)),
      space: s.optional(
        s.string({ description: "The space a new tab goes to (default: the first)." }),
      ),
      asked: s.optional(
        s.string({ description: "The person's words, to split a tab showing their terminal." }),
      ),
      dryRun: s.optional(s.boolean()),
    }),
    annotations: { idempotent: true, destructive: false },
    run: ({ url, ...given }) => dt.browser.open(url, defined(given)),
  }),
  zoom: op({
    description:
      "Set a browser pane's page zoom (props.zoom on its doriterm.browser block): the desktop app shows the page at that factor on every device and keeps it as the page navigates. workspace_undo takes it back.",
    input: s.object({
      pane: s.string({
        description: "The pane address, <machine>/<tab>/<pane>, as dt.browser.open returns it.",
      }),
      factor: s.number({ description: "0.25 to 5; 1 is 100%." }),
      dryRun: s.optional(s.boolean()),
    }),
    annotations: { idempotent: true, destructive: false },
    run: ({ pane, factor, dryRun }) => dt.browser.zoom(pane, factor, defined({ dryRun })),
  }),
});
