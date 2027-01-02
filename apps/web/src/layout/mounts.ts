import { type MachineIds, tabKey as terminalKey } from "../roster/tab-keys.ts";
import type { LayoutPane, LayoutTab } from "./layout-model.ts";

/** Where a view is mounted: its tab's panel key and its pane's key. */
export interface Mount {
  readonly tab: string;
  readonly pane: string;
}

/** What keepMounts remembers from one render to the next. */
export interface Mounts {
  /**
   * Terminals shown in a tab of no document (transient or loose), by what each is remembered by (tab-keys.ts): where
   * their views are mounted. Not by address: a machine renamed in the render that first shows the document tab must not
   * hide the view it takes over (#1775).
   */
  readonly shown: Map<string, Mount>;
  /**
   * Per document tab, decided when it first shows and kept for good (a tab's id is never reused): the view it took over
   * (its pane id and that mount), or none. A tab that drops out of a render and comes back keeps its decision.
   */
  readonly taken: Map<string, { readonly pane: string; readonly mount: Mount } | null>;
  /** Per terminal (by its tab-keys.ts key, as `shown`), where the document tab that showed it last was mounted, for a loose tab that outlives it. */
  readonly docs: Map<string, Mount>;
}

export const newMounts = (): Mounts => ({ shown: new Map(), taken: new Map(), docs: new Map() });

/** Where a document tab's pane is mounted after `keepMounts` decided its take-over. */
const mountOf = (tab: LayoutTab, pane: LayoutPane): Mount => ({
  tab: tab.mount ?? tab.key,
  pane: pane.mount ?? pane.id,
});

/** No machine listed: what tab-keys.ts remembers a terminal by before machine.list names its machine. */
const UNLISTED: MachineIds = { byName: new Map(), byId: new Map() };

/**
 * A document tab that takes over a terminal this screen showed in a tab of no document (the first live terminal shown
 * alone while its tab was still being written, or a loose tab) keeps that tab's panel and pane keys, so the terminal's
 * view is not mounted again: a remount drops the keys typed into it meanwhile (#381). Decided when the document tab
 * first shows and kept while it lives; nothing else changes, since tabs and panes are still named by `key` and `id`.
 *
 * The other way round too: a loose tab whose terminal a document tab showed until that tab went (a write that was not
 * saved, replaced by the document as the core holds it) keeps that tab's keys, so the view the person had open stays
 * mounted and selected (`pick` finds it by `mount`) instead of being drawn again as a new tab.
 */
export function keepMounts(tabs: readonly LayoutTab[], mounts: Mounts, ids: MachineIds): LayoutTab[] {
  const inUse = new Set(tabs.flatMap((tab) => (tab.transient ? [tab.key] : [])));
  for (const taken of mounts.taken.values()) if (taken !== null) inUse.add(taken.mount.tab);
  const present = new Set(tabs.map((tab) => tab.key));
  // A view recorded while its machine was not yet listed is remembered by the `name:` key; once the machine is listed
  // the same terminal's key is `id:`, so that render looks under both (#2107).
  const recordedAs = (address: string): string | undefined =>
    [terminalKey(address, ids), terminalKey(address, UNLISTED)].find((key) => mounts.shown.has(key));
  const kept = tabs.map((tab): LayoutTab => {
    if (tab.transient) {
      const pane = tab.panes[0];
      if (pane?.address == null) return tab;
      const shownAs = terminalKey(pane.address, ids);
      const went = mounts.docs.get(shownAs);
      const inherited = went !== undefined && !present.has(went.tab) ? went : undefined;
      mounts.shown.set(shownAs, inherited ?? { tab: tab.key, pane: pane.id });
      // Once its machine is listed, the `name:` record from before is stale: no later tab may take it (#2141).
      const unlisted = terminalKey(pane.address, UNLISTED);
      if (unlisted !== shownAs) mounts.shown.delete(unlisted);
      if (inherited === undefined) return tab;
      return { ...tab, mount: inherited.tab, panes: [{ ...pane, mount: inherited.pane }] };
    }
    if (!mounts.taken.has(tab.key)) {
      const pane = tab.panes.find((each) => each.address !== null && recordedAs(each.address) !== undefined);
      const shownAs = pane?.address == null ? undefined : recordedAs(pane.address);
      const mount = shownAs === undefined ? undefined : mounts.shown.get(shownAs);
      const free = mount !== undefined && !inUse.has(mount.tab);
      mounts.taken.set(tab.key, pane !== undefined && mount !== undefined && free ? { pane: pane.id, mount } : null);
      if (shownAs !== undefined && free) {
        mounts.shown.delete(shownAs);
        inUse.add(mount.tab);
      }
    }
    const taken = mounts.taken.get(tab.key);
    if (taken === null || taken === undefined) return tab;
    const panes = tab.panes.map((pane) => (pane.id === taken.pane ? { ...pane, mount: taken.mount.pane } : pane));
    return { ...tab, mount: taken.mount.tab, panes };
  });
  for (const tab of kept) {
    if (tab.transient) continue;
    for (const pane of tab.panes)
      if (pane.address !== null) mounts.docs.set(terminalKey(pane.address, ids), mountOf(tab, pane));
  }
  return kept;
}
