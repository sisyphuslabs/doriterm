import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { rememberStop, rovingTarget, rowsOf, syncStops } from "./roving.ts";

describe("roving", () => {
  let writes: MutationObserver;

  beforeAll(() => {
    GlobalRegistrator.register();
    writes = new MutationObserver(() => {});
  });

  afterEach(() => {
    writes.disconnect();
    document.body.replaceChildren();
  });

  afterAll(async () => {
    await GlobalRegistrator.unregister();
  });

  function observe(root: Element): void {
    writes.observe(root, { attributes: true, subtree: true, attributeFilter: ["tabindex", "data-roving-stop"] });
  }

  test("syncStops writes initial stop/tabIndex once and skips unchanged rows and actions on repeat calls", () => {
    const root = document.createElement("div");
    const section = document.createElement("section");

    const row1 = document.createElement("button");
    const wrapper1 = document.createElement("div");
    const action1 = document.createElement("button");
    action1.setAttribute("tabindex", "-1");
    wrapper1.append(row1, action1);

    const row2 = document.createElement("button");
    row2.setAttribute("aria-current", "true");
    const row3 = document.createElement("button");

    section.append(wrapper1, row2, row3);
    root.append(section);
    document.body.append(root);

    observe(root);
    syncStops(root);

    expect(row1.tabIndex).toBe(-1);
    expect(row2.tabIndex).toBe(0);
    expect(row2.hasAttribute("data-roving-stop")).toBe(true);
    expect(row3.tabIndex).toBe(-1);
    expect(action1.tabIndex).toBe(-1);
    const initial = writes.takeRecords();
    expect(initial).toHaveLength(4);
    expect(initial.some((change) => change.target === action1)).toBe(false);

    syncStops(root);
    syncStops(root);

    expect(writes.takeRecords()).toHaveLength(0);
  });

  test("rememberStop updates only affected rows and skips redundant writes when repeated", () => {
    const root = document.createElement("div");
    const section = document.createElement("section");
    const row1 = document.createElement("button");
    const row2 = document.createElement("button");
    section.append(row1, row2);
    root.append(section);
    document.body.append(root);

    syncStops(root);
    expect(row1.tabIndex).toBe(0);
    expect(row2.tabIndex).toBe(-1);

    observe(root);
    rememberStop(row1);
    expect(writes.takeRecords()).toHaveLength(0);

    rememberStop(row2);
    expect(writes.takeRecords()).toHaveLength(4);
    expect(row1.tabIndex).toBe(-1);
    expect(row1.hasAttribute("data-roving-stop")).toBe(false);
    expect(row2.tabIndex).toBe(0);
    expect(row2.hasAttribute("data-roving-stop")).toBe(true);
  });

  test("rovingTarget navigates rows, machine-row wrappers, and reachable actions", () => {
    const root = document.createElement("div");
    const section = document.createElement("section");

    const machineWrapper = document.createElement("div");
    machineWrapper.setAttribute("data-machine-row", "");
    const machineInner = document.createElement("div");
    const mRow = document.createElement("button");
    const hiddenAction = document.createElement("button");
    hiddenAction.style.display = "none";
    const disabledAction = document.createElement("button");
    disabledAction.disabled = true;
    const openAction = document.createElement("button");
    const moreAction = document.createElement("button");
    machineInner.append(mRow, hiddenAction, disabledAction, openAction, moreAction);
    machineWrapper.append(machineInner);

    const row2 = document.createElement("button");
    const row3 = document.createElement("button");
    section.append(machineWrapper, row2, row3);
    root.append(section);
    document.body.append(root);

    expect(rowsOf(section)).toEqual([mRow, row2, row3]);

    expect(rovingTarget(root, mRow, "ArrowDown")).toBe(row2);
    expect(rovingTarget(root, row2, "ArrowUp")).toBe(mRow);
    expect(rovingTarget(root, row2, "End")).toBe(row3);
    expect(rovingTarget(root, row3, "Home")).toBe(mRow);
    expect(rovingTarget(root, mRow, "ArrowRight")).toBe(openAction);
    expect(rovingTarget(root, openAction, "ArrowRight")).toBe(moreAction);
    expect(rovingTarget(root, openAction, "ArrowLeft")).toBe(mRow);
  });
});
