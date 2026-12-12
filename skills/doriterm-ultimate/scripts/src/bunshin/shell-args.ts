import type { ShellInput, ShellOptions } from "./shell.ts";

export type { ShellInput, ShellOptions } from "./shell.ts";

/** bunshin's shell wire payload: the command and the options a caller gave, nothing else. */
export const shellArgs = (input: ShellInput, options: ShellOptions = {}) => {
  const given =
    typeof input === "string" ? { command: input, ...options } : { ...options, ...input };
  return {
    command: given.command,
    ...(given.cwd === undefined ? {} : { cwd: given.cwd }),
    ...(given.env === undefined ? {} : { env: given.env }),
    ...(given.timeoutMs === undefined ? {} : { timeoutMs: given.timeoutMs }),
  };
};
