// A panel's view state is its block's props (doriterm docs/design/panels.md): every client draws
// what they say. A change is a `tab.root` write like any pane change, so dt.workspace.undo() takes
// it back. Shared by the viewers' controls and the browser pane's.
import { commit, type Change, type Deps, type Plan, type Snapshot } from "./commit.ts";
import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail } from "./errors.ts";
import { rawOf, text, sameJson } from "./json.ts";
import { findPane } from "./panes.ts";
import { isJsonObject, type JsonObject } from "./vendor/doriterm-layout/json.ts";
import { idOf } from "./vendor/doriterm-layout/layout/node.ts";
import { pathTo, replaceAt } from "./vendor/doriterm-layout/layout/tree.ts";
import { paneOf } from "./viewer-model.ts";

export type Patch = {
  readonly label: string;
  readonly props: JsonObject;
  /** Props to remove (a cleared find). */
  readonly drop?: readonly string[];
};

export type DryRun = { readonly dryRun?: boolean };

/** Names the panel for notes ("the pdf viewer"), or throws when this panel kind has no such control. */
export type Accept = (mod: string | undefined) => string;

const planPatch =
  (pane: string, patch: Patch, accept: Accept) =>
  (snap: Snapshot): Plan => {
    const found = findPane(snap, pane);
    const content = rawOf(found.block["content"]);
    const noun = accept(text(content, "mod"));
    const raw = content["props"];
    const before: JsonObject = isJsonObject(raw) ? raw : {};
    const drop = patch.drop ?? [];
    const kept = Object.fromEntries(Object.entries(before).filter(([key]) => !drop.includes(key)));
    const props: JsonObject = { ...kept, ...patch.props };
    if (sameJson(props, before)) {
      return { ops: [], notes: [`${noun} already shows that ${patch.label}`] };
    }
    const path = pathTo(found.root, idOf(found.block));
    if (path === null)
      throw new DoritermError(
        "usage",
        `pane ${pane} is not in its tab`,
        "dt.workspace.spaces() names the panes",
      );
    const to = replaceAt(found.root, path, (block) => ({
      ...block,
      content: { ...content, props },
    }));
    return { ops: [{ kind: "tab.root", tab: found.tab.id, from: found.root, to }], notes: [] };
  };

/** Writes `patch` into the props of the panel at `pane` (if `accept` takes its kind) as one journaled pane change. */
export const patchPanelProps = async (
  deps: Deps,
  pane: string,
  patch: Patch,
  accept: Accept,
  given: DryRun,
): Promise<Change> => {
  checkOptions(fail, patch.label, given, ["dryRun"]);
  const at = paneOf(pane);
  return commit(deps, {
    machine: at.machine,
    label: patch.label,
    plan: planPatch(at.pane, patch, accept),
    dryRun: given.dryRun === true,
  });
};
