import type { Terminal } from "@doriface/protocol";
import { useEffect } from "react";
import { trackAgentTerminals } from "../telemetry/track.ts";
import { isAgentSession } from "./agent-kind.ts";
import { AgentsGroup } from "./agents-group.tsx";
import { RAIL_PAD, SidebarSplit } from "./sidebar-split.tsx";
import { useMachinesContext } from "../roster/use-machines.ts";
import { SpacesGroup } from "./spaces-group.tsx";
import { TerminalsLoadError } from "./terminals-load-error.tsx";

export interface AgentListsProps {
  readonly terminals: readonly Terminal[];
  readonly active: string | null;
  readonly onOpen: (address: string) => void;
  /** The desktop sidebar dragged narrow: glyphs and avatars only. */
  readonly rail?: boolean;
  /** False on the phone, whose screen title already says "Agents". */
  readonly heading?: boolean;
  /** The sidebar filter's query: only rows whose labels match it are listed. */
  readonly query?: string;
}

/** The phone's Agents list: the agents its screen is titled for; the spaces have their own tab. */
export function AgentLists({ terminals, active, onOpen, rail = false, heading = true, query = "" }: AgentListsProps) {
  // Nothing until the terminal list is in: the agents then draw in their final place, so nothing already drawn moves.
  const { terminalsLoaded, terminalsError, retryTerminals } = useMachinesContext();
  // How many agent terminals the list shows: a count for the day's most, never which agents they are.
  const agents = terminals.filter((terminal) => terminal.state === "live" && isAgentSession(terminal)).length;
  useEffect(() => {
    if (terminalsLoaded) trackAgentTerminals(agents);
  }, [agents, terminalsLoaded]);
  if (!terminalsLoaded && terminalsError !== null)
    return <TerminalsLoadError cause={terminalsError} onRetry={retryTerminals} />;
  if (!terminalsLoaded) return <div aria-busy="true" className="px-2 pb-3" />;
  return (
    <div className="flex flex-col gap-4 px-2 pb-3">
      <AgentsGroup terminals={terminals} active={active} onOpen={onOpen} rail={rail} heading={heading} query={query} />
    </div>
  );
}

/** The phone's Spaces list: the spaces under their machines, each row opening its space's screen. */
export function PhoneSpaceLists({ onOpen }: { readonly onOpen: (address: string) => void }) {
  const { terminalsLoaded, terminalsError, retryTerminals } = useMachinesContext();
  if (!terminalsLoaded && terminalsError !== null)
    return <TerminalsLoadError cause={terminalsError} onRetry={retryTerminals} />;
  if (!terminalsLoaded) return <div aria-busy="true" className="px-2 pb-3" />;
  return (
    <div className="px-2 pb-3">
      <SpacesGroup onOpen={onOpen} phone />
    </div>
  );
}

/** The desktop sidebar's lists as herdr-app lays them out: Spaces on top, Agents docked at the bottom, a divider between. */
export function SidebarLists({
  terminals,
  active,
  onOpen,
  rail = false,
  query = "",
}: Omit<AgentListsProps, "heading">) {
  const { terminalsLoaded, terminalsError, retryTerminals } = useMachinesContext();
  // On the rail the end of a list is a row's end, so a list scrolled to its end still shows whole rows (#3001).
  const pad = rail ? RAIL_PAD : "px-2 pb-3";
  // A first answer that failed is said once, in place of the lists, not as a load that never ends (#819).
  const waiting =
    terminalsError === null ? (
      <div aria-busy="true" className={pad} />
    ) : (
      <TerminalsLoadError cause={terminalsError} onRetry={retryTerminals} />
    );
  return (
    <SidebarSplit
      rail={rail}
      spaces={
        terminalsLoaded ? (
          <div className={pad}>
            <SpacesGroup onOpen={onOpen} rail={rail} query={query} filterable />
          </div>
        ) : (
          waiting
        )
      }
      agents={
        terminalsLoaded ? (
          <div className={pad}>
            <AgentsGroup terminals={terminals} active={active} onOpen={onOpen} rail={rail} query={query} />
          </div>
        ) : (
          <div aria-busy="true" className={pad} />
        )
      }
    />
  );
}
