import { describe, expect, spyOn, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { CapabilityUnavailableError, direct, HubTransportError } from "../src/bunshin/errors.ts";
import type { SentRequest } from "../src/bunshin/executor-invoke.ts";
import { boxWith, caught, invokes, SHELL } from "./support/fake-endpoint.ts";
import { localCore } from "./support/local-core.ts";

describe("onRequest", () => {
  test("hears each invoke once, before it is sent, and a listener that throws breaks nothing", async () => {
    const heard: SentRequest[] = [];
    const reports: string[] = [];
    const { endpoint, box } = await boxWith({ shell: () => SHELL }, 2, {
      onRequest: (sent) => {
        heard.push(sent);
        expect(endpoint.requests).toEqual([]);
        throw new Error("listener broke");
      },
      reportError: (error) => {
        reports.push(error instanceof Error ? error.message : String(error));
      },
    });

    const ran = await box.exec("x");
    const [invoke] = invokes(endpoint.requests);

    expect(ran.stdout).toBe("remote\n");
    expect(heard).toEqual([
      {
        requestId: invoke?.requestId ?? "",
        machineId: "core-box",
        op: "shell",
        opId: invoke?.opId ?? "",
      },
    ]);
    expect(reports).toEqual(["listener broke"]);
    expect(endpoint.requests.length).toBe(3);
  });
});

test("an onRequest that throws is a warning when no reportError is given", async () => {
  const warned = spyOn(process, "emitWarning").mockImplementation(() => undefined);
  try {
    const { box } = await boxWith({ shell: () => SHELL }, 2, {
      onRequest: () => {
        throw new Error("listener broke");
      },
    });

    expect((await box.exec("x")).stdout).toBe("remote\n");
    expect(warned.mock.calls.map(([warning]) => String(warning))).toEqual([
      "Error: listener broke",
    ]);
  } finally {
    warned.mockRestore();
  }
});

describe("where the executor is not used", () => {
  test("a machine without Bun runs on the caller side, and is not asked again", async () => {
    let asked = 0;
    const noBun = direct(new CapabilityUnavailableError("executor", "box has no Bun"));
    const core = localCore(
      [{ name: "box" }],
      {},
      {
        executor: "auto",
        transport: () => () => {
          asked += 1;
          return Promise.reject(noBun);
        },
      },
    );
    const box = await core.bunshin.machines.get("box");
    const file = join(core.home("box"), "seen.txt");
    writeFileSync(file, "x");

    const first = await box.exec(`cat ${file}`);
    const second = await box.exec(`cat ${file}`);
    const restart = await caught(box.restartAgent());

    expect([first.stdout, second.stdout, asked]).toEqual(["x", "x", 1]);
    expect(restart).toBeInstanceOf(CapabilityUnavailableError);
    expect(() => box.withTask("t")).toThrow(CapabilityUnavailableError);
  });

  test("any other executor failure is the call's own error", async () => {
    const broken = new HubTransportError("invocation_failed", "bun crashed");
    const core = localCore(
      [{ name: "box" }],
      {},
      {
        executor: "auto",
        transport: () => () => Promise.reject(broken),
      },
    );
    const box = await core.bunshin.machines.get("box");

    expect(await caught(box.exec("true"))).toBe(broken);
  });

  test("executor off keeps every call on the caller side", async () => {
    let asked = 0;
    const core = localCore(
      [{ name: "box" }],
      {},
      {
        executor: "off",
        transport: () => () => {
          asked += 1;
          return Promise.reject(new Error("not used"));
        },
      },
    );
    const box = await core.bunshin.machines.get("box");

    const ran = await box.exec("echo local");
    const restart = await caught(box.restartAgent());

    expect([ran.stdout, asked]).toEqual(["local\n", 0]);
    expect(restart).toBeInstanceOf(CapabilityUnavailableError);
  });
});
