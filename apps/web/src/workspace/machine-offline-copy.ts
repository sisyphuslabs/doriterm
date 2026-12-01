import type { Terminal } from "@doriface/protocol";
import type { TerminalsState } from "../roster/terminals-state.ts";
import { machineOf } from "./model.ts";

const SHOWS_AGAIN = "This window shows them again as soon as the relay reaches it.";

/**
 * How many of a machine's terminals were still running when it dropped; undefined until the core's first answer, so an
 * unknown count never reads as none (DESIGN.md: an unknown state never reads as empty).
 */
export function stillRunning(state: TerminalsState, machine: string): number | undefined {
  if (!state.loaded) return undefined;
  return state.terminals.filter(
    (terminal: Terminal) => machineOf(terminal.address) === machine && terminal.finished_ms == null,
  ).length;
}

/** What an unreachable machine's pane says about its work: it is still running there, never gone. */
export function stillRunningDetail(running: number | undefined): string {
  if (running === 1)
    return "Its terminal is still running there. This window shows it again as soon as the relay reaches it.";
  if (running === undefined || running === 0) return `Its terminals keep running there. ${SHOWS_AGAIN}`;
  return `Its ${running} terminals are still running there. ${SHOWS_AGAIN}`;
}

const RELATIVE = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
const STEPS: readonly (readonly [Intl.RelativeTimeFormatUnit, number])[] = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
];

/** "Last contact 4 minutes ago": the time the machine stopped answering, in words; under a minute reads "just now". */
export function lastContact(sinceMs: number, nowMs: number): string {
  const age = Math.max(0, nowMs - sinceMs);
  const step = STEPS.find(([, size]) => age >= size);
  if (step === undefined) return "Last contact just now";
  const [unit, size] = step;
  return `Last contact ${RELATIVE.format(-Math.floor(age / size), unit)}`;
}
