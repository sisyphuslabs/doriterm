import type { Snapshot } from "./commit.ts";
import { DORI_SUFFIX, WANTED_SPACE_LABEL } from "./project.ts";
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

/**
 * The space a lane was started for, saved before its place is written over it. `where` is only ever
 * written here, so without it the space labels are still the ones the lane was started with.
 */
const wantedOf = ({ where, workspace, space, [WANTED_SPACE_LABEL]: kept }: Labels): Labels => {
  if (where !== undefined || kept !== undefined) return {};
  const wanted = [workspace, space].find((label) => label?.endsWith(DORI_SUFFIX));
  return wanted === undefined ? {} : { [WANTED_SPACE_LABEL]: wanted };
};

const staleLabels = (
  snap: Snapshot,
  terminals: readonly string[],
): readonly { readonly terminal: string; readonly labels: Labels }[] =>
  [...new Set(terminals)].flatMap((terminal) => {
    const live = snap.terminals.get(terminal);
    if (live === undefined || live.state !== "live" || isProtected(live)) return [];
    const changed = Object.entries({
      ...placeOf(snap, terminal),
      ...wantedOf(live.labels),
    }).filter(([key, value]) => (value === "" ? key in live.labels : live.labels[key] !== value));
    return changed.length === 0 ? [] : [{ terminal, labels: Object.fromEntries(changed) }];
  });

/** Corrects the labels of `terminals` to the places `snap` shows; false when they were right. */
export const syncLabels = async (
  rpc: Rpc,
  machine: string,
  snap: Snapshot,
  terminals: readonly string[],
): Promise<boolean> => {
  const stale = staleLabels(snap, terminals);
  await Promise.all(
    stale.map(({ terminal, labels }) =>
      rpc("terminal.label", { terminal: addressOn(machine, terminal), labels }),
    ),
  );
  return stale.length > 0;
};
