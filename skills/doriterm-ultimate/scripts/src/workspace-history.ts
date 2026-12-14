// Undo and redo: replay a journal entry backwards or forwards, then move it between the stacks.
import { commit, type Change, type Deps } from "./commit.ts";
import { DoritermError } from "./errors.ts";
import { invert } from "./ops.ts";
import { replayable } from "./replay.ts";
import { LOCAL } from "./rpc.ts";

const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export const historyStep = async (
  deps: Deps,
  at: { readonly machine?: string; readonly dryRun?: boolean },
  backwards: boolean,
): Promise<Change> => {
  const machine = at.machine ?? LOCAL;
  const stacks = await deps.journal.stacks(machine);
  const entry = (backwards ? stacks.done : stacks.undone).at(-1);
  if (entry === undefined) {
    throw backwards
      ? new DoritermError(
          "nothing_to_undo",
          `no change to undo on ${machine}`,
          "dt.workspace.history() shows what can be undone",
        )
      : new DoritermError(
          "nothing_to_redo",
          `no undone change on ${machine}`,
          "only an undone change can be redone; dt.workspace.history() shows them",
        );
  }
  const change = await commit(deps, {
    machine,
    label: `${backwards ? "undo" : "redo"}: ${entry.label}`,
    plan: (snap) =>
      replayable(
        snap,
        backwards ? entry.ops.toReversed().map(invert) : entry.ops,
        entry.asked !== undefined,
      ),
    dryRun: at.dryRun === true,
    tolerant: true,
    record: false,
  });
  if (at.dryRun === true) return change;
  const verb = backwards ? "undo" : "redo";
  // Every step was left out: the entry still leaves the top, or it would block every older one.
  const passed = change.written
    ? []
    : [
        `nothing of '${entry.label}' could be ${backwards ? "undone" : "redone"} (the steps left out are listed above); the entry was passed over and is now listed as ${backwards ? "undone" : "done"}`,
      ];
  const marked = backwards
    ? deps.journal.markUndone(machine, entry.id)
    : deps.journal.markRedone(machine, entry.id);
  return marked.then(
    () => ({ ...change, notes: [...change.notes, ...passed] }),
    (error: unknown) => ({
      ...change,
      notes: [
        ...change.notes,
        `the journal still lists '${entry.label}' as ${backwards ? "done" : "undone"} (${reason(error)}); check history before another ${verb}`,
      ],
    }),
  );
};
