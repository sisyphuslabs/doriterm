import { DoritermError, hasCode } from "../errors.ts";
import type { Rpc } from "../rpc.ts";
import { getTerminal, isProtected } from "../terminals.ts";
import { CapabilityUnavailableError, CommandHandleLostError } from "./errors.ts";
import type { CommandState } from "./command-types.ts";
import type { Remote } from "./remote.ts";

/** Resolves when this client may `action` the terminal; throws `protected` when it may not. */
export type Guard = (action: string) => Promise<void>;

export const spawnedGuard: Guard = () => Promise.resolve();

const rpcOf =
  (remote: Remote): Rpc =>
  (method, params = {}) =>
    remote.hc.callAny(method, params);

/** A terminal named by address only is changed only when it is not the person's own. */
export const foreignGuard =
  (remote: Remote, handleId: string): Guard =>
  async (action) => {
    const terminal = await getTerminal(rpcOf(remote), handleId).catch((error: unknown) => {
      throw hasCode(error, "not_found") ? new CommandHandleLostError(handleId) : error;
    });
    if (isProtected(terminal)) {
      throw new DoritermError(
        "protected",
        `${handleId} (${terminal.name ?? "unnamed"}) is the person's own terminal; refusing to ${action} it`,
        "leave it alone; start your own command with m.spawn(command)",
      );
    }
  };

export const lostIfGone =
  (handleId: string) =>
  (error: unknown): never => {
    throw hasCode(error, "not_found") ? new CommandHandleLostError(handleId) : error;
  };

const KNOWN: readonly CommandState[] = [
  "starting",
  "running",
  "waiting_input",
  "exited",
  "killed",
  "lost",
];

/** bunshin's check of `until`; hc reports no starting or waiting-for-input phase. */
export const checkUntil = (until: readonly CommandState[]): void => {
  if (until.length === 0 || until.some((state) => !KNOWN.includes(state))) {
    throw new TypeError("until must be a nonempty array of known terminal states");
  }
  const unseen = until.filter((state) => state === "starting" || state === "waiting_input");
  if (unseen.length > 0) {
    throw new CapabilityUnavailableError(
      `wait until ${unseen.join(",")}`,
      "hc reports only running and ended terminals, never a starting or waiting-for-input phase",
    );
  }
};
