import type { HcEvent, Terminal } from "@doriface/protocol";
import type { UsageRecorder } from "./usage-counts.ts";

/** What a watch over this host's core hears: every terminal when it lists them, then each event. */
export interface CoreObserver {
  listed(terminals: readonly Terminal[]): void;
  event(event: HcEvent): void;
}

/** One of this machine's terminals, not an added machine's (`box/t3`). */
const isOwn = (address: string): boolean => !address.includes("/");

/** A live terminal whose program reports its state (OSC 7501), as agents do; which agent it is is never read. */
const runsAgent = (terminal: Pick<Terminal, "state" | "reported" | "status">): boolean =>
  terminal.state === "live" && (terminal.reported === true || (terminal.status ?? null) !== null);

/**
 * The day's terminal counts from this host's own core: each terminal started on this machine; each one another
 * machine's terminal started here (its parent is that machine's, `box/t3`), which is a run on behalf of another member;
 * and how many of this machine's terminals run an agent at once. Added machines' terminals are theirs to count.
 */
export function coreUsage(usage: UsageRecorder): CoreObserver {
  const agents = new Set<string>();
  const follow = (address: string, agent: boolean): void => {
    if (agent) agents.add(address);
    else agents.delete(address);
  };
  return {
    listed(terminals) {
      agents.clear();
      for (const terminal of terminals) if (isOwn(terminal.address)) follow(terminal.address, runsAgent(terminal));
      usage.agentTerminals(agents.size);
    },
    event(event) {
      const address = event.terminal;
      if (address === undefined || event.machine !== undefined || !isOwn(address)) return;
      switch (event.type) {
        case "created":
          usage.count("terminals_started");
          if (event.data.parent?.includes("/") === true) usage.count("mesh_runs");
          follow(address, runsAgent(event.data));
          break;
        case "restarted":
          follow(address, runsAgent(event.data));
          break;
        case "status":
          follow(address, event.data.reported || event.data.status !== null);
          break;
        case "finished":
        case "lost":
        case "removed":
          follow(address, false);
          break;
        default:
          return;
      }
      usage.agentTerminals(agents.size);
    },
  };
}
