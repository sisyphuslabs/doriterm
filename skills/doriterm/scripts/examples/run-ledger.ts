// A run's ledger as one JSON-lines file in its run folder. It records each launch, checks
// each entry against hc, and closes an entry only with a receipt read back from the machine.
// Rows are only appended, so the file is the run's history as well as its state.
import { appendFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { checkTerminalName, type Doriterm, type Terminal } from "../sdk.ts";

export type Launch = {
  readonly address: string;
  readonly name: string;
  /** The program's pid from the launch (`term.get().pid`); a different pid later is another occupant. */
  readonly pid?: number;
  readonly task: string;
  readonly attempt: number;
  /** What it may change: files, a branch, a PR, a post. */
  readonly writes: readonly string[];
  readonly result: string;
  /** Folders on this machine, and the addresses of the jobs, that the run made for it. */
  readonly dirs: readonly string[];
  readonly jobs: readonly string[];
};

export type Receipt = {
  readonly terminal: "closed" | "gone" | "kept: another occupant";
  readonly dirs: Readonly<Record<string, "gone" | "still there">>;
  readonly jobs: Readonly<Record<string, "closed" | "gone">>;
};

export type Reconciled = {
  readonly launch: Launch;
  readonly state: "live" | "finished" | "gone" | "replaced";
};

type Row =
  | { readonly kind: "open"; readonly at: number; readonly launch: Launch }
  | {
      readonly kind: "closed";
      readonly at: number;
      readonly address: string;
      readonly receipt: Receipt;
    };

const replaced = (launch: Launch, terminal: Terminal): boolean =>
  terminal.name !== launch.name || (launch.pid !== undefined && terminal.pid !== launch.pid);

export const runLedger = (file: string, now: () => number = Date.now) => {
  const rows = (): readonly Row[] =>
    existsSync(file)
      ? readFileSync(file, "utf8")
          .split("\n")
          .filter((line) => line !== "")
          .map((line): Row => JSON.parse(line))
      : [];
  const append = (row: Row): void =>
    appendFileSync(file, `${JSON.stringify(row)}\n`, { mode: 0o600 });
  const open = (): readonly Launch[] => {
    // A closed row ends the launches before it; hc may give the address to a later one.
    return rows().reduce<readonly Launch[]>(
      (left, row) =>
        row.kind === "open"
          ? [...left, row.launch]
          : left.filter((launch) => launch.address !== row.address),
      [],
    );
  };
  const stateOf = (launch: Launch, live: readonly Terminal[]): Reconciled["state"] => {
    const terminal = live.find((each) => each.address === launch.address);
    if (terminal === undefined) return "gone";
    if (replaced(launch, terminal)) return "replaced";
    return terminal.state === "live" ? "live" : "finished";
  };
  return {
    /** Record a launch from its response, even one whose agent then fails to start. */
    record: (launch: Launch): void => {
      checkTerminalName(launch.name);
      append({ kind: "open", at: now(), launch });
    },
    open,
    /** Each open entry against hc now: an entry whose terminal holds another occupant is `replaced`. */
    reconcile: async (dt: Doriterm): Promise<readonly Reconciled[]> => {
      const live = await dt.terminals.list({ all: true });
      return open().map((launch) => ({ launch, state: stateOf(launch, live) }));
    },
    /** Close one entry: its terminal (only while it holds the recorded occupant), jobs, folders. */
    close: async (dt: Doriterm, address: string): Promise<Receipt> => {
      const launch = open().find((each) => each.address === address);
      if (launch === undefined) throw new Error(`${address} is not an open entry of ${file}`);
      const listed = await dt.terminals.list({ all: true });
      const state = stateOf(launch, listed);
      if (state === "live" || state === "finished") await dt.terminal(address).close();
      const jobs: Record<string, "closed" | "gone"> = {};
      for (const job of launch.jobs) {
        const there = listed.some((row) => row.address === job);
        if (there) await dt.terminal(job).close();
        jobs[job] = there ? "closed" : "gone";
      }
      const dirs: Record<string, "gone" | "still there"> = {};
      for (const dir of launch.dirs) {
        rmSync(dir, { recursive: true, force: true });
        dirs[dir] = existsSync(dir) ? "still there" : "gone";
      }
      const terminal =
        state === "replaced" ? "kept: another occupant" : state === "gone" ? "gone" : "closed";
      const receipt: Receipt = { terminal, dirs, jobs };
      append({ kind: "closed", at: now(), address, receipt });
      return receipt;
    },
  };
};
