import { expect, test } from "bun:test";
import { runInHome } from "./run-home.ts";

const encode = (message: object): Uint8Array => new TextEncoder().encode(JSON.stringify(message));
const run = (params?: object): Uint8Array =>
  encode({ jsonrpc: "2.0", id: 7, method: "terminal.run", ...(params === undefined ? {} : { params }) });
const paramsOf = (payload: Uint8Array | undefined): unknown =>
  payload === undefined ? undefined : JSON.parse(new TextDecoder().decode(payload)).params;

test("a local run that names no folder starts in home, whether cwd is missing, null or empty (#3040)", () => {
  expect(paramsOf(runInHome(run(), "/home/u"))).toEqual({ cwd: "/home/u" });
  expect(paramsOf(runInHome(run({ argv: ["sh"] }), "/home/u"))).toEqual({ argv: ["sh"], cwd: "/home/u" });
  expect(paramsOf(runInHome(run({ cwd: null }), "/home/u"))).toEqual({ cwd: "/home/u" });
  expect(paramsOf(runInHome(run({ cwd: "" }), "/home/u"))).toEqual({ cwd: "/home/u" });
});

test("a run that names its folder, or runs on another machine, goes as it is", () => {
  expect(runInHome(run({ cwd: "/work/app" }), "/home/u")).toBeUndefined();
  expect(runInHome(run({ on: "studio" }), "/home/u")).toBeUndefined();
  expect(runInHome(encode({ jsonrpc: "2.0", id: 8, method: "terminal.list", params: {} }), "/home/u")).toBeUndefined();
});
