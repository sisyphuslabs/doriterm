import { withReturn } from "@doriface/protocol/panels";
import { ValueStore } from "../storage/value-store.ts";
import type { DesktopBrowser, HandedTurn, PageGiven } from "./browser-bridge.ts";
import type { EditHold } from "./page-handover.tsx";

interface Handed {
  /** The pages the person has not given back, as the desktop app keeps them. */
  readonly turns: readonly HandedTurn[];
  /** The one being given back now. */
  readonly giving: string | null;
  /** The browser panes there are, with a way to write into each one's hold: a closed pane's page is gone. */
  readonly panes: ReadonlyMap<string, EditHold>;
  /** The panes whose strip is in view. */
  readonly inView: ReadonlySet<string>;
  /** The machines whose layout was read (`tabKey`'s ids, "" for this core): only there a pane that is missing is gone. */
  readonly read: ReadonlySet<string>;
}

/** The pages agents gave to the person (#5510), mirrored from the desktop app, which alone keeps and ends them. */
export const NOTHING_HANDED: Handed = {
  turns: [],
  giving: null,
  panes: new Map(),
  inView: new Set(),
  read: new Set(),
};
export const handedTurns = new ValueStore<Handed>(NOTHING_HANDED);

const change = (next: Partial<Handed>): void => handedTurns.set({ ...handedTurns.value, ...next });

/** The last hand-over the person ended in each pane, once its agent was told: its hold may still name it for a moment. */
const ended = new Map<string, string>();
export const isEnded = (pane: string, id: unknown): boolean => ended.get(pane) === id;

/** Tells the agent in the pane's hold that the page is given back; throws while that is not written. */
export async function tellReturned(editHold: EditHold, pane: string, id: string): Promise<void> {
  let reached = false;
  await editHold((ui, address) => {
    reached = true;
    return withReturn(ui, address, id, Date.now());
  });
  if (!reached) throw new Error("the pane's machine is away, so its agents cannot be told");
  ended.set(pane, id);
}

export const loadTurns = async (browser: DesktopBrowser): Promise<void> => {
  if (browser.turns !== undefined) change({ turns: await browser.turns() });
};

export function layoutsRead(machines: readonly (string | null)[]): void {
  const read = new Set(machines.map((id) => id ?? ""));
  if (read.symmetricDifference(handedTurns.value.read).size > 0) change({ read });
}

/** Whether pane `pane` is gone: its machine's layout was read and has it no more. */
export const isGone = ({ panes, read }: Handed, pane: string): boolean =>
  !panes.has(pane) && read.has(pane.split("/").slice(0, -2).join("/"));

export function pageOpened(pane: string, editHold: EditHold): () => void {
  change({ panes: new Map(handedTurns.value.panes).set(pane, editHold) });
  return () => change({ panes: new Map([...handedTurns.value.panes].filter(([id]) => id !== pane)) });
}

export function stripInView(pane: string, seen: boolean): void {
  if (handedTurns.value.inView.has(pane) === seen) return;
  const others = [...handedTurns.value.inView].filter((id) => id !== pane);
  change({ inView: new Set(seen ? [...others, pane] : others) });
}

/** Gives the page to the person; false when they gave it back already, as before the app started again. */
export const handOver = async (browser: DesktopBrowser, page: PageGiven): Promise<boolean> => {
  const turns = (await browser.handOver?.(page)) ?? [];
  const theirs = turns.some(({ pane }) => pane === page.pane);
  change({ turns });
  return theirs;
};

/**
 * The person's press: the agent is told in the pane's hold, and the desktop app opens the panes again. A pane that is not
 * here has none to write into; once its machine is here, now or in an app started later, its agent is told then
 * (workspace/use-late-returns.ts).
 * While the machine of a pane that is here cannot be written to, nothing changes and the page is still theirs: every
 * agent there would go on reading that they have it.
 */
export async function giveBack(browser: DesktopBrowser, { pane, id }: PageGiven): Promise<void> {
  change({ giving: pane });
  try {
    const editHold = handedTurns.value.panes.get(pane);
    if (editHold !== undefined) await tellReturned(editHold, pane, id);
    const turns = await browser.giveBack?.(pane);
    change({ turns: turns ?? [] });
  } finally {
    change({ giving: null });
  }
}

/** Whether the desktop app opens no pane to an agent now. */
export const keptClosed = ({ turns, giving }: Handed): boolean => turns.some(({ pane }) => pane !== giving);
