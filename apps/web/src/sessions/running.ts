import type { Terminal } from "@doriface/protocol";
import type { AgentStatus } from "@doriface/ui";
import { statusRank } from "@doriface/ui";
import { agentStatus } from "../workspace/attention.ts";
import { capped, stripControls } from "./command-label.ts";
import { machineOf, terminalTitle } from "../workspace/model.ts";

export interface Running {
  readonly address: string;
  readonly title: string;
  readonly where: string;
  readonly status: AgentStatus;
  readonly startedMs: number;
}

/** The terminals running now, the one that needs you first, as the sidebar orders them (mockup 07, "Running now"). */
export function running(
  terminals: readonly Terminal[],
  spaceOf: (address: string) => string | undefined,
): readonly Running[] {
  return terminals
    .filter((terminal) => terminal.state === "live")
    .map((terminal) => {
      const status = agentStatus(terminal);
      const parts = [spaceOf(terminal.address), machineOf(terminal.address) ?? "this machine"].filter(Boolean);
      return {
        address: terminal.address,
        title: capped(stripControls(terminalTitle(terminal))),
        where: parts.join(" \u00b7 "),
        status,
        startedMs: terminal.created_ms,
      };
    })
    .toSorted((a, b) => statusRank(a.status) - statusRank(b.status));
}
