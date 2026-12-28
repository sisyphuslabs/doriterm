// The `doriface-mesh` herdr document: what a mesh host publishes about its mesh (contract v1.5, design section 8.6).
// Any client can overwrite a herdr document, so readers treat it as advisory and never base a security decision on it.
// The shapes are type aliases, not interfaces, so a status is a JsonValue and goes into doc.set as it is.

/** The document a mesh host writes its status to. */
export const MESH_STATUS_DOC = "doriface-mesh";

/** The document a client device paired to the inviting host writes `{approve}` or `{deny}` to for a pending join. */
export const MESH_APPROVAL_DOC = "doriface-mesh-approve";

/**
 * The document a client device writes `{request: <nonce>}` to for a one-line Add a machine (#668): the host answers in
 * the same document with `{request, link, expiresAt, asks}` (a single-use mesh offer that asks the owner) or
 * `{request, error}`; once a machine joins on it, `{request, joined: {name, hostId}}` replaces the link, and an offer
 * that expires unused leaves `{request, expired: true}`.
 */
export const MESH_OFFER_DOC = "doriface-mesh-offer";

export type MeshOfferDoc =
  /**
   * `own`: the desktop app asking to be taken into its own computer's mesh (#3260). The host answers it only while no
   * device offer is open, so it never replaces the offer an owner is showing in Pair a device (#3520).
   */
  | { readonly request: string; readonly client?: boolean; readonly own?: boolean }
  /** `asks`: whoever joins on it shows six digits the owner types; absent from a host too old to say so. */
  | { readonly request: string; readonly link: string; readonly expiresAt: number; readonly asks?: true }
  | { readonly request: string; readonly error: string }
  | { readonly request: string; readonly expired: true }
  | { readonly request: string; readonly joined: { readonly name: string; readonly hostId: string } };

/** The offer document as written, or undefined for anything else (a reader treats it as advisory). */
export function parseMeshOfferDoc(value: unknown): MeshOfferDoc | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const request: unknown = Reflect.get(value, "request");
  if (typeof request !== "string" || request === "") return undefined;
  const link: unknown = Reflect.get(value, "link");
  const expiresAt: unknown = Reflect.get(value, "expiresAt");
  const error: unknown = Reflect.get(value, "error");
  if (typeof link === "string" && typeof expiresAt === "number")
    return { request, link, expiresAt, ...(Reflect.get(value, "asks") === true ? { asks: true } : {}) };
  if (typeof error === "string") return { request, error };
  if (Reflect.get(value, "expired") === true) return { request, expired: true };
  const joined: unknown = Reflect.get(value, "joined");
  if (typeof joined === "object" && joined !== null) {
    const name: unknown = Reflect.get(joined, "name");
    const hostId: unknown = Reflect.get(joined, "hostId");
    if (typeof name === "string" && typeof hostId === "string") return { request, joined: { name, hostId } };
  }
  const client: unknown = Reflect.get(value, "client");
  if (client !== undefined && typeof client !== "boolean") return undefined;
  const own: unknown = Reflect.get(value, "own");
  if (own !== undefined && typeof own !== "boolean") return undefined;
  return { request, ...(client === undefined ? {} : { client }), ...(own === undefined ? {} : { own }) };
}

/** The `v` of the status document; a reader refuses any other value. */
export const MESH_STATUS_VERSION = 1;

/**
 * The document a host in no mesh writes the joins waiting on it to (#2939): an AI agent's first connection waits for
 * approval on a single computer too. It says nothing about a mesh, and a host in a mesh leaves it null, since its
 * `doriface-mesh` document carries its joins.
 */
export const SOLO_JOINS_DOC = "doriface-joins";

export const SOLO_JOINS_VERSION = 1;

/**
 * A member's herdr line as this host's machine.list and the reconciler see it (design section 8.1); `self` is this
 * host, `absent` is not added (yet). `hc_missing` and `incompatible` are herdr's refusals to add or dial it.
 */
export type MeshLineState =
  "self" | "connected" | "connecting" | "unreachable" | "hc_missing" | "incompatible" | "needs_login" | "absent";

/** The line states section 8.1 shows with herdr's reason. */
export const MESH_LINE_STATES_WITH_REASON: readonly MeshLineState[] = ["unreachable", "hc_missing", "incompatible"];

/** Why the reconciler cannot make one member's line match the view (design section 8.1). */
export type MeshLineStuck =
  | { readonly kind: "name_taken"; readonly name: string }
  | { readonly kind: "invalid_name"; readonly name: string; readonly message: string }
  | { readonly kind: "copied_core" }
  | { readonly kind: "line_idle" };

/**
 * A STUCK reason of the whole mesh on this host, or of one member's line (`member` is its hostId). `unknown` is what a
 * reader puts in place of a reason of a kind a newer host added (#1139); a host never writes it.
 */
export type MeshStuckReason =
  | { readonly kind: "unknown" }
  | (MeshLineStuck & { readonly member: string })
  | { readonly kind: "possibly_revoked" }
  /** This host was revoked (design section 6.4): by whom (hostIds), when (display only), and the grace period's end. */
  | { readonly kind: "read_only"; readonly until: string; readonly by: readonly string[]; readonly at: string | null }
  | { readonly kind: "removed_undecidable" }
  | { readonly kind: "log_full"; readonly records: number }
  | { readonly kind: "counter_behind"; readonly file: number; readonly mesh: number };

/**
 * After a 4404 from a member, this host dials it again only on presence or when its probe is due. `nextProbeAt` is an
 * absolute time, display only (design section 8.5), so the document stays the same while the countdown runs.
 */
export type MeshGate = { readonly kind: "offline"; readonly refusals: number; readonly nextProbeAt: string };

/** How the machine a mesh line replaced had been added: over ssh, with a `doriface-host connect` via, or another via. */
export type MeshReplacedKind = "ssh" | "connect" | "command";

/** The kind only: an ssh target or via command can carry a user, an address or a key path, so neither is copied. */
export type MeshReplacedMachine = {
  readonly name: string;
  /** `unknown` when a reader does not know the kind a newer host wrote (#1139); a host never writes it. */
  readonly kind: MeshReplacedKind | "unknown";
};

const REPLACED_KIND_TEXT: { readonly [K in MeshReplacedMachine["kind"]]: string } = {
  ssh: "added over ssh",
  connect: "doriface-host connect",
  command: "added with a --via command",
  unknown: "added another way",
};

/** `replaced machine "old" (added over ssh) with the mesh line`, as status and the reconciler's log say it. */
export const replacedMachineText = (replaced: MeshReplacedMachine): string =>
  `replaced machine "${replaced.name}" (${REPLACED_KIND_TEXT[replaced.kind]}) with the mesh line`;

/** Times are display only: ISO 8601 strings, except lastSessionAt in epoch milliseconds. Every key is a hostId. */
export type MeshMemberStatus = {
  readonly hostId: string;
  /** Last recorded admitted client session here; writes may be throttled. Absent for machines or no saved observation. */
  readonly lastSessionAt?: number;
  /**
   * What it joined as: a machine (dialed over a mesh line) or a client (a browser or phone, never dialed). Absent from
   * hosts that predate it (#2939), where a reader takes it for a machine.
   */
  readonly kind?: "machine" | "client";
  /** The mesh name in the view; null only from an older host's over-cap member (see `overCap`). */
  readonly name: string | null;
  /** The name this host's core gives the machine, which differs after a name fallback; null as for `name`. */
  readonly localName: string | null;
  /** The member's Noise key fingerprint, as `fingerprint` prints it; null as for `name`. */
  readonly fingerprint: string | null;
  /** The member that admitted it; null for the founder, whose governing admission is its own found record. */
  readonly admittedBy: string | null;
  /**
   * A mesh has no member cap (#806), so a host writes false. A host that predates that wrote true for an admitted key
   * past its 12th member (not dialed, cannot sign), and readers still parse it.
   */
  readonly overCap: boolean;
  /** `unknown` when a reader does not know the state a newer host wrote (#1139); a host never writes it. */
  readonly line: MeshLineState | "unknown";
  /** herdr's reason, for the states in MESH_LINE_STATES_WITH_REASON only. */
  readonly lineReason: string | null;
  /** The core id of the latest line hello from it; the card's `hcId` check uses it (design section 7.6). */
  readonly helloCoreId: string | null;
  /**
   * The machine added earlier for the same core (over ssh or with a via), which the reconciler replaced with the mesh
   * line (design section 8.1, migration).
   */
  readonly replacedMachine: MeshReplacedMachine | null;
  /** An authenticated session from it is open now. */
  readonly presence: boolean;
  readonly lastSync: string | null;
  /** Records it has not confirmed yet. */
  readonly owed: number;
  readonly gate: MeshGate | null;
  /** Who could witness a revoke of this member written here (design section 6.1); empty makes it undecidable here. */
  readonly witnessPool: readonly string[];
  /** With an empty pool, a member from whose position the revoke would be decidable; null when there is none. */
  readonly witnessAsk: string | null;
  readonly unreachableSince: string | null;
  /**
   * It has been unreachable for more than 7 days: readers offer `meshRevokeCommand(name)`. The document carries no
   * command, since any client can rewrite it.
   */
  readonly revokeSuggested: boolean;
};

export type MeshRevokedStatus = {
  readonly hostId: string;
  readonly name: string;
  /** The name its machine had on this core (after a fallback it differs), which machine.list shows. */
  readonly localName: string;
  readonly fingerprint: string;
  readonly revokedBy: readonly string[];
  /** `unknown` when a reader does not know the reason a newer host wrote (#1139); a host never writes it. */
  readonly reason: "revoke" | "compromised" | "leave" | "unknown";
  readonly at: string | null;
};

/** Members an undecidable backdated revoke removed (design section 3.7): fail closed, recovered by re-founding. */
export type MeshRemovedStatus = {
  readonly members: readonly { readonly hostId: string; readonly name: string }[];
  readonly revokedKey: { readonly hostId: string; readonly name: string };
};

/**
 * The most standing notices a host publishes and the app draws. The host's own join record keeps every entry for its
 * 7 days; the document and the screen stay bounded when many members join at once.
 */
export const MAX_MESH_NOTICES = 32;

/** Why a host cannot show its new-member notices, without a file path or its content. */
export type MeshNoticesProblem = "damaged" | "unreadable";

/**
 * Shown for 7 days on every member after an admission, as it was at the join: a later rename, leave or removal changes
 * no field and does not hide the notice before `until`. `id` is new for every join.
 */
export type MeshNotice = {
  readonly id: string;
  readonly hostId: string;
  readonly name: string;
  readonly admittedBy: string;
  readonly fingerprint: string;
  readonly seenAt: string;
  readonly until: string;
  /** The machine joined on an invite that admits without asking anybody. */
  readonly unasked?: true;
};

/**
 * The notices to show at `now`: the newest whose days are not over, and every one that nobody was asked about, which
 * neither time nor many other joins at once push out. `more` says how many others stand, so none is left out unsaid.
 */
export function standingNotices(
  notices: readonly MeshNotice[],
  now: number,
): { readonly notices: readonly MeshNotice[]; readonly more: number } {
  const standing = notices.filter((notice) => notice.unasked === true || Date.parse(notice.until) > now);
  const newest = new Set(standing.slice(-MAX_MESH_NOTICES));
  const shown = standing.filter((notice) => notice.unasked === true || newest.has(notice));
  return { notices: shown, more: standing.length - shown.length };
}

/**
 * What an MCP session may do on this host: look at terminals and state, read files, change things, manage the mesh. Each
 * is for this machine; with `machines` they hold for the machines connected to it too.
 */
export const MCP_SCOPES = ["read", "files", "act", "mesh", "machines"] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

/** A joiner waiting for this host's approval (design section 4.3). */
export type MeshPendingJoin = {
  readonly nonce: string;
  readonly name: string;
  readonly hostId: string;
  readonly fingerprint: string;
  readonly expiresAt: string;
  /** What it joins as: approving a client grants control of every machine it can reach. */
  readonly kind: "machine" | "client" | "agent" | "device";
  /** How a device's request came; absent for a join and from hosts that predate it. */
  readonly via?: "relay" | "lan";
  /** Absent only in documents from hosts predating committed joins. */
  readonly code?: string;
  readonly joinerConfirmed?: boolean;
  /** What an approved agent may do; absent from a host that names nothing, where it may do what a paired device does. */
  readonly mcp?: readonly McpScope[];
};

export type MeshBudget = {
  /** Dials waiting for the dial budget now. */
  readonly waiting: number;
  /** A 4429 halved the budget until then; null when it is whole. */
  readonly halvedUntil: string | null;
};

/**
 * This host's own link to the relay, which every other member reaches it through: while it is not `up`, the others see
 * this host offline, whatever a client on its loopback or LAN listener sees (#2378). `unknown` is a state a newer host
 * wrote that this reader does not know.
 */
export type MeshUplink = {
  readonly state: "up" | "reconnecting" | "stopped" | "unknown";
  /** When it entered the state. */
  readonly since: string;
  /** Why it is not up, as the host's log says it (`4408: no answer from the relay for 75 s`); null while up. */
  readonly reason: string | null;
};

/**
 * The relay sessions active on this host's uplink, by who they serve (#3488): a person's devices (paired phones and
 * browsers, client members), other machines' mesh lines, and the rest. At 32 a device's session closes the newest mesh
 * line instead of being refused.
 */
export type MeshRelaySessions = {
  readonly devices: number;
  readonly peers: number;
  readonly other: number;
};

/**
 * The version of the record set the status was computed from (`recordsHead` in `@doriface/mesh`): a client whose own
 * record set has another digest is behind or ahead of this host, and asks it for the roster (#3271).
 */
export type MeshRecordsHead = {
  readonly count: number;
  readonly digest: string;
};

export type MeshStatus = {
  readonly v: typeof MESH_STATUS_VERSION;
  readonly meshId: string;
  /** This host. */
  readonly self: string;
  /** mesh.json's generation the status was computed from. */
  readonly generation: number;
  readonly sync: "ok" | "stuck";
  readonly stuck: readonly MeshStuckReason[];
  /** Members in member order (an older host lists its over-cap keys last). */
  readonly members: readonly MeshMemberStatus[];
  readonly revoked: readonly MeshRevokedStatus[];
  readonly removed: readonly MeshRemovedStatus[];
  /** Standing new-member notices, oldest first, at most MAX_MESH_NOTICES. */
  readonly notices: readonly MeshNotice[];
  /** How many other joins stand beside the ones listed; absent for none and from hosts that predate it. */
  readonly noticesMore?: number;
  /** Why this host's record of new members cannot be read now; absent when it reads and from hosts that predate it. */
  readonly noticesProblem?: MeshNoticesProblem;
  /** Names the joins missing from that record, until the owner confirms it; a client puts the warning away by it. */
  readonly noticesLost?: string;
  readonly pending: readonly MeshPendingJoin[];
  readonly budget: MeshBudget;
  /** Absent from a host with no relay uplink (`--local-only`, no relay) and from hosts that predate it. */
  readonly uplink?: MeshUplink;
  /** Absent from hosts that predate it. */
  readonly records?: MeshRecordsHead;
  /** Absent where `uplink` is, and from hosts that predate it. */
  readonly sessions?: MeshRelaySessions;
};

export type SoloJoins = {
  readonly v: typeof SOLO_JOINS_VERSION;
  /** This host. */
  readonly self: string;
  readonly pending: readonly MeshPendingJoin[];
};
