import { describe, expect, test } from "bun:test";
import { LedgerMismatchError } from "../src/bunshin/errors.ts";
import { TaskContext } from "../src/bunshin/task-context.ts";

// Produced once by bunshin's own TaskContext (packages/machine-sdk/src/task-context.ts, ef8b2205)
// for task "task-a": steps fetch (now, random), write, fetch again (now), two wire ordinals.
const NATIVE = {
  draws: [[0, 852898219, 0.015706832520663738], [1], [0, 858869187], [0, 1]],
  journal: [
    { opId: "f4217bdc5b9be6eb4ec7f01a1fb92df66c9e51832bf8c00879b30baebaf695f3", opSeq: 0 },
    { opId: "b6ba7334af5c217c4d9ec7840908e4be5a028ae081aadedd7ad169ec22ea0761", opSeq: 1 },
    { opId: "8c44220114833640201bc40c99c45d4f0fc348db48da24831f31ff3dac12f108", opSeq: 0 },
  ],
  taskB: [990143320, 806509487, 0.9156100742984563],
  taskBJournal: [
    { opId: "a32c4380e0cae4ec87217d4aeab4a0b64175ff1f0cbe5bdc7292b87e2b65135d", opSeq: 0 },
  ],
  mismatch:
    'ledger mismatch for task task-a step "fetch" at opSeq 0: journal recorded 8c44220114833640201bc40c99c45d4f0fc348db48da24831f31ff3dac12f108, re-drive produced 4a7ff12c51b74d1b17c7f578a951d8d47497783512c86a1b21509f6fd93b13b1',
};

const drive = async (context: TaskContext) => [
  await context.runStep("fetch", (c) => [c.opSeq, c.now(), c.random()]),
  await context.runStep("write", (c) => [c.opSeq]),
  await context.runStep("fetch", (c) => [c.opSeq, c.now()]),
  [context.nextWireOpSeq(), context.nextWireOpSeq()],
];

describe("the task context is bunshin's", () => {
  test("the clock pinned from the task id, the opSeq per step name and the journal", async () => {
    const context = new TaskContext("task-a");
    const other = new TaskContext("task-b");

    const draws = await drive(context);
    const taskB = await other.runStep("x", (c) => [c.now(), c.now(), c.random()]);

    expect(draws).toEqual(NATIVE.draws);
    expect(context.snapshot()).toEqual(NATIVE.journal);
    expect([taskB, other.snapshot()]).toEqual([NATIVE.taskB, NATIVE.taskBJournal]);
  });

  test("a re-drive whose step identity moved throws LedgerMismatchError after its callback", async () => {
    const journal = new Map(NATIVE.journal.map((entry) => [entry.opId, entry]));
    const again = new TaskContext("task-a", { journal });
    let ran = false;

    const thrown = await again
      .runStep("fetch", (c) => {
        ran = true;
        return c.random();
      })
      .catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(LedgerMismatchError);
    expect(thrown instanceof Error ? thrown.message : "").toBe(NATIVE.mismatch);
    expect(ran).toBe(true);
    expect(again.snapshot()).toEqual([]);
  });

  test("a re-drive that repeats a step name passes, and may run it more often", async () => {
    const journal = new Map(NATIVE.journal.map((entry) => [entry.opId, entry]));
    const replay = new TaskContext("task-a", { journal });

    const again = await drive(replay);
    const further = await replay.runStep("fetch", (c) => c.opSeq);

    expect(again).toEqual(NATIVE.draws);
    expect(replay.snapshot().slice(0, 3)).toEqual(NATIVE.journal);
    expect(further).toBe(0);
  });

  test("a matching re-drive passes and records the same journal", async () => {
    const journal = new Map(NATIVE.taskBJournal.map((entry) => [entry.opId, entry]));
    const replay = new TaskContext("task-b", { journal });

    const again = await replay.runStep("x", (c) => [c.now(), c.now(), c.random()]);

    expect([again, replay.snapshot()]).toEqual([NATIVE.taskB, NATIVE.taskBJournal]);
  });
});
