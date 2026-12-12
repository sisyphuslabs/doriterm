import type { JsonObject } from "@doriface/protocol";
import { editTab, panesOf, replacePane, tabsOf, terminalBlock } from "@doriface/protocol/layout";

export interface RestoredPlace {
  readonly doc: JsonObject;
  readonly tab: string;
  readonly pane: string;
}

/**
 * The layout with the restored terminal in the pane its stopped one held, so it comes back in its old tab and half.
 * Null when no pane shows the stopped terminal; the caller then opens the new one as a tab of its own.
 */
export function restoreInPlace(doc: JsonObject, stopped: string, restored: string): RestoredPlace | null {
  for (const { id: tab, root } of tabsOf(doc)) {
    const pane = panesOf(root).find(({ terminal }) => terminal === stopped)?.id;
    if (pane === undefined) continue;
    const next = editTab(doc, tab, (node) => replacePane(node, pane, terminalBlock(pane, restored)));
    if (next !== null) return { doc: next, tab, pane };
  }
  return null;
}
