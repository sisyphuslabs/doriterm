import { describe, expect, test } from "bun:test";
import { browserPaneApi } from "../src/browser-pane.ts";
import { rawOf, type Raw } from "../src/json.ts";
import { codeOf, fakeCore } from "./support/fake-window.ts";
import { giveBack, never, PANE, REASON, row, setup } from "./support/handed-window.ts";

describe("waiting for the page", () => {
  test("a return that came while nobody waited is read from the document", async () => {
    const { core, as } = setup();
    const { handover } = await as("t9").handOver(PANE, REASON);
    giveBack(core);

    expect(await as("t9").waitForReturn(PANE, { handover })).toMatchObject({ outcome: "returned" });
  });

  test("the time running out is a check-in, not an end", async () => {
    const { core, as } = setup();
    await as("t9").handOver(PANE, REASON);

    expect(await as("t9").waitForReturn(PANE, { timeoutSeconds: 0.02 })).toMatchObject({
      outcome: "with_person",
    });
    giveBack(core);
    expect(await as("t9").waitForReturn(PANE)).toMatchObject({ outcome: "returned" });
  });

  test.each([
    ["the pane", (core: ReturnType<typeof fakeCore>) => core.setLayout({ spaces: [] })],
    [
      "the pane with its hold",
      (core: ReturnType<typeof fakeCore>) => {
        core.setHolds({});
        core.setLayout({ spaces: [] });
      },
    ],
  ])("%s gone from the document is a cancelled hand-over, never a return", async (_name, goes) => {
    const { core, as } = setup();
    const { handover } = await as("t9").handOver(PANE, REASON);

    goes(core);

    expect(await as("t9").waitForReturn(PANE, { handover })).toMatchObject({
      outcome: "cancelled",
    });
    expect(core.ui()["holds"]).toEqual({});
  });

  /** A window whose only pane is another agent's; `tells` is the app's answer to each request for it. */
  const beside = (tells: (hold: Raw) => Raw | null) => {
    const OTHER = "local/tb2/p9";
    const core = fakeCore((holds) => {
      const hold = rawOf(holds[OTHER]);
      const told = typeof hold["key"] === "string" ? tells(hold) : null;
      return told === null ? null : { [OTHER]: told };
    });
    core.setLayout({ spaces: [{ id: "sp", tabs: [{ id: "tb2", root: row("r2", "p9") }] }] });
    const agent = browserPaneApi({ rpc: core.rpc, caller: "t4", events: core.events });
    return {
      core,
      wait: (seconds: number) => agent.waitForReturn(OTHER, { timeoutSeconds: seconds }),
    };
  };

  test("the app's word written over by another program is not heard as a return", async () => {
    let told = 0;
    const { core, wait } = beside((hold) => {
      if (hold["waits"] !== undefined) return null;
      told += 1;
      // The first word is gone again before the agent reads it: another program wrote the request as it was.
      return told === 1 ? { ...hold, at: 0 } : null;
    });

    expect(await codeOf(wait(0.05))).toBe("not_shown");
    expect(core.ui()["holds"]).toEqual({});
  });

  test.each([
    [
      "another agent's",
      { kind: "agent", terminal: "t5", key: "k5", endpoint: { port: 1, app: "a1" } },
    ],
    ["nobody's, as the person took it back", undefined],
  ])("the pane that is %s meanwhile is no return to this one", async (_name, now) => {
    const { core, wait } = beside((hold) =>
      hold["waits"] === undefined && hold["key"] !== "k5" ? { ...hold, waits: "person" } : null,
    );

    const waiting = wait(5);
    await core.written((holds) => rawOf(holds["local/tb2/p9"])["waits"] === "person");
    core.setHolds(now === undefined ? {} : { "local/tb2/p9": now });

    expect(await codeOf(waiting)).toBe("taken_back");
  });

  test("a hand-over left behind by an agent that is gone keeps no other agent out", async () => {
    const { core, as } = setup();
    await as("t9").handOver(PANE, REASON);
    core.setLayout({ spaces: [{ id: "sp", tabs: [{ id: "tb2", root: row("r2", "p9") }] }] });

    expect(await as("t4").waitForReturn("local/tb2/p9")).toMatchObject({ outcome: "returned" });
  });

  test("nor is it once the agent read it", async () => {
    const { core, wait } = beside((hold) =>
      hold["waits"] === undefined && hold["again"] === undefined
        ? { ...hold, waits: "person" }
        : null,
    );

    const waiting = wait(0.2);
    await core.written((holds) => rawOf(holds["local/tb2/p9"])["waits"] === "person");
    // The agent reads the word in the turn it is written; then another program writes the request as it was.
    await new Promise((resolve) => setImmediate(resolve));
    const { waits: _waits, ...asked } = rawOf(rawOf(core.ui()["holds"])["local/tb2/p9"]);
    core.setHolds({ "local/tb2/p9": { ...asked, again: true } });

    expect(await waiting).toMatchObject({ outcome: "with_person" });
  });

  test("an older hand-over is not mistaken for the current one", async () => {
    const { core, as } = setup();
    const first = await as("t9").handOver(PANE, REASON);
    giveBack(core);
    await as("t9").handOver(PANE, "Press Pay");

    expect(await as("t9").waitForReturn(PANE, { handover: first.handover })).toMatchObject({
      outcome: "ended",
    });
  });

  test("a page given back is kept for the agent that gave it", async () => {
    const { core, as } = setup();
    await as("t9").handOver(PANE, REASON);
    giveBack(core);

    expect(await codeOf(as("t4").connect(PANE, { omowright: never }))).toBe("held");
    expect(await as("t9").release(PANE)).toEqual({ written: true });
  });
});
