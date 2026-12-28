import type { EventFeed, HcConnection } from "@doriface/client";
import {
  isJsonObject,
  type JsonValue,
  MESH_STATUS_DOC,
  type MeshStatus,
  PAIRED_DEVICES_DOC,
  type PairedDevicesDoc,
  type RelayUsageDoc,
  type SoloJoins,
} from "@doriface/protocol";
import { type HcTarget, type KillableLink, openOnCore, spawnHcLink } from "./hc-machines.ts";
import {
  type DocStore,
  docStoreOf,
  publishMeshStatus,
  publishPairedDevices,
  publishRelayUsage,
  publishSoloJoins,
} from "./status-doc.ts";

/**
 * The panel in Settings reads the document every 10 s (`MACHINE_REFRESH_MS`), so a tick at that cadence keeps what a
 * client reads at most one tick behind what `mesh status` would answer. Reuses one persistent `hc connect` child across
 * ticks and reopens it if the core restarts or a call fails.
 */
const TICK_MS = 10_000;

export async function docMatches(
  store: Pick<DocStore, "get">,
  current: () => JsonValue | undefined,
  self: string,
  name: string = MESH_STATUS_DOC,
): Promise<boolean> {
  try {
    const doc = await store.get(name);
    const status = current();
    return status === undefined
      ? doc.value === null || !isJsonObject(doc.value) || doc.value["self"] !== self
      : isJsonObject(doc.value) && Bun.deepEquals(doc.value, status);
  } catch {
    return false;
  }
}

export interface MeshStatusPublisher {
  /** One publish: writes this host's status (or clears the document) over the persistent link. The timer calls it. */
  tick(): Promise<void>;
  /** Settles once the ticks asked for so far are over. */
  settled(): Promise<void>;
  /** Ends the timer, aborts any handshake in flight, and closes the child; settles once that child has exited. */
  stop(): Promise<void>;
  /** Kills the child if it has not exited, and returns the pids it killed. */
  kill(): readonly number[];
}

/**
 * Keeps this host's mesh status on its own core, in the `doriface-mesh` document a client reads (contract 1.5, design
 * sections 8.6). `current` is the function `mesh status` answers from, so the document and the command cannot disagree,
 * and `self` is this host's own hostId, which decides whether a document left behind is its to clear.
 */
export function publishMeshStatusOnCore(
  core: HcTarget,
  current: () => MeshStatus | undefined,
  self: string,
  log: (line: string) => void,
  link: (core: HcTarget) => KillableLink = spawnHcLink,
  tickMs: number = TICK_MS,
  /** Runs before each publish: the host reads herdr's machine list again, so the document names lines as herdr does. */
  refresh: () => Promise<void> = () => Promise.resolve(),
  /** The joins waiting on this host while it is in no mesh (#2939), written beside the status in the same tick. */
  joins: () => SoloJoins | undefined = () => undefined,
  /** What this host passed through its relay (#3489), written in the same tick, in a mesh or not. */
  relayUsage: () => RelayUsageDoc | undefined = () => undefined,
  /** The devices paired to this host (#2002), written in the same tick, in a mesh or not. */
  pairedDevices: () => PairedDevicesDoc | undefined = () => undefined,
): MeshStatusPublisher {
  let stopped = false;
  let open: HcConnection | undefined;
  let child: KillableLink | undefined;
  let childOpen = false;
  let exited: Promise<void> = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastError: string | undefined;
  let running: Promise<void> = Promise.resolve();
  let follow: EventFeed | undefined;
  let requestTick: ((written: string) => void) | undefined;
  const stopping = new AbortController();

  const dropConnection = async (): Promise<void> => {
    const currentOpen = open;
    const currentChild = child;
    const currentExited = exited;
    open = undefined;
    follow?.close();
    follow = undefined;
    currentOpen?.close();
    currentChild?.close();
    await currentExited;
  };

  const openFresh = async (): Promise<HcConnection | undefined> => {
    if (open !== undefined || childOpen) await dropConnection();
    if (stopped) return undefined;
    // Inside the try of runTick: a spawn that fails (hc gone, its directory removed) is logged like any other failed tick.
    const opened = link(core);
    const closed = Promise.withResolvers<void>();
    opened.onClose(() => {
      if (child === opened) childOpen = false;
      closed.resolve();
    });
    child = opened;
    childOpen = true;
    exited = closed.promise;
    const connection = await openOnCore(opened, core, { signal: stopping.signal });
    if (stopped) {
      connection.close();
      opened.close();
      await closed.promise;
      return undefined;
    }
    open = connection;
    void connection.subscribe().then(
      (feed) => {
        if (stopped || open !== connection) {
          feed.close();
          return undefined;
        }
        follow = feed;
        feed.onEvent((event) => {
          if (event.type === "doc" && event.machine === undefined) requestTick?.(event.data.name);
        });
        feed.onClose(() => {
          if (follow === feed) follow = undefined;
        });
        return undefined;
      },
      () => undefined,
    );
    return connection;
  };

  const publishOn = async (connection: HcConnection): Promise<void> => {
    await refresh();
    if (stopped) return;
    const store = docStoreOf(connection);
    await publishMeshStatus(store, current, self);
    await publishSoloJoins(store, joins, self);
    await publishRelayUsage(store, relayUsage, self);
    await publishPairedDevices(store, pairedDevices, self);
  };

  const runTick = async (): Promise<void> => {
    if (stopped) return;
    try {
      const existing = open !== undefined && !open.closed ? open : undefined;
      const reused = existing !== undefined;
      const connection = existing ?? (await openFresh());
      if (connection === undefined) return;
      try {
        await publishOn(connection);
      } catch (error) {
        if (!reused || stopped) throw error;
        // A reused link that died before its close arrived (e.g. core restart) retries once on a fresh link.
        const fresh = await openFresh();
        if (fresh === undefined) return;
        await publishOn(fresh);
      }
      lastError = undefined;
    } catch (error) {
      const line = `host: cannot write this host's mesh status on its core: ${String(error)}`;
      if (!stopped && line !== lastError) log(line);
      lastError = line;
      await dropConnection();
    }
  };

  // One tick at a time, so publishes cannot overtake each other, and at most one waiting: it reads the status when it
  // starts, so every tick asked for meanwhile (a merge writes mesh.json more than once) is that one (#3271).
  let waiting: Promise<void> | undefined;
  const startWaiting = (): Promise<void> => {
    waiting = undefined;
    return runTick();
  };
  const tick = (): Promise<void> => {
    if (waiting !== undefined) return waiting;
    waiting = running.then(startWaiting, startWaiting);
    running = waiting;
    return waiting;
  };
  const schedule = (): void => {
    if (stopped) return;
    timer = setTimeout(() => {
      void tick().finally(schedule);
    }, tickMs);
  };
  // What tells who joined and who was paired is put right as soon as anybody else writes it.
  const watched = new Map<string, () => JsonValue | undefined>([
    [MESH_STATUS_DOC, current],
    [PAIRED_DEVICES_DOC, pairedDevices],
  ]);
  requestTick = (written) => {
    const connection = open;
    const own = watched.get(written);
    if (stopped || connection === undefined || own === undefined) return;
    void docMatches(docStoreOf(connection), own, self, written).then((same) => {
      if (!same) void tick();
      return undefined;
    });
  };
  void tick().finally(schedule);

  return {
    tick,
    settled: () => running,
    stop() {
      stopped = true;
      clearTimeout(timer);
      stopping.abort(new Error("the host is stopping"));
      follow?.close();
      follow = undefined;
      open?.close();
      open = undefined;
      child?.close();
      return exited;
    },
    kill() {
      if (child?.kill === undefined || child.pid === undefined || !childOpen) return [];
      child.kill("SIGKILL");
      return [child.pid];
    },
  };
}
