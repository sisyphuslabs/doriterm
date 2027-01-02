import { afterEach, beforeEach, expect, test } from "bun:test";
import type { JsonObject, JsonValue } from "@doriface/protocol";
import { type DocCalls, LayoutDoc, panesOf, renameTab, tabsOf } from "@doriface/protocol/layout";
import { terminal as live } from "../roster/fake-core.test-support.ts";
import { act, createElement, useMemo } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { adoptLoose } from "../layout/build-tabs.ts";
import { type Layout } from "./tab-layout.ts";
import { useLayout } from "./use-layout.ts";
import type { MachineLayout } from "../layout/use-layout-docs.ts";

// An edit whose link went down is made again once the link is back (use-layout-edits.ts). The link can come back two ways: a
// new connection, on which the old write was refused, or the same session carried on over a new socket (contract
// v1.11), on which the old write is still under way and lands. Only the first may be made again: a swap or a divider
// move made twice is not the change the person made.

// bun test has no DOM: React's client renderer reads `window` and a container, as in use-layout-claim.test.tsx.
const view = { HTMLIFrameElement: function NoFrame() {}, document: { activeElement: null } };
const container = {
  nodeType: 1,
  nodeName: "DIV",
  tagName: "DIV",
  namespaceURI: "http://www.w3.org/1999/xhtml",
  addEventListener() {},
  removeEventListener() {},
  ownerDocument: { addEventListener() {}, removeEventListener() {}, defaultView: view },
} as unknown as Element;

let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: view, document: view.document });
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  for (const key of ["IS_REACT_ACT_ENVIRONMENT", "window", "document"]) Reflect.deleteProperty(globalThis, key);
});

const pane = (id: string, terminal: string): JsonObject => ({ id, type: "block", content: { terminal } });
const split: JsonObject = {
  spaces: [
    {
      id: "spc",
      folder: "",
      tabs: [
        { id: "tb", name: "", root: { id: "row", type: "row", children: [pane("left", "t1"), pane("right", "t2")] } },
      ],
    },
  ],
};

/** The core's side of the document: the first write waits for the test to take or refuse it, later ones are taken. */
class HeldCore implements DocCalls {
  stored: JsonValue = split;
  version = 1;
  readonly first = Promise.withResolvers<void>();
  /** Settles once a write after the first is taken. */
  readonly taken = Promise.withResolvers<void>();
  /** How many of the writes after the first are refused. */
  refusals = 0;
  #answer: Promise<void> = this.first.promise;
  #lost = false;
  get: DocCalls["get"] = () => {
    if (!this.#lost) return Promise.resolve({ value: this.stored, version: this.version });
    this.#lost = false;
    return Promise.reject(new Error("link closed"));
  };
  readonly set = async (_on: string | null, value: JsonValue) => {
    const answer = this.#answer;
    this.#answer = Promise.resolve();
    await answer;
    if (answer !== this.first.promise && this.refusals > 0) {
      this.refusals -= 1;
      throw new Error("not ready");
    }
    this.stored = value;
    this.version += 1;
    if (answer !== this.first.promise) this.taken.resolve();
    if (this.#lost) throw new Error("link closed");
    return { version: this.version };
  };
  /** The core takes the first write, and the connection closes before its answer; no read works until it is back. */
  loseAnswer(): void {
    this.#lost = true;
    this.first.resolve();
  }
  /** Another device renames the tab on the document as it stands. */
  otherDevice(): void {
    this.stored = renameTab(this.stored as JsonObject, "tb", "theirs") as JsonObject;
    this.version += 1;
  }
  order(): readonly string[] {
    const tab = tabsOf(this.stored as JsonObject)[0];
    return tab === undefined ? [] : panesOf(tab.root).map(({ id }) => id);
  }
}

const quiet = (): void => undefined;
/** Every microtask of a write, its refusal and the read after it has run. */
const settled = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

interface Page {
  readonly core: HeldCore;
  readonly failures: string[];
  /** Settles once the page says that an edit was not saved. */
  readonly told: Promise<void>;
  readonly layout: () => Layout;
  readonly link: (up: boolean) => Promise<void>;
  /** The document is read again, whatever it holds. */
  readonly read: () => Promise<void>;
  readonly doc: LayoutDoc;
}

/** React draws a published state in a microtask of its own; `act` would hold it until everything else has settled. */
async function openPage(drawn: "with act" | "as published" = "with act"): Promise<Page> {
  const core = new HeldCore();
  const failures: string[] = [];
  const { promise: told, resolve: tell } = Promise.withResolvers<void>();
  const failed = (message: string): void => {
    failures.push(message);
    tell();
  };
  let up = false;
  // The page draws every state the document publishes, and its layouts change with nothing else (use-layout-docs.ts).
  const draw = (): void => root.render(createElement(Probe, { linkUp: up }));
  const doc = new LayoutDoc(core, null, () => (drawn === "with act" ? draw() : queueMicrotask(() => flushSync(draw))));
  let got: Layout | undefined;
  function Probe({ linkUp }: { readonly linkUp: boolean }): null {
    const { state } = doc;
    const layouts = useMemo(
      (): readonly MachineLayout[] => [
        {
          machine: null,
          machineId: null,
          coreId: "core",
          doc: state.phase === "ready" ? state.doc : null,
          loaded: state.phase === "ready",
          readOnly: null,
          edit: (change, shown, sent) => doc.edit(change, shown, sent),
        },
      ],
      [state],
    );
    got = useLayout("core", layouts, [], failed, linkUp, quiet, quiet);
    return null;
  }
  // As the link comes back the roster reads every document again (its feed's gap).
  const link = (now: boolean): Promise<void> =>
    act(async () => {
      if (now) await doc.refresh();
      up = now;
      draw();
    });
  const read = (): Promise<void> => act(async () => doc.refresh());
  await link(true);
  const layout = (): Layout => {
    if (got === undefined) throw new Error("the hook did not render");
    return got;
  };
  return { core, failures, told, layout, link, read, doc };
}

test("a swap under way while the session is carried on over a new socket is made once", async () => {
  const { core, failures, layout, link } = await openPage();
  await act(async () => void layout().move("left", "right", "swap"));

  await link(false);
  await link(true);
  await act(async () => core.first.resolve());

  expect(core.order()).toEqual(["right", "left"]);
  expect(core.version).toBe(2);
  expect(failures).toEqual([]);
});

test("a swap the lost link refused is made again once the link is back", async () => {
  const { core, failures, layout, link } = await openPage();
  await act(async () => void layout().move("left", "right", "swap"));

  await link(false);
  await act(async () => core.first.reject(new Error("link closed")));
  expect(core.order()).toEqual(["left", "right"]);
  await link(true);

  expect(core.order()).toEqual(["right", "left"]);
  expect(core.version).toBe(2);
  expect(failures).toEqual([]);
});

test("a swap refused only after the link came back is made again without another change to bring it", async () => {
  const { core, failures, layout, link } = await openPage();
  await act(async () => void layout().move("left", "right", "swap"));

  await link(false);
  await link(true);
  await act(async () => core.first.reject(new Error("doc.set timed out")));

  expect(core.order()).toEqual(["right", "left"]);
  expect(core.version).toBe(2);
  expect(failures).toEqual([]);
});

test("a swap the core took is made once when the connection closes before its answer", async () => {
  const { core, failures, layout, link } = await openPage();
  await act(async () => void layout().move("left", "right", "swap"));

  await link(false);
  await act(async () => core.loseAnswer());
  await link(true);

  expect(core.order()).toEqual(["right", "left"]);
  expect(core.version).toBe(2);
  expect(failures).toEqual([]);
});

test("a swap whose answer was lost is told, not made again, once another device wrote over it", async () => {
  const { core, failures, layout, link } = await openPage();
  await act(async () => void layout().move("left", "right", "swap"));

  await link(false);
  await act(async () => core.loseAnswer());
  core.otherDevice();
  await link(true);

  expect(core.order()).toEqual(["right", "left"]);
  expect(core.version).toBe(3);
  expect(failures).toHaveLength(1);
});

test("a swap refused again as the link comes back is made on the next read, though it found the same content", async () => {
  const { core, failures, layout, link, read } = await openPage();
  await act(async () => void layout().move("left", "right", "swap"));
  await link(false);
  await act(async () => core.first.reject(new Error("link closed")));
  core.refusals = 1;
  await link(true);
  await read();

  expect(core.order()).toEqual(["right", "left"]);
  expect(core.version).toBe(2);
  expect(failures).toEqual([]);
});

test("a swap refused again as the link comes back is made again though the page never draws by itself", async () => {
  const { core, failures, layout, link } = await openPage("as published");
  await link(true);
  await act(async () => void layout().move("left", "right", "swap"));
  await link(false);
  await act(async () => core.first.reject(new Error("link closed")));
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", false);
  core.refusals = 2;
  await link(true);
  await core.taken.promise;
  await settled();

  expect(core.order()).toEqual(["right", "left"]);
  expect(failures).toEqual([]);
});

test("a swap the host keeps refusing after the link came back is told, once", async () => {
  const { core, failures, told, layout, link } = await openPage("as published");
  await link(true);
  await act(async () => void layout().move("left", "right", "swap"));
  await link(false);
  await act(async () => core.first.reject(new Error("link closed")));
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", false);
  core.refusals = 100;
  await link(true);
  await told;
  await settled();

  expect(core.order()).toEqual(["left", "right"]);
  expect(failures).toEqual(["not ready"]);
});

test("a terminal opened as the page is put away stays on screen when the link dies under it", async () => {
  const { core, layout, link, doc } = await openPage();
  // One write is out; an adoption that places the terminal, and the person's own new tab for it, wait behind it.
  void doc.edit((now) => renameTab(now ?? {}, "tb", "first")).catch(quiet);
  void doc.edit((now) => adoptLoose(now, [live("t9")]), "once saved").catch(quiet);
  await act(async () => void layout().openTerminal("t9"));
  // Hidden, the page writes down what waits: every waiting edit runs once more, and neither has run for real.
  doc.unsaved();

  core.get = () => Promise.reject(new Error("link closed"));
  await link(false);
  await act(async () => core.first.reject(new Error("link closed")));
  expect(layout().active?.panes.map(({ address }) => address)).toEqual(["t9"]);
});
