import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { type PeekBack, type PhoneScreen, PushStack, usePeekBack } from "./push-stack.tsx";

function NoFrame() {}
const noop = (): void => {};
const camel = (s: string): string => s.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

class FakeKeyframeEffect {
  readonly target: FakeEl;
  constructor(target: FakeEl) {
    this.target = target;
  }
  getComputedTiming = () => ({ endTime: 300 });
}

class FakeCSSTransition {
  finished: Promise<void>;
  effect: FakeKeyframeEffect;
  transitionProperty: string | undefined;
  finishedCalled = false;
  private done: () => void = noop;
  constructor(target: FakeEl, prop?: string) {
    this.transitionProperty = prop;
    this.effect = new FakeKeyframeEffect(target);
    this.finished = new Promise<void>((r) => void (this.done = r));
  }
  cancel = (): void => this.done();
  finish = (): void => {
    this.finishedCalled = true;
    this.done();
  };
}

class FakeEl {
  readonly nodeType = 1;
  readonly nodeName: string;
  readonly tagName: string;
  readonly namespaceURI = "http://www.w3.org/1999/xhtml";
  readonly children: FakeEl[] = [];
  readonly dataset: Record<string, string | undefined> = {};
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, string> = {};
  readonly animations: FakeCSSTransition[] = [];
  readonly ownerDocument: FakeDoc;
  readonly classList = { contains: (n: string) => (this.attributes.get("class") ?? "").split(/\s+/).includes(n) };
  parentElement: FakeEl | null = null;
  computedTransform = "none";
  computedOpacity = "1";
  blurCount = 0;
  addEventListener = noop;
  removeEventListener = noop;
  constructor(tag: string, doc: FakeDoc) {
    this.tagName = tag.toUpperCase();
    this.nodeName = this.tagName;
    this.ownerDocument = doc;
  }
  label = (): string => this.dataset["pushLayer"] ?? (this.dataset["shade"] !== undefined ? "shade" : "el");
  setAttribute = (k: string, v: string): void => {
    this.attributes.set(k, v);
    if (k.startsWith("data-")) this.dataset[camel(k)] = v;
  };
  removeAttribute = (k: string): void => void this.attributes.delete(k);
  hasAttribute = (k: string): boolean => (k === "data-ready" && this.tagName === "HTML") || this.attributes.has(k);
  appendChild = (c: FakeEl): FakeEl => this.insertBefore(c, null);
  insertBefore(c: FakeEl, ref: FakeEl | null): FakeEl {
    c.parentElement = this;
    const i = ref === null ? -1 : this.children.indexOf(ref);
    this.children.splice(i === -1 ? this.children.length : i, 0, c);
    return c;
  }
  removeChild(c: FakeEl): FakeEl {
    const i = this.children.indexOf(c);
    if (i !== -1) this.children.splice(i, 1);
    c.parentElement = null;
    return c;
  }
  append = (...nodes: FakeEl[]): void => {
    this.ownerDocument.ops.push(`append:${nodes.map((n) => n.label()).join(",")}`);
    for (const n of nodes) this.appendChild(n);
  };
  remove = (): void => {
    this.ownerDocument.ops.push("remove");
    this.parentElement?.removeChild(this);
  };
  contains = (t: unknown): boolean => t === this || this.children.some((c) => c.contains(t));
  querySelector = (s: string): FakeEl | null => this.querySelectorAll(s)[0] ?? null;
  querySelectorAll(s: string): FakeEl[] {
    if (s === ":scope > [data-shade]") return this.children.filter((c) => c.dataset["shade"] !== undefined);
    if (s !== ":scope > .motion-push, :scope > * > .motion-push") return [];
    return this.children.flatMap((c) => [
      ...(c.classList.contains("motion-push") ? [c] : []),
      ...c.children.filter((g) => g.classList.contains("motion-push")),
    ]);
  }
  blur = (): void => {
    this.ownerDocument.ops.push("blur");
    this.blurCount += 1;
    if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body;
  };
  animate(): FakeCSSTransition {
    this.ownerDocument.ops.push(`animate:${this.label()}`);
    const a = new FakeCSSTransition(this);
    this.animations.push(a);
    return a;
  }
  getAnimations(opts?: { subtree?: boolean }): FakeCSSTransition[] {
    if (opts?.subtree) this.ownerDocument.subtreeCalls += 1;
    this.ownerDocument.ops.push(`getAnimations:${this.label()}:subtree=${Boolean(opts?.subtree)}`);
    return [...this.animations];
  }
}

class FakeDoc {
  readonly ops: string[] = [];
  subtreeCalls = 0;
  readonly defaultView = { HTMLIFrameElement: NoFrame, document: this as unknown as FakeDoc };
  readonly documentElement = new FakeEl("HTML", this);
  readonly body = new FakeEl("BODY", this);
  activeElement: FakeEl | null = this.body;
  addEventListener = noop;
  removeEventListener = noop;
  createElement = (tag: string): FakeEl => new FakeEl(tag, this);
}

const layer = (c: FakeEl, role: string): FakeEl | undefined =>
  c.children[0]?.children.find((el) => el.dataset["pushLayer"] === role);
const shadeOf = (el?: FakeEl): FakeEl | undefined => el?.children.find((c) => c.dataset["shade"] !== undefined);
const settle = async (...anims: (FakeCSSTransition | undefined)[]): Promise<void> => {
  await act(async () => {
    for (const a of anims) a?.cancel();
    await Promise.resolve();
    await Promise.resolve();
  });
};

const SHIMS = {
  IS_REACT_ACT_ENVIRONMENT: true,
  HTMLElement: FakeEl,
  Element: FakeEl,
  Node: FakeEl,
  CSSTransition: FakeCSSTransition,
  KeyframeEffect: FakeKeyframeEffect,
  DOMMatrixReadOnly: class {
    readonly m41: number;
    constructor(t: string) {
      this.m41 = Number(/translateX\(([-\d.]+)px\)/.exec(t)?.[1] ?? 0);
    }
  },
  matchMedia: (q: string) => ({ matches: q.includes("coarse") }),
};
const ENV_KEYS = [...Object.keys(SHIMS), "document", "window", "getComputedStyle"] as const;
const LIST: PhoneScreen = { key: "list", pushed: false, back: null, node: null };
const screenOf = (key: string, back: PhoneScreen, wrap?: (n: ReactNode) => ReactNode): PhoneScreen => ({
  key,
  pushed: true,
  back,
  node: (wrap ?? ((n) => n))(
    <div className="h-dvh overflow-x-clip">
      <div className="motion-push" />
    </div>,
  ),
});

describe("PushStack", () => {
  let doc: FakeDoc;
  let container: FakeEl;
  let root: Root;
  const render = async (s: PhoneScreen): Promise<void> =>
    void (await act(async () => root.render(<PushStack screen={s} />)));

  beforeEach(() => {
    doc = new FakeDoc();
    container = new FakeEl("DIV", doc);
    Object.assign(globalThis, SHIMS, {
      document: doc,
      window: doc.defaultView,
      getComputedStyle: (el: FakeEl) => (
        doc.ops.push(`getComputedStyle:${el.label()}`),
        { transform: el.computedTransform, opacity: el.computedOpacity }
      ),
    });
    root = createRoot(container as unknown as Element);
  });

  afterEach(async () => {
    try {
      await act(async () => root.unmount());
    } finally {
      for (const key of ENV_KEYS) Reflect.deleteProperty(globalThis, key);
    }
  });

  test("push and settled pop track layer/shade animations directly with zero getAnimations calls", async () => {
    await render(LIST);
    doc.ops.splice(0);
    await render(screenOf("space", LIST));
    expect(doc.subtreeCalls).toBe(0);
    expect(doc.ops.filter((op) => op.startsWith("getAnimations"))).toEqual([]);
    const under = layer(container, "under");
    await settle(under?.animations[0], shadeOf(under)?.animations[0]);
    expect(layer(container, "under")).toBeUndefined();
    doc.ops.splice(0);
    await render(LIST);
    expect(doc.ops.filter((op) => op.startsWith("getAnimations"))).toEqual([]);
    await settle(layer(container, "leaving")?.animations[0]);
    expect(layer(container, "leaving")).toBeUndefined();
  });

  test("pop during an arrival batches all reads before blur and DOM writes, and never uses subtree getAnimations", async () => {
    await render(LIST);
    await render(screenOf("space", LIST));
    const under = layer(container, "under");
    const motionEl = layer(container, "current")?.children[0]?.children[0];
    const shadeEl = shadeOf(under);
    if (!under || !motionEl || !shadeEl) throw new Error("expected layers");
    under.computedTransform = "translateX(-60px)";
    shadeEl.computedOpacity = "0.08";
    motionEl.computedTransform = "translateX(140px)";
    const arrival = new FakeCSSTransition(motionEl, "transform");
    motionEl.animations.push(arrival);
    doc.activeElement = motionEl;
    doc.ops.splice(0);
    await render(LIST);
    expect(doc.subtreeCalls).toBe(0);
    const firstWriteIdx = doc.ops.findIndex(
      (op) => op.startsWith("blur") || op.startsWith("animate") || op.startsWith("append") || op === "remove",
    );
    const lastReadIdx = Math.max(
      doc.ops.findLastIndex((op) => op.startsWith("getComputedStyle")),
      doc.ops.findLastIndex((op) => op.startsWith("getAnimations")),
    );
    expect(firstWriteIdx).toBeGreaterThan(lastReadIdx);
    expect(motionEl.blurCount).toBe(1);
    expect(arrival.finishedCalled).toBe(true);
    await settle(layer(container, "leaving")?.animations[0]);
    expect(layer(container, "leaving")).toBeUndefined();
  });

  test("swipe waits on edge-swipe animation on .motion-push without subtree query before unmounting", async () => {
    let peekHandle: PeekBack | null = null;
    function CapturePeek({ children }: { readonly children: ReactNode }) {
      peekHandle = usePeekBack();
      return <>{children}</>;
    }
    await render(screenOf("term", LIST, (n) => <CapturePeek>{n}</CapturePeek>));
    const termScreen = layer(container, "current")?.children[0]?.children[0];
    if (!termScreen || !peekHandle) throw new Error("expected terminal screen and peek handle");
    act(() => void peekHandle?.show());
    const swipeAnim = termScreen.animate();
    await render(LIST);
    expect(doc.subtreeCalls).toBe(0);
    expect(layer(container, "leaving")).toBeDefined();
    await settle(swipeAnim);
    expect(layer(container, "leaving")).toBeUndefined();
  });
});
