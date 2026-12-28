import { describe, expect, test } from "bun:test";
import { agentStart, type AgentStartOptions } from "../src/agent-start.ts";
import { SIGN_IN } from "../src/agents.ts";
import { isKind } from "../src/errors.ts";
import type { Raw } from "../src/json.ts";
import { child, childRig } from "./support/child-rig.ts";

type Answers = NonNullable<NonNullable<Parameters<typeof childRig>[0]>["answers"]>;

/** A core that starts one agent, t5 or box/t5, which then shows `row`. */
const starting = (row: Raw, answers: Answers = {}) => {
  const rig = childRig({
    rows: [child("t5", row), child("box/t5", row)],
    answers: {
      "templates.list": () => ({
        templates: [{ name: "reviewer", description: "", command: "x" }],
      }),
      "terminal.run": ({ on }) => ({ address: on === "box" ? "box/t5" : "t5", argv: [] }),
      "terminal.kill": () => ({ address: "box/t5" }),
      "terminal.rm": () => ({ removed: "box/t5" }),
      ...answers,
    },
  });
  const start = agentStart({
    rpc: rig.rpc,
    caller: "t1",
    events: rig.events,
    schedule: rig.schedule,
  });
  const ran = () =>
    rig.calls.flatMap(({ method, params }) => (method === "terminal.run" ? [params["argv"]] : []));
  return { rig, start, ran, methods: () => rig.calls.map(({ method }) => method) };
};
const IDLE = { status: { state: "idle" } };

describe("what an agent is started with", () => {
  test.each<[string, string, AgentStartOptions, readonly string[]]>([
    ["claude", "fix it", {}, ["claude", "fix it"]],
    ["codex", "fix it", {}, ["codex", "--no-daemon", "fix it"]],
    ["omo", "fix it", { args: ["--model", "m"] }, ["omo", "--model", "m", "fix it"]],
    ["reviewer", "-x only", {}, ["reviewer", "-x only"]],
    ["claude", "--help me", {}, ["claude", " --help me"]],
    ["codex", "review", {}, ["codex", "--no-daemon", " review"]],
    ["omo", "@notes.md", {}, ["omo", " @notes.md"]],
    ["claude", "/compact", {}, ["claude", "/compact"]],
  ])("%s with %p", async (agent, task, options, argv) => {
    const { start, ran } = starting({});
    await start(agent, task, options);
    expect(ran()).toEqual([argv]);
  });

  test.each<[string, string, AgentStartOptions]>([
    ["reviwer", "look", {}],
    ["reviewer", "look", { args: ["--model", "m"] }],
    ["claude", "  ", {}],
  ])("%s with %p and %p is refused before anything runs", async (agent, task, options) => {
    const { start, ran } = starting({});
    const refused = await start(agent, task, options).catch((error: unknown) => error);
    expect(isKind(refused, "usage")).toBe(true);
    expect(ran()).toEqual([]);
  });

  test.each<[string, Raw]>([
    ["cat", {}],
    ["codex", { template: "codex" }],
  ])("%s that meant something else on another machine is ended and refused", async (agent, row) => {
    const { start, methods } = starting(row);
    const refused = await start(agent, "look", { on: "box" }).catch((error: unknown) => error);
    expect(isKind(refused, "usage")).toBe(true);
    expect(methods().slice(-2)).toEqual(["terminal.kill", "terminal.rm"]);
  });
});

describe("whether the task was delivered", () => {
  test("it is once the agent is seen at work, not while it is idle at its start", async () => {
    const { rig, start } = starting(IDLE);
    const asked = start("omo", "fix it");
    await rig.looked("terminal.get");
    rig.set(child("t5"));
    rig.event("t5", "status");
    expect(await asked).toMatchObject({ delivered: true, reason: undefined });
  });

  test.each<[string, Raw, string]>([
    ["blocked", { status: { state: "blocked", msg: "trust this folder" } }, "trust this folder"],
    ["error", { status: { state: "error", msg: "no login" } }, "no login"],
    ["exited", { state: "finished", status: null, reason: "exited", exit_code: 1 }, "exit code 1"],
    ["not_sent", { ...IDLE, first_message: { sent: false, reason: "a dialog is open" } }, "dialog"],
  ])("%s says why it is not", async (reason, row, message) => {
    const { start } = starting(row);
    const outcome = await start("reviewer", "look");
    expect(outcome).toMatchObject({ delivered: false, reason });
    expect(outcome.message).toContain(message);
    expect(outcome.next).toContain('dt.terminal("t5")');
  });

  test("an agent that waits for a sign-in is told as that, without its words and without a look at it", async () => {
    const status = { state: "blocked", kind: "auth", msg: "enter code 4821" };
    const { start } = starting({ status });
    const { terminal: _, ...outcome } = await start("reviewer", "look");
    expect(outcome).toMatchObject({ delivered: false, reason: "blocked", message: SIGN_IN });
    expect(outcome.next).not.toContain(".read(");
    expect(JSON.stringify(outcome)).not.toContain("4821");
  });

  test("an agent never seen to begin is not_seen, and keeps running", async () => {
    const { rig, start, methods } = starting(IDLE);
    const asked = start("claude", "fix it");
    await rig.looked("terminal.get");
    rig.timeOut();
    const outcome = await asked;
    expect(outcome).toMatchObject({ delivered: false, reason: "not_seen" });
    expect(outcome.terminal.address).toBe("t5");
    expect(methods()).not.toContain("terminal.kill");
    expect([rig.live(), rig.timers()]).toEqual([0, 0]);
  });

  test("a watch that fails still hands over the agent that runs", async () => {
    const { rig, start } = starting(IDLE, {});
    const asked = start("claude", "fix it");
    await rig.looked("terminal.get");
    rig.end();
    expect(await asked).toMatchObject({ delivered: false, reason: "not_seen" });
  });
});
