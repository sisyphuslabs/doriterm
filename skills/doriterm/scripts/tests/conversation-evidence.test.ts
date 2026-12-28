import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  EVIDENCE_SCRIPT,
  judged,
  shownThread,
  type NamedAgent,
} from "../src/conversation-evidence.ts";
import { scratchDir, startGroup } from "./support/scratch.ts";

const FIRST = "01a2b8b0-c79d-7ba0-b681-0d915c645deb";
const SECOND = "01a2b8b0-dfba-7023-846e-67f43c7b020e";

const put = async (path: string, holds: unknown): Promise<void> => {
  mkdirSync(dirname(path), { recursive: true });
  await Bun.write(path, JSON.stringify(holds));
};

// The script itself, in a home of its own, for a process group a test started.
const read = async (home: string, agent: NamedAgent, group: number, shown = "") => {
  const run = Bun.spawn(["sh", "-c", EVIDENCE_SCRIPT], {
    env: {
      PATH: process.env["PATH"],
      HOME: home,
      DT_AGENT: agent,
      DT_GROUP: String(group),
      DT_SHOWN: shown,
    },
  });
  const printed = await new Response(run.stdout).text();
  expect(await run.exited).toBe(0);
  return judged(agent, printed);
};

const program = () => startGroup(["cat"], { stdin: "pipe", stdout: "ignore", stderr: "ignore" });

const holderOf = (home: string, id: string, pid: number): string =>
  join(home, ".omo/agent/sessions/--proj--/session-holders", id, `${pid}.json`);

describe("the evidence a machine gives", () => {
  test("claude's record of this process follows a switch; another process's record is not read", async () => {
    const home = scratchDir();
    const claude = program();
    const file = (pid: number) => join(home, ".claude/sessions", `${pid}.json`);
    const record = (sessionId: string) => ({
      sessionId,
      kind: "interactive",
      startedAt: Date.now(),
    });
    await put(file(process.pid), record(SECOND));

    expect(await read(home, "claude", claude.pid)).toHaveProperty("reason");
    await put(file(claude.pid), record(FIRST));
    expect(await read(home, "claude", claude.pid)).toEqual({ id: FIRST });
    await put(file(claude.pid), record(SECOND));
    expect(await read(home, "claude", claude.pid)).toEqual({ id: SECOND });

    claude.kill();
    await claude.exited;
  });

  test("omo between two sessions, holding none or both, names none", async () => {
    const home = scratchDir();
    const omo = program();
    const holds = { pid: omo.pid, processStartedAtMs: Math.floor(Date.now() / 1000) * 1000 };

    await put(holderOf(home, FIRST, omo.pid), holds);
    expect(await read(home, "omo", omo.pid)).toEqual({ id: FIRST });
    await put(holderOf(home, SECOND, omo.pid), holds);
    expect(await read(home, "omo", omo.pid)).toHaveProperty("reason");
    rmSync(holderOf(home, FIRST, omo.pid));
    expect(await read(home, "omo", omo.pid)).toEqual({ id: SECOND });
    rmSync(holderOf(home, SECOND, omo.pid));
    expect(await read(home, "omo", omo.pid)).toHaveProperty("reason");

    omo.kill();
    await omo.exited;
  });

  test("codex's cut title is made whole by its lock file, and is nothing without one", async () => {
    const home = scratchDir();
    const shown = shownThread("01a2b8b0-c79d-7ba0-b681-0d915...") ?? "";

    expect(await read(home, "codex", 0, shown)).toHaveProperty("reason");
    await put(join(home, ".codex/thread-writer-locks", `${FIRST}.lock`), {});
    await put(join(home, ".codex/thread-writer-locks", `${SECOND}.lock`), {});
    expect(await read(home, "codex", 0, shown)).toEqual({ id: FIRST });
  });
});

describe("what is no evidence", () => {
  const NOW = 1_800_000_000;
  const line = (holds: string, age = "1-02:03:04") =>
    `${NOW}\n${age}\t/h/.claude/sessions/41.json\t${holds}\n`;
  const AGE_MS = ((24 + 2) * 3600 + 3 * 60 + 4) * 1000;
  const record = { sessionId: FIRST, kind: "interactive", startedAt: NOW * 1000 - AGE_MS };

  test("a record as old as its process counts", () => {
    expect(judged("claude", line(JSON.stringify(record)))).toEqual({ id: FIRST });
  });

  test.each([
    { why: "a record of an earlier process with this pid", more: { startedAt: NOW * 1000 - 1e9 } },
    { why: "a session claude moved to its agents view", more: { parkedJobId: "4938c79e" } },
    { why: "a background session", more: { kind: "bg" } },
    { why: "a record without an id", more: { sessionId: undefined } },
  ])("$why", ({ more }) => {
    expect(judged("claude", line(JSON.stringify({ ...record, ...more })))).toHaveProperty("reason");
  });

  test.each([
    ["clock", "", "01:00"],
    ["age", "1800000000", "?"],
  ])("a record whose %s cannot be read is not taken as fresh", (_what, clock, age) => {
    const holds = { sessionId: FIRST, kind: "interactive", startedAt: 1_799_999_990_000 };
    const printed = `${clock}\n${age}\t/h/.claude/sessions/41.json\t${JSON.stringify(holds)}\n`;

    expect(judged("claude", printed)).toHaveProperty("reason");
  });

  test("a record read half written", () => {
    expect(judged("claude", line(JSON.stringify(record).slice(0, 40)))).toHaveProperty("reason");
  });

  test.each(["fix the relay | proj", "proj", undefined, `${FIRST} | proj`])(
    "the codex title %p",
    (title) => {
      expect(shownThread(title)).toBeUndefined();
    },
  );
});
