// What a machine said when a terminal operation failed. An operation rejects with a session error
// whose cause chain holds the machine's own error: its `name`, its `message`, an own string `code`
// and, for some codes, an own `result` the way bunshin's HubTransportError carries one.
import type { CommandStatus } from "./command-types.ts";
import { type Core, statusOf } from "./recorded-command-core.ts";
import { BunshinSessionError, CommandHandleLostError } from "./errors.ts";
import { parseTerminalLifecycle, type TerminalLifecycle } from "./terminal-wire.ts";

const ownField = (error: Error, key: string): unknown =>
  Object.hasOwn(error, key) ? Reflect.get(error, key) : undefined;

/** The first error along the cause chain that carries an own string `code`, past the wrapper. */
const failureOf = (error: unknown): Error | undefined => {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current instanceof Error && !seen.has(current)) {
    const wrapper = current instanceof BunshinSessionError;
    if (!wrapper && typeof ownField(current, "code") === "string") return current;
    seen.add(current);
    current = current.cause;
  }
  return undefined;
};

export const machineCode = (error: unknown): string | undefined => {
  const failure = failureOf(error);
  const code = failure === undefined ? undefined : ownField(failure, "code");
  return typeof code === "string" ? code : undefined;
};

export const machineResult = (error: unknown): unknown => {
  const failure = failureOf(error);
  return failure === undefined ? undefined : ownField(failure, "result");
};

/** bunshin's two agents phrase the gap differently; each names the offset replay resumes at. */
const RETAINED_FROM = /(?:replay is available from|precedes retained output at) (\d+)/;

/** bunshin's replayGapRetainedFrom: a gap whose message carries no offset is not resumable. */
export const replayGapRetainedFrom = (error: unknown): number | undefined => {
  const failure = failureOf(error);
  if (failure === undefined || ownField(failure, "code") !== "replay_gap") return undefined;
  const offset = RETAINED_FROM.exec(failure.message)?.[1];
  const parsed = offset === undefined ? Number.NaN : Number.parseInt(offset, 10);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
};

const lostLifecycle = (error: unknown): TerminalLifecycle & { readonly state: "lost" } => {
  const result = machineResult(error);
  const lifecycle = parseTerminalLifecycle(
    typeof result === "object" && result !== null ? Reflect.get(result, "lifecycle") : undefined,
  );
  return lifecycle?.state === "lost"
    ? lifecycle
    : { state: "lost", reason: "unknown_handle", stdinOpen: false, outputClosed: false };
};

/** A forgotten handle becomes a lost status that status() keeps answering; anything else passes on. */
export const translate = (core: Core, error: unknown): Error => {
  if (machineCode(error) === "unknown_handle" && error instanceof Error) {
    const lost = lostLifecycle(error);
    const status: CommandStatus = {
      ...statusOf(core, core.latest, core.statusReader.omitted),
      state: lost.state,
      lifecycle: lost,
    };
    core.cachedStatus = status;
    return new CommandHandleLostError(core.handleId, lost.reason);
  }
  return error instanceof Error ? error : new Error(String(error));
};
