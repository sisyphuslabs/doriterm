import { canonicalBody, parseCapabilityToken } from "../../src/bunshin/capability-token.ts";
import { denials, type Decision } from "./denial.ts";
import { constraintDenial, grantDenial, type Call } from "./grant.ts";
import { jailDenial, type JailFs } from "./path-jail.ts";
import { signatureCheck } from "./signing-key.ts";

export type DecideInput = Call & { readonly token: string | undefined };

export type DeciderOptions = {
  /** The issuer's key id: the only account this machine's tokens name. */
  readonly accountId: string;
  /** The issuer's raw Ed25519 public key in base64. */
  readonly publicKey: string;
  readonly fs: JailFs;
  readonly isRevoked: (accountId: string, nonce: string, nowMs: number) => boolean;
};

/**
 * Decides one call at the executor. A call without a token runs with the owner's authority, as
 * bunshin's local-owner path does; a call with one is checked in full, whether it reads or mutates.
 */
export const tokenDecider = (options: DeciderOptions) => {
  const verify = signatureCheck(options.publicKey);
  return async (input: DecideInput): Promise<Decision> => {
    if (input.token === undefined) return "allow";
    const parsed = parseCapabilityToken(input.token);
    if (!parsed.ok) return denials.malformed(parsed.reason);
    const { token } = parsed;
    if (!(await verify(canonicalBody(token), token.sig))) return denials.badSignature();
    const denial =
      grantDenial(token, options.accountId, input) ??
      jailDenial(input.op, input.args, token.pathJail, options.fs) ??
      constraintDenial(token, input.args);
    if (denial !== undefined) return denial;
    return options.isRevoked(token.accountId, token.nonce, input.now) ? denials.revoked() : "allow";
  };
};

export type Decide = ReturnType<typeof tokenDecider>;
