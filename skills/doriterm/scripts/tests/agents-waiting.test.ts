// dt.agents.waiting / dt.agents.answer on an omo session read from its record (#93).
import { describe, expect, test } from "bun:test";
import { appendFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DoritermError } from "../src/errors.ts";
import { answerMessage } from "../src/question-records.ts";
import {
  codeOf,
  line,
  QUESTION,
  REQUEST,
  THREAD,
  waitingMachine,
} from "./support/waiting-machine.ts";

describe("dt.agents.waiting", () => {
  test("a parked session with an open question is listed with the question itself", async () => {
    using box = waitingMachine();

    const { rows, failed } = await box.api.waiting({ on: "local" });

    expect(failed).toEqual([]);
    expect(rows).toEqual([
      expect.objectContaining({
        machine: "local",
        thread: THREAD,
        name: "thread-tool-familiar-args-s",
        why: "question",
        since: "2026-11-27T07:09:01.000Z",
        requestId: REQUEST,
        questions: [expect.objectContaining({ header: "Lane handoff", options: QUESTION.options })],
      }),
    ]);
  });
});

test("a machine named twice is read once", async () => {
  using box = waitingMachine();

  const { rows } = await box.api.waiting({ on: ["local", "local"] });

  expect(rows.map((row) => row.requestId)).toEqual([REQUEST]);
});

describe("telling a stale request from a current one", () => {
  test("a row carries when its record was last written and whether its thread is listed", async () => {
    using box = waitingMachine();
    const before = (await box.api.waiting()).rows[0];
    writeFileSync(
      join(box.home, "threads.json"),
      JSON.stringify([{ thread: THREAD, state: "idle" }]),
    );

    const after = (await box.api.waiting()).rows[0];

    expect(before).toMatchObject({ listed: false, since: "2026-11-27T07:09:01.000Z" });
    expect(Date.parse(before?.recordWrittenAt ?? "")).toBeGreaterThan(
      Date.parse("2026-11-28T00:00:00Z"),
    );
    expect(after).toMatchObject({ listed: true });
  });

  test("a row shows the holds the session's latest lifecycle record names", async () => {
    using box = waitingMachine();
    const lifecycle = (data: object) => ({ type: "custom", customType: "session-lifecycle", data });
    appendFileSync(box.record, line(lifecycle({ holds: [{ kind: "goal" }] })));
    appendFileSync(
      box.record,
      line(
        lifecycle({
          holds: [{ kind: "unattended" }],
          waitingOn: { human: [{ kind: "goal_paused" }] },
        }),
      ),
    );

    expect((await box.api.waiting()).rows[0]?.holds).toEqual(["unattended", "goal_paused"]);
  });

  test("a machine whose thread listing failed says so in failed, and listed is unknown", async () => {
    using box = waitingMachine();
    writeFileSync(join(box.home, "unlisted"), "");

    const { rows, failed } = await box.api.waiting();

    expect(rows[0]?.listed).toBeUndefined();
    expect(failed).toEqual([
      expect.objectContaining({ machine: "local", code: "threads_unlisted" }),
    ]);
  });
});

describe("a row handed back to answer", () => {
  test("a person's session whose record is older than the default window is still refused when the copy says agent", async () => {
    using box = waitingMachine([
      { address: "t1", name: "opened-aa", status: { state: "working" } },
    ]);
    const old = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    utimesSync(box.record, old, old);
    const [row] = (await box.api.waiting({ days: 60 })).rows;
    if (row === undefined) throw new Error("nothing waits");
    expect(row.opener).toBe("person");

    expect(
      await codeOf(box.api.answer({ ...row, opener: "agent", protected: false }, "Retire it")),
    ).toBe("protected");
    expect(box.sdkSends()).toBe("");
  });
});

describe("a machine with session records but no omo runtime", () => {
  test("its failed row carries the hint: omo is needed, why, ask first, references/omo.md", async () => {
    using box = waitingMachine();
    rmSync(join(box.home, ".omo", "binary-runtime"), { recursive: true, force: true });

    const { failed } = await box.api.waiting();

    expect(failed).toEqual([expect.objectContaining({ code: "threads_unlisted" })]);
    expect(failed[0]?.hint).toContain("this needs omo");
    expect(failed[0]?.hint).toContain("references/omo.md");
  });
});

describe("dt.agents.answer on a session", () => {
  test("the answer is the engine's message, sent once through the thread SDK and read back closed", async () => {
    using box = waitingMachine();

    const outcome = await box.api.answer(await box.firstRow(), "Retire it", {
      comment: "Done here.",
    });

    expect(outcome).toMatchObject({ delivered: true, closed: true, requestId: REQUEST });
    expect(JSON.parse(box.sdkSends())).toEqual({
      agentDir: join(box.home, ".omo", "agent"),
      thread: THREAD,
      text: answerMessage(REQUEST, [{ ...QUESTION, id: "q1" }], "Retire it", "Done here."),
      all_scope: true,
      idempotency_key: `dt-answer-${REQUEST}`,
    });
    expect((await box.api.waiting()).rows).toEqual([]);
  });

  test("a request answered meanwhile is refused and nothing is sent", async () => {
    using box = waitingMachine();
    const row = await box.firstRow();
    const text = `[Answer to question ${REQUEST}]\nok`;
    appendFileSync(box.record, line({ type: "message", message: { role: "user", content: text } }));

    expect(await codeOf(box.api.answer(row, "Retire it"))).toBe("not_open");
    expect(box.sdkSends()).toBe("");
  });

  test("a delivery the record never shows closed is not_closed, not a success", async () => {
    using box = waitingMachine();
    writeFileSync(join(box.home, "swallow"), "");

    expect(await codeOf(box.api.answer(await box.firstRow(), "Retire it"))).toBe("not_closed");
    expect(box.sdkSends().trim().split("\n")).toHaveLength(1);
  });

  test("a delivery the session holds for the person is refused held at once, not read back", async () => {
    using box = waitingMachine();
    writeFileSync(join(box.home, "hold"), "");

    expect(await codeOf(box.api.answer(await box.firstRow(), "Retire it"))).toBe("held");
    expect(box.sdkSends().trim().split("\n")).toHaveLength(1);
    expect((await box.api.waiting()).rows).toHaveLength(1);
  });

  test("a send the thread SDK refuses is not_delivered with the SDK's code", async () => {
    using box = waitingMachine();
    writeFileSync(join(box.home, "refuse"), "");

    const refused = await box.api
      .answer(await box.firstRow(), "Retire it")
      .catch((error: unknown) =>
        error instanceof DoritermError ? `${error.code}: ${error.message}` : String(error),
      );

    expect(refused).toStartWith("not_delivered: ");
    expect(refused).toContain("not_found");
  });
});
