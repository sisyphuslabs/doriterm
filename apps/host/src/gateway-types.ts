import type { SecureLink } from "@doriface/crypto";
import type { WebSocketHandler } from "bun";
import type { Hono } from "hono";
import type { BunWebSocketData } from "@hono/bun";
import type { AuditSink } from "./audit/audit-tap.ts";
import type { DeviceSurface } from "./device-surface.ts";
import type { E2eeDeps, E2eeTransport } from "./e2ee/accept.ts";
import type { E2eeWire } from "./e2ee/links.ts";
import type { LiveSessions } from "./e2ee/sessions.ts";
import type { SpeculativeHello } from "./e2ee/speculative-hello.ts";
import type { Link } from "./link.ts";
import type { McpSurface } from "./mcp-surface.ts";
import type { IdleOutputWindow } from "./output-coalescer.ts";
import type { OwnState } from "./own-state-link.ts";
import type { MeshJoinRoute, MeshRevokeRoute, PairRoute } from "./owner-routes.ts";
import type { PushLink } from "./push/push-stream.ts";
import type { RunTokens } from "./resume/run-tokens.ts";
import type { HostTelemetrySurface } from "./telemetry/host-telemetry.ts";

/** A link backed by a child process; `exited` settles once the child is gone. */
export type ChildLink = Link & { readonly exited: Promise<unknown> };

export interface OpenPipeOptions {
  readonly idleWindow?: IdleOutputWindow | undefined;
  readonly maxOutputBytes?: number | undefined;
}

export interface GatewayOptions {
  readonly token: string;
  readonly hostVersion: string;
  readonly hcVersion: string;
  /** Names besides IP literals and localhost that a token-free HTTP read may carry in Host: this machine's own names. */
  readonly hostNames: ReadonlySet<string>;
  readonly openPipe: (options?: OpenPipeOptions) => ChildLink | undefined;
  /** The OSC 7577 token hook each client connection's runs go through; unset while program resume is off. */
  readonly runTokens?: (() => RunTokens) | undefined;
  /** Where a new terminal that names no folder starts (#3040): the user's home on this machine. */
  readonly home?: string | undefined;
  readonly log: (line: string) => void;
  /** Where each remote session's exec, file and terminal-input calls are recorded (#2509); without it, nowhere. */
  readonly audit?: AuditSink | undefined;
  /** What a file command from another machine never reaches: this host's own state. */
  readonly ownState?: OwnState | undefined;
  /** Enables `/v1/e2ee`: the Noise record layer in front of the same `hc connect` pipe. */
  readonly e2ee?:
    | (E2eeDeps & {
        readonly sessions: LiveSessions;
        readonly meshStream?: MeshStreamHandler;
        readonly rosterStream?: MeshStreamHandler;
        readonly restoreOwner?: MeshStreamHandler;
        readonly restoreTouch?: (secure: SecureLink) => void;
        /** A member's line to a machine attached to this host's core (#2997); without it the stream is refused. */
        readonly attachedStream?: MeshStreamHandler;
        /** Every authenticated session, so a member's hc line counts as its presence (section 8.2). */
        readonly meshPresence?: MeshStreamHandler;
        /** Members' sessions wait for the mesh's round after a start or a return (Round). */
        readonly meshRound?: { readonly running: boolean; readonly over: () => Promise<void> };
      })
    | undefined;
  /** Answers an early hello before key confirmation, within its own budget (#1271); absent, every hello waits. */
  readonly speculative?: Pick<SpeculativeHello, "answer" | "settle"> | undefined;
  /** For tests: the direct-path idle close (default {@link DIRECT_IDLE_MS}). */
  readonly directIdleMs?: number | undefined;
  /** For tests: how long a detached hc session waits for its client's resume (default RESUME_GRACE_MS). */
  readonly resumeGraceMs?: number | undefined;
  /** Serves a device's push stream (`stream:"push"`, and `/v1/push` on loopback); without it both are refused. */
  readonly push?: ((link: PushLink, owner: string) => void) | undefined;
  /** Serves the discovery-only MCP stream under the client's key. */
  readonly mcp?: ((link: PushLink, key: string) => void) | undefined;
  /**
   * This computer's own pairing offer, for the app that runs the host: `POST /v1/pair` opens one and `GET /v1/pair`
   * reports it, behind the same token as `/v1/hc` and never on the LAN listener. Without it both routes are absent.
   */
  readonly pair?: PairRoute | undefined;
  /**
   * This computer's host joining another host's mesh as a machine: `POST /v1/mesh/join` with `{"link": <m=1 invite>}`,
   * behind the same token as `/v1/hc` and never on the LAN listener (#3416). Without it the route is absent.
   */
  readonly meshJoin?: MeshJoinRoute | undefined;
  /**
   * A mesh member's revoke for the app that runs the host: `POST /v1/mesh/revoke` with `{"member"}` answers the preview,
   * and with `{"member", "expect"}` writes it, behind the same token and never on the LAN listener (#3439).
   */
  readonly meshRevoke?: MeshRevokeRoute | undefined;
  /**
   * This computer's paired devices for the app that runs the host: `GET /v1/devices` lists them and
   * `DELETE /v1/devices/<id>` revokes one, behind the same token as `/v1/hc` and never on the LAN listener. Without it
   * both routes are absent.
   */
  readonly devices?: DeviceSurface | undefined;
  /**
   * This computer's MCP switch for the app that runs the host: `GET /v1/mcp` reads it with the connected clients and
   * `PUT /v1/mcp` with `{"enabled": true|false}` sets it, behind the same token and never on the LAN listener.
   */
  readonly mcpSurface?: McpSurface | undefined;
  /**
   * This computer's telemetry settings and `/v1/forget` deletion route for the app that runs the host:
   * `GET /v1/telemetry`, `PUT /v1/telemetry`, and `POST /v1/telemetry/forget`, behind the same token as `/v1/hc`
   * and never on the LAN listener.
   */
  readonly telemetrySurface?: HostTelemetrySurface | undefined;
}

/** Serves a session whose plaintext is the mesh stream (a member's sync session, or a machine join). */
export type MeshStreamHandler = (secure: SecureLink) => void;

export interface Gateway {
  /** Every route: healthz, the loopback-only plaintext `/v1/hc`, and `/v1/e2ee` when enabled. */
  readonly app: Hono;
  /** For a non-loopback listener: healthz, `/v1/e2ee` and the public `/v1/suite` only, since nothing there needs a token. */
  readonly lanApp: Hono;
  readonly websocket: WebSocketHandler<BunWebSocketData>;
  /**
   * Runs the responder handshake on `wire` and pipes the decrypted session to its own `hc connect`, as `/v1/e2ee`
   * does; relay sessions come in here. Resolves once the session is piped or refused.
   */
  serveE2ee(wire: E2eeWire, transport: E2eeTransport): Promise<void>;
  /** Closes every client socket and resolves once every `hc connect` child has exited. */
  closeAll(): Promise<void>;
}
