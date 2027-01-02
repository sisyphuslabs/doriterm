import type { JsonObject } from "@doriface/protocol";
import type { EntrySpot, Node } from "@doriface/protocol/layout";

export interface LayoutPane {
  readonly id: string;
  /** The terminal's address as this core names it (`build-box/t3`), or null for a herdr-app panel. */
  readonly address: string | null;
  readonly mod: string | null;
  /** The panel's own state (`content.props`); null for a terminal. */
  readonly props: JsonObject | null;
  /** The id its view is mounted under, when that is not `id` (see `keepMounts`). */
  readonly mount?: string;
}

export interface LayoutTab {
  readonly key: string;
  readonly id: string;
  readonly space: string;
  /** The space it belongs to across machines (`spaceKey`); a tab of no document is a space of its own. */
  readonly spaceKey: string;
  readonly machine: string | null;
  readonly name: string;
  readonly root: Node;
  /** Pinned in front of its space's other tabs (#1561). */
  readonly pinned: boolean;
  readonly panes: readonly LayoutPane[];
  readonly readOnly: string | null;
  /** Not in any document (the first live terminal shown alone, or a loose tab); written once it is split. */
  readonly transient: boolean;
  /** The key its panel is mounted under, when that is not `key` (see `keepMounts`). */
  readonly mount?: string;
  /** Its place among the tabs sharing its id in the layout document (#5388). */
  readonly spot?: EntrySpot;
}

export const TRANSIENT = "transient";

/** Whether two panels show the same thing: the same file or folder on the same machine, the same page, or the panel itself. */
export const samePanelTarget = (a: JsonObject | null, b: JsonObject | undefined): boolean =>
  ["path", "folder", "on", "url", "via", "core"].every((key) => (a?.[key] ?? null) === (b?.[key] ?? null));
