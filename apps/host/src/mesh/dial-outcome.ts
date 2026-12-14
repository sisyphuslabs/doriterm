import { closeCodeOf } from "@doriface/crypto";
import { isHostFull } from "@doriface/relay-client";

export type DialFailure = 4401 | 4404 | 4412 | 4429 | "full";

/** What a failed mesh dial tells the dial policy: its close code, or `full` for a host with no session to spare. */
export function dialFailure(error: unknown): DialFailure {
  if (isHostFull(error)) return "full";
  const code = error instanceof Error ? closeCodeOf(error) : undefined;
  return code === 4429 || code === 4412 || code === 4401 ? code : 4404;
}
