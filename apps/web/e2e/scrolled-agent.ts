import { execFileSync } from "node:child_process";
import { closeSync, constants, mkdtempSync, openSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { endAgent } from "./agents.ts";
import { removeTerminal, stateOn } from "./ended-terminal.ts";
import { hcOn } from "./machine-switch.ts";

/** An OSC 7501 status report, as an agent writes it. */
const osc = (fields: string): string => `printf '\\033]7501;${fields}\\033\\\\'`;

/**
 * What a scrolled agent does next: `ask` blocks on `Continue? [Y/n] ` with the cursor after it, and the n-th `work`
 * reports working again and prints 30 lines, `out-<n>-01`..`out-<n>-30`. It prints nothing while it asks: output after
 * a blocked report leaves the agent shown as working, with no answer up.
 */
type Step = "ask" | "work";

export interface ScrolledAgent {
  readonly name: string;
  readonly address: string;
  readonly step: (next: Step) => void;
  readonly end: () => void;
}

/** The fifo's writing end, opened without waiting: with no reader the open fails at once (ENXIO), read as undefined. */
function openWriter(fifo: string): number | undefined {
  try {
    return openSync(fifo, constants.O_WRONLY | constants.O_NONBLOCK);
  } catch (error) {
    if (Reflect.get(Object(error), "code") === "ENXIO") return undefined;
    throw error;
  }
}

/** Ends the agent's terminal and removes it, whether its program still runs or has already exited. */
function removeAgent(address: string): void {
  if (stateOn("host", address) === "live") endAgent("host", address);
  else removeTerminal("host", address);
}

/**
 * An omo agent with 120 lines of history, more than a screen holds, taking its steps from a fifo. Asking, it draws
 * `footer` rows (`FOOTER-1`...) under its prompt and moves the cursor back up to the prompt, as Claude Code's input box
 * and status line do. The agent holds the fifo open for reading and writing from its start, so a step written while it
 * still prints the last one waits in the fifo, and it never reads an end of file between steps. The fifo's path has a
 * space in it, as a home folder can, and reaches the script as its argument. Resolves once the agent reads the fifo; a
 * step, and the start, fail at once with the agent's state when no process reads it, never blocking the test runner.
 */
export async function startScrolledAgent(footer: readonly string[]): Promise<ScrolledAgent> {
  const dir = mkdtempSync(join(tmpdir(), "df scrolled-"));
  const fifo = join(dir, "steps");
  const below = footer.length === 0 ? "" : `\\r\\n${footer.join("\\r\\n")}\\033[${footer.length}A\\033[17G`;
  const script = [
    osc("state=working:app=demo-agent"),
    `i=1; while [ $i -le 120 ]; do printf 'line-%03d\\n' $i; i=$((i+1)); done; n=0`,
    `exec 3<> "$1"`,
    "while read -r step <&3; do case $step in" +
      ` ask) ${osc("state=blocked:kind=permission:app=demo-agent")}; printf 'Continue? [Y/n] ${below}';;` +
      ` work) ${osc("state=working:app=demo-agent")}; n=$((n+1));` +
      ` i=1; while [ $i -le 30 ]; do printf '\\r\\nout-%d-%02d' $n $i; i=$((i+1)); done;;` +
      " esac; done",
  ].join("; ");
  const name = `scrolled-${footer.length}-${crypto.randomUUID().slice(0, 6)}`;
  let address: string | undefined;
  try {
    execFileSync("mkfifo", [fifo]);
    const out = hcOn("host", ["run", "--bg", "--name", name, "--", "sh", "-c", script, "scrolled-agent", fifo]);
    const started: unknown = JSON.parse(out);
    if (typeof started !== "object" || started === null || !("address" in started)) throw new Error(out);
    const at = String(started.address);
    address = at;
    const unread = (): Error => new Error(`no process reads ${fifo}: the agent is ${stateOn("host", at)}`);
    const reading = (): boolean => {
      const writer = openWriter(fifo);
      if (writer !== undefined) closeSync(writer);
      else if (stateOn("host", at) !== "live") throw unread();
      return writer !== undefined;
    };
    await expect.poll(reading, { message: "the agent reads its steps", timeout: 15_000 }).toBe(true);
    return {
      name,
      address: at,
      step: (next) => {
        const writer = openWriter(fifo);
        if (writer === undefined) throw unread();
        try {
          writeSync(writer, `${next}\n`);
        } finally {
          closeSync(writer);
        }
      },
      end: () => {
        removeAgent(at);
        rmSync(dir, { recursive: true, force: true });
      },
    };
  } catch (error) {
    if (address !== undefined) removeAgent(address);
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}
