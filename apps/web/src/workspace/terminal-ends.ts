import type { HcConnection } from "@doriface/client";
import type { Terminal } from "@doriface/protocol";
import { closesTab, type TerminalEnd, type TerminalEndFacts } from "../terminal/terminal-end.ts";
import { recordFinished } from "./ended-notice.ts";
import { afterEnd, expectToGo } from "./session-actions.ts";
import { afterGrace } from "./use-dead-panes.ts";

export type OnTerminalEnd = (address: string, end: TerminalEnd, started: boolean, facts?: TerminalEndFacts) => void;

/** What becomes of a pane whose terminal ended. */
export function terminalEnds(
  connection: HcConnection,
  terminals: readonly Terminal[],
  {
    dropEnded,
    dropClosed,
  }: { readonly dropEnded: (address: string) => void; readonly dropClosed: (address: string) => void },
): OnTerminalEnd {
  return (address, end, started, facts) => {
    // An End of this session drops its pane only once it has removed the terminal (see afterEnd), and a program that
    // ended in its first seconds before it started keeps its pane for the just-born grace, so its failure shows
    // (afterGrace); a shell the person used goes at once, whatever its exit status (#3844).
    if (!closesTab(end)) return;
    if (end !== "finished") expectToGo(address);
    // The person closed the view that said it ended: its pane goes now, whatever an earlier drop met (#2986).
    if (end === "closed") return dropClosed(address);
    if (end === "finished") recordFinished(connection, address, facts);
    const created = terminals.find((terminal) => terminal.address === address)?.created_ms;
    afterGrace(created, started, () => afterEnd(address, () => dropEnded(address)));
  };
}
