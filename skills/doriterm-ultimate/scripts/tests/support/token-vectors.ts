import { signerFromSeed } from "../../endpoint/tokens/signing-key.ts";
import {
  canonicalBody,
  serializeCapabilityToken,
  type UnsignedCapabilityToken,
} from "../../src/bunshin/capability-token.ts";

// Made once by bunshin's own code at ef8b2205 (hub-core mintCapabilityGrant with loadHubSigningKey
// on the seed below, at now = 1_700_000_000_000; canonical = protocol canonicalizeJson of the token
// without sig). Hard-coded so the port is checked against bunshin, not against itself.
export const NATIVE_SEED = Uint8Array.from({ length: 32 }, (_, at) => at + 1);
export const NATIVE_PUBLIC_KEY = "ebVWLo/mVPlAeLES6KmLp5AfhTrmlb7X4OORC60ElmQ=";
export const NATIVE_NOW = 1_700_000_000_000;

export const NATIVE_VECTORS = [
  {
    token:
      '{"ver":1,"issuer":"bunshin-hub","accountId":"acct-1","machineId":"m1","allowedOps":["fs.read","shell"],"pathJail":"/srv/work","argConstraints":{"cmd":{"kind":"prefix","prefix":"ls"}},"notBefore":1699999970000,"expiry":1700003600000,"nonce":"7043fa95-a768-4d17-8ab8-32c09454b5c9","sig":"Lz//Pe9FFI4MsmK7PM61m/y5FPOSiiOa8Veq0DmGhc1Bc5oQiSuHUc6RnJjnpGfA+HVxsTO97INswQbwQv1gCg=="}',
    expiry: 1_700_003_600_000,
    canonical:
      '{"accountId":"acct-1","allowedOps":["fs.read","shell"],"argConstraints":{"cmd":{"kind":"prefix","prefix":"ls"}},"expiry":1700003600000,"issuer":"bunshin-hub","machineId":"m1","nonce":"7043fa95-a768-4d17-8ab8-32c09454b5c9","notBefore":1699999970000,"pathJail":"/srv/work","ver":1}',
  },
  {
    token:
      '{"ver":1,"issuer":"bunshin-hub","accountId":"acct-1","machineId":"m1","taskId":"task-7","allowedOps":["agent.restart","disruptive"],"pathJail":"/","argConstraints":{"n":{"kind":"range","min":1,"max":2.5},"mode":{"kind":"oneOf","values":["a",1,null]},"x":{"kind":"exact","value":{"b":1,"a":[2,"é"]}}},"notBefore":1700000000000,"expiry":1700000060000,"nonce":"2a100829-315e-4474-a883-e44044d538bb","sig":"6K5LGDr2XDasZJ78pUbeybwe4JM72dTJidtLg+2bthJyGj3IEiUSxtw8fivSHGTJg+e8Tuogivj1gpxs5+HODA=="}',
    expiry: 1_700_000_060_000,
    canonical:
      '{"accountId":"acct-1","allowedOps":["agent.restart","disruptive"],"argConstraints":{"mode":{"kind":"oneOf","values":["a",1,null]},"n":{"kind":"range","max":2.5,"min":1},"x":{"kind":"exact","value":{"a":[2,"é"],"b":1}}},"expiry":1700000060000,"issuer":"bunshin-hub","machineId":"m1","nonce":"2a100829-315e-4474-a883-e44044d538bb","notBefore":1700000000000,"pathJail":"/","taskId":"task-7","ver":1}',
  },
] as const;

export const OTHER_SEED = Uint8Array.from({ length: 32 }, (_, at) => 200 - at);

export const signed = async (
  body: UnsignedCapabilityToken,
  seed: Uint8Array = NATIVE_SEED,
): Promise<string> => {
  const signer = await signerFromSeed(seed);
  return serializeCapabilityToken({ ...body, sig: await signer.sign(canonicalBody(body)) });
};

export const body = (
  overrides: Partial<UnsignedCapabilityToken> = {},
): UnsignedCapabilityToken => ({
  ver: 1,
  issuer: "herdr-bunshin",
  accountId: "acct-1",
  machineId: "m1",
  allowedOps: ["fs.read", "shell"],
  pathJail: "/srv/work",
  argConstraints: {},
  notBefore: NATIVE_NOW - 1000,
  expiry: NATIVE_NOW + 1000,
  nonce: "nonce-1",
  ...overrides,
});
