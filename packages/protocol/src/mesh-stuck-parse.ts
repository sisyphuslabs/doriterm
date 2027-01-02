import { isJsonObject } from "./json.ts";
import {
  listOf,
  nullable,
  objectOf,
  oneOf,
  type Reader,
  readCount,
  readId,
  readName,
  readString,
  readTime,
} from "./mesh-status-guards.ts";
import type { MeshStuckReason } from "./mesh-status.ts";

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
export function readStuckReason(value: unknown): MeshStuckReason | undefined {
  if (!isJsonObject(value)) return undefined;
  const kind = value["kind"];
  if (typeof kind !== "string") return undefined;
  return isStuckKind(kind) ? STUCK_REASONS[kind](value) : { kind: "unknown" };
}
