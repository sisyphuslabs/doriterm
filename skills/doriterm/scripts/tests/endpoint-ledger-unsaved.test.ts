// A store that cannot take an outcome, as on a full disk: a trigger refuses the write until dropped.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { SETTLED_RETENTION_MS, WIRE_VERSION } from "../src/bunshin/wire.ts";
import { NoExecSlotError } from "../endpoint/exec-slots.ts";
import { invokeRequest, line, rig, table } from "./support/endpoint-rig.ts";

const full = (path: string, write: "UPDATE" | "DELETE" = "UPDATE") => {
  const db = new Database(path);
  db.run(
    `CREATE TRIGGER full BEFORE ${write} ON ops BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END`,
  );
  return () => {
    db.run("DROP TRIGGER full");
    db.close();
  };
};

test("an outcome the store cannot take is answered as it is and saved once it can", async () => {
  let ran = 0;
  const parts = rig(table({ work: async () => `run ${++ran}` }));
  const free = full(parts.paths.store);
  const request = invokeRequest({ waitMs: 1000 });
  const settled = { state: "terminal", settled: { ok: true, result: "run 1" } };
  const look = line({
    kind: "result",
    wire: WIRE_VERSION,
    requestId: request.requestId,
    waitMs: 1000,
  });

  const first = await parts.dispatch(line(request));
  const again = await parts.dispatch(look);
  const busy = parts.ledger.running();
  const held = parts.store.op(request.opId)?.state;
  free();
  parts.time.advance(60_000);

  expect([first.reply, again.reply]).toMatchObject([{ outcome: settled }, { outcome: settled }]);
  expect([busy, held]).toEqual([1, "running"]);
  expect([parts.ledger.running(), parts.store.op(request.opId)?.state]).toEqual([0, "done"]);
  expect(ran).toBe(1);
});

test("a purge the store refuses changes no answer", async () => {
  const parts = rig(table({ work: async () => "kept" }));
  await parts.dispatch(line(invokeRequest({ waitMs: 1000 })));
  parts.time.advance(SETTLED_RETENTION_MS + 1);
  const db = new Database(parts.paths.store);
  db.run(
    "CREATE TRIGGER stuck BEFORE DELETE ON ops BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END",
  );
  db.close();

  const { reply } = await parts.dispatch(line(invokeRequest({ opSeq: 1, waitMs: 1000 })));

  expect(reply).toMatchObject({ outcome: { settled: { ok: true, result: "kept" } } });
});

test("a step refused for want of an exec slot is no outcome: driven again, it runs", async () => {
  let busy = true;
  const parts = rig(
    table({
      work: async () => {
        if (busy) throw new NoExecSlotError(new Error("16 execs are running already"));
        return "ran";
      },
    }),
  );
  const step = invokeRequest({ taskScoped: true });
  const drive = async () => (await parts.dispatch(line(step))).reply;
  const ask = async () =>
    (
      await parts.dispatch(
        line({ kind: "result", wire: WIRE_VERSION, requestId: step.requestId, waitMs: 1000 }),
      )
    ).reply;
  await drive();
  const refused = await ask();
  busy = false;

  const again = await parts.dispatch(
    line({ ...step, requestId: invokeRequest().requestId, waitMs: 1000 }),
  );

  expect(refused).toMatchObject({ outcome: { settled: { error: { code: "exec_slots_full" } } } });
  expect(again.reply).toMatchObject({ outcome: { settled: { ok: true, result: "ran" } } });
});

test("a refused step the store cannot drop is answered as refused, and runs once the row is gone", async () => {
  const uncaught: unknown[] = [];
  const hear = (error: unknown) => uncaught.push(error);
  process.on("unhandledRejection", hear);
  let busy = true;
  const parts = rig(
    table({
      work: async () => {
        if (busy) throw new NoExecSlotError(new Error("16 execs are running already"));
        return "ran";
      },
    }),
  );
  const free = full(parts.paths.store, "DELETE");
  const step = invokeRequest({ taskScoped: true });
  const drive = async () =>
    (await parts.dispatch(line({ ...step, requestId: invokeRequest().requestId, waitMs: 1000 })))
      .reply;

  // Nobody waits for the first one: it ends in the turn after.
  await parts.dispatch(line(step));
  await Bun.sleep(0);
  const refused = await drive();
  const counted = parts.ledger.running();
  busy = false;
  free();
  parts.time.advance(5_000);
  const again = await drive();
  process.off("unhandledRejection", hear);

  expect(uncaught).toEqual([]);
  expect(refused).toMatchObject({ outcome: { settled: { error: { code: "exec_slots_full" } } } });
  expect([counted, parts.ledger.running()]).toEqual([1, 0]);
  expect(again).toMatchObject({ outcome: { settled: { ok: true, result: "ran" } } });
});
