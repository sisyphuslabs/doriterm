import { expect, test } from "bun:test";
import { HcRpcError } from "@doriface/protocol";
import { needsNewerCore } from "./needs-core.ts";

test("an unknown method or an unsupported reply means the core is too old for the feature", () => {
  expect(needsNewerCore(new HcRpcError({ code: -32601, message: "no such method" }))).toBe(true);
  expect(needsNewerCore(new HcRpcError({ code: -32000, message: "x", data: { kind: "unsupported" } }))).toBe(true);
});

test("any other failure is not read as an old core", () => {
  expect(needsNewerCore(new HcRpcError({ code: -32000, message: "x", data: { kind: "not_found" } }))).toBe(false);
  expect(needsNewerCore(new Error("socket closed"))).toBe(false);
});
