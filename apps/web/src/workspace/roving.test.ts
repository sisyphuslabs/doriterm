import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { rememberStop, rovingTarget, rowsOf, syncStops } from "./roving.ts";

function findClosest(start: FakeNode, selector: string): FakeNode | null {
  let cursor: FakeNode | null = start;
  while (cursor !== null) {
    if (selector === "section" && cursor.tagName === "SECTION") return cursor;
    if (selector === "section > div" && cursor.tagName === "DIV" && cursor.parentElement?.tagName === "SECTION") {
      return cursor;
    }
    cursor = cursor.parentElement;
  }
  return null;
}

class FakeNode {
  readonly tagName: string;
  readonly attributes = new Map<string, string>();
  readonly children: FakeNode[] = [];
  parentElement: FakeNode | null = null;
  visible = true;
  disabled = false;
  tabIndexWrites = 0;
  toggleWrites = 0;

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
  }

  get firstElementChild(): FakeNode | null {
    return this.children[0] ?? null;
  }

  append(...nodes: FakeNode[]): void {
    for (const node of nodes) {
      node.parentElement = this;
      this.children.push(node);
    }
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  toggleAttribute(name: string, force?: boolean): boolean {
    this.toggleWrites += 1;
    const next = force ?? !this.attributes.has(name);
    if (next) this.attributes.set(name, "");
    else this.attributes.delete(name);
    return next;
  }

  contains(target: unknown): boolean {
    if (target === this) return true;
    return this.children.some((child) => child.contains(target));
  }

  closest(selector: string): FakeNode | null {
    return findClosest(this, selector);
  }

  querySelectorAll(selector: string): FakeNode[] {
    const matches: FakeNode[] = [];
    const targetTag = selector.toUpperCase();
    const visit = (node: FakeNode): void => {
      for (const child of node.children) {
        if (child.tagName === targetTag) matches.push(child);
        visit(child);
      }
    };
    visit(this);
    return matches;
  }

  checkVisibility(): boolean {
    return this.visible;
  }
}

class FakeButton extends FakeNode {
  constructor() {
    super("BUTTON");
  }

  get tabIndex(): number {
    const raw = this.getAttribute("tabindex");
    return raw === null ? 0 : Number(raw);
  }

  set tabIndex(value: number) {
    this.tabIndexWrites += 1;
    this.setAttribute("tabindex", String(value));
  }
}

function resetCounts(root: FakeNode): void {
  for (const node of [root, ...root.querySelectorAll("button")]) {
    node.tabIndexWrites = 0;
    node.toggleWrites = 0;
  }
}

describe("roving", () => {
  beforeEach(() => {
    Object.assign(globalThis, { HTMLButtonElement: FakeButton });
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, "HTMLButtonElement");
  });

  test("syncStops writes initial stop/tabIndex once and skips unchanged rows and actions on repeat calls", () => {
    const root = new FakeNode("div");
    const section = new FakeNode("section");

    const row1 = new FakeButton();
    const wrapper1 = new FakeNode("div");
    const action1 = new FakeButton();
    action1.setAttribute("tabindex", "-1");
    wrapper1.append(row1, action1);

    const row2 = new FakeButton();
    row2.setAttribute("aria-current", "true");
    const row3 = new FakeButton();

    section.append(wrapper1, row2, row3);
    root.append(section);

    syncStops(root as unknown as Element);

    expect(row1.tabIndex).toBe(-1);
    expect(row2.tabIndex).toBe(0);
    expect(row2.hasAttribute("data-roving-stop")).toBe(true);
    expect(row3.tabIndex).toBe(-1);
    expect(action1.tabIndex).toBe(-1);
    expect(action1.tabIndexWrites).toBe(0);

    resetCounts(root);
    syncStops(root as unknown as Element);
    syncStops(root as unknown as Element);

    for (const button of [row1, action1, row2, row3]) {
      expect(button.tabIndexWrites).toBe(0);
      expect(button.toggleWrites).toBe(0);
    }
  });

  test("rememberStop updates only affected rows and skips redundant writes when repeated", () => {
    const root = new FakeNode("div");
    const section = new FakeNode("section");
    const row1 = new FakeButton();
    const row2 = new FakeButton();
    section.append(row1, row2);
    root.append(section);

    syncStops(root as unknown as Element);
    expect(row1.tabIndex).toBe(0);
    expect(row2.tabIndex).toBe(-1);

    resetCounts(root);
    rememberStop(row1 as unknown as EventTarget);
    expect(row1.tabIndexWrites).toBe(0);
    expect(row1.toggleWrites).toBe(0);
    expect(row2.tabIndexWrites).toBe(0);
    expect(row2.toggleWrites).toBe(0);

    rememberStop(row2 as unknown as EventTarget);
    expect(row1.tabIndex).toBe(-1);
    expect(row1.hasAttribute("data-roving-stop")).toBe(false);
    expect(row2.tabIndex).toBe(0);
    expect(row2.hasAttribute("data-roving-stop")).toBe(true);
  });

  test("rovingTarget navigates rows, machine-row wrappers, and reachable actions", () => {
    const root = new FakeNode("div");
    const section = new FakeNode("section");

    const machineWrapper = new FakeNode("div");
    machineWrapper.setAttribute("data-machine-row", "");
    const machineInner = new FakeNode("div");
    const mRow = new FakeButton();
    const hiddenAction = new FakeButton();
    hiddenAction.visible = false;
    const disabledAction = new FakeButton();
    disabledAction.disabled = true;
    const openAction = new FakeButton();
    const moreAction = new FakeButton();
    machineInner.append(mRow, hiddenAction, disabledAction, openAction, moreAction);
    machineWrapper.append(machineInner);

    const row2 = new FakeButton();
    const row3 = new FakeButton();
    section.append(machineWrapper, row2, row3);
    root.append(section);

    expect(rowsOf(section as unknown as Element)).toEqual([
      mRow as unknown as HTMLButtonElement,
      row2 as unknown as HTMLButtonElement,
      row3 as unknown as HTMLButtonElement,
    ]);

    const r = root as unknown as Element;
    expect(rovingTarget(r, mRow as unknown as EventTarget, "ArrowDown")).toBe(row2 as unknown as HTMLButtonElement);
    expect(rovingTarget(r, row2 as unknown as EventTarget, "ArrowUp")).toBe(mRow as unknown as HTMLButtonElement);
    expect(rovingTarget(r, row2 as unknown as EventTarget, "End")).toBe(row3 as unknown as HTMLButtonElement);
    expect(rovingTarget(r, row3 as unknown as EventTarget, "Home")).toBe(mRow as unknown as HTMLButtonElement);
    expect(rovingTarget(r, mRow as unknown as EventTarget, "ArrowRight")).toBe(
      openAction as unknown as HTMLButtonElement,
    );
    expect(rovingTarget(r, openAction as unknown as EventTarget, "ArrowRight")).toBe(
      moreAction as unknown as HTMLButtonElement,
    );
    expect(rovingTarget(r, openAction as unknown as EventTarget, "ArrowLeft")).toBe(
      mRow as unknown as HTMLButtonElement,
    );
  });
});
