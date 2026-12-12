import { describe, expect, test } from "bun:test";
import { coreError } from "../src/errors.ts";
import { toBase64 } from "../src/json.ts";
import { machinesApi } from "../src/machines.ts";
import { fakeCore } from "./support/fake-core.ts";

const fleet = () =>
  fakeCore({
    machines: [
      { name: "build", state: "connected" },
      { name: "flaky", state: "connected" },
      { name: "laptop", state: "unreachable" },
    ],
    exec: (machine) => {
      if (machine === "flaky") throw coreError("unavailable", "line dropped");
      return { code: 0, stdout: toBase64(`ran on ${machine ?? "local"}\n`), stderr: "", ms: 3 };
    },
  });

describe("fanout", () => {
  test("each machine keeps its own outcome: a result, a failure, or skipped for being offline", async () => {
    const result = await machinesApi(fleet().rpc).fanout("all", (machine) =>
      machine.exec("uptime"),
    );

    expect(result.fulfilled.map(({ machine, value }) => [machine, value.stdout])).toEqual([
      ["local", "ran on local\n"],
      ["build", "ran on build\n"],
    ]);
    expect(result.rejected.map(({ machine }) => machine)).toEqual(["flaky"]);
    expect(result.skipped).toEqual([{ machine: "laptop", reason: "unreachable" }]);
  });

  test("a name that is not on the roster is reported as a failure, never dropped", async () => {
    const result = await machinesApi(fleet().rpc).fanout(["build", "ghost"], (machine) =>
      machine.exec("id"),
    );

    expect(result.fulfilled.map(({ machine }) => machine)).toEqual(["build"]);
    expect(result.rejected.map(({ machine }) => machine)).toEqual(["ghost"]);
  });

  test("remote leaves this machine out", async () => {
    const result = await machinesApi(fleet().rpc).fanout("remote", (machine) => machine.exec("id"));

    expect(result.fulfilled.map(({ machine }) => machine)).toEqual(["build"]);
  });
});

describe("fanout selectors and failures", () => {
  test("a predicate picks the machines it accepts", async () => {
    const result = await machinesApi(fleet().rpc).fanout(
      (machine) => machine.name.startsWith("b") || machine.local,
      (machine) => machine.exec("id"),
    );

    expect(result.fulfilled.map(({ machine }) => machine)).toEqual(["local", "build"]);
    expect(result.rejected).toEqual([]);
  });

  test("a callback that throws before it returns a promise fails only its own machine", async () => {
    const result = await machinesApi(fleet().rpc).fanout(["local", "build"], (machine) => {
      if (machine.name === "build") throw new Error("bad input for build");
      return machine.exec("id");
    });

    expect(result.fulfilled.map(({ machine }) => machine)).toEqual(["local"]);
    expect(result.rejected.map(({ machine }) => machine)).toEqual(["build"]);
  });
});
