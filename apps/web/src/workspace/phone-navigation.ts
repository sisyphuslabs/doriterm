import type { PanelPlace, PhoneSection } from "../layout/phone-route.ts";
import type { SpaceTab } from "./space-segment-memory.ts";
import type { Showing } from "./showing.ts";

/** The phone's navigation: what it shows, from the route, and the moves between its screens. */
export interface PhoneNavigation {
  /** The open terminal's address; null on a desktop, or with none open. */
  readonly open: string | null;
  /** The key of the space whose screen the phone shows (under an open terminal too); null on the list or a desktop. */
  readonly space: string | null;
  /** The section the phone shows, its bottom tab bar's current tab. */
  readonly section: PhoneSection;
  /** Shows a section's list: the bottom tab bar's tabs. */
  readonly showSection: (section: PhoneSection) => void;
  /** Opens a terminal full screen: from a list or a space screen it is one entry more, a switch replaces the
   * entry. `how` comes with a started terminal; without it the person opened this one.
   */
  readonly show: (address: string, how?: Showing) => void;
  /** Opens a space's screen, one entry over the list. */
  readonly showSpace: (key: string) => void;
  /** The Files folder shown over the space screen (`/` for the space's own folder); null when Files is not open. */
  readonly folder: string | null;
  /** The file shown over Files, from the space's folder; null when none is open. */
  readonly file: string | null;
  /** Whether the space's Changes screen is open over it (design screen 10). */
  readonly changes: boolean;
  /** The pane that shows no terminal open over the space in view; null when none is. */
  readonly panel: PanelPlace | null;
  /** Opens a pane that shows no terminal over the space in view, one entry over it. */
  readonly showPanel: (tab: string, pane: string) => void;
  /** The space's views (Terminals, Files, Changes), switched in place under its nav bar. */
  readonly showSpaceTab: (tab: SpaceTab) => void;
  /** Opens Files at a folder of the space in view, one entry over the screen it is opened from. */
  readonly showFolder: (folder: string) => void;
  /** Opens a file of the Files folder in view as its own screen, one entry over Files. */
  readonly showFile: (path: string) => void;
  /** One level up: the screen under this one, never out of the app. */
  readonly back: () => void;
  /** The space screen's Back: to the list, including from root tabs (Files `/`, Changes) or a gone terminal over it. */
  readonly backFromSpace: () => void;
  /** Forgets a space that is no longer listed (closed here or elsewhere), in place: the list shows, no entry is added. */
  readonly dropSpace: () => void;
  /**
   * Whether the space screen in view was reached by a push: only then does it slide in. One shown again under an open
   * terminal's entry (the terminal went away) was not pushed, whichever way the last move went.
   */
  readonly pushed: boolean;
  /** Whether the open terminal was reached by a push (from the list or a space): only then does its screen slide in. */
  readonly terminalPushed: boolean;
  /**
   * Leaves the open terminal, whose tab has closed: to `next` in its place (a switch, replacing its entry), else up to
   * the screen it was opened from (#1478).
   */
  readonly leave: (next: string | null) => void;
  /** Whether the switch sheet is open over the open terminal (`&sheet=switch`). */
  readonly sheet: boolean;
  /** Opens the switch sheet (one entry over its terminal) or closes it (Back off that entry). */
  readonly showSheet: (open: boolean) => void;
  /**
   * Counts the times the person went to another screen of the phone, Back included; where the app goes by itself (a started
   * terminal opens, a tab or a space is gone) is no move of theirs. A start compares it with when it was asked for. The switch sheet lies over its screen and is no move.
   */
  readonly moves: () => number;
}
