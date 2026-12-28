// The one planner behind every pane write: open a pane of any kind (beside a pane, or a tab of its
// own, reusing the pane that already shows the target) and close one. dt.panes calls it, and so do
// dt.viewer, dt.browser, dt.devices, dt.git.show and dt.workspace's split and hidePane.
import type { Plan, Snapshot } from "./commit.ts";
import { DoritermError, NEXT_STEP } from "./errors.ts";
import { rawOf, sameJson } from "./json.ts";
import { tabNameOf as terminalTabName } from "./project.ts";
import { placePanel, type PanelPlace } from "./panel-open.ts";
import {
  contentOf,
  readBlock,
  reuses,
  shownNote,
  tabNameOf,
  type PaneKind,
  type PaneSpec,
} from "./pane-kinds.ts";
import { asNode, blocksOf, type Node } from "./pane-tree.ts";
import { findPane, mayChange, without } from "./panes.ts";
import { liveTerminal, notOurs } from "./targets.ts";
import { isProtected } from "./terminals.ts";
import { freshId, idOf } from "./vendor/doriterm-layout/layout/node.ts";
import { pathTo, replaceAt } from "./vendor/doriterm-layout/layout/tree.ts";

/** What to do when the target is already shown: keep that pane (the app's way), or refuse. */
export type WhenShown = "keep" | "refuse";

const checkTerminal = (
  snap: Snapshot,
  terminal: string,
  machine: string,
  asked: string | undefined,
) => {
  const live = liveTerminal(snap, terminal, machine);
  if (isProtected(live) && asked === undefined) {
    throw new DoritermError(
      "protected",
      `${terminal} is the person's own terminal; refusing to show it`,
      "show it only when the person asked: pass their words in { asked }",
    );
  }
  return live;
};

/** The plan that shows `spec` in `machine`'s window; `out.pane` gets the pane's address. */
export const planOpen =
  (
    machine: string,
    spec: PaneSpec,
    place: PanelPlace,
    out: { pane: string },
    whenShown: WhenShown = "keep",
  ) =>
  (snap: Snapshot): Plan => {
    const live =
      spec.kind === "terminal"
        ? checkTerminal(snap, spec.terminal, machine, place.asked)
        : undefined;
    for (const space of snap.spaces) {
      for (const tab of space.tabs) {
        const root = asNode(tab.raw["root"]);
        const shown = root === undefined ? undefined : blocksOf(root).find((b) => reuses(spec, b));
        if (root === undefined || shown === undefined) continue;
        if (whenShown === "refuse") {
          throw new DoritermError(
            "usage",
            shownNote(spec, space, tab.name || tab.id),
            "move it with movePane",
          );
        }
        out.pane = `${machine}/${tab.id}/${idOf(shown)}`;
        const kept: Plan = { ops: [], notes: [shownNote(spec, space, tab.name)] };
        // The window's one diff pane shows the new file instead of a second pane opening.
        const content = contentOf(spec);
        const path = pathTo(root, idOf(shown));
        if (spec.kind !== "diff" || path === null) return kept;
        if (sameJson(rawOf(rawOf(shown["content"])["props"]), content["props"])) return kept;
        // What a person reads beside their own terminal stays: the file gets a pane elsewhere.
        if (place.asked === undefined && notOurs(snap, tab.terminals) !== undefined) continue;
        const to = replaceAt(root, path, (block) => ({ ...block, content }));
        return { ops: [{ kind: "tab.root", tab: tab.id, from: root, to }], notes: [] };
      }
    }
    const block: Node = { id: freshId("p"), type: "block", content: contentOf(spec) };
    const name = live === undefined ? tabNameOf(spec) : (terminalTabName(live) ?? tabNameOf(spec));
    const placed = placePanel(snap, machine, block, name, place);
    out.pane = placed.pane;
    return placed.plan;
  };

/**
 * The plan that takes a pane out of its tab (the tab goes with its last pane); a terminal keeps
 * running. `only` limits which kinds this call closes, with the hint a refusal gives.
 */
export const planClose =
  (
    pane: string,
    asked: string | undefined,
    only?: { readonly kinds: readonly PaneKind[]; readonly what: string; readonly hint: string },
  ) =>
  (snap: Snapshot): Plan => {
    const found = findPane(snap, pane);
    const read = readBlock(found.block);
    if (only !== undefined && !only.kinds.some((kind) => kind === read.kind))
      throw new DoritermError("usage", `pane ${pane} is no ${only.what}`, only.hint);
    const live = read.kind === "terminal" ? snap.terminals.get(read.target ?? "") : undefined;
    if (live !== undefined && isProtected(live)) {
      throw new DoritermError(
        "protected",
        `${read.target} is the person's own terminal; refusing to hide it`,
        NEXT_STEP.protected,
      );
    }
    mayChange(snap, found.tab, asked, "close a pane of");
    return { ops: without(found), notes: [] };
  };
