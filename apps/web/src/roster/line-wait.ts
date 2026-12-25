import { useToastManager, type Waiting } from "@doriface/ui";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { offlineReason } from "./machine-state.ts";

/**
 * How long a line has been down before what waits for it looks off (#5085). It is off from the first moment; a drop that
 * is over sooner changes no button under the person's finger. A line back for less than this has not held: its next drop
 * goes on with the same outage, so one that flaps does not keep its buttons looking ready.
 */
export const LOOKS_OFF_MS = 1_500;

/** One line as last seen: why it is down (null: up), when its outage began, and when it last came back. */
export interface Line {
  readonly why: string | null;
  readonly since: number;
  readonly back: number;
}

/** The lines after they read `now` as in `down` (why each is down, or null). One first seen down has no drop to wait out. */
export function stepLines(
  held: ReadonlyMap<string, Line>,
  down: ReadonlyMap<string, string | null>,
  now: number,
): ReadonlyMap<string, Line> {
  return new Map(
    [...down].map(([line, why]): [string, Line] => {
      const was = held.get(line) ?? { why, since: -Infinity, back: -Infinity };
      if (why === null) return [line, was.why === null ? was : { ...was, why, back: now }];
      const goesOn = was.why !== null || now - was.back < LOOKS_OFF_MS;
      return [line, { why, since: goesOn ? was.since : now, back: was.back }];
    }),
  );
}

/** What an action on that line waits for at `now`; null while the line is up. */
export const waitOf = (line: Line | undefined, now: number): Waiting | null =>
  line === undefined || line.why === null ? null : { why: line.why, looksOff: now - line.since >= LOOKS_OFF_MS };

/** The name of this page's own line, beside the machines' names. */
export const OWN_LINE = "";

/** What a start on `machine` (null: this core) waits for: this page's own line carries every machine's. */
export function waitOn(waits: ReadonlyMap<string, Waiting | null>, machine: string | null): Waiting | null {
  const wait = waits.get(OWN_LINE) ?? waits.get(machine ?? OWN_LINE);
  // A machine that is not listed has no line at all.
  return wait === undefined ? { why: offlineReason(), looksOff: true } : wait;
}

/** Every line's wait as of now: `down` names each line and why it is down, or null. */
function useLineWaits(down: ReadonlyMap<string, string | null>): ReadonlyMap<string, Waiting | null> {
  const key = JSON.stringify([...down]);
  const [held, setHeld] = useState(() => ({ key, lines: stepLines(new Map(), down, Date.now()) }));
  if (held.key !== key) setHeld({ key, lines: stepLines(held.lines, down, Date.now()) });
  const { lines } = held;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    // The next line still drawn as ready whose drop is, or will be, old enough; none left draws nothing again.
    const due = Math.min(
      ...[...lines.values()]
        .filter((line) => line.why !== null && now - line.since < LOOKS_OFF_MS)
        .map((line) => line.since + LOOKS_OFF_MS),
    );
    if (due === Infinity) return undefined;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, due - Date.now()));
    return () => clearTimeout(timer);
  }, [lines, now]);
  return useMemo(() => new Map([...lines].map(([name, line]) => [name, waitOf(line, now)])), [lines, now]);
}

/** The lines as the workspace's controls ask them: null names this core. */
export interface Lines {
  /** What a control that needs this machine's line waits for, or null while it can run. */
  readonly of: (machine: string | null) => Waiting | null;
  /** True while the line is down, having told the person why: what was asked for is not started, now or later. */
  readonly refused: (machine: string | null) => boolean;
}

const WAIT_TOAST = "line-wait";

/** The one owner of what waits for a line, for every control that starts a terminal and for their handlers (#5085). */
export function useLineOwner(down: ReadonlyMap<string, string | null>): Lines {
  const { add, close } = useToastManager();
  const waits = useLineWaits(down);
  const allUp = [...waits.values()].every((wait) => wait === null);
  useEffect(() => {
    if (allUp) close(WAIT_TOAST);
  }, [allUp, close]);
  return useMemo(
    () => ({
      of: (machine) => waitOn(waits, machine),
      refused: (machine) => {
        const wait = waitOn(waits, machine);
        // One notice however often it is pressed: the same id shows the reason again in place.
        if (wait !== null) add({ id: WAIT_TOAST, type: "warning", title: wait.why });
        return wait !== null;
      },
    }),
    [waits, add],
  );
}

export const LinesContext = createContext<Lines>({ of: () => null, refused: () => false });

export const useLines = (): Lines => useContext(LinesContext);

/**
 * Why this page reaches no machine at all, once that has lasted long enough to look so; else null. What was last read of
 * the machines is no news then, so no list claims a live connection (#476).
 */
export function useCutOff(): string | null {
  const own = useLines().of(null);
  return own?.looksOff === true ? own.why : null;
}
