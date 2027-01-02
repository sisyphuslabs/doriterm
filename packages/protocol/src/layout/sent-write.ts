import { messageOf } from "../message-of.ts";
import { isJsonObject, type JsonObject, type JsonValue } from "../json.ts";

/** A write whose answer never came: the version it was made at, and what it (and any try after it at that version) sent. */
export interface SentWrite {
  readonly version: number;
  readonly docs: readonly JsonObject[];
}

/**
 * A write the core may have taken: its connection failed before the answer. `sent` goes with the edit when it is made
 * again, so a write that landed is not made a second time.
 */
export class UnansweredWriteError extends Error {
  override readonly name = "UnansweredWriteError";
  readonly sent: SentWrite;

  constructor(cause: unknown, sent: SentWrite) {
    super(messageOf(cause), { cause });
    this.sent = sent;
  }
}

/**
 * What became of `sent` by a later read. A write is a compare-and-set, so it can only have made the version after its own:
 * the value there says whose that version is. Once another client has written past it nothing does (`unknown`), and
 * while the version has not moved the write can still land (`open`).
 */
export function fateOf(
  sent: SentWrite,
  read: { readonly doc: JsonObject | null; readonly version: number },
): "open" | "landed" | "refused" | "unknown" {
  if (read.version <= sent.version) return "open";
  if (sent.docs.some((doc) => sameJson(doc, read.doc))) return "landed";
  return read.version === sent.version + 1 ? "refused" : "unknown";
}

/** Whether two JSON values are equal whatever order their keys are in: the core stores a document with its keys sorted. */
export function sameJson(a: JsonValue, b: JsonValue): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((each: JsonValue, index) => sameJson(each, b[index] ?? null));
  if (!isJsonObject(a) || !isJsonObject(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && sameJson(a[key] ?? null, b[key] ?? null))
  );
}
