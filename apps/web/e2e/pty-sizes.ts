import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hcOn } from "./machine-switch.ts";

/**
 * A terminal on the host core whose program writes the pty's size to a file each time the pty takes one (from #3499):
 * each size is one SIGWINCH, and a trapped signal ends `wait` at once, so no size waits on a sleep. The sizes read as
 * "rows cols". The caller ends the terminal.
 */
export function sizeLogger(name: string): { readonly address: string; readonly sizes: () => readonly string[] } {
  const log = join(realpathSync(mkdtempSync(join(tmpdir(), `${name}-pty-`))), "sizes");
  const script = `trap 'stty size >> ${log}' WINCH; stty size > ${log}; while :; do sleep 60 & wait $!; done`;
  const out = hcOn("host", ["run", "--bg", "--name", name, "--label", "space=api", "--", "sh", "-c", script]);
  const answer: unknown = JSON.parse(out);
  if (typeof answer !== "object" || answer === null || !("address" in answer)) throw new Error(out);
  const address = String(answer.address);
  const sizes = (): readonly string[] =>
    readFileSync(log, "utf8")
      .split("\n")
      .filter((line) => /^\d+ \d+$/.test(line));
  return { address, sizes };
}
