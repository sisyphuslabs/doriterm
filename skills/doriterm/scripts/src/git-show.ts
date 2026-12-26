// `dt.git.show`: what picking a file in the Changes inspector does (sisyphuslabs/doriterm#3129):
// the space's inspector opens on Changes with the file selected, and its diff shows in one
// `doriterm.changes` pane, `{ folder, path, mode, on? }` (dt.panes with kind diff). A diff pane
// already in the window shows the new file instead of a second one opening.
import type { Change, Deps } from "./commit.ts";
import { checkOptions } from "./dialect/refusals.ts";
import { idOf, readDoc, viewOf } from "./doc.ts";
import { fail } from "./errors.ts";
import { rawOf, type Raw } from "./json.ts";
import { asNode, blocksOf } from "./pane-tree.ts";
import { LOCAL } from "./rpc.ts";
import { editUiDoc } from "./ui-doc.ts";
import { PLACE, windowOf, type PanelPlace } from "./panel-open.ts";
import { CHANGES_MOD, diffModeOf, specOf, type DiffMode } from "./pane-kinds.ts";
import { openPane } from "./panes-api.ts";
import { relativePath, type inspectorApi } from "./inspector.ts";
import type { JsonObject } from "./vendor/doriterm-layout/json.ts";

type InspectorApi = ReturnType<typeof inspectorApi>;

export { CHANGES_MOD, type DiffMode };

export type GitShow = PanelPlace & {
  readonly on?: string;
  /** The space whose Changes it is, by name or id (default: the first). */
  readonly space?: string;
  /** The work tree (default: the space's folder). */
  readonly folder?: string;
  readonly mode?: DiffMode;
  readonly dryRun?: boolean;
};
export type GitShown = Change & { readonly pane: string; readonly path: string };

const withChanges = (ui: Raw, space: string, changes: JsonObject): Raw => {
  const all = rawOf(ui["inspector"]);
  const before = rawOf(all[space]);
  const next = {
    ...before,
    open: true,
    tab: "changes",
    changes: { ...rawOf(before["changes"]), ...changes },
  };
  return { ...ui, inspector: { ...all, [space]: next } };
};

/** What the diff pane at `address` shows now: its folder, path and mode. */
const diffIn = async (deps: Deps, address: string): Promise<JsonObject | undefined> => {
  const [machine = LOCAL, tabId, paneId] = address.split("/");
  const { value } = await readDoc(deps.rpc, machine);
  const tab = viewOf(value)
    .flatMap((space) => space.tabs)
    .find((each) => each.id === tabId);
  const root = asNode(tab?.raw["root"]);
  const block = root && blocksOf(root).find((each) => idOf(each) === paneId);
  const { folder, path, mode } = rawOf(rawOf(block?.["content"])["props"]);
  if (typeof folder !== "string" || typeof path !== "string" || typeof mode !== "string")
    return undefined;
  return { folder, path, mode };
};

/** Shows `path`'s diff (relative to the work tree, or absolute inside it) in Changes and in a diff pane. */
export const gitShow =
  (deps: Deps, inspector: InspectorApi) =>
  async (path: string, given: GitShow = {}): Promise<GitShown> => {
    checkOptions(fail, "git.show", given, [...PLACE, "on", "folder", "mode", "dryRun"]);
    const mode = diffModeOf(given.mode);
    const at = {
      on: windowOf(given),
      ...(given.space === undefined ? {} : { space: given.space }),
      ...(given.folder === undefined ? {} : { folder: given.folder }),
    };
    const state = await inspector.files.state(at);
    const folder = state.files.folder;
    const relative = relativePath(folder, path);
    const [machine = LOCAL, spaceId = ""] = state.address.split("/");
    const shown = await openPane(deps, {
      machine,
      spec: specOf({ kind: "diff", folder, path: relative, mode }, machine),
      place: given,
      label: `show diff ${relative}`,
      dryRun: given.dryRun,
    });
    if (given.dryRun !== true) {
      // Another show may have taken the pane since. Read after the document it writes, the pane's file
      // is the last one shown when this write lands, and the write is made anew when another came first.
      await editUiDoc(deps.rpc, machine, async (ui) => {
        const now = await diffIn(deps, shown.pane);
        const mine = { folder, path: relative, mode };
        return withChanges(ui, spaceId, now?.["folder"] === folder ? now : mine);
      });
    }
    return { ...shown, path: relative };
  };

export type GitApi = { readonly show: ReturnType<typeof gitShow> };
