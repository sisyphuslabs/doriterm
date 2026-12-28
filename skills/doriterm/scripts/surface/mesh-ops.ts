import type { Doriterm } from "../sdk.ts";
import { op } from "../vendor/surface/surface.ts";
import { s } from "../vendor/surface/schema.ts";

/**
 * Agent-native mesh operations. Tokens are write-only secrets and are redacted by the surface
 * boundary. What cannot be taken back (revoke, leave) is left to the SDK, where a person approves it.
 */
export const meshOps = (dt: Doriterm) => ({
  status: op({
    description:
      "The mesh this host belongs to: its members, their sync line and lag, revoked hosts and pending joins.",
    input: s.object({}),
    annotations: { readOnly: true, idempotent: true },
    run: () => dt.mesh.status(),
  }),
  member: op({
    description: "The one mesh member a name or host id resolves to.",
    input: s.object({ member: s.string({ description: "Member name or host id." }) }),
    annotations: { readOnly: true, idempotent: true },
    run: ({ member }) => dt.mesh.member(member),
  }),
  invite: op({
    description:
      "Write a single-use mesh invite to a new private file in the host's state dir and return its path, never the link. The host deletes the file once it is used or after ten minutes.",
    input: s.object({
      ttl: s.optional(
        s.integer({ description: "Optional lifetime in milliseconds, at most 600000." }),
      ),
      scope: s.optional(s.string({ description: "Optional short capability label." })),
    }),
    output: s.json({
      type: "object",
      properties: {
        file: { type: "string" },
        fingerprint: { type: "string" },
        expires: { type: "string" },
        scope: { type: "string" },
      },
      required: ["file", "fingerprint", "expires"],
      additionalProperties: false,
    }),
    annotations: { openWorld: true, destructive: true },
    run: ({ ttl, scope }) =>
      dt.mesh.invite({
        ...(ttl === undefined ? {} : { ttl }),
        ...(scope === undefined ? {} : { scope }),
      }),
  }),
  join: op({
    description:
      "Join this host to a mesh with an invite file or its link; it is spent by the first successful join.",
    input: s.object({
      token: s.string({
        description: "The path of the invite file on this machine, or the link in it.",
        secret: false,
      }),
    }),
    annotations: { openWorld: true, destructive: true },
    run: ({ token }) => dt.mesh.join(token),
  }),
});
