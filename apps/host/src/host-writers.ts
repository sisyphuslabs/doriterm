import { DEFAULT_RELAY_URL } from "@doriface/crypto";
import type { MeshStatus, MeshUplink } from "@doriface/protocol";
import type { e2eeDeps } from "./host-e2ee.ts";
import type { HostOptions } from "./host-types.ts";
import { type GitFactsPublisher, publishGitFacts } from "./git-facts.ts";
import { type HostInfoPublisher, publishHostInfo } from "./host-info.ts";
import { type Clock, monotonicClock } from "./mesh/clock.ts";
import { HC_STOP_GRACE_MS, type HcTarget } from "./mesh/hc-machines.ts";
import { type MeshOfferService, serveMeshOffers } from "./mesh/offer-doc.ts";
import type { PendingJoin } from "./mesh/pending-joins.ts";
import { publishMeshStatusOnCore, type MeshStatusPublisher } from "./mesh/status-publisher.ts";
import { pairedDevicesDoc } from "./device-surface.ts";
import { pairingArtifact } from "./pair-link.ts";
import { type RelayUsage, relayUsageDoc } from "./relay/relay-usage.ts";
import { skillHooks } from "./skill/skill-host.ts";
import { SHORT_OFFER_TTL_MS } from "./state/first-device.ts";
import type { PendingPairing } from "./state/pairing.ts";

type E2ee = ReturnType<typeof e2eeDeps>;

export interface WriterParts {
  readonly core: HcTarget;
  readonly options: HostOptions;
  readonly e2ee: E2ee | undefined;
  readonly meshStatus: (() => MeshStatus | undefined) | undefined;
  readonly refreshMeshLines: () => Promise<void>;
  /** What this host passed through its relay, written beside its mesh status, in a mesh or not; none without an uplink. */
  readonly usage?: RelayUsage | undefined;
  readonly uplinkStatus: () => MeshUplink | undefined;
  readonly started: (name: string, stop: () => unknown, kill?: () => readonly string[]) => void;
}

export interface Writer {
  stop(): Promise<unknown>;
  kill(): readonly number[];
}

/**
 * Stops a writer, and kills its `hc connect` child if closing it has not ended it within the grace: a launch a busy
 * machine still holds when the host stops would otherwise start the core after the host is gone (#441).
 */
export async function stopWriter(
  writer: Writer | undefined,
  clock: Pick<Clock, "after"> = monotonicClock,
): Promise<void> {
  if (writer === undefined) return;
  const cancel = clock.after(HC_STOP_GRACE_MS, () => writer.kill());
  try {
    await writer.stop();
  } finally {
    cancel();
  }
}

/** Why the desktop app's own invite request is refused while an owner's device offer is open (#3520). */
export const DEVICE_OFFER_OPEN =
  "A device is being paired with this computer: this device is added once that offer is used or expires.";

/** Why it is refused while an invite for a computer or a browser is open, in the words the page uses for one it can see. */
export const INVITE_OPEN = "An invite is open on this computer: this device is added once it is used or expires.";

/**
 * Why the app's own invite request must not replace the live offer: somebody opened it to show or send (#3520, #5398).
 * The app's own invite before may be replaced: nobody else was shown it.
 */
export function shownOffer(pending: PendingPairing | undefined, now: number): string | undefined {
  if (pending === undefined || now >= pending.expiresAt) return undefined;
  if (!pending.mesh) return DEVICE_OFFER_OPEN;
  return pending.own === true ? undefined : INVITE_OPEN;
}

/**
 * Whether somebody used an invite and waits for the owner's answer, which a new invite would end. A browser is left out: the
 * app's own request replaces what is left of its own attempt before.
 */
export const waitsForOwner = (waiting: readonly Pick<PendingJoin, "kind">[]): boolean =>
  waiting.some(({ kind }) => kind !== "client");

const pids = (killed: readonly number[] | undefined): string[] => (killed ?? []).map((pid) => `hc connect pid ${pid}`);

/**
 * The host's writers on its own core: its facts (OS and agent skill), its git facts, its mesh status, and the service
 * that answers the offer, approval and agent skill requests clients write there. Every hc call starts its session's
 * core when none runs and a host that no one uses must not start one (#306), so they start only once the core is up:
 * with the first pipe a client opens, or with the mesh, whose reconciler keeps this core's machine list.
 */
export function coreWriters({
  core,
  options,
  e2ee,
  meshStatus,
  refreshMeshLines,
  usage,
  uplinkStatus,
  started,
}: WriterParts) {
  let info: HostInfoPublisher | undefined;
  let git: GitFactsPublisher | undefined;
  let meshDoc: MeshStatusPublisher | undefined;
  let offers: MeshOfferService | undefined;
  const skill =
    options.skill === undefined
      ? undefined
      : skillHooks(options.skill, () => info?.refresh(), options.log, options.skillTimer);
  if (options.skillAtStart === "update") void skill?.refreshOutdated();
  // A one-line join command (Connect a device > Computer, #668, #2949): a client asks for a mesh offer through a core document, and the host answers it.
  // It always asks: a client is there to ask, whether the records hold it yet or not.
  const meshOffer = async ({ own }: { readonly own: boolean }) => {
    if (e2ee === undefined) throw new Error("this host keeps no state, so it cannot open a mesh offer");
    e2ee.devices.noteApp();
    // The desktop app's own request to join this mesh (#3260) asks again on its own; an offer somebody opened, for a
    // device (#3520) or a computer (#5398), is the one a person is reading or has sent, so that request never replaces it,
    // nor whoever used it and waits.
    // Its invite is used at once, so it is short: one left by a page that was loaded anew has ended when the new page asks
    // for the last time (`ADMIT_RETRY_MS`).
    const offer = await e2ee.hostMesh.pair(undefined, own ? SHORT_OFFER_TTL_MS : undefined, undefined, () => {
      if (!own) return;
      const shown = shownOffer(e2ee.pairing.read(), Date.now());
      if (shown !== undefined) throw new Error(shown);
      if (waitsForOwner(e2ee.hostMesh.pending.list())) throw new Error(DEVICE_OFFER_OPEN);
    });
    if (own) e2ee.pairing.markOwn(offer);
    const keys = e2ee.identity;
    const link = pairingArtifact(
      {
        hostId: keys.hostId,
        noiseStaticPub: keys.noise.publicKey,
        signPub: keys.sign.publicKey,
        linkSecret: offer.linkSecret,
        relayUrl: options.relay?.url ?? DEFAULT_RELAY_URL,
        mesh: true,
      },
      undefined,
    ).url;
    return { link, expiresAt: offer.expiresAt };
  };
  started(
    "mesh offers",
    () => offers?.stop(),
    () => pids(offers?.kill()),
  );
  started(
    "host info",
    () => info?.stop(),
    () => pids(info?.kill()),
  );
  started(
    "git facts",
    () => git?.stop(),
    () => pids(git?.kill()),
  );
  // A host in no mesh writes the document empty (a mesh it left), so this starts with the others.
  started(
    "mesh status",
    () => meshDoc?.stop(),
    () => pids(meshDoc?.kill()),
  );
  let stopping = false;
  // A waiting join is on every client at once, not at the next tick: the person beside it waits to compare its code.
  e2ee?.hostMesh.pending.onChange(() => void meshDoc?.tick());
  const start = (): void => {
    // A relay client can still arrive while the host stops: a writer it started would never be stopped.
    if (stopping) return;
    info ??= publishHostInfo(core, options.platform ?? process.platform, options.log, undefined, skill?.status);
    git ??= publishGitFacts(core, options.log);
    meshDoc ??=
      meshStatus === undefined || e2ee === undefined
        ? undefined
        : publishMeshStatusOnCore(
            core,
            meshStatus,
            e2ee.identity.hostId,
            options.log,
            undefined,
            undefined,
            refreshMeshLines,
            e2ee.soloJoins,
            () => relayUsageDoc(e2ee.identity.hostId, usage, e2ee, uplinkStatus()),
            () => pairedDevicesDoc(e2ee.identity.hostId, e2ee.devices),
          );
    if (e2ee === undefined) return;
    const pending = e2ee.hostMesh.pending;
    offers ??= serveMeshOffers(
      core,
      options.log,
      (listener) => pending.onAdmitted(listener),
      meshOffer,
      undefined,
      undefined,
      (nonce, approve, code) =>
        meshDoc?.waitsElsewhere(nonce) === true ? undefined : pending.decide(nonce, approve, code),
      skill?.answer,
    );
  };
  /** Starts them when this host is in a mesh: its reconciler has its core up already. */
  const startIfInMesh = (): void => {
    if (e2ee?.mesh.read() !== undefined) start();
  };
  return {
    start,
    startIfInMesh,
    /**
     * A state file changed on disk: the host's own reaction, then the writers, should mesh.json now name a mesh, and the
     * status at once, so a member merged or admitted here reaches every client without waiting for the tick (#3271).
     */
    stateChanged: (): void => {
      e2ee?.stateChanged();
      startIfInMesh();
      void meshDoc?.tick();
    },
    skillChanged: skill?.changed,
    meshOffersReady: () => offers?.ready ?? Promise.resolve(),
    hostInfoSettled: () => info?.settled ?? Promise.resolve(),
    gitFactsSettled: () => git?.settled() ?? Promise.resolve(),
    meshStatusSettled: () => meshDoc?.settled() ?? Promise.resolve(),
    /** Publishes the status now rather than at the next tick: a client must not read a gone uplink as up for 10 s. */
    meshStatusChanged: (): void => void meshDoc?.tick(),
    /** A relay session opened: the usage summary is due at the next publish, so a reader sees that session's count. */
    relaySessionOpened: (): void => meshDoc?.relaySessionOpened(),
    stopMeshDoc: () => {
      stopping = true;
      return stopWriter(meshDoc);
    },
    stopOthers: () => Promise.all([stopWriter(info), stopWriter(git), stopWriter(offers), skill?.stop()]),
  };
}
