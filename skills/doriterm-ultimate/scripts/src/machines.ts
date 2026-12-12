// The machine registry of the unified dialect (#24, section 5): `dt.machines.list / get / fanout`
// and `add / rename / remove / reconnect`.
import { awaitFirst } from "./dialect/box-names.ts";
import type { FanoutResult } from "./dialect/fanout.ts";
import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail, unknownMachine } from "./errors.ts";
import { compact, list, rawOf, text } from "./json.ts";
import { machineFor, type Machine } from "./machine.ts";
import { LOCAL, type Rpc } from "./rpc.ts";

export type MachineInfo = {
  readonly name: string;
  readonly host: string;
  readonly state: string;
  readonly version: string;
  readonly local: boolean;
  readonly why: string | undefined;
};

export type Selector = "all" | "remote" | readonly string[] | ((machine: MachineInfo) => boolean);

export type FanoutOptions = {
  /** Each machine's callback gets this long; past it, its row is a `timeout` rejection. */
  readonly timeoutSeconds?: number;
};

export type Fanout<T> = FanoutResult<T>;

export type AddOptions = {
  readonly target?: string;
  readonly via?: string;
  readonly name?: string;
  readonly session?: string;
  readonly temporary?: boolean;
};

const parseMachine = (value: unknown): MachineInfo => {
  const raw = rawOf(value);
  return {
    name: text(raw, "name") ?? "",
    host: text(raw, "host") ?? "",
    state: text(raw, "state") ?? "unknown",
    version: text(raw, "version") ?? "",
    local: false,
    why: text(raw, "why"),
  };
};

const picks = (roster: readonly MachineInfo[], selector: Selector): readonly MachineInfo[] => {
  if (selector === "all") return roster;
  if (selector === "remote") return roster.filter((machine) => !machine.local);
  if (typeof selector === "function") return roster.filter(selector);
  return roster.filter((machine) => selector.includes(machine.name));
};

/** Runs `fire` after `ms` unless the returned cancel is called first. */
export type After = (ms: number, fire: () => void) => () => void;

const realAfter: After = (ms, fire) => {
  const timer = setTimeout(fire, ms);
  return () => clearTimeout(timer);
};

/** `work`, or a `timeout` rejection once `seconds` pass first; the work itself is not stopped. */
const within = <T>(
  after: After,
  seconds: number | undefined,
  machine: string,
  work: Promise<T>,
): Promise<T> => {
  if (seconds === undefined) return work;
  let cancel = (): void => undefined;
  const late = new Promise<never>((_, reject) => {
    cancel = after(seconds * 1000, () =>
      reject(
        new DoritermError(
          "timeout",
          `${machine} did not finish within ${seconds} s`,
          "its work may still be running; read its state before repeating it",
        ),
      ),
    );
  });
  return Promise.race([work, late]).finally(cancel);
};

export const machinesApi = (rpc: Rpc, caller?: string, after: After = realAfter) => {
  const listAll = async (): Promise<readonly MachineInfo[]> => {
    const [status, remote] = await Promise.all([rpc("server.status"), rpc("machine.list")]);
    const core = rawOf(status);
    const self: MachineInfo = {
      name: LOCAL,
      host: text(rawOf(core["core"]), "name") ?? LOCAL,
      state: "connected",
      version: text(core, "version") ?? "",
      local: true,
      why: undefined,
    };
    return [self, ...list(rawOf(remote), "machines").map(parseMachine)];
  };
  return {
    list: listAll,
    get: (name: string): Promise<Machine> =>
      awaitFirst(
        (async () => {
          const known = (await listAll()).map((machine) => machine.name);
          if (!known.includes(name)) throw unknownMachine(name, known);
          return machineFor(rpc, name, caller);
        })(),
        fail,
      ),
    fanout: async <T>(
      selector: Selector,
      work: (machine: Machine) => Promise<T>,
      options?: FanoutOptions,
    ): Promise<Fanout<T>> => {
      checkOptions(fail, "machines.fanout", options, ["timeoutSeconds"]);
      const seconds = options?.timeoutSeconds;
      if (seconds !== undefined && !(Number.isFinite(seconds) && seconds > 0)) {
        throw fail(
          "usage",
          "bad_options",
          `timeoutSeconds must be above 0 (got ${seconds})`,
          "pass a number of seconds above 0, or leave it out for no limit",
        );
      }
      const roster = await listAll();
      const picked = picks(roster, selector);
      const known = new Set(roster.map((machine) => machine.name));
      const unknown = Array.isArray(selector) ? selector.filter((name) => !known.has(name)) : [];
      const ready = picked.filter((machine) => machine.state === "connected");
      const settled = await Promise.allSettled(
        ready.map(async (machine) =>
          within(after, seconds, machine.name, work(machineFor(rpc, machine.name, caller))),
        ),
      );
      const outcomes = settled.map((result, index) => ({
        machine: ready[index]?.name ?? "",
        result,
      }));
      return {
        fulfilled: outcomes.flatMap(({ machine, result }) =>
          result.status === "fulfilled" ? [{ machine, value: result.value }] : [],
        ),
        rejected: [
          ...outcomes.flatMap(({ machine, result }) =>
            result.status === "rejected" ? [{ machine, error: result.reason }] : [],
          ),
          ...unknown.map((machine) => ({ machine, error: unknownMachine(machine) })),
        ],
        skipped: picked
          .filter((machine) => machine.state !== "connected")
          .map((machine) => ({ machine: machine.name, reason: machine.state })),
      };
    },
    add: async (options: AddOptions) => {
      checkOptions(fail, "machines.add", options, [
        "target",
        "via",
        "name",
        "session",
        "temporary",
      ]);
      return parseMachine(await rpc("machine.add", compact(options)));
    },
    rename: async (machine: string, newName: string) =>
      parseMachine(await rpc("machine.rename", { machine, new_name: newName })),
    remove: async (machine: string) => {
      await rpc("machine.rm", { machine });
    },
    reconnect: async (machine: string) => parseMachine(await rpc("machine.connect", { machine })),
  };
};

export type Machines = ReturnType<typeof machinesApi>;
