import type { BrowserWindow } from "electron";
import { BrowserChannel } from "../shared/browser.ts";
import { BrowserViews } from "./browser-views.ts";
import { HandedTurns } from "./handed-turns.ts";
import { PaneCdpGateway } from "./pane-cdp.ts";
import { readSaved, writeSaved } from "./window-state.ts";

/**
 * The window's browser panes (#3091), laid over the page, each one's changes and focus told to the page; and agents'
 * CDP to the panes they were granted (#3207), listening only while a grant exists, and never while the person has a page
 * (#5510), as the app keeps in `turnsFile`.
 */
export function browserPanes(
  window: () => BrowserWindow | undefined,
  turnsFile: string,
  takeGesture: (contentsId: number) => boolean = () => false,
): {
  readonly views: BrowserViews;
  readonly agents: PaneCdpGateway;
  readonly turns: HandedTurns;
} {
  const turns = new HandedTurns(readSaved(turnsFile), (now) => writeSaved(turnsFile, now));
  const views: BrowserViews = new BrowserViews(
    window,
    (state) => window()?.webContents.send(BrowserChannel.state, state),
    (id) => agents.revoke(id),
    (id) => window()?.webContents.send(BrowserChannel.focus, id),
    (id, chord) => window()?.webContents.send(BrowserChannel.key, id, chord),
    (id) => agents.granted(id),
    (id, found) => window()?.webContents.send(BrowserChannel.found, id, found),
    takeGesture,
  );
  const agents = new PaneCdpGateway(
    (id) => views.contents(id),
    () => turns.list.length > 0,
  );
  return { views, agents, turns };
}
