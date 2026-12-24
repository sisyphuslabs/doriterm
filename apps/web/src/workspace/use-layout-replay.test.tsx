import { afterEach, beforeEach, expect, test } from "bun:test";
import type { JsonObject, JsonValue } from "@doriface/protocol";
import { type DocCalls, LayoutDoc, panesOf, renameTab, tabsOf } from "@doriface/protocol/layout";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { type Layout, useLayout } from "./use-layout.ts";
import type { MachineLayout } from "./use-layout-docs.ts";

// An edit whose link went down is made again once the link is back (use-layout.ts). The link can come back two ways: a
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
  #answer: Promise<void> = this.first.promise;
  #lost = false;
  readonly get = () => {
    if (!this.#lost) return Promise.resolve({ value: this.stored, version: this.version });
    this.#lost = false;
    return Promise.reject(new Error("link closed"));
  };
  readonly set = async (_on: string | null, value: JsonValue) => {
    const answer = this.#answer;
    this.#answer = Promise.resolve();
    await answer;
    this.stored = value;
    this.version += 1;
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

interface Page {
  readonly core: HeldCore;
  readonly failures: string[];
  readonly layout: () => Layout;
  readonly link: (up: boolean) => Promise<void>;
}

async function openPage(): Promise<Page> {
  const core = new HeldCore();
  const failures: string[] = [];
  const failed = (message: string): number => failures.push(message);
  const doc = new LayoutDoc(core, null, () => undefined);
  await doc.refresh();
  let got: Layout | undefined;
  function Probe({ linkUp }: { readonly linkUp: boolean }): null {
    const { state } = doc;
    const here: MachineLayout = {
      machine: null,
      machineId: null,
      coreId: "core",
      doc: state.phase === "ready" ? state.doc : null,
      loaded: state.phase === "ready",
      readOnly: null,
      edit: (change, shown, sent) => doc.edit(change, shown, sent),
    };
    got = useLayout("core", [here], [], failed, linkUp, quiet, quiet);
    return null;
  }
  // As the link comes back the roster reads every document again (its feed's gap).
  const link = (up: boolean): Promise<void> =>
    act(async () => {
      if (up) await doc.refresh();
      root.render(createElement(Probe, { linkUp: up }));
    });
  await link(true);
  const layout = (): Layout => {
    if (got === undefined) throw new Error("the hook did not render");
    return got;
  };
  return { core, failures, layout, link };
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
