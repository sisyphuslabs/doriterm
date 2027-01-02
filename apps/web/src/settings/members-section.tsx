import { rowListClass, rowReachClass } from "../appearance/row-classes.ts";
import { Button, Notice, SettingRow, TechnicalDetails, cn, RetryButton } from "@doriface/ui";
import { Monitor, Server } from "lucide-react";
import type { ReactNode } from "react";
import type { MemberEntry } from "../connection/mesh-connections.ts";
import { connectionStore, useConnectionSettings, useMeshMembers } from "../connection/store.ts";
import { rowAction, summarizeMembers, memberProblem } from "./member-row.ts";
import { ResumeReason } from "./resume-reason.tsx";
import { showMachine } from "../mesh/membership-state.ts";

const WORDS: Readonly<Record<MemberEntry["state"]["phase"], string>> = {
  open: "Connected",
  connecting: "Connecting",
  unconfigured: "Not set up",
  "host-failed": "Did not start",
  failed: "Offline",
};

function title(icon: ReactNode, name: string) {
  return (
    <span className="flex min-w-0 items-center gap-2 [&_svg:not([data-slot=spinner])]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground">
      {icon}
      <span title={name} className="truncate">
        {name}
      </span>
    </span>
  );
}

function stateLine(entry: MemberEntry): ReactNode {
  const { state } = entry;
  const problem = memberProblem(state.phase);
  // A session being carried on over a new socket is not connected yet: the row says what the status bar says (#2424).
  const word = state.phase === "open" && state.resuming === true ? "Reconnecting" : WORDS[state.phase];
  return (
    <>
      <span className={cn(problem && "text-status-blocked-text")}>{word}</span>
      <ResumeReason state={state} />
      {state.phase === "failed" ? (
        <TechnicalDetails details={state.error.message} label={entry.target.hostName || entry.target.hostId} />
      ) : null}
      {state.phase === "host-failed" ? (
        <TechnicalDetails details={state.failure.details} label={entry.target.hostName || entry.target.hostId} />
      ) : null}
    </>
  );
}

/** The connection rows, apart from the screen that decides to show them, so a two-machine list can be rendered (#1170). */
export function MemberConnections({
  members,
  selectedHostId,
}: {
  readonly members: readonly MemberEntry[];
  readonly selectedHostId: string;
}) {
  return (
    // Named so a screen reader can tell this list from the Machines list under it (#1170).
    <ul aria-label="Connections" className={cn("flex flex-col divide-y divide-border", rowListClass)}>
      {members.map((entry) => {
        const action = rowAction(entry.target.hostId, entry.state.phase, selectedHostId);
        return (
          <li key={entry.target.hostId}>
            <SettingRow
              className="border-b-0"
              inline
              title={title(
                entry.target.hostId === selectedHostId ? <Monitor aria-hidden /> : <Server aria-hidden />,
                entry.target.hostName === "" ? entry.target.hostId : entry.target.hostName,
              )}
              description={stateLine(entry)}
              control={
                action === "retry" ? (
                  <RetryButton
                    onRetry={async () => {
                      connectionStore.retry(entry.target.hostId);
                    }}
                  />
                ) : action === null ? null : (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      void showMachine(entry.target.hostId);
                    }}
                  >
                    Switch to this machine
                  </Button>
                )
              }
            />
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Every machine this app holds its own connection to, each with that connection's own state.
 *
 * The list is the point: a machine that is down is a row saying so, never the whole screen saying it is not connected. It
 * appears only once there is more than one machine to tell apart; with a single machine the sections below already say
 * everything about it.
 */
export function MembersSection() {
  const members = useMeshMembers();
  const selectedHostId = useConnectionSettings().hostId;
  const summary = summarizeMembers(members);
  if (!summary.listed) return null;
  return (
    <div className={cn("flex flex-col gap-3", rowReachClass)}>
      <MemberConnections members={members} selectedHostId={selectedHostId} />
      {summary.open === summary.total ? null : (
        <Notice tone="info" title="One machine down is one machine down">
          Each machine has its own connection, so the others stay usable while one is away.
        </Notice>
      )}
    </div>
  );
}
