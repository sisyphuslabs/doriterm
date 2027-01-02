import { actionChosen } from "../keys/dispatcher.ts";
import { tabInstance } from "../layout/find-tab.ts";
import type { Layout } from "./tab-layout.ts";

/** Closes the focused pane, whatever it shows: a terminal asks first whether its session keeps running, a panel just goes. */
export function closeFocused(layout: Layout, onClosePane: (address: string) => void): boolean {
  const { focused, active } = layout;
  if (focused === null || active === null) return false;
  if (focused.address !== null) onClosePane(focused.address);
  else void layout.closePanel(active.key, focused.id);
  return true;
}

/**
 * The tab.close key (Cmd+W) closes what has the keyboard: a focused panel (Files, a file, a page) beside other panes
 * closes alone, as its own Close does, so the terminal beside it stays (#3419). A focused terminal's key, a panel alone
 * in its tab, and Close Tab chosen from a menu or the palette close the tab, asking first as ever.
 */
export function closeTabKey(
  layout: Layout,
  onCloseTab: (key: string) => void,
  onClosePane: (address: string) => void,
): boolean {
  const { focused, active } = layout;
  if (active === null) return false;
  const panelBeside = focused !== null && focused.address === null && active.panes.length > 1;
  if (panelBeside && !actionChosen()) return closeFocused(layout, onClosePane);
  onCloseTab(tabInstance(active));
  return true;
}
