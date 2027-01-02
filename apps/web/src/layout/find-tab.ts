import type { LayoutPane, LayoutTab } from "./layout-model.ts";

/** What the person is told when a tab shares its id with another, so the picked one cannot be told apart (#5388). */
export const TAB_NOT_TOLD_APART =
  "This tab could not be told apart from another with the same id, so it was not closed.";

/** The id two tabs sharing a key are told apart by (their spot), or undefined when the key is already unique (#5388). */
export const tabInstanceOf = (tab: Pick<LayoutTab, "key" | "spot">): string | undefined =>
  tab.spot !== undefined && tab.spot.of > 1 ? `${tab.key}#${tab.spot.of}.${tab.spot.at}` : undefined;

/** What the strip and close callbacks name a tab by: its instance when its key is shared, else its key (#5388). */
export const tabInstance = (tab: Pick<LayoutTab, "key" | "spot">): string => tabInstanceOf(tab) ?? tab.key;

/** The one tab `id` names: an instance first, else a key while only one tab has it (#5388). */
export function findTabByKeyOrInstance<T extends Pick<LayoutTab, "key" | "spot">>(
  tabs: readonly T[],
  id: string,
): T | undefined {
  const exact = tabs.find((tab) => tabInstanceOf(tab) === id);
  if (exact !== undefined) return exact;
  const byKey = tabs.filter((tab) => tab.key === id);
  return byKey.length === 1 ? byKey[0] : undefined;
}

export function findTerminal(tabs: readonly LayoutTab[], address: string): { tab: LayoutTab; pane: LayoutPane } | null {
  for (const tab of tabs) {
    const pane = tab.panes.find((each) => each.address === address);
    if (pane !== undefined) return { tab, pane };
  }
  return null;
}
