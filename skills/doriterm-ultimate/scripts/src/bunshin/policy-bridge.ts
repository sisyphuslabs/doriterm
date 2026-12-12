import { isRaw, type Raw } from "../json.ts";

// The bridge part of a device policy, ported from bunshin's hub-core mesh/bridge-policy.ts and the
// BridgePolicy schema in protocol mesh.ts. Every failure is the one code `invalid_bridge`.
export type BridgeSource = "ssh_config" | "tailscale" | "manual";

export type BridgeTargetPolicy = {
  readonly target: string;
  readonly enabled?: boolean;
  readonly hostKeyFp?: readonly string[];
  readonly home?: string;
};

export type BridgePolicy = {
  readonly enabled?: boolean;
  readonly sources?: readonly BridgeSource[];
  readonly targets?: readonly BridgeTargetPolicy[];
};

const SOURCES: readonly BridgeSource[] = ["ssh_config", "tailscale", "manual"];

const isSource = (value: unknown): value is BridgeSource => SOURCES.some((each) => each === value);

const only = (value: Raw, fields: readonly string[]): boolean =>
  Object.keys(value).every((key) => fields.includes(key));

const uniqueStrings = (value: unknown, max: number, valid: (entry: string) => boolean): boolean =>
  Array.isArray(value) &&
  value.length <= max &&
  new Set(value).size === value.length &&
  value.every((entry) => typeof entry === "string" && valid(entry));

const validTarget = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= 512 &&
  /^[!-~]+$/.test(value) &&
  !value.startsWith("-") &&
  !/[!*?]/.test(value) &&
  !/^[^@]*:[^@]*@/.test(value);

const utf8Length = (value: string): number => new TextEncoder().encode(value).length;

const validHome = (value: unknown): boolean =>
  typeof value === "string" &&
  value.length > 0 &&
  !["\u0000", "\r", "\n"].some((character) => value.includes(character)) &&
  utf8Length(value) <= 4095 &&
  value.split("/").every((part) => utf8Length(part) <= 255);

const FINGERPRINT = /^SHA256:[A-Za-z0-9+/]{43}$/;

/** Replacement data: unknown fields and duplicate destinations are refused, aliases never normalized. */
export const bridgePolicyError = (value: unknown): "invalid_bridge" | undefined => {
  if (!isRaw(value) || !only(value, ["enabled", "sources", "targets"])) return "invalid_bridge";
  if ("enabled" in value && typeof value["enabled"] !== "boolean") return "invalid_bridge";
  if ("sources" in value && !uniqueStrings(value["sources"], 3, isSource)) return "invalid_bridge";
  if (!("targets" in value)) return undefined;
  const targets = value["targets"];
  if (!Array.isArray(targets) || targets.length > 64) return "invalid_bridge";
  const seen = new Set<string>();
  for (const target of targets) {
    if (!isRaw(target) || !only(target, ["target", "enabled", "hostKeyFp", "home"])) {
      return "invalid_bridge";
    }
    const name = target["target"];
    if (!validTarget(name) || seen.has(name)) return "invalid_bridge";
    seen.add(name);
    if ("enabled" in target && typeof target["enabled"] !== "boolean") return "invalid_bridge";
    if (
      "hostKeyFp" in target &&
      !uniqueStrings(target["hostKeyFp"], 8, (fp) => FINGERPRINT.test(fp))
    ) {
      return "invalid_bridge";
    }
    if ("home" in target && !validHome(target["home"])) return "invalid_bridge";
  }
  return undefined;
};

const strings = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];

const targetOf = (raw: Raw): BridgeTargetPolicy => {
  const { target, enabled, hostKeyFp, home } = raw;
  return {
    target: typeof target === "string" ? target : "",
    ...(typeof enabled === "boolean" ? { enabled } : {}),
    ...(hostKeyFp === undefined ? {} : { hostKeyFp: strings(hostKeyFp) }),
    ...(typeof home === "string" ? { home } : {}),
  };
};

export const bridgeOf = (raw: Raw): BridgePolicy => {
  const { enabled, sources, targets } = raw;
  return {
    ...(typeof enabled === "boolean" ? { enabled } : {}),
    ...(Array.isArray(sources) ? { sources: sources.filter(isSource) } : {}),
    ...(Array.isArray(targets) ? { targets: targets.filter(isRaw).map(targetOf) } : {}),
  };
};
