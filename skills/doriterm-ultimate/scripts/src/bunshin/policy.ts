import { isRaw } from "../json.ts";
import { HubTransportError } from "./errors.ts";
import { bridgeOf, bridgePolicyError, type BridgePolicy } from "./policy-bridge.ts";

export type { BridgePolicy, BridgeSource, BridgeTargetPolicy } from "./policy-bridge.ts";

// bunshin's DevicePolicy (HubPolicy without its `kind`) and the validator the hub runs on every
// PUT, from hub-core mesh/device-policy.ts.
export type DevicePolicy = {
  readonly tags?: readonly string[];
  readonly alias?: string;
  readonly pathAppend?: readonly string[];
  readonly longShellBudgetMs?: number;
  readonly bridge?: BridgePolicy;
};

export type PolicyErrorCode =
  | "invalid_policy"
  | "invalid_alias"
  | "invalid_tags"
  | "invalid_path_append"
  | "invalid_long_shell_budget"
  | "invalid_bridge";

/** bunshin's `LONG_SHELL_BUDGET_MS`: a shell call's budget when neither it nor the policy sets one. */
export const LONG_SHELL_BUDGET_MS = 3_600_000;

const FIELDS = new Set(["tags", "alias", "pathAppend", "longShellBudgetMs", "bridge"]);
const ALIAS = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const TAG = /^[a-z0-9][a-z0-9_.:-]{0,63}$/;

const strings = (value: unknown, valid: (entry: string) => boolean): boolean =>
  Array.isArray(value) &&
  value.length <= 128 &&
  value.every((entry) => typeof entry === "string" && valid(entry));

const validPathEntry = (path: string): boolean =>
  path.length > 0 && path.length <= 4096 && !path.includes("\u0000");

export const policyError = (value: unknown): PolicyErrorCode | undefined => {
  if (!isRaw(value)) return "invalid_policy";
  if (Object.keys(value).some((key) => !FIELDS.has(key))) return "invalid_policy";
  const { alias, tags, pathAppend, longShellBudgetMs: budget } = value;
  if ("alias" in value && (typeof alias !== "string" || !ALIAS.test(alias))) return "invalid_alias";
  if ("tags" in value && !strings(tags, (tag) => TAG.test(tag))) return "invalid_tags";
  if ("pathAppend" in value && !strings(pathAppend, validPathEntry)) return "invalid_path_append";
  if (
    "longShellBudgetMs" in value &&
    (typeof budget !== "number" || !Number.isSafeInteger(budget) || budget <= 0)
  ) {
    return "invalid_long_shell_budget";
  }
  if ("bridge" in value) return bridgePolicyError(value["bridge"]);
  return undefined;
};

const textList = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];

export const parsePolicy = (value: unknown): DevicePolicy => {
  const code = policyError(value);
  if (code !== undefined || !isRaw(value)) {
    const refused = code ?? "invalid_policy";
    throw new HubTransportError(refused, "policy request returned 400", "", {
      error: { code: refused, message: refused },
    });
  }
  const { tags, alias, pathAppend, longShellBudgetMs, bridge } = value;
  return {
    ...(tags === undefined ? {} : { tags: textList(tags) }),
    ...(typeof alias === "string" ? { alias } : {}),
    ...(pathAppend === undefined ? {} : { pathAppend: textList(pathAppend) }),
    ...(typeof longShellBudgetMs === "number" ? { longShellBudgetMs } : {}),
    ...(isRaw(bridge) ? { bridge: bridgeOf(bridge) } : {}),
  };
};
