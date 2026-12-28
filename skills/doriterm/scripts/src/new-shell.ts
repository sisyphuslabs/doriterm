// A shell started only to be shown in the window: one that no tab shows in the end is ended again, so
// a refused or overtaken change leaves nothing running that nobody can see.
import { localPart, type Change } from "./commit.ts";
import { readDoc, viewOf } from "./doc.ts";
import { DoritermError } from "./errors.ts";
import { compact } from "./json.ts";
import { onOf, type Rpc } from "./rpc.ts";
import { terminalHandle } from "./terminal-handle.ts";
import { parseTerminal } from "./terminals.ts";

export type NewShell = {
  readonly machine: string;
  readonly folder: string | undefined;
  readonly caller?: string | undefined;
};

/**
 * Ends the shell unless a tab shows it: the write may have landed though its reply was lost. Says
 * so when that fails, for the caller to add to what it reports.
 */
const endUnshown = async (
  rpc: Rpc,
  machine: string,
  address: string,
): Promise<string | undefined> => {
  try {
    const spaces = viewOf((await readDoc(rpc, machine)).value);
    const tabs = spaces.flatMap((space) => space.tabs);
    if (tabs.some((tab) => tab.terminals.includes(localPart(address)))) return undefined;
    await terminalHandle(rpc, address, undefined).close();
    return undefined;
  } catch (error) {
    if (!(error instanceof DoritermError)) throw error;
    return `the shell ${address} started for it may still run (${error.message})`;
  }
};

/** Starts a shell and hands its id to `show`; ends it when `show` did not put it in the window. */
export const showNewShell = async <T extends Change>(
  rpc: Rpc,
  { machine, folder, caller }: NewShell,
  show: (terminal: string) => Promise<T>,
): Promise<T> => {
  const { address } = parseTerminal(
    await rpc(
      "terminal.run",
      compact({ cwd: folder, ...onOf(machine), outlive_parent: true, caller }),
    ),
  );
  let change: T;
  try {
    change = await show(localPart(address));
  } catch (error) {
    const left = await endUnshown(rpc, machine, address);
    if (left === undefined || !(error instanceof DoritermError)) throw error;
    throw new DoritermError(error.code, `${error.message}; ${left}`, error.hint, error.kind);
  }
  if (change.written) return change;
  const left = await endUnshown(rpc, machine, address);
  return left === undefined ? change : { ...change, notes: [...change.notes, left] };
};
