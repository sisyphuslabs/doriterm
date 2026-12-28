// `dt.browser.open`: a web page as a browser pane of the window (a `doriterm.browser` block,
// `{ url }`), as clicking a link that opens in the browser pane does: dt.panes.open with kind
// browser. The desktop app shows the page; drive it with dt.browser.connect.
import type { Change, Deps } from "./commit.ts";
import { checkOptions } from "./dialect/refusals.ts";
import { fail } from "./errors.ts";
import { PLACE, windowOf, type PanelPlace } from "./panel-open.ts";
import { specOf } from "./pane-kinds.ts";
import { openPane } from "./panes-api.ts";

export type BrowserOpen = PanelPlace & { readonly on?: string; readonly dryRun?: boolean };
export type BrowserOpened = Change & { readonly pane: string };

/** Opens `url` (http or https) in a browser pane, once: a pane already showing it is kept. */
export const browserOpen =
  (deps: Deps) =>
  async (url: string, given: BrowserOpen = {}): Promise<BrowserOpened> => {
    checkOptions(fail, "browser.open", given, [...PLACE, "on", "dryRun"]);
    const machine = windowOf(given);
    return openPane(deps, {
      machine,
      spec: specOf({ kind: "browser", url }, machine),
      place: given,
      label: `open ${url}`,
      dryRun: given.dryRun,
    });
  };
