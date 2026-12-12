import { rawOf } from "../json.ts";

// bunshin's resolveInvokeDeadline (packages/machine-sdk/src/invoke-deadline.ts) with the budgets of
// packages/protocol/src/op-registry.ts and mesh.ts at ef8b2205: how long a caller waits for one call.
const HUB_PENDING_RESPONSE_TIMEOUT_MS = 30_000;
const SDK_MAX_DEADLINE_MS = 30_000;
const DURABLE_INVOKE_MAX_BUDGET_MS = 3_660_000;
export const INVOKE_RESPONSE_MARGIN_MS = 5_000;

const BUDGETS: Readonly<Record<string, number>> = {
  shell: 3_600_000,
  "exec.command": 3_600_000,
  exec_command: 10_000,
  write_stdin: 10_000,
  wait_for_command: 10_000,
  "agent.restart": 10_000,
  "bridge.probe": 30_000,
  "bridge.invoke": 3_600_000,
};

const positiveMs = (args: unknown, key: string): number | undefined => {
  const value = rawOf(args)[key];
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
};

export const invokeBudgetMs = (op: string, args: unknown): number => {
  const yieldMs = positiveMs(args, "yield_ms");
  const timeoutBudget = BUDGETS[op] ?? SDK_MAX_DEADLINE_MS;
  const requestedMs =
    yieldMs === undefined
      ? (positiveMs(args, "timeoutMs") ?? Number.POSITIVE_INFINITY)
      : yieldMs + HUB_PENDING_RESPONSE_TIMEOUT_MS;
  const cap = yieldMs === undefined ? timeoutBudget : DURABLE_INVOKE_MAX_BUDGET_MS;
  return Math.min(requestedMs, cap, DURABLE_INVOKE_MAX_BUDGET_MS) + INVOKE_RESPONSE_MARGIN_MS;
};
