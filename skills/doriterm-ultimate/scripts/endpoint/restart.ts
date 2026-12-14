import { RESTART_DELAY_MS, RESTART_EXIT_CODE } from "../src/bunshin/wire.ts";
import type { Clock } from "./clock.ts";

type RestartCode = "restart_binary_unexecutable" | "restart_already_scheduled";

// bunshin's packages/machine-sdk/src/handlers-restart.ts at ef8b2205: same class, codes, messages.
export class RestartInvokeError extends Error {
  readonly code: RestartCode;
  constructor(code: RestartCode, message: string) {
    super(message);
    this.name = "RestartInvokeError";
    this.code = code;
  }
}

export type RestartDeps = {
  readonly pid: number;
  readonly execPath: string;
  readonly platform: string;
  readonly statOf: (path: string) => { readonly isFile: () => boolean; readonly mode: number };
  readonly clock: Clock;
  readonly leave: (code: number) => void;
};

const executableOrThrow = (deps: RestartDeps): void => {
  try {
    const metadata = deps.statOf(deps.execPath);
    if (!metadata.isFile() || (deps.platform !== "win32" && (metadata.mode & 0o111) === 0)) {
      throw new RestartInvokeError(
        "restart_binary_unexecutable",
        "current executable has no execute permission",
      );
    }
  } catch (error) {
    if (error instanceof RestartInvokeError) throw error;
    throw new RestartInvokeError(
      "restart_binary_unexecutable",
      error instanceof Error ? error.message : "current executable is unreadable",
    );
  }
};

export const restartGate = (deps: RestartDeps) => {
  let pending: string | undefined;
  return {
    pending: (): boolean => pending !== undefined,
    prepare: (
      args: unknown,
      id: string,
    ): { readonly scheduledInMs: number; readonly pid: number } => {
      if (typeof args !== "object" || args === null || Array.isArray(args)) {
        throw new RestartInvokeError(
          "restart_binary_unexecutable",
          "agent.restart args must be an object",
        );
      }
      const reason: unknown = Reflect.get(args, "reason");
      if (reason !== undefined && typeof reason !== "string") {
        throw new RestartInvokeError(
          "restart_binary_unexecutable",
          "agent.restart reason must be a string",
        );
      }
      if (pending !== undefined) {
        throw new RestartInvokeError(
          "restart_already_scheduled",
          "agent restart already scheduled",
        );
      }
      executableOrThrow(deps);
      pending = id;
      return { scheduledInMs: RESTART_DELAY_MS, pid: deps.pid };
    },
    /** After the reply: leave once it was sent, or forget the restart when it was not. */
    finish: (id: string, sent: boolean): void => {
      if (pending !== id) return;
      if (!sent) {
        pending = undefined;
        return;
      }
      deps.clock.after(RESTART_DELAY_MS, () => deps.leave(RESTART_EXIT_CODE));
    },
  };
};

export type RestartGate = ReturnType<typeof restartGate>;
