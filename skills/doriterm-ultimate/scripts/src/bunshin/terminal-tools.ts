import { count, list, rawOf, text } from "../json.ts";
import { foreignGuard } from "./command-guard.ts";
import { frameOf, spawn } from "./command-spawn.ts";
import { commandHandle, type CommandState, type StartedCommand } from "./command.ts";
import { CapabilityUnavailableError } from "./errors.ts";
import { need } from "./invoke.ts";
import type { Remote } from "./remote.ts";

const DEFAULT_YIELD_MS = 250;
const STATES: readonly CommandState[] = [
  "starting",
  "running",
  "waiting_input",
  "exited",
  "killed",
  "lost",
];

const isState = (value: unknown): value is CommandState => STATES.some((state) => state === value);

const untilOf = (given: unknown): readonly CommandState[] => {
  if (given === undefined) return ["exited", "killed", "lost"];
  const named = list({ given }, "given");
  const states = named.filter(isState);
  if (!Array.isArray(given) || named.length === 0 || states.length !== named.length) {
    throw new TypeError("until must be a nonempty array of known terminal states");
  }
  return states;
};

// bunshin's terminal tools take its wire arguments (`handle_id`, `cmd`, `workdir`, `yield_ms`).
export const terminalTools = (
  remote: Remote,
  now: () => number,
  on: <T>(operation: string, work: () => Promise<T>) => Promise<T>,
) => {
  const handles = new Map<string, StartedCommand & { readonly startedAtMs: number }>();
  const keep = (command: StartedCommand) => {
    handles.set(command.handle.handleId, { ...command, startedAtMs: now() });
    return command.handle;
  };
  // A handle this client did not spawn may name the person's terminal: it is guarded.
  const known = (handleId: string) => {
    const hit = handles.get(handleId) ?? {
      ...commandHandle(remote, handleId, now(), now, { guard: foreignGuard(remote, handleId) }),
      startedAtMs: now(),
    };
    handles.set(handleId, hit);
    return hit;
  };
  // A tool call was admitted when it started: the frame that closes it is read even when the
  // machine's deadline passed meanwhile.
  const frame = async (handleId: string) => {
    const { read, startedAtMs } = known(handleId);
    return frameOf(handleId, await read(), startedAtMs);
  };
  return {
    keep,
    tools: {
      exec_command: (given: unknown) =>
        on("exec_command", async () => {
          const args = rawOf(given);
          const workdir = text(args, "workdir");
          const options = workdir === undefined ? {} : { cwd: workdir };
          return frame(keep(await spawn(remote, need(args, "cmd"), options, now)).handleId);
        }),
      write_stdin: (given: unknown) =>
        on("write_stdin", async () => {
          const args = rawOf(given);
          const handleId = need(args, "handle_id");
          const data = text(args, "data") ?? "";
          const { handle, startedAtMs } = known(handleId);
          const expectActivityMs = count(args, "expectActivityMs");
          if (expectActivityMs === undefined) {
            if (data !== "") await handle.write(data);
            return frame(handleId);
          }
          const wrote = await handle.write(data, { expectActivityMs });
          return {
            ...frameOf(handleId, wrote.status, startedAtMs),
            stdinEffect: wrote.stdinEffect,
          };
        }),
      wait_for_command: (given: unknown) =>
        on("wait_for_command", async () => {
          const args = rawOf(given);
          const handleId = need(args, "handle_id");
          if (args["last_seq"] !== undefined) {
            throw new CapabilityUnavailableError(
              "wait_for_command.last_seq",
              "hc keeps no output sequence to resume from; each frame carries the output not yet handed out",
            );
          }
          const { handle, startedAtMs } = known(handleId);
          const waited = await handle.wait({
            until: untilOf(args["until"]),
            timeoutSeconds: (count(args, "yield_ms") ?? DEFAULT_YIELD_MS) / 1000,
          });
          return frameOf(handleId, waited.status, startedAtMs);
        }),
      kill_terminal: (given: unknown) =>
        on("kill_terminal", async () => {
          const handleId = need(rawOf(given), "handle_id");
          const { handle } = known(handleId);
          await handle.kill();
          const lifecycle = { state: "killed", stdinOpen: false, outputClosed: true } as const;
          return { handleId, state: "task-failed", lifecycle, reason: "killed" } as const;
        }),
    },
  };
};
