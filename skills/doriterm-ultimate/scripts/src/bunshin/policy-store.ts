import { hasCode } from "../errors.ts";
import type { Hc } from "../hc/client.ts";
import { HubTransportError } from "./errors.ts";
import { parsePolicy, policyError, type DevicePolicy } from "./policy.ts";

export const POLICY_DOC = "herdr-bunshin-policy";
export const POLICY_WRITE_ATTEMPTS = 5;

export type PolicyStore = {
  readonly get: () => Promise<DevicePolicy>;
  /** Replaces the whole policy and answers what was saved, as bunshin's PUT does. */
  readonly set: (policy: unknown) => Promise<DevicePolicy>;
};

const storedPolicy = (value: unknown): DevicePolicy => {
  if (value === null || value === undefined) return {};
  if (policyError(value) !== undefined) {
    throw new HubTransportError("invalid_policy_response", "hub returned invalid policy");
  }
  return parsePolicy(value);
};

export const policyStore = (hc: Hc, on: string | undefined): PolicyStore => {
  const where = on === undefined ? {} : { on };
  const read = () => hc.doc.get({ name: POLICY_DOC, ...where });
  return {
    get: async () => storedPolicy((await read()).value),
    set: async (given) => {
      const policy = parsePolicy(given);
      for (let attempt = 1; ; attempt += 1) {
        const { version } = await read();
        try {
          await hc.doc.set({ name: POLICY_DOC, ...where, version, value: policy });
          return policy;
        } catch (error) {
          if (!hasCode(error, "conflict") || attempt >= POLICY_WRITE_ATTEMPTS) throw error;
        }
      }
    },
  };
};
