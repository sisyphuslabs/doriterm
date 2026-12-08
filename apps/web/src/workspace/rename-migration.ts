import type { HcConnection } from "@doriface/client";
import type { Terminal } from "@doriface/protocol";
import { useEffect, useRef } from "react";
import { guardedLocalStorage } from "../storage/guarded.ts";
import type { LayoutTab } from "./layout-model.ts";
import { isGone, renameSession, sessionCalls, TITLE_LABEL } from "./session-actions.ts";

/** Set once this device has copied its one-pane tabs' names onto their terminals (the rename is one label since #3056). */
const DONE_KEY = "doriface.rename-label-migrated.v1";

/** A live terminal no client has renamed yet: the only one the copy may name. */
const unrenamed = (terminal: Terminal): boolean =>
  terminal.state === "live" && (terminal.labels[TITLE_LABEL] ?? "") === "";

type Pending = readonly { readonly address: string; readonly name: string }[];

/**
 * The renames a one-pane tab's name stands for: a tab saved with its own name over one terminal that carries no rename
 * yet. The tab already shows that name in every client, herdr-app's strip included, so copying it onto the terminal
 * changes nothing anyone sees; it only lets the Agents card and the session's Rename read the same name.
 */
export function pendingRenames(
  tabs: readonly LayoutTab[],
  terminals: readonly Terminal[],
): Pending {
  const byAddress = new Map(terminals.map((terminal) => [terminal.address, terminal]));
  return tabs.flatMap((tab) => {
    const address = tab.panes.length === 1 ? tab.panes[0]?.address : null;
    const terminal = address === null || address === undefined ? undefined : byAddress.get(address);
    if (tab.transient || tab.name === "" || terminal === undefined || !unrenamed(terminal)) return [];
    return [{ address: terminal.address, name: tab.name }];
  });
}

/**
 * Writes each pending name, reading its terminal from the core first. The list the names came from is as old as the
 * page's last update, and a rename another client made since is newer than a tab's saved name, so it stays (#3208); a
 * terminal gone meanwhile has nothing to name. hc's terminal.label has no compare-and-set, so a rename landing between
 * that read and the write is the one still lost.
 */
export async function copyRenames(
  pending: Pending,
  read: (address: string) => Promise<Terminal>,
  rename: (address: string, name: string) => Promise<void>,
): Promise<void> {
  await Promise.all(
    pending.map(async ({ address, name }) => {
      const now = await read(address).catch((cause: unknown) => {
        if (isGone(cause)) return undefined;
        throw cause;
      });
      if (now !== undefined && unrenamed(now)) await rename(address, name);
    }),
  );
}

/**
 * Runs the copy once per device, after the layout and the terminal list have both loaded, and once per page: the lists
 * change many times while its writes are out, and a second pass from a list that does not show them yet would send the
 * same names again. A failed write is not marked done, so the next load tries again.
 */
export function useRenameMigration(
  ready: boolean,
  tabs: readonly LayoutTab[],
  terminals: readonly Terminal[],
  connection: HcConnection,
): void {
  const started = useRef(false);
  useEffect(() => {
    const storage = guardedLocalStorage();
    if (!ready || started.current || storage.getItem(DONE_KEY) !== null) return;
    started.current = true;
    const read = (address: string): Promise<Terminal> => connection.call("terminal.get", { terminal: address });
    const rename = (address: string, name: string): Promise<void> =>
      renameSession(sessionCalls(connection), address, name);
    void copyRenames(pendingRenames(tabs, terminals), read, rename).then(
      () => storage.setItem(DONE_KEY, new Date().toISOString()),
      (cause: unknown) => console.warn("rename label migration will retry on the next load", cause),
    );
  }, [ready, tabs, terminals, connection]);
}
