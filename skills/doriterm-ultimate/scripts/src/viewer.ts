// File viewers (sisyphuslabs/doriterm#3091, docs/design/panels.md): a viewer is a layout block
// `{ mod: "doriterm.file" | "doriterm.image" | "doriterm.pdf", props: { path, on? } }`. Opening and
// closing one is a journaled window write like every dt.workspace call, so the app draws it on
// every device and dt.workspace.undo() takes it back. open, close and list are dt.panes' own.
import { commit, type Change, type Deps } from "./commit.ts";
import type { PanelPlace } from "./panel-open.ts";
import { readDoc, viewOf } from "./doc.ts";
import { specOf, type PaneTarget } from "./pane-kinds.ts";
import { planClose } from "./pane-plan.ts";
import { openPane } from "./panes-api.ts";
import { viewerControls } from "./viewer-controls.ts";
import { viewerSelect } from "./viewer-select.ts";
import {
  AS_KIND,
  fileName,
  KINDS,
  paneOf,
  viewersIn,
  type Viewer,
  type ViewerAs,
} from "./viewer-model.ts";
import { viewerText } from "./viewer-text.ts";
import { LOCAL } from "./rpc.ts";

export type ViewerWindow = { readonly on?: string };
export type ViewerOpen = ViewerWindow &
  PanelPlace & {
    /** Which viewer; by default from the file's extension. */
    readonly as?: ViewerAs;
    /** The machine that holds the file (default: the window's own machine). */
    readonly from?: string;
    readonly dryRun?: boolean;
  };
export type ViewerOpened = Change & { readonly pane: string };

const VIEWERS = {
  kinds: KINDS.map((as) => AS_KIND[as]),
  what: "file viewer",
  hint: "close any pane with dt.panes.close",
};

const windowOf = (at: ViewerWindow): string => at.on ?? LOCAL;

/**
 * `dt.viewer`: the app's file viewers (text, image, PDF) as panes of a machine's window. `open`
 * shows a file once (an open viewer of the same file is kept), beside a pane or in its own tab;
 * `close` takes one out; `list` names every open viewer.
 */
export const viewerApi = (deps: Deps) => ({
  ...viewerControls(deps),
  ...viewerText(deps),
  ...viewerSelect(deps),
  open: async (path: string, given: ViewerOpen = {}): Promise<ViewerOpened> => {
    const machine = windowOf(given);
    const kind: PaneTarget["kind"] = given.as === undefined ? "viewer" : AS_KIND[given.as];
    const target = { kind, path, ...(given.from === undefined ? {} : { from: given.from }) };
    return openPane(deps, {
      machine,
      spec: specOf(target, machine),
      place: given,
      label: `open ${fileName(path)}`,
      dryRun: given.dryRun,
    });
  },
  close: (pane: string, given: { readonly asked?: string; readonly dryRun?: boolean } = {}) => {
    const at = paneOf(pane, LOCAL);
    return commit(deps, {
      machine: at.machine,
      label: `close viewer ${at.pane}`,
      plan: planClose(at.pane, given.asked, VIEWERS),
      dryRun: given.dryRun === true,
    });
  },
  list: async (at: ViewerWindow = {}): Promise<readonly Viewer[]> => {
    const machine = windowOf(at);
    return viewersIn(machine, viewOf((await readDoc(deps.rpc, machine)).value));
  },
});

export type ViewerApi = ReturnType<typeof viewerApi>;
