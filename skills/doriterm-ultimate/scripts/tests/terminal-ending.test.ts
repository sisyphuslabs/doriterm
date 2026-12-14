// How a terminal's program ended (#63): an interrupt or a kill reports its signal, so it never reads
// as a normal exit with a missing code.
import { describe, expect, test } from "bun:test";
import { connect } from "../sdk.ts";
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
