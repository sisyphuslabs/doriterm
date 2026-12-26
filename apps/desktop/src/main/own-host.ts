import { base64urlDecode, hostIdOf } from "@doriface/crypto";
import { controlSocketPathProblem } from "@doriface/host/control-socket-path";
import type { OwnHostEndpoint } from "../shared/bridge.ts";
import { localHostSignPub } from "./local-host-key.ts";
import { type LocalHost, LocalHostStartError, statePathTooLongError } from "./local-host.ts";
import { requestRunningHost } from "./running-host.ts";

/**
 * Starts this computer's own host for an app that would reach it over the relay, when it is one of `hostIds` and does
 * not run (#5208). Undefined when there is nothing to start: all of `hostIds` are other machines', this computer's identity cannot
 * be read, or its host runs already or is a service's to run (#2805), and the app stays that host's device.
 */
export async function startOwnHost(
  hostIds: readonly string[],
  host: Pick<LocalHost, "stateDir" | "startWithoutOffer">,
  runByService: (stateDir: string) => boolean,
  log: (line: string) => void,
): Promise<OwnHostEndpoint | undefined> {
  const dir = host.stateDir();
  if (dir === undefined) return undefined;
  const signPub = await localHostSignPub(dir).catch((error: unknown) => {
    log(`this computer's host identity cannot be read: ${String(error)}`);
    return undefined;
  });
  const hostId = signPub === undefined ? undefined : hostIdOf(base64urlDecode(signPub));
  if (hostId === undefined || !hostIds.includes(hostId)) return undefined;
  const problem = controlSocketPathProblem(dir);
  if (problem !== undefined) throw statePathTooLongError(problem);
  if (runByService(dir)) return undefined;
  if ((await requestRunningHost(dir, { op: "pair-state" })).kind !== "no-host") return undefined;
  try {
    return { ...(await host.startWithoutOffer()), hostId };
  } catch (error) {
    if (error instanceof LocalHostStartError && error.failure.code === "already-running") return undefined;
    throw error;
  }
}
