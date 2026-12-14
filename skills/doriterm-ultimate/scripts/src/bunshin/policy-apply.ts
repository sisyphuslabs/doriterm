import { LONG_SHELL_BUDGET_MS, type DevicePolicy } from "./policy.ts";
import { quote, type Remote } from "./remote.ts";

type Listed = { readonly alias: string; readonly tags: readonly string[] };

// bunshin's directory shows a machine under its policy's alias and tags when the policy sets them
// (hub-core mesh/directory-projection.ts).
export const rowWithPolicy = <Row extends Listed>(row: Row, policy: DevicePolicy): Row => ({
  ...row,
  alias: policy.alias ?? row.alias,
  tags: policy.tags ?? row.tags,
});

export type PolicyShell = {
  readonly command: string;
  readonly env: Readonly<Record<string, string>>;
};

// As machine-sdk agent-policy.ts builds the agent's PATH: the machine's own entries without the
// empty ones, then pathAppend, each kept once in that order. The machine's PATH is only known
// there, so the shell computes it.
const pathLine = (pathAppend: readonly string[]): string =>
  [
    "PATH=$(set -f; IFS=:; p=",
    ` for d in $PATH ${pathAppend.map(quote).join(" ")}; do`,
    '  [ -n "$d" ] || continue',
    '  case ":$p:" in (*":$d:"*) ;; (*) p=${p:+$p:}$d;; esac',
    " done",
    " printf '%s' \"$p\"); export PATH",
  ].join("\n");

/**
 * A shell call under the policy. As in bunshin, a PATH the call sets itself replaces the policy's,
 * and the policy's alias reaches the command as BUNSHIN_ALIAS over whatever the call set.
 */
export const policyShell = (
  policy: DevicePolicy,
  request: { readonly command: string; readonly env?: Readonly<Record<string, string>> },
): PolicyShell => {
  const env = {
    ...request.env,
    ...(policy.alias === undefined ? {} : { BUNSHIN_ALIAS: policy.alias }),
  };
  const ownPath = request.env !== undefined && "PATH" in request.env;
  const command = ownPath
    ? request.command
    : `${pathLine(policy.pathAppend ?? [])}\n${request.command}`;
  return { command, env };
};

export const shellBudgetMs = (
  policy: DevicePolicy,
  requestedMs?: number,
  machineEnv: Readonly<Record<string, string | undefined>> = {},
): number => {
  const budget =
    requestedMs ??
    policy.longShellBudgetMs ??
    Number(machineEnv["BUNSHIN_LONG_SHELL_BUDGET_MS"] ?? LONG_SHELL_BUDGET_MS);
  if (!Number.isSafeInteger(budget) || budget <= 0) throw new Error("invalid long-shell budget");
  return budget;
};

export type CommandJob = {
  readonly command: string;
  readonly env?: Readonly<Record<string, string>> | undefined;
  readonly timeoutMs?: number | undefined;
};

/**
 * A command as it runs under the machine's policy. A policy that sets neither pathAppend nor alias
 * leaves the command text alone (bunshin's agent also normalises PATH then, which changes nothing a
 * command can see unless PATH held empty or repeated entries). A call without its own timeout takes
 * the policy's longShellBudgetMs when it sets one; without one hc's own limit stays.
 */
export const policed = async (
  remote: Pick<Remote, "policy">,
  job: CommandJob,
): Promise<CommandJob> => {
  const policy = await remote.policy?.();
  if (policy === undefined) return job;
  const shaped = (policy.pathAppend?.length ?? 0) > 0 || policy.alias !== undefined;
  const under = shaped
    ? policyShell(policy, {
        command: job.command,
        ...(job.env === undefined ? {} : { env: job.env }),
      })
    : { command: job.command, env: job.env };
  return {
    command: under.command,
    env: under.env,
    timeoutMs: job.timeoutMs ?? policy.longShellBudgetMs,
  };
};
