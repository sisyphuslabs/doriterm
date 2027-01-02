// The machine registry of the unified dialect (#24, section 5): `dt.machines.list / get / fanout`
// and `add / rename / remove / reconnect`.
import { awaitFirst } from "./dialect/box-names.ts";
import type { FanoutResult } from "./dialect/fanout.ts";
import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail, unknownMachine } from "./errors.ts";
import type { HostStats } from "./host-stats.ts";
import { roomCheck, type MachineProposal, type ProposeOptions } from "./host-room.ts";
import { compact, list, rawOf, text } from "./json.ts";
import { machineFor, type Machine } from "./machine.ts";
import { LOCAL, type Rpc } from "./rpc.ts";
import { realSchedule, type Schedule } from "./schedule.ts";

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

/** `work`, or a `timeout` rejection once `seconds` pass first; the work itself is not stopped. */
const within = <T>(
  after: Schedule,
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

const freeShare = (stats: HostStats): number =>
  stats.memory.totalBytes > 0 ? stats.memory.availableBytes / stats.memory.totalBytes : -1;

const readError = (error: unknown): string =>
  error instanceof Error ? error.message : "stats could not be read";

export const machinesApi = (rpc: Rpc, caller?: string, after: Schedule = realSchedule) => {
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
  const fanout = async <T>(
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
    fanout,
    propose: async (options?: ProposeOptions): Promise<MachineProposal> => {
      checkOptions(fail, "machines.propose", options, ["on"]);
      const name = options?.on ?? LOCAL;
      if (typeof name !== "string" || name.trim() === "")
        throw fail(
          "usage",
          "bad_options",
          "machines.propose: on must be a machine name",
          'pass { on: "build" }, or leave it out for this machine',
        );
      const target = await fanout([name], (machine) => machine.stats());
      const skipped = target.skipped[0];
      if (skipped !== undefined)
        return { on: name, verdict: "unknown", reasons: [`not connected (${skipped.reason})`] };
      const rejected = target.rejected[0];
      if (rejected !== undefined) {
        if (rejected.error instanceof DoritermError && rejected.error.code === "machine_unknown")
          throw rejected.error;
        return { on: name, verdict: "unknown", reasons: [readError(rejected.error)] };
      }
      const stats = target.fulfilled[0]?.value;
      if (stats === undefined)
        return { on: name, verdict: "unknown", reasons: ["stats could not be read"] };
      const here = roomCheck(name, stats);
      if (!here.full && here.unread.length === 0) return { on: name, verdict: "room", reasons: [] };
      if (!here.full) return { on: name, verdict: "unknown", reasons: here.unread };
      const others = await fanout(
        (machine) => machine.name !== name,
        (machine) => machine.stats(),
      );
      const best = others.fulfilled
        .map(({ machine, value }) => ({ check: roomCheck(machine, value), value }))
        .filter(({ check }) => !check.full && check.unread.length === 0)
        .sort((a, b) => freeShare(b.value) - freeShare(a.value))[0];
      return {
        on: name,
        verdict: "full",
        reasons: here.reasons,
        ...(best === undefined ? {} : { proposal: best.check.numbers }),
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
