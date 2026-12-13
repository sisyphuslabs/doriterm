import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endAgent } from "./agents.ts";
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

/**
 * An omo agent with 120 lines of history, more than a screen holds, taking its steps from a fifo. Asking, it draws
 * `footer` rows (`FOOTER-1`...) under its prompt and moves the cursor back up to the prompt, as Claude Code's input box
 * and status line do. The agent holds the fifo open for reading and writing from its start, so a step written while it
 * still prints the last one waits in the fifo instead of blocking the test's synchronous write until the agent reads
 * again, and the agent never reads an end of file between steps.
 */
export function startScrolledAgent(footer: readonly string[]): ScrolledAgent {
  const dir = mkdtempSync(join(tmpdir(), "df-scrolled-"));
  const fifo = join(dir, "steps");
  execFileSync("mkfifo", [fifo]);
  const below = footer.length === 0 ? "" : `\\r\\n${footer.join("\\r\\n")}\\033[${footer.length}A\\033[17G`;
  const script = [
    osc("state=working:app=demo-agent"),
    `i=1; while [ $i -le 120 ]; do printf 'line-%03d\\n' $i; i=$((i+1)); done; n=0`,
    `exec 3<> ${fifo}`,
    "while read -r step <&3; do case $step in" +
      ` ask) ${osc("state=blocked:kind=permission:app=demo-agent")}; printf 'Continue? [Y/n] ${below}';;` +
      ` work) ${osc("state=working:app=demo-agent")}; n=$((n+1));` +
      ` i=1; while [ $i -le 30 ]; do printf '\\r\\nout-%d-%02d' $n $i; i=$((i+1)); done;;` +
      " esac; done",
  ].join("; ");
  const name = `scrolled-${footer.length}-${crypto.randomUUID().slice(0, 6)}`;
  const started: unknown = JSON.parse(hcOn("host", ["run", "--bg", "--name", name, "--", "sh", "-c", script]));
  if (typeof started !== "object" || started === null || !("address" in started)) throw new Error("no address");
  const address = String(started.address);
  return {
    name,
    address,
    step: (next) => writeFileSync(fifo, `${next}\n`),
    end: () => {
      endAgent("host", address);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
