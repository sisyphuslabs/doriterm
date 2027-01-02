import { rowListClass } from "../appearance/row-classes.ts";
import { Button, SettingRow, TechnicalDetails, formatAge, cn } from "@doriface/ui";
import { Monitor, Server } from "lucide-react";
import type { MemberEntry } from "../connection/mesh-connections.ts";
import type { ConnectionState } from "../connection/store.ts";
import { sortedMachines } from "./machine-choice.ts";
import { ResumeReason } from "./resume-reason.tsx";
import { AgentSkill } from "./agent-skill-line.tsx";
import { measuredConnection, useHostRoundTrip } from "./use-host-round-trip.ts";

export function MeshDevice({
  name,
  mesh,
  fingerprint,
  installed,
  entries,
  onLeave,
}: {
  readonly name: string;
  readonly mesh: string;
  readonly fingerprint: string;
  readonly installed: boolean;
  readonly entries: readonly MemberEntry[];
  readonly onLeave: () => void;
}) {
  const online = entries.filter(({ state }) => state.phase === "open" && state.resuming !== true).length;
  return (
    <SettingRow
      title={name}
      description={
        <>
          <span className="block">{installed ? "Home-screen app" : "Browser"}</span>
          <span className="block">{`Member of ${mesh} · ${online} ${online === 1 ? "machine" : "machines"} online`}</span>
          <details className="mt-1">
            <summary className="cursor-pointer">Details</summary>
            <span data-selectable className="font-mono [overflow-wrap:anywhere]">
              {fingerprint}
            </span>
          </details>
        </>
      }
      control={<Button onClick={onLeave}>Leave this mesh</Button>}
    />
  );
}

function stateOf(entry: MemberEntry): string {
  switch (entry.state.phase) {
    case "open":
      // A session being carried on over a new socket is not online yet: the row says what the status bar says (#2421).
      return entry.state.resuming === true ? "Reconnecting" : "Online";
    case "connecting":
      return "Connecting";
    case "failed":
      return entry.state.settling === true ? "Settling" : "Offline";
    case "host-failed":
    case "unconfigured":
      return "Offline";
  }
}

function MachineRoundTrip({ state }: { readonly state: ConnectionState }) {
  const roundTrip = useHostRoundTrip(measuredConnection(state));
  return roundTrip === undefined ? null : <span className="block tabular-nums">{roundTrip} ms round trip</span>;
}

/** Every machine has one row; the local marker is supplied only by the shell's own-computer identity. */
export function MeshMachineList({
  entries,
  ownComputer,
  retry,
  openMember,
}: {
  readonly entries: readonly MemberEntry[];
  readonly ownComputer: string | undefined;
  readonly retry: (hostId: string) => void;
  readonly openMember?: (hostId: string) => void;
}) {
  // A browser in one mesh says so once, on its device row; in several, every machine names the mesh it is in (#2861).
  const meshes = new Set(entries.flatMap((entry) => entry.target.meshId ?? []));
  return (
    <ul aria-label="Machines" className={cn("flex flex-col divide-y divide-border", rowListClass)}>
      {sortedMachines(entries).map((entry) => (
        <AgentSkill
          key={entry.target.hostId}
          connection={entry.state.phase === "open" ? entry.state.connection : null}
          machine={undefined}
          name={entry.target.hostName || entry.target.hostId}
        >
          {(skill) => (
            <li>
              <SettingRow
                inline
                className="border-b-0"
                title={
                  <span className="flex items-center gap-2 [&_svg:not([data-slot=spinner])]:size-4 [&_svg]:shrink-0">
                    {ownComputer === entry.target.hostId ? <Monitor aria-hidden /> : <Server aria-hidden />}
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {entry.target.hostName || entry.target.hostId}
                    </span>
                  </span>
                }
                description={
                  <>
                    {ownComputer === entry.target.hostId ? <span className="block">This machine</span> : null}
                    {meshes.size > 1 && entry.target.meshId !== undefined ? (
                      <span className="block [overflow-wrap:anywhere]">{`Mesh ${entry.target.meshId}`}</span>
                    ) : null}
                    <span>{`${stateOf(entry)} · Relay`}</span>
                    <ResumeReason state={entry.state} />
                    <MachineRoundTrip state={entry.state} />
                    {entry.state.phase !== "open" && entry.lastSeen !== undefined ? (
                      <span className="block">{`Last seen ${formatAge(entry.lastSeen, Date.now())} ago`}</span>
                    ) : null}
                    {entry.state.phase === "host-failed" ? (
                      <>
                        <span className="block">{entry.state.failure.message}</span>
                        <TechnicalDetails
                          details={entry.state.failure.details}
                          label={entry.target.hostName || entry.target.hostId}
                        />
                      </>
                    ) : null}
                    {skill.line}
                  </>
                }
                control={
                  entry.state.phase === "open" && (openMember !== undefined || skill.action !== null) ? (
                    <span className="flex flex-wrap justify-end gap-2">
                      {skill.action}
                      {openMember === undefined ? null : (
                        <Button onClick={() => openMember(entry.target.hostId)}>Open</Button>
                      )}
                    </span>
                  ) : entry.state.phase === "failed" ? (
                    <Button onClick={() => retry(entry.target.hostId)}>Try now</Button>
                  ) : null
                }
              />
            </li>
          )}
        </AgentSkill>
      ))}
    </ul>
  );
}
