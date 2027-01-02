import { statusRank, type Agent } from "@doriface/ui";
import { agentStatus } from "./attention.ts";
import { isLead, liveAddresses, liveTabsOf, type Session, terminalTitle, toAgent } from "./model.ts";
import type { ListedSpace } from "../layout/listed-space.ts";

/** A tab as a phone names it: its own name, else the terminal it shows; never its place among its space's tabs. */
export const tabLabel = (name: string, terminal: Session): string => (name === "" ? terminalTitle(terminal) : name);

/** What a terminal said last (its status message, else its status title); empty when it said nothing. */
export const lastSaid = (terminal: Session): string => terminal.status?.msg ?? terminal.status?.title ?? "";

/**
 * A tab row's detail: what its terminal said last; with nothing said, a tab that has a name of its own still says which
 * terminal it shows (an unnamed one is already named after it). Empty when there is nothing more to say.
 */
export const rowDetail = (name: string, terminal: Session): string =>
  lastSaid(terminal) || (name === "" ? "" : terminalTitle(terminal));

/**
 * The terminal a phone moves to when the tab holding `closing` closes: the tab that slides into its place among the
 * space's live tabs, else the space's last, as herdr-app's `remove_tab` picks it (afterClosing); its pane in view is its
 * first. Null when the space has no other live tab, and the phone goes up to the screen it came from instead (#1478).
 *
 * The closing tab is named by all of its panes, not by the one the phone shows: in a split tab that pane may have
 * finished while a sibling is still live, and the tab is then still listed, under the sibling's address.
 */
export function nextAfterClosing(tabs: readonly (readonly string[])[], closing: readonly string[]): string | null {
  const leaving = new Set(closing);
  const at = tabs.findIndex((panes) => panes.some((address) => leaving.has(address)));
  if (at === -1) return null;
  const kept = tabs.filter((_, index) => index !== at);
  return (kept[at] ?? kept.at(-1))?.[0] ?? null;
}

/** Most urgent first, in STATUS_ORDER: a split tab reads as the pane that most needs the person. */
const urgency = (terminal: Session): number => statusRank(agentStatus(terminal));

/**
 * A space screen's rows: one per tab that shows a live terminal, in tab order. A row is named by its tab, else by the
 * terminal it shows (never by its place: a bare "2" says nothing on a screen of its own); it reads what that terminal
 * said last, or "N panes" for a split tab, and opens the pane that most needs the person (the first when none does).
 * The space and its machine are the screen's own title, so a row repeats neither.
 */
export function spaceTabRows(space: ListedSpace, terminals: readonly Session[], nowMs: number): readonly Agent[] {
  const live = new Map(terminals.filter((each) => each.state === "live").map((each) => [each.address, each]));
  return space.tabPanes.flatMap((panes, at) => {
    const shown = panes.flatMap((address) => live.get(address) ?? []);
    const lead = shown.reduce<Session | undefined>(
      (best, each) => (best === undefined || urgency(each) < urgency(best) ? each : best),
      undefined,
    );
    if (lead === undefined) return [];
    const { detail: _where, machine: _machine, ...agent } = toAgent(lead, nowMs);
    const detail = shown.length > 1 ? `${shown.length} panes` : rowDetail(space.tabNames[at] ?? "", lead);
    return [
      {
        ...agent,
        name: tabLabel(space.tabNames[at] ?? "", lead),
        ...(detail === "" ? {} : { detail }),
        ...(space.tabPins[at] === true ? { pinned: true } : {}),
      },
    ];
  });
}

/**
 * The spaces as a phone counts them: each by the tabs its sheet and its space screen list, those that show a live
 * terminal, so a count on a phone is the number of rows under it (#2122). The desktop strip shows every tab of the
 * document, so there a space counts them all.
 */
export function phoneSpaces(spaces: readonly ListedSpace[], terminals: readonly Session[]): ListedSpace[] {
  const liveAt = liveAddresses(terminals);
  return spaces.map((space) => ({ ...space, tabs: liveTabsOf(space, liveAt).length }));
}

export interface SwitchTabRow {
  /** The tab's place in its space, from 0. */
  readonly at: number;
  /** The pane the row opens: the open one when it is this tab's, else the tab's first live pane; with Needs you, its pane that waits on the person. */
  readonly shown: Session;
  readonly name: string;
  /** One of the tab's live panes leads the others, as the desktop strip marks the tab. */
  readonly lead: boolean;
  /** What its Close button names: the row's name, with "tab N" added when another row reads the same name. */
  readonly closes: string;
}

/**
 * The switch sheet's rows for a space, one per tab that has a pane to show. Twins are counted among the rows as shown, by
 * the pane each row shows: two tabs whose rows both read "claude" get Closes that say which tab.
 */
export function switchTabRows(
  space: ListedSpace,
  terminals: readonly Session[],
  active: string,
  needs: boolean,
): readonly SwitchTabRow[] {
  const rows = space.tabPanes.flatMap((panes, at) => {
    const live = panes.flatMap((address) =>
      terminals.filter((entry) => entry.address === address && entry.state === "live"),
    );
    const shown = needs
      ? live.find((entry) => agentStatus(entry) === "blocked")
      : (live.find((entry) => entry.address === active) ?? live[0]);
    return shown === undefined
      ? []
      : [{ at, shown, lead: live.some(isLead), name: tabLabel(space.tabNames[at] ?? "", shown) }];
  });
  const twins = (name: string): boolean => rows.filter((each) => each.name === name).length > 1;
  return rows.map(({ at, shown, lead, name }) => ({
    at,
    shown,
    lead,
    name,
    closes: twins(name) ? `${name}, tab ${at + 1}` : name,
  }));
}

/**
 * The switch sheet's Needs you count: the rows that segment lists, from the same rows, so a split tab with two panes
 * waiting is one and a terminal in no space is none (#1800).
 */
export const needsYouRowCount = (spaces: readonly ListedSpace[], terminals: readonly Session[]): number =>
  spaces.reduce((sum, space) => sum + switchTabRows(space, terminals, "", true).length, 0);

/**
 * The space screen's subtitle: where it runs, how many tabs it lists (`listed`: those with a running terminal or a pane
 * that shows no terminal), and how many of its terminal rows need the person.
 */
export function spaceSummary(place: string, listed: number, rows: readonly Agent[]): string {
  const tabs = listed === 0 ? "no running tabs" : `${listed} ${listed === 1 ? "tab" : "tabs"}`;
  const needs = rows.filter((row) => row.status === "blocked").length;
  return [place, tabs, ...(needs === 0 ? [] : [`${needs} ${needs === 1 ? "needs" : "need"} you`])].join(" · ");
}
