import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useEdgeSwipeBack } from "./edge-swipe-back.ts";
import { type PeekBack, PeekContext } from "./push-stack.tsx";

function NoFrame(): void {}

interface TouchPoint {
  readonly clientX: number;
  readonly clientY: number;
}
interface TouchInit {
  readonly bubbles?: boolean;
  readonly cancelable?: boolean;
  readonly touches?: readonly TouchPoint[];
  readonly target?: EventTarget;
  readonly timeStamp?: number;
}

class FakeNode {
  readonly listeners = new Map<string, Set<(event: Event) => void>>();
  parentElement: FakeElement | null = null;
  addEventListener = (type: string, fn: (event: Event) => void): void => {
    const set = this.listeners.get(type) ?? new Set();
    set.add(fn);
    this.listeners.set(type, set);
  };
  removeEventListener = (type: string, fn: (event: Event) => void): void => void this.listeners.get(type)?.delete(fn);
  dispatchEvent(event: Event): boolean {
    if (event.target === null) Object.defineProperty(event, "target", { value: this, configurable: true });
    for (const fn of this.listeners.get(event.type) ?? []) fn(event);
    return !event.defaultPrevented;
  }
}

class FakeElement extends FakeNode {
  readonly nodeType = 1;
  readonly tagName: string;
  readonly nodeName: string;
  readonly namespaceURI = "http://www.w3.org/1999/xhtml";
  readonly style: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string | undefined> = {};
  readonly ownerDocument: FakeDoc;
  clientWidth = 390;
  left = 0;
  constructor(tag: string, doc: FakeDoc) {
    super();
    this.tagName = this.nodeName = tag.toUpperCase();
    this.ownerDocument = doc;
  }
  getBoundingClientRect = (): DOMRect => ({ left: this.left, width: this.clientWidth }) as DOMRect;
  setAttribute = (k: string, v: string): void => void this.attributes.set(k, v);
  hasAttribute = (k: string): boolean => this.attributes.has(k);
  getAnimations = (): Animation[] => [];
  animate = (): Animation =>
    ({
      finished: Promise.resolve(),
      effect: { getTiming: () => ({ fill: "none" }) },
      cancel() {},
    }) as unknown as Animation;
  matches = (selector: string): boolean => selector.split(",").some((raw) => matchSimple(this, raw.trim()));
  closest = (selector: string): FakeElement | null =>
    this.matches(selector) ? this : (this.parentElement?.closest(selector) ?? null);
}

function matchSimple(el: FakeElement, sel: string): boolean {
  if (sel === '[data-push-layer]:not([data-push-layer="current"])') {
    const role = el.attributes.get("data-push-layer");
    return role !== undefined && role !== "current";
  }
  if (sel === ".wterm") return (el.attributes.get("class") ?? "").split(/\s+/).includes("wterm");
  if (sel === "a[href]") return el.tagName === "A" && el.attributes.has("href");
  if (sel === "[contenteditable]") return el.attributes.has("contenteditable");
  const role = /^\[role="([^"]+)"\]$/.exec(sel)?.[1];
  return role !== undefined ? el.attributes.get("role") === role : el.tagName === sel.toUpperCase();
}

class FakeView extends FakeNode {
  readonly HTMLIFrameElement = NoFrame;
}

class FakeDoc {
  readonly defaultView = new FakeView();
  readonly documentElement = { dataset: {} as Record<string, string | undefined> };
  readonly activeElement = null;
  addEventListener = NoFrame;
  removeEventListener = NoFrame;
}

class FakeTouchEvent extends Event {
  readonly touches: readonly TouchPoint[];
  readonly changedTouches: readonly TouchPoint[];
  override readonly timeStamp: number;
  constructor(type: string, init: TouchInit = {}) {
    super(type, { bubbles: init.bubbles ?? true, cancelable: init.cancelable ?? true });
    this.touches = this.changedTouches = init.touches ?? [];
    this.timeStamp = init.timeStamp ?? 0;
    if (init.target !== undefined) Object.defineProperty(this, "target", { value: init.target, configurable: true });
  }
}

const GLOBALS = [
  "IS_REACT_ACT_ENVIRONMENT",
  "window",
  "document",
  "HTMLElement",
  "Element",
  "Node",
  "TouchEvent",
  "DOMMatrixReadOnly",
  "matchMedia",
  "getComputedStyle",
] as const;

function makeChild(parent: FakeElement, tag: string, attrs: Record<string, string> = {}): FakeElement {
  const child = new FakeElement(tag, parent.ownerDocument);
  child.parentElement = parent;
  for (const [k, v] of Object.entries(attrs)) child.setAttribute(k, v);
  return child;
}

function sendTouch(
  screen: FakeElement,
  type: "touchstart" | "touchmove" | "touchend",
  x: number,
  t: number,
  target: EventTarget = screen,
): FakeTouchEvent {
  const event = new FakeTouchEvent(type, {
    touches: type === "touchend" ? [] : [{ clientX: x, clientY: 200 }],
    target,
    timeStamp: t,
    cancelable: true,
  });
  screen.dispatchEvent(event);
  return event;
}

function Attach({ screen, onBack }: { readonly screen: HTMLElement; readonly onBack: () => void }): null {
  useEdgeSwipeBack(screen, onBack);
  return null;
}

function Probe(props: {
  readonly screen: HTMLElement;
  readonly onBack: () => void;
  readonly peek: PeekBack | null;
}): ReactNode {
  return (
    <PeekContext value={props.peek}>
      <Attach screen={props.screen} onBack={props.onBack} />
    </PeekContext>
  );
}

describe("useEdgeSwipeBack iOS double-back prevention (#3593)", () => {
  let doc: FakeDoc;
  let screen: FakeElement;
  let under: FakeElement;
  let root: Root;

  beforeEach(() => {
    doc = new FakeDoc();
    screen = new FakeElement("div", doc);
    under = new FakeElement("div", doc);
    const container = new FakeElement("div", doc);
    Object.assign(globalThis, {
      IS_REACT_ACT_ENVIRONMENT: true,
      window: doc.defaultView,
      document: doc,
      HTMLElement: FakeElement,
      Element: FakeElement,
      Node: FakeNode,
      TouchEvent: FakeTouchEvent,
      DOMMatrixReadOnly: class {
        readonly m41 = 0;
      },
      matchMedia: (q: string) => ({ matches: q.includes("coarse") }),
      getComputedStyle: () => ({ transform: "none" }),
    });
    root = createRoot(container as unknown as Element);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    for (const key of GLOBALS) Reflect.deleteProperty(globalThis, key);
  });

  const mount = async (onBack: () => void, peek: PeekBack | null = null): Promise<void> =>
    void (await act(async () =>
      root.render(<Probe screen={screen as unknown as HTMLElement} onBack={onBack} peek={peek} />),
    ));

  test("cancels leading-edge touchstart on terminal surface (including wterm textarea) and fires back once", async () => {
    let backs = 0;
    await mount(() => backs++, { show: () => under as unknown as HTMLElement, hide: NoFrame });

    const termTextarea = makeChild(makeChild(screen, "div", { class: "wterm" }), "textarea");
    expect(sendTouch(screen, "touchstart", 8, 0, termTextarea).defaultPrevented).toBe(true);
    sendTouch(screen, "touchmove", 40, 20, termTextarea);
    sendTouch(screen, "touchmove", 260, 60, termTextarea);
    sendTouch(screen, "touchend", 260, 80, termTextarea);
    expect(backs).toBe(1);

    // Outside the leading edge is not cancelled and does not navigate.
    expect(sendTouch(screen, "touchstart", 60, 200, termTextarea).defaultPrevented).toBe(false);
    sendTouch(screen, "touchmove", 300, 240, termTextarea);
    sendTouch(screen, "touchend", 300, 260, termTextarea);
    expect(backs).toBe(1);
  });

  test("preserves tapping interactive controls near the leading edge such as the < Back button", async () => {
    let backs = 0;
    let clicks = 0;
    await mount(() => backs++);

    const backButton = makeChild(screen, "button", { "aria-label": "Back to website" });
    const chevron = makeChild(backButton, "svg");
    backButton.addEventListener("click", () => clicks++);

    expect(sendTouch(screen, "touchstart", 12, 0, chevron).defaultPrevented).toBe(false);
    expect(sendTouch(screen, "touchend", 12, 40, chevron).defaultPrevented).toBe(false);
    backButton.dispatchEvent(new Event("click", { bubbles: true }));
    expect(clicks).toBe(1);
    expect(backs).toBe(0);

    // A regular non-terminal textarea near the left edge is also preserved for tapping.
    expect(sendTouch(screen, "touchstart", 12, 100, makeChild(screen, "textarea")).defaultPrevented).toBe(false);
  });

  test("suppresses settle()->back() when native popstate fires during an active swipe", async () => {
    let backs = 0;
    await mount(() => backs++, { show: () => under as unknown as HTMLElement, hide: NoFrame });

    sendTouch(screen, "touchstart", 4, 0);
    sendTouch(screen, "touchmove", 180, 50);
    expect(screen.style["transform"]).toBe("translateX(176px)");
    expect(under.style["transform"]).not.toBe("");

    // Native WebKit back-swipe commits popstate before touchend arrives.
    doc.defaultView.dispatchEvent(new Event("popstate"));
    expect(screen.style["transform"]).toBe("");
    expect(screen.style["transition"]).toBe("");
    expect(under.style["transform"]).toBe("");

    // Late touchmove and touchend must not re-paint or call back() a second time.
    sendTouch(screen, "touchmove", 260, 70);
    expect(screen.style["transform"]).toBe("");
    expect(sendTouch(screen, "touchend", 260, 80).defaultPrevented).toBe(true);
    expect(backs).toBe(0);
  });

  test("ignores swipes on inactive PushStack layers (leaving or peek)", async () => {
    let backs = 0;
    const layer = new FakeElement("div", doc);
    layer.setAttribute("data-push-layer", "leaving");
    screen.parentElement = layer;
    await mount(() => backs++);

    for (const role of ["leaving", "peek"]) {
      layer.setAttribute("data-push-layer", role);
      expect(sendTouch(screen, "touchstart", 4, 0).defaultPrevented).toBe(false);
      sendTouch(screen, "touchmove", 260, 40);
      sendTouch(screen, "touchend", 260, 60);
      expect(backs).toBe(0);
    }
  });
});
