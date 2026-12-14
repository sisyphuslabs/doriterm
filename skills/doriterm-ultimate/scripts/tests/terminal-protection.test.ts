import { describe, expect, test } from "bun:test";
import { isKind } from "../src/errors.ts";
import { terminalHandle, type TerminalHandle } from "../src/terminal-handle.ts";
import { fakeCore } from "./support/fake-core.ts";

const core = () =>
  fakeCore({
    terminals: [
      { address: "t1", name: "opened-0a1b" },
      { address: "t2", name: "helper", labels: { owner: "person" } },
      { address: "t3", name: "worker" },
      { address: "t4", name: "opened-ffee", state: "finished" },
      { address: "t5", name: "done-worker", state: "finished" },
    ],
  });

const outcome = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => "done",
    (error: unknown) => (isKind(error, "protected") ? "protected" : String(error)),
  );

const ACTIONS: readonly {
  readonly action: string;
  readonly method: string;
  readonly run: (handle: TerminalHandle) => Promise<unknown>;
}[] = [
  { action: "send", method: "terminal.send", run: (handle) => handle.send("rm -rf ~") },
  { action: "keys", method: "terminal.keys", run: (handle) => handle.keys("ctrl+c") },
  { action: "interrupt", method: "terminal.interrupt", run: (handle) => handle.interrupt() },
  { action: "label", method: "terminal.label", run: (handle) => handle.label({ x: "y" }) },
  { action: "kill", method: "terminal.kill", run: (handle) => handle.kill() },
  { action: "remove", method: "terminal.rm", run: (handle) => handle.remove() },
  { action: "close", method: "terminal.rm", run: (handle) => handle.close() },
];

describe("terminals a person opened", () => {
  for (const address of ["t1", "t4"]) {
    test.each(ACTIONS)(
      `$action on ${address} is refused and never reaches the terminal`,
      async ({ method, run }) => {
        const fake = core();

        expect(await outcome(run(terminalHandle(fake.rpc, address)))).toBe("protected");

        expect(fake.calls().map((call) => call.method)).not.toContain(method);
        expect(fake.addresses()).toContain(address);
      },
    );
  }

  test.each(ACTIONS)(
    "$action on a terminal the core no longer knows is refused",
    async ({ method, run }) => {
      const fake = core();

      expect(await outcome(run(terminalHandle(fake.rpc, "t9")))).not.toBe("done");

      expect(fake.calls().map((call) => call.method)).not.toContain(method);
    },
  );
});

describe("terminals an agent opened", () => {
  test("a label claiming a person does not protect it: who opened it decides", async () => {
    const fake = core();

    expect(await outcome(terminalHandle(fake.rpc, "t2").send("echo hi"))).toBe("done");

    expect(fake.calls().filter((call) => call.method === "terminal.send")).toHaveLength(1);
  });
});
