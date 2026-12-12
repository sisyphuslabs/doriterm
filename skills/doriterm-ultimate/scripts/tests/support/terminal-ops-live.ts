import { join } from "node:path";
import type { Roots } from "../../endpoint/pty/paths.ts";
import { coreError } from "../../src/errors.ts";
import { hcClient } from "../../src/hc/client.ts";
import { rawOf, text } from "../../src/json.ts";
import { SOCKETS_ENV, STATE_FOLDER } from "../../src/bunshin/wire.ts";
import { asHcAnswers, terminalRow } from "./hc-shapes.ts";
import { drain, ended, endGroup, type Proc, startShell } from "./local-procs.ts";
import { scratchDir, socketDir } from "./scratch.ts";

export const PTY_MAIN = join(import.meta.dir, "terminal-ops-pty-main.ts");

/** An hc core whose terminal.run really runs the line under sh, with HC_TERMINAL_ID set. */
export const liveCore = () => {
  const home = scratchDir();
  const xdg = join(home, "xdg");
  const roots: Roots = { state: join(xdg, STATE_FOLDER), sockets: socketDir() };
  const terminals = new Map<string, { readonly proc: Proc; printed: string }>();
  let next = 7;
  const find = (terminal: unknown) => {
    const address = text(rawOf(terminal), "terminal") ?? "";
    const found = terminals.get(address);
    if (found === undefined) throw coreError("not_found", `no terminal ${address}`);
    return { address, ...found, found };
  };
  const hc = hcClient(
    asHcAnswers(async (method, params) => {
      if (method === "terminal.run") {
        const address = `t${next++}`;
        const proc = startShell(text(rawOf(params), "line") ?? "", home, home, {
          HC_TERMINAL_ID: address,
          XDG_STATE_HOME: xdg,
          [SOCKETS_ENV]: roots.sockets,
        });
        const entry = { proc, printed: "" };
        terminals.set(address, entry);
        void drain(proc.stderr, (chunk) => {
          entry.printed += chunk;
        });
        void drain(proc.stdout, () => {});
        return terminalRow(address);
      }
      if (method === "terminal.get") {
        const { address, proc } = find(params);
        return terminalRow(address, { state: ended(proc) ? "finished" : "live" });
      }
      if (method === "terminal.read") {
        return { complete: true, how: "screen", text: find(params).printed };
      }
      if (method === "terminal.kill") {
        const { address, proc } = find(params);
        endGroup(proc);
        return terminalRow(address, { state: "finished" });
      }
      throw coreError("hc_error", `the live core has no ${method}`);
    }),
  );
  const procOf = (address: string): Proc => find({ terminal: address }).proc;
  return { hc, roots, procOf, all: () => [...terminals.values()].map((each) => each.proc) };
};
