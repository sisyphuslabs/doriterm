import { type MeshMemberStatus, meshRevokeCommand, replacedMachineText } from "@doriface/protocol";
import { IconButton, SettingRow, TechnicalDetails, cn } from "@doriface/ui";
import { Check, Copy, Monitor, Server } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import type { MeshRevoke } from "../desktop/mesh-revoke.ts";
import { describeProblem, type Problem } from "../problems/problem.ts";
import { DisconnectMachineButton } from "./disconnect-machine.tsx";
import { formatAge } from "../workspace/model.ts";
import { REACH_LABEL, reachOf } from "./reach.ts";

export type NameOf = (hostId: string) => string;

const LINE_LABEL: Readonly<Record<MeshMemberStatus["line"], string>> = {
  self: "this host",
  connected: "connected",
  connecting: "connecting",
  unreachable: "unreachable",
  hc_missing: "no herdr there",
  incompatible: "incompatible herdr",
  needs_login: "needs login",
  absent: "not added here",
  unknown: "a state this app does not know",
};
const NEEDS_CARE = new Set<MeshMemberStatus["line"]>(["unreachable", "hc_missing", "incompatible", "needs_login"]);

type CopyState = "idle" | "copied" | "failed";

/**
 * A command to run elsewhere, with its copy button right beside it. A clipboard that refuses (no permission, no
 * clipboard API) says so in place: the command is selectable, so the owner can copy it by hand.
 */
export function Command({ command, label }: { readonly command: string; readonly label: string }) {
  const [state, setState] = useState<CopyState>("idle");
  useEffect(() => {
    if (state !== "copied") return undefined;
    const timer = setTimeout(() => setState("idle"), 1500);
    return () => clearTimeout(timer);
  }, [state]);
  const copy = (): void => {
    // A browser without the clipboard API throws instead of rejecting, so the call runs inside the promise chain.
    Promise.resolve(command)
      .then((text) => navigator.clipboard.writeText(text))
      .then(
        () => setState("copied"),
        () => setState("failed"),
      );
  };
  return (
    <span className="mt-1 block" data-copy-state={state}>
      <span className="flex items-center gap-1">
        <code className="min-w-0 font-mono text-xs text-foreground select-all">
          {/* Each word is one box, so a line breaks only at a space; a word wider than the line still wraps. */}
          {command.split(" ").map((word, index) => (
            <Fragment key={index}>
              {index === 0 ? null : " "}
              <span className="inline-block max-w-full [overflow-wrap:anywhere]">{word}</span>
            </Fragment>
          ))}
        </code>
        <IconButton label={label} icon={state === "copied" ? <Check /> : <Copy />} onClick={copy} />
      </span>
      {/* The live region stays mounted and is filled on failure, so screen readers announce the message. */}
      <span role="status" className="block text-status-blocked-text">
        {state === "failed" ? "Could not copy: select the command and copy it." : null}
      </span>
    </span>
  );
}

/** The row's one line of facts a person reads: never an id, a key, a count of records or a second timer. */
function memberFacts(member: MeshMemberStatus, now: number): string[] {
  const parts: string[] = [];
  if (member.overCap) parts.push("over an older host's member cap");
  if (member.unreachableSince === null && member.lastSync !== null) {
    parts.push(`last sync ${formatAge(Date.parse(member.lastSync), now)} ago`);
  }
  return parts;
}

const timeOf = (iso: string | null | undefined): number | undefined => {
  const at = iso === null || iso === undefined ? Number.NaN : Date.parse(iso);
  return Number.isNaN(at) ? undefined : at;
};

/**
 * A member's state in the standard (#3439): one calm line for a line that needs care, and every diagnostic (the line's
 * raw reason, its key, its id, who admitted it, records it owes) behind Details.
 */
export function memberProblem(member: MeshMemberStatus, nameOf: NameOf, now: number): Problem {
  const admitted = member.admittedBy === null ? (member.overCap ? null : "founder") : nameOf(member.admittedBy);
  const owed = member.owed > 0 ? `${member.owed} ${member.owed === 1 ? "record" : "records"}` : null;
  const problem = describeProblem({
    why: member.lineReason,
    now,
    since: timeOf(member.unreachableSince),
    nextTryAt: timeOf(member.gate?.nextProbeAt),
    facts: [
      ["Fingerprint", member.fingerprint],
      ["Machine ID", member.hostId],
      ["Admitted by", admitted],
      ["Pending records", owed],
    ],
  });
  return NEEDS_CARE.has(member.line) || member.unreachableSince !== null
    ? problem
    : { ...problem, summary: LINE_LABEL[member.line] };
}

export interface MemberRowProps {
  readonly member: MeshMemberStatus;
  readonly nameOf: NameOf;
  readonly now: number;
  /** Disconnect through this computer's host; null where no path to the signed revoke exists (the command is copied). */
  readonly revoke?: MeshRevoke | null;
  readonly onRevoked?: (name: string) => void;
}

/**
 * Where a revoke of this member could be decided, kept behind a disclosure: it matters only when a key is lost, and in
 * a small mesh it is true of every new member, so in the open it reads as an alarm on each device that just joined.
 */
function RevokeCaveat({ name, ask }: { readonly name: string; readonly ask: string | null }) {
  return (
    <details className="mt-1">
      <summary>If its key is lost</summary>
      {`A revoke of ${name} written here could not be decided`}
      {ask === null ? "; re-found the mesh." : `; revoke it from ${ask}.`}
    </details>
  );
}

export function MemberRow({ member, nameOf, now, revoke = null, onRevoked = () => {} }: MemberRowProps) {
  const Icon = member.line === "self" ? Monitor : Server;
  const undecidable = member.line !== "self" && member.witnessPool.length === 0;
  const ask = member.witnessAsk;
  const name = member.name ?? member.hostId;
  const disconnect = revoke !== null && member.line !== "self" && member.name !== null;
  const command =
    !disconnect && member.revokeSuggested && member.name !== null ? meshRevokeCommand(member.name) : undefined;
  const problem = memberProblem(member, nameOf, now);
  return (
    <SettingRow
      inline
      title={
        <span className="flex items-center gap-2 [&_svg:not([data-slot=spinner])]:size-4 [&_svg]:text-muted-foreground">
          <Icon aria-hidden />
          {name}
        </span>
      }
      description={
        <>
          <span className="block" data-member-status>
            <span className={cn(NEEDS_CARE.has(member.line) && "text-status-blocked-text")}>{problem.summary}</span>
            {[...(member.line === "self" ? [] : [REACH_LABEL[reachOf(member)]]), ...memberFacts(member, now)]
              .map((part) => ` · ${part}`)
              .join("")}
          </span>
          <TechnicalDetails details={problem.details} label={name} />
          {undecidable ? <RevokeCaveat name={name} ask={ask === null ? null : nameOf(ask)} /> : null}
          {member.replacedMachine === null ? null : (
            <span className="mt-1 block">{`R${replacedMachineText(member.replacedMachine).slice(1)}.`}</span>
          )}
          {command === undefined ? null : <Command command={command} label={`Copy the command that revokes ${name}`} />}
        </>
      }
      control={
        disconnect && revoke !== null ? (
          <DisconnectMachineButton name={name} revoke={revoke} onDone={onRevoked} />
        ) : null
      }
    />
  );
}
