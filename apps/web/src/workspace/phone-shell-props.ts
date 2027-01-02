import type { Waiting } from "@doriface/ui";
import type { HcConnection } from "@doriface/client";
import type { ReactNode } from "react";
import type { Session } from "./model.ts";
import type { ListedSpace } from "../layout/listed-space.ts";
import type { PanelActions } from "./pane-kinds.tsx";
import type { PanelPlace, PhoneSection } from "../layout/phone-route.ts";
import type { SpaceTab } from "./space-segment-memory.ts";
import type { MachineIds } from "../roster/tab-keys.ts";
import type { SessionVerb } from "./use-app-actions.ts";
import type { Layout } from "./tab-layout.ts";

/** What the phone's shell is drawn from: the route's place, the sessions, and every navigation it hands back. */
export interface PhoneShellProps {
  readonly connection: HcConnection;
  readonly terminals: readonly Session[];
  /** The machines as now named, so the first-run guide finds its terminal after a rename (#1198). */
  readonly ids: MachineIds;
  readonly open: string | null;
  /**
   * The space whose screen shows under the open terminal, or on its own when none is open; "loading" while the space the
   * address names is not read yet; null for the list.
   */
  readonly space: ListedSpace | "loading" | null;
  /** Whether the space screen in view was reached by a push, the only arrival a pushed screen slides in for. */
  readonly pushed: boolean;
  /** Whether the open terminal was reached by a push: its screen slides in as the space screen's does. */
  readonly terminalPushed: boolean;
  /** The list the phone shows, its bottom tab bar's current tab; a space screen's Back goes to it. */
  readonly section: PhoneSection;
  readonly onSection: (section: PhoneSection) => void;
  /** The terminals of the tab that shows the open one, in its panes' order; one when that tab is not split. */
  readonly panes: readonly string[];
  /** The open terminal's tab as the strip reads it (its name, else its number); null when it is in no tab. */
  readonly tabTitle: string | null;
  readonly onOpen: (address: string) => void;
  readonly onBack: () => void;
  /** Leaves the open terminal for the screen it came from, past the switch sheet when it is open (#1478). */
  readonly onLeave: () => void;
  /** Where the open terminal's Back goes when that is a space (its name); null when it goes to the agents list. */
  readonly backTo: string | null;
  /** The space screen's Back, to the list. */
  readonly onSpaceBack: () => void;
  readonly onNew: () => void;
  /** What New tab waits for (the line to its machine): its + stays in place and a press says why. */
  readonly newWaiting: Waiting | null;
  /** Starts a new tab in the space with this key and opens it. */
  readonly onNewInSpace: (key: string) => void;
  /** Closes the tab that shows this terminal, as the desktop strip's close does. */
  readonly onCloseTab: (address: string) => void;
  /** Whether the switch sheet is open over the open terminal, and its opening and closing (the route holds it). */
  readonly sheet: boolean;
  readonly onSheet: (open: boolean) => void;
  readonly onPalette: () => void;
  readonly onSession: SessionVerb;
  /** The space's Files folder in view (`/` for its own folder), and the file pushed over it; null when not open. */
  readonly folder: string | null;
  readonly file: string | null;
  readonly onFolder: (folder: string) => void;
  readonly onFile: (path: string) => void;
  /** Whether the space's Changes screen is open over it (design screen 10). */
  readonly changes: boolean;
  /** The space's Changes view (the inspector tab's phone screen); null while the space or its state is not known. */
  readonly changesView: ReactNode | null;
  /** The space's views (Terminals, Files, Changes), switched under its nav bar. */
  readonly onSpaceTab: (tab: SpaceTab) => void;
  /** Starts a new terminal in a pane under the open one. */
  readonly onSplit: (address: string) => void;
  /** The pane that shows no terminal open over the space; null when none is open. */
  readonly panel: PanelPlace | null;
  /** The layout the phone's panes (one opened from a tab map, Devices, Sessions) are drawn from, and their actions. */
  readonly layout: Layout;
  readonly panelActions: PanelActions;
  /** Opens a pane that shows no terminal from the space's tab map, by its tab's key and its id. */
  readonly onOpenPanel: (tab: string, pane: string) => void;
  /** The file last opened in the space's Files on any device; null when none is recorded. */
  readonly recent: string | null;
}
