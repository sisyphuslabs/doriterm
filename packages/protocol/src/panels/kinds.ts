import { DEVICES_MOD } from "../layout/tree.ts";

/** Every kind of panel the expanded workspace draws (#3130). A kind is a concept; its mod names are below. */
export const PANEL_KINDS = ["files", "changes", "browser", "viewer", "devices", "palette", "sessions"] as const;
export type PanelKind = (typeof PANEL_KINDS)[number];

/**
 * Where a kind is drawn: `pane`, a block of the layout document; `inspector`, a tab of a space's inspector column;
 * `overlay`, transient and per device, never written to a document (the palette).
 */
export type PanelHost = "pane" | "inspector" | "overlay";

export const PANEL_HOSTS: Readonly<Record<PanelKind, readonly PanelHost[]>> = {
  files: ["inspector", "pane"],
  changes: ["inspector", "pane"],
  browser: ["pane"],
  viewer: ["pane"],
  devices: ["pane"],
  palette: ["overlay"],
  sessions: ["pane"],
};

export type ViewerAs = "text" | "image" | "pdf";

/** The layout-document mod of each kind that is drawn as a pane. Shipped names never change (docs/design/panels.md). */
export const PANEL_MODS = {
  files: "doriterm.files",
  changes: "doriterm.changes",
  browser: "doriterm.browser",
  viewer: { text: "doriterm.file", image: "doriterm.image", pdf: "doriterm.pdf" },
  devices: DEVICES_MOD,
  sessions: "doriterm.sessions",
} as const satisfies Partial<Record<PanelKind, string | Readonly<Record<ViewerAs, string>>>>;

const KIND_OF_MOD: ReadonlyMap<string, PanelKind> = new Map<string, PanelKind>([
  [PANEL_MODS.files, "files"],
  [PANEL_MODS.changes, "changes"],
  [PANEL_MODS.browser, "browser"],
  [PANEL_MODS.viewer.text, "viewer"],
  [PANEL_MODS.viewer.image, "viewer"],
  [PANEL_MODS.viewer.pdf, "viewer"],
  [PANEL_MODS.devices, "devices"],
  [PANEL_MODS.sessions, "sessions"],
]);

/** The kind a layout block's mod draws, or null for a mod that is no Doriterm panel this contract knows. */
export function panelKindOfMod(mod: string): PanelKind | null {
  return KIND_OF_MOD.get(mod) ?? null;
}

/** Which viewer a viewer mod is, or null for any other mod. */
export function viewerAsOfMod(mod: string): ViewerAs | null {
  const viewers = PANEL_MODS.viewer;
  return mod === viewers.text ? "text" : mod === viewers.image ? "image" : mod === viewers.pdf ? "pdf" : null;
}
