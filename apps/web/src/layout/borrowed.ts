import { machineOf, localOf, qualify } from "@doriface/protocol";
import {
  type Node,
  type PaneRef,
  panesOf,
  remoteTerminalBlock,
  remoteTerminalOf,
  tabsOf,
  terminalBlock,
} from "@doriface/protocol/layout";
import type { MachineLayout } from "./use-layout-docs.ts";
import type { LayoutPane, LayoutTab } from "./layout-model.ts";

/** What tells machines apart for a borrowed pane: what this reader calls each, and the permanent id of its core. */
export type Named = Pick<MachineLayout, "machine" | "coreId">;

/**
 * The terminal a document's pane shows, as this core names it: one of the document's own machine, or one it borrows from
 * another (`remoteTerminalOf`, dragged into a split there); null for a panel.
 *
 * A borrowed pane names its machine by its core's permanent id, and each reader resolves that for itself (`layouts`:
 * every machine this reader knows): its own id is its own terminal, an added machine's is `name/terminal`. A machine
 * this reader has not added resolves to no terminal, so the block stays a panel: `t3` there is never read as `t3` here.
 */
export function shownBy(pane: PaneRef, machine: string | null, layouts: readonly Named[]): string | null {
  const remote = remoteTerminalOf(pane);
  if (remote === null) return pane.terminal === null ? null : qualify(pane.terminal, machine);
  const home = layouts.find((layout) => layout.coreId === remote.machine);
  return home === undefined ? null : qualify(remote.terminal, home.machine);
}

/** Whether a pane shows a terminal of another machine than the one whose document holds its tab. */
export const borrowed = (tab: Pick<LayoutTab, "machine">, pane: Pick<LayoutPane, "address">): boolean =>
  pane.address !== null && (machineOf(pane.address) ?? null) !== tab.machine;

/**
 * What a document of `machine` names the machine of `address` by when the terminal is not its own: the permanent id of
 * that machine's core (`layoutOf`: its layout, by what this core calls it), the same for every reader. Undefined for a
 * terminal of the document's own machine; null when its core's id is not known, so no block can name it and it cannot
 * be shown there.
 */
export function awayCore(
  address: string,
  machine: string | null,
  layoutOf: (machine: string | null) => Pick<MachineLayout, "coreId"> | undefined,
): string | null | undefined {
  const home = machineOf(address) ?? null;
  if (home === machine) return undefined;
  const core = layoutOf(home)?.coreId;
  return core === undefined || core === "" ? null : core;
}

/**
 * The terminals closing a tab ends: those its own machine runs. One it borrows from another machine goes back to that
 * machine's layout still running, since the tab only showed it.
 */
export const endedWith = (tab: Pick<LayoutTab, "machine" | "panes">): string[] =>
  tab.panes.flatMap((pane) => (pane.address === null || borrowed(tab, pane) ? [] : [pane.address]));

/**
 * The block that shows `address` in a document of `machine`: its own terminal by its local address, else a borrowed one
 * naming its machine's core (`awayCore`). Null when that core's id is not known: nothing is written for it.
 */
export function blockFor(
  id: string,
  address: string,
  machine: string | null,
  layoutOf: (machine: string | null) => Pick<MachineLayout, "coreId"> | undefined,
): Node | null {
  const core = awayCore(address, machine, layoutOf);
  if (core === null) return null;
  return core === undefined
    ? terminalBlock(id, localOf(address))
    : remoteTerminalBlock(id, { machine: core, terminal: localOf(address) });
}

/**
 * Every terminal a document shows by a block naming its machine, as this core names it: its home adopts none of them.
 * One whose machine this reader has not added is no terminal of its own, so it is not among them.
 */
export function borrowedAddresses(layouts: readonly Pick<MachineLayout, "doc" | "machine" | "coreId">[]): Set<string> {
  const found = new Set<string>();
  for (const layout of layouts) {
    for (const tab of layout.doc === null ? [] : tabsOf(layout.doc)) {
      for (const pane of panesOf(tab.root)) {
        const address = remoteTerminalOf(pane) === null ? null : shownBy(pane, layout.machine, layouts);
        if (address !== null) found.add(address);
      }
    }
  }
  return found;
}
