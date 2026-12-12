import { expect, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import type { MemberEntry } from "./mesh-connections.ts";
import { attachedMachineName } from "./hello-name.ts";

const answering = (name: string) => ({ hello: { core: { id: "core-1", name } } }) as unknown as HcConnection;
const member = (connection: HcConnection, hostId: string, hostName: string): MemberEntry => ({
  target: { hostId, hostName, hostKey: "k", directUrl: "", meshId: "mesh" },
  state: { phase: "open", connection, path: "relay" },
});

test("switching between two members keeps each name on its own connection (#1902)", () => {
  const a = answering("os-a");
  const b = answering("os-b");
  const alpha = member(a, "a", "Office");
  const beta = member(b, "b", "Studio");
  for (const entries of [
    [alpha, beta],
    [beta, alpha],
  ]) {
    expect(attachedMachineName(a, entries)).toBe("Office");
    expect(attachedMachineName(b, entries)).toBe("Studio");
  }
  expect(attachedMachineName(a, [beta, member(a, "a", "Upstairs")])).toBe("Upstairs");
  expect(attachedMachineName(a, [beta])).toBe("os-a");
});

test("a reconnecting workspace retains the name of its dropped connection", () => {
  const stale = answering("os-a");
  const entry = member(stale, "a", "Office");
  expect(attachedMachineName(stale, [{ ...entry, state: { phase: "connecting", attempt: 1, stale } }])).toBe("Office");
});

test("paired, unnamed and unknown hosts fall back to their own hello", () => {
  const a = answering("os-a");
  const paired = member(a, "a", "Office");
  expect(
    attachedMachineName(a, [{ ...paired, target: { hostId: "a", hostName: "Office", hostKey: "k", directUrl: "" } }]),
  ).toBe("os-a");
  expect(attachedMachineName(a, [member(a, "a", "")])).toBe("os-a");
  expect(attachedMachineName(a, [])).toBe("os-a");
});
