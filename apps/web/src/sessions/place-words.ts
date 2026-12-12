import type { JsonObject } from "@doriface/protocol";
import { panesOf, tabsOf } from "@doriface/protocol/layout";

const HALVES = {
  row: ["left half", "right half"],
  column: ["top half", "bottom half"],
} as const;

/** Where a stopped terminal sat, in words: "was in tab api, left half". Undefined when no tab of the doc shows it. */
export function placeWords(doc: JsonObject, local: string): string | undefined {
  const tabs = tabsOf(doc);
  for (const tab of tabs) {
    const panes = panesOf(tab.root);
    const index = panes.findIndex(({ terminal }) => terminal === local);
    if (index === -1) continue;
    // An unnamed tab is the number the strip shows for it: its place among its space's tabs.
    const number = tabs.filter((each) => each.space === tab.space).indexOf(tab) + 1;
    const name = ` ${tab.name === "" ? number : tab.name}`;
    const type = tab.root["type"];
    const halves = panes.length === 2 && (type === "row" || type === "column") ? HALVES[type] : undefined;
    const where = panes.length === 1 ? "" : `, ${halves?.[index] ?? `pane ${index + 1} of ${panes.length}`}`;
    return `was in tab${name}${where}`;
  }
  return undefined;
}
