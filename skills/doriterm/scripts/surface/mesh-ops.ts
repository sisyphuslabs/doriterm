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
      "Mint a single-use mesh invite and return the complete one-line `doriterm join …` command. It expires after ten minutes.",
    input: s.object({
      ttl: s.optional(
        s.integer({ description: "Optional lifetime in milliseconds, at most 600000." }),
      ),
      scope: s.optional(s.string({ description: "Optional short capability label." })),
    }),
    output: s.json({
      type: "object",
      properties: {
        token: { type: "string", writeOnly: true },
        command: { type: "string", writeOnly: true },
        fingerprint: { type: "string" },
        expires: { type: "string" },
        expiresAt: { type: "integer" },
        link: { type: "string", writeOnly: true },
        scope: { type: "string" },
      },
      required: ["token", "command", "fingerprint", "expires", "expiresAt", "link"],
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
      "Join this host to a mesh from a one-line invite token; the token is spent by the first successful join.",
    input: s.object({
      token: s.string({ description: "The complete token from mesh_invite.", secret: false }),
    }),
    annotations: { openWorld: true, destructive: true },
    run: ({ token }) => dt.mesh.join(token),
  }),
});
