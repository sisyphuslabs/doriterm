import { describe, expect, test } from "bun:test";
import { hasCode, isKind } from "../src/errors.ts";
import { toBase64, type Raw } from "../src/json.ts";
import { terminalHandle } from "../src/terminal-handle.ts";
import { fakeCore } from "./support/fake-core.ts";
import { terminalRow } from "./support/hc-shapes.ts";

const FIRST = "994b1284-12d1-4b3a-bb6e-861522359880";
const SECOND = "b053fabc-bb67-40a2-b451-8ac3b586fb98";
const NOW = 1_800_000_000;

const claudeRecord = (sessionId: string, more: Raw = {}): string => {
  const holds = { sessionId, kind: "interactive", startedAt: (NOW - 60) * 1000, ...more };
  return `${NOW}\n01:00\t/h/.claude/sessions/41.json\t${JSON.stringify(holds)}\n`;
};

/** One claude in build/t7, whose record a test rewrites as a switch does; its pid never changes. */
const claude = (setup: { readonly name?: string; readonly row?: Raw } = {}) => {
  const at = { record: claudeRecord(FIRST) };
  const name = setup.name ?? "relay-fix";
  const core = fakeCore({
    terminals: [{ address: "build/t7", name, pid: 41 }],
    exec: () => ({ stdout: toBase64(at.record) }),
    answers: {
      "terminal.get": () =>
        terminalRow("build/t7", {
          name,
          labels: core.labelsOf("build/t7"),
          pid: 41,
          status: { app: "claude-code", state: "idle" },
          ...setup.row,
        }),
    },
  });
  return {
    core,
    term: terminalHandle(core.rpc, "build/t7"),
    switchTo: (record: string) => {
      at.record = record;
    },
  };
};

const sends = (core: ReturnType<typeof fakeCore>) =>
  core.calls().filter((call) => call.method === "terminal.send");

const failureOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => undefined,
    (error: unknown) => error,
  );

describe("a send that expects a conversation", () => {
  test("is typed while the terminal is in the one term.conversation() gave", async () => {
    const { core, term } = claude();

    const chosen = await term.conversation();
    expect(chosen).toEqual({ state: "known", agent: "claude", id: FIRST });
    const sent = await term.send("next", { expect: { conversation: FIRST, pid: 41 } });

    expect(sent.duplicate).toBe(false);
    expect(sends(core)).toHaveLength(1);
  });

  test("is conversation_changed after a switch in the same process, and its key stays free", async () => {
    const { core, term, switchTo } = claude();
    switchTo(claudeRecord(SECOND));

    const refused = await failureOf(
      term.send("next", { key: "T-7.1", expect: { conversation: FIRST, pid: 41 } }),
    );

    expect([hasCode(refused, "conversation_changed"), isKind(refused, "wrong_state")]).toEqual([
      true,
      true,
    ]);
    expect(sends(core)).toHaveLength(0);
    switchTo(claudeRecord(FIRST));
    const again = await term.send("next", { key: "T-7.1", expect: { conversation: FIRST } });
    expect(again.duplicate).toBe(false);
  });

  test("is conversation_unknown, not a pass, where nobody can tell", async () => {
    const { core, term, switchTo } = claude();
    switchTo(claudeRecord(FIRST, { parkedJobId: "4938c79e" }));

    const refused = await failureOf(term.send("next", { expect: { conversation: FIRST } }));

    expect(hasCode(refused, "conversation_unknown")).toBe(true);
    expect(sends(core)).toHaveLength(0);
  });

  test("the missing id of an unknown conversation is usage, before the core is asked", async () => {
    const { core, term } = claude();

    const failure = await failureOf(
      Promise.resolve().then(() =>
        Reflect.apply(Reflect.get(term, "send"), term, [
          "x",
          { expect: { conversation: undefined } },
        ]),
      ),
    );

    expect(isKind(failure, "usage")).toBe(true);
    expect(core.calls()).toHaveLength(0);
  });

  test("a terminal a person opened stays refused, whatever its conversation", async () => {
    const { core, term } = claude({ name: "opened-1" });

    const refused = await failureOf(term.send("next", { expect: { conversation: FIRST } }));

    expect(isKind(refused, "protected")).toBe(true);
    expect(sends(core)).toHaveLength(0);
  });
});

describe("where the conversation is read", () => {
  test("on the terminal's own machine, for its foreground group", async () => {
    const { core, term } = claude({
      row: { foreground: { pid: 57, name: "claude", argv: ["claude"], cwd: "/" } },
    });

    await term.conversation();

    const exec = core.calls().find((call) => call.method === "machine.exec");
    expect(exec?.params).toMatchObject({ on: "build", env: { DT_GROUP: "57" } });
  });

  test.each([
    { why: "claude in its agents view", row: { status: null }, agent: undefined },
    { why: "an ended program", row: { state: "finished" }, agent: "claude" },
    {
      why: "a codex without its thread in the title",
      row: { status: { app: "codex", state: "idle" }, title: "fix the relay | proj" },
      agent: "codex",
    },
    {
      why: "an agent with no known source",
      row: { status: { app: "opencode", state: "idle" } },
      agent: "opencode",
    },
  ])("$why is unknown without asking its machine", async ({ row, agent }) => {
    const { core, term } = claude({ row });

    expect(await term.conversation()).toMatchObject({ state: "unknown", agent });
    expect(core.calls().map((call) => call.method)).toEqual(["terminal.get"]);
  });

  test("a machine that cannot read its records is unknown", async () => {
    const core = fakeCore({
      exec: () => ({ code: 127, stderr: toBase64("ps: not found\n") }),
      answers: {
        "terminal.get": () => terminalRow("t7", { status: { app: "omo", state: "idle" } }),
      },
    });

    expect(await terminalHandle(core.rpc, "t7").conversation()).toMatchObject({
      state: "unknown",
      agent: "omo",
      reason: expect.stringContaining("ps: not found"),
    });
  });
});
