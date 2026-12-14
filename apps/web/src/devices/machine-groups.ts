import type { MachineStateName } from "./devices-model.ts";

export interface MachineGroup<T> {
  readonly title: string;
  readonly rows: readonly T[];
}

/** The phone's Devices groups in reading order: what needs the person first, the settled machines last. */
const GROUPS: readonly { readonly title: string; readonly states: readonly MachineStateName[] }[] = [
  { title: "Needs attention", states: ["unreachable", "needs_login"] },
  { title: "Connecting", states: ["connecting"] },
  { title: "Connected", states: ["connected"] },
];

/** Machines grouped by what they ask of the person, each group in the order it was given; empty groups are left out. */
export function machineGroups<T extends { readonly state: MachineStateName }>(
  rows: readonly T[],
): readonly MachineGroup<T>[] {
  return GROUPS.flatMap(({ title, states }) => {
    const inGroup = rows.filter((row) => states.includes(row.state));
    return inGroup.length === 0 ? [] : [{ title, rows: inGroup }];
  });
}
