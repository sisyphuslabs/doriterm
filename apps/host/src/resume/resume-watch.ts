/**
 * OSC 7577 on the host. For each terminal a client started here with a token, the host watches its output (an observe
 * attach: it never types or resizes) for reports, keeps what they say, and once the core has lost that terminal (a core
 * restart or a reboot) brings the record's program back. Watches over one `hc connect` of its own, opened again when
 * the core restarts, as the end sweeper does.
 */
import { join } from "node:path";
import type { HcConnection } from "@doriface/client";
import { type HcTarget, type KillableLink, openOnCore, spawnHcLink } from "../mesh/hc-machines.ts";
import { ResumeStore } from "./records.ts";
import { relaunch } from "./relaunch.ts";
import type { RunStarted } from "./run-tokens.ts";
import { endsForGood, type WatchedTerminalsOptions, watchedTerminals } from "./watched-terminals.ts";

/** A line that closes this soon after it answered for a client had a core that was ending: the watch looks again. */
const LAST_ANSWER_MS = 2_000;

export interface ResumeWatchOptions extends Omit<WatchedTerminalsOptions, "store" | "uid" | "stopped"> {
  readonly core: HcTarget;
  readonly stateDir: string;
  /** This host's own program, which runs `resume-exec`. */
  readonly program: string;
  readonly link?: (core: HcTarget) => KillableLink;
  /** The user's shell, for a record that was its terminal's first process; `$SHELL` unless given. */
  readonly shell?: string | undefined;
}

export interface ResumeWatch {
  /** Watches the core unless a watch is open already; a closed one (the core restarted) is opened again. */
  ensure(): Promise<void>;
  /** A client's run started a terminal with a token. */
  started(run: RunStarted): void;
  stop(): Promise<void>;
  kill(): readonly number[];
}

export function resumeWatch(options: ResumeWatchOptions): ResumeWatch {
  const { core, log } = options;
  const uid = process.getuid?.() ?? -1;
  const store = ResumeStore.open(join(options.stateDir, "resume"));
  let open: HcConnection | undefined;
  /** The connection of a watch still opening, from the moment it sorts the stored terminals (see `restore`). */
  let restoring: HcConnection | undefined;
  let watching: Promise<HcConnection | undefined> | undefined;
  let child: KillableLink | undefined;
  let childOpen = false;
  /** Settles once the latest `hc connect` child has exited, so `stop` leaves no child behind. */
  let exited: Promise<void> = Promise.resolve();
  let stopped = false;
  // A hello the core never answers would hold `stop` for the handshake deadline; stopping ends it instead.
  const stopping = new AbortController();
  const terminals = watchedTerminals({ ...options, store, uid, stopped: () => stopped });

  const relaunchDeps = (connection: HcConnection) => ({
    connection,
    store,
    launchDir: join(options.stateDir, "resume", "launch"),
    program: options.program,
    shell: options.shell ?? process.env["SHELL"],
    uid,
    log,
    watch: (run: RunStarted) => watchRun(connection, run),
  });

  /** Sorts every stored terminal against the core: watch the live ones, relaunch the lost ones, drop the ended ones. */
  const restore = async (connection: HcConnection): Promise<void> => {
    // The stored terminals are read before the core is asked for its own: one started from here on may be missing from
    // that list without being lost, so `started` watches it over this connection instead (#5008).
    const stored = store.addresses();
    restoring = connection;
    const listed = new Map(
      (await connection.call("terminal.list", { all: true })).terminals.map((each) => [each.address, each]),
    );
    await Promise.all(
      stored.map(async (address) => {
        const terminal = listed.get(address);
        if (terminal?.state === "live") return terminals.observe(connection, terminal);
        if (terminal !== undefined && endsForGood(terminal.reason)) return terminals.forget(address);
        if (store.entry(address)?.record === undefined) return terminals.forget(address);
        return relaunch(relaunchDeps(connection), address, terminal);
      }),
    );
  };

  const watch = async (): Promise<HcConnection> => {
    const next = (options.link ?? spawnHcLink)(core);
    const closed = Promise.withResolvers<void>();
    next.onClose(() => {
      if (child === next) childOpen = false;
      closed.resolve();
    });
    // Once every listener has heard of the close, so the connection counts as closed.
    void closed.promise.then(() => {
      if (child !== next || performance.now() - answeredAt >= LAST_ANSWER_MS) return undefined;
      // One answer is good for one new line: a core that comes up and falls again is not dialed over and over.
      answeredAt = Number.NEGATIVE_INFINITY;
      return reopen();
    });
    child = next;
    childOpen = true;
    exited = closed.promise;
    let connection: HcConnection;
    try {
      connection = await openOnCore(next, core, { signal: stopping.signal });
    } catch (error) {
      next.close();
      throw error;
    }
    try {
      const feed = await connection.subscribe();
      feed.onEvent(terminals.apply);
      await restore(connection);
    } catch (error) {
      connection.close();
      throw error;
    }
    return connection;
  };

  /** A check that the open watch still reaches its core, while one is under way. */
  let checking: Promise<void> | undefined;
  /** When the open watch last answered such a check. */
  let answeredAt = Number.NEGATIVE_INFINITY;

  /**
   * A client that connects just after the core went away can come before this watch has seen its own connection close:
   * an open watch must answer one round trip to count, else it is closed and opened again, which resumes what was lost.
   * A core answers until its very end, so one whose line closes soon after its answer is looked for again too (#2996).
   */
  const ensure = (): Promise<void> => {
    if (stopped) return Promise.resolve();
    const current = open;
    if (watching === undefined || current === undefined || current.closed) return reopen();
    checking ??= current
      .call("server.status")
      .then(
        () => void (answeredAt = performance.now()),
        () => {
          current.close();
          return reopen();
        },
      )
      .finally(() => (checking = undefined));
    return checking;
  };

  const reopen = (): Promise<void> => {
    if (stopped) return Promise.resolve();
    if (watching === undefined || open?.closed === true) {
      open = undefined;
      terminals.lost();
      const attempt: Promise<HcConnection | undefined> = watch().then(
        (connection) => {
          open = connection;
          restoring = undefined;
          return connection;
        },
        (error: unknown) => {
          restoring = undefined;
          if (!stopped) log(`resume: not watching the core: ${String(error)}`);
          if (watching === attempt) watching = undefined;
          return undefined;
        },
      );
      watching = attempt;
    }
    return watching.then(() => undefined);
  };

  /** Tracks a terminal started with a token and settles once its output is watched. */
  const watchRun = async (connection: HcConnection, run: RunStarted): Promise<void> => {
    terminals.track(run);
    await terminals.observe(connection, await connection.call("terminal.get", { terminal: run.address }));
  };

  const started = (run: RunStarted): void => {
    const connection = restoring ?? open;
    if (connection === undefined || connection.closed) {
      terminals.track(run);
      return void ensure();
    }
    watchRun(connection, run).catch((error: unknown) => log(`resume: watching ${run.address}: ${String(error)}`));
  };

  return {
    ensure,
    started,
    stop: async () => {
      stopped = true;
      stopping.abort(new Error("the host is stopping"));
      terminals.stop();
      (await watching)?.close();
      await exited;
    },
    kill: () => {
      if (child?.kill === undefined || child.pid === undefined || !childOpen) return [];
      child.kill("SIGKILL");
      return [child.pid];
    },
  };
}
