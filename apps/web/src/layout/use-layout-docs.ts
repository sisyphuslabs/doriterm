import { useSteady } from "@doriface/ui";
import type { HcConnection } from "@doriface/client";
import { useMemo } from "react";
import type { JsonObject, MachineView } from "@doriface/protocol";
import {
  type DocEdit,
  type DocState,
  type EditShown,
  type LayoutDoc,
  type SentWrite,
  storedPins,
} from "@doriface/protocol/layout";
import { readUiDoc, type UiDoc } from "@doriface/protocol/panels";
import { docCalls } from "../roster/doc-calls.ts";
import type { Roster } from "../roster/roster.ts";
import { useRoster } from "../roster/use-roster.ts";
import { offlineReason, stateReason } from "../roster/machine-state.ts";

export { docCalls };

/** One machine's layout as this screen can show it: `doc` is the last one read, and `readOnly` says why it is frozen. */
export interface MachineLayout {
  /** null for this core, else what this core calls the machine now. */
  readonly machine: string | null;
  /** null for this core, else the machine's permanent id (tab keys survive a rename). */
  readonly machineId: string | null;
  /**
   * The permanent id of the core that runs this machine's terminals: this core's own from its hello, an added machine's
   * from machine.list. What a borrowed pane names its machine by (borrowed.ts); absent or empty when none is known.
   */
  readonly coreId?: string;
  readonly doc: JsonObject | null;
  readonly loaded: boolean;
  /** `doc` is what the machine holds now (`isCurrent`), not a kept or unsaved one. */
  readonly current?: boolean;
  /** Why its read failed while nothing was ever read from it (`unreadOf`); absent once a read lands (#2443). */
  readonly unread?: string | undefined;
  /** Why edits are refused now, or null when they are taken. */
  readonly readOnly: string | null;
  /** Why the document parsed but this version cannot read it at all, or undefined (#5378). */
  readonly unreadable?: string | undefined;
  readonly edit: (change: DocEdit, shown?: EditShown, sent?: SentWrite) => Promise<boolean>;
  /** The ids of its pinned tabs (#1561), from the machine's own pins document, never from herdr-app's. */
  readonly pins?: ReadonlySet<string>;
  /** Edits the machine's pins document (`pinEdit`). */
  readonly editPins?: (change: DocEdit) => Promise<boolean>;
  /** The machine's `doriterm.ui` document (inspector column per space, panel holds, #3130). */
  readonly ui?: UiDoc;
  /** The `doriterm.ui` document has been read (ui before then is the empty document, not what the machine holds). */
  readonly uiLoaded?: boolean;
  readonly editUi?: (change: DocEdit) => Promise<boolean>;
}

/**
 * Whether a document says what its machine holds now: read, with no write out, over a live link. `machineState` is
 * undefined for this core, which has no machine row.
 */
export function isCurrent(
  state: DocState | undefined,
  saving: boolean,
  machineState: string | undefined,
  connectionUp: boolean,
): boolean {
  return (
    state?.phase === "ready" && !saving && connectionUp && (machineState === undefined || machineState === "connected")
  );
}

/** Why a machine's layout takes no edits while it is still being read. */
export const LAYOUT_LOADING = "the layout is loading";

/**
 * Connected layouts must answer before restoration finishes; a machine that is not connected need not hold the page up.
 * A layout whose read failed with nothing read from it before is not taken as an empty workspace: until a read lands
 * (it is read again by itself, Reread) the person is told why, never shown "no tabs" (#2443).
 */
export function layoutsRestored(
  machinesListed: boolean,
  layouts: readonly Pick<MachineLayout, "loaded" | "readOnly" | "unread">[],
): boolean {
  return (
    machinesListed &&
    layouts.every((layout) => layout.loaded || (layout.readOnly !== LAYOUT_LOADING && layout.unread === undefined))
  );
}

/** Why a layout's read failed, while nothing was ever read from it; a failed re-read keeps the tabs read before. */
export function unreadOf(state: DocState | undefined, kept: JsonObject | null | undefined): string | undefined {
  return state?.phase === "unavailable" && kept === undefined ? state.reason : undefined;
}

/** A connected machine whose saved tabs could not be read, with the read's own reason (#2446). */
export interface UnreadLayout {
  /** Its name: this core's own when `machine` is null, else the added machine's as the roster names it. */
  readonly machine: string;
  readonly reason: string;
}

/** Every connected machine whose layout cannot be shown, by name and why: a read that failed with nothing kept (#2446),
 * or a document that parsed but this version cannot read (#5378). One entry per machine. */
export function unreadLayouts(
  layouts: readonly Pick<MachineLayout, "machine" | "unread" | "unreadable">[],
  thisMachine: string,
): readonly UnreadLayout[] {
  return layouts.flatMap((layout) => {
    const reason = layout.unread ?? layout.unreadable;
    return reason === undefined ? [] : [{ machine: layout.machine ?? thisMachine, reason }];
  });
}

/**
 * Why a machine with no live document takes no edits: a connected machine waits for its layout, while any other
 * machine is named with its row's state, including reconnecting only during the page's grace (#918).
 */
export function noEditsWhy(id: string | null, shown: readonly MachineView[]): string {
  const view = shown.find((machine) => machine.id === id);
  if (view === undefined) return offlineReason();
  return view.state === "connected" ? LAYOUT_LOADING : stateReason(view.state, view.name);
}

/** A machine's edits: through its live document, or refused with `why` when it has none. */
export function docEdit(
  live: Pick<LayoutDoc, "edit"> | undefined,
  why: string = offlineReason(),
): MachineLayout["edit"] {
  if (live === undefined) return () => Promise.reject(new Error(`The layout cannot take changes now: ${why}`));
  return (change, shown, sent) => live.edit(change, shown, sent);
}

/**
 * Why a machine's layout takes no edits now, in the words its refusal shows; null when an edit may go ahead. `why` is
 * the reason when the machine has no live document at all; `linkUp` is false while the link to it is down.
 */
export function readOnlyOf(state: DocState | undefined, why: string, linkUp = true): string | null {
  if (state === undefined) return why;
  if (state.phase === "ready") return null;
  if (state.phase === "unreadable")
    return `this layout has ${state.reason}, which this version of Doriterm cannot edit`;
  if (state.phase === "loading") return LAYOUT_LOADING;
  // "unavailable" is only how the last read ended: over a live link the edit itself reads the document again, then
  // writes, or rejects with the read's own reason (LayoutDoc, #2436); refusing then parked pane drops silently until a
  // later read. Over a dropped link no read can succeed, so every action stays disabled with that reason (#2455).
  return linkUp ? null : state.reason;
}

/**
 * Why a machine's layout takes no edits, or null: a machine past its reconnect grace takes none even while its last
 * document is still held, so every edit of it is offered disabled at once, not refused after the click (#2455). Whether
 * a terminal can start there is its line's to say (roster/line-wait.ts), not its layout's (#2569). `machineState` is
 * undefined for this core, which has no machine row.
 */
export function layoutFreeze(
  machineState: string | undefined,
  state: DocState | undefined,
  why: string,
  connectionUp: boolean,
): string | null {
  const gone = machineState !== undefined && machineState !== "connected" && machineState !== "reconnecting";
  return gone ? why : readOnlyOf(state, why, connectionUp && machineState !== "reconnecting");
}

/**
 * The herdr-app document of this core and of every connected added machine, as the shared roster holds them: read
 * again on each `doc` event and on every gap in the feed. A machine that is not connected shows the last document
 * read from it and takes no edits.
 */
export function useLayoutDocs(
  connection: HcConnection,
  machines: readonly MachineView[],
  /** The machines as their rows show them (connected through a redial hold), so a refusal says what the row says. */
  shown: readonly MachineView[] = machines,
): { readonly layouts: readonly MachineLayout[] } {
  const { roster } = useRoster(connection);
  // The same array until something it is made from changes: the tabs, the spaces and every edit callback hang on it.
  const reads = useSteady([null, ...machines].map((view) => readMachine(connection, roster, view, shown)));
  return { layouts: useMemo(() => reads.map(layoutOf), [reads]) };
}

/** What a machine's layout is made from, as the roster holds it now. */
function readMachine(
  connection: HcConnection,
  roster: Roster,
  view: MachineView | null,
  shown: readonly MachineView[],
) {
  const machineId = view === null ? null : view.id;
  const live = roster.docs.live(machineId);
  const state = live?.state;
  const why = machineId === null ? LAYOUT_LOADING : noEditsWhy(machineId, shown);
  // The page's own reading first (it holds a redialing machine as reconnecting through the grace), else hc's.
  const machineState = view === null ? undefined : (shown.find((one) => one.id === machineId)?.state ?? view.state);
  return {
    machine: view === null ? null : view.name,
    machineId,
    coreId: machineId ?? connection.hello.core.id,
    live,
    state,
    kept: roster.docs.kept(machineId),
    livePins: roster.pins.live(machineId),
    keptPins: roster.pins.kept(machineId),
    liveUi: roster.ui.live(machineId),
    keptUi: roster.ui.kept(machineId),
    why,
    readOnly: layoutFreeze(machineState, state, why, !connection.closed),
    current: isCurrent(state, live?.saving ?? false, machineState, !connection.closed),
  };
}

function layoutOf(read: ReturnType<typeof readMachine>): MachineLayout {
  const { machine, machineId, coreId, state, kept, readOnly, why, current } = read;
  return {
    machine,
    machineId,
    coreId,
    doc: state?.phase === "ready" ? state.doc : (kept ?? null),
    loaded: state?.phase === "ready" || kept !== undefined,
    current,
    unread: unreadOf(state, kept),
    readOnly,
    ...(state?.phase === "unreadable" ? { unreadable: state.reason } : {}),
    edit: docEdit(read.live, why),
    pins: storedPins(read.keptPins ?? null),
    editPins: docEdit(read.livePins, why),
    ui: readUiDoc(read.keptUi ?? null),
    uiLoaded: read.keptUi !== undefined,
    editUi: docEdit(read.liveUi, why),
  };
}
