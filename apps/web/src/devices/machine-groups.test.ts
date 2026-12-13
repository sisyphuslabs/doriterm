import { describe, expect, test } from "bun:test";
import { machineGroups } from "./machine-groups.ts";

const row = (name: string, state: "connected" | "connecting" | "needs_login" | "unreachable") => ({ name, state });

describe("Devices on a phone, state first (audit F3)", () => {
  test("machines that need the person lead, then the ones still connecting, then the connected; empty groups are left out", () => {
    const groups = machineGroups([
      row("studio", "connected"),
      row("build-box", "unreachable"),
      row("laptop", "needs_login"),
      row("nas", "connected"),
    ]);
    expect(groups.map((group) => [group.title, group.rows.map((each) => each.name)])).toEqual([
      ["Needs attention", ["build-box", "laptop"]],
      ["Connected", ["studio", "nas"]],
    ]);
  });

  test("a fleet that is all well has one group", () => {
    expect(machineGroups([row("studio", "connected")]).map((group) => group.title)).toEqual(["Connected"]);
    expect(machineGroups([row("studio", "connecting")]).map((group) => group.title)).toEqual(["Connecting"]);
  });
});
