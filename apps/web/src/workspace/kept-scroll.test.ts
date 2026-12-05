import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { keepScroll, type KeptScroller, useKeptScroll } from "./kept-scroll.ts";

function NoFrame() {}

class FakeScroller extends EventTarget implements KeptScroller {
  scrollTop = 0;
  scrollTo(top: number): void {
    this.scrollTop = top;
    this.dispatchEvent(new Event("scroll"));
  }
}

class TrackedViewport extends EventTarget {
  #scrollTop: number;
  reads = 0;
  readonly writes: number[] = [];
  constructor(initial = 0) {
    super();
    this.#scrollTop = initial;
  }
  get scrollTop(): number {
    this.reads += 1;
    return this.#scrollTop;
  }
  set scrollTop(value: number) {
    this.writes.push(value);
    this.#scrollTop = value;
  }
  scrollTo(top: number): void {
    this.#scrollTop = top;
    this.dispatchEvent(new Event("scroll"));
  }
}

function Harness({
  screenKey,
  ready,
  store,
  onRef,
}: {
  readonly screenKey: string;
  readonly ready: boolean;
  readonly store: Map<string, number>;
  readonly onRef: (setter: (element: HTMLDivElement | null) => void) => void;
}) {
  onRef(useKeptScroll(screenKey, ready, store));
  return null;
}

test("a scroll is kept under the key in view at that scroll, not the one the listener started with (#1563)", () => {
  const store = new Map<string, number>();
  const scroller = new FakeScroller();
  let key = "space:a";
  keepScroll(scroller, () => key, store);

  scroller.scrollTo(120);
  key = "space:b";
  scroller.scrollTo(40);

  expect(store.get("space:a")).toBe(120);
  expect(store.get("space:b")).toBe(40);
});

test("a detached scroller keeps nothing more", () => {
  const store = new Map<string, number>();
  const scroller = new FakeScroller();
  const detach = keepScroll(scroller, () => "agents", store);
  scroller.scrollTo(10);
  detach();
  scroller.scrollTo(99);
  expect(store.get("agents")).toBe(10);
});

describe("useKeptScroll", () => {
  const view = { HTMLIFrameElement: NoFrame, document: { activeElement: null } };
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
    try {
      await act(async () => root.unmount());
    } finally {
      for (const prop of ["IS_REACT_ACT_ENVIRONMENT", "window", "document"]) Reflect.deleteProperty(globalThis, prop);
    }
  });

  test("skips redundant scrollTop = 0 when mounting a fresh viewport at 0, yet restores non-zero offsets", async () => {
    const store = new Map<string, number>();
    let setViewport: ((element: HTMLDivElement | null) => void) | null = null;
    await act(async () => {
      root.render(
        createElement(Harness, {
          screenKey: "agents",
          ready: true,
          store,
          onRef: (setter) => {
            setViewport = setter;
          },
        }),
      );
    });
    const fresh = new TrackedViewport(0);
    await act(async () => {
      setViewport?.(fresh as unknown as HTMLDivElement);
    });
    expect(fresh.reads).toBe(0);
    expect(fresh.writes).toEqual([]);

    fresh.scrollTo(240);
    expect(store.get("agents")).toBe(240);

    const returning = new TrackedViewport(0);
    await act(async () => {
      setViewport?.(returning as unknown as HTMLDivElement);
    });
    expect(returning.writes).toEqual([240]);
    expect(returning.scrollTop).toBe(240);
  });

  test("restores scrollTop = 0 when key changes on an already-scrolled reused viewport (#1563)", async () => {
    const store = new Map<string, number>();
    let setViewport: ((element: HTMLDivElement | null) => void) | null = null;
    const renderKey = (screenKey: string, ready = true) =>
      act(async () => {
        root.render(
          createElement(Harness, {
            screenKey,
            ready,
            store,
            onRef: (setter) => {
              setViewport = setter;
            },
          }),
        );
      });

    await renderKey("agents");
    const reused = new TrackedViewport(0);
    await act(async () => {
      setViewport?.(reused as unknown as HTMLDivElement);
    });
    expect(reused.writes).toEqual([]);

    reused.scrollTo(320);
    expect(store.get("agents")).toBe(320);

    await renderKey("spaces");
    expect(reused.writes).toEqual([0]);
    expect(reused.scrollTop).toBe(0);

    await renderKey("agents");
    expect(reused.writes).toEqual([0, 320]);
    expect(reused.scrollTop).toBe(320);
  });

  test("waits for ready before restoring non-zero offset and avoids scrollTop access for new un-scrolled keys", async () => {
    const store = new Map<string, number>([["space:a", 180]]);
    let setViewport: ((element: HTMLDivElement | null) => void) | null = null;
    const render = (screenKey: string, ready: boolean) =>
      act(async () => {
        root.render(
          createElement(Harness, {
            screenKey,
            ready,
            store,
            onRef: (setter) => {
              setViewport = setter;
            },
          }),
        );
      });

    await render("space:a", false);
    const vp1 = new TrackedViewport(0);
    await act(async () => {
      setViewport?.(vp1 as unknown as HTMLDivElement);
    });
    expect(vp1.reads).toBe(0);
    expect(vp1.writes).toEqual([]);

    await render("space:a", true);
    expect(vp1.writes).toEqual([180]);

    const freshSpace = new TrackedViewport(0);
    await render("space:b", true);
    await act(async () => {
      setViewport?.(freshSpace as unknown as HTMLDivElement);
    });
    expect(freshSpace.reads).toBe(0);
    expect(freshSpace.writes).toEqual([]);
  });
});
