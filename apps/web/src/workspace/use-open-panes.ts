import { DEVICES_MOD } from "@doriface/protocol/layout";
import { BROWSER_MOD } from "../browser/browser-kind.ts";
import { viaOf } from "../browser/browser-route.ts";
import { CHANGES_MOD } from "../changes/changes-kind.ts";
import { fileName, VIEWER_MODS, viewerKind } from "../viewer/viewer-kind.ts";
import { samePanelTarget } from "./layout-model.ts";
import type { Layout } from "./use-layout.ts";
import { useStableCallback } from "./use-stable-callback.ts";

/**
 * Where each kind of pane opens, by one rule (#3330): from a pane (a link in a terminal's output, a file in Files) it goes
 * beside the focused pane; from the app itself (the tab strip's +, the palette, the sidebar) it is a tab of its own.
 */
export interface OpenPanes {
  readonly openDevices: (() => void) | undefined;
  /** A web link from a terminal: beside it. */
  readonly openUrl: (url: string, on: string | null) => void;
  /** A file from a pane (a terminal link, Files): beside it, scrolled to `line` when given. */
  readonly openFile: (path: string, on: string | null, line?: number) => void;
  /** A file picked from the app (+ File, Open file): a tab of its own. */
  readonly openFileTab: (path: string, on: string | null) => void;
  /** A changed file's diff picked from the app (+ Diff): a tab of its own. */
  readonly openDiffTab: (folder: string, path: string, on: string | null) => void;
}

const where = (on: string | null) => (on === null ? {} : { on });

export function useOpenPanes(layout: Layout): OpenPanes {
  const openDevices = useStableCallback(() => void layout.openPanel(DEVICES_MOD, "Devices"));
  const openUrl = useStableCallback((url: string, on: string | null) => {
    const via = viaOf(url, on);
    void layout.openPanel(BROWSER_MOD, new URL(url).host, via === null ? { url } : { url, via }, { beside: true });
  });
  const openFile = useStableCallback(
    (path: string, on: string | null, line?: number) =>
      void layout.openPanel(
        VIEWER_MODS[viewerKind(path)],
        fileName(path),
        { path, ...where(on), ...(line === undefined ? {} : { scroll: { line } }) },
        { beside: true },
      ),
  );
  const openFileTab = useStableCallback(
    (path: string, on: string | null) =>
      void layout.openPanel(VIEWER_MODS[viewerKind(path)], fileName(path), { path, ...where(on) }),
  );
  const openDiffTab = useStableCallback(
    (folder: string, path: string, on: string | null) =>
      void layout.openPanel(CHANGES_MOD, fileName(path), { folder, path, ...where(on) }),
  );
  // Opening the hub selects an existing local pane or writes a new one to the local layout.
  const canOpenDevices =
    layout.layoutOf(null)?.readOnly === null ||
    layout.tabs.some(
      (tab) =>
        tab.machine === null &&
        tab.panes.some((pane) => pane.mod === DEVICES_MOD && samePanelTarget(pane.props, undefined)),
    );
  return { openDevices: canOpenDevices ? openDevices : undefined, openUrl, openFile, openFileTab, openDiffTab };
}
