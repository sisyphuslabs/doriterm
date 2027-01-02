import { type MachineIds, tabKey as terminalKey } from "../roster/tab-keys.ts";
import type { MachineLayout } from "./use-layout-docs.ts";

const LOOSE = "loose:";

/** hc's permanent machine ids by the names the layouts give the machines now, both ways. */
export function layoutIds(layouts: readonly MachineLayout[]): MachineIds {
  const named = layouts.flatMap((layout) =>
    layout.machine === null || layout.machineId === null ? [] : [[layout.machine, layout.machineId] as const],
  );
  return { byName: new Map(named), byId: new Map(named.map(([name, id]) => [id, name])) };
}

/** A loose tab's key, from what its terminal is remembered by (tab-keys.ts): a machine rename keeps it (#459). */
export const looseKey = (address: string, ids: MachineIds): string => `${LOOSE}${terminalKey(address, ids)}`;
