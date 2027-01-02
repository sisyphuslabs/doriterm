import {
  isJsonObject,
  type JsonValue,
  type MachineView,
  type MeshPendingJoin,
  type MeshStatus,
} from "@doriface/protocol";
import { isOwnJoin } from "./own-join.ts";

export type Verdict = "approve" | "deny";

/**
 * What the host made of the last answer, which it writes back beside it (`apps/host/src/mesh/approval-doc.ts`): not
 * read yet, taken (`decided: true`), no such join held there any more (`decided: false`: it expired, or was answered
 * elsewhere), or refused with a reason (`error`).
 */
export type HostOutcome =
  | { readonly kind: "sent" }
  | { readonly kind: "taken" }
  | { readonly kind: "gone" }
  | { readonly kind: "refused"; readonly reason: string; readonly triesLeft?: number };

export interface Answered {
  readonly nonce: string;
  readonly verdict: Verdict;
  readonly outcome: HostOutcome;
}

/**
 * A pending join and the machine that holds it. Pending joins live in the inviting host's memory and are published only
 * in its own status document, so an owner looking at another machine reads them there and answers through that
 * machine's approval document.
 */
export interface JoinRequest {
  readonly join: MeshPendingJoin;
  /** The machine that holds the join, as machine.list lists it; null for this core. */
  readonly machine: MachineView | null;
  /** That machine's answer document, when it names this join. */
  readonly answered: Answered | undefined;
}

function outcomeIn(value: { readonly [key: string]: JsonValue }): HostOutcome {
  const error = value["error"];
  const triesLeft = value["triesLeft"];
  if (typeof error === "string")
    return { kind: "refused", reason: error, ...(typeof triesLeft === "number" ? { triesLeft } : {}) };
  const decided = value["decided"];
  if (decided === true) return { kind: "taken" };
  if (decided === false) return { kind: "gone" };
  return { kind: "sent" };
}

export function answeredIn(value: JsonValue): Answered | undefined {
  if (!isJsonObject(value)) return undefined;
  const approve = value["approve"];
  const deny = value["deny"];
  if (typeof approve === "string") return { nonce: approve, verdict: "approve", outcome: outcomeIn(value) };
  if (typeof deny === "string") return { nonce: deny, verdict: "deny", outcome: outcomeIn(value) };
  return undefined;
}

/** Whether this answer ended a waiting device's request for good: it was denied, or its last try was wrong. */
const ended = ({ verdict, outcome }: Answered): boolean =>
  (verdict === "deny" && outcome.kind === "taken") || (outcome.kind === "refused" && outcome.triesLeft === 0);

/**
 * An answer the host took holds until the request leaves its document: for a machine or a browser that is once the other
 * side has confirmed as well, and by then the document may name the answer to another request.
 */
const takenBefore = (
  asked: readonly JoinRequest[],
  nonce: string,
  machine: MachineView | null,
): Answered | undefined => {
  const answered = asked.find(({ join, machine: on }) => join.nonce === nonce && on?.name === machine?.name)?.answered;
  return answered?.outcome.kind === "taken" ? answered : undefined;
};

/**
 * `asked` are the requests this app answered by their digits: the host drops an ended request from its document at once, and the person
 * who ended it still has to read that it is over.
 */
export const requestsIn = (
  pending: readonly MeshPendingJoin[],
  machine: MachineView | null,
  answer: JsonValue,
  asked: readonly JoinRequest[],
): JoinRequest[] => {
  const answered = answeredIn(answer);
  const held = pending
    .filter((join) => !isOwnJoin(join))
    .map((join) => ({
      join,
      machine,
      answered: answered?.nonce === join.nonce ? answered : takenBefore(asked, join.nonce, machine),
    }));
  if (answered === undefined || !ended(answered)) return held;
  const over = asked.find(
    ({ join, machine: on }) =>
      join.nonce === answered.nonce && on?.name === machine?.name && !pending.some((each) => each.nonce === join.nonce),
  );
  return over === undefined ? held : [...held, { ...over, answered }];
};

/** The name a join's holder goes by: the machine as machine.list names it, or this host by its mesh name. */
export function holderOf(request: JoinRequest, status: MeshStatus): string {
  if (request.machine !== null) return request.machine.name;
  return status.members.find((member) => member.hostId === status.self)?.name ?? status.self;
}
