import { expect, test } from "bun:test";
import { terminal } from "../roster/fake-core.test-support.ts";
import { running } from "./running.ts";

test("lists live terminals only, the one that needs you first, with their space and machine", () => {
  const rows = running(
    [
      terminal("t1", { name: "tests" }),
      terminal("t2", { name: "old", state: "finished" }),
      terminal("build-box/t3", { name: "deploy", status: { state: "blocked" } }),
    ],
    (address) => (address === "t1" ? "website" : undefined),
  );
  expect(rows.map(({ title, where }) => [title, where])).toEqual([
    ["deploy", "build-box"],
    ["tests", "website \u00b7 this machine"],
  ]);
});
