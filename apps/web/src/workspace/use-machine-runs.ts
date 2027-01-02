import { machineOf } from "@doriface/protocol";
import { machineName } from "../connection/attached-name.ts";
import type { HcConnection } from "@doriface/client";
import type { Terminal, TerminalRunParams } from "@doriface/protocol";
import { useCommittedRef, useToastManager } from "@doriface/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { countAsAsked } from "../telemetry/track.ts";
import { readDisplay } from "../terminal/display.ts";
import { type Opening, openingCallsOf, openingTerminal, runWithAttach } from "../terminal/opening-attach.ts";
import { type OpeningSeen, placeable, watchOpenings } from "./opening-watch.ts";
import { endingNow } from "./session-actions.ts";
import { failureNotice, startTerminal } from "./start-on.ts";
import type { Showing } from "./showing.ts";
import type { TypeAhead } from "./use-type-ahead.ts";

/**
 * Places a started terminal; a promise it returns settles once that placement's write has. `how` is read as the pane is
 * shown, which for a split behind another is later than the run's answer: the person can have moved on by then (#4950).
 */
export type Place = (address: string, how: () => Showing) => unknown;

/** Places one start's terminal, once. */
type Arrive = (address: string) => void;

export interface MachineRuns {
  readonly newTerminalOn: (machine: string) => void;
  /**
   * New terminal with these run parameters, on this machine or the one `on` names; `place` puts it somewhere else than a
   * new tab, and `failed` runs when it did not start. `onceListed` places it as soon as the feed lists it, where nothing
   * else shows it until then: a busy disk can hold the run's answer back for seconds (#5906).
   */
  readonly start: (params: TerminalRunParams, place?: Place, failed?: () => void, onceListed?: boolean) => void;
  /**
   * Whether this page's start of the terminal at `address` has not settled yet: its run has not failed, and the tab its
   * answer places has not been saved or refused (nor skipped, for a terminal closed or ended meanwhile).
   */
  readonly opening: (address: string) => boolean;
}

/**
 * New terminal anywhere: opens it, or reports the failure in a toast, the one surface every layout shows (the phone's
 * empty screen and a hidden sidebar included), and reads machine.list again in case a machine went away. From the
 * moment it is asked for until it is placed, the keyboard is the new terminal's (`typeAhead`).
 *
 * A run whose answer the link lost may have started all the same: the feed lists its terminal, and its tab may already
 * be open. `terminals` is that feed; a live terminal with the opening's name on its machine means the start succeeded,
 * and the press that really failed while reconnecting is the one that reports (#1343).
 */
export function useMachineRuns(
  connection: HcConnection,
  opened: Place,
  refresh: () => void,
  typeAhead: TypeAhead,
  terminals: readonly Terminal[],
  /** Whether the line to the machine a run is for is down, having said why (`Lines`). */
  refused: (machine: string | null) => boolean,
  /** Ends an earlier pane's claim on the keyboard (Layout.yieldKeyboard). */
  yieldKeyboard: () => () => void,
  /** Counts the person's moves between a phone's screens (`PhoneNavigation.moves`). */
  moves: () => number,
): MachineRuns {
  const toasts = useToastManager();
  // Read when a run answers, not when it was asked: the feed may list its terminal in between.
  const fed = useCommittedRef(terminals);
  // The starts not settled yet, by the name each gives its terminal, with what the feed showed of that terminal meanwhile.
  const [inFlight, setInFlight] = useState<ReadonlyMap<string, OpeningSeen>>(new Map());
  watchOpenings(inFlight, terminals, endingNow);
  const settle = useCallback((name: string | undefined): void => {
    if (name === undefined) return;
    setInFlight((prev) => {
      const next = new Map(prev);
      next.delete(name);
      return next;
    });
  }, []);
  // What places each start that does not wait for its answer, by the name the feed will list its terminal under.
  const [onListed] = useState(() => new Map<string, { readonly machine: string | null; readonly place: Arrive }>());
  useEffect(() => {
    if (onListed.size === 0) return;
    for (const { name, state, address } of terminals) {
      if (name == null || state !== "live") continue;
      const waiting = onListed.get(name);
      if (waiting !== undefined && waiting.machine === (machineOf(address) ?? null)) waiting.place(address);
    }
  }, [onListed, terminals]);
  const live = useCallback(
    (opening: Opening): string | null => {
      const found = fed.current.find(
        (terminal) =>
          terminal.state === "live" &&
          terminal.name === opening.name &&
          (machineOf(terminal.address) ?? null) === opening.machine,
      );
      return found?.address ?? null;
    },
    [fed],
  );
  // A run that answers after the workspace closed starts nothing here: no tab, no handing over of held keys (which would
  // wait for a view that never mounts), no toast.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // The placement current when a start is asked for, as a closure of that render: by the time the run answers, the
  // terminal is listed (shown alone in a transient tab), and a later placement would find it there and write no tab.
  const openedNow = useCommittedRef(opened);
  const start = useCallback(
    (params: TerminalRunParams, place: Place = openedNow.current, failed?: () => void, onceListed = false): void => {
      if (refused(params.on ?? null)) return failed?.();
      const core = machineName(connection);
      const giveBack = yieldKeyboard();
      const askedAt = moves();
      const hold = typeAhead.hold();
      const counting = countAsAsked();
      const display = readDisplay(document.documentElement);
      const opening = openingTerminal(params);
      const seen: OpeningSeen = { live: false, ended: false };
      if (opening !== null) setInFlight((prev) => new Map(prev).set(opening.name, seen));
      // Placed either way, unless it was closed or ended before the run answered (#2913): its tab would wait for a terminal
      // that is gone. Claimed (its view takes the keyboard) only while the keyboard is still the new terminal's.
      let arrived = false;
      const placed: Arrive = (address) => {
        // The feed and the answer both tell of it, in either order.
        if (arrived) return;
        arrived = true;
        if (opening !== null) onListed.delete(opening.name);
        if (!placeable(seen, fed.current, address, endingNow)) {
          settle(opening?.name);
          return typeAhead.release(hold);
        }
        const how = (): Showing => ({
          select: moves() === askedAt && !typeAhead.left(hold, address),
          claims: typeAhead.holds(hold, address),
        });
        const saving = counting(() => place(address, how));
        typeAhead.deliver(hold, address);
        void Promise.resolve(saving).finally(() => settle(opening?.name));
      };
      if (onceListed && opening !== null) onListed.set(opening.name, { machine: opening.machine, place: placed });
      void startTerminal(
        (run) => runWithAttach(connection, openingCallsOf(connection), run, display, opening),
        params,
        core,
      ).then((started) => {
        if (opening !== null) onListed.delete(opening.name);
        if (!mounted.current) return settle(opening?.name);
        if (started.ok) return placed(started.address);
        const openedAnyway = opening === null ? null : live(opening);
        if (openedAnyway !== null) return placed(openedAnyway);
        settle(opening?.name);
        if (typeAhead.holds(hold, "")) giveBack();
        typeAhead.release(hold);
        toasts.add({ type: "error", ...failureNotice(started.failure, connection.closed, core) });
        failed?.();
        return refresh();
      });
    },
    [connection, fed, live, onListed, openedNow, moves, refresh, refused, settle, toasts, typeAhead, yieldKeyboard],
  );
  const newTerminalOn = useCallback((machine: string): void => start({ on: machine }), [start]);
  const opening = useCallback(
    (address: string): boolean => {
      const name = terminals.find((terminal) => terminal.address === address)?.name;
      return name !== undefined && name !== null && inFlight.has(name);
    },
    [inFlight, terminals],
  );
  return useMemo(() => ({ newTerminalOn, start, opening }), [newTerminalOn, start, opening]);
}
