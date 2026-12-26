import { expect, test } from "bun:test";
import { machineNotice } from "./reconnect-status.tsx";

// #5286: while a terminal's input is held nothing typed is sent, so no sentence beside it may promise that it will be.
for (const [offline, first] of [
  [false, "Reconnecting to b."],
  [true, "Offline. Reconnects to b when the network is back."],
] as const) {
  test(`${offline ? "offline" : "reconnecting"}: what is typed will be sent`, () => {
    expect(machineNotice({ machine: "b", offline }, null, false).detail).toBe(`${first} Your typing will be sent.`);
  });

  test(`${offline ? "offline" : "reconnecting"} with input held: no promise`, () => {
    const { label, detail } = machineNotice({ machine: "b", offline }, null, true);
    expect(detail).toBe(first);
    expect(label).not.toContain("typing");
  });
}
