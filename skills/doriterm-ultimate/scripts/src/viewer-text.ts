// Reading controls of a viewer, as its props (doriterm `ViewerState`): `scroll` ({ line } or
// { x, y }), `wrap` and `find`. The viewer reveals the line, wraps, and marks the matches.
import type { Change, Deps } from "./commit.ts";
import { DoritermError } from "./errors.ts";
import { fileCalls } from "./machine-files.ts";
import { onOf } from "./rpc.ts";
import { patchViewer, viewerControls } from "./viewer-controls.ts";
import { paneOf } from "./viewer-model.ts";

export type Scroll = { readonly line: number } | { readonly x: number; readonly y: number };
export type FindMatch = { readonly line: number; readonly text: string };
export type Found = Change & {
  /** Every line holding `query` (text viewers); a PDF viewer finds and marks its own. */
  readonly matches?: readonly FindMatch[];
};

type DryRun = { readonly dryRun?: boolean };

const usage = (what: string, hint: string) => new DoritermError("usage", what, hint);

const checkLine = (line: number): number => {
  if (!Number.isInteger(line) || line < 1)
    throw usage(`line ${String(line)}`, "lines count from 1");
  return line;
};

/** The lines of `text` that hold `query`, ignoring case, as a person's find does. */
export const findLines = (text: string, query: string): readonly FindMatch[] => {
  const wanted = query.toLowerCase();
  return text
    .split("\n")
    .flatMap((line, at) =>
      line.toLowerCase().includes(wanted) ? [{ line: at + 1, text: line }] : [],
    );
};

export const viewerText = (deps: Deps) => {
  const state = viewerControls(deps).state;
  const scrollTo = async (pane: string, to: Scroll, given: DryRun = {}): Promise<Change> => {
    if ("line" in to) {
      return patchViewer(
        deps,
        pane,
        { label: "line", kinds: ["text"], props: { scroll: { line: checkLine(to.line) } } },
        given.dryRun,
      );
    }
    if (!(to.x >= 0 && to.y >= 0))
      throw usage(`scroll ${to.x}, ${to.y}`, "x and y are pixels from 0");
    return patchViewer(
      deps,
      pane,
      { label: "scroll", kinds: ["text", "image"], props: { scroll: { x: to.x, y: to.y } } },
      given.dryRun,
    );
  };
  return {
    scrollTo,
    gotoLine: (pane: string, line: number, given: DryRun = {}) => scrollTo(pane, { line }, given),
    wrap: async (pane: string, on: boolean, given: DryRun = {}) =>
      patchViewer(
        deps,
        pane,
        { label: "wrap", kinds: ["text"], props: { wrap: on } },
        given.dryRun,
      ),
    /**
     * Marks `query` in a text or PDF viewer; a text viewer also moves to the first matching line and
     * the call returns every matching line. An empty query clears the find.
     */
    find: async (pane: string, query: string, given: DryRun = {}): Promise<Found> => {
      if (query === "") {
        return patchViewer(
          deps,
          pane,
          { label: "find", kinds: ["text", "pdf"], props: {}, drop: ["find"] },
          given.dryRun,
        );
      }
      const viewer = await state(pane);
      if (viewer.as !== "text") {
        return patchViewer(
          deps,
          pane,
          { label: "find", kinds: ["text", "pdf"], props: { find: query } },
          given.dryRun,
        );
      }
      const at = paneOf(pane);
      const files = fileCalls(deps.rpc, onOf(viewer.from ?? at.machine));
      const matches = findLines(await files.read(viewer.path), query);
      const first = matches[0];
      const props =
        first === undefined ? { find: query } : { find: query, scroll: { line: first.line } };
      const change = await patchViewer(
        deps,
        pane,
        { label: "find", kinds: ["text"], props },
        given.dryRun,
      );
      return { ...change, matches };
    },
  };
};
