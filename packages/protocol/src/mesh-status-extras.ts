import { isJsonObject } from "./json.ts";
import {
  nullable,
  objectOf,
  oneOf,
  oneOfOrUnknown,
  type Reader,
  readCount,
  readString,
  readTime,
  when,
} from "./mesh-status-guards.ts";
import type { MeshNoticesProblem, MeshRecordsHead, MeshRelaySessions, MeshStatus, MeshUplink } from "./mesh-status.ts";

/** The status fields newer hosts added: each may be absent, and a present one of another form refuses the document. */
export type MeshStatusExtras = Pick<
  MeshStatus,
  "uplink" | "records" | "sessions" | "noticesMore" | "noticesProblem" | "noticesLost"
>;

export const readUplink = objectOf<MeshUplink>({
  state: oneOfOrUnknown("up", "reconnecting", "stopped"),
  since: readTime,
  reason: nullable(readString),
});
const readRecordsHead = objectOf<MeshRecordsHead>({
  count: readCount,
  digest: when((value): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value)),
});

const readSessions = objectOf<MeshRelaySessions>({ devices: readCount, peers: readCount, other: readCount });
const readNoticesProblem = oneOf("damaged", "unreadable") satisfies Reader<MeshNoticesProblem>;

const REFUSED = Symbol("refused");
const optional = <T>(read: Reader<T>, raw: unknown): T | undefined | typeof REFUSED =>
  raw === undefined ? undefined : (read(raw) ?? REFUSED);

export function readStatusExtras(value: unknown): MeshStatusExtras | undefined {
  if (!isJsonObject(value)) return {};
  const uplink = optional(readUplink, value["uplink"]);
  const records = optional(readRecordsHead, value["records"]);
  const sessions = optional(readSessions, value["sessions"]);
  const noticesMore = optional(readCount, value["noticesMore"]);
  const noticesProblem = optional(readNoticesProblem, value["noticesProblem"]);
  const noticesLost = optional(readString, value["noticesLost"]);
  if (
    uplink === REFUSED ||
    records === REFUSED ||
    sessions === REFUSED ||
    noticesMore === REFUSED ||
    noticesProblem === REFUSED ||
    noticesLost === REFUSED
  )
    return undefined;
  return {
    ...(uplink === undefined ? {} : { uplink }),
    ...(records === undefined ? {} : { records }),
    ...(sessions === undefined ? {} : { sessions }),
    ...(noticesMore === undefined ? {} : { noticesMore }),
    ...(noticesProblem === undefined ? {} : { noticesProblem }),
    ...(noticesLost === undefined ? {} : { noticesLost }),
  };
}
