import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { isUsable, useOverlayFocus } from "./use-overlay-focus.ts";

function NoFrame() {}
function noop() {}

function findClosest(start: FakeDomElement, selector: string): FakeDomElement | null {
  let cursor: FakeDomElement | null = start;
  while (cursor !== null) {
    if (selector === '[aria-hidden="true"], [inert]' && cursor.matches(selector)) return cursor;
    if (selector === "[data-terminal]" && cursor.hasAttribute("data-terminal")) return cursor;
    if (selector === '[data-focused="true"]' && cursor.getAttribute("data-focused") === "true") return cursor;
    cursor = cursor.parentElement;
  }
  return null;
}

class FakeDomElement {
  readonly tagName: string;
  private readonly doc: FakeDoc;
  isConnected = true;
  disabled = false;
  tabIndex = 0;
  visible = true;
  visibilityChecks = 0;
  parentElement: FakeDomElement | null = null;
  readonly attributes = new Map<string, string>();
  readonly children: FakeDomElement[] = [];
  readonly listeners = new Map<string, ((event: object) => void)[]>();

  constructor(tagName: string, doc: FakeDoc) {
    this.tagName = tagName;
    this.doc = doc;
  }
  append(...nodes: FakeDomElement[]): void {
    for (const node of nodes) {
      node.parentElement = this;
      this.children.push(node);
    }
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  matches(selector: string): boolean {
    if (selector === ":disabled") return this.disabled;
    if (selector === '[aria-hidden="true"], [inert]') {
      return this.getAttribute("aria-hidden") === "true" || this.hasAttribute("inert");
    }
    if (selector === '[role="combobox"]') return this.getAttribute("role") === "combobox";
    if (selector === '[data-focused="true"] [data-terminal] textarea') {
      return (
        this.tagName === "TEXTAREA" &&
        this.closest("[data-terminal]") !== null &&
        this.closest('[data-focused="true"]') !== null
      );
    }
    return (
      selector === "[data-terminal] textarea" && this.tagName === "TEXTAREA" && this.closest("[data-terminal]") !== null
    );
  }
  closest(selector: string): FakeDomElement | null {
    return findClosest(this, selector);
  }
  contains(node: unknown): boolean {
    return node === this || this.children.some((child) => child.contains(node));
  }
  querySelector(selector: string): FakeDomElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  querySelectorAll(selector: string): FakeDomElement[] {
    const out: FakeDomElement[] = [];
    const visit = (node: FakeDomElement): void => {
      for (const child of node.children) {
        if (
          selector.includes("a[href]")
            ? child.tagName === "BUTTON" || child.tagName === "INPUT"
            : child.matches(selector)
        )
          out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }
  checkVisibility(): boolean {
    this.visibilityChecks += 1;
    return this.visible;
  }
  focus(): void {
    this.doc.activeElement = this;
  }
  addEventListener(type: string, listener: (event: object) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  removeEventListener(type: string, listener: (event: object) => void): void {
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter((each) => each !== listener),
    );
  }
  dispatch(type: string, event: object): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

class FakeDoc {
  body: FakeDomElement;
  activeElement: FakeDomElement | null;
  queryAllCalls: string[] = [];
  constructor() {
    this.body = new FakeDomElement("BODY", this);
    this.activeElement = this.body;
  }
  querySelector(selector: string): FakeDomElement | null {
    return this.body.querySelector(selector);
  }
  querySelectorAll(selector: string): FakeDomElement[] {
    this.queryAllCalls.push(selector);
    return this.body.querySelectorAll(selector);
  }
  addEventListener(): void {}
  removeEventListener(): void {}
}

describe("use-overlay-focus", () => {
  let doc: FakeDoc;
  let view: { readonly HTMLIFrameElement: () => void; readonly document: FakeDoc };
  let root: Root;

  const makeContainer = (v: typeof view) =>
    ({
      nodeType: 1,
      nodeName: "DIV",
      tagName: "DIV",
      namespaceURI: "http://www.w3.org/1999/xhtml",
      addEventListener: noop,
      removeEventListener: noop,
      ownerDocument: { addEventListener: noop, removeEventListener: noop, defaultView: v },
    }) as unknown as Element;

  beforeEach(() => {
    doc = new FakeDoc();
    view = { HTMLIFrameElement: NoFrame, document: doc };
    Object.assign(globalThis, {
      IS_REACT_ACT_ENVIRONMENT: true,
      HTMLElement: FakeDomElement,
      Element: FakeDomElement,
      Node: FakeDomElement,
      document: doc,
      window: view,
    });
    root = createRoot(makeContainer(view));
  });

  afterEach(async () => {
    try {
      await act(async () => root.unmount());
    } finally {
      for (const key of ["IS_REACT_ACT_ENVIRONMENT", "HTMLElement", "Element", "Node", "document", "window"])
        Reflect.deleteProperty(globalThis, key);
    }
  });

  test("isUsable rejects disconnected, body, disabled, aria-hidden, and inert elements before checkVisibility", () => {
    const disconnected = new FakeDomElement("BUTTON", doc);
    disconnected.isConnected = false;
    expect(isUsable(disconnected as unknown as Element)).toBe(false);
    expect(disconnected.visibilityChecks).toBe(0);
    expect(isUsable(doc.body as unknown as Element)).toBe(false);
    expect(doc.body.visibilityChecks).toBe(0);

    const disabled = new FakeDomElement("BUTTON", doc);
    disabled.disabled = true;
    doc.body.append(disabled);
    expect(isUsable(disabled as unknown as Element)).toBe(false);
    expect(disabled.visibilityChecks).toBe(0);

    for (const [attr, val] of [
      ["aria-hidden", "true"],
      ["inert", ""],
    ] as const) {
      const wrap = new FakeDomElement("DIV", doc);
      wrap.setAttribute(attr, val);
      const inner = new FakeDomElement("TEXTAREA", doc);
      wrap.append(inner);
      doc.body.append(wrap);
      expect(isUsable(inner as unknown as Element)).toBe(false);
      expect(inner.visibilityChecks).toBe(0);
    }

    const ok = new FakeDomElement("BUTTON", doc);
    doc.body.append(ok);
    expect(isUsable(ok as unknown as Element)).toBe(true);
    expect(ok.visibilityChecks).toBe(1);
  });

  test("useOverlayFocus restores focus lazily without querying all terminals when focused terminal is usable, and skips inert terminals", async () => {
    const opener = new FakeDomElement("BUTTON", doc);
    const pane = new FakeDomElement("DIV", doc);
    pane.setAttribute("data-focused", "true");
    const terminal = new FakeDomElement("DIV", doc);
    terminal.setAttribute("data-terminal", "t1");
    const focusedInput = new FakeDomElement("TEXTAREA", doc);
    terminal.append(focusedInput);
    pane.append(terminal);
    const overlay = new FakeDomElement("DIV", doc);
    const input = new FakeDomElement("INPUT", doc);
    input.setAttribute("role", "combobox");
    const extraBtn = new FakeDomElement("BUTTON", doc);
    extraBtn.tabIndex = -1;
    overlay.append(input, extraBtn);
    doc.body.append(opener, pane, overlay);
    doc.activeElement = opener;

    function Overlay({ open }: { readonly open: boolean }) {
      const ref = useRef<HTMLElement | null>(open ? (overlay as unknown as HTMLElement) : null);
      ref.current = open ? (overlay as unknown as HTMLElement) : null;
      useOverlayFocus(ref, '[role="combobox"]');
      return null;
    }

    await act(async () => root.render(<Overlay open />));
    expect(doc.activeElement).toBe(input);
    overlay.dispatch("keydown", { key: "Tab", shiftKey: false, preventDefault: noop });
    expect(extraBtn.visibilityChecks).toBe(0);

    doc.activeElement = doc.body;
    doc.queryAllCalls = [];
    await act(async () => root.unmount());
    expect(doc.activeElement).toBe(focusedInput);
    expect(doc.queryAllCalls).toEqual([]);

    pane.setAttribute("inert", "");
    doc.activeElement = opener;
    root = createRoot(makeContainer(view));
    await act(async () => root.render(<Overlay open />));
    focusedInput.visibilityChecks = 0;
    doc.activeElement = doc.body;
    await act(async () => root.unmount());
    expect(focusedInput.visibilityChecks).toBe(0);
    expect(doc.activeElement).toBe(opener);
  });
});
