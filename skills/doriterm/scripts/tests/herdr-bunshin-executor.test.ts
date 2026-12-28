import { describe, expect, test } from "bun:test";
import {
  BunshinSessionError,
  CapabilityUnavailableError,
  HubTransportError,
  InvokeDeadlineError,
} from "../src/bunshin/errors.ts";
import { bunshinClient } from "../src/bunshin/client.ts";
import { computeWireOpId } from "../src/bunshin/op-id.ts";
import { coreError } from "../src/errors.ts";
import { hcClient } from "../src/hc/client.ts";
import type { Rpc } from "../src/rpc.ts";
import {
  boxWith,
  caught,
  fakeEndpoint,
  FakeOpError,
  invokes,
  SHELL,
} from "./support/fake-endpoint.ts";
import { machineRow } from "./support/hc-shapes.ts";
import { localCore } from "./support/local-core.ts";

describe("an unbound machine with an executor", () => {
  test("sends shell and the other single ops with the connection's task id and ad hoc counter", async () => {
    const { endpoint, box } = await boxWith({
      shell: () => SHELL,
      "fs.glob": () => ({ pattern: "*", matches: ["a"], truncated: false }),
      "mesh.message": () => ({ accepted: true, seq: 1, inboxPath: "/i" }),
    });

    const ran = await box.exec("echo hi", { timeoutSeconds: 1 });
    const found = await box.files.glob("*");
    await box.message("topic", { a: 1 });
    const sent = invokes(endpoint.requests);
    const [first] = sent;

    expect([ran.stdout, found.matches]).toEqual(["remote\n", ["a"]]);
    expect(sent.map((r) => [r.op, r.opSeq, r.taskScoped, r.effect])).toEqual([
      ["shell", 0, false, "mutate"],
      ["fs.glob", 1, false, "read"],
      ["mesh.message", 2, false, "mutate"],
    ]);
    expect(first?.args).toEqual({ command: "echo hi", timeoutMs: 1000 });
    expect(sent.every((r) => r.taskId === first?.taskId && r.taskId.startsWith("adhoc:"))).toBe(
      true,
    );
    expect(sent.map((r) => r.opId)).toEqual(
      sent.map((r) => computeWireOpId("core-box", r.taskId, r.opSeq, r.op, r.args)),
    );
    expect(first?.waitMs).toBe(1000);
  });

  test("a machine renamed after its first call is reached by its new name", async () => {
    const seats = [{ name: "before", core: "core-a" }];
    const core = localCore();
    const reached: unknown[] = [];
    const rpc: Rpc = async (method, params = {}) =>
      method === "machine.list"
        ? { machines: seats.map((seat) => machineRow(seat.name, { id: seat.core })) }
        : core.rpc(method, params);
    const endpoint = fakeEndpoint("core-a", { shell: () => SHELL });
    const client = bunshinClient(hcClient(rpc), {
      transport: (remote) => (request, signal) => {
        reached.push(remote.on);
        return endpoint.transport(request, signal);
      },
    });
    await (await client.machines.get("before")).exec("true");
    seats.splice(0, 1, { name: "after", core: "core-a" });

    await (await client.machines.get("after")).exec("true");

    expect(reached).toEqual(["before", "after"]);
  });

  test("waits on the machine for one second at most, then only looks whether the op settled", async () => {
    const { endpoint, box } = await boxWith({ shell: () => SHELL }, 5);

    const ran = await box.exec("sleep 1000", { timeoutSeconds: 3000 });
    const asked = endpoint.requests.map((r) => [r.kind, "waitMs" in r ? r.waitMs : -1]);

    expect(ran.stdout).toBe("remote\n");
    expect(asked).toEqual([
      ["invoke", 1000],
      ["result", 0],
      ["result", 0],
      ["result", 0],
      ["result", 0],
      ["result", 0],
    ]);
  });

  test("at the deadline throws InvokeDeadlineError with the request id resultOf can ask", async () => {
    const { core, endpoint, box } = await boxWith({ shell: () => SHELL }, 1_000);

    const thrown = await caught(box.exec("sleep 5", { timeoutSeconds: 1 }));
    const requestId = thrown instanceof InvokeDeadlineError ? thrown.requestId : "";
    const later = await core.bunshin.resultOf(requestId);

    expect(thrown).toBeInstanceOf(InvokeDeadlineError);
    expect(thrown instanceof HubTransportError ? thrown.code : "").toBe("invoke_deadline");
    expect(requestId).toBe(invokes(endpoint.requests)[0]?.requestId ?? "missing");
    expect(later).toEqual({ state: "in-flight" });
  });

  test("an op's error reaches the caller as the caller-side path throws it, code included", async () => {
    const { box } = await boxWith({
      shell: () => {
        throw new FakeOpError({
          code: "invocation_failed",
          message: "no such handle",
          name: "CommandHandleLostError",
          data: { code: "unknown_handle" },
        });
      },
      "fs.glob": () => {
        throw new FakeOpError({ code: "invocation_failed", message: "bad", data: { code: 7 } });
      },
    });

    const failed = await caught(box.exec("x"));
    const plain = await caught(box.files.glob("*"));
    const cause = failed instanceof BunshinSessionError ? failed.cause : undefined;
    const plainCause = plain instanceof BunshinSessionError ? plain.cause : undefined;

    expect(cause instanceof Error ? [cause.name, cause.message] : []).toEqual([
      "CommandHandleLostError",
      "no such handle",
    ]);
    expect(Object.getOwnPropertyDescriptor(cause, "code")).toEqual({
      value: "unknown_handle",
      enumerable: true,
      writable: false,
      configurable: false,
    });
    expect(plainCause instanceof Error && "code" in plainCause).toBe(false);
  });

  test("any other wire error is a direct HubTransportError carrying the request id", async () => {
    const { endpoint, box } = await boxWith({
      shell: () => {
        throw new FakeOpError({ code: "indeterminate", message: "cut mid-run" });
      },
    });

    const thrown = await caught(box.exec("x"));

    expect(thrown).toBeInstanceOf(HubTransportError);
    expect(thrown instanceof HubTransportError ? [thrown.code, thrown.requestId] : []).toEqual([
      "indeterminate",
      invokes(endpoint.requests)[0]?.requestId ?? "missing",
    ]);
  });

  test("a lost line mid-wait is machine_unavailable with the request id and the hc error", async () => {
    const { endpoint, box } = await boxWith({ shell: () => SHELL }, 2);
    const lost = coreError("unavailable", "the link to the machine dropped");
    endpoint.failWhen((request) => (request.kind === "result" ? lost : undefined));

    const thrown = await caught(box.exec("x"));

    expect(thrown instanceof HubTransportError ? [thrown.code, thrown.requestId] : []).toEqual([
      "machine_unavailable",
      invokes(endpoint.requests)[0]?.requestId ?? "missing",
    ]);
    expect(thrown instanceof Error ? thrown.cause : undefined).toBe(lost);
  });

  test("a fanout deadline stops the wait with the signal's reason", async () => {
    const timers: (() => void)[] = [];
    const paused = Promise.withResolvers<void>();
    const held = Promise.withResolvers<void>();
    const endpoint = fakeEndpoint(
      "core-box",
      { shell: () => SHELL },
      {
        polls: 1,
        holdResults: () => held.promise,
      },
    );
    const core = localCore(
      [{ name: "box" }],
      {},
      {
        executor: "auto",
        transport: endpoint.factory,
        now: () => endpoint.clock.now,
        schedule: (_ms, fire) => {
          timers.push(fire);
          if (timers.length === 2) paused.resolve();
          return () => undefined;
        },
      },
    );
    const polled = endpoint.nextRequest().then(() => endpoint.nextRequest());
    const failed = Promise.withResolvers<unknown>();

    const result = core.bunshin.machines.fanout(
      ["box"],
      async (machine) => {
        failed.resolve(await caught(machine.exec("x")));
      },
      { timeoutSeconds: 0.1 },
    );
    await paused.promise;
    timers[1]?.();
    await polled;
    timers[0]?.();
    await result;
    const failure = await failed.promise;
    held.resolve();

    expect(failure).toBeInstanceOf(BunshinSessionError);
    const cause = failure instanceof BunshinSessionError ? failure.cause : failure;
    expect(cause instanceof Error || cause instanceof DOMException ? cause.name : "").toBe(
      "AbortError",
    );
  });

  test("invoke of an unknown name is refused directly and sends nothing", async () => {
    const { endpoint, box } = await boxWith({});

    const thrown = await caught(box.invoke("no.such.op", {}));

    expect(thrown).toBeInstanceOf(CapabilityUnavailableError);
    expect(box.tool("no.such.op")).toBeUndefined();
    expect(endpoint.requests).toEqual([]);
  });

  test("restartAgent returns the executor's answer", async () => {
    const { endpoint, box } = await boxWith({
      "agent.restart": () => ({ scheduledInMs: 1000, pid: 77 }),
    });

    const restarted = await box.restartAgent({ reason: "update" });

    expect(restarted).toEqual({ scheduledInMs: 1000, pid: 77 });
    expect(invokes(endpoint.requests).map((r) => [r.op, r.args])).toEqual([
      ["agent.restart", { reason: "update" }],
    ]);
  });
});
