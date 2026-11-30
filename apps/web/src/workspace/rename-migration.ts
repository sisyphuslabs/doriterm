import type { Terminal } from "@doriface/protocol";
import { useEffect } from "react";
import { guardedLocalStorage } from "../storage/guarded.ts";
import type { LayoutTab } from "./layout-model.ts";
import { TITLE_LABEL } from "./session-actions.ts";

/** Set once this device has copied its one-pane tabs' names onto their terminals (the rename is one label since #3056). */
const DONE_KEY = "doriface.rename-label-migrated.v1";

/**
 * The renames a one-pane tab's name stands for: a tab saved with its own name over one terminal that carries no rename
 * yet. The tab already shows that name in every client, herdr-app's strip included, so copying it onto the terminal
 * changes nothing anyone sees; it only lets the Agents card and the session's Rename read the same name.
 */
export function pendingRenames(
  tabs: readonly LayoutTab[],
  terminals: readonly Terminal[],
): readonly { readonly address: string; readonly name: string }[] {
  const byAddress = new Map(terminals.map((terminal) => [terminal.address, terminal]));
  return tabs.flatMap((tab) => {
    const address = tab.panes.length === 1 ? tab.panes[0]?.address : null;
    const terminal = address === null || address === undefined ? undefined : byAddress.get(address);
    if (tab.transient || tab.name === "" || terminal === undefined || terminal.state !== "live") return [];
    const renamed = terminal.labels[TITLE_LABEL];
    return renamed === undefined || renamed === "" ? [{ address: terminal.address, name: tab.name }] : [];
  });
}

/**
 * Runs the copy once per device, after the layout and the terminal list have both loaded. A failed write is not marked
 * done, so the next load tries again; a write another device already made is the same value, so the copy is idempotent.
 */
export function useRenameMigration(
  ready: boolean,
  tabs: readonly LayoutTab[],
  terminals: readonly Terminal[],
  rename: (address: string, name: string) => Promise<void>,
): void {
  useEffect(() => {
    const storage = guardedLocalStorage();
    if (!ready || storage.getItem(DONE_KEY) !== null) return;
    const pending = pendingRenames(tabs, terminals);
    void Promise.all(pending.map(({ address, name }) => rename(address, name))).then(
      () => storage.setItem(DONE_KEY, new Date().toISOString()),
      (cause: unknown) => console.warn("rename label migration will retry on the next load", cause),
    );
  }, [ready, tabs, terminals, rename]);
}
