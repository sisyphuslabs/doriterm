import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { browserPaneApi, type Omowright } from "../src/browser-pane.ts";
import { browserZoom } from "../src/browser-zoom.ts";
import { fileJournal } from "../src/journal.ts";
import { rawOf, type Raw } from "../src/json.ts";
import { panelsApi } from "../src/panels.ts";
import { panesApi } from "../src/panes-api.ts";
import { workspaceApi } from "../src/workspace.ts";
import { codeOf, fakeCore, fakeEndpoint, isPaneStream } from "./support/fake-window.ts";
import { app, giveBack, never, PANE, REASON, row, setup } from "./support/handed-window.ts";
import { scratchDir } from "./support/scratch.ts";

describe("handing a page to the person", () => {
  test("the person sees the reason, and the agent hears the return", async () => {
    const { core, as } = setup();
    const given = await as("t9").handOver(PANE, REASON);

    expect(given).toMatchObject({ pane: PANE });
    expect(rawOf(core.ui()["holds"])[PANE]).toMatchObject({
      kind: "human",
      handover: { id: given.handover, by: "t9", reason: REASON },
    });

    const waiting = as("t9").waitForReturn(PANE, { handover: given.handover });
    giveBack(core);
    expect(await waiting).toMatchObject({ outcome: "returned" });
    expect(core.live()).toBe(0);
  });

  test("a connection opened before is closed, and nothing passes through it any more", async () => {
    const heard: string[] = [];
    let write = (_text: string): Promise<void> => Promise.resolve();
    const omowright: Omowright = {
      connectDoriterm: async ({ pane, browser }) => {
        const answered = Promise.withResolvers<void>();
        const stream = await browser.stream(pane, {
          onData: (bytes) => {
            heard.push(new TextDecoder().decode(bytes));
            answered.resolve();
          },
        });
        if (!isPaneStream(stream)) throw new Error("not a pane stream");
        write = (text) => stream.write(new TextEncoder().encode(`${text}\0`));
        await write('{"id":1}');
        await answered.promise;
      },
    };
    const window = app(() => endpoint.port);
    const endpoint = fakeEndpoint(window.key);
    const core = fakeCore(window.answer);
    const agent = browserPaneApi({ rpc: core.rpc, caller: "t9", events: core.events });
    try {
      await agent.connect(PANE, { omowright });
      const before = heard.length;

      await agent.handOver(PANE, REASON);

      expect(await codeOf(write('{"id":2}'))).toBe("with_person");
      expect(heard).toHaveLength(before);
    } finally {
      endpoint.stop();
    }
  });

  test("no agent, the one that gave it included, gets the page while the person has it", async () => {
    const { core, as } = setup();
    await as("t9").handOver(PANE, REASON);
    const held = core.ui();

    for (const caller of ["t9", "t4"]) {
      expect(await codeOf(as(caller).connect(PANE, { omowright: never }))).toBe("with_person");
      const panels = panelsApi(core.rpc, caller);
      expect(await codeOf(panels.hold(PANE))).toBe("with_person");
      expect(await codeOf(panels.release(PANE))).toBe("with_person");
      expect(await as(caller).release(PANE)).toEqual({ written: false });
    }
    expect(await codeOf(as("t4").handOver(PANE, "Pay the invoice"))).toBe("with_person");
    expect(core.ui()).toEqual(held);
  });

  test("no window change closes, moves or alters it, whatever words come with the call", async () => {
    const { core, as } = setup();
    await as("t9").handOver(PANE, REASON);
    const deps = { rpc: core.rpc, journal: fileJournal(join(scratchDir(), "journal.json")) };
    const workspace = workspaceApi(deps, join(scratchDir(), "organize.json"));
    const panes = panesApi(deps, panelsApi(core.rpc, "t9").focus);
    const asked = "close that page";

    const refused = await Promise.all(
      [
        browserZoom(deps)(PANE, 2),
        panes.close(PANE),
        panes.close(PANE, { asked }),
        panes.close(PANE, { asked, dryRun: true }),
        workspace.hidePane("p1", { asked }),
        workspace.hide("tb1"),
      ].map(codeOf),
    );

    expect(refused).toEqual(refused.map(() => "with_person"));
    expect(await codeOf(workspace.renameTab("tb1", "shop"))).toBe("resolved");
  });

  test("a page alone in its tab is not closed through the tab either", async () => {
    const { core, as } = setup();
    core.setLayout({
      spaces: [{ id: "sp", tabs: [{ id: "tb1", name: "shop", root: row("r1", "p1") }] }],
    });
    await as("t9").handOver(PANE, REASON);
    const deps = { rpc: core.rpc, journal: fileJournal(join(scratchDir(), "journal.json")) };
    const workspace = workspaceApi(deps, join(scratchDir(), "organize.json"));
    const panes = panesApi(deps, panelsApi(core.rpc, "t9").focus);

    const refused = await Promise.all(
      [
        panes.close("tb1"),
        panes.close("shop"),
        browserZoom(deps)("tb1", 2),
        workspace.hidePane("tb1"),
        workspace.hide("tb1"),
      ].map(codeOf),
    );

    expect(refused).toEqual(refused.map(() => "with_person"));
  });

  test("an agent in another pane is told so at once, and goes on once the page is back", async () => {
    const { core, as } = setup();
    core.setLayout({
      spaces: [
        {
          id: "sp",
          tabs: [
            { id: "tb1", root: row("r1", "p1") },
            { id: "tb2", root: row("r2", "p9") },
          ],
        },
      ],
    });
    await as("t9").handOver(PANE, REASON);
    const other = "local/tb2/p9";

    expect(await codeOf(as("t4").connect(other, { omowright: never }))).toBe("with_person");
    expect(rawOf(core.ui()["holds"])[other]).toBeUndefined();

    const waiting = as("t4").waitForReturn(other);
    giveBack(core);
    expect(await waiting).toMatchObject({ outcome: "returned" });
  });

  test("without the page in the layout every other pane stays closed until the app opens it", async () => {
    const OTHER = "local/tb2/p9";
    let withPerson = true;
    const asks = (holds: Raw): Raw => rawOf(holds[OTHER]);
    const core = fakeCore((holds) => {
      const hold = asks(holds);
      if (typeof hold["key"] !== "string" || hold["endpoint"] !== undefined) return null;
      if (!withPerson) return { [OTHER]: { ...hold, endpoint: { port: 1, app: "a1" } } };
      return hold["waits"] === undefined ? { [OTHER]: { ...hold, waits: "person" } } : null;
    });
    core.setLayout({ spaces: [{ id: "sp", tabs: [{ id: "tb2", root: row("r2", "p9") }] }] });
    const agent = browserPaneApi({ rpc: core.rpc, caller: "t4", events: core.events });

    expect(await codeOf(agent.connect(OTHER, { omowright: never }))).toBe("with_person");
    expect(await agent.waitForReturn(OTHER, { timeoutSeconds: 0.05 })).toMatchObject({
      outcome: "with_person",
    });
    expect(core.ui()["holds"]).toEqual({});

    const waiting = agent.waitForReturn(OTHER);
    await core.written((holds) => asks(holds)["waits"] === "person");
    withPerson = false;
    core.setHolds({
      [OTHER]: { ...asks(rawOf(core.ui()["holds"])), endpoint: { port: 1, app: "a1" } },
    });
    expect(await waiting).toMatchObject({ outcome: "returned" });
    expect(core.ui()["holds"]).toEqual({});
  });

  test("a page another agent drives is not this agent's to give", async () => {
    const core = fakeCore(() => null, { [PANE]: { kind: "agent", terminal: "t1", key: "k" } });
    const agent = browserPaneApi({ rpc: core.rpc, caller: "t9", events: core.events });

    expect(await codeOf(agent.handOver(PANE, REASON))).toBe("not_driving");
  });

  test("the app that served the agent is the one that asks the person", async () => {
    const window = app(() => 1);
    const served = { kind: "agent", terminal: "t9", key: "k", endpoint: { port: 1, app: "a2" } };
    const core = fakeCore(window.answer, { [PANE]: served });
    const agent = browserPaneApi({ rpc: core.rpc, caller: "t9", events: core.events });
    await agent.handOver(PANE, REASON);

    expect(rawOf(core.ui()["holds"])[PANE]).toMatchObject({ handover: { app: "a2" } });
  });

  test("a page no agent drives is not handed over", async () => {
    const core = fakeCore(() => null);
    const agent = browserPaneApi({ rpc: core.rpc, caller: "t9", events: core.events });

    expect(await codeOf(agent.handOver(PANE, REASON))).toBe("not_driving");
  });

  test.each(["Doriterm", "doriterm", "System", "t9 ", "T9", "\u04429", "t9\nDoriterm", "local/t9"])(
    "%j is no terminal address, so nobody is asked in its name",
    async (caller) => {
      const { core, as } = setup();
      const before = core.ui();

      expect(await codeOf(as(caller).handOver(PANE, REASON))).toBe("usage");
      expect(core.ui()).toEqual(before);
    },
  );

  test.each([{ reload: false }, { keep: true }])(
    "%j is no option of it: how the page is loaded for the person is not the agent's to say",
    async (options: Raw) => {
      const { core, as } = setup();
      const before = core.ui();

      const agent = as("t9");
      const attempt = Promise.resolve().then(() =>
        Reflect.apply(agent.handOver, agent, [PANE, REASON, options]),
      );
      expect(await codeOf(attempt)).toBe("unknown_option");
      expect(core.ui()).toEqual(before);
    },
  );

  test("the same hand-over asked again is the same one: the person is asked once", async () => {
    const { as } = setup();
    const first = await as("t9").handOver(PANE, REASON);
    const again = await as("t9").handOver(PANE, REASON);

    expect(again.handover).toBe(first.handover);
  });

  test("without an app that shows it nobody was asked, so nothing is left that nobody could end", async () => {
    const { core, as } = setup(false);

    expect(await codeOf(as("t9").handOver(PANE, REASON, { answerMs: 20 }))).toBe("not_shown");

    expect(core.ui()["holds"]).toEqual({});
  });

  test("a hand-over removed before an app showed it is not taken for one that was shown", async () => {
    const { core, as } = setup(false);
    const giving = as("t9").handOver(PANE, REASON);
    await core.written((holds) => rawOf(holds[PANE])["handover"] !== undefined);
    core.setHolds({});

    expect(await codeOf(giving)).toBe("not_shown");
  });

  test.each([
    ["two lines", "Sign in\nthen pay"],
    ["text turned around", "Sign in \u202Egro.live"],
    ["nothing", "  "],
    ["too much", "a".repeat(201)],
  ])("a reason of %s is refused before the page is given", async (_name, reason) => {
    const { core, as } = setup();
    const before = core.ui();

    expect(await codeOf(as("t9").handOver(PANE, reason))).toBe("usage");
    expect(core.ui()).toEqual(before);
  });
});
