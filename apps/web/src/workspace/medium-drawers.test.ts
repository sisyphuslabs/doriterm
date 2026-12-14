import { describe, expect, test } from "bun:test";
import { resolveMediumPanels } from "./medium-drawers.ts";

describe("resolveMediumPanels (zero panel overlap in medium tier)", () => {
  test("wide tier docks inspector inline and never shows overlay drawers", () => {
    expect(resolveMediumPanels({ medium: false, sidebarDrawerOpen: false, inspectorOpen: true })).toEqual({
      showSidebarDrawer: false,
      showInspectorDrawer: false,
      showInspectorInline: true,
    });
    expect(resolveMediumPanels({ medium: false, sidebarDrawerOpen: true, inspectorOpen: true })).toEqual({
      showSidebarDrawer: false,
      showInspectorDrawer: false,
      showInspectorInline: true,
    });
  });

  test("medium tier never renders inspector inline so the terminal is never squeezed", () => {
    expect(resolveMediumPanels({ medium: true, sidebarDrawerOpen: false, inspectorOpen: true })).toEqual({
      showSidebarDrawer: false,
      showInspectorDrawer: true,
      showInspectorInline: false,
    });
  });

  test("medium tier enforces strict mutual exclusion when both sidebar drawer and inspector are open", () => {
    const layout = resolveMediumPanels({ medium: true, sidebarDrawerOpen: true, inspectorOpen: true });
    expect(layout.showSidebarDrawer).toBe(true);
    expect(layout.showInspectorDrawer).toBe(false);
    expect(layout.showInspectorInline).toBe(false);
  });

  test("medium tier with both closed leaves only the rail and terminal", () => {
    expect(resolveMediumPanels({ medium: true, sidebarDrawerOpen: false, inspectorOpen: false })).toEqual({
      showSidebarDrawer: false,
      showInspectorDrawer: false,
      showInspectorInline: false,
    });
  });
});
