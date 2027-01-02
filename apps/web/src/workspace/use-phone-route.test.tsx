import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { type PhoneNavigation } from "./phone-navigation.ts";
import { usePhoneRoute } from "./use-phone-route.ts";

function NoFrame(): void {}

const GLOBALS = ["IS_REACT_ACT_ENVIRONMENT", "window", "document", "scrollTo"] as const;
const NO_IDS = { byName: new Map<string, string>(), byId: new Map<string, string>() };

function makeContainer(): Element {
  const view = {
    HTMLIFrameElement: NoFrame,
    addEventListener() {},
    removeEventListener() {},
    scrollTo() {},
  };
  const doc = {
    defaultView: view,
    documentElement: { dataset: {} as Record<string, string | undefined> },
    activeElement: null,
    addEventListener() {},
    removeEventListener() {},
  };
  const container = {
    nodeType: 1,
    nodeName: "DIV",
    tagName: "DIV",
    namespaceURI: "http://www.w3.org/1999/xhtml",
    addEventListener() {},
    removeEventListener() {},
    ownerDocument: doc,
  } as unknown as Element;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: view, document: doc, scrollTo() {} });
  return container;
}

interface Harness {
  readonly history: ReturnType<typeof createMemoryHistory>;
  readonly getNav: () => PhoneNavigation;
  readonly backCalls: () => number;
  readonly flushPop: () => Promise<void>;
  readonly setDeferred: (on: boolean) => void;
  readonly unmount: () => Promise<void>;
}

async function mountPhoneRoute(): Promise<Harness> {
  const container = makeContainer();
  const root = createRoot(container);
  const history = createMemoryHistory({ initialEntries: ["/"] });
  const rawBack = history.back.bind(history);
  let deferred = false;
  let calls = 0;
  const queued: (() => void)[] = [];
  history.back = () => {
    calls += 1;
    if (deferred) queued.push(() => rawBack());
    else rawBack();
  };

  let latest: PhoneNavigation | null = null;
  function Screen(): null {
    latest = usePhoneRoute(true, NO_IDS, "c");
    return null;
  }

  const rootRoute = createRootRoute();
  const indexRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: Screen });
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute]),
    history,
    scrollRestoration: false,
  });
  await act(async () => {
    await router.load();
    root.render(<RouterProvider router={router} />);
  });
  return {
    history,
    getNav: () => {
      if (latest === null) throw new Error("usePhoneRoute did not render");
      return latest;
    },
    backCalls: () => calls,
    setDeferred: (on: boolean) => {
      deferred = on;
    },
    flushPop: async () => {
      const pending = queued.splice(0);
      await act(async () => {
        for (const run of pending) run();
        await router.load();
      });
    },
    unmount: async () => {
      await act(async () => root.unmount());
    },
  };
}

async function openListSpaceTerminal(harness: Harness): Promise<void> {
  await act(async () => {
    harness.getNav().showSection("spaces");
    await Promise.resolve();
  });
  await act(async () => {
    harness.getNav().showSpace("spc-web");
    await Promise.resolve();
  });
  await act(async () => {
    harness.getNav().show("local/tb-1");
    await Promise.resolve();
  });
  expect(harness.getNav().space).toBe("spc-web");
  expect(harness.getNav().open).toBe("local/tb-1");
}

describe("usePhoneRoute single-pop guarantees (#3593)", () => {
  let harness: Harness | null = null;

  beforeEach(async () => {
    harness = await mountPhoneRoute();
  });

  afterEach(async () => {
    if (harness !== null) await harness.unmount();
    harness = null;
    for (const key of GLOBALS) Reflect.deleteProperty(globalThis, key);
  });

  test("rapid duplicate back() calls before history index updates pop only once (Terminal -> Space, never List)", async () => {
    if (harness === null) throw new Error("expected harness");
    await openListSpaceTerminal(harness);
    harness.setDeferred(true);

    // Rapid double back() + backFromSpace() while the first history.back() has not landed yet.
    harness.getNav().back();
    harness.getNav().back();
    harness.getNav().backFromSpace();
    expect(harness.backCalls()).toBe(1);

    await harness.flushPop();
    expect(harness.getNav().space).toBe("spc-web");
    expect(harness.getNav().open).toBeNull();

    // Once history has moved to Space, a new Back cleanly returns from Space -> Spaces list.
    harness.getNav().backFromSpace();
    expect(harness.backCalls()).toBe(2);
    await harness.flushPop();
    expect(harness.getNav().space).toBeNull();
    expect(harness.getNav().section).toBe("spaces");
  });

  test("stale back() called after native popstate already moved history does not pop a second screen", async () => {
    const h = harness;
    if (h === null) throw new Error("expected harness");
    await openListSpaceTerminal(h);

    // Capture Terminal's back() closure before native popstate lands (simulating settle() racing native popstate).
    const terminalBack = h.getNav().back;
    const callsBefore = h.backCalls();

    await act(async () => {
      // Native browser/WebKit pops Terminal -> Space directly in history before React commits the re-render.
      h.history.go(-1);
      expect(h.history.location.href).toBe("/?v=spaces&s=spc-web");

      // Calling the stale back() before React re-renders must see liveIndex !== index and refuse a second pop.
      terminalBack();
      expect(h.backCalls()).toBe(callsBefore);
      await Promise.resolve();
    });
    expect(h.getNav().space).toBe("spc-web");
    expect(h.getNav().open).toBeNull();
  });

  test("leaving a terminal while its switch sheet is open still pops sheet then terminal sequentially", async () => {
    const h = harness;
    if (h === null) throw new Error("expected harness");
    await openListSpaceTerminal(h);
    await act(async () => {
      h.getNav().showSheet(true);
      await Promise.resolve();
    });
    expect(h.getNav().sheet).toBe(true);

    // leave(null) closes the sheet first, then once history moves to the terminal, pops up to Space.
    await act(async () => {
      h.getNav().leave(null);
      await Promise.resolve();
    });
    expect(h.getNav().sheet).toBe(false);
    expect(h.getNav().open).toBeNull();
    expect(h.getNav().space).toBe("spc-web");
  });
});

describe("a terminal whose start answers late", () => {
  let harness: Harness | null = null;

  beforeEach(async () => {
    harness = await mountPhoneRoute();
  });

  afterEach(async () => {
    await harness?.unmount();
    for (const key of GLOBALS) Reflect.deleteProperty(globalThis, key);
  });

  const page = (): Harness => {
    if (harness === null) throw new Error("the phone did not mount");
    return harness;
  };
  const step = (work: (nav: PhoneNavigation) => void): Promise<void> =>
    act(async () => {
      work(page().getNav());
      await Promise.resolve();
    });
  /** Places the terminal as its run's answer does (use-machine-runs.ts), given the moves counted when it was asked for. */
  const answer = (address: string, askedAt: number): Promise<void> =>
    step((nav) => nav.show(address, { select: nav.moves() === askedAt, claims: true }));

  test("opens its screen while the person waited where they asked for it", async () => {
    await step((nav) => nav.showSpace("spc-web"));
    const askedAt = page().getNav().moves();
    await answer("local/tb-1", askedAt);
    expect(page().getNav().open).toBe("local/tb-1");
  });

  test("leaves the person on the screen they went to meanwhile", async () => {
    await step((nav) => nav.showSpace("spc-web"));
    const askedAt = page().getNav().moves();
    await step((nav) => nav.showSpace("spc-api"));
    await answer("local/tb-1", askedAt);
    expect(page().getNav().open).toBeNull();
    expect(page().getNav().space).toBe("spc-api");
  });

  test("counts Back as going elsewhere", async () => {
    await step((nav) => nav.showSpace("spc-web"));
    const askedAt = page().getNav().moves();
    await step((nav) => nav.back());
    await answer("local/tb-1", askedAt);
    expect(page().getNav().open).toBeNull();
  });

  test("shows the second of two asked for from one screen, the first one's screen being no move of theirs", async () => {
    await step((nav) => nav.showSpace("spc-web"));
    const askedAt = page().getNav().moves();
    await answer("local/tb-1", askedAt);
    await answer("local/tb-2", askedAt);
    expect(page().getNav().open).toBe("local/tb-2");
  });

  test("opens where the phone went by itself: a closed tab led on to the next one, or up", async () => {
    await step((nav) => nav.showSpace("spc-web"));
    await step((nav) => nav.show("local/tb-1"));
    const askedAt = page().getNav().moves();
    await step((nav) => nav.leave("local/tb-2"));
    expect(page().getNav().open).toBe("local/tb-2");
    await step((nav) => nav.leave(null));
    expect(page().getNav().open).toBeNull();
    await answer("local/tb-3", askedAt);
    expect(page().getNav().open).toBe("local/tb-3");
    await step((nav) => nav.showSpace("spc-api"));
    expect(page().getNav().moves()).toBe(askedAt + 1);
  });

  test("opens when the space the person was in is gone", async () => {
    await step((nav) => nav.showSection("spaces"));
    await step((nav) => nav.showSpace("spc-web"));
    const askedAt = page().getNav().moves();
    await step((nav) => nav.dropSpace());
    expect(page().getNav().space).toBeNull();
    await answer("local/tb-1", askedAt);
    expect(page().getNav().open).toBe("local/tb-1");
  });

  test("opens from the switch sheet, which closes under it", async () => {
    await step((nav) => nav.showSpace("spc-web"));
    await step((nav) => nav.show("local/tb-1"));
    await step((nav) => nav.showSheet(true));
    const askedAt = page().getNav().moves();
    await step((nav) => nav.showSheet(false));
    await answer("local/tb-2", askedAt);
    expect(page().getNav().sheet).toBe(false);
    expect(page().getNav().open).toBe("local/tb-2");
  });
});
