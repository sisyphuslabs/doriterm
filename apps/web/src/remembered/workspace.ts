import { HcConnection } from "@doriface/client";
import { type HelloResult, machineOf } from "@doriface/protocol";
import { tabEntries } from "@doriface/protocol/layout";
import { TRANSIENT } from "../layout/layout-model.ts";
import { loadView, tabKey } from "../layout/view.ts";
import type { RememberedRoster } from "../roster/remembered-roster.ts";
import type { Roster } from "../roster/roster.ts";
import { rosterFor } from "../roster/rosters.ts";
import type { CachedScreen, ScreenCache } from "../storage/screen-cache.ts";
import { holdScreens } from "./remembered-screens.ts";

/** What a reload draws of a core before it answers: who it was, and its roster. */
export interface RememberedWorkspace {
  readonly hello: HelloResult;
  readonly roster: RememberedRoster;
}

/** What to keep of a live workspace, or undefined while it has not been read from the core in full. */
export function workspaceOf(hello: HelloResult, roster: Roster): RememberedWorkspace | undefined {
  const { terminals, loaded, remembered } = roster.live.state;
  const { machines, order } = roster.snapshot;
  if (!loaded || remembered === true || machines.listed === 0 || roster.docs.live(null)?.state.phase !== "ready")
    return undefined;
  // A core without these documents answers that it has none, so neither is waited for in vain.
  if ([roster.pins, roster.ui].some((docs) => docs.live(null)?.state.phase === "loading")) return undefined;
  return {
    hello,
    roster: {
      terminals,
      machines: machines.views,
      ...(order.phase === "ready" ? { order: order.doc } : {}),
      docs: roster.docs.everyKept,
      pins: roster.pins.everyKept,
      ui: roster.ui.everyKept,
    },
  };
}

/** Whether `address` is not a running terminal any more; one of a machine that is away is not known to have ended. */
export function hasEnded({ terminals, machines }: RememberedRoster, address: string): boolean {
  if (terminals.some((terminal) => terminal.address === address && terminal.state === "live")) return false;
  const machine = machineOf(address);
  const view = machines.find((each) => each.name === machine);
  return machine === undefined || view === undefined || view.state === "connected";
}

/**
 * Keeps the workspace for the next page, and forgets the screens of the terminals that ended; answers whether it is kept.
 * Both are asked for at once, so the cache does them in turn and a later save comes after both.
 */
export async function keepWorkspace(cache: ScreenCache, target: string, kept: RememberedWorkspace): Promise<boolean> {
  const [written] = await Promise.all([
    cache.writeWorkspace(target, kept),
    cache.removeScreens(kept.hello.core.id, (address) => hasEnded(kept.roster, address)),
  ]);
  return written;
}

/**
 * Whether the tab this screen last showed is among what was kept. A page left moments after it opened a tab had not kept
 * it yet: drawn without it, another tab would show in its place, and its terminal be attached as the link opens.
 */
export function hasTab({ docs }: RememberedRoster, active: string | null): boolean {
  if (active === null || active === TRANSIENT) return true;
  // A tab of no document is not among them: a page holds those in memory alone, so a reload draws none.
  return docs.some(
    ([machine, doc]) => doc !== null && tabEntries(doc).some(({ tab }) => tabKey(machine, tab.id) === active),
  );
}

/**
 * Draws what an earlier page kept of `target` through `show`, on a connection that has ended, as it can carry nothing.
 * `waiting`: no live connection has opened meanwhile; the roster of one that has must not be given old terminals.
 * `shownTab`: the tab this screen last showed of a core, saved at once where the workspace is saved a moment later.
 */
export async function recallWorkspace(
  cache: ScreenCache,
  target: string,
  waiting: () => boolean,
  show: (connection: HcConnection) => void,
  shownTab: (core: string) => string | null = (core) => loadView(core).active,
): Promise<void> {
  const kept = await cache.readWorkspace<RememberedWorkspace>(target);
  if (kept === undefined) return;
  const { hello, roster } = kept;
  if (!hasTab(roster, shownTab(hello.core.id))) return;
  const screens = await Promise.all(
    roster.terminals.map(async ({ address }) => [address, await cache.readScreen(hello.core.id, address)] as const),
  );
  if (!waiting()) return;
  const connection = HcConnection.ended(hello);
  const found = screens.filter((each): each is readonly [string, CachedScreen] => each[1] !== undefined);
  holdScreens(connection, new Map(found));
  rosterFor(connection, { remembered: roster });
  show(connection);
}
