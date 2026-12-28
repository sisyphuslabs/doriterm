import { expect, test } from "bun:test";
import type { Raw } from "../src/json.ts";
import { judge } from "../src/task-report-evidence.ts";
import { terminalRow } from "./support/hc-shapes.ts";
import { says } from "./support/task-mesh.ts";

const HANDED = { terminal: "t3", pid: 100, turn: 2 };
const seen = (more: Raw, handed = HANDED) =>
  judge("bee/t3", handed, terminalRow("bee/t3", { pid: 100, argv: ["claude"], ...more }));

test.each([
  ["died", "exited with code 3", { state: "finished", exit_code: 3 }],
  ["died", "ended by SIGKILL", { state: "finished", signal: 9 }],
  ["died", "holder_lost", { state: "finished", reason: "holder_lost" }],
  ["not_started", "no turn has begun", says("idle", 2)],
  ["quiet", "turn 2 to 3", says("idle", 3)],
  ["quiet", "says error now", says("error", 3, "words of its own")],
  ["waiting", "waits on a person (blocked)", says("blocked", 2, "words of its own")],
  ["working", "says it is working", says("working", 2)],
  ["unknown", "does not tell its core", {}],
  ["unknown", "now runs another (pid 200)", { ...says("idle", 3), pid: 200 }],
  ["unknown", "runs no program", { pid: null, keep: true, reason: "server_stop" }],
] as const)("without a report it is %s when %s", (state, evidence, more) => {
  const judged = seen(more);

  expect(judged.state).toBe(state);
  expect(judged.evidence).toContain(evidence);
  expect(judged.evidence).not.toContain("words of its own");
});

test("a terminal its core no longer has was removed after its program ended", () => {
  expect(judge("t3", HANDED, undefined).state).toBe("died");
});

test("a kept terminal whose first program was never recorded proves nothing", () => {
  const judged = judge(
    "t3",
    { terminal: "t3", pid: undefined, turn: 0 },
    terminalRow("t3", { pid: 100, keep: true, ...says("idle", 0) }),
  );

  expect(judged.state).toBe("unknown");
});
