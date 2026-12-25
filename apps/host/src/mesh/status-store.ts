import { base64urlEncode, type HostIdentity } from "@doriface/crypto";
import {
  type CardBody,
  type FailClosed,
  failClosedOf,
  hashOf,
  parseRecord,
  type RecordBody,
  recordsHead,
  type Signed,
  verifyCard,
  type View,
  ViewCache,
  viewOf,
} from "@doriface/mesh";
import type { MeshNotice, MeshNoticesProblem, MeshStatus, SoloJoins } from "@doriface/protocol";
import { isRecord } from "../state/files.ts";
import type { MeshFile } from "../state/mesh-file.ts";
import { ownN } from "../state/mesh-tx.ts";
import type { MeshStore } from "../state/mesh.ts";
import type { MeshLiveFacts, MeshHooks } from "./host-hooks.ts";
import type { LocalFacts, MeshSources, RevocationFact, WitnessFacts } from "./status-sources.ts";
import { hostIdOfKey, meshStatus, soloJoins } from "./status.ts";
import { witnessFacts } from "./witness.ts";
import { indexOf } from "./authorize-index.ts";

// `mesh status` on the running host (design 8.6): the stored part of PR 7's MeshSources read from mesh.json and its
// view, the live part from the mesh hooks.

interface Parsed {
  readonly hash: string;
  readonly body: RecordBody;
}

const parsedOf = (records: readonly Signed[]): readonly Parsed[] =>
  records.flatMap((record) => {
    const body = parseRecord(record);
    return body === undefined ? [] : [{ hash: hashOf(record), body }];
  });

function cardsOf(parsed: readonly Parsed[], key: string): readonly CardBody[] {
  return parsed.flatMap(({ body }) => {
    const card = body.subject !== undefined && "card" in body.subject ? verifyCard(body.subject.card) : undefined;
    return card?.signPub === key ? [card] : [];
  });
}

/** The latest name record about `key`, if any (design 7.5). */
function lastNameOf(parsed: readonly Parsed[], key: string): string | undefined {
  return parsed
    .flatMap(({ body }) => {
      const subject = body.subject;
      return subject !== undefined && "name" in subject && subject.signPub === key ? [subject.name] : [];
    })
    .at(-1);
}

/** The revoke behind every revoked key: its effective revokes' signers, the latest one's reason and time. */
function revocationsOf(parsed: readonly Parsed[], view: View): ReadonlyMap<string, RevocationFact> {
  const facts = new Map<string, RevocationFact>();
  for (const key of view.revoked) {
    const naming = parsed.filter(({ body }) => {
      const subject = body.subject;
      return body.type === "revoke" && subject !== undefined && "signPubs" in subject && subject.signPubs.includes(key);
    });
    const revokes = naming.filter(({ hash }) => view.eff.has(hash));
    const latest = revokes.at(-1)?.body;
    const card = cardsOf(parsed, key).at(-1);
    if (latest?.subject === undefined || !("reason" in latest.subject) || card === undefined) continue;
    const renamed = lastNameOf(parsed, key);
    facts.set(key, {
      name: renamed ?? card.name,
      noisePub: card.noisePub,
      by: [...new Set(revokes.map(({ body }) => body.by))],
      reason: latest.subject.reason,
      at: isoOf(latest.at),
    });
  }
  return facts;
}

const field = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined);

/** A record's `at` is the signer's display time, in any form it chose: an ISO instant when it reads as one. */
function isoOf(value: string | undefined): string | null {
  const time = value === undefined ? Number.NaN : Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function dateOf(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function localOf(file: MeshFile, view: View, self: string, live: MeshLiveFacts): LocalFacts {
  const keys = [...view.members, ...view.revoked];
  const byHostId = new Map(keys.map((key) => [hostIdOfKey(key), key]));
  const localNames = new Map(
    Object.entries(file.local).flatMap(([hostId, entry]) => {
      const key = byHostId.get(hostId);
      const name = field(entry, "name");
      return key === undefined || typeof name !== "string" ? [] : [[key, name] as const];
    }),
  );
  return {
    meshId: file.meshId,
    self,
    generation: file.generation,
    records: file.records.length,
    counter: { file: file.selfN, mesh: Math.max(ownN(file.records, self), live.peerCounter) },
    localNames,
    readOnlyUntil: dateOf(file.readOnlyUntil),
    possiblyRevoked: live.possiblyRevoked,
  };
}

/** What a status reads from the records alone. */
export interface RecordFacts {
  readonly view: View;
  readonly admitter: ReadonlyMap<string, string>;
  readonly revocations: ReadonlyMap<string, RevocationFact>;
  readonly failClosed: readonly FailClosed[];
  readonly witness: ReadonlyMap<string, WitnessFacts>;
  /** The hashes of the admission records in these records, including members that later left or were removed. */
  readonly admissionHashes: ReadonlySet<string>;
}

export function recordFactsOf(records: readonly Signed[], self: string, cache: ViewCache): RecordFacts {
  const view = viewOf(records, cache);
  const parsed = parsedOf(records);
  /** The founder is admitted by its own found record; PR 7's ViewFacts gives it no admitter. */
  const foundHash = parsed.find(({ body }) => body.type === "found")?.hash;
  const others = [...view.members].filter((key) => key !== self);
  return {
    view,
    admitter: new Map([...view.admitter].filter(([key]) => view.governing.get(key) !== foundHash)),
    revocations: revocationsOf(parsed, view),
    failClosed: failClosedFor(failClosedOf(records, cache), self),
    witness: new Map(others.map((key) => [key, witnessFacts(records, view, self, key, cache)])),
    admissionHashes: new Set(
      parsed.flatMap(({ hash, body }) => (body.type === "admit" || body.type === "readmit" ? [hash] : [])),
    ),
  };
}

export function meshSourcesOf(
  file: MeshFile,
  facts: RecordFacts,
  self: string,
  live: MeshLiveFacts,
  notices: readonly MeshNotice[] = [],
  noticesProblem?: MeshNoticesProblem | undefined,
): MeshSources {
  const { view } = facts;
  /** A host its own view no longer holds lists the view's members only, and says it is possibly revoked. */
  const inView = view.members.has(self);
  const index = file.index?.generation === file.generation ? file.index : indexOf(file.records, view, file.generation);
  return {
    clientLastSessionAt: new Map(
      index.members.flatMap((member) =>
        member.kind === "client" && member.lastSessionAt !== undefined
          ? [[member.signPub, member.lastSessionAt] as const]
          : [],
      ),
    ),
    clients: new Set(index.members.flatMap((member) => (member.kind === "client" ? [member.signPub] : []))),
    view: {
      members: new Set(index.members.map((member) => member.signPub)),
      revoked: view.revoked,
      noise: view.noise,
      admitter: facts.admitter,
      name: view.name,
    },
    revocations: facts.revocations,
    failClosed: facts.failClosed,
    local: { ...localOf(file, view, self, live), possiblyRevoked: live.possiblyRevoked || !inView },
    notices: notices.filter((notice) => facts.admissionHashes.has(notice.id)),
    ...(noticesProblem === undefined ? {} : { noticesProblem }),
    pending: live.pending,
    peers: live.peers,
    lines: live.lines,
    budget: live.budget,
    witnessPool: (subject) => facts.witness.get(subject) ?? { pool: [], ask: null },
  };
}

/**
 * The fail-closed removals as this host reports them (design 3.7). At 0:0 the record set cannot tell the sides
 * apart, but this host knows it is honest: a revoked key that removed it is the culprit, so the mirror facts, by this
 * host or by the keys that culprit removed, are the honest side's own revokes and are left out.
 */
function failClosedFor(facts: readonly FailClosed[], self: string): readonly FailClosed[] {
  const culprits = facts.filter((fact) => fact.removed.includes(self));
  if (culprits.length === 0) return facts;
  // A key a culprit removed is honest only when it removed this host itself in no fact: two culprits can name each other.
  const culpritKeys = new Set(culprits.map((fact) => fact.revokedKey));
  const honest = new Set([self, ...culprits.flatMap((fact) => fact.removed).filter((key) => !culpritKeys.has(key))]);
  return facts.filter((fact) => !honest.has(fact.revokedKey));
}

/**
 * Each store's last {@link RecordFacts}: a running host publishes its status every 10 s and evaluating a long history
 * takes most of that, so it is done again only when the records changed.
 */
const kept = new WeakMap<MeshStore, { readonly digest: string; readonly facts: RecordFacts }>();

function keptFactsOf(store: MeshStore, records: readonly Signed[], digest: string, self: string): RecordFacts {
  const known = kept.get(store);
  if (known?.digest === digest) return known.facts;
  const facts = recordFactsOf(records, self, new ViewCache());
  kept.set(store, { digest, facts });
  return facts;
}

/** This host's mesh status now, or undefined while it is in no mesh: the host's `meshStatus`. */
export function storedMeshStatus(store: MeshStore, identity: HostIdentity, hooks: MeshHooks): MeshStatus | undefined {
  // A provisional first join is visible for approval, but is never a source for authorization or sync.
  const file = store.read() ?? store.pendingFoundForStatus();
  if (file === undefined) return undefined;
  const self = base64urlEncode(identity.sign.publicKey);
  const records = recordsHead(file.records);
  const facts = keptFactsOf(store, file.records, records.digest, self);
  const now = new Date();
  const { notices, problem: noticesProblem } = store.joinLog.snapshot(
    now,
    file.joins.filter((join) => facts.admissionHashes.has(join.id)),
  );
  return { ...meshStatus(meshSourcesOf(file, facts, self, hooks.live(), notices, noticesProblem), now), records };
}

/** The joins this host publishes while it is in no mesh, or undefined in a mesh (its status carries them): `soloJoins`. */
export function storedSoloJoins(store: MeshStore, identity: HostIdentity, hooks: MeshHooks): SoloJoins | undefined {
  if (store.read() !== undefined || store.pendingFoundForStatus() !== undefined) return undefined;
  return soloJoins(identity.hostId, hooks.live().pending);
}
