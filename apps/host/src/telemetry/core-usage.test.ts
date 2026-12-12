import { expect, test } from "bun:test";
import type { Terminal } from "@doriface/protocol";
import { coreUsage } from "./core-usage.ts";
import type { UsageCount, UsageRecorder } from "./usage-counts.ts";

function recorder() {
  const counts: UsageCount[] = [];
  const alive: number[] = [];
  const usage: UsageRecorder = {
    count: (name) => void counts.push(name),
    agentTerminals: (count) => void alive.push(count),
    deviceConnected: () => {},
  };
  return { usage, counts, alive };
}

const terminal = (address: string, fields: Partial<Terminal> = {}): Terminal => ({
  address,
  argv: ["sh"],
  cols: 80,
  rows: 24,
  created_ms: 0,
  cwd: "/",
  labels: {},
  screen: "exact",
  state: "live",
  ...fields,
});

const END = { reason: "exited", exit_code: 0, signal: null, finished_ms: 1 };

test("each terminal started here counts, one another machine's terminal started is also a mesh run", () => {
  const r = recorder();
  const observer = coreUsage(r.usage);
  observer.event({ seq: 1, type: "created", terminal: "t1", data: terminal("t1") });
  observer.event({ seq: 1, type: "created", terminal: "t2", data: terminal("t2", { parent: "t1" }) });
  observer.event({ seq: 1, type: "created", terminal: "t3", data: terminal("t3", { parent: "box/t7" }) });
  // An added machine's terminal is that machine's to count.
  observer.event({ seq: 1, type: "created", terminal: "t4", machine: "box", data: terminal("t4") });
  observer.event({ seq: 1, type: "created", terminal: "box/t5", data: terminal("box/t5") });
  expect(r.counts).toEqual(["terminals_started", "terminals_started", "terminals_started", "mesh_runs"]);
});

test("agent terminals are the live ones reporting their state, recounted on each change and on each listing", () => {
  const r = recorder();
  const observer = coreUsage(r.usage);
  observer.listed([
    terminal("t1", { reported: true }),
    terminal("t2", { status: { state: "working", app: "claude" } }),
    terminal("t3"),
    terminal("t4", { reported: true, state: "finished" }),
    terminal("box/t1", { reported: true }),
  ]);
  const status = { status: { state: "idle" }, records: {}, reported: true };
  observer.event({ seq: 1, type: "status", terminal: "t3", data: status });
  observer.event({ seq: 1, type: "finished", terminal: "t1", data: END });
  observer.event({ seq: 1, type: "removed", terminal: "t2", data: {} });
  observer.event({ seq: 1, type: "title", terminal: "t3", data: { title: "x" } });
  observer.listed([terminal("t3", { reported: true }), terminal("t5", { reported: true })]);
  expect(r.alive).toEqual([2, 3, 2, 1, 2]);
});
