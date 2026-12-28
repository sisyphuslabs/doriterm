// dt.agents.waiting / dt.agents.answer on a live terminal whose program said it is blocked (#93).
import { describe, expect, test } from "bun:test";
import { SIGN_IN } from "../src/agents.ts";
import { codeOf, waitingMachine } from "./support/waiting-machine.ts";

const GO = { state: "blocked", kind: "question", msg: "Go?" };

describe("blocked terminals", () => {
  test("a blocked terminal that said question is listed with its own words", async () => {
    using box = waitingMachine([
      { address: "t1", status: { state: "blocked", kind: "question", msg: "Deploy? — yes or no" } },
      { address: "t2", status: { state: "working" } },
    ]);

    const { rows } = await box.api.waiting();

    expect(rows.filter((row) => row.terminal !== undefined)).toEqual([
      expect.objectContaining({ terminal: "t1", why: "question", text: "Deploy? — yes or no" }),
    ]);
  });

  test("a terminal that waits for a sign-in is listed as that, without its words", async () => {
    using box = waitingMachine([
      { address: "t1", status: { state: "blocked", kind: "auth", msg: "enter code 4821" } },
    ]);

    const list = await box.api.waiting();

    expect(list.rows).toContainEqual(
      expect.objectContaining({ terminal: "t1", why: "auth", text: SIGN_IN }),
    );
    expect(JSON.stringify(list)).not.toContain("4821");
  });

  test("a terminal a person opened is refused without asked, and answered with it", async () => {
    using box = waitingMachine([
      {
        address: "t1",
        name: "opened-aa",
        status: { state: "blocked", kind: "question", msg: "Go?" },
      },
    ]);

    expect(await codeOf(box.api.answer("t1", "yes"))).toBe("protected");
    expect(box.typed).toEqual([]);

    const outcome = await box.api.answer("t1", "yes", { asked: "answer it yes" });

    expect(outcome).toMatchObject({ delivered: true, closed: true });
    expect(box.typed).toEqual(["t1:yes"]);
  });

  test("a row passed back with its opener changed is still refused: who opened it is read again", async () => {
    using box = waitingMachine([
      {
        address: "t1",
        name: "opened-aa",
        status: { state: "blocked", kind: "question", msg: "Go?" },
      },
    ]);
    const [row] = (await box.api.waiting()).rows;
    if (row === undefined) throw new Error("no waiting row");

    expect(await codeOf(box.api.answer({ ...row, opener: "agent", protected: false }, "yes"))).toBe(
      "protected",
    );
    expect(box.typed).toEqual([]);
  });

  test.each([
    ["asks the same again", { status: { ...GO }, statusMs: 2 }],
    ["asks another at once", { status: { ...GO, msg: "Stop?" }, statusMs: 1 }],
    ["asks for leave in the same words", { status: { ...GO, kind: "permission" }, statusMs: 1 }],
    ["exits and is removed", "gone"],
  ] as const)("an answer is closed when the program then %s", async (_, then) => {
    using box = waitingMachine([{ address: "t1", status: GO, then }]);

    expect(await box.api.answer("t1", "yes")).toMatchObject({ delivered: true, closed: true });
    expect(box.typed).toEqual(["t1:yes"]);
  });

  test.each([
    ["asks for a permission", { state: "blocked", kind: "permission", msg: "Run it?" }],
    ["waits for a sign-in", { state: "blocked", kind: "auth", msg: "Go?" }],
    ["names no reason", { state: "blocked", msg: "Go?" }],
    ["names an unknown one", { state: "blocked", kind: "leave", msg: "Go?" }],
  ])("a terminal that %s is answered by a person: nothing is typed", async (_, status) => {
    using box = waitingMachine([{ address: "t1", status }]);
    const [row] = (await box.api.waiting()).rows;
    if (row === undefined) throw new Error("no waiting row");

    for (const target of ["t1", row, { ...row, why: "question" }])
      for (const said of ["yes", "no"])
        expect(await codeOf(box.api.answer(target, said, { asked: "answer it" }))).toBe(
          typeof target !== "string" && target.why !== row.why ? "not_open" : "person_only",
        );
    expect(box.typed).toEqual([]);
  });

  test("a program that took nothing leaves its question open", async () => {
    using box = waitingMachine([{ address: "t1", status: GO, then: { status: GO } }]);

    expect(await codeOf(box.api.answer("t1", "yes"))).toBe("not_closed");
  });

  test("a row whose terminal asks something else by now is not answered", async () => {
    using box = waitingMachine([{ address: "t1", status: GO }]);
    const [row] = (await box.api.waiting()).rows;
    if (row === undefined) throw new Error("no waiting row");
    box.becomes({ address: "t1", status: { ...GO, msg: "Delete all of it?" } });

    expect(await codeOf(box.api.answer(row, "yes"))).toBe("not_open");
    expect(box.typed).toEqual([]);
  });

  test("a target nothing waits on is unknown_target", async () => {
    using box = waitingMachine();

    expect(await codeOf(box.api.answer("t9", "yes"))).toBe("unknown_target");
  });
});
