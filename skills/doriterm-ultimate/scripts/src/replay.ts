import type { Plan, Snapshot } from "./commit.ts";
import { idOf, terminalsIn } from "./doc.ts";
import { assertNever } from "./errors.ts";
import type { Op } from "./ops.ts";
import { notOurs } from "./targets.ts";

/**
 * The ops that may be replayed now. Ops on the person's tabs are left out, except tab moves of a
 * change they asked for (`asked`), whose tabs hc must still know.
 */
export const replayable = (snap: Snapshot, ops: readonly Op[], asked = false): Plan => {
  const shown = new Map(
    snap.spaces.flatMap((space) => space.tabs.map((tab) => [tab.id, tab.terminals])),
  );
  const inSpace = (id: string): readonly string[] =>
    snap.spaces
      .filter((space) => space.id === id)
      .flatMap((space) => space.tabs.flatMap((tab) => tab.terminals));
  const terminalsOf = (op: Op): readonly string[] => {
    switch (op.kind) {
      case "tab.move":
      case "tab.rename":
        return shown.get(op.tab) ?? [];
      case "tab.add":
      case "tab.remove":
        return shown.get(idOf(op.tab)) ?? terminalsIn(op.tab["root"]);
      case "tab.root":
        return [...new Set([...(shown.get(op.tab) ?? []), ...terminalsIn(op.to)])];
      case "space.rename":
        return inSpace(op.space);
      case "space.add":
      case "space.remove":
      case "space.move":
        return [];
      default:
        return assertNever(op);
    }
  };
  const judge = (op: Op): string | undefined => {
    const terminals = terminalsOf(op);
    const lifted =
      asked &&
      (op.kind === "tab.move" || op.kind === "tab.root") &&
      terminals.every((each) => snap.terminals.has(each));
    return lifted ? undefined : notOurs(snap, terminals);
  };
  const judged = ops.map((op) => ({ op, why: judge(op) }));
  return {
    ops: judged.flatMap(({ op, why }) => (why === undefined ? [op] : [])),
    notes: judged.flatMap(({ op, why }) =>
      why === undefined ? [] : [`left ${op.kind} alone: ${why}`],
    ),
  };
};
