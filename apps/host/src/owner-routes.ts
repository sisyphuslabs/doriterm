import { isCrashIdConsent } from "@doriface/telemetry";
import { parsePairingLink } from "@doriface/crypto";
import { JoinRefused } from "@doriface/mesh/join";
import { InMeshRefused } from "./mesh/in-mesh-refused.ts";
import { type Context, type Hono, type Next } from "hono";
import { checkBearer } from "./auth.ts";
import { AmbiguousDeviceError, type DeviceSurface, UnknownDeviceError } from "./device-surface.ts";
import type { McpSurface } from "./mcp-surface.ts";
import type { RevokeReply } from "./mesh/command-replies.ts";
import { LocalOnlyError } from "./mesh/local-only.ts";
import type { PairingOfferView } from "./pair-offer.ts";
import type { HostTelemetrySurface, HostTelemetryUpdate } from "./telemetry/host-telemetry.ts";

/** The loopback pairing routes' answers; the app renders these, so they stay JSON-serialisable. */
export interface PairRoute {
  open(agent: boolean): Promise<PairAnswer>;
  state(): PairAnswer;
}

export type PairAnswer =
  | { readonly state: "pending"; readonly offer: PairingOfferView }
  | {
      readonly state: "paired";
      readonly device: { readonly name: string; readonly id: string; readonly pairedAt: string } | null;
    }
  | { readonly state: "approval" }
  | { readonly state: "expired" }
  | { readonly state: "none" };

/**
 * This computer's host joining another host's mesh as a machine, as `mesh join --yes` with a one-line invite does. `show`
 * hears the digits to type on the inviting machine; without it, an invite that asks for them is refused.
 */
export interface MeshJoinRoute {
  join(link: string, name: string | undefined, show?: (digits: string) => void): Promise<MeshJoinAnswer>;
}

/** A mesh member's revoke from the app that runs the host: the preview first, then the write it showed (design 6.1). */
export interface MeshRevokeRoute {
  preview(member: string): Promise<RevokeReply | null>;
  revoke(member: string, expect: readonly string[]): Promise<RevokeReply | null>;
}

/** The member and, for a write, the hostIds its preview named; anything else is refused before the mesh is read. */
export function revokeAskOf(
  body: unknown,
): { readonly member: string; readonly expect?: readonly string[] } | { readonly error: string } {
  const member = typeof body === "object" && body !== null ? Reflect.get(body, "member") : undefined;
  const expect = typeof body === "object" && body !== null ? Reflect.get(body, "expect") : undefined;
  if (typeof member !== "string" || member === "" || member.length > 128) return { error: "member must be a name" };
  if (expect === undefined) return { member };
  if (!Array.isArray(expect) || !expect.every((id): id is string => typeof id === "string"))
    return { error: "expect must list the hostIds the preview named" };
  return { member, expect };
}

export interface MeshJoinAnswer {
  readonly meshId: string;
  readonly hostId: string;
  readonly withdrewOffer: boolean;
  readonly already?: true;
  readonly leave?: string;
}

/** Far above a real invite link (about 250 characters). */
const MAX_LINK_LENGTH = 2048;

/** The machine invite in a join request's body, or why it is not one: only a mesh link (`m=1`) joins this host. */
export function machineInviteOf(
  body: unknown,
): { readonly link: string; readonly name?: string } | { readonly error: string } {
  const link = typeof body === "object" && body !== null ? Reflect.get(body, "link") : undefined;
  const name = typeof body === "object" && body !== null ? Reflect.get(body, "name") : undefined;
  if (typeof link !== "string" || link.length > MAX_LINK_LENGTH) return { error: "link must be a mesh invite link" };
  if (name !== undefined && typeof name !== "string") return { error: "name must be a string" };
  try {
    if (parsePairingLink(link).mesh !== true) return { error: "this invite adds a device, not a machine" };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  return name === undefined ? { link } : { link, name };
}

export interface OwnerRoutes {
  readonly token: string;
  readonly log: (line: string) => void;
  readonly pair?: PairRoute | undefined;
  readonly meshJoin?: MeshJoinRoute | undefined;
  readonly meshRevoke?: MeshRevokeRoute | undefined;
  readonly devices?: DeviceSurface | undefined;
  readonly mcpSurface?: McpSurface | undefined;
  readonly telemetrySurface?: HostTelemetrySurface | undefined;
}

const isConsentValue = (value: unknown): value is "unset" | "accepted" | "declined" =>
  value === "unset" || value === "accepted" || value === "declined";

function parseTelemetryUpdate(body: unknown): HostTelemetryUpdate | { readonly error: string } {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { error: "telemetry update must be a JSON object" };
  }
  const consent = Reflect.get(body, "consent");
  const analyticsEnabled = Reflect.get(body, "analyticsEnabled");
  const crashReportingEnabled = Reflect.get(body, "crashReportingEnabled");
  const crashId = Reflect.get(body, "crashId");
  if (consent !== undefined && !isConsentValue(consent)) {
    return { error: "consent must be unset, accepted, or declined" };
  }
  if (analyticsEnabled !== undefined && typeof analyticsEnabled !== "boolean") {
    return { error: "analyticsEnabled must be boolean" };
  }
  if (crashReportingEnabled !== undefined && typeof crashReportingEnabled !== "boolean") {
    return { error: "crashReportingEnabled must be boolean" };
  }
  return {
    ...(consent === undefined ? {} : { consent }),
    ...(analyticsEnabled === undefined ? {} : { analyticsEnabled }),
    ...(crashReportingEnabled === undefined ? {} : { crashReportingEnabled }),
    ...(isCrashIdConsent(crashId) ? { crashId } : {}),
  };
}

/**
 * The app-that-runs-the-host routes on the loopback listener (`/v1/pair`, `/v1/mcp`, `/v1/devices`, `/v1/telemetry`),
 * each behind the same per-launch token as `/v1/hc`; never mounted on the LAN listener.
 */
export function mountOwnerRoutes(
  app: Hono,
  { token, log, pair, meshJoin, meshRevoke, devices, mcpSurface, telemetrySurface }: OwnerRoutes,
): void {
  if ([pair, meshJoin, meshRevoke, devices, mcpSurface, telemetrySurface].every((route) => route === undefined)) return;
  const pairGate = async (c: Context, next: Next) => {
    if (!checkBearer(c.req.header("authorization"), token)) return c.text("missing or wrong doriface token", 401);
    await next();
    return undefined;
  };
  if (pair !== undefined) {
    app.get("/v1/pair", pairGate, (c) => c.json(pair.state()));
    // `?agent=1` opens an agent offer, whose device waits for an owner's approval before it is paired (#2939).
    app.post("/v1/pair", pairGate, async (c) => {
      try {
        const agent = c.req.query("agent") === "1";
        const answer = await pair.open(agent);
        // Without its link or code, as the control socket's opens are logged: a replaced offer left no trace (#5180).
        log(`pair: opened a single-use ${agent ? "agent" : "device"} offer for the app that runs this host`);
        return c.json(answer);
      } catch (error) {
        if (error instanceof LocalOnlyError) return c.json({ error: error.message }, 409);
        throw error;
      }
    });
  }
  if (meshJoin !== undefined) {
    // The desktop app joins its own host to another host's mesh with an invite pasted or opened there (#3416).
    // An app that says `digits` can show them: it reads them here while its join waits.
    let digits: string | null = null;
    const show = (shown: string): void => void (digits = shown);
    app.get("/v1/mesh/join", pairGate, (c) => c.json({ digits }));
    app.post("/v1/mesh/join", pairGate, async (c) => {
      const body: unknown = await c.req.json().catch(() => undefined);
      const invite = machineInviteOf(body);
      if ("error" in invite) return c.json({ error: invite.error }, 400);
      const shows = Reflect.get(Object(body), "digits") === true;
      try {
        return c.json(await meshJoin.join(invite.link, invite.name, shows ? show : undefined));
      } catch (error) {
        if (error instanceof JoinRefused || error instanceof LocalOnlyError)
          return c.json(
            { error: error.message, ...(error instanceof InMeshRefused ? { leave: error.leave } : {}) },
            409,
          );
        throw error;
      } finally {
        digits = null;
      }
    });
  }
  if (meshRevoke !== undefined) {
    // #3439: Disconnect in the app is `mesh revoke`: a preview names who leaves, and only that plan is written.
    app.post("/v1/mesh/revoke", pairGate, async (c) => {
      const ask = revokeAskOf(await c.req.json().catch(() => undefined));
      if ("error" in ask) return c.json({ error: ask.error }, 400);
      try {
        const reply =
          ask.expect === undefined
            ? await meshRevoke.preview(ask.member)
            : await meshRevoke.revoke(ask.member, ask.expect);
        return reply === null ? c.json({ error: "this host is in no mesh" }, 409) : c.json(reply);
      } catch (error) {
        return c.json({ error: error instanceof Error ? error.message : String(error) }, 409);
      }
    });
  }
  if (mcpSurface !== undefined) {
    app.get("/v1/mcp", pairGate, (c) => c.json(mcpSurface.state()));
    app.put("/v1/mcp", pairGate, async (c) => {
      const body: unknown = await c.req.json().catch(() => undefined);
      const enabled = typeof body === "object" && body !== null ? Reflect.get(body, "enabled") : undefined;
      if (typeof enabled !== "boolean") return c.json({ error: "enabled must be true or false" }, 400);
      return c.json(await mcpSurface.set(enabled));
    });
  }
  if (devices !== undefined) {
    app.get("/v1/devices", pairGate, (c) => c.json({ devices: devices.list() }));
    app.delete("/v1/devices/:id", pairGate, async (c) => {
      try {
        return c.json({ revoked: await devices.revoke(c.req.param("id") ?? "") });
      } catch (error) {
        if (error instanceof UnknownDeviceError) return c.json({ error: error.message }, 404);
        if (error instanceof AmbiguousDeviceError) return c.json({ error: error.message }, 409);
        throw error instanceof Error ? error : new Error(String(error));
      }
    });
  }
  if (telemetrySurface !== undefined) {
    app.get("/v1/telemetry", pairGate, (c) => c.json(telemetrySurface.status()));
    app.put("/v1/telemetry", pairGate, async (c) => {
      const parsed = parseTelemetryUpdate(await c.req.json().catch(() => undefined));
      if ("error" in parsed) return c.json({ error: parsed.error }, 400);
      return c.json(telemetrySurface.setPreferences(parsed));
    });
    app.post("/v1/telemetry/forget", pairGate, async (c) => {
      const body: unknown = await c.req.json().catch(() => ({}));
      const rotate = typeof body === "object" && body !== null && Reflect.get(body, "rotate") === true;
      const localOnly = typeof body === "object" && body !== null && Reflect.get(body, "localOnly") === true;
      const endpointRaw = typeof body === "object" && body !== null ? Reflect.get(body, "endpoint") : undefined;
      if (endpointRaw !== undefined && typeof endpointRaw !== "string") {
        return c.json({ error: "endpoint must be a string" }, 400);
      }
      const result = await telemetrySurface.forget({
        rotate,
        localOnly,
        ...(endpointRaw === undefined ? {} : { endpoint: endpointRaw }),
      });
      return c.json(result, result.kind === "forgotten" ? 200 : 503);
    });
  }
}
