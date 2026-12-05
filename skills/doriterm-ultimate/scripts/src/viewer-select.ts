// Selecting and copying text in a text viewer: the selection is the viewer's `selection` prop,
// `{ startLine, endLine }` (1-based, inclusive), which the viewer marks; copy returns those lines,
// read through hc on the file's machine.
import type { Change, Deps } from "./commit.ts";
import { DoritermError } from "./errors.ts";
import { count, rawOf } from "./json.ts";
import { fileCalls } from "./machine-files.ts";
import { onOf } from "./rpc.ts";
import { patchViewer, viewerControls } from "./viewer-controls.ts";
import { paneOf } from "./viewer-model.ts";

export type LineRange = { readonly startLine: number; readonly endLine: number };

const usage = (what: string, hint: string) => new DoritermError("usage", what, hint);

const checkRange = (range: LineRange): LineRange => {
  const { startLine, endLine } = range;
  if (
    !Number.isInteger(startLine) ||
    !Number.isInteger(endLine) ||
    startLine < 1 ||
    endLine < startLine
  ) {
    throw usage(
      `lines ${String(startLine)}..${String(endLine)}`,
      "pass whole lines from 1, startLine <= endLine",
    );
  }
  return { startLine, endLine };
};

const rangeOf = (value: unknown): LineRange | undefined => {
  const raw = rawOf(value);
  const startLine = count(raw, "startLine");
  const endLine = count(raw, "endLine");
  return startLine === undefined || endLine === undefined ? undefined : { startLine, endLine };
};

export const viewerSelect = (deps: Deps) => {
  const state = viewerControls(deps).state;
  return {
    /** Selects whole lines of a text viewer (null clears the selection). */
    select: async (
      pane: string,
      range: LineRange | null,
      given: { readonly dryRun?: boolean } = {},
    ): Promise<Change> =>
      range === null
        ? patchViewer(
            deps,
            pane,
            { label: "selection", kinds: ["text"], props: {}, drop: ["selection"] },
            given.dryRun,
          )
        : patchViewer(
            deps,
            pane,
            { label: "selection", kinds: ["text"], props: { selection: { ...checkRange(range) } } },
            given.dryRun,
          ),
    /** The selected text of a text viewer, or of `range` when given; "" when nothing is selected. */
    copy: async (pane: string, range?: LineRange): Promise<string> => {
      const viewer = await state(pane);
      if (viewer.as !== "text") {
        throw new DoritermError(
          "unsupported",
          `the ${viewer.as} viewer has no text to copy`,
          "copy works in text viewers",
          "unsupported",
        );
      }
      const lines = range === undefined ? rangeOf(viewer.props["selection"]) : checkRange(range);
      if (lines === undefined) return "";
      const files = fileCalls(deps.rpc, onOf(viewer.from ?? paneOf(pane).machine));
      return files.read(viewer.path, lines);
    },
  };
};
