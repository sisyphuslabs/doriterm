import { describe, expect, test } from "bun:test";
import { SIGN_IN } from "../src/agents.ts";
import { childWait, type ChildWaitOptions } from "../src/child-wait.ts";
import { hasCode, isKind } from "../src/errors.ts";
import type { Raw } from "../src/json.ts";
import { child, childRig, LEAD } from "./support/child-rig.ts";

type Rig = ReturnType<typeof childRig>;
const waitOn = (rig: Rig, options: ChildWaitOptions, caller: string | undefined = LEAD) =>
  childWait({ rpc: rig.rpc, caller, events: rig.events, schedule: rig.schedule })(options);
const TURN = { status: { state: "done", msg: "fixed" }, status_ms: 20, turn: 1 };
const ENDED = { state: "finished", status: null, finished_ms: 30 };

/** The cursor of a caller that has seen every child as `rig` shows it now. */
const seenNow = async (rig: Rig) => {
  const asked = waitOn(rig, { for: "any", timeoutSeconds: 0 });
  await rig.nextRead();
  rig.timeOut();
  return (await asked).cursor;
};

describe("what a wait on children answers", () => {
  test.each<[string, Raw, Raw]>([
    ["turn_ended", TURN, { status: "done", message: "fixed", turn: 1 }],
    ["turn_ended", { turn: 2, status_ms: 40 }, { status: "working", turn: 2 }],
    ["blocked", { status: { state: "blocked" }, status_ms: 20, turn: 1 }, { status: "blocked" }],
    ["error", { status: { state: "error" }, status_ms: 20, turn: 1 }, { status: "error" }],
    ["exited", { ...ENDED, reason: "exited", exit_code: 3 }, { exitCode: 3 }],
    ["exited", { ...ENDED, reason: "killed", signal: 15 }, { signalName: "SIGTERM" }],
    ["lost", { ...ENDED, reason: "holder_lost" }, { exitCode: undefined }],
    ["lost", { pid: 200, status: null, status_ms: 0 }, { status: undefined }],
  ])("%s, told once per cursor", async (happened, change, row) => {
    const rig = childRig({ rows: [child("t2")] });
    const since = await seenNow(rig);
    rig.set(child("t2", change));

    const first = await waitOn(rig, { for: "any", since });
    const cutOffAndRunAgain = await waitOn(rig, { for: "any", since });
    expect(first).toMatchObject({ ended: true, reason: "news", children: [{ happened, ...row }] });
    expect(first.children[0]?.next).toContain("t2");
    expect(cutOffAndRunAgain).toEqual(first);

    const handled = await seenNow(rig);
    expect(first.cursor).toEqual(handled);
    const next = waitOn(rig, { for: "any", since: first.cursor });
    await rig.nextRead();
    rig.timeOut();
    expect((await next).children.filter((each) => each.happened !== "working")).toEqual([]);
  });

  test.each([
    ["question", true],
    ["auth", false],
    ["permission", false],
    ["a reason of its own", false],
    [undefined, false],
  ])("a child that waits for %p is one to answer with the call: %p", async (kind, byCall) => {
    const status = { state: "blocked", ...(kind === undefined ? {} : { kind }) };
    const rig = childRig({ rows: [child("t2", { status, status_ms: 20, turn: 1 })] });
    const { children } = await waitOn(rig, { for: "any" });
    expect(children[0]?.next.includes("dt.agents.answer(")).toBe(byCall);
  });

  test("a child that waits for a sign-in is told as that, without its words and without a look at it", async () => {
    const status = { state: "blocked", kind: "auth", msg: "enter code 4821" };
    const rig = childRig({ rows: [child("t2", { status, status_ms: 20, turn: 1 })] });
    const answer = await waitOn(rig, { for: "any" });
    expect(answer.children[0]).toMatchObject({ happened: "blocked", message: SIGN_IN });
    expect(answer.children[0]?.next).not.toContain(".read(");
    expect(JSON.stringify(answer)).not.toContain("4821");
  });

  test("without a cursor, what already happened is news", async () => {
    const rig = childRig({ rows: [child("t2", TURN), child("t3")] });
    const { children } = await waitOn(rig, { for: "any" });
    expect(children.map((each) => [each.address, each.happened])).toEqual([["t2", "turn_ended"]]);
  });

  test("news that lands while the core is read is not lost", async () => {
    const rig = childRig({ rows: [child("t2")] });
    const asked = waitOn(rig, { for: "any" });
    await rig.nextRead();
    rig.set(child("t2", TURN));
    rig.event("t2", "turn");
    expect((await asked).children[0]?.happened).toBe("turn_ended");
  });

  test("a child removed as it ends keeps its exit code; one removed unseen is `removed`", async () => {
    const rig = childRig({ rows: [child("t2"), child("t3")] });
    const since = await seenNow(rig);
    const asked = waitOn(rig, { for: "any", since });
    await rig.nextRead();
    rig.drop("t2");
    rig.event("t2", "finished", { exit_code: 5, reason: "exited" });
    const first = await asked;
    expect(first.children).toMatchObject([{ address: "t2", happened: "exited", exitCode: 5 }]);

    rig.drop("t3");
    const second = await waitOn(rig, { for: "any", since: first.cursor });
    expect(second.children.map((each) => [each.address, each.happened])).toEqual([
      ["t3", "removed"],
    ]);
    const third = await waitOn(rig, { for: "any", since: second.cursor });
    expect(third).toMatchObject({ reason: "no_children", children: [] });
  });

  test("a machine that is away is unreadable, and its news is told when it is back", async () => {
    const rig = childRig({ rows: [child("box/t2")] });
    const since = await seenNow(rig);
    const away = childRig({ rows: [child("box/t2", TURN)], away: ["box"] });
    const asked = waitOn(away, { for: "all", since });
    await away.nextRead();
    away.timeOut();
    const first = await asked;
    expect(first).toMatchObject({ ended: false, reason: "timeout" });
    expect(first.children.map((each) => each.happened)).toEqual(["unreadable"]);

    away.reach("box");
    const second = await waitOn(away, { for: "all", since: first.cursor });
    expect(second).toMatchObject({ reason: "finished", children: [{ happened: "turn_ended" }] });
  });
});

describe("when a wait on children is over", () => {
  test("all waits for the last one, and an agent idle before its first turn has not finished", async () => {
    const idle = child("t3", { status: { state: "idle" } });
    const rig = childRig({ rows: [child("t2", TURN), idle] });
    const asked = waitOn(rig, { for: "all" });
    await rig.nextRead();
    rig.set(child("t3", { status: { state: "idle" }, status_ms: 50, turn: 1 }));
    rig.event("t3", "turn");
    const done = await asked;
    expect(done.reason).toBe("finished");
    expect(done.children.map((each) => each.address)).toEqual(["t2", "t3"]);
    const again = await waitOn(rig, { for: "all", since: done.cursor });
    expect(again).toMatchObject({ reason: "finished", children: [] });
  });

  test("of waits on the named terminals only, whoever started them", async () => {
    const rig = childRig({ rows: [child("t2", TURN), child("t9", { ...TURN, parent: "t8" })] });
    const { children } = await waitOn(rig, { for: "any", of: "t9" }, undefined);
    expect(children.map((each) => each.address)).toEqual(["t9"]);
  });

  test("a message to the caller ends it, and no child's news is marked as seen", async () => {
    const written = Promise.withResolvers<Raw>();
    const turns: (Raw | Promise<Raw>)[] = [{ reason: "timeout" }, written.promise];
    const rig = childRig({
      rows: [child("t2")],
      answers: { "terminal.wait": () => turns.shift() },
    });
    const asked = waitOn(rig, { for: "all" });
    await rig.looked("terminal.wait");
    written.resolve({ reason: "message" });
    expect(await asked).toMatchObject({ ended: true, reason: "message" });
    const waits = rig.calls.filter(({ method }) => method === "terminal.wait");
    expect(waits.map(({ params }) => [params["terminal"], params["children"]])).toEqual([
      [LEAD, undefined],
      [LEAD, undefined],
    ]);
    // The core lets a hung-up wait take the next message until its time is over.
    expect(waits.every(({ params }) => Number(params["timeout"]) <= 2)).toBe(true);
    expect(
      rig.calls.some(({ method, params }) => method !== "terminal.wait" && "caller" in params),
    ).toBe(false);
  });

  test("nothing stays open after an answer, a lost stream or a caller that gave up", async () => {
    const rig = childRig({ rows: [child("t2")] });
    const quit = new AbortController();
    const asked = waitOn(rig, { for: "any", signal: quit.signal });
    await rig.nextRead();
    quit.abort(new Error("cancelled"));
    expect(await asked.catch((error: unknown) => String(error))).toBe("Error: cancelled");

    const closed = waitOn(rig, { for: "any" });
    await rig.nextRead();
    rig.end();
    const lost = await closed.catch((error: unknown) => error);
    expect(hasCode(lost, "hc_stream_lost") && lost.hint).toContain("same since");
    expect([rig.live(), rig.timers()]).toEqual([0, 0]);
  });

  test.each<[string, ChildWaitOptions, string | undefined]>([
    ["no caller and no of", { for: "any" }, undefined],
    ["an empty of", { for: "any", of: [] }, LEAD],
    ["a name for an address", { for: "any", of: "review" }, LEAD],
    ["a cursor no wait returned", { for: "any", since: { t2: "seen" } }, LEAD],
    ["a negative time", { for: "all", timeoutSeconds: -1 }, LEAD],
  ])("%s is refused before anything is asked", async (_, options, caller) => {
    const rig = childRig({ rows: [child("t2")] });
    const refused = await childWait({ ...rig, caller })(options).catch((error: unknown) => error);
    expect(isKind(refused, "usage") && refused.hint).toBeTruthy();
    expect(rig.calls).toEqual([]);
  });
});
