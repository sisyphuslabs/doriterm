// A core whose terminals a test moves by hand, its event stream, and a clock that fires when told.
import { coreError } from "../../src/errors.ts";
import type { Raw } from "../../src/json.ts";
import type { Rpc } from "../../src/rpc.ts";
import type { Schedule } from "../../src/schedule.ts";
import { scriptedEvents } from "./scripted-events.ts";

export const LEAD = "t1";

/** A child's row as hc lists it, at work in its first turn unless told otherwise. */
export const child = (address: string, over: Raw = {}): Raw => ({
  address,
  parent: LEAD,
  state: "live",
  status: { state: "working" },
  status_ms: 10,
  turn: 0,
  pid: 100,
  ...over,
});

type Setup = {
  readonly rows?: readonly Raw[];
  /** Machines whose terminals the core cannot reach. */
  readonly away?: readonly string[];
  readonly answers?: Readonly<Record<string, (params: Raw) => unknown>>;
};

export const childRig = ({ rows = [], away = [], answers = {} }: Setup = {}) => {
  let shown = new Map(rows.map((row) => [String(row["address"]), row]));
  const down = new Set(away);
  const calls: { method: string; params: Raw }[] = [];
  const looks: { method: string; seen: () => void }[] = [];
  const feed = scriptedEvents();
  const timers: { ms: number; fire: () => void }[] = [];
  const schedule: Schedule = (ms, fire) => {
    const timer = { ms, fire };
    timers.push(timer);
    return () => void timers.splice(timers.indexOf(timer), 1);
  };
  const isAway = (address: string): boolean => down.has(address.split("/").at(0) ?? "");
  const rpc: Rpc = async (method, params = {}, signal) => {
    calls.push({ method, params });
    for (const look of looks.filter((each) => each.method === method)) {
      looks.splice(looks.indexOf(look), 1);
      look.seen();
    }
    const given = answers[method];
    if (given !== undefined) return given(params);
    if (method === "terminal.list") {
      const terminals = [...shown.values()].filter((row) => !isAway(String(row["address"])));
      return { terminals, machines: [] };
    }
    if (method === "terminal.get") {
      const address = String(params["terminal"]);
      if (isAway(address)) throw coreError("unavailable", `${address}: not connected`);
      const row = shown.get(address);
      if (row === undefined) throw coreError("not_found", `no terminal ${address}`);
      return row;
    }
    // A wait on the caller's own terminal: nobody writes to it until a test's answer says so.
    if (method === "terminal.wait") {
      return new Promise((_, reject) => {
        signal?.addEventListener("abort", () => reject(new Error("hung up")), { once: true });
      });
    }
    throw coreError("hc_error", `the rig has no ${method}`);
  };
  const looked = (method: string): Promise<void> =>
    new Promise((resolve) => looks.push({ method, seen: resolve }));
  return {
    rpc,
    calls,
    events: feed.events,
    schedule,
    live: feed.live,
    timers: () => timers.length,
    /** The next call of `method` has been made; what a test then sets, that call did not show. */
    looked,
    nextRead: (): Promise<void> => looked("terminal.list"),
    set: (...changed: readonly Raw[]): void => {
      shown = new Map([
        ...shown,
        ...changed.map((row): [string, Raw] => [String(row["address"]), row]),
      ]);
    },
    drop: (address: string): void => void shown.delete(address),
    reach: (machine: string): void => void down.delete(machine),
    event: (terminal: string, type: string, data: Raw = {}): void =>
      feed.push({ kind: "event", value: { terminal, type, data } }),
    /** The core ends the event stream. */
    end: (): void => void feed.close(),
    timeOut: (): void => timers.splice(0).forEach(({ fire }) => fire()),
  };
};
