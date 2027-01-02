import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { HcConnection, TerminalStream } from "@doriface/client";
import type { JsonObject, JsonValue, Terminal, TerminalRunParams } from "@doriface/protocol";
import { docSpaces, LayoutDoc, panesOf, tabsOf } from "@doriface/protocol/layout";
import { ToastProvider } from "@doriface/ui";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { noteViewSize } from "../terminal/opening-attach.ts";
import { adoptLoose } from "../layout/build-tabs.ts";
import { type Layout } from "./tab-layout.ts";
import { useLayout } from "./use-layout.ts";
import type { MachineLayout } from "../layout/use-layout-docs.ts";
import { type MachineRuns, useMachineRuns } from "./use-machine-runs.ts";
import type { TypeAhead } from "./use-type-ahead.ts";

// A run answers after it was asked for, however long that takes, and the feed can list its terminal before that: on an
// empty layout it is then shown in a tab no document has yet. What the person opens or picks meanwhile stays in view,
// and a view opened from that first tab is saved in one space with it, whichever write lands first.

let root: Root;

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

beforeEach(() => {
  localStorage.clear();
  // A page that has shown a terminal, as every page has by its second: each run then sends its attach along (#4695).
  noteViewSize(80, 24);
  root = createRoot(document.createElement("div"));
});

afterEach(async () => {
  await act(async () => root.unmount());
});

const live = (address: string): Terminal => ({
  address,
  argv: ["sh"],
  cols: 80,
  rows: 24,
  created_ms: 0,
  cwd: "/home/me",
  labels: {},
  screen: "exact",
  state: "live",
});
const quiet = (): void => undefined;
const SESSIONS = "doriterm.sessions";

/** One machine's layout document, empty at first, on a core that answers at once. */
async function emptyLayout() {
  const saved: { value: JsonValue; version: number } = { value: null, version: 0 };
  const doc = new LayoutDoc(
    {
      get: async () => ({ ...saved }),
      set: async (_on, value) => {
        saved.value = value;
        saved.version += 1;
        return { version: saved.version };
      },
    },
    null,
    quiet,
  );
  await doc.refresh();
  /** What each saved space shows, tab by tab. */
  const spaces = (): readonly (readonly (string | null)[])[] => {
    const held = saved.value as JsonObject | null;
    if (held === null) return [];
    const shows = new Map(
      tabsOf(held).map((tab) => [tab.id, panesOf(tab.root).map((pane) => pane.terminal ?? pane.mod)[0] ?? null]),
    );
    return docSpaces(held).map((space) => space.tabs.map((id) => shows.get(id) ?? null));
  };
  return { doc, spaces };
}

/** This core and the added machine box, both with nothing saved, and the page that shows them. */
async function openPage(keyboardStays = true) {
  const [here, box] = [await emptyLayout(), await emptyLayout()];
  const asked: PromiseWithResolvers<{ readonly address: string }>[] = [];
  const connection = {
    hello: { core: { id: "core", name: "studio" } },
    closed: false,
    call: () => {
      const answer = Promise.withResolvers<{ readonly address: string }>();
      asked.push(answer);
      return answer.promise;
    },
    // No view here takes the attach a run sends along, so it stays unanswered.
    attach: () => Promise.withResolvers<TerminalStream>().promise,
  } as unknown as HcConnection;
  let listed: readonly Terminal[] = [];
  let layout: Layout | undefined;
  let runs: MachineRuns | undefined;
  let frozen: string | null = null;
  let held = 0;
  let next = 0;
  const went = new Map<string, number>();
  let moved = 0;
  /** The page's keyboard: `left` is the page's own line over the panes the person went to. */
  const keys: TypeAhead = {
    hold: () => {
      held += 1;
      next = held;
      return held;
    },
    holds: () => keyboardStays,
    left: (id, address) => [...went].some(([pane, at]) => pane !== address && at >= id),
    wentToPanel: () => void went.set("", next),
    // The newest terminal's view takes the keyboard when it is placed: focusin notes the pane the person is in.
    deliver: (id, address) => {
      if (id === next) went.set(address, next);
    },
    release: quiet,
    pause: quiet,
    catcher: { current: null },
  };
  const machineLayout = ({ doc }: typeof here, machine: string | null): MachineLayout => ({
    machine,
    machineId: machine === null ? null : `${machine}-id`,
    coreId: machine === null ? "core" : `${machine}-id`,
    doc: doc.state.phase === "ready" ? doc.state.doc : null,
    loaded: true,
    readOnly: frozen,
    edit: (change, shown) => doc.edit(change, shown),
  });
  function Page(): null {
    const shown = useLayout(
      "core",
      [machineLayout(here, null), machineLayout(box, "box")],
      listed,
      quiet,
      true,
      quiet,
      quiet,
      true,
      "",
      keys.wentToPanel,
    );
    layout = shown;
    runs = useMachineRuns(
      connection,
      (address, how) => shown.openTerminal(address, false, undefined, how()),
      quiet,
      keys,
      listed,
      () => false,
      shown.yieldKeyboard,
      () => moved,
    );
    return null;
  }
  const draw = (): Promise<void> =>
    act(async () => root.render(createElement(ToastProvider, null, createElement(Page))));
  await draw();
  const now = (): Layout => {
    if (layout === undefined) throw new Error("the page did not render");
    return layout;
  };
  /** Does something, and draws what the documents hold afterwards. */
  const step = async (work: () => unknown): Promise<void> => {
    await act(async () => void (await work()));
    await draw();
  };
  return {
    now,
    step,
    here,
    box,
    /** Asks for a terminal; the n-th one asked for is answered by `answer(n, …)`. */
    ask: (params: TerminalRunParams = {}, newSpace = false): Promise<void> => {
      const { openTerminal } = now();
      return step(() => runs?.start(params, (address, how) => openTerminal(address, newSpace, undefined, how())));
    },
    /** Asks for a split of the focused pane in its tab, as the split command places it when its terminal answers. */
    split: (): Promise<void> => {
      const tab = now().active;
      const pane = now().focused;
      if (tab === null || pane === null) throw new Error("the page has no pane to split");
      return step(() =>
        runs?.start({}, (address, how) =>
          now().split("row", address, { tab: tab.key, pane: pane.id }, undefined, how()),
        ),
      );
    },
    answer: (run: number, address: string): Promise<void> => step(() => asked[run]?.resolve({ address })),
    /** The feed lists these terminals. */
    list: (...addresses: string[]): Promise<void> => {
      listed = addresses.map(live);
      return draw();
    },
    /** Says why the layouts can't be written now, or null when they can. */
    freeze: (why: string | null): Promise<void> => {
      frozen = why;
      return draw();
    },
    adopt: (address: string) => here.doc.edit((doc) => adoptLoose(doc, [live(address)]), "once saved"),
    /** The person went to the terminal at `address` (its tab picked): its view takes the keyboard and focusin notes it. */
    wentTo: (address: string): void => void went.set(address, next),
    /** On a phone the person went to another screen (usePhoneRoute's moves). */
    move: (): void => void (moved += 1),
    inView: (): string | null => now().focused?.address ?? now().focused?.mod ?? null,
  };
}

describe("a view opened while the first terminal's run has not answered", () => {
  test("shares the terminal's space, and stays in view once the run answers", async () => {
    const page = await openPage();
    await page.ask();
    await page.list("t1");
    await page.step(() => page.now().openPanel(SESSIONS, "Sessions"));
    expect(page.inView()).toBe(SESSIONS);
    await page.answer(0, "t1");
    expect(page.here.spaces()).toEqual([["t1", SESSIONS]]);
    expect(page.inView()).toBe(SESSIONS);
  });

  test("joins the space the terminal was adopted into in the same moment", async () => {
    const page = await openPage();
    await page.list("t1");
    const { openPanel } = page.now();
    await page.step(() => Promise.all([page.adopt("t1"), openPanel(SESSIONS, "Sessions")]));
    expect(page.here.spaces()).toEqual([["t1", SESSIONS]]);
    expect(page.inView()).toBe(SESSIONS);
  });

  test("joins the space the run's answer made in the same moment", async () => {
    const page = await openPage();
    const { openTerminal } = page.now();
    await page.list("t1");
    const { openPanel } = page.now();
    await page.step(() => Promise.all([openTerminal("t1"), openPanel(SESSIONS, "Sessions")]));
    expect(page.here.spaces()).toEqual([["t1", SESSIONS]]);
    expect(page.inView()).toBe(SESSIONS);
  });
});

describe("a run that answers after the person went to something else", () => {
  test("opens its tab behind the tab they picked", async () => {
    const page = await openPage();
    await page.step(() => page.now().openTerminal("t1"));
    await page.step(() => page.now().openTerminal("t2"));
    await page.ask();
    await page.step(() => page.now().selectTab(page.now().tabs[0]?.key ?? ""));
    page.wentTo("t1");
    await page.answer(0, "t3");
    expect(page.here.spaces()).toEqual([["t1", "t2", "t3"]]);
    expect(page.inView()).toBe("t1");
  });

  test("opens its tab behind the screen they went to on a phone", async () => {
    const page = await openPage();
    await page.step(() => page.now().openTerminal("t1"));
    await page.ask();
    page.move();
    await page.answer(0, "t2");
    expect(page.here.spaces()).toEqual([["t1", "t2"]]);
    expect(page.inView()).toBe("t1");
  });

  test("opens its tab behind when it runs on another machine", async () => {
    const page = await openPage();
    await page.step(() => page.now().openTerminal("t1"));
    await page.ask({ on: "box" }, true);
    await page.step(() => page.now().openPanel(SESSIONS, "Sessions"));
    await page.answer(0, "box/t9");
    expect(page.box.spaces()).toEqual([["t9"]]);
    expect(page.inView()).toBe(SESSIONS);
  });

  test("leaves a panel opened beside the tab in view where it is", async () => {
    const page = await openPage();
    await page.step(() => page.now().openTerminal("t1"));
    await page.ask();
    await page.step(() => page.now().openPanel(SESSIONS, "Sessions", undefined, { beside: true }));
    await page.answer(0, "t2");
    expect(page.inView()).toBe(SESSIONS);
  });
});

describe("a run that answers while the person waited for it", () => {
  test("shows its tab, on this machine and on another", async () => {
    const page = await openPage();
    await page.ask();
    await page.answer(0, "t1");
    expect(page.inView()).toBe("t1");
    await page.ask({ on: "box" }, true);
    await page.answer(1, "box/t9");
    expect(page.inView()).toBe("box/t9");
  });

  test("shows its tab when a panel they asked for could not open", async () => {
    const page = await openPage();
    await page.step(() => page.now().openTerminal("t0"));
    await page.ask();
    await page.freeze("The line is away.");
    await page.step(() => page.now().openPanel(SESSIONS, "Sessions"));
    await page.freeze(null);
    await page.answer(0, "t1");
    expect(page.inView()).toBe("t1");
  });

  test("shows the second of two terminals asked for one after the other", async () => {
    const page = await openPage();
    await page.ask();
    await page.ask();
    await page.answer(0, "t1");
    await page.answer(1, "t2");
    expect(page.inView()).toBe("t2");
  });
});

describe("terminals asked for one after another", () => {
  test("shows the newest when the answers arrive in reverse order", async () => {
    const page = await openPage();
    await page.step(() => page.now().openTerminal("t0"));
    await page.ask();
    await page.ask();
    await page.answer(1, "t2");
    expect(page.inView()).toBe("t2");
    await page.answer(0, "t1");
    expect(page.here.spaces()).toEqual([["t0", "t2", "t1"]]);
    expect(page.inView()).toBe("t2");
  });

  test("shows the newest of three when the second answers first", async () => {
    const page = await openPage();
    await page.step(() => page.now().openTerminal("t0"));
    await page.ask();
    await page.ask();
    await page.ask();
    await page.answer(1, "t2");
    await page.answer(0, "t1");
    await page.answer(2, "t3");
    expect(page.here.spaces()).toEqual([["t0", "t2", "t1", "t3"]]);
    expect(page.inView()).toBe("t3");
  });

  test("keeps a panel opened after two starts in front when both answers arrive", async () => {
    const page = await openPage();
    await page.step(() => page.now().openTerminal("t0"));
    await page.ask();
    await page.ask();
    await page.step(() => page.now().openPanel(SESSIONS, "Sessions"));
    await page.answer(0, "t1");
    await page.answer(1, "t2");
    expect(page.here.spaces()).toEqual([["t0", SESSIONS, "t1", "t2"]]);
    expect(page.inView()).toBe(SESSIONS);
  });

  test("shows a start asked while the person looks at a panel, in front of an older start", async () => {
    const page = await openPage();
    await page.step(() => page.now().openTerminal("t0"));
    await page.ask();
    await page.step(() => page.now().openPanel(SESSIONS, "Sessions"));
    await page.ask();
    await page.answer(1, "t2");
    expect(page.inView()).toBe("t2");
    await page.answer(0, "t1");
    expect(page.here.spaces()).toEqual([["t0", SESSIONS, "t2", "t1"]]);
    expect(page.inView()).toBe("t2");
  });

  test("a new tab asked after a split takes the front once the split lands", async () => {
    const page = await openPage();
    await page.step(() => page.now().openTerminal("t1"));
    await page.split();
    await page.ask();
    await page.answer(0, "s1");
    expect(page.inView()).toBe("s1");
    await page.answer(1, "t2");
    expect(page.inView()).toBe("t2");
    expect(page.here.spaces()).toEqual([["t1", "t2"]]);
  });

  test("a split asked before a new tab stays behind once the new tab is in front", async () => {
    const page = await openPage();
    await page.step(() => page.now().openTerminal("t1"));
    await page.ask();
    await page.split();
    await page.answer(0, "t2");
    expect(page.inView()).toBe("t2");
    await page.answer(1, "s1");
    expect(page.inView()).toBe("t2");
  });
});

describe("the keyboard, when a run answers", () => {
  const starts = [
    ["new tab", (page: Awaited<ReturnType<typeof openPage>>) => page.ask()],
    ["split", (page: Awaited<ReturnType<typeof openPage>>) => page.split()],
  ] as const;

  test.each(starts)("goes to a %s the person waited for", async (_name, start) => {
    const page = await openPage();
    await page.step(() => page.now().openTerminal("t1"));
    await start(page);
    await page.answer(0, "t2");
    expect(page.inView()).toBe("t2");
    expect(page.now().claimed).toBe(page.now().focused?.id ?? null);
  });

  test.each(starts)("stays where the person turned to while a %s was starting", async (_name, start) => {
    const page = await openPage(false);
    await page.step(() => page.now().openTerminal("t1"));
    await start(page);
    await page.answer(0, "t2");
    expect(page.inView()).toBe("t2");
    expect(page.now().claimed).toBeNull();
  });
});
