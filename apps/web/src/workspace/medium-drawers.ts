/**
 * Pure panel-placement rules for wide (>=1024 px) vs medium (600-1023 px) viewports.
 *
 * In the medium tier (iPad portrait 820 px, iPad Split View 678 px), both the left Workspace sidebar
 * and the right Inspector render as mutually exclusive overlay drawers so they never collide or
 * squeeze the terminal into a narrow sliver.
 */
export interface MediumPanelInput {
  readonly medium: boolean;
  readonly sidebarDrawerOpen: boolean;
  readonly inspectorOpen: boolean;
}

export interface MediumPanelLayout {
  readonly showSidebarDrawer: boolean;
  readonly showInspectorDrawer: boolean;
  readonly showInspectorInline: boolean;
}

export function resolveMediumPanels({ medium, sidebarDrawerOpen, inspectorOpen }: MediumPanelInput): MediumPanelLayout {
  if (!medium) {
    return {
      showSidebarDrawer: false,
      showInspectorDrawer: false,
      showInspectorInline: inspectorOpen,
    };
  }
  return {
    showSidebarDrawer: sidebarDrawerOpen,
    showInspectorDrawer: inspectorOpen && !sidebarDrawerOpen,
    showInspectorInline: false,
  };
}
