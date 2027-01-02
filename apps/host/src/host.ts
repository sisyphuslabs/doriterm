import { homedir, hostname as machineName } from "node:os";
import { resolve } from "node:path";
import { fingerprintOf } from "@doriface/crypto";
import { controlIsLive } from "./control.ts";
import { controlSocketPathProblem } from "./control-socket-path.ts";
import { lanUrlsFor } from "./lan-urls.ts";
import { coreLook } from "./core-look.ts";
import { coreWatches } from "./core-watches.ts";
import { createGateway } from "./gateway.ts";
import { HC_VERSION_FLOOR, meetsHcFloor } from "./hc-install.ts";
import { keepHostCoreCurrent } from "./hc-keep-current.ts";
import { watchRevocations } from "./e2ee/revocation-watch.ts";
import { HcPipe, readHcVersion } from "./hc-pipe.ts";
import { openHostControl } from "./host-control.ts";
import { e2eeDeps } from "./host-e2ee.ts";
import { coreWriters, stopWriter } from "./host-writers.ts";
import { retireLock } from "./host-lock.ts";
import { type Host, HOST_VERSION, type HostOptions } from "./host-types.ts";
import { listenError, StartupError } from "./startup-error.ts";
import { type StartedPart, stopStarted } from "./stop-started.ts";
import { assertListenAllowed, formatHost } from "./listen.ts";
import { isManualFile } from "./mcp/lines.ts";
import { coreStateDirOf } from "./mcp/private-paths.ts";
import { ownHostNames } from "./request-guard.ts";
import { HostUplink } from "./relay/host-uplink.ts";
import { openRelayPasses } from "./relay/relay-passes.ts";
import { RelaySessionWire } from "./relay/session-wire.ts";
import { openHostRelayUsage } from "./relay/relay-usage.ts";
import { loadHostIdentity } from "./state/host-keys.ts";
import { hostPushOf } from "./push/host-push.ts";
import { ownerSurfaces } from "./host-surfaces.ts";
import { meshMemberCount } from "./telemetry/host-events.ts";
import { openHostTelemetry } from "./telemetry/host-start.ts";

export { HOST_VERSION, type E2eeEndpoint, type Host, type HostOptions } from "./host-types.ts";

export async function startHost(options: HostOptions): Promise<Host> {
  assertListenAllowed(options.listen, options.unsafeListen === true);
  if (options.lanListen !== undefined && options.stateDir === undefined) {
    throw new Error("a LAN listener serves only /v1/e2ee, which needs a state dir");
  }
  const socketProblem = options.stateDir === undefined ? undefined : controlSocketPathProblem(options.stateDir);
  if (socketProblem !== undefined) options.log(socketProblem.message);
  if (options.stateDir !== undefined && (await controlIsLive(options.stateDir))) {
    const message = `another doriface-host is already running on ${options.stateDir}`;
    throw new StartupError("already-running", message, { path: options.stateDir });
  }
  const hcVersion = await readHcVersion(options.hc);
  if (!meetsHcFloor(hcVersion)) {
    const message = `${options.hc} is herdr-core ${hcVersion}; doriface-host needs ${HC_VERSION_FLOOR} or newer`;
    throw new StartupError("hc-version-failed", message, { path: options.hc, version: hcVersion });
  }
  // A start that fails stops what it had started, latest first, so it leaves no hc connect child, listener or socket.
  const parts: StartedPart[] = [];
  try {
    const host = await serve(options, hcVersion, (name, stop, kill) =>
      parts.push(kill === undefined ? { name, stop } : { name, stop, kill }),
    );
    // A local-only host must never contact the release mirror. Other hosts follow
    // the signed latest core in the background while terminals keep running.
    if (options.localOnly !== true) keepHostCoreCurrent(options, hcVersion);
    return host;
  } catch (error) {
    await stopStarted(parts, options.log);
    throw error;
  }
}

/** Starts every part of the host; `started` records how to stop each one once it runs. */
async function serve(
  options: HostOptions,
  hcVersion: string,
  started: (name: string, stop: () => unknown, kill?: () => readonly string[]) => void,
): Promise<Host> {
  const { hostname, port } = options.listen;
  const stateDir = options.stateDir;
  if (options.relay !== undefined && stateDir === undefined) throw new Error("the relay uplink needs a state dir");
  const identity = stateDir === undefined ? undefined : loadHostIdentity(stateDir);
  const proofs =
    options.relay === undefined || stateDir === undefined || identity === undefined
      ? undefined
      : await openRelayPasses(stateDir, identity, options.log);
  const uplink =
    options.relay === undefined || identity === undefined
      ? undefined
      : new HostUplink({
          relayUrl: options.relay.url,
          createSocket: options.relay.createSocket,
          proofs,
          traffic: options.relay.traffic,
          identity,
          log: options.log,
        });
  const usage = openHostRelayUsage(stateDir, options.relay, options.log, started);
  const hostTelemetry =
    stateDir === undefined ? undefined : openHostTelemetry(stateDir, options.env ?? process.env, options.log, started);
  const telemetry = hostTelemetry?.surface;
  const e2ee =
    stateDir === undefined || identity === undefined
      ? undefined
      : e2eeDeps(stateDir, identity, options.pairingSlots ?? uplink, options, proofs, usage, hostTelemetry?.events);
  if (e2ee !== undefined) started("mesh sync", () => e2ee.sync.stop());
  let stopRevocations: (() => void) | undefined;
  if (e2ee !== undefined && stateDir !== undefined) {
    stopRevocations = watchRevocations(
      stateDir,
      () => {
        e2ee.sessions.closeRevoked();
        // A failed write must not end the watch: the next change to the authorization file tries again.
        try {
          e2ee.restore.prune();
        } catch (error) {
          options.log(`restore: cannot prune holder state: ${String(error)}`);
        }
      },
      options.log,
    );
    started("revocation watch", stopRevocations);
  }
  const push = await hostPushOf(options, e2ee);
  if (push !== undefined) {
    started(
      "push feed",
      () => push.stop(),
      () => push.kill().map((pid) => `hc connect pid ${pid}`),
    );
  }
  // What every `hc connect` the host's own writers start reaches, and how long its hello may go unanswered.
  const core = {
    hc: options.hc,
    session: options.session,
    env: options.env,
    handshakeTimeoutMs: options.hcHandshakeTimeoutMs,
  };
  const look = coreLook(core);
  started(
    "core look",
    () => look.stop(),
    () => look.kill().map((pid) => `hc connect pid ${pid}`),
  );
  const watches = coreWatches(core, { ...options, hcVersion, dayUsage: hostTelemetry?.events.usage }, started);
  // One expression for the status: the publisher and the control channel must answer from the same function (review #761).
  // It carries this host's relay uplink, which decides whether the other members reach it at all (#2378).
  const meshOnly = options.meshStatus ?? e2ee?.meshStatus;
  const meshStatus =
    meshOnly === undefined || uplink === undefined
      ? meshOnly
      : () => {
          const status = meshOnly();
          return status === undefined ? undefined : { ...status, uplink: uplink.status, sessions: uplink.sessions };
        };
  // Both read herdr's machine list again first, bounded, so a line herdr connected since the last reconcile reads so (#754).
  const refreshMeshLines = (): Promise<void> => e2ee?.refreshMeshLines() ?? Promise.resolve();
  const writers = coreWriters({
    core,
    options,
    e2ee,
    meshStatus,
    refreshMeshLines,
    usage,
    uplinkStatus: () => uplink?.status,
    started,
  });
  // Set from the first moment of a stop. A relay client can still come, or finish its handshake, until the uplink ends;
  // an hc connect started for it could bring the core back.
  let stopping: Promise<void> | undefined;
  // The skill reaches MCP sessions as their manual; it is loaded here, as the skill command loads it, not at import.
  // Only its Markdown is the manual: the SDK's sources under scripts/ are for agents that have the skill installed.
  const skill = (await import("./commands/skill.ts")).BUNDLED_SKILL.files.filter(isManualFile);
  const meshJoined = writers.startIfInMesh;
  const surfaces = ownerSurfaces({ options, e2ee, push, meshStatus, refreshMeshLines, skill, meshJoined, telemetry });
  const gateway = createGateway({
    e2ee,
    preparedHello: watches.hello,
    push: push?.serve,
    ...surfaces,
    token: options.token,
    hostVersion: HOST_VERSION,
    hcVersion,
    hostNames: ownHostNames(
      [options.listen.hostname, ...(options.lanListen === undefined ? [] : [options.lanListen.hostname])],
      machineName(),
    ),
    log: options.log,
    directIdleMs: options.directIdleMs,
    resumeGraceMs: options.resumeGraceMs,
    runTokens: watches.runTokens,
    home: options.env?.["HOME"] ?? homedir(),
    memberRules:
      stateDir === undefined
        ? undefined
        : {
            own: {
              dirs: [resolve(stateDir), coreStateDirOf(process.platform, options.env ?? process.env, homedir())],
              place: { platform: process.platform, home: homedir(), cwd: process.cwd() },
            },
            asksPerson: (terminal) => look.asksPerson(terminal),
            accepts: (terminal, mark, typed) => look.accepts(terminal, mark, typed),
            press: (params) => look.press(params),
          },
    openPipe: (pipeOptions) => {
      if (stopping !== undefined) return undefined;
      watches.ensure();
      writers.start();
      return new HcPipe({
        hc: options.hc,
        session: options.session,
        env: options.env,
        log: options.log,
        idleWindow: pipeOptions?.idleWindow,
        maxOutputBytes: pipeOptions?.maxOutputBytes,
      });
    },
  });
  started("gateway", () => gateway.closeAll());
  if (uplink !== undefined) started("relay uplink", () => uplink.stop());
  await uplink?.start({
    onSession: (session) => {
      writers.relaySessionOpened();
      const link = usage?.counted(session) ?? session;
      if (session.restore) {
        if (e2ee === undefined) session.close();
        else
          // anonymous() prunes before it serves, which can throw before its promise exists.
          void Promise.try(() => e2ee.restore.anonymous(link)).catch(() => session.close());
        return;
      }
      gateway
        .serveE2ee(new RelaySessionWire(link), {
          kind: "relay",
          openSlot: session.pairSlot,
          classify: (sessionClass) => session.classify(sessionClass),
        })
        .catch((error: unknown) => {
          options.log(`relay session ${session.sessionId} failed: ${String(error)}`);
          session.close(1011, "internal error");
        });
    },
    onConnected: () => {
      e2ee?.slots.relayConnected();
      e2ee?.sync.uplinkAnswered();
    },
    onDropped: () => e2ee?.sync.uplinkDropped(),
    onFinalClose: () => e2ee?.slots.relayGone(),
    onStatus: () => writers.meshStatusChanged(),
  });
  let server: ReturnType<typeof Bun.serve>;
  try {
    server = Bun.serve({ hostname, port, fetch: gateway.app.fetch, websocket: gateway.websocket });
  } catch (error) {
    throw listenError(error, `${formatHost(hostname)}:${port}`);
  }
  started("main listener", () => server.stop(true));
  const lan = options.lanListen;
  let lanServer: ReturnType<typeof Bun.serve> | undefined;
  try {
    lanServer =
      lan === undefined || e2ee === undefined
        ? undefined
        : Bun.serve({
            hostname: lan.hostname,
            port: lan.port,
            fetch: gateway.lanApp.fetch,
            websocket: gateway.websocket,
          });
  } catch (error) {
    throw lan === undefined ? error : listenError(error, `${formatHost(lan.hostname)}:${lan.port}`);
  }
  if (lanServer !== undefined) started("LAN listener", () => lanServer.stop(true));
  if (lan !== undefined && lanServer !== undefined) {
    e2ee?.lanUrls.push(...lanUrlsFor(lan.hostname, lanServer.port ?? lan.port));
  }
  const control = openHostControl(
    options.stateDir,
    e2ee,
    meshStatus,
    refreshMeshLines,
    push,
    writers,
    telemetry,
    usage,
    surfaces.audit,
    { pair: surfaces.pair, devices: surfaces.devices, mcp: surfaces.mcpSurface },
  );
  e2ee?.slots.start();
  writers.startIfInMesh();
  const stopWatch = stateDir === undefined ? undefined : watchRevocations(stateDir, writers.stateChanged, options.log);
  if (stopWatch !== undefined) started("state watch", stopWatch);
  const stopTelemetry = hostTelemetry?.start({
    uplink,
    facts: () => ({
      meshMembers: e2ee === undefined ? undefined : meshMemberCount(e2ee.mesh),
      pairedDevices: e2ee?.devices.list().length ?? 0,
    }),
  });
  const boundPort = server.port ?? port;
  const base = `ws://${formatHost(hostname)}:${boundPort}`;
  return {
    url: `${base}/v1/hc`,
    port: boundPort,
    hcVersion,
    e2ee:
      e2ee === undefined
        ? undefined
        : {
            hostId: e2ee.identity.hostId,
            fingerprint: fingerprintOf(e2ee.identity.noise.publicKey),
            url: `${base}/v1/e2ee`,
            lanUrls: e2ee.lanUrls,
          },
    relayUrl: uplink === undefined ? undefined : options.relay?.url,
    hostInfoSettled: writers.hostInfoSettled,
    gitFactsSettled: writers.gitFactsSettled,
    meshStatusSettled: writers.meshStatusSettled,
    meshOffersReady: writers.meshOffersReady,
    events: hostTelemetry?.events,
    stop() {
      // First: no client gets in from now on. One that reconnects as its socket closes would start an hc connect, which
      // can bring the core back. Sockets already open stay until the gateway closes them.
      void server.stop();
      void lanServer?.stop();
      // A state change from now on must start nothing either.
      stopWatch?.();
      stopRevocations?.();
      stopTelemetry?.();
      usage?.stop();
      const pushStopped = stopWriter(push);
      e2ee?.slots.stop();
      control?.stop();
      stopping ??= Promise.resolve(writers.stopMeshDoc())
        .then(() => e2ee?.sync.stop())
        .then(() => uplink?.stop())
        .then(() => gateway.closeAll())
        .then(() => Promise.all([watches.stop(), look.stop()]))
        .then(() => writers.stopOthers())
        .then(() => pushStopped)
        .then(() => Promise.all([server.stop(true), lanServer?.stop(true)]))
        .then(() => retireLock(stateDir, options.log));
      return stopping;
    },
  };
}
