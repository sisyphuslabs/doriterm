import type { Snapshot } from "./commit.ts";
import { isProtected, type Labels } from "./terminals.ts";
import { addressOn, type Rpc } from "./rpc.ts";

// hc removes a label whose value is "" (schema of terminal.label: "`key=` removes one").
const CLEARED: Labels = { space: "", workspace: "", where: "" };

const placeOf = (snap: Snapshot, terminal: string): Labels => {
  const shown = snap.spaces
    .filter((space) => space.name !== "")
    .flatMap((space) =>
      space.tabs.filter((tab) => tab.terminals.includes(terminal)).map((tab) => ({ space, tab })),
    );
  const [first] = shown;
  if (first === undefined) return CLEARED;
  const { space, tab } = first;
  return {
    space: space.name,
    workspace: space.name,
    where: tab.name === "" ? "" : `${space.name} / ${tab.name}`,
  };
};

const staleLabels = (
  snap: Snapshot,
  terminals: readonly string[],
): readonly { readonly terminal: string; readonly labels: Labels }[] =>
  [...new Set(terminals)].flatMap((terminal) => {
    const live = snap.terminals.get(terminal);
    if (live === undefined || live.state !== "live" || isProtected(live)) return [];
    const changed = Object.entries(placeOf(snap, terminal)).filter(([key, value]) =>
      value === "" ? key in live.labels : live.labels[key] !== value,
    );
    return changed.length === 0 ? [] : [{ terminal, labels: Object.fromEntries(changed) }];
  });

export const syncLabels = async (
  rpc: Rpc,
  machine: string,
  snap: Snapshot,
  terminals: readonly string[],
): Promise<void> => {
  await Promise.all(
    staleLabels(snap, terminals).map(({ terminal, labels }) =>
      rpc("terminal.label", { terminal: addressOn(machine, terminal), labels }),
    ),
  );
};
