import { Database } from "bun:sqlite";
import { servedOps } from "../src/bunshin/catalog.ts";
import type { WorkerInfo } from "../src/bunshin/wire.ts";
import { count, rawOf, text } from "../src/json.ts";
import type { Clock } from "./clock.ts";
import { DOCTOR_OP } from "./doctor-host.ts";
import type { Handlers } from "./handlers.ts";
import type { OpState } from "./store.ts";

export type WorkerFacts = {
  readonly info: WorkerInfo;
  readonly clock: Clock;
  readonly stateRoot: string;
  readonly storePath: string;
};

const ledgerCounts = (storePath: string): Readonly<Record<OpState, number>> => {
  const db = new Database(storePath, { readonly: true, strict: true });
  try {
    const rows = db.query("SELECT state, COUNT(*) AS n FROM ops GROUP BY state").all().map(rawOf);
    const of = (state: OpState): number =>
      count(rows.find((row) => text(row, "state") === state) ?? {}, "n") ?? 0;
    return {
      running: of("running"),
      done: of("done"),
      failed: of("failed"),
      indeterminate: of("indeterminate"),
    };
  } finally {
    db.close();
  }
};

/**
 * doctor.report as bunshin's node agent answers it, with `capabilities` the ops this executor serves
 * (bunshin lists its whole invoke registry) and an `executor` block bunshin has no field for. The
 * machine half (host facts and the local core) is the handler the table already holds.
 */
export const withDoctor = (handlers: Handlers, facts: WorkerFacts): Handlers => {
  const machine = handlers.get(DOCTOR_OP);
  if (machine === undefined) return handlers;
  const { info, clock } = facts;
  const report = async (args: unknown): Promise<unknown> => {
    const { hc, ...host } = rawOf(await machine(args));
    return {
      ...host,
      capabilities: servedOps(true),
      executor: {
        tree: info.tree,
        wire: info.wire,
        pid: info.pid,
        machineId: info.machineId,
        startedAtMs: info.startedAtMs,
        uptimeMs: Math.max(clock.now() - info.startedAtMs, 0),
        bun: Bun.version,
        state: facts.stateRoot,
        hc,
        ledger: ledgerCounts(facts.storePath),
      },
    };
  };
  return new Map([...handlers, [DOCTOR_OP, report]]);
};
