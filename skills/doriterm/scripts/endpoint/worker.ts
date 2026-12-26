import { existsSync, mkdirSync, statSync } from "node:fs";
import { parseJson, rawOf } from "../src/json.ts";
import { RESTART_EXIT_CODE, WIRE_VERSION, type WorkerInfo } from "../src/bunshin/wire.ts";
import { withArtifactOps } from "./artifact-ops.ts";
import { artifactStore } from "./artifacts.ts";
import { callWorker } from "./call.ts";
import type { Clock } from "./clock.ts";
import { dispatcher, type Answer } from "./dispatch.ts";
import { withDoctor } from "./doctor.ts";
import { openEventLog } from "./events-log.ts";
import { jobPublisher, withMessageEvents, type Announced } from "./events-publish.ts";
import { eventsReader } from "./events-read.ts";
import type { Handlers } from "./handlers.ts";
import { ledger } from "./ledger.ts";
import { listenLines } from "./line-server.ts";
import { ownedPaths, workerSocketTemp } from "./owned-paths.ts";
import type { EndpointPaths } from "./paths.ts";
import { pruneSnapshots } from "./pty-prune.ts";
import { restartGate } from "./restart.ts";
import { openStore } from "./store.ts";
import { recorderDial } from "./terminal-ops-dial.ts";
import { tokenGate } from "./tokens/gate.ts";
import { openIssuer } from "./tokens/issuer.ts";
import { nodeJailFs } from "./tokens/path-jail.ts";
import { revocationsAt } from "./tokens/revocations.ts";
import { pruneTrees, treeWatch } from "./tree-update.ts";

const PROBE_MS = 2000;
const PRUNE_EVERY_MS = 3_600_000;

/** Tells a failure nobody waits for on the worker's terminal; Bun's reportError would end the worker. */
const tell = (error: unknown): void => console.error(error);

export type WorkerOptions = {
  readonly paths: EndpointPaths;
  readonly machineId: string;
  readonly tree: string;
  readonly clock: Clock;
  readonly handlers: Handlers;
  readonly pid: number;
  readonly execPath: string;
  readonly platform: string;
  readonly leave: (code: number) => void;
  /** Asks the worker's public socket path who answers there; tests pass their own. */
  readonly selfPing?: (socket: string) => Promise<unknown>;
};

export type Worker = { readonly info: WorkerInfo; readonly stop: (code: number) => void };

const PING = JSON.stringify({ kind: "ping", wire: WIRE_VERSION });

const answers = async (socket: string, clock: Clock): Promise<boolean> =>
  (await callWorker(socket, PING, clock, PROBE_MS))["ok"] === true;

const isPing = (line: string): boolean => {
  const raw = rawOf(parseJson(line));
  return raw["kind"] === "ping" && raw["wire"] === WIRE_VERSION;
};

/**
 * One worker per state folder: a live worker on the socket, or another worker that won the race for
 * the path, means this one is not needed (`undefined`); a socket file nobody answers on is replaced.
 */
export const startWorker = async (options: WorkerOptions): Promise<Worker | undefined> => {
  const { paths, clock } = options;
  const owned = ownedPaths(paths.state, paths.sockets);
  const socket = owned.own(paths.socket);
  const temp = owned.own(workerSocketTemp(paths.sockets, options.pid));
  mkdirSync(paths.sockets, { recursive: true, mode: 0o700 });
  owned.remove(temp);
  if (existsSync(socket)) {
    if (await answers(socket, clock)) return undefined;
    owned.remove(socket);
  }
  const info: WorkerInfo = {
    pid: options.pid,
    tree: options.tree,
    wire: WIRE_VERSION,
    startedAtMs: clock.now(),
    machineId: options.machineId,
  };
  const ready = Promise.withResolvers<(line: string) => Promise<Answer>>();
  let serving = false;
  let server: { readonly stop: () => void };
  try {
    server = listenLines(socket, temp, async (line) =>
      !serving && isPing(line)
        ? { reply: { ok: true, kind: "ping", worker: info } }
        : (await ready.promise)(line),
    );
  } catch (error) {
    if (await answers(socket, clock)) return undefined;
    throw error;
  }
  // Two workers can each replace a stale path and listen; the path then leads to the later one. The
  // one whose own path answers with another pid lost and leaves with 0, leaving the path alone: its
  // listener was bound under its own temporary name, which is all Bun unlinks on close.
  const ping = options.selfPing ?? ((path: string) => callWorker(path, PING, clock, PROBE_MS));
  const owner = rawOf(rawOf(await ping(socket))["worker"])["pid"];
  if (typeof owner === "number" && owner !== options.pid) {
    options.leave(0);
    server.stop();
    return undefined;
  }
  const store = openStore(paths.store);
  const revocations = revocationsAt(paths.store);
  const tokens = tokenGate({
    issuer: openIssuer({ state: paths.state, machineId: options.machineId }),
    machineId: options.machineId,
    clock,
    fs: nodeJailFs(),
    revocations,
  });
  await tokens.ready;
  const artifacts = artifactStore(paths.state, clock.now);
  artifacts.sweep();
  const opened = openEventLog(paths.store, clock);
  // What an event tells of has happened by then: one the log cannot take changes no answer.
  const log: Announced = {
    append: (...event) => {
      try {
        opened.append(...event);
      } catch (error) {
        tell(error);
      }
    },
  };
  const publishJob = jobPublisher(store, log, options.machineId);
  const events = eventsReader(opened, clock);
  let check = (): void => {};
  const book = ledger({
    store,
    artifacts,
    clock,
    machineId: options.machineId,
    tell,
    onSettled: (rowId) => {
      publishJob(rowId);
      check();
    },
  });
  book.recover().forEach(publishJob);
  book.purge();
  pruneTrees(owned, options.tree, clock);
  let stopped = false;
  // Final pty snapshots outlive their recorders; a day after the last change they go.
  const roots = { state: paths.state, sockets: paths.sockets };
  let cancelPrune = (): void => {};
  const prune = (): void => {
    if (stopped) return;
    void pruneSnapshots(roots, clock, recorderDial(roots, clock)).catch(tell);
    cancelPrune = clock.after(PRUNE_EVERY_MS, prune);
  };
  prune();
  let answering = 0;
  const stop = (code: number): void => {
    if (stopped) return;
    stopped = true;
    watch.stop();
    cancelPrune();
    // The path goes before the listener stops, so a client never finds it refusing (#59).
    owned.remove(socket);
    server.stop();
    revocations.close();
    opened.close();
    store.close();
    options.leave(code);
  };
  const restart = restartGate({
    pid: options.pid,
    execPath: options.execPath,
    platform: options.platform,
    statOf: statSync,
    clock,
    leave: stop,
  });
  const watch = treeWatch({
    owned,
    own: options.tree,
    clock,
    busy: () => answering - events.waiting() > 0 || book.running() > 0 || restart.pending(),
    leave: () => stop(RESTART_EXIT_CODE),
  });
  check = watch.check;
  const dispatch = dispatcher({
    ledger: book,
    artifacts,
    handlers: withDoctor(
      withMessageEvents(
        withArtifactOps(options.handlers, artifacts, options.machineId),
        log,
        options.machineId,
      ),
      {
        info,
        clock,
        stateRoot: paths.state,
        storePath: paths.store,
      },
    ),
    restart,
    worker: info,
    tokens,
    events,
  });
  serving = true;
  ready.resolve(async (line) => {
    answering += 1;
    const answered = await dispatch(line).catch((error: unknown): Answer => ({
      reply: {
        ok: false,
        error: {
          code: "invocation_failed",
          name: error instanceof Error ? error.name : "Error",
          message: error instanceof Error ? error.message : String(error),
        },
      },
    }));
    return {
      reply: answered.reply,
      flushed: (sent) => {
        answering -= 1;
        answered.flushed?.(sent);
        watch.check();
      },
    };
  });
  return { info, stop };
};
