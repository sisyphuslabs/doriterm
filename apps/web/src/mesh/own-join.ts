import type { MeshPendingJoin } from "@doriface/protocol";

type JoinIds = Pick<MeshPendingJoin, "hostId" | "fingerprint">;

/** The card id and device key of this app's own joins on its own computer's host, which it approves itself. */
const own: JoinIds[] = [];

/** Notes this app's ids before its join is asked for, so no read of the host's joins comes before the note (#4731). */
export function noteOwnJoin({ hostId, fingerprint }: JoinIds): void {
  own.push({ hostId, fingerprint });
}

/**
 * Whether a join waiting on a host is this app's own. Nobody has to answer that one, so no list shows it. Both ids are
 * compared whole: another device can carry the same name, and its join is the owner's to answer.
 */
export const isOwnJoin = (join: MeshPendingJoin): boolean =>
  join.kind === "client" && own.some((ids) => ids.hostId === join.hostId && ids.fingerprint === join.fingerprint);
