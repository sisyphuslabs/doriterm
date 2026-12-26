import { describe, expect, test } from "bun:test";
import { EXECUTOR_OPS, NATIVE_OPS, servedOps } from "../src/bunshin/catalog.ts";
import { BunshinSessionError, CapabilityUnavailableError } from "../src/bunshin/errors.ts";
import type { FakeOp } from "./support/fake-endpoint.ts";
import { boxWith, caught, invokes, SHELL } from "./support/fake-endpoint.ts";
import { localCore } from "./support/local-core.ts";

const INVOKED = NATIVE_OPS.filter((entry) => entry.exposure === "invoke").map((entry) => entry.op);

const answering: Readonly<Record<string, FakeOp>> = Object.fromEntries([
  ...servedOps(true).map((op): [string, FakeOp] => [op, () => ({ answered: op })]),
  ["agent.restart", () => ({ scheduledInMs: 1000, pid: 7 })],
  ["shell", () => SHELL],
]);

const isDirectRefusal = (error: unknown, op: string): boolean =>
  error instanceof CapabilityUnavailableError &&
  !(error instanceof BunshinSessionError) &&
  error.capability === op &&
  error.message.includes(op);

describe("every invoke op bunshin's registry exposes answers or is refused directly", () => {
  test("on a machine with an executor: served ops answer, the rest refuse with their reason", async () => {
    const { box, endpoint } = await boxWith(answering);
    const outcomes = new Map<string, "answered" | "refused" | "other">();

    for (const op of INVOKED) {
      const outcome = await caught(box.invoke(op, {}));
      outcomes.set(
        op,
        outcome === "resolved" ? "answered" : isDirectRefusal(outcome, op) ? "refused" : "other",
      );
    }

    const served = new Set<string>(servedOps(true));
    expect([...outcomes.entries()].filter(([, said]) => said === "other")).toEqual([]);
    expect(INVOKED.filter((op) => outcomes.get(op) === "answered")).toEqual(
      INVOKED.filter((op) => served.has(op)),
    );
    expect(invokes(endpoint.requests).map((request) => request.op)).toEqual(
      INVOKED.filter((op) => served.has(op)),
    );
  });

  test("each refusal says why and what to use instead", async () => {
    const { box } = await boxWith(answering);
    const why = async (op: string) => {
      const error = await caught(box.invoke(op, {}));
      return error instanceof Error ? error.message : String(error);
    };

    expect(await why("service.restart")).toContain("restartAgent restarts the executor");
    expect(await why("release")).toContain("no hub release channel");
    expect(await why("bridge.invoke")).toContain("hc has no bridge");
    expect(await why("artifact.transfer.serve")).toContain("no peer artifact transfer");
    expect(await why("artifact.put")).toContain("hub-http");
  });

  test("a name the registry lacks is refused unwrapped, on a plain and on a task-scoped machine", async () => {
    const { box, endpoint } = await boxWith(answering);

    const plain = await caught(box.invoke("no.such.op", {}));
    const scoped = await caught(box.withTask("t1").invoke("no.such.op", {}));
    const bridged = await caught(box.withTask("t1").invoke("bridge.list", {}));

    expect(isDirectRefusal(plain, "no.such.op")).toBe(true);
    expect(isDirectRefusal(scoped, "no.such.op")).toBe(true);
    expect(isDirectRefusal(bridged, "bridge.list")).toBe(true);
    expect(invokes(endpoint.requests)).toEqual([]);
  });
});

// bunshin's protocol conformance-fixtures.ts doctorReport, plus the executor block.
const NATIVE_DOCTOR = {
  arch: "arm64",
  capabilities: ["echo"],
  cpu: { cores: 10, model: "Apple Silicon" },
  disk: [{ free: 500, mount: "/", total: 1000 }],
  kernel: "25.0.0",
  load: [0, 1, 2],
  memFree: 17_179_869_184,
  memTotal: 34_359_738_368,
  netIfaces: [{ addresses: ["127.0.0.1"], name: "lo0" }],
  os: "darwin",
  permissions: [{ granted: false, name: "screen-recording" }],
  sandboxAvailable: false,
  shell: "/bin/zsh",
  status: "ok",
  executor: { tree: "0123456789abcdef" },
};

describe("doctor.report through the client", () => {
  test("goes to the executor as a read and comes back whole", async () => {
    const { box, endpoint } = await boxWith({ "doctor.report": () => NATIVE_DOCTOR });

    const got = await box.invoke("doctor.report", {});

    expect(got).toEqual(NATIVE_DOCTOR);
    expect(invokes(endpoint.requests).map(({ op, effect }) => ({ op, effect }))).toEqual([
      { op: "doctor.report", effect: "read" },
    ]);
  });
});

describe("listTools and tool() give exactly what is served", () => {
  test("with an executor: the shared ops and the executor's own, each with bunshin's fields", async () => {
    const { core, box } = await boxWith(answering);

    const tools = await core.bunshin.listTools("box");

    expect(tools.map((tool) => tool.name)).toEqual([...servedOps(true)]);
    expect(
      tools.every(
        (tool) =>
          tool.capability === tool.name &&
          tool.transport === "built-in" &&
          tool.version === "1.0.0" &&
          tool.description !== "",
      ),
    ).toBe(true);
    expect(INVOKED.filter((op) => box.tool(op) !== undefined)).toEqual(
      INVOKED.filter((op) => servedOps(true).some((served) => served === op)),
    );
    expect(box.tool("no.such.op")).toBeUndefined();
    expect(await box.tool("doctor.report")?.({})).toEqual({ answered: "doctor.report" });
  });

  test("without an executor: the executor's ops are neither listed nor callable, and say Bun", async () => {
    const core = localCore([{ name: "box" }], {}, { executor: "off" });
    const box = await core.bunshin.machines.get("box");

    const tools = await core.bunshin.listTools("box");
    const refused = await Promise.all(EXECUTOR_OPS.map((op) => caught(box.invoke(op, {}))));

    expect(tools.map((tool) => tool.name)).toEqual([...servedOps(false)]);
    expect(EXECUTOR_OPS.map((op) => box.tool(op))).toEqual([undefined, undefined]);
    expect(refused.map((error, at) => isDirectRefusal(error, EXECUTOR_OPS[at] ?? ""))).toEqual([
      true,
      true,
    ]);
    expect(String(refused[1])).toContain("Bun 1.5");
  });
});
