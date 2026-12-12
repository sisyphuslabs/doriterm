// `dt.browser.zoom`: a browser pane's page zoom, `props.zoom` on its `doriterm.browser` block
// (sisyphuslabs/doriterm#3272). The desktop app shows the page at it on every device and keeps it
// as the page navigates; undo takes it back like any pane change.
import { BROWSER_MOD } from "./browser-pane.ts";
import type { Change, Deps } from "./commit.ts";
import { DoritermError } from "./errors.ts";
import { patchPanelProps } from "./panel-props.ts";

/** The app's bounds (doriterm packages/protocol/src/panels/browser-zoom.ts, Chromium's page zoom). */
export const BROWSER_ZOOM = { min: 0.25, max: 5 } as const;

const acceptBrowser = (mod: string | undefined): string => {
  if (mod !== BROWSER_MOD) {
    throw new DoritermError(
      "usage",
      "that pane is no browser pane",
      "dt.browser.open(url) opens one and returns its pane",
    );
  }
  return "the browser pane";
};

export const browserZoom =
  (deps: Deps) =>
  (pane: string, factor: number, given: { readonly dryRun?: boolean } = {}): Promise<Change> => {
    if (!Number.isFinite(factor) || factor < BROWSER_ZOOM.min || factor > BROWSER_ZOOM.max) {
      throw new DoritermError(
        "usage",
        `zoom ${String(factor)} is out of range`,
        `pass a factor from ${BROWSER_ZOOM.min} to ${BROWSER_ZOOM.max} (1 is 100%)`,
      );
    }
    return patchPanelProps(
      deps,
      pane,
      { label: "browser zoom", props: { zoom: factor } },
      acceptBrowser,
      given.dryRun,
    );
  };
