import type { MachineView, MeshMemberStatus, MeshPendingJoin, MeshRemovedStatus, MeshStatus } from "@doriface/protocol";
import { HOST_ID_PATTERN } from "@doriface/relay-client";
import type { Answered, JoinRequest } from "./join-requests.ts";

/**
 * What a pending join's row offers: the two answers (also after the host refused one), nothing (expired), an answer
 * the host has not read yet, the answer the host took, or word that the host holds no such join any more.
 */
export type PendingAnswer = "open" | "expired" | "sending" | "approve" | "deny" | "gone" | "over";

/**
 * A join dies with its offer (design 4.3), and the document can outlive the host that wrote it, so an expired offer
 * takes no answer and never reads as admitted, even if this device approved it before it expired. An answer counts only
 * once the host says it took it (#2936).
 */
export function pendingAnswer(join: MeshPendingJoin, now: number, answered: Answered | undefined): PendingAnswer {
  if (now >= Date.parse(join.expiresAt)) return "expired";
  if (answered === undefined || answered.nonce !== join.nonce) return "open";
  switch (answered.outcome.kind) {
    case "sent":
      return "sending";
    case "taken":
      return answered.verdict;
    case "gone":
      return "gone";
    case "refused":
      return answered.outcome.triesLeft === 0 ? "over" : "open";
  }
}

export interface MeshGroups {
  /** Joins whose offer is still open, on any machine this app reaches: only these wait for the owner. */
  readonly pending: readonly JoinRequest[];
  /** Joins whose offer ended; they need nothing and come last. */
  readonly expired: readonly JoinRequest[];
  readonly removed: readonly MeshRemovedStatus[];
  /** Machines whose line is up, and those whose line is not; a client is never one of them (#2939). */
  readonly online: readonly MeshMemberStatus[];
  readonly offline: readonly MeshMemberStatus[];
  /** Browsers and phones: never dialed, so they have no line to be up or down. */
  readonly clients: readonly MeshMemberStatus[];
  /**
   * Revoked keys are counted, never listed: a removed machine is gone for the person, on every device at once. The
   * signed revoke stays, and `doriface-host mesh status --json` still lists every one.
   */
  readonly revokedCount: number;
}

export const isClient = (member: MeshMemberStatus): boolean => member.kind === "client";

export const isOnline = (member: MeshMemberStatus): boolean =>
  !member.overCap && (member.line === "self" || member.line === "connected");

/**
 * What an approved agent may do, after "It can" or "lets the agent". The host that holds the join says what the pairing
 * gives, and only `read` alone gets the narrow words. A host that does not say, one before v0.1.157, keeps the broad ones.
 */
export function agentGrant({ mcp }: Pick<MeshPendingJoin, "mcp">, holder: string): string {
  return mcp?.length === 1 && mcp[0] === "read"
    ? `read the terminals and state of ${holder}, but not type, run commands or open files`
    : `read and type into your terminals, run commands and write files on ${holder}`;
}

/** What `act` comes to, under the words of an assistant that asks for it; the host's own terminal says the same. */
export function actMeans({ mcp }: Pick<MeshPendingJoin, "mcp">, holder: string): string | undefined {
  return mcp?.includes("act") === true
    ? `act runs commands as you: with it, an assistant can do whatever you can do on ${holder}.`
    : undefined;
}

/** Whether the owner types what the joining side shows: a device always asks so, the others when the host sends no code. */
export const asksForDigits = ({ kind, code }: Pick<MeshPendingJoin, "kind" | "code">): boolean =>
  kind === "device" || code === undefined;

/** What the owner reads before typing the digits of a waiting request; the card and the Settings row say the same. */
export interface TypedQuestion {
  readonly title: string;
  readonly check: string;
  readonly grant: string;
  /** The label of the field the digits go into. */
  readonly field: string;
}

/** Whose digits they are: as they are first named, and again. */
const SHOWN_BY: Readonly<Record<MeshPendingJoin["kind"], readonly [string, string]>> = {
  device: ["your new device", "your device"],
  machine: ["your new machine", "your machine"],
  client: ["your new browser", "your browser"],
  agent: ["your assistant", "your assistant"],
};
const TITLES: Readonly<Record<MeshPendingJoin["kind"], string>> = {
  device: "A new device wants to connect",
  machine: "A machine wants to join your mesh",
  client: "A browser wants to join your mesh",
  agent: "An assistant wants to connect",
};

/**
 * The name the other side gives itself is not in here: it is free text and stands apart (`OwnName`). An invite lets one
 * in, the one that opened it first: an owner whose own device shows no digits has nothing to type, and says no.
 */
export function typedQuestion(join: Pick<MeshPendingJoin, "kind" | "mcp">, holder: string): TypedQuestion {
  const [first, again] = SHOWN_BY[join.kind];
  const grant = {
    device: `It will see and use every terminal and file on ${holder}.`,
    machine: "It will reach every machine in this mesh, and they will reach it.",
    client: "It will see and use every terminal and file on every machine in this mesh.",
    agent: `It can ${agentGrant(join, holder)}.`,
  }[join.kind];
  return {
    title: TITLES[join.kind],
    check: `Type the six digits ${first} shows now, never digits somebody sends you. If ${again} shows none, or says the invite was used already, somebody else was faster: say no.`,
    grant,
    field: `Six digits shown ${join.kind === "agent" ? "by" : "on"} ${first}`,
  };
}

/**
 * What approving this join grants, said on the row itself.
 *
 * A client is owner-equivalent: the gateway forwards its plaintext to hc with no method policy, so approving it is
 * approving control of every machine it can reach, and the row has to say that rather than call it a device (design of
 * #942, section 4). A machine joining is the ordinary case and gets no line of its own.
 */
export function approvalConsequence(
  join: Pick<MeshPendingJoin, "kind" | "name" | "mcp">,
  holder: string,
): string | undefined {
  const { kind, name } = join;
  if (kind === "client") return `Approving gives ${name} control of every machine in this mesh.`;
  if (kind === "agent") return `Approving lets this assistant ${agentGrant(join, holder)}.`;
  return undefined;
}

/** Joins whose offer is still open, which wait for the owner, and the ones whose offer ended. */
export function joinGroups(requests: readonly JoinRequest[], now: number): Pick<MeshGroups, "pending" | "expired"> {
  const open = (request: JoinRequest): boolean => pendingAnswer(request.join, now, undefined) !== "expired";
  return { pending: requests.filter(open), expired: requests.filter((request) => !open(request)) };
}

/**
 * The panel's groups, most urgent first: joins waiting for this device (on whichever machine holds them), members an
 * undecidable revoke removed, then the members by whether their line is up, then how many keys were revoked. A member a
 * fail-closed conflict removed is also revoked in the view; it shows once, under the removal that explains it, and is
 * not counted again.
 */
export function meshGroups(status: MeshStatus, requests: readonly JoinRequest[], now: number): MeshGroups {
  const removed = new Set(status.removed.flatMap((group) => group.members.map((entry) => entry.hostId)));
  const machines = status.members.filter((member) => !isClient(member));
  return {
    ...joinGroups(requests, now),
    removed: status.removed,
    online: machines.filter(isOnline),
    offline: machines.filter((member) => !isOnline(member)),
    clients: status.members.filter(isClient),
    revokedCount: status.revoked.filter((entry) => !removed.has(entry.hostId)).length,
  };
}

export interface Disagreement {
  /** The document names another host than the one this client paired with. */
  readonly otherHost: boolean;
  /** Machines whose line the document and machine.list tell differently. */
  readonly names: readonly string[];
}

/**
 * The pinned via forms of a host's lines (design section 7.2): what follows is a member's hostId, and for a machine added
 * on that member (#2997) its name there. The path is quoted for `sh`, on Windows with double quotes.
 */
const OWN_LINE = / connect --(mesh|attached) --state-dir (?:'(?:[^']|'\\'')*'|"[^"]*") (\S+)(?: (\S+))?$/;

/** The member that a line of this form goes to and, for a machine added there, what that member calls it. */
function ownLine(machine: MachineView): { readonly hostId: string; readonly name: string | undefined } | undefined {
  const [, kind, hostId = "", name] = (machine.via === true && OWN_LINE.exec(machine.target)) || [];
  return HOST_ID_PATTERN.test(hostId) && (kind === "attached") === (name !== undefined) ? { hostId, name } : undefined;
}

/** The member a machine.list entry is the mesh line to, or undefined for any other machine. */
export function meshLineHostId(machine: MachineView): string | undefined {
  const line = ownLine(machine);
  return line?.name === undefined ? line?.hostId : undefined;
}

/** A machine added by hand on a member: that member, as this core calls it, and the machine's name there. */
export interface AddedOnMember {
  readonly member: string;
  readonly hostId: string;
  readonly name: string;
}

/** Where the machine called `machine` here was added by hand, when that was on a member this core has a line to. */
export function addedOnMember(machine: string | undefined, views: readonly MachineView[]): AddedOnMember | undefined {
  const view = views.find((each) => each.name === machine);
  const line = view === undefined ? undefined : ownLine(view);
  if (line?.name === undefined) return undefined;
  const member = views.find((each) => meshLineHostId(each) === line.hostId);
  return member === undefined ? undefined : { member: member.name, hostId: line.hostId, name: line.name };
}

/**
 * Any client can overwrite the document, so the panel checks it against what it sees itself (design section 8.6),
 * both ways. A member's machine is its mesh line (found by the hostId it dials), else the machine with its local
 * name. A member the document calls connected must be connected here and one it calls anything else must not be,
 * except a `connecting` line the document itself says just came up (no `unreachableSince`, no revoke offered): it is
 * connected here before the host republishes. A member kept `connecting` since it went unreachable still disagrees;
 * a connected mesh line must belong to a member the document lists (a forged omission otherwise); a revoked member's
 * machine must not be connected. The document must also be this host's. An offline member may be missing from
 * machine.list: herdr keeps a machine only after its first hello.
 */
export function disagreement(
  status: MeshStatus,
  machines: readonly MachineView[],
  pairedHostId: string | undefined,
): Disagreement | undefined {
  const lines = new Map<string, MachineView>();
  for (const machine of machines) {
    const hostId = meshLineHostId(machine);
    if (hostId !== undefined) lines.set(hostId, machine);
  }
  const named = new Map(machines.map((machine) => [machine.name, machine]));
  const machineOf = (hostId: string, localName: string | null): MachineView | undefined =>
    lines.get(hostId) ?? (localName === null ? undefined : named.get(localName));
  const connectedHere = (hostId: string, localName: string | null): boolean =>
    machineOf(hostId, localName)?.state === "connected";
  // A machine a live member owns is that member's, never a revoked key's that shares its name (a host revoked, then rejoined).
  const owned = new Set(status.members.map((m) => machineOf(m.hostId, m.localName)));
  const revokedConnectedHere = (hostId: string, localName: string): boolean => {
    const dialed = lines.get(hostId);
    const byName = dialed === undefined ? named.get(localName) : undefined;
    return (dialed ?? (byName !== undefined && owned.has(byName) ? undefined : byName))?.state === "connected";
  };
  const listed = new Set([status.self, ...status.members.map((m) => m.hostId), ...status.revoked.map((r) => r.hostId)]);
  const names = new Set([
    ...status.members
      .filter((m) => {
        const here = connectedHere(m.hostId, m.localName);
        const justUp = m.line === "connecting" && m.unreachableSince === null && !m.revokeSuggested;
        if (m.line === "unknown") return false;
        return m.line === "connected" ? !here : here && m.line !== "self" && !justUp;
      })
      .map((m) => m.name ?? m.hostId),
    ...[...lines]
      .filter(([hostId, machine]) => machine.state === "connected" && !listed.has(hostId))
      .map(([, machine]) => machine.name),
    ...status.revoked.filter((entry) => revokedConnectedHere(entry.hostId, entry.localName)).map((entry) => entry.name),
  ]);
  const otherHost = pairedHostId !== undefined && pairedHostId !== "" && pairedHostId !== status.self;
  return names.size === 0 && !otherHost ? undefined : { otherHost, names: [...names] };
}
