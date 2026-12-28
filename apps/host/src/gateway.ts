import {
  base64urlEncode,
  CloseCode,
  isResumeRequest,
  MAX_BATCH_PLAINTEXT,
  type SecureLink,
  SessionKind,
} from "@doriface/crypto";
import { requireWithin } from "@doriface/policy";
import type { WebSocketHandler } from "bun";
import { type Context, Hono, type Next } from "hono";
import { type BunWebSocketData, upgradeWebSocket } from "@hono/bun";
import type { WSEvents } from "hono/ws";
import { attachAfterRun } from "./attach-after-run.ts";
import { auditCallerOf } from "./audit/audit-caller.ts";
import { type AuditCaller, auditedLink } from "./audit/audit-tap.ts";
import { checkHandshake } from "./auth.ts";
import { bridge } from "./bridge.ts";
import { acceptE2ee, type E2eeTransport } from "./e2ee/accept.ts";
import { meshPeer, type Peer } from "./e2ee/authorize.ts";
import { firstLineRefusal, gateHello } from "./e2ee/first-line.ts";
import { type E2eeWire, plaintextLink, WsByteLink } from "./e2ee/links.ts";
import { helloAlone, helloOnly } from "./e2ee/pairing-session.ts";
import { PeekedWire } from "./e2ee/peeked-wire.ts";
import { comparedHello } from "./e2ee/prepared-hello.ts";
import { ResumableSessions } from "./e2ee/resumes.ts";
import { classOfSession } from "./e2ee/session-class.ts";
import { withoutLateInput } from "./late-input/late-input.ts";
import type { Link } from "./link.ts";
import type { AuthorizeIndex } from "./mesh/authorize-index.ts";
import { withoutOwnState } from "./own-state-link.ts";
import { mountOwnerRoutes } from "./owner-routes.ts";
import { LOOPBACK_OWNER } from "./push/subscriptions.ts";
import { hostGate, originAllowed } from "./request-guard.ts";
import { DIRECT_IDLE_MS, WsLink } from "./ws-link.ts";
import type { ChildLink, Gateway, GatewayOptions } from "./gateway-types.ts";

export type { ChildLink, Gateway, GatewayOptions, MeshStreamHandler } from "./gateway-types.ts";

export function createGateway(options: GatewayOptions): Gateway {
  const links = new WeakMap<WSEvents, WsLink<BunWebSocketData>>();
  const sockets = new Set<WsLink<BunWebSocketData>>();
  const relayIdleWindow = { deadline: 0 };
  const children = new Set<Promise<unknown>>();
  const e2eeEvents = new WeakSet<WSEvents>();
  const pushEvents = new WeakSet<WSEvents>();
  const { log, e2ee } = options;
  const resumes = new ResumableSessions(log, options.resumeGraceMs);

  const app = new Hono();
  const lanApp = new Hono();
  const ownHost = hostGate(options.hostNames);
  for (const target of [app, lanApp]) {
    target.get("/healthz", ownHost, (c) =>
      c.json({ ok: true, hostVersion: options.hostVersion, hcVersion: options.hcVersion }),
    );
    if (e2ee === undefined) continue;
    const suite = e2ee.suite;
    // The host's suite record (contract v1.14): public and self-verifying, so it needs no token on either listener.
    if (suite !== undefined) {
      // A key file the host refuses publishes no record: the route answers as if there were none.
      target.get("/v1/suite", ownHost, (c) => {
        const record = suite.hostSuite()?.record;
        return record === undefined
          ? c.notFound()
          : new Response(record, { headers: { "content-type": "application/octet-stream" } });
      });
    }
    target.get(
      "/v1/e2ee",
      async (c, next) => {
        if (c.req.header("upgrade")?.toLowerCase() !== "websocket") return c.text("websocket upgrade required", 426);
        if (!originAllowed(c.req.header("origin"))) return c.text("refused origin", 403);
        await next();
        return undefined;
      },
      upgradeWebSocket(() => {
        const events: WSEvents = {};
        e2eeEvents.add(events);
        return events;
      }),
    );
  }
  const tokenGate = async (c: Context, next: Next) => {
    if (c.req.header("upgrade")?.toLowerCase() !== "websocket") return c.text("websocket upgrade required", 426);
    const verdict = checkHandshake(c.req.header("sec-websocket-protocol"), options.token);
    if (!verdict.ok) return c.text(verdict.reason, verdict.status);
    await next();
    return undefined;
  };
  // A fresh events object per upgrade identifies the connection in the Bun handler below.
  app.get(
    "/v1/hc",
    tokenGate,
    upgradeWebSocket(() => ({})),
  );
  // The loopback client's push stream, behind the same token as its hc stream.
  app.get(
    "/v1/push",
    tokenGate,
    upgradeWebSocket(() => {
      const events: WSEvents = {};
      pushEvents.add(events);
      return events;
    }),
  );
  mountOwnerRoutes(app, options);

  /** `audited` names the remote caller whose calls the audit log records; a local client's are not recorded. */
  const pipeTo = (
    link: Link,
    closeClient: (code: number, reason: string) => void,
    maxOutputBytes?: number,
    audited?: { readonly caller: AuditCaller; readonly via: string },
  ): void => {
    let pipe: ChildLink | undefined;
    try {
      const idleWindow = audited?.via === "relay" ? relayIdleWindow : undefined;
      pipe = options.openPipe(maxOutputBytes === undefined && !idleWindow ? undefined : { maxOutputBytes, idleWindow });
    } catch (error) {
      log(`cannot start hc connect: ${String(error)}`);
      closeClient(1011, "hc connect failed to start");
      return;
    }
    if (pipe === undefined) return closeClient(1001, "host shutting down");
    const exited = pipe.exited.finally(() => children.delete(exited));
    children.add(exited);
    const whole = attachAfterRun(pipe, options.runTokens?.(), options.home);
    // Under the audit log, which keeps the refused call and its answer.
    const core =
      options.ownState === undefined || audited?.caller.kind !== "member"
        ? whole
        : withoutOwnState(whole, options.ownState, log);
    const sink = options.audit;
    void bridge(
      link,
      withoutLateInput(
        sink === undefined || audited === undefined ? core : auditedLink(core, { ...audited, sink }),
        log,
      ),
      (error) => log(`connection closed: ${String(error)}`),
    );
  };

  /**
   * A mesh member's session waits, unanswered, while this host brings its records up to date; its admission then reads
   * them. The mesh stream never waits: it is what brings the records. Sessions of keys outside the mesh never wait.
   */
  const roundOver = async (secure: SecureLink): Promise<void> => {
    const round = e2ee?.meshRound;
    if (round?.running !== true || secure.kind !== SessionKind.Session || secure.stream === "mesh") return;
    if (meshPeer(e2ee?.mesh?.authorizeIndex(), base64urlEncode(secure.remoteStatic)) !== undefined) await round.over();
  };

  const serveE2ee = async (raw: E2eeWire, transport: E2eeTransport): Promise<void> => {
    if (e2ee === undefined) throw new Error("end-to-end encryption needs a state dir");
    // The first message says which this is: a client coming back to a session it still holds (contract v1.11), or a
    // handshake for a new one. A resume is answered from the session it names; anything else runs the handshake.
    const wire = new PeekedWire(raw);
    let first: Uint8Array;
    try {
      first = await wire.first;
    } catch {
      return;
    }
    if (isResumeRequest(first)) {
      let resumed: SecureLink | undefined;
      // A resume answers before any handshake, so its relay session is admitted as the session it names was (#3488).
      const allows = (session: SecureLink): boolean => {
        resumed = session;
        const sessionClass = classOfSession(session);
        if (transport.kind === "relay" && sessionClass !== undefined) transport.classify?.(sessionClass);
        return e2ee.sessions.allows(session);
      };
      const held = resumes.named(first);
      if (held !== undefined) await roundOver(held);
      if (!resumes.accept(wire, first, wire.drain(), allows))
        wire.close(CloseCode.ResumeRefused, "cannot resume this session");
      else if (resumed !== undefined) raw.peerKnown?.(resumed);
      return;
    }
    // While the round runs, no hello is answered early: whose session it is, and whether it waits, is known only after.
    const preparedHello = e2ee.meshRound?.running === true ? undefined : options.preparedHello;
    const secure = await acceptE2ee(wire, { ...e2ee, preparedHello }, transport);
    if (secure === undefined) return;
    raw.peerKnown?.(secure);
    await roundOver(secure);
    if (secure.closed) return;
    e2ee.restoreTouch?.(secure);
    e2ee.meshPresence?.(secure);
    if (secure.stream === "mesh") return serveMesh(secure);
    if (secure.stream === "roster") {
      if (e2ee.rosterStream === undefined) secure.close(1000, "this host serves no roster stream");
      else e2ee.rosterStream(secure);
      return;
    }
    if (secure.stream === "push") return servePush(secure);
    if (secure.stream === "restore-owner") {
      // Counted against the session limit and closed on revocation, as the attached and MCP streams are.
      if (!e2ee.sessions.admitLimited(secure, e2ee.policy)) return;
      if (e2ee.restoreOwner === undefined) secure.close(1000, "this host serves no restore owner stream");
      else e2ee.restoreOwner(secure);
      return;
    }
    if (secure.stream === "mcp") return serveMcp(secure);
    if (secure.stream === "attached") return serveAttached(secure);
    if (
      secure.kind !== SessionKind.Session &&
      e2ee.devices.scopes(base64urlEncode(secure.remoteStatic)) !== undefined
    ) {
      const refuse = (): void => secure.close(CloseCode.UnknownDevice, "this device is paired for MCP only");
      const alone = helloAlone(plaintextLink(secure, wire), refuse);
      return pipeTo(
        helloOnly(alone, () => secure.close(1000, "paired for MCP")),
        (code, reason) => secure.close(code, reason),
      );
    }
    // A pairing session is not gated by authorize's session limit, yet the new device keeps it as its workspace.
    const room =
      secure.kind === SessionKind.Session ? undefined : requireWithin(e2ee.policy, "sessions", e2ee.sessions.count());
    if (!e2ee.sessions.admitHc(secure, e2ee.policy)) return;
    const gated = hcGateFor(base64urlEncode(secure.remoteStatic), (code, reason) => secure.close(code, reason));
    if (gated === undefined) return;
    const audited = { caller: auditCallerOf(gated.peer, secure.remoteStatic), via: transport.kind };
    e2ee.mesh?.recordClientSession(base64urlEncode(secure.remoteStatic));
    // An hc session outlives its socket: a client whose link drops comes back to it instead of attaching anew.
    resumes.register(secure);
    const link = gated.gate(plaintextLink(secure, wire));
    const close = (code: number, reason: string): void => secure.close(code, reason);
    const answered = options.preparedHello?.taken(secure);
    const compared = (line: Uint8Array): Link =>
      comparedHello(link, line, (code, reason) => {
        if (code === CloseCode.StaleHello) options.preparedHello?.wrong(line);
        close(code, reason);
      });
    const hc = e2ee.sessions.guardHc(secure, answered === undefined ? link : compared(answered));
    const maxOutputBytes = secure.recordBatching ? MAX_BATCH_PLAINTEXT : undefined;
    if (room === undefined || room.allowed) return pipeTo(hc, close, maxOutputBytes, audited);
    log(`plan: a pairing session ends after its hello: ${room.message}`);
    pipeTo(
      helloOnly(hc, () => close(CloseCode.RateLimited, room.message)),
      close,
      maxOutputBytes,
    );
  };

  /** A join is no member's session yet, so only a member's sync session is registered for revocation. */
  const serveMesh = (secure: SecureLink): void => {
    if (e2ee === undefined) return;
    if (secure.kind === SessionKind.Session) e2ee.sessions.add(secure);
    if (e2ee.meshStream === undefined) secure.close(1000, "this host serves no mesh stream");
    else e2ee.meshStream(secure);
  };

  /** A device's push stream: registered so a revoke closes it, then served as that device's key. */
  const servePush = (secure: SecureLink): void => {
    if (e2ee === undefined || !e2ee.sessions.add(secure)) return;
    if (options.push === undefined) secure.close(1011, "this host sends no push notices");
    else {
      const key = base64urlEncode(secure.remoteStatic);
      e2ee.mesh?.recordClientSession(key);
      options.push(e2ee.sessions.guardPush(secure), key);
    }
  };

  /** A member's line to a machine attached here: registered so a revoke closes it, and counted as any session. */
  const serveAttached = (secure: SecureLink): void => {
    if (e2ee === undefined || !e2ee.sessions.admitLimited(secure, e2ee.policy)) return;
    if (e2ee.attachedStream === undefined) secure.close(1011, "this host serves no attached machines");
    else e2ee.attachedStream(secure);
  };

  const serveMcp = (secure: SecureLink): void => {
    if (e2ee === undefined || !e2ee.sessions.admitLimited(secure, e2ee.policy)) return;
    if (options.mcp === undefined) secure.close(1011, "this host serves no mcp stream");
    else {
      const key = base64urlEncode(secure.remoteStatic);
      e2ee.mesh?.recordClientSession(key);
      options.mcp(e2ee.sessions.guardMcp(secure), key);
    }
  };

  /**
   * Section 7.6: the gate for a session's hc lines, whose hellos may announce only a member's own `core.id`, and
   * never a member's on a device session. The same gate on every transport: a client of this computer over the plain
   * loopback socket (`key` undefined) is a device here too, so the transport grants nothing a paired device is not
   * granted. Undefined when the mesh state cannot be read: the session is closed 1011 before its plaintext is read, so
   * nothing of it reaches an `hc connect`, and none is started.
   */
  const hcGateFor = (
    key: string | undefined,
    close: (code: number, reason: string) => void,
  ): { readonly gate: (link: Link) => Link; readonly peer: Peer } | undefined => {
    let index: AuthorizeIndex | undefined;
    try {
      index = e2ee?.mesh?.authorizeIndex();
    } catch (error) {
      log(`cannot read the mesh state: ${String(error)}`);
      close(1011, "cannot read the mesh state");
      return undefined;
    }
    const peer: Peer = (key === undefined ? undefined : meshPeer(index, key)) ?? { kind: "device" };
    const gate = (link: Link): Link =>
      gateHello(
        link,
        (coreId) => firstLineRefusal(peer, coreId, index),
        (code, reason) => {
          log(`e2ee: close code=${code} source=hc-hello peer=${peer.kind} stream=hc: ${reason}`);
          close(code, reason);
        },
      );
    return { gate, peer };
  };

  const websocket: WebSocketHandler<BunWebSocketData> = {
    perMessageDeflate: false,
    open(ws) {
      const direct = e2ee !== undefined && e2eeEvents.has(ws.data.events);
      const link = new WsLink(ws, { keepaliveIdleMs: direct ? (options.directIdleMs ?? DIRECT_IDLE_MS) : undefined });
      links.set(ws.data.events, link);
      sockets.add(link);
      link.onClose(() => sockets.delete(link));
      if (pushEvents.has(ws.data.events)) {
        if (options.push === undefined) link.close(1011, "this host sends no push notices");
        else options.push(link, LOOPBACK_OWNER);
        return;
      }
      if (direct) {
        serveE2ee(new WsByteLink(link), { kind: "lan" }).catch((error: unknown) => {
          log(`e2ee session failed: ${String(error)}`);
          link.close(1011, "internal error");
        });
        return;
      }
      const close = (code: number, reason: string): void => link.close(code, reason);
      const gated = hcGateFor(undefined, close);
      if (gated === undefined) return;
      pipeTo(gated.gate(link), close);
    },
    message(ws, message) {
      links.get(ws.data.events)?.receive(message);
    },
    drain(ws) {
      links.get(ws.data.events)?.drained();
    },
    close(ws) {
      links.get(ws.data.events)?.peerClosed();
    },
  };

  const closeAll = async (): Promise<void> => {
    for (const link of sockets) link.close(1001, "host shutting down");
    // A session kept for a resume has no socket to close; its hc connect would otherwise outlive the host by the window.
    resumes.closeDetached(1001, "host shutting down");
    await Promise.all(children);
  };

  return { app, lanApp, websocket, serveE2ee, closeAll };
}
