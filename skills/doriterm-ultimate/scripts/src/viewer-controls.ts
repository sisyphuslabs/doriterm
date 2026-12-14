// What a person does inside a viewer, as the viewer block's props the app already follows
// (docs/design/panels.md; doriterm `ViewerState`): zoom, rotation, a PDF's page. Each change is a
// `tab.root` write like any pane change, so dt.workspace.undo() takes a view change back too.
import type { Change, Deps } from "./commit.ts";
import { DoritermError } from "./errors.ts";
import { patchPanelProps, type Accept, type Patch as PanelPatch } from "./panel-props.ts";
import { asOfMod, paneOf, viewersIn, type Viewer, type ViewerAs } from "./viewer-model.ts";
import { readDoc, viewOf } from "./doc.ts";

export type Zoom = number | "fit" | "actual";
export type Rotation = 0 | 90 | 180 | 270;

const usage = (what: string, hint: string) => new DoritermError("usage", what, hint);
const unsupported = (what: string, hint: string) =>
  new DoritermError("unsupported", what, hint, "unsupported");

/** The app's zoom bounds (apps/web/src/viewer/viewer-zoom.ts): it draws any factor in them. */
export const ZOOM_RANGE = { min: 0.1, max: 8 } as const;
const ROTATIONS: readonly Rotation[] = [0, 90, 180, 270];

const checkZoom = (zoom: Zoom): Zoom => {
  if (zoom === "fit" || zoom === "actual") return zoom;
  if (!Number.isFinite(zoom) || zoom < ZOOM_RANGE.min || zoom > ZOOM_RANGE.max) {
    throw usage(
      `zoom ${String(zoom)} is out of range`,
      `pass "fit", "actual" or a factor from ${ZOOM_RANGE.min} to ${ZOOM_RANGE.max} (1 is 100%)`,
    );
  }
  return zoom;
};

export type Patch = PanelPatch & { readonly kinds: readonly ViewerAs[] };

const acceptViewer =
  (patch: Patch): Accept =>
  (mod) => {
    const as = asOfMod(mod);
    if (as === undefined) throw usage(`that pane is no file viewer`, "dt.viewer.list() names them");
    if (!patch.kinds.includes(as)) {
      throw unsupported(
        `the ${as} viewer has no ${patch.label}`,
        `${patch.label} works in: ${patch.kinds.join(", ")}`,
      );
    }
    return `the ${as} viewer`;
  };

/** Writes `patch` into the viewer at `pane` (a control it has, or `unsupported`) as one journaled pane change. */
export const patchViewer = (
  deps: Deps,
  pane: string,
  patch: Patch,
  dryRun?: boolean,
): Promise<Change> =>
  patchPanelProps(
    deps,
    pane,
    {
      label: `viewer ${patch.label}`,
      props: patch.props,
      ...(patch.drop === undefined ? {} : { drop: patch.drop }),
    },
    acceptViewer(patch),
    dryRun,
  );

/** `dt.viewer` calls that change what an open viewer shows; each takes a pane from `dt.viewer.list()`. */
export const viewerControls = (deps: Deps) => {
  const change = (pane: string, patch: Patch, dryRun?: boolean) =>
    patchViewer(deps, pane, patch, dryRun);
  return {
    /** One viewer as `dt.viewer.list()` returns it; its `props` carry zoom, rotate, page. */
    state: async (pane: string): Promise<Viewer> => {
      const at = paneOf(pane);
      const all = viewersIn(at.machine, viewOf((await readDoc(deps.rpc, at.machine)).value));
      const found = all.find((each) => each.pane.endsWith(`/${at.pane}`));
      if (found === undefined)
        throw new DoritermError("missing", `no viewer ${pane}`, "dt.viewer.list() names them");
      return found;
    },
    setZoom: async (pane: string, zoom: Zoom, given: { readonly dryRun?: boolean } = {}) =>
      change(
        pane,
        { label: "zoom", kinds: ["image", "pdf"], props: { zoom: checkZoom(zoom) } },
        given.dryRun,
      ),
    rotate: async (pane: string, to: Rotation, given: { readonly dryRun?: boolean } = {}) => {
      if (!ROTATIONS.includes(to))
        throw usage(`rotate ${String(to)}`, "pass 0, 90, 180 or 270 (clockwise)");
      return change(
        pane,
        { label: "rotation", kinds: ["image"], props: { rotate: to } },
        given.dryRun,
      );
    },
    gotoPage: async (pane: string, page: number, given: { readonly dryRun?: boolean } = {}) => {
      if (!Number.isInteger(page) || page < 1)
        throw usage(`page ${String(page)}`, "pages count from 1");
      return change(pane, { label: "page", kinds: ["pdf"], props: { page } }, given.dryRun);
    },
  };
};
