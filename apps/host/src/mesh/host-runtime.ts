import { HcConnectionClosedError } from "@doriface/client";
import { docLeaseDir, type DocLeases, openDocLeases } from "./doc-leases.ts";
import { coreLook } from "../core-look.ts";
import type { ByteLink, HostIdentity } from "@doriface/crypto";
import type { Signed } from "@doriface/mesh";
import { ATTACHED_DOC } from "@doriface/protocol";
import { join } from "node:path";
import type { MeshStore } from "../state/mesh.ts";
import type { MemberEntry } from "../state/authorize-index.ts";
import type { Clock, Random } from "./clock.ts";
import { CONFIRMED_FILE } from "./confirmed.ts";
import type { FormatAnswers } from "./format-answers.ts";
import { type HcControl, type HcMachines, type HcTarget, openHcControl } from "./hc-machines.ts";
import type { LineLink } from "./lines.ts";
import { LINE_SOCKET, type LineSocket, listenLineSocket } from "./line-socket.ts";
import { MeshRuntime } from "./runtime.ts";
import type { DocStore } from "./status-doc.ts";

export interface HostRuntimeOptions {
  readonly identity: HostIdentity;
  readonly mesh: MeshStore;
  readonly meshId: string;
  /** This host's own herdr core, whose `machine.list` the reconciler keeps equal to the view. */
  readonly hc: HcTarget;
  readonly stateDir: string;
  readonly program: string;
  readonly clock: Clock;
  readonly random: Random;
  readonly log: (line: string) => void;
  readonly dialSync: (member: MemberEntry) => Promise<LineLink>;
  readonly dialLine: (member: MemberEntry, attached?: string) => Promise<ByteLink>;
  /** Records sync stored, so the host does not push them onwards as its own. */
  readonly merged: (records: readonly Signed[]) => void;
  /** What each machine said it reads, kept across restarts (`HostSync`). */
  readonly formats: FormatAnswers;
}

export interface HostRuntime {
  readonly runtime: MeshRuntime;
  /** Starts sync and the reconciler: a joiner's kept session is attached first, so nothing dials past it. */
  start(): void;
  stop(): Promise<void>;
}

/** What a call to this host's core gets once the host has stopped: no `hc` is run, so no core is started again. */
export class HostStoppedError extends Error {
  constructor() {
    super("the host has stopped; its core is not called again");
  }
}

/**
 * `machine.*` on this host's core over one control connection, opened on first use and again after a failure, until
 * `close`. Every `hc` call starts its session's core when none runs, so after `close` a call never opens one: a
 * reconcile still running when the host stops (a revoke's `machine.rm`) would otherwise start the core again.
 *
 * A launch still opening when the host stops is ended rather than waited for, and `close` settles once it has exited:
 * a launch left running starts the core once it does connect, after the host and its tests are gone (#441).
 */
export function lazyMachines(
  target: HcTarget,
  openControl: (core: HcTarget, signal: AbortSignal) => Promise<HcControl> = (core, signal) =>
    openHcControl(core, { signal }),
): { readonly machines: HcMachines; readonly docs: DocStore; coreId(): Promise<string>; close(): Promise<void> } {
  let control: Promise<HcControl> | undefined;
  let closed = false;
  /** A hello the core never answers must not hold the host's stop, nor leave the launch that asked behind. */
  const stopping = new AbortController();
  const open = (): Promise<HcControl> => {
    if (closed) return Promise.reject(new HostStoppedError());
    const opening = (control ??= openControl(target, stopping.signal));
    opening.catch(() => {
      if (control === opening) control = undefined;
    });
    return opening;
  };
  /** A connection that closed (hc restarted) is opened again by the next call. */
  const call = async <T>(run: (control: HcControl) => Promise<T>): Promise<T> => {
    const opening = open();
    const opened = await opening;
    try {
      return await run(opened);
    } catch (error) {
      if (error instanceof HcConnectionClosedError && control === opening) control = undefined;
      throw error;
    }
  };
  const machines: HcMachines = {
    list: () => call((c) => c.machines.list()),
    add: (name, via, temporary) => call((c) => c.machines.add(name, via, temporary)),
    rm: (name) => call((c) => c.machines.rm(name)),
    rename: (name, newName) => call((c) => c.machines.rename(name, newName)),
    restore: (machine) => call((c) => c.machines.restore(machine)),
    connect: (name) => call((c) => c.machines.connect(name)),
  };
  const docs: DocStore = {
    get: (name, on) => call((c) => c.docs.get(name, on)),
    set: (name, value, version) => call((c) => c.docs.set(name, value, version)),
  };
  const close = async (): Promise<void> => {
    closed = true;
    stopping.abort(new HostStoppedError());
    const opened = await control?.catch(() => undefined);
    await opened?.stop();
  };
  const coreId = (): Promise<string> => call(async (c) => c.coreId);
  return { machines, docs, coreId, close };
}

/**
 * The mesh of a running host (sections 5, 7.2 and 8): sync, the reconciler over this host's own core, and
 * `line.sock` for `doriface-host connect --mesh`. Every piece stops with the host.
 */
export function startHostRuntime(options: HostRuntimeOptions): HostRuntime {
  const { log } = options;
  const core = lazyMachines(options.hc);
  const look = coreLook(options.hc);
  let leases: DocLeases | undefined;
  const writesAttached = async (machines: number): Promise<boolean> => {
    // A core that cannot be asked takes no write either, and the publish says why.
    const id = await core.coreId().catch(() => undefined);
    if (id === undefined) return true;
    leases ??= openDocLeases(docLeaseDir(id, options.hc.env), log);
    return leases.claim(ATTACHED_DOC, machines);
  };
  const runtime = new MeshRuntime({
    store: options.mesh,
    identity: options.identity,
    meshId: options.meshId,
    clock: options.clock,
    random: options.random,
    log,
    dial: options.dialSync,
    dialLine: options.dialLine,
    machines: core.machines,
    docs: core.docs,
    writesAttached,
    look,
    program: options.program,
    stateDir: options.stateDir,
    onView: (_view, result) => options.merged(result.added),
    formats: options.formats,
    confirmedFile: { path: join(options.stateDir, CONFIRMED_FILE), log },
  });
  const socket: Promise<LineSocket | undefined> = listenLineSocket({
    path: join(options.stateDir, LINE_SOCKET),
    grant: (hostId, attached) => runtime.lines.grant(hostId, attached),
    log,
  }).catch((error: unknown) => {
    log(`mesh: line.sock not started: ${String(error)}`);
    return undefined;
  });
  return {
    runtime,
    start: () => {
      runtime.start().catch((error: unknown) => log(`mesh: the first reconcile failed: ${String(error)}`));
      runtime.gossip.ackAdmission();
      runtime.gossip.uplinkReturned(Number.POSITIVE_INFINITY);
    },
    stop: async () => {
      runtime.stop();
      leases?.releaseAll();
      (await socket)?.stop();
      await Promise.all([core.close(), look.stop()]);
    },
  };
}
