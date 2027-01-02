import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { HcConnection } from "@doriface/client";
import type { JsonValue } from "@doriface/protocol";
import { LayoutDoc } from "@doriface/protocol/layout";
import { ToastProvider } from "@doriface/ui";
import type { TerminalHandle, WTerm } from "@wterm/react";
import { act, createElement, type ReactNode, useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useKeyboardClaim } from "../terminal/use-keyboard-claim.ts";
import { chainedSplit, SplitChain } from "./split-chain.ts";
import { type Layout } from "./tab-layout.ts";
import { useLayout } from "./use-layout.ts";
import { type MachineRuns, useMachineRuns } from "./use-machine-runs.ts";
import { CATCHER_ATTRIBUTES, useTypeAhead } from "./use-type-ahead.ts";

// Terminals asked for one right after the other: when each run answers and when each view is ready to take the keyboard
// is held here, so every order the machine can produce is a test. The hold, the claim and the split chain are the app's.

let root: Root;
let host: HTMLElement;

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
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const quiet = (): void => undefined;

/** A pane's terminal: on screen at once, and ready to take the keyboard when the test says so (`ready`). */
function View(props: {
  readonly address: string;
  readonly focused: boolean;
  readonly claimed: boolean;
  readonly up: boolean;
}) {
  const { address, focused, claimed, up } = props;
  const box = useRef<HTMLDivElement>(null);
  const handle = useRef<TerminalHandle | null>(null);
  const { focusWhenFree } = useKeyboardClaim(handle, focused, claimed, false);
  const start = useRef(focusWhenFree);
  start.current = focusWhenFree;
  useEffect(() => {
    const element = box.current;
    if (!up || element === null) return;
    const instance = { element, focus: () => element.querySelector("textarea")?.focus() } as unknown as WTerm;
    handle.current = { instance } as TerminalHandle;
    start.current(instance);
  }, [up]);
  return (
    <section data-focused={focused}>
      <div ref={box} data-terminal={address}>
        {up ? <textarea /> : null}
      </div>
    </section>
  );
}

async function openPage() {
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
  const asked: PromiseWithResolvers<{ readonly address: string }>[] = [];
  const connection = {
    hello: { core: { id: "core", name: "studio" } },
    closed: false,
    call: () => {
      const answer = Promise.withResolvers<{ readonly address: string }>();
      asked.push(answer);
      return answer.promise;
    },
    // Sent along with a run once any view on the page has had a size; no view here waits for it.
    attach: () => new Promise(() => undefined),
  } as unknown as HcConnection;
  const splits = new SplitChain();
  const up = new Set<string>(["t1"]);
  let layout: Layout | undefined;
  let runs: MachineRuns | undefined;
  function Page(): ReactNode {
    const typeAhead = useTypeAhead(quiet);
    const state = doc.state.phase === "ready" ? doc.state.doc : null;
    layout = useLayout(
      "core",
      [
        {
          machine: null,
          machineId: null,
          coreId: "core",
          doc: state,
          loaded: true,
          readOnly: null,
          edit: (change, shown) => doc.edit(change, shown),
        },
      ],
      [],
      quiet,
      true,
      quiet,
      quiet,
      true,
      "",
      typeAhead.wentToPanel,
    );
    const { active, claimed, focused, openTerminal, yieldKeyboard } = layout;
    runs = useMachineRuns(
      connection,
      (address, how) => openTerminal(address, false, undefined, how()),
      quiet,
      typeAhead,
      [],
      () => false,
      yieldKeyboard,
      () => 0,
    );
    const [tab, pane] = [active?.key, focused?.id];
    useEffect(() => {
      if (tab !== undefined && pane !== undefined) splits.shown(tab, pane);
    }, [tab, pane]);
    return (
      <>
        <textarea ref={typeAhead.catcher} {...CATCHER_ATTRIBUTES} />
        <input aria-label="Elsewhere" />
        <button type="button" aria-label="Tab" />
        {active?.panes.map(({ id, address }) =>
          address === null ? null : (
            <View
              key={id}
              address={address}
              focused={id === focused?.id}
              claimed={claimed === id}
              up={up.has(address)}
            />
          ),
        )}
      </>
    );
  }
  const draw = (): Promise<void> =>
    act(async () => root.render(createElement(ToastProvider, null, createElement(Page))));
  const step = async (work: () => unknown): Promise<void> => {
    await act(async () => void (await work()));
    await draw();
  };
  const now = (): Layout => {
    if (layout === undefined) throw new Error("the page did not render");
    return layout;
  };
  const pick = (address: string): Promise<void> => {
    const { focusPane, tabs } = now();
    const tab = tabs.find((each) => each.panes.some((pane) => pane.address === address));
    const pane = tab?.panes.find((each) => each.address === address);
    return step(() => focusPane(tab?.key ?? "", pane?.id ?? ""));
  };
  await draw();
  await step(() => now().openTerminal("t1"));
  return {
    split: (): Promise<void> =>
      step(() => {
        const { active, focused, split } = now();
        if (active === null || focused === null) throw new Error("nothing to split");
        const tab = active.key;
        chainedSplit(
          splits,
          { tab, focused: focused.id, source: null },
          (place, fail) => runs?.start({}, place, fail),
          (address, pane, made, how) => split("row", address, { tab, pane }, made, how),
        );
      }),
    newTab: (): Promise<void> => step(() => runs?.start({})),
    /** The run asked for as the `run`-th answers: its terminal is `address`. */
    answer: (run: number, address: string): Promise<void> => step(() => asked[run]?.resolve({ address })),
    fail: (run: number): Promise<void> => step(() => asked[run]?.reject(new Error("no pty"))),
    /** That terminal's view has loaded. */
    ready: (address: string): Promise<void> => step(() => up.add(address)),
    /** A press on a tab's button that opens `address`, whose view has not loaded: the button keeps the focus. */
    pressTab: (address: string): Promise<void> =>
      step(() => {
        document.querySelector<HTMLElement>('[aria-label="Tab"]')?.focus();
        return now().openTerminal(address);
      }),
    leave: (): Promise<void> => step(() => document.querySelector<HTMLElement>('[aria-label="Elsewhere"]')?.focus()),
    /** The person clicks into that terminal's pane: its input takes the keyboard, and the pane reports the pick. */
    click: async (address: string): Promise<void> => {
      await step(() => document.querySelector<HTMLElement>(`[data-terminal="${address}"] textarea`)?.focus());
      if (now().focused?.address !== address) await pick(address);
    },
    pick,
    close: (address: string): Promise<void> => step(() => now().dropPane(address)),
    focused: (): string | null => now().focused?.address ?? null,
    keyboard: (): string | null => {
      const active = document.activeElement;
      return (
        active?.getAttribute("aria-label") ?? active?.closest("[data-terminal]")?.getAttribute("data-terminal") ?? null
      );
    },
  };
}
type Page = Awaited<ReturnType<typeof openPage>>;
type Act = (page: Page) => Promise<void>;

const inTurn = (page: Page, acts: readonly Act[]): Promise<void> =>
  acts.reduce((done, each) => done.then(() => each(page)), Promise.resolve());
const split: Act = (page) => page.split();
const newTab: Act = (page) => page.newTab();
const answer =
  (run: number, address: string): Act =>
  (page) =>
    page.answer(run, address);
const ready =
  (address: string): Act =>
  (page) =>
    page.ready(address);

test.each<[string, string, readonly Act[]]>([
  [
    "two splits, the first answered between the keys and shown late",
    "t3",
    [split, answer(0, "t2"), split, ready("t2"), answer(1, "t3"), ready("t3")],
  ],
  ["two splits, answered in turn", "t3", [split, split, answer(0, "t2"), ready("t2"), answer(1, "t3"), ready("t3")]],
  [
    "two splits, the second answered first",
    "t3",
    [split, split, answer(1, "t3"), ready("t3"), answer(0, "t2"), ready("t2")],
  ],
  [
    "two splits, both shown late, the first last",
    "t3",
    [split, answer(0, "t2"), split, answer(1, "t3"), ready("t3"), ready("t2")],
  ],
  [
    "three splits, each answered before the next key and shown after it",
    "t4",
    [split, answer(0, "t2"), split, ready("t2"), answer(1, "t3"), split, ready("t3"), answer(2, "t4"), ready("t4")],
  ],
  [
    "three splits, two keys after the first was answered",
    "t4",
    [split, answer(0, "t2"), split, split, ready("t2"), answer(2, "t4"), answer(1, "t3"), ready("t3"), ready("t4")],
  ],
  ["a split, then a new tab", "t3", [split, answer(0, "t2"), newTab, ready("t2"), answer(1, "t3"), ready("t3")]],
  ["a new tab, then a split of it", "t3", [newTab, answer(0, "t2"), split, ready("t2"), answer(1, "t3"), ready("t3")]],
])("the keyboard ends in the terminal asked for last: %s", async (_name, last, order) => {
  const page = await openPage();
  await inTurn(page, order);
  expect(page.focused()).toBe(last);
  expect(page.keyboard()).toBe(last);
});

test.each<[string, readonly Act[], readonly Act[]]>([
  ["the first run has answered", [split, answer(0, "t2"), split, ready("t2")], [answer(1, "t3"), ready("t3")]],
  ["no run has answered", [split, split], [answer(0, "t2"), ready("t2"), answer(1, "t3"), ready("t3")]],
  ["only the second run has answered", [split, split, answer(1, "t3")], [answer(0, "t2"), ready("t2"), ready("t3")]],
])("a person who went elsewhere keeps the keyboard there: %s", async (_name, before, after) => {
  const page = await openPage();
  await inTurn(page, before);
  await page.leave();
  await inTurn(page, after);
  expect(page.keyboard()).toBe("Elsewhere");
});

test("a pane the person picks by key while a split starts has the keyboard", async () => {
  const page = await openPage();
  await page.split();
  await page.answer(0, "t2");
  await page.ready("t2");
  await page.split();
  await page.pick("t1");
  expect(page.keyboard()).toBe("t1");
});

test.each<[string, readonly Act[]]>([
  ["before the first is shown", [(page) => page.fail(1), ready("t2")]],
  ["after the first is shown", [ready("t2"), (page) => page.fail(1)]],
])("when the second split does not start, the keyboard is the first one's: failed %s", async (_name, after) => {
  const page = await openPage();
  await page.split();
  await page.answer(0, "t2");
  await page.split();
  await inTurn(page, after);
  expect(page.keyboard()).toBe("t2");
});

test("when a new tab does not start, the tab picked just before it still gets the keyboard once it has loaded", async () => {
  const page = await openPage();
  await page.pressTab("t2");
  await page.newTab();
  await page.fail(0);
  await page.ready("t2");
  expect(page.keyboard()).toBe("t2");
});

test("when neither of two new tabs starts, the tab picked before both still gets the keyboard", async () => {
  const page = await openPage();
  await page.pressTab("t2");
  await page.newTab();
  await page.newTab();
  await page.fail(0);
  await page.fail(1);
  await page.ready("t2");
  expect(page.keyboard()).toBe("t2");
});

test("when the first of two new tabs does not start, the second keeps the keyboard from the tab picked before both", async () => {
  const page = await openPage();
  await page.pressTab("t2");
  await page.newTab();
  await page.newTab();
  await page.fail(0);
  await page.ready("t2");
  expect(page.keyboard()).toBe(CATCHER_ATTRIBUTES["aria-label"]);
});

const twoPanes: readonly Act[] = [split, answer(0, "t2"), ready("t2")];
const click =
  (address: string): Act =>
  (page) =>
    page.click(address);

test.each<[string, string, readonly Act[]]>([
  ["another pane", "t1", [newTab, click("t1"), answer(1, "t3"), ready("t3")]],
  ["another pane, picked by key", "t1", [newTab, (page) => page.pick("t1"), answer(1, "t3"), ready("t3")]],
  ["the pane that had the focus", "t2", [newTab, click("t2"), answer(1, "t3"), ready("t3")]],
  [
    "the pane left by the one it was to split",
    "t1",
    [split, (page) => page.close("t2"), click("t1"), answer(1, "t3"), ready("t3")],
  ],
])("a new tab that starts late opens behind the pane the person went to: %s", async (_name, there, order) => {
  const page = await openPage();
  await inTurn(page, [...twoPanes, ...order]);
  expect(page.focused()).toBe(there);
  expect(page.keyboard()).toBe(there);
});

test.each<[string, string, readonly Act[]]>([
  ["the person stayed", "t3", [newTab, answer(1, "t3"), ready("t3")]],
  ["it was asked for after they went to a pane", "t3", [click("t1"), newTab, answer(1, "t3"), ready("t3")]],
  [
    "they went to a pane, then asked for another",
    "t4",
    [newTab, click("t1"), newTab, answer(1, "t3"), ready("t3"), answer(2, "t4"), ready("t4")],
  ],
])("a new tab comes into view with the keyboard when %s", async (_name, last, order) => {
  const page = await openPage();
  await inTurn(page, [...twoPanes, ...order]);
  expect(page.focused()).toBe(last);
  expect(page.keyboard()).toBe(last);
});
