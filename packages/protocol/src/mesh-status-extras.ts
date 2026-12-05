import { isJsonObject } from "./json.ts";
import {
  nullable,
  objectOf,
  oneOfOrUnknown,
  type Reader,
  readCount,
  readString,
  readTime,
  when,
} from "./mesh-status-guards.ts";
import type { MeshRecordsHead, MeshStatus, MeshUplink } from "./mesh-status.ts";
import { readRelayUsage } from "./relay-usage.ts";

/**
 * The status fields newer hosts added: each may be absent, and a present one of another form refuses the document, but
 * for the relay usage, which only informs and is left out instead.
 */
export type MeshStatusExtras = Pick<MeshStatus, "uplink" | "records" | "relayUsage">;

const readUplink = objectOf<MeshUplink>({
  state: oneOfOrUnknown("up", "reconnecting", "stopped"),
  since: readTime,
  reason: nullable(readString),
});
const readRecordsHead = objectOf<MeshRecordsHead>({
  count: readCount,
  digest: when((value): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value)),
});

const REFUSED = Symbol("refused");
const optional = <T>(read: Reader<T>, raw: unknown): T | undefined | typeof REFUSED =>
  raw === undefined ? undefined : (read(raw) ?? REFUSED);

export function readStatusExtras(value: unknown): MeshStatusExtras | undefined {
  if (!isJsonObject(value)) return {};
  const uplink = optional(readUplink, value["uplink"]);
  const records = optional(readRecordsHead, value["records"]);
  if (uplink === REFUSED || records === REFUSED) return undefined;
  const relayUsage = readRelayUsage(value["relayUsage"]);
  return {
    ...(uplink === undefined ? {} : { uplink }),
    ...(records === undefined ? {} : { records }),
    ...(relayUsage === undefined ? {} : { relayUsage }),
  };
}
