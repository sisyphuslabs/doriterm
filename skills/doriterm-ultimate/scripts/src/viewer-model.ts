// The SDK's model of the app's file viewers: which panel kind draws a file, and every viewer of
// a window read from its layout document with its pane address `<machine>/<tab>/<pane>`.
import type { SpaceView } from "./doc.ts";
import { DoritermError } from "./errors.ts";
import { text, type Raw } from "./json.ts";
import { fileKindOf, fileName, VIEWER_MODS } from "./pane-kinds.ts";
import { panesIn } from "./pane-rows.ts";
import { LOCAL } from "./rpc.ts";

export { fileName, VIEWER_MODS };
export type ViewerAs = keyof typeof VIEWER_MODS;
export const KINDS: readonly ViewerAs[] = ["text", "image", "pdf"];

/** A viewer's `as` and its pane kind: `text` is the `file` kind. */
export const AS_KIND = { text: "file", image: "image", pdf: "pdf" } as const;
const asOfKind = (kind: string): ViewerAs | undefined => KINDS.find((as) => AS_KIND[as] === kind);

/** Which viewer the app draws a file in, by its extension. */
export const viewerAs = (path: string): ViewerAs => asOfKind(fileKindOf(path)) ?? "text";

export const asOfMod = (mod: string | undefined): ViewerAs | undefined =>
  KINDS.find((kind) => VIEWER_MODS[kind] === mod);

/** One open viewer: its pane address (`<machine>/<tab>/<pane>`), where it sits and what it shows. */
export type Viewer = {
  readonly pane: string;
  readonly as: ViewerAs;
  readonly path: string;
  /** The machine that holds the file, when it is not the window's own. */
  readonly from?: string;
  readonly space: string;
  readonly tab: string;
  /** Every prop as the app keeps it (zoom, page, scroll, root, git, ...). */
  readonly props: Raw;
};

export const LIST_VIEWERS = "dt.viewer.list() names each open viewer by its pane address";

/** A pane address's machine and pane id; a bare id or terminal is a pane of `on`'s window. */
export const paneOf = (
  target: string,
  on: string = LOCAL,
): { readonly machine: string; readonly pane: string } => {
  const parts = target.split("/");
  if (parts.length !== 3) return { machine: on, pane: target };
  const [machine = "", , pane = ""] = parts;
  if (machine === "" || pane === "")
    throw new DoritermError("usage", `${target} is not a pane address`, LIST_VIEWERS);
  return { machine, pane };
};

/** The viewers among a window's panes (dt.panes.list's rows of kind file, image and pdf). */
export const viewersIn = (machine: string, spaces: readonly SpaceView[]): readonly Viewer[] =>
  panesIn(machine, spaces).flatMap((row) => {
    const as = asOfKind(row.kind);
    if (as === undefined || row.target === null) return [];
    const from = text(row.props, "on");
    return [
      {
        pane: row.pane,
        as,
        path: row.target,
        ...(from === undefined ? {} : { from }),
        space: row.space,
        tab: row.tab,
        props: row.props,
      },
    ];
  });
