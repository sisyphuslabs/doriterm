import { CapabilityMintRequestError } from "../../src/bunshin/capability-token-mint.ts";
import type {
  EndpointReply,
  InvokeRequest,
  MintRequest,
  WireError,
} from "../../src/bunshin/wire.ts";
import type { Clock } from "../clock.ts";
import type { Denial } from "./denial.ts";
import type { Issuer } from "./issuer.ts";
import { placedArgs, type JailFs } from "./path-jail.ts";
import type { Revocations } from "./revocations.ts";
import { tokenDecider } from "./verify.ts";

export type TokenGateOptions = {
  readonly issuer: Promise<Issuer>;
  readonly machineId: string;
  readonly clock: Clock;
  readonly fs: JailFs;
  readonly revocations: Pick<Revocations, "isRevoked">;
};

// bunshin's caller sees a denial as a HubTransportError with the code `capability_denied`
// (machine-errors.ts machineErrorForCode); the reason rides along as `data.code`.
const denied = (denial: Denial): WireError => ({
  code: "capability_denied",
  name: "HubTransportError",
  message: denial.message,
  data: { code: denial.denied },
});

const refuse = (error: WireError): EndpointReply => ({ ok: false, error });

export const tokenGate = (options: TokenGateOptions) => {
  const built = options.issuer.then((issuer) => ({
    issuer,
    decide: tokenDecider({
      accountId: issuer.accountId,
      publicKey: issuer.publicKey,
      fs: options.fs,
      isRevoked: options.revocations.isRevoked,
    }),
  }));

  return {
    ready: built.then(() => undefined),
    /** Why the call may not run, or the arguments it runs with. */
    admit: async (request: InvokeRequest): Promise<{ error: WireError } | { args: unknown }> => {
      const { decide } = await built;
      const decision = await decide({
        token: request.capabilityToken,
        op: request.op,
        args: request.args,
        taskId: request.taskId,
        machineId: options.machineId,
        now: options.clock.now(),
      });
      return decision === "allow"
        ? { args: placedArgs(request.op, request.args, options.fs.cwd) }
        : { error: denied(decision) };
    },
    mint: async (request: MintRequest): Promise<EndpointReply> => {
      if (request.capabilityToken !== undefined) {
        return refuse({
          code: "capability_denied",
          name: "CapabilityTokenMintError",
          message: "a capability token cannot mint another: only the machine's owner mints",
        });
      }
      const { issuer } = await built;
      try {
        const minted = await issuer.mint(request.input, options.clock.now());
        return { ok: true, kind: "token.mint", token: minted.token, expiry: minted.expiry };
      } catch (error) {
        if (!(error instanceof CapabilityMintRequestError)) throw error;
        return refuse({
          code: "invalid_request",
          name: error.name,
          message: error.message,
          data: { field: error.field },
        });
      }
    },
  };
};

export type TokenGate = ReturnType<typeof tokenGate>;
