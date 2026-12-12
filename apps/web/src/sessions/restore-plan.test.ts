import { expect, test } from "bun:test";
import type { Restorable } from "./restorable.ts";
import { restorePlan } from "./restore-plan.ts";

const row = (command: readonly string[], rerun: boolean): Restorable => ({
  address: "build-box/t4",
  name: "api",
  machine: "build-box",
  folder: "~/api",
  command,
  endedMs: 0,
  rerun,
});

test("a shell or agent session re-runs in its folder on its machine", () => {
  expect(restorePlan(row(["omo"], true))).toEqual({
    run: { cwd: "~/api", on: "build-box", argv: ["omo"] },
    typed: null,
  });
});

test("any other command opens a shell there and is typed at the prompt, never run", () => {
  expect(restorePlan(row(["bun", "run", "deploy"], false))).toEqual({
    run: { cwd: "~/api", on: "build-box" },
    typed: "bun run deploy",
  });
  expect(restorePlan(row(["echo", "it's done"], false)).typed).toBe(`echo 'it'\\''s done'`);
});
