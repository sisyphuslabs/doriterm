import { hasCode } from "../errors.ts";
import type { Hc } from "../hc/client.ts";
import type { Guard } from "./command-guard.ts";
import type { Cursor } from "./command-output.ts";
import type { CommandStatus, CommandWriteResult } from "./command-types.ts";
import {
  CapabilityUnavailableError,
  CommandHandleLostError,
  CommandKilledError,
  StdinActivityTimeoutError,
} from "./errors.ts";

const ACTIVITY_MS = { min: 250, max: 10_000 } as const;

export type StdinDeps = {
  readonly hc: Hc;
  readonly handleId: string;
  readonly guard: Guard;
  readonly killed: () => boolean;
  /** Throws once the handle's machine may no longer start a call. */
  readonly refuse: () => void;
  readonly waitSlice: (seconds: number) => Promise<unknown>;
  /** A private cursor at what the terminal shows now. */
  readonly markNow: () => Promise<Cursor>;
  /** Reads past `cursor` and answers it as a status; `running` says the command still runs. */
  readonly readPast: (
    cursor: Cursor,
  ) => Promise<{ readonly status: CommandStatus; readonly running: boolean }>;
};

export const stdinWriter = (deps: StdinDeps) => {
  const target = { terminal: deps.handleId };

  const type = async (data: string): Promise<number> => {
    if (deps.killed()) throw new CommandKilledError(deps.handleId);
    await deps.guard("send to");
    const lines = data.split("\n");
    const rest = lines.pop() ?? "";
    if (rest !== "") {
      throw new CapabilityUnavailableError(
        "write_stdin",
        "hc submits whole lines: end the data with a newline",
      );
    }
    for (const line of lines) {
      await deps.hc.terminal.send({ ...target, text: line }).catch((error: unknown) => {
        throw hasCode(error, "not_found") ? new CommandHandleLostError(deps.handleId) : error;
      });
    }
    return Buffer.byteLength(data);
  };

  function write(data: string): Promise<void>;
  function write(
    data: string,
    options: { readonly expectActivityMs: number },
  ): Promise<CommandWriteResult>;
  async function write(
    data: string,
    options?: { readonly expectActivityMs: number },
  ): Promise<void | CommandWriteResult> {
    deps.refuse();
    if (options === undefined) {
      await type(data);
      return;
    }
    const gate = options.expectActivityMs;
    if (
      data === "" ||
      !Number.isInteger(gate) ||
      gate < ACTIVITY_MS.min ||
      gate > ACTIVITY_MS.max
    ) {
      throw new TypeError(
        "stdin activity gate requires nonempty data and expectActivityMs in 250..10000",
      );
    }
    // Only text printed after the input counts as its effect, so the cursor is taken before it.
    const before = await deps.markNow();
    const acceptedBytes = await type(data);
    await deps.waitSlice(gate / 1000);
    const { status, running } = await deps.readPast(before);
    if (status.output === "" && running) throw new StdinActivityTimeoutError(status, acceptedBytes);
    return { status, stdinEffect: { observed: true, acceptedBytes } };
  }

  return write;
};
