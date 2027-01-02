import type { HcConnection, TerminalStream } from "@doriface/client";
import { eventAddress, type HcEvent, openedByAgent, type Terminal } from "@doriface/protocol";
import { takeReport } from "./intake.ts";
import { Osc7577Scanner } from "./osc7577.ts";
import { sweepOwners } from "./owner-sweep.ts";
import { type FactsOf, processFacts } from "./process-facts.ts";
import type { ResumeStore } from "./records.ts";
import type { RunStarted } from "./run-tokens.ts";

/** The finishes that end a terminal for good; any other (the core stopping, a lost program) keeps its record. */
const FINAL: ReadonlySet<string> = new Set(["exited", "killed"]);

export const endsForGood = (reason: string | null | undefined): boolean => FINAL.has(reason ?? "");

export interface WatchedTerminalsOptions {
  readonly store: ResumeStore;
  readonly uid: number;
  readonly log: (line: string) => void;
  readonly stopped: () => boolean;
  readonly factsOf?: FactsOf;
  /** How often owners are looked for. */
  readonly sweepMs?: number;
  /** For tests: how long an owner may be gone before its record goes (default OWNER_EXIT_GRACE_MS). */
  readonly ownerExitGraceMs?: number;
  /** For tests: a terminal's output is being watched from now on. */
  readonly onWatching?: (address: string) => void;
}

export interface WatchedTerminals {
  /** A client's run started this terminal with a token: it is stored, and its output is watched from `observe` on. */
  track(run: RunStarted): void;
  /** Watches a live terminal's output for reports, unless it is watched already or not stored. */
  observe(connection: HcConnection, terminal: Terminal): Promise<void>;
  /** The terminal is over: nothing of it is kept. */
  forget(address: string): void;
  apply(event: HcEvent): void;
  /** The core's connection is gone, and every stream on it with it. */
  lost(): void;
  stop(): void;
}

/** The terminals whose output is read for OSC 7577 reports, and what each report leaves in the store. */
export function watchedTerminals(options: WatchedTerminalsOptions): WatchedTerminals {
  const { store, uid, log } = options;
  const factsOf = options.factsOf ?? processFacts;
  const streams = new Map<string, TerminalStream>();
  /** Terminals whose observe attach is currently in flight, preventing duplicate streams on concurrent observe calls. */
  const attaching = new Set<string>();
  /** Each live terminal's first process, so a report's pid can be placed inside it. */
  const roots = new Map<string, number | undefined>();
  /** Reports are taken one after another per terminal: a later one never overtakes an earlier one. */
  const queues = new Map<string, Promise<unknown>>();
  /** The terminals tracked by this host and not yet looked at. One from an earlier host's file is never among them. */
  const unseen = new Set<string>();
  const owners = sweepOwners({
    store,
    alive: () => roots.keys(),
    factsOf: options.factsOf,
    graceMs: options.ownerExitGraceMs,
    everyMs: options.sweepMs,
    log,
  });

  const forget = (address: string): void => {
    streams.get(address)?.close();
    streams.delete(address);
    roots.delete(address);
    queues.delete(address);
    owners.forget(address);
    unseen.delete(address);
    store.forget(address);
  };

  const observe = async (connection: HcConnection, terminal: Terminal): Promise<void> => {
    const { address } = terminal;
    if (
      options.stopped() ||
      connection.closed ||
      streams.has(address) ||
      attaching.has(address) ||
      store.entry(address) === undefined
    ) {
      return;
    }
    if (unseen.delete(address)) store.opened(address, openedByAgent(terminal));
    attaching.add(address);
    let stream: TerminalStream;
    try {
      stream = await connection.attach({
        terminal: address,
        cols: terminal.cols,
        rows: terminal.rows,
        observe: true,
      });
    } finally {
      attaching.delete(address);
    }
    if (options.stopped() || connection.closed || store.entry(address) === undefined || streams.has(address)) {
      stream.close();
      return;
    }
    roots.set(address, terminal.pid ?? undefined);
    streams.set(address, stream);
    const scanner = new Osc7577Scanner();
    stream.onData((bytes) => {
      for (const body of scanner.feed(bytes)) {
        const deps = { store, factsOf, nowS: () => Math.floor(Date.now() / 1000), uid, log };
        const next = (queues.get(address) ?? Promise.resolve())
          .then(() => takeReport(deps, address, roots.get(address), body))
          .catch((error: unknown) => log(`resume: ${address}: ${String(error)}`));
        const tracked = next.finally(() => {
          if (queues.get(address) === tracked) queues.delete(address);
        });
        queues.set(address, tracked);
      }
    });
    stream.onClose(() => {
      if (streams.get(address) === stream) streams.delete(address);
    });
    options.onWatching?.(address);
  };

  const apply = (event: HcEvent): void => {
    const address = eventAddress(event);
    if (address === undefined || store.entry(address) === undefined) return;
    if (event.type === "removed" || (event.type === "finished" && endsForGood(event.data.reason))) forget(address);
    else if (event.type === "finished") roots.delete(address);
  };

  const track = (run: RunStarted): void => {
    store.track(run.address, run);
    unseen.add(run.address);
  };

  return {
    track,
    observe,
    forget,
    apply,
    lost: () => streams.clear(),
    stop: () => {
      owners.stop();
      for (const stream of streams.values()) stream.close();
      streams.clear();
      queues.clear();
    },
  };
}
