import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { callWorker } from "../endpoint/call.ts";
import { realClock } from "../endpoint/clock.ts";
import { endpointTransport } from "../src/bunshin/endpoint-transport.ts";
import { HubTransportError } from "../src/bunshin/errors.ts";
import type { EndpointReply, EndpointRequest } from "../src/bunshin/wire.ts";
import { coreError, DoritermError } from "../src/errors.ts";
import { hcClient } from "../src/hc/client.ts";
import type { Rpc } from "../src/rpc.ts";
import { boxWith, caught, FakeOpError, SHELL } from "./support/fake-endpoint.ts";
import { localCore } from "./support/local-core.ts";
import { scratchDir, socketDir } from "./support/scratch.ts";

const advice = (error: unknown) =>
  error instanceof HubTransportError ? [error.code, error.kind, error.retryable] : error;

const dropped = coreError("unavailable", "hc machine.exec: the core stopped during the exec");
const full = new DoritermError("exec_slots_full", "16 execs are running already", "wait");
const noCore = new DoritermError("hc_unreachable", "hc core unreachable", "start it");
const apart = coreError(
  "unavailable",
  "hc machine.exec: box is unreachable: the connection closed",
);
const cutOff = coreError("unavailable", "hc machine.exec: lost the line to box during the call");

describe("what a failed call says about the command it carried", () => {
  test.each([
    ["indeterminate", "outcome_unknown", false],
    ["ledger_mismatch", "usage", false],
    ["capability_denied", "auth", false],
    ["worker_down", "unreachable", true],
  ] as const)("a %s reply is %s", async (code, kind, retryable) => {
    const { box } = await boxWith({
      shell: () => {
        throw new FakeOpError({ code, message: "said" });
      },
    });

    expect(advice(await caught(box.exec("x")))).toEqual([code, kind, retryable]);
  });

  test("a refused question about a command that runs is no reason to run it again", async () => {
    const { endpoint, box } = await boxWith({ shell: () => SHELL }, 2);
    endpoint.failWhen((request) => (request.kind === "result" ? full : undefined));

    expect(advice(await caught(box.exec("x")))).toEqual([
      "machine_unavailable",
      "outcome_unknown",
      false,
    ]);
  });

  test("a machine lost while a finished command's large result is read is outcome_unknown", async () => {
    const { endpoint, box } = await boxWith({ shell: () => endpoint.envelope(SHELL) });
    endpoint.failWhen((request) => (request.kind === "artifact.read" ? dropped : undefined));

    expect(advice(await caught(box.exec("x")))).toEqual([
      "machine_unavailable",
      "outcome_unknown",
      false,
    ]);
  });
});

const invoke: EndpointRequest = {
  kind: "invoke",
  wire: 1,
  requestId: "hb1.core-box.00000000-0000-0000-0000-000000000000",
  op: "shell",
  args: { command: "x" },
  taskId: "t",
  opSeq: 0,
  opId: "op",
  effect: "mutate",
  taskScoped: false,
  waitMs: 0,
};

const sdkTree = (): string => {
  const root = scratchDir();
  mkdirSync(join(root, "endpoint"));
  writeFileSync(join(root, "endpoint", "main.ts"), "export {};\n");
  return root;
};

const said = (code: "worker_down" | "worker_lost"): EndpointReply => ({
  ok: false,
  error: { code, message: code },
});

/** The transport to a machine whose endpoint calls answer `replies` in turn, the last one for good. */
const transportSaying = (
  replies: readonly (EndpointReply | Error)[],
  over: (method: string) => Error | undefined = () => undefined,
) => {
  const core = localCore();
  let calls = 0;
  const rpc: Rpc = async (method, params = {}) => {
    const failure = over(method);
    if (failure !== undefined) throw failure;
    // Another client's worker start: the transport waits for it and asks again.
    if (method === "terminal.run") throw coreError("name_taken", "hc terminal.run: name_taken");
    if (method !== "machine.exec" || !Array.isArray(params["argv"]))
      return core.rpc(method, params);
    const reply = replies[Math.min(calls, replies.length - 1)];
    calls += 1;
    if (reply instanceof Error) throw reply;
    const stdout = Buffer.from(JSON.stringify(reply)).toString("base64");
    return { code: 0, signal: null, stdout, stderr: "", timed_out: false, truncated: false, ms: 1 };
  };
  return endpointTransport({
    root: sdkTree(),
    schedule: (_ms, fire) => {
      fire();
      return () => undefined;
    },
  })({ hc: hcClient(rpc), on: "box", alias: "box" }, "core-box");
};

describe("a request the endpoint did not answer", () => {
  test("a worker that closes the connection on a request may have run it", async () => {
    const socket = join(socketDir(), "w.sock");
    const listener = Bun.listen({ unix: socket, socket: { data: (peer) => void peer.end() } });

    const lost = await callWorker(socket, "{}", realClock, 60_000);
    listener.stop(true);
    const down = await callWorker(socket, "{}", realClock, 60_000);

    expect(lost).toMatchObject({ ok: false, error: { code: "worker_lost" } });
    expect(down).toMatchObject({ ok: false, error: { code: "worker_down" } });
  });

  test("one a worker took before it died is worker_lost, though no later worker answers", async () => {
    const send = transportSaying([said("worker_lost"), said("worker_down")]);

    expect(await send(invoke)).toEqual(said("worker_lost"));
  });

  test("one a worker took is outcome_unknown when hc then refuses to ask again", async () => {
    const send = transportSaying([said("worker_lost"), full]);

    expect(advice(await caught(send(invoke)))).toEqual([
      "machine_unavailable",
      "outcome_unknown",
      false,
    ]);
  });

  test.each([
    ["the core stopped during the call", dropped],
    ["the line was lost during the call", cutOff],
  ])("a mutation is outcome_unknown when %s", async (_case, failure) => {
    const thrown = await caught(transportSaying([failure])(invoke));

    expect(advice(thrown)).toEqual(["machine_unavailable", "outcome_unknown", false]);
    expect(thrown instanceof Error ? thrown.cause : undefined).toBe(failure);
  });

  test.each([
    ["every exec slot is taken", full],
    ["no core listens", noCore],
    ["the machine is not connected", apart],
  ])("one hc never started, since %s, keeps hc's own error", async (_case, failure) => {
    expect(await caught(transportSaying([failure])(invoke))).toBe(failure);
  });

  test("a read changes nothing, so a line lost during it keeps hc's own error", async () => {
    const send = transportSaying([dropped]);

    expect(await caught(send({ ...invoke, op: "fs.glob", effect: "read" }))).toBe(dropped);
  });

  test.each([
    ["the install", "machine.exec", [said("worker_down")]],
    ["the worker's start", "terminal.run", [said("worker_down")]],
  ])("one stopped at %s was never sent", async (_case, at, replies) => {
    const send = transportSaying(replies, (method) => (method === at ? dropped : undefined));

    expect(await caught(send(invoke))).toBe(dropped);
  });
});
