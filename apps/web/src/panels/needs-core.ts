import { HcRpcError } from "@doriface/protocol";

const MISSING: ReadonlySet<string> = new Set(["unknown_method", "unsupported"]);

/** The core's own reply says it lacks the method: decided from what it answered, never from a version string. */
export function needsNewerCore(cause: unknown): boolean {
  return cause instanceof HcRpcError && MISSING.has(cause.kind);
}
