import { CapabilityUnavailableError, direct } from "./errors.ts";
import type { Remote } from "./remote.ts";

// A token is checked by the executor and nowhere else: a caller-side path runs with the hc core's
// own access, so a token-scoped machine never takes one.
export const tokenNeedsExecutor = (operation: string, alias: string): CapabilityUnavailableError =>
  direct(
    new CapabilityUnavailableError(
      operation,
      `a capability token is enforced by the executor, and this call on ${alias} would run on the caller side with the core's full access`,
    ),
  );

export const onCallerSide = <T>(
  remote: Remote,
  operation: string,
  work: () => Promise<T>,
): Promise<T> =>
  remote.capabilityToken === undefined
    ? work()
    : Promise.reject(tokenNeedsExecutor(operation, remote.alias));
