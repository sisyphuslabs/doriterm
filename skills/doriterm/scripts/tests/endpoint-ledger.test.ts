import { describe, expect, test } from "bun:test";
import { SETTLED_RETENTION_MS } from "../src/bunshin/wire.ts";
import { heldHandler, invokeRequest, line, rig, table } from "./support/endpoint-rig.ts";

const terminal = (result: unknown) => ({
  state: "terminal",
  settled: { ok: true, result },
});

describe("ledger rule 3: a new op id", () => {
  test("is recorded running before its handler starts, then settles done", async () => {
    const request = invokeRequest({ waitMs: 1000 });
    const seen: unknown[] = [];
    const parts = rig(
      table({
        work: async () => {
          seen.push(parts.store.op(request.opId)?.state);
          return { fine: true };
        },
      }),
    );
    const { reply } = await parts.dispatch(line(request));
    expect(seen).toEqual(["running"]);
    expect(reply).toMatchObject({ ok: true, kind: "invoke", outcome: terminal({ fine: true }) });
    expect(parts.store.op(request.opId)?.state).toBe("done");
  });

  test("an error the op throws settles invocation_failed with its class name and message", async () => {
    const parts = rig(
      table({
        work: () => Promise.reject(new TypeError("no such path")),
      }),
    );
    const { reply } = await parts.dispatch(line(invokeRequest({ waitMs: 1000 })));
    expect(reply).toMatchObject({
      outcome: {
        state: "terminal",
        settled: {
          ok: false,
          error: { code: "invocation_failed", name: "TypeError", message: "no such path" },
        },
      },
    });
  });
});

describe("ledger rules 4 and 5: a known op id", () => {
  test("two requests with one op id while it runs share one run and one outcome", async () => {
    const held = heldHandler();
    const parts = rig(table({ work: held.handler }));
    const first = invokeRequest({ waitMs: 5000 });
    const second = { ...first, requestId: invokeRequest().requestId };
    const both = Promise.all([parts.dispatch(line(first)), parts.dispatch(line(second))]);
    held.resolve({ n: 1 });
    const [a, b] = await both;
    expect(held.calls).toHaveLength(1);
    expect(a.reply).toMatchObject({ outcome: terminal({ n: 1 }) });
    expect(b.reply).toMatchObject({ outcome: terminal({ n: 1 }) });
  });

  test("a settled op id answers its stored outcome and the handler does not run", async () => {
    let calls = 0;
    const parts = rig(table({ work: async () => ({ calls: ++calls }) }));
    const first = invokeRequest({ waitMs: 1000 });
    await parts.dispatch(line(first));
    const again = await parts.dispatch(line({ ...first, requestId: invokeRequest().requestId }));
    expect(calls).toBe(1);
    expect(again.reply).toMatchObject({ outcome: terminal({ calls: 1 }) });
  });

  test("a call whose wait passes answers in-flight; the result arrives under its request id", async () => {
    const held = heldHandler();
    const parts = rig(table({ work: held.handler }));
    const request = invokeRequest({ waitMs: 3000 });
    const answered = parts.dispatch(line(request));
    expect(parts.time.pending()).toBe(1);
    parts.time.advance(3000);
    expect((await answered).reply).toMatchObject({ outcome: { state: "in-flight" } });
    const waiting = parts.dispatch(
      line({ kind: "result", wire: 1, requestId: request.requestId, waitMs: 9000 }),
    );
    held.resolve("late");
    expect((await waiting).reply).toMatchObject({
      kind: "result",
      requestId: request.requestId,
      outcome: terminal("late"),
    });
  });
});

describe("ledger rule 2: the task slot", () => {
  test("a slot holding another op id refuses ledger_mismatch and nothing runs", async () => {
    let calls = 0;
    const parts = rig(table({ work: async () => ++calls, other: async () => ++calls }));
    const first = invokeRequest({ taskScoped: true, waitMs: 1000 });
    await parts.dispatch(line(first));
    const drifted = invokeRequest({ op: "other", taskScoped: true, waitMs: 1000 });
    const { reply } = await parts.dispatch(line(drifted));
    expect(reply).toMatchObject({ ok: false, error: { code: "ledger_mismatch" } });
    expect(calls).toBe(1);
    expect(parts.store.op(drifted.opId)).toBeUndefined();
    expect(parts.store.requestRow(drifted.requestId)).toBeUndefined();
  });

  test("a request id already bound to another op is refused", async () => {
    const parts = rig(table({ work: async () => 1, other: async () => 2 }));
    const first = invokeRequest({ waitMs: 1000 });
    await parts.dispatch(line(first));
    const reused = invokeRequest({ op: "other", requestId: first.requestId });
    const { reply } = await parts.dispatch(line(reused));
    expect(reply).toMatchObject({ ok: false, error: { code: "ledger_mismatch" } });
  });
});

describe("ledger rule 6: a row cut mid-run", () => {
  const cut = (effect: "read" | "mutate") => {
    const never = heldHandler();
    const before = rig(table({ work: never.handler }));
    const request = invokeRequest({ effect });
    return { before, request, never };
  };

  test("a mutate op answers indeterminate and never runs again", async () => {
    const { before, request } = cut("mutate");
    await before.dispatch(line(request));
    before.store.close();
    let calls = 0;
    const after = rig(table({ work: async () => ++calls }), before.paths);
    expect(after.ledger.recover()).toEqual([request.opId]);
    const again = { ...request, requestId: invokeRequest().requestId, waitMs: 1000 };
    const { reply } = await after.dispatch(line(again));
    expect(reply).toMatchObject({
      outcome: { state: "terminal", settled: { ok: false, error: { code: "indeterminate" } } },
    });
    expect(calls).toBe(0);
    after.store.close();
  });

  test("a read op cut mid-run answers indeterminate for its request; a new request runs it", async () => {
    const { before, request } = cut("read");
    await before.dispatch(line(request));
    before.store.close();
    let calls = 0;
    const after = rig(table({ work: async () => `fresh ${++calls}` }), before.paths);
    after.ledger.recover();
    const lookup = line({ kind: "result", wire: 1, requestId: request.requestId, waitMs: 0 });
    expect((await after.dispatch(lookup)).reply).toMatchObject({
      outcome: { state: "terminal", settled: { ok: false, error: { code: "indeterminate" } } },
    });
    const fresh = { ...request, requestId: invokeRequest().requestId, waitMs: 1000 };
    expect((await after.dispatch(line(fresh))).reply).toMatchObject({
      outcome: terminal("fresh 1"),
    });
    expect(calls).toBe(1);
    after.store.close();
  });
});

describe("a read op is identified by its request id (bunshin never ledgers reads)", () => {
  const lookup = (requestId: string) => line({ kind: "result", wire: 1, requestId, waitMs: 0 });

  test("a re-driven read with the same op id and a new request id runs again; both results stay", async () => {
    let calls = 0;
    const parts = rig(table({ work: async () => ({ calls: ++calls }) }));
    const first = invokeRequest({ effect: "read", taskScoped: true, waitMs: 1000 });
    const second = { ...first, requestId: invokeRequest().requestId };
    expect((await parts.dispatch(line(first))).reply).toMatchObject({
      outcome: terminal({ calls: 1 }),
    });
    expect((await parts.dispatch(line(second))).reply).toMatchObject({
      outcome: terminal({ calls: 2 }),
    });
    expect(calls).toBe(2);
    expect((await parts.dispatch(lookup(first.requestId))).reply).toMatchObject({
      outcome: terminal({ calls: 1 }),
    });
    expect((await parts.dispatch(lookup(second.requestId))).reply).toMatchObject({
      outcome: terminal({ calls: 2 }),
    });
  });

  test("the same request presented twice joins its run and calls the handler once", async () => {
    const held = heldHandler();
    const parts = rig(table({ work: held.handler }));
    const request = invokeRequest({ effect: "read", waitMs: 5000 });
    const both = Promise.all([parts.dispatch(line(request)), parts.dispatch(line(request))]);
    held.resolve("once");
    const [a, b] = await both;
    expect(held.calls).toHaveLength(1);
    expect(a.reply).toMatchObject({ outcome: terminal("once") });
    expect(b.reply).toMatchObject({ outcome: terminal("once") });
    expect((await parts.dispatch(line(request))).reply).toMatchObject({
      outcome: terminal("once"),
    });
    expect(held.calls).toHaveLength(1);
  });

  test("the task slot still refuses a read whose step holds another op id", async () => {
    let calls = 0;
    const parts = rig(table({ work: async () => ++calls, other: async () => ++calls }));
    await parts.dispatch(line(invokeRequest({ effect: "read", taskScoped: true, waitMs: 1000 })));
    const drifted = invokeRequest({ op: "other", effect: "read", taskScoped: true, waitMs: 1000 });
    expect((await parts.dispatch(line(drifted))).reply).toMatchObject({
      ok: false,
      error: { code: "ledger_mismatch" },
    });
    expect(calls).toBe(1);
  });
});

describe("ledger rule 7: retention", () => {
  test("a settled row is kept 24 h after settlement and purged after", async () => {
    const parts = rig(table({ work: async () => "kept" }));
    const request = invokeRequest({ waitMs: 1000 });
    await parts.dispatch(line(request));
    const ask = line({ kind: "result", wire: 1, requestId: request.requestId, waitMs: 0 });
    parts.time.advance(SETTLED_RETENTION_MS - 1);
    expect((await parts.dispatch(ask)).reply).toMatchObject({ outcome: terminal("kept") });
    parts.time.advance(1);
    expect((await parts.dispatch(ask)).reply).toMatchObject({
      ok: false,
      error: { code: "result_not_found" },
    });
    expect(parts.store.op(request.opId)).toBeUndefined();
  });
});
