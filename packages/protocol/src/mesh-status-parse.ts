import { isJsonObject } from "./json.ts";
import { type MeshStatusExtras, readStatusExtras } from "./mesh-status-extras.ts";
import {
  listOf,
  nullable,
  objectOf,
  oneOf,
  oneOfOrUnknown,
  type Reader,
  readBoolean,
  readDeviceName,
  readCount,
  readFingerprint,
  readId,
  readName,
  readString,
  readTime,
  type Shape,
  when,
} from "./mesh-status-guards.ts";
import {
  MCP_SCOPES,
  type McpScope,
  MESH_LINE_STATES_WITH_REASON,
  MESH_STATUS_VERSION,
  type MeshBudget,
  type MeshGate,
  type MeshLineState,
  type MeshMemberStatus,
  type MeshNotice,
  type MeshPendingJoin,
  type MeshReplacedMachine,
  type MeshRemovedStatus,
  type MeshRevokedStatus,
  type MeshStatus,
  type MeshStuckReason,
  SOLO_JOINS_VERSION,
  type SoloJoins,
} from "./mesh-status.ts";

type StuckKind = Exclude<MeshStuckReason["kind"], "unknown">;
type StuckOf<K extends StuckKind> = Extract<MeshStuckReason, { readonly kind: K }>;

/** One reader per STUCK kind; `satisfies` makes a kind added to MeshStuckReason without a reader a type error. */
const STUCK_REASONS = {
  name_taken: objectOf<StuckOf<"name_taken">>({ kind: oneOf("name_taken"), member: readId, name: readName }),
  invalid_name: objectOf<StuckOf<"invalid_name">>({
    kind: oneOf("invalid_name"),
    member: readId,
    name: readString,
    message: readString,
  }),
  copied_core: objectOf<StuckOf<"copied_core">>({ kind: oneOf("copied_core"), member: readId }),
  line_idle: objectOf<StuckOf<"line_idle">>({ kind: oneOf("line_idle"), member: readId }),
  possibly_revoked: objectOf<StuckOf<"possibly_revoked">>({ kind: oneOf("possibly_revoked") }),
  read_only: objectOf<StuckOf<"read_only">>({
    kind: oneOf("read_only"),
    until: readTime,
    by: listOf(readId),
    at: nullable(readTime),
  }),
  removed_undecidable: objectOf<StuckOf<"removed_undecidable">>({ kind: oneOf("removed_undecidable") }),
  log_full: objectOf<StuckOf<"log_full">>({ kind: oneOf("log_full"), records: readCount }),
  counter_behind: objectOf<StuckOf<"counter_behind">>({
    kind: oneOf("counter_behind"),
    file: readCount,
    mesh: readCount,
  }),
} satisfies { readonly [K in StuckKind]: Reader<StuckOf<K>> };

const isStuckKind = (kind: unknown): kind is StuckKind =>
  typeof kind === "string" && Object.hasOwn(STUCK_REASONS, kind);

/** A reason of a kind a newer host added reads as `unknown` and keeps no other key: this reader cannot check them. */
function readStuckReason(value: unknown): MeshStuckReason | undefined {
  if (!isJsonObject(value)) return undefined;
  const kind = value["kind"];
  if (typeof kind !== "string") return undefined;
  return isStuckKind(kind) ? STUCK_REASONS[kind](value) : { kind: "unknown" };
}

const readLineState: Reader<MeshLineState | "unknown"> = oneOfOrUnknown<MeshLineState>(
  "self",
  "connected",
  "connecting",
  "unreachable",
  "hc_missing",
  "incompatible",
  "needs_login",
  "absent",
);
const readText = when((value): value is string => typeof value === "string" && value.length > 0);
const readGate = objectOf<MeshGate>({ kind: oneOf("offline"), refusals: readCount, nextProbeAt: readTime });
/** A gate of a kind a newer host added reads as none: a gate is display only, and this reader cannot show that one. */
const readGateOrNone: Reader<MeshGate | null> = (value) =>
  isJsonObject(value) && typeof value["kind"] === "string" && value["kind"] !== "offline"
    ? null
    : nullable(readGate)(value);
const readReplaced = objectOf<MeshReplacedMachine>({
  name: readName,
  kind: oneOfOrUnknown("ssh", "connect", "command"),
});
const readMemberBase = objectOf<Omit<MeshMemberStatus, "lastSessionAt" | "kind">>({
  hostId: readId,
  name: nullable(readName),
  localName: nullable(readName),
  fingerprint: nullable(readFingerprint),
  admittedBy: nullable(readId),
  overCap: readBoolean,
  line: readLineState,
  lineReason: nullable(readText),
  helloCoreId: nullable(readText),
  replacedMachine: nullable(readReplaced),
  presence: readBoolean,
  lastSync: nullable(readTime),
  owed: readCount,
  gate: readGateOrNone,
  witnessPool: listOf(readId),
  witnessAsk: nullable(readId),
  unreachableSince: nullable(readTime),
  revokeSuggested: readBoolean,
});
const readMember: Reader<MeshMemberStatus> = (value) => {
  const base = readMemberBase(value);
  if (base === undefined || !isJsonObject(value)) return undefined;
  const supplied = value["lastSessionAt"];
  const lastSessionAt = supplied === undefined ? undefined : readCount(supplied);
  if (supplied !== undefined && lastSessionAt === undefined) return undefined;
  // A kind a newer host adds reads as no kind (a machine), as other closed sets read an added value (#1139).
  const kind = value["kind"];
  if (kind !== undefined && typeof kind !== "string") return undefined;
  return {
    ...base,
    ...(lastSessionAt === undefined ? {} : { lastSessionAt }),
    ...(kind === "machine" || kind === "client" ? { kind } : {}),
  };
};
const readRevoked = objectOf<MeshRevokedStatus>({
  hostId: readId,
  name: readName,
  localName: readName,
  fingerprint: readFingerprint,
  revokedBy: listOf(readId),
  reason: oneOfOrUnknown("revoke", "compromised", "leave"),
  at: nullable(readTime),
});
const readEntry = objectOf<{ readonly hostId: string; readonly name: string }>({ hostId: readId, name: readName });
const readRemoved = objectOf<MeshRemovedStatus>({ members: listOf(readEntry), revokedKey: readEntry });
const readNoticeBase = objectOf<Omit<MeshNotice, "unasked">>({
  id: when((value): value is string => typeof value === "string" && value.length > 0 && value.length <= 128),
  hostId: readId,
  name: readName,
  admittedBy: readId,
  fingerprint: readFingerprint,
  seenAt: readTime,
  until: readTime,
});
const readNotice: Reader<MeshNotice> = (value) => {
  const base = readNoticeBase(value);
  if (base === undefined || !isJsonObject(value)) return undefined;
  return { ...base, ...(value["unasked"] === true ? { unasked: true } : {}) };
};
const readPendingBase = objectOf<Omit<MeshPendingJoin, "code" | "joinerConfirmed" | "via" | "mcp">>({
  nonce: readString,
  name: readDeviceName,
  hostId: readId,
  fingerprint: readFingerprint,
  expiresAt: readTime,
  kind: oneOf("machine", "client", "agent", "device"),
});
/** Whole and known, or nothing: what cannot be read must not make an approval look smaller than it may be. */
const readScopes = (value: unknown): readonly McpScope[] | undefined => {
  const listed: readonly unknown[] = Array.isArray(value) ? value : [];
  const known = MCP_SCOPES.filter((scope) => listed.includes(scope));
  return known.length === listed.length && known.includes("read") ? known : undefined;
};
const readPending: Reader<MeshPendingJoin> = (value) => {
  const base = readPendingBase(value);
  if (base === undefined || !isJsonObject(value)) return undefined;
  // An assistant calls itself what its computer is called; a machine or a browser joins under a mesh name.
  if (base.kind !== "agent" && base.kind !== "device" && readName(base.name) === undefined) return undefined;
  const code = value["code"];
  const joinerConfirmed = value["joinerConfirmed"];
  const via = value["via"];
  if (code !== undefined && (typeof code !== "string" || !/^\d{3} \d{3}$/.test(code))) return undefined;
  if (joinerConfirmed !== undefined && typeof joinerConfirmed !== "boolean") return undefined;
  const mcp = readScopes(value["mcp"]);
  return {
    ...base,
    ...(via === "relay" || via === "lan" ? { via } : {}),
    ...(code === undefined ? {} : { code }),
    ...(joinerConfirmed === undefined ? {} : { joinerConfirmed }),
    ...(mcp === undefined ? {} : { mcp }),
  };
};
/**
 * Approving a join grants what its kind says, so a join of a kind a newer host added is left out: this reader could not
 * say what approving it grants (#1139). So is one that cannot be read; the others and the mesh are read as they are.
 */
const readPendingList: Reader<readonly MeshPendingJoin[]> = (value) =>
  Array.isArray(value)
    ? value.map((join: unknown) => readPending(join)).filter((join) => join !== undefined)
    : undefined;
const readBudget = objectOf<MeshBudget>({ waiting: readCount, halvedUntil: nullable(readTime) });

const STATUS: Shape<Omit<MeshStatus, keyof MeshStatusExtras>> = {
  v: when((value): value is typeof MESH_STATUS_VERSION => value === MESH_STATUS_VERSION),
  meshId: readId,
  self: readId,
  generation: readCount,
  sync: oneOf("ok", "stuck"),
  stuck: listOf(readStuckReason),
  members: listOf(readMember),
  revoked: listOf(readRevoked),
  removed: listOf(readRemoved),
  notices: listOf(readNotice),
  pending: readPendingList,
  budget: readBudget,
};
const readStatusBase = objectOf(STATUS);
const readMeshStatus: Reader<MeshStatus> = (value) => {
  const base = readStatusBase(value);
  if (base === undefined || !isJsonObject(value)) return base;
  const extras = readStatusExtras(value);
  return extras === undefined ? undefined : { ...base, ...extras };
};

/**
 * The reasons a host is outside its own view (design 6.4, 3.7): then it has no self line, and says which. A reason of a
 * kind a newer host added may be one too, so it is taken as one (#1139).
 */
const OUTSIDE_OWN_VIEW: ReadonlySet<MeshStuckReason["kind"]> = new Set([
  "possibly_revoked",
  "read_only",
  "removed_undecidable",
  "unknown",
]);

/** What the fields' forms cannot say: one fact in one place, and every member a reason names is in the list. */
function isConsistent(status: MeshStatus): boolean {
  const hostIds = new Set(status.members.map((member) => member.hostId));
  const onSelfLine = status.members.filter((member) => member.line === "self");
  return (
    status.sync === (status.stuck.length === 0 ? "ok" : "stuck") &&
    hostIds.size === status.members.length &&
    (onSelfLine.length === 1
      ? onSelfLine[0]?.hostId === status.self
      : onSelfLine.length === 0 &&
        !hostIds.has(status.self) &&
        status.stuck.some((reason) => OUTSIDE_OWN_VIEW.has(reason.kind))) &&
    status.members.every(
      (member) =>
        member.lineReason === null || member.line === "unknown" || MESH_LINE_STATES_WITH_REASON.includes(member.line),
    ) &&
    status.members.every(
      (member) => member.overCap || (member.name !== null && member.localName !== null && member.fingerprint !== null),
    ) &&
    status.members.every(
      (member) => !member.revokeSuggested || (member.line !== "self" && member.unreachableSince !== null),
    ) &&
    status.stuck.every((reason) => !("member" in reason) || hostIds.has(reason.member))
  );
}

/**
 * The status in a `doriface-mesh` document or a `mesh-status` reply, or undefined when it has another shape or
 * contradicts itself. A member a newer writer added to any object is dropped, so a reader keeps reading a host that ships
 * after it (#728), and a value it added to a closed set reads as `unknown` (a pending join of an unknown kind is left
 * out, #1139); a field the reader knows in another form refuses the document.
 */
export function parseMeshStatus(value: unknown): MeshStatus | undefined {
  const status = readMeshStatus(value);
  return status !== undefined && isConsistent(status) ? status : undefined;
}

const readSoloJoins = objectOf<SoloJoins>({
  v: when((value): value is typeof SOLO_JOINS_VERSION => value === SOLO_JOINS_VERSION),
  self: readId,
  pending: readPendingList,
});

/** The joins in a `doriface-joins` document, read as forward compatibly as the status's own; undefined otherwise. */
export function parseSoloJoins(value: unknown): SoloJoins | undefined {
  return readSoloJoins(value);
}
