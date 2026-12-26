import { useSyncExternalStore } from "react";
import { loadLayout, LAYOUT_KEY, type Layout } from "./layout.ts";
import { guardedLocalStorage } from "../storage/guarded.ts";
import { ValueStore } from "../storage/value-store.ts";

class LayoutStore extends ValueStore<Layout> {
  update(patch: Partial<Layout>): void {
    const next = { ...this.value, ...patch };
    guardedLocalStorage().setItem(LAYOUT_KEY, JSON.stringify(next));
    this.set(next);
  }
}

export const layoutStore = new LayoutStore(loadLayout());

/** The sidebar's width and whether it is the icon rail, and a patch setter for both. */
export function useSidebarSize(): readonly [Pick<Layout, "sidebarWidth" | "rail">, (patch: Partial<Layout>) => void] {
  const width = useSyncExternalStore(layoutStore.subscribe, () => layoutStore.value.sidebarWidth);
  const rail = useSyncExternalStore(layoutStore.subscribe, () => layoutStore.value.rail);
  return [{ sidebarWidth: width, rail }, (patch) => layoutStore.update(patch)];
}

/** The Agents section's share of the sidebar's list height, and its setter. */
export function useAgentsShare(): readonly [number, (share: number) => void] {
  const share = useSyncExternalStore(layoutStore.subscribe, () => layoutStore.value.agentsShare);
  return [share, (agentsShare) => layoutStore.update({ agentsShare })];
}

/** Whether the desktop sidebar is shown, and its setter (a value or an updater, like useState's). */
export function useSidebarShown(): readonly [boolean, (next: boolean | ((shown: boolean) => boolean)) => void] {
  const shown = useSyncExternalStore(layoutStore.subscribe, () => layoutStore.value.sidebar);
  const set = (next: boolean | ((current: boolean) => boolean)): void => {
    layoutStore.update({ sidebar: typeof next === "function" ? next(layoutStore.value.sidebar) : next });
  };
  return [shown, set];
}
