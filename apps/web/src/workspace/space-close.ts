import type { JsonObject, MachineView, Terminal } from "@doriface/protocol";
import {
  docSpaces,
  editTab,
  type EntrySpot,
  findSpace,
  type Node,
  panesOf,
  removePane,
  removeSpace as removedSpace,
  removeTab,
  sameJson,
  spaceEntries,
  tabEntries,
} from "@doriface/protocol/layout";
import { notNowText } from "./connection-notices.ts";
import { spaceKey } from "../layout/view.ts";
import { removable } from "./machine-removal.ts";
import { liveTabs, type ListedSpace } from "./model.ts";
import { endedAnyway, endSession, isGone, type SessionCalls } from "./session-actions.ts";
import { spacePlace } from "./space-place.ts";
import { LAYOUT_LOADING, type MachineLayout } from "./use-layout-docs.ts";

/** What the person is told when the picked space cannot be told apart from another with the same id (#5388). */
export const SPACE_NOT_TOLD_APART =
  "This space could not be told apart from another with the same id, so it was not closed.";

/** Why space `id` cannot be closed now: its layout takes no edits (or it is gone, or the picked one cannot be told apart); null when it can. */
export function closeRefusal(layouts: readonly MachineLayout[], id: string, spot?: EntrySpot): string | null {
  const place = spacePlace(layouts, id, spot);
  if (place === undefined) {
    const exists = layouts.some(
      (layout) =>
        layout.doc !== null && docSpaces(layout.doc).some((each) => spaceKey(layout.machineId, each.id) === id),
    );
    return exists ? SPACE_NOT_TOLD_APART : "This space is no longer in the layout.";
  }
  const { readOnly } = place.layout;
  return readOnly === null ? null : `The layout cannot take changes now: ${readOnly}`;
}

/**
 * Why space `id`'s Rename and Close wait, then what happens next; null when they do not. Both write the same layout. Only
 * a machine that is offline can be gone for good, and only then is the way out named, as Settings names it: a mesh member
 * is disconnected, one added by hand is removed. While this page's own line is down (`cutOff`) nothing is known of the
 * machine, and a layout this version cannot read does not come back by waiting (#5264).
 */
export function spaceWaiting(
  layouts: readonly MachineLayout[],
  views: readonly MachineView[],
  id: string,
  cutOff: boolean,
  spot?: EntrySpot,
): string | null {
  const refusal = closeRefusal(layouts, id, spot);
  if (refusal === null) return null;
  const layout = spacePlace(layouts, id, spot)?.layout ?? spacePlace(layouts, id)?.layout;
  const view = layout?.machine == null ? undefined : views.find((each) => each.name === layout.machine);
  const back = "Rename and Close come back by themselves.";
  if (!cutOff && view?.state === "unreachable")
    return notNowText(
      refusal,
      `${back} If the machine will not come back, ${removable(view) ? "remove" : "disconnect"} it in Settings, Machines: its spaces go with it.`,
    );
  const reachable = view === undefined || view.state === "connected";
  if (!cutOff && reachable && layout?.readOnly !== LAYOUT_LOADING) return refusal;
  return notNowText(refusal, back);
}

/** How a space close reports what it did to the page's drop-once rule (use-drop-once.ts). */
export interface SpaceCloseDrops {
  /** Records these sessions as dropped by a close that writes their whole space out in one edit, before their Ends report them. */
  readonly closing: (addresses: readonly string[]) => void;
  /** An End failed and this session keeps running: its later end drops its pane again. */
  readonly kept: (address: string) => void;
}

/** What a space's Close question counts: its tabs and the terminals they show. */
export interface CloseCounts {
  readonly tabs: number;
  readonly terminals: number;
}

/**
 * The counts space `space`'s Close question names, as the row it was asked from counts (#2122): on a desktop every tab
 * of the document and every terminal its tabs show, as its strip shows them; on a phone the tabs that show a live
 * terminal and those terminals, the rows its space row counts (phoneSpaces). A finished tab the phone does not list
 * still goes with the space; it has nothing left to end.
 */
export function closeCounts(
  space: ListedSpace | undefined,
  terminals: readonly Terminal[],
  phone: boolean,
): CloseCounts {
  if (space === undefined) return { tabs: 0, terminals: 0 };
  if (!phone) return { tabs: space.tabs, terminals: space.addresses.length };
  const live = liveTabs(space, terminals);
  return { tabs: live.length, terminals: live.flat().length };
}

const NO_DROPS: SpaceCloseDrops = { closing: () => undefined, kept: () => undefined };

/**
 * The document with every pane of the picked space that shows one of `ended` (terminals as the document names them) taken
 * out, and a tab left with no pane with it, as a dropped pane goes (#354); null when no such pane is there.
 */
function withoutEnded(
  doc: JsonObject,
  spaceId: string,
  ended: ReadonlySet<string>,
  spaceSpot?: EntrySpot,
): JsonObject | null {
  const space = findSpace(doc, spaceId, spaceSpot);
  if (space === null) return null;
  const spaceIndex = spaceEntries(doc).findIndex((each) => each.spot.entry === space.spot.entry);
  let next: JsonObject | null = null;
  for (const entry of tabEntries(doc).filter((each) => each.space === spaceIndex)) {
    const tab = entry.tab;
    const gone = panesOf(tab.root).filter((pane) => pane.terminal !== null && ended.has(pane.terminal));
    if (gone.length === 0) continue;
    let root: Node | null = tab.root;
    for (const pane of gone) root = root === null ? null : removePane(root, pane.id);
    const left = root;
    const from: JsonObject = next ?? doc;
    next =
      left === null || panesOf(left).length === 0
        ? removeTab(from, tab.id, entry.spot)
        : editTab(from, tab.id, () => left, entry.spot);
  }
  return next;
}

/**
 * Closes space `id` as herdr-app's `space.close` does: ends every program its tabs run, then takes the space and its
 * tabs out of that machine's layout document, which every client of the machine reads (relayed ones included). It
 * rejects with why it did not close — a layout that takes no edits, or a session that would not end (the space then
 * stays, without the sessions that did end): a terminal left running would be adopted back into the space by its label
 * on the next load, so the space only really goes once its programs have.
 *
 * The space's removal is the one layout write this action makes: every session it ends is recorded as dropped first, so
 * their Ends do not write their panes out one by one and report a refused write each (#1337). A close that partly fails
 * makes that one write all the same, taking out the panes of the sessions that did end: their drop signals were taken by
 * the close, so nothing else would (#1742).
 */
export async function closeSpace(
  calls: SessionCalls,
  layouts: readonly MachineLayout[],
  spaces: readonly ListedSpace[],
  terminals: readonly Terminal[],
  id: string,
  drops: SpaceCloseDrops = NO_DROPS,
  spot?: EntrySpot,
): Promise<void> {
  const refusal = closeRefusal(layouts, id, spot);
  const place = spacePlace(layouts, id, spot);
  if (refusal !== null || place === undefined) throw new Error(refusal ?? "This space is no longer in the layout.");
  const listed = spaces.find(
    (each) =>
      each.id === id &&
      (each.spot === undefined || each.spot.entry === place.spot.entry || sameJson(each.spot.entry, place.spot.entry)),
  );
  const addresses = new Set(listed?.addresses ?? []);
  const members = terminals.filter((terminal) => terminal.state === "live" && addresses.has(terminal.address));
  drops.closing(members.map((terminal) => terminal.address));
  const outcomes = await Promise.allSettled(members.map((terminal) => endSession(calls, terminal.address)));
  outcomes.forEach((outcome, index) => {
    const member = members[index];
    if (
      outcome.status === "rejected" &&
      !isGone(outcome.reason) &&
      !endedAnyway(outcome.reason) &&
      member !== undefined
    ) {
      drops.kept(member.address);
    }
  });
  const failed = outcomes.find((outcome) => outcome.status === "rejected" && !isGone(outcome.reason));
  if (failed?.status !== "rejected") {
    let changed = false;
    const written = await place.layout.edit((doc, trial) => {
      const next = doc === null ? null : removedSpace(doc, place.space, place.spot);
      // Each real run says it anew: a retry can find the space gone that an earlier run could not tell apart.
      if (trial !== true)
        changed = doc !== null && next === null && spaceEntries(doc).some((each) => each.space.id === place.space);
      return next;
    });
    if (!written && changed) throw new Error(SPACE_NOT_TOLD_APART);
    return;
  }
  const { machine } = place.layout;
  const prefix = machine === null ? "" : `${machine}/`;
  const ended = new Set(
    members.flatMap((member, index) => {
      const outcome = outcomes[index];
      const running = outcome?.status === "rejected" && !isGone(outcome.reason) && !endedAnyway(outcome.reason);
      return running || !member.address.startsWith(prefix) ? [] : [member.address.slice(prefix.length)];
    }),
  );
  if (ended.size > 0)
    await place.layout.edit((doc) => (doc === null ? null : withoutEnded(doc, place.space, ended, place.spot)));
  throw failed.reason;
}
