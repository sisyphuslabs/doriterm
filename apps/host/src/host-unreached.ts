import { existsSync } from "node:fs";
import { connectCode, controlSocketPath } from "./control-socket-path.ts";

/** A host may be running, but the request did not reach it or its answer did not come back; the message says why. */
export class HostUnreached extends Error {
  override readonly name = "HostUnreached";
}

/** The error for a connect to host.sock that failed although a host may listen there. */
export function unreached(error: unknown): HostUnreached {
  const code = connectCode(error);
  return new HostUnreached(
    code === "EAGAIN"
      ? "doriface-host is running but too busy to take this request (EAGAIN): try again in a moment"
      : `host.sock could not be reached (${String(code ?? error)}), so whether doriface-host runs is not known`,
    { cause: error },
  );
}

/** Why a request found no host, for the message that says so. */
export const noHostReason = (stateDir: string): string =>
  existsSync(controlSocketPath(stateDir)) ? "nobody answers on its host.sock" : "it has no host.sock";
