// File viewers (text, image, PDF) as panes of the Doriterm window: open, list, close.
import { DoritermError, type Doriterm } from "../sdk.ts";
import { op } from "../vendor/surface/surface.ts";
import { s } from "../vendor/surface/schema.ts";
import type { Rotation, Zoom } from "../src/viewer-controls.ts";

const on = s.optional(
  s.string({ description: "Whose window: a machine from machines_list (default: local)." }),
);
const dryRun = s.optional(s.boolean({ description: "Return the plan and write nothing." }));
const asked = s.optional(
  s.string({
    description:
      "The person's own words asking for this change; needed when the tab shows their terminal.",
  }),
);
const PANE = "A viewer's pane address (<machine>/<tab>/<pane>) from viewer_list, or its pane id.";

const defined = (given: object) =>
  Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined));

/** Both lines or neither: half a range is a mistake, not a wish to clear. */
const linesOf = (startLine: number | undefined, endLine: number | undefined) => {
  if (startLine === undefined && endLine === undefined) return undefined;
  if (startLine !== undefined && endLine !== undefined) return { startLine, endLine };
  throw new DoritermError(
    "usage",
    `only ${startLine === undefined ? "endLine" : "startLine"} was given`,
    "give startLine and endLine; the same number twice is one line",
  );
};

export const viewerOps = (dt: Doriterm) => ({
  open: op({
    description:
      "Open a file in the app's viewer (text, image or PDF by extension) beside a pane, or in its own tab; a viewer already showing that file is kept. Returns its pane address. workspace_undo takes it back.",
    input: s.object({
      path: s.string({ description: "An absolute path, or one under ~/, on the file's machine." }),
      on,
      as: s.optional(
        s.enum(["text", "image", "pdf"] as const, {
          description: "Which viewer (default: by the file's extension).",
        }),
      ),
      from: s.optional(
        s.string({ description: "The machine that holds the file (default: the window's own)." }),
      ),
      beside: s.optional(
        s.string({
          description:
            "A pane to split (its address, id or the terminal it shows); without it the viewer gets its own tab.",
        }),
      ),
      side: s.optional(
        s.enum(["left", "right", "up", "down"] as const, {
          description: "Which side of beside (default: right).",
        }),
      ),
      space: s.optional(
        s.string({ description: "The space a new tab goes to (default: the first)." }),
      ),
      asked,
      dryRun,
    }),
    annotations: { idempotent: true, destructive: false },
    run: ({ path, ...given }) => dt.viewer.open(path, defined(given)),
  }),
  list: op({
    description:
      "Every open file viewer of a window: pane address, viewer kind, path, space, tab and its props (zoom, page, ...).",
    input: s.object({ on }),
    annotations: { readOnly: true },
    run: (given) => dt.viewer.list(defined(given)),
  }),
  close: op({
    description:
      "Close a file viewer pane; its tab goes with it when it was the tab's only pane. workspace_undo takes it back.",
    input: s.object({ pane: s.string({ description: PANE }), asked, dryRun }),
    annotations: { idempotent: false, destructive: false },
    run: ({ pane, ...given }) => dt.viewer.close(pane, defined(given)),
  }),
  state: op({
    description: "One open viewer: its kind, path, tab and props (zoom, rotate, page, ...).",
    input: s.object({ pane: s.string({ description: PANE }) }),
    annotations: { readOnly: true },
    run: ({ pane }) => dt.viewer.state(pane),
  }),
  set_zoom: op({
    description:
      "Zoom an image or PDF viewer: a factor from 0.1 to 8 (1 is 100%), fit or actual. workspace_undo takes it back.",
    input: s.object({
      pane: s.string({ description: PANE }),
      zoom: s.json<Zoom>({
        anyOf: [{ type: "number" }, { type: "string", enum: ["fit", "actual"] }],
        description: "A factor from 0.1 to 8 (1 is 100%), or fit, or actual.",
      }),
      dryRun,
    }),
    annotations: { idempotent: true, destructive: false },
    run: ({ pane, zoom, ...given }) => dt.viewer.setZoom(pane, zoom, defined(given)),
  }),
  rotate: op({
    description:
      "Turn an image viewer to 0, 90, 180 or 270 degrees clockwise. workspace_undo takes it back.",
    input: s.object({
      pane: s.string({ description: PANE }),
      to: s.json<Rotation>({
        type: "integer",
        enum: [0, 90, 180, 270],
        description: "Degrees clockwise.",
      }),
      dryRun,
    }),
    annotations: { idempotent: true, destructive: false },
    run: ({ pane, to, ...given }) => dt.viewer.rotate(pane, to, defined(given)),
  }),
  goto_page: op({
    description: "Show a page of a PDF viewer (from 1). workspace_undo takes it back.",
    input: s.object({
      pane: s.string({ description: PANE }),
      page: s.integer({ description: "The page, from 1." }),
      dryRun,
    }),
    annotations: { idempotent: true, destructive: false },
    run: ({ pane, page, ...given }) => dt.viewer.gotoPage(pane, page, defined(given)),
  }),
  goto_line: op({
    description: "Move a text viewer to a line (from 1). workspace_undo takes it back.",
    input: s.object({
      pane: s.string({ description: PANE }),
      line: s.integer({ description: "From 1." }),
      dryRun,
    }),
    annotations: { idempotent: true, destructive: false },
    run: ({ pane, line, ...given }) => dt.viewer.gotoLine(pane, line, defined(given)),
  }),
  scroll_to: op({
    description:
      "Scroll a text or image viewer to pixels x, y from its top left. workspace_undo takes it back.",
    input: s.object({
      pane: s.string({ description: PANE }),
      x: s.number(),
      y: s.number(),
      dryRun,
    }),
    annotations: { idempotent: true, destructive: false },
    run: ({ pane, x, y, ...given }) => dt.viewer.scrollTo(pane, { x, y }, defined(given)),
  }),
  wrap: op({
    description: "Turn line wrapping of a text viewer on or off. workspace_undo takes it back.",
    input: s.object({ pane: s.string({ description: PANE }), on: s.boolean(), dryRun }),
    annotations: { idempotent: true, destructive: false },
    run: ({ pane, on: wrapped, ...given }) => dt.viewer.wrap(pane, wrapped, defined(given)),
  }),
  find: op({
    description:
      "Find text in a text or PDF viewer (ignoring case): the viewer marks it; a text viewer moves to the first match and the matching lines come back. An empty query clears the find.",
    input: s.object({ pane: s.string({ description: PANE }), query: s.string(), dryRun }),
    annotations: { idempotent: true, destructive: false },
    run: ({ pane, query, ...given }) => dt.viewer.find(pane, query, defined(given)),
  }),
  select: op({
    description:
      "Select whole lines of a text viewer for viewer_copy (the app does not mark them; viewer_goto_line shows a line); omit both lines to clear. workspace_undo takes it back.",
    input: s.object({
      pane: s.string({ description: PANE }),
      startLine: s.optional(s.integer({ description: "From 1." })),
      endLine: s.optional(s.integer({ description: "At least startLine." })),
      dryRun,
    }),
    annotations: { idempotent: true, destructive: false },
    run: ({ pane, startLine, endLine, ...given }) =>
      dt.viewer.select(pane, linesOf(startLine, endLine) ?? null, defined(given)),
  }),
  copy: op({
    description:
      "The selected text of a text viewer, or of the lines given, read on the file's machine; empty when nothing is selected.",
    input: s.object({
      pane: s.string({ description: PANE }),
      startLine: s.optional(s.integer()),
      endLine: s.optional(s.integer()),
    }),
    annotations: { readOnly: true },
    run: ({ pane, startLine, endLine }) => dt.viewer.copy(pane, linesOf(startLine, endLine)),
  }),
});
