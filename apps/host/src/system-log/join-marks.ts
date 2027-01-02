import { messageOf } from "@doriface/protocol";
import type { Pairing } from "../state/devices.ts";
import type { JoinMark } from "./join-mark.ts";
import type { SystemLog } from "./system-log.ts";

/** Writes everybody who comes in to the system's log; a log that takes none is said once and stops nobody. */
export function joinMarks(system: SystemLog | undefined, hostId: string, log: (line: string) => void) {
  let said = false;
  const write = (mark: JoinMark): void => {
    system?.write(hostId, mark).catch((error: unknown) => {
      if (said) return;
      said = true;
      log(`system log: who comes in is not written there: ${messageOf(error)}`);
    });
  };
  return {
    joined: (
      notices: readonly { readonly seenAt: string; readonly name: string; readonly fingerprint: string }[],
    ): void => {
      for (const { seenAt, name, fingerprint } of notices) write({ at: seenAt, name, fingerprint });
    },
    paired: ({ pairedAt, name, fingerprint }: Pairing): void => write({ at: pairedAt, name, fingerprint }),
  };
}
