import { describe, expect, test } from "bun:test";
import type { Clock } from "../endpoint/clock.ts";
import { localHandlers } from "../endpoint/handlers.ts";
import { coreError } from "../src/errors.ts";
import { toBase64 } from "../src/json.ts";
import type { Rpc } from "../src/rpc.ts";
import { asHcAnswers, execReply, terminalRow } from "./support/hc-shapes.ts";
import { invokeRequest, line, rig, table } from "./support/endpoint-rig.ts";
import { SLOT_WAIT_MS } from "../src/bunshin/wire.ts";

/** A worker whose core refuses each exec `full` names; a wait moves its clock and is over. */
const workerOn = (full: (exec: number, waitedMs: number) => boolean) => {
  let waited = 0;
  let execs = 0;
  const ran: string[] = [];
  const clock: Clock = {
    now: () => waited,
    after: (ms, fire) => {
      waited += ms;
      queueMicrotask(fire);
      return () => undefined;
    },
  };
  const rpc: Rpc = asHcAnswers(async (method, params = {}) => {
    if (method === "doc.get") return { value: null, version: 0 };
    if (method === "terminal.run") return terminalRow("t9", {});
    if (method === "terminal.wait")
      return { ended: true, reason: "exit", terminal: "t9", turn: 0, children: [] };
    if (method === "terminal.rm") return { removed: "t9" };
    if (method !== "machine.exec") throw coreError("hc_error", `no ${method}`);
    execs += 1;
    if (full(execs, waited)) throw coreError("exec_slots_full", "16 execs are running already");
    ran.push(String(params["line"]));
    return execReply({ stdout: toBase64("ok\n") });
  });
  const handlers = localHandlers({
    env: {},
    rpcOf: () => rpc,
    now: clock.now,
    recorder: { bun: "bun", main: "main.ts", clock },
  });
  const handler = (op: string) => handlers.get(op) ?? (() => Promise.reject(new Error(`no ${op}`)));
  const { dispatch } = rig(table({ shell: handler("shell"), "fs.write": handler("fs.write") }));
  const invoke = async (op: string, args: unknown) =>
    (await dispatch(line(invokeRequest({ op, args, waitMs: 60_000 })))).reply;
  return { invoke, ran };
};

describe("an op on a machine whose exec slots are full", () => {
  test("runs once when a slot frees", async () => {
    const { invoke, ran } = workerOn((exec) => exec <= 3);

    const reply = await invoke("shell", { command: "echo ok" });

    expect(reply).toMatchObject({ outcome: { settled: { ok: true, result: { stdout: "ok\n" } } } });
    expect(ran).toEqual(["echo ok"]);
  });

  test("says the core was full when none frees in time", async () => {
    const { invoke, ran } = workerOn((_exec, waited) => waited <= SLOT_WAIT_MS);

    const reply = await invoke("shell", { command: "echo ok" });

    expect(reply).toMatchObject({ outcome: { settled: { error: { code: "exec_slots_full" } } } });
    expect(ran).toEqual([]);
  });

  test("a long command that ran is not reported as one to run again", async () => {
    // Everything before its output is read finds a slot; then the core stays full.
    const { invoke, ran } = workerOn((exec) => exec > 2);

    const reply = await invoke("shell", { command: "echo ok", timeoutMs: 700_000 });

    expect(ran).toHaveLength(2);
    expect(reply).toMatchObject({
      outcome: { settled: { error: { data: { kind: "outcome_unknown" } } } },
    });
  });

  test("is a plain failure once part of it ran", async () => {
    const { invoke, ran } = workerOn((exec) => exec > 1);

    const reply = await invoke("shell", { command: "echo ok", timeoutMs: 700_000 });

    expect(reply).toMatchObject({ outcome: { settled: { error: { code: "invocation_failed" } } } });
    expect(ran).toEqual(["mktemp -d"]);
  });
});
