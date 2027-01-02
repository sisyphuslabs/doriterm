import type { ComingMachine } from "../mesh/coming.ts";
import type { Session } from "./session.ts";
import { useSteady } from "@doriface/ui";
import type { HcConnection } from "@doriface/client";
import type { MachineView, Terminal, TerminalRunParams } from "@doriface/protocol";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { hostClocks } from "../connection/host-clock.ts";
import { MACHINE_REFRESH_MS } from "./roster.ts";
import { useRoster } from "./use-roster.ts";
import { graceEnds, graceViews } from "./machine-grace.ts";
import { machineEntries, type MachineEntry } from "./machine-entries.ts";
import { withReach } from "./reach.ts";
import { useMachineName } from "../connection/attached-name.ts";

export { MACHINE_REFRESH_MS };

/** What Connect a device opens on: a phone, another computer, or an agent. */
export type ConnectDeviceTab = "phone" | "computer" | "agent";

export interface Machines {
  readonly entries: readonly MachineEntry[];
  /** The first terminal list is in: the agents draw from it at once. */
  readonly terminalsLoaded: boolean;
  /** Why the first terminal list failed, while none has come in; null otherwise. */
  readonly terminalsError: string | null;
  /** Asks the core for the terminal list again. */
  readonly retryTerminals: () => void;
  /** The first machine.list answer (or its failure) is in; until then Spaces holds a loading row in its place. */
  readonly machinesListed: boolean;
  /** Starts a shell on that machine (`terminal.run` with `on`) and opens it at its `machine/tN` address. */
  readonly newTerminalOn: (machine: string) => void;
  /** New terminal with these run parameters; with no `on`, on this machine. */
  readonly start: (params: TerminalRunParams) => void;
  /** Why the last machine.list failed, until one succeeds. */
  readonly listError: string | undefined;
  /** Opens Connect a device on that kind (default Phone or browser): a phone or browser invite, or a computer's one-line command. */
  readonly openConnect: (tab?: ConnectDeviceTab) => void;
  /** Shows the Devices hub: its tab in this machine's layout, added when there is none (#3091). */
  readonly openDevices: (() => void) | undefined;
  /**
   * Opens a file of a machine (null: this one) in a viewer pane, or shows the pane already open on it; with a line (from
   * 1), the viewer opens there (`scroll.line` of its state).
   */
  readonly openFile: (path: string, on: string | null, line?: number) => void;
  /** Opens a web page of a machine (null: this one) in a browser pane (desktop app), or shows the pane already on it. */
  readonly openUrl: (url: string, on: string | null) => void;
  /**
   * The added machines as the page shows them: as machine.list last said (state, `why`, since when), except a machine
   * whose line hc is redialing, which reads reconnecting for `OFFLINE_GRACE_MS` (#904).
   */
  readonly views: readonly MachineView[];
  /** Dials a machine now (`machine.connect`) instead of at hc's next retry, then reads machine.list again. */
  readonly retry: (machine: string) => Promise<void>;
  /** Takes an added machine off the core's machine list (`machine.rm`), so it leaves every device's lists (#2456). */
  readonly remove: (machine: string) => Promise<void>;
  /** Reads machine.list again now: after a Disconnect, so the machine's row leaves at once (#3439). */
  readonly refresh: () => void;
  /**
   * Moves a machine (by its permanent core id) to index `to` of `entries` and saves the order for every device;
   * resolves true once saved, false when the move no longer applies or was not saved (the person was told why).
   */
  readonly moveMachine: (core: string, to: number) => Promise<boolean>;
  /** The mesh's computers whose line this core's host is still putting up, listed here or not yet (#5414). */
  readonly coming: readonly ComingMachine[];
}

export const MachinesContext = createContext<Machines>({
  entries: [],
  terminalsLoaded: true,
  terminalsError: null,
  retryTerminals: () => {},
  machinesListed: true,
  newTerminalOn: () => {},
  start: () => {},
  listError: undefined,
  openConnect: () => {},
  openDevices: undefined,
  openFile: () => {},
  openUrl: () => {},
  views: [],
  retry: async () => {},
  remove: async () => {},
  refresh: () => {},
  moveMachine: async () => false,
  coming: [],
});

export const useMachinesContext = (): Machines => useContext(MachinesContext);

export interface MachineState {
  readonly entries: readonly MachineEntry[];
  /** The terminals with those on a machine that is not connected marked unreachable (`withReach`). */
  readonly terminals: readonly Session[];
  /** Reads machine.list again now, e.g. after a call on a machine failed. */
  readonly refresh: () => void;
  readonly listError: string | undefined;
  /** The machines as the page shows them: a line hc is redialing reads reconnecting for `OFFLINE_GRACE_MS` (#904). */
  readonly views: readonly MachineView[];
  /** The machines as machine.list last said, with no grace: for checks that must not act on a held state. */
  readonly heard: readonly MachineView[];
  readonly retry: (machine: string) => Promise<void>;
  /** Removes the machine, then reads machine.list again before it settles, so this page drops it at once; rejects as hc refused. */
  readonly remove: (machine: string) => Promise<void>;
  /**
   * How many machine.list reads had come back when what they show last changed (`shownSnapshot`): above 0 once one is
   * in. A wait on every read, as a tab's before it takes a gone terminal as removed, counts them from the roster.
   */
  readonly listed: number;
}

/** The shared roster's machines as this page shows them: hc's last answer with the redial grace (#904) laid over it. */
export function useMachines(connection: HcConnection, terminals: readonly Terminal[]): MachineState {
  const { roster, snapshot } = useRoster(connection);
  // Typed input waits for the clock of the host it goes to: known by the time a terminal there shows.
  const listed = snapshot.machines.views;
  useEffect(() => {
    const reached = listed.filter(({ state }) => state === "connected").map(({ name }) => name);
    hostClocks.met(connection, [undefined, ...reached]);
  }, [connection, listed]);
  const read = snapshot.machines;
  const [clock, setClock] = useState(Date.now);
  const now = read.at === undefined ? clock : Math.max(clock, read.at);
  const refresh = useCallback(() => void roster.refreshMachines(), [roster]);
  // A held machine's grace ends between reads: the page shows it offline then, not at the next read up to 10 s later.
  const ends = graceEnds(read.held, now);
  useEffect(() => {
    if (ends === undefined) return undefined;
    // A timer may fire a moment early: `now` is moved to the end itself, so the grace ends and `ends` moves on.
    const timer = setTimeout(() => setClock(Math.max(Date.now(), ends)), Math.max(0, ends - Date.now()));
    return () => clearTimeout(timer);
  }, [ends]);
  const views = useMemo(() => graceViews(read.views, read.held, now), [read, now]);
  const coreId = connection.hello.core.id;
  const coreName = useMachineName(connection);
  const reached = useMemo(() => withReach(terminals, views), [terminals, views]);
  const entries = useSteady(
    useMemo(() => machineEntries({ id: coreId, name: coreName }, views, reached), [coreId, coreName, views, reached]),
  );
  // A refused dial is not lost: hc records it as the machine's `why`, which the re-read brings in.
  const retry = useCallback(
    (machine: string) => connection.call("machine.connect", { machine }).then(refresh, refresh),
    [connection, refresh],
  );
  const remove = useCallback(
    async (machine: string) => {
      try {
        await connection.call("machine.rm", { machine });
      } finally {
        await roster.refreshMachines();
      }
    },
    [connection, roster],
  );
  return {
    entries,
    terminals: reached,
    refresh,
    listError: read.error,
    views,
    heard: read.views,
    retry,
    remove,
    listed: read.remembered === true ? 1 : read.listed,
  };
}
