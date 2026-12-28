import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bunshinClient } from "../src/bunshin/client.ts";
import { endpointTransport, type TransportFactory } from "../src/bunshin/endpoint-transport.ts";
import type { StandaloneMachine } from "../src/bunshin/machine.ts";
import { hcClient } from "../src/hc/client.ts";
import type { Raw } from "../src/json.ts";
import type { Rpc } from "../src/rpc.ts";
import { localCore } from "./support/local-core.ts";
import { scratchDir } from "./support/scratch.ts";

const sdkTree = (): string => {
  const root = scratchDir();
  mkdirSync(join(root, "endpoint"));
  writeFileSync(join(root, "endpoint", "main.ts"), "export {};\n");
  return root;
};

type Held = { readonly method: string; readonly params: Raw };

/**
 * One fanout target over a real transport. The first call of its work that `at` picks is held, the deadline fires,
 * the call goes on, and `started` is what the machine was asked for from then on.
 */
const pastDeadline = async (
  at: (call: Held) => boolean,
  work: (machine: StandaloneMachine) => Promise<unknown>,
  options: { readonly executor?: "off"; readonly noBun?: true } = {},
) => {
  const core = localCore([{ name: "a" }]);
  const reached = Promise.withResolvers<void>();
  const goOn = Promise.withResolvers<void>();
  const started: Held[] = [];
  let holding = false;
  let late = false;
  const rpc: Rpc = async (method, params = {}) => {
    if (late) started.push({ method, params });
    if (holding && at({ method, params })) {
      holding = false;
      reached.resolve();
      await goOn.promise;
    }
    // The install looks for Bun on the machine's PATH.
    const bare = options.noBun === true && String(params["line"]).includes("command -v bun");
    return core.rpc(method, bare ? { ...params, env: { PATH: "/nonexistent" } } : params);
  };
  const timers: (() => void)[] = [];
  const sending: Promise<unknown>[] = [];
  const real = endpointTransport({ root: sdkTree(), schedule: () => () => undefined });
  const transport: TransportFactory = (remote, machineId) => {
    const send = real(remote, machineId);
    return (request, signal) => {
      const sent = send(request, signal);
      sending.push(sent);
      return sent;
    };
  };
  const client = bunshinClient(hcClient(rpc), {
    executor: options.executor ?? "auto",
    transport,
    schedule: (_ms, fire) => {
      timers.push(fire);
      return () => undefined;
    },
  });
  const worked = Promise.withResolvers<unknown>();
  const fanout = client.machines.fanout(
    ["a"],
    (machine) => {
      holding = true;
      const running = work(machine);
      worked.resolve(running.catch((error: unknown) => error));
      return running;
    },
    { timeoutSeconds: 1 },
  );
  await reached.promise;
  timers[0]?.();
  const { rejected } = await fanout;
  late = true;
  goOn.resolve();
  await Promise.allSettled([worked.promise, ...sending]);
  return { reported: rejected.map(({ error }) => error.name), started };
};

const commands = (calls: readonly Held[]) =>
  calls.filter(
    ({ method, params }) =>
      method === "terminal.run" || Array.isArray(params["argv"]) || params["line"] === "echo ran",
  );

const TIMED_OUT = ["FanoutTimeoutError"];

describe("a fanout target reported as timed out starts nothing afterwards", () => {
  test("its executor was still being installed", async () => {
    const { reported, started } = await pastDeadline(
      ({ method }) => method === "machine.exec",
      (machine) => machine.exec("echo ran"),
    );

    expect([reported, commands(started)]).toEqual([TIMED_OUT, []]);
  });

  test("a large write whose machine then turns out to have no Bun", async () => {
    const { reported, started } = await pastDeadline(
      ({ method }) => method === "machine.exec",
      (machine) => machine.files.write("never", new Uint8Array(70_000)),
      { noBun: true },
    );

    expect([reported, started]).toEqual([TIMED_OUT, []]);
  });

  test("the terminal of a long command was still being prepared", async () => {
    const { reported, started } = await pastDeadline(
      ({ params }) => params["line"] === "mktemp -d",
      (machine) => machine.exec("echo ran", { timeoutSeconds: 700 }),
      { executor: "off" },
    );

    expect([reported, commands(started)]).toEqual([TIMED_OUT, []]);
  });
});
