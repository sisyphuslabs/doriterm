import type { Terminal } from "@doriface/protocol";
import { isShell, machineOf } from "../workspace/model.ts";
import { capped, programOf, scriptOf, stripControls, unwrapped } from "./command-label.ts";

/** hc's reason for a terminal nothing ran any more after its machine restarted. */
export const STOPPED_BY_RESTART = "stopped_by_restart";

/**
 * hc's reasons for a program that did not end by itself but went with its core or machine (hc-api.ts `reason`): what a
 * restart leaves behind. A program that exited, was killed or died by a signal ended for its own reasons and stays out.
 */
const WENT_WITH_ITS_MACHINE: ReadonlySet<string> = new Set([
  STOPPED_BY_RESTART,
  "server_stop",
  "host_shutdown",
  "holder_lost",
]);

const AGENTS: ReadonlySet<string> = new Set(["omo", "claude", "codex", "opencode"]);

export interface Restorable {
  readonly address: string;
  /** The terminal's name when hc has one, else its program: the row's title, as the mockup's "api · bun run dev". */
  readonly name: string;
  readonly machine: string | undefined;
  readonly folder: string;
  readonly command: readonly string[];
  readonly endedMs: number | null;
  /** Where it sat in the layout, in words, when a tab showed it. */
  readonly place?: string;
  /** A bare shell or an agent session resumes by itself; anything else is typed at the prompt, never sent. */
  readonly rerun: boolean;
}

/** An option that only sets a shell up: not `-c` with its command attached, nor `--command=...`. */
const setsUp = (word: string): boolean => word.startsWith("-") && !word.includes("=") && !/^-[^-]*c/i.test(word);

/** Whether running it again repeats nothing: an agent, or a shell given no script or command. */
export function rerunsSafely(argv: readonly string[]): boolean {
  const command = unwrapped(argv);
  const [program = "", ...rest] = command;
  if (AGENTS.has(program)) return true;
  const script = scriptOf(command);
  if (script === undefined) return isShell(program) && rest.every(setsUp);
  return !/[;&|<>`$()\n]/.test(script) && rerunsSafely(script.split(" "));
}

export function restorable(
  terminals: readonly Terminal[],
  placeOf: (address: string) => string | undefined = () => undefined,
): readonly Restorable[] {
  return terminals
    .filter((terminal) => WENT_WITH_ITS_MACHINE.has(terminal.reason ?? ""))
    .map((terminal) => {
      const place = placeOf(terminal.address);
      const row: Restorable = {
        address: terminal.address,
        name: capped(stripControls(terminal.name ?? terminal.title ?? programOf(terminal.argv))),
        machine: machineOf(terminal.address),
        folder: terminal.cwd,
        command: terminal.argv,
        endedMs: terminal.finished_ms ?? null,
        rerun: rerunsSafely(terminal.argv),
      };
      return place === undefined ? row : Object.assign(row, { place });
    });
}
