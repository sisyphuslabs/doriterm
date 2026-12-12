import { PANEL_MODS } from "@doriface/protocol/panels";
import { History } from "lucide-react";
import type { ReactElement } from "react";

/** One element per panel kind, so the tab strip, which compares icons by identity, draws it once (mockup 07's clock). */
const ICONS: ReadonlyMap<string, ReactElement> = new Map([
  [PANEL_MODS.sessions, <History key="sessions" aria-hidden size={14} className="shrink-0 text-muted-foreground" />],
]);

/** The icon of a tab whose first pane is a panel; undefined for a panel kind without its own icon. */
export const panelIcon = (mod: string | null): ReactElement | undefined => (mod === null ? undefined : ICONS.get(mod));
