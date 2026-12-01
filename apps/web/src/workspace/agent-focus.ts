import { parsePanelAddress, type FocusRequest } from "@doriface/protocol/panels";
import { tabKey } from "../layout/view.ts";
import { localOf, type LayoutTab } from "./layout-model.ts";

/** A person who typed or clicked this recently is not moved: the agent's pane is offered with Go instead. */
export const RECENT_INPUT_MS = 3000;

/** Where an agent asked this device to look, named for the "<agent> opened <name>, Go" notice. */
export interface FocusTarget {
  readonly key: string;
  readonly pane: string;
  /** The pane's file name, else its tab's name. */
  readonly name: string;
  /** The tab name of the terminal that asked, when this window shows it. */
  readonly by: string | null;
}

export type FocusStep = { readonly kind: "ignore" } | ({ readonly kind: "move" | "offer" } & FocusTarget);

export interface FocusInput {
  /** The machine's request now, if any. */
  readonly request: FocusRequest | undefined;
  /** The newest request this device has seen from that machine; undefined before its document was first read. */
  readonly seen: number | undefined;
  /** The machine's id as tab keys carry it (null for this core). */
  readonly machineId: string | null;
  readonly tabs: readonly LayoutTab[];
  /** When the person last typed or clicked here (ms), null when never. */
  readonly lastInput: number | null;
  readonly now: number;
}

const fileName = (path: string): string => path.slice(path.lastIndexOf("/") + 1) || path;

function targetOf(request: FocusRequest, machineId: string | null, tabs: readonly LayoutTab[]): FocusTarget | null {
  const parsed = parsePanelAddress(request.pane);
  if (parsed?.at !== "pane") return null;
  const key = tabKey(machineId, parsed.tab);
  const tab = tabs.find((each) => each.key === key);
  const pane = tab?.panes.find((each) => each.id === parsed.pane);
  if (tab === undefined || pane === undefined) return null;
  const path = pane.props?.["path"];
  const by = request.by?.kind === "agent" ? request.by.terminal : null;
  const asker =
    by === null
      ? undefined
      : tabs.find(
          (each) =>
            each.machine === machineId && each.panes.some((p) => p.address !== null && localOf(p.address) === by),
        );
  return { key, pane: pane.id, name: typeof path === "string" ? fileName(path) : tab.name, by: asker?.name ?? null };
}

/**
 * What this device does with a machine's focus request: nothing for one it has seen (or the one it found when it first
 * read the document, so a reload never moves anyone), else move to the pane, or offer it when the person is busy.
 * `seen` is the request time to remember next.
 */
export function focusStep(input: FocusInput): { readonly seen: number; readonly step: FocusStep } {
  const { request, seen } = input;
  if (request === undefined) return { seen: seen ?? 0, step: { kind: "ignore" } };
  if (seen === undefined || request.at <= seen)
    return { seen: Math.max(seen ?? 0, request.at), step: { kind: "ignore" } };
  const target = targetOf(request, input.machineId, input.tabs);
  if (target === null) return { seen: request.at, step: { kind: "ignore" } };
  const busy = input.lastInput !== null && input.now - input.lastInput < RECENT_INPUT_MS;
  return { seen: request.at, step: { kind: busy ? "offer" : "move", ...target } };
}
