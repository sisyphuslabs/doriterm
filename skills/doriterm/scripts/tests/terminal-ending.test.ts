// How a terminal's program ended (#63): an interrupt or a kill reports its signal, so it never reads
// as a normal exit with a missing code.
import { describe, expect, test } from "bun:test";
import { connect } from "../sdk.ts";
import { hasCode } from "../src/errors.ts";
import { fakeCore } from "./support/fake-core.ts";

// hc's reply after ctrl+c ended `sleep 300` through its shell (measured on hc 0.1.22).
const INTERRUPTED = {
  children: [],
  ended: true,
  exit_code: null,
  reason: "exit",
  signal: 2,
  status: null,
  terminal: "t3",
  turn: 0,
};

const dtWith = (answers: Readonly<Record<string, () => unknown>>) =>
  connect({ rpc: fakeCore({ terminals: [{ address: "t3", name: "job" }], answers }).rpc });

describe("wait after an interrupt (#63)", () => {
  test("names the signal that ended the program", async () => {
    const dt = dtWith({ "terminal.wait": () => INTERRUPTED });

    expect(await dt.terminal("t3").wait()).toEqual({
      ended: true,
      reason: "exit",
      status: undefined,
      exitCode: undefined,
      signal: 2,
      signalName: "SIGINT",
    });
  });

  test("a normal exit carries its code and no signal", async () => {
    const dt = dtWith({
      "terminal.wait": () => ({ ...INTERRUPTED, exit_code: 0, signal: null }),
    });

    expect(await dt.terminal("t3").wait()).toMatchObject({
      exitCode: 0,
      signal: undefined,
      signalName: undefined,
    });
  });

  test("a signal whose number differs between systems keeps its number and no name", async () => {
    const dt = dtWith({ "terminal.wait": () => ({ ...INTERRUPTED, signal: 30 }) });

    expect(await dt.terminal("t3").wait()).toMatchObject({ signal: 30, signalName: undefined });
  });
});

describe("a finished terminal's row (#63)", () => {
  test("get names the signal that ended it", async () => {
    const dt = dtWith({
      "terminal.get": () => ({
        address: "t3",
        state: "finished",
        reason: "killed",
        exit_code: null,
        signal: 9,
      }),
    });

    expect(await dt.terminals.get("t3")).toMatchObject({
      exitCode: undefined,
      signal: 9,
      signalName: "SIGKILL",
    });
  });
});

describe("ending a terminal hc removes when its program ends", () => {
  const job = (removeOnExit: boolean) => {
    const core = fakeCore({ terminals: [{ address: "t3", name: "job", removeOnExit }] });
    return { core, term: connect({ rpc: core.rpc }).terminal("t3") };
  };

  test("kill answers with its row, finished", async () => {
    const { core, term } = job(true);

    expect(await term.kill()).toMatchObject({ address: "t3", name: "job", state: "finished" });
    expect(core.addresses()).toEqual([]);
  });

  test("close resolves", async () => {
    const { core, term } = job(true);

    await term.close();

    expect(core.addresses()).toEqual([]);
  });

  test("two closes that cross both resolve", async () => {
    const { core, term } = job(false);

    await Promise.all([term.close(), term.close()]);

    expect(core.addresses()).toEqual([]);
  });

  test("two removes that cross both resolve", async () => {
    const { core, term } = job(false);
    await term.kill();

    await Promise.all([term.remove(), term.remove()]);

    expect(core.addresses()).toEqual([]);
  });

  test("an address that holds no terminal is still not_found", async () => {
    const { core } = job(true);
    const absent = connect({ rpc: core.rpc }).terminal("t9");

    const failures = await Promise.allSettled([absent.kill(), absent.close()]);

    expect(
      failures.map((each) => each.status === "rejected" && hasCode(each.reason, "not_found")),
    ).toEqual([true, true]);
  });
});
