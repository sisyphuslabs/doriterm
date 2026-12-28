import { warn } from "./warn.ts";
import { servedOps } from "./catalog.ts";
import type { Hc } from "../hc/client.ts";
import { mintCapabilityToken } from "./capability-mint.ts";
import type { CapabilityTokenMintInput } from "./capability-token-mint.ts";
import { durableResults } from "./client-results.ts";
import {
  AmbiguousMachineLookupError,
  fail,
  FanoutOptionsError,
  MachineNotFoundError,
  session,
} from "./errors.ts";
import { endpointTransport, type TransportFactory } from "./endpoint-transport.ts";
import type { SentRequest } from "./executor-invoke.ts";
import { executorFleet, type ExecutorMode } from "./executor.ts";
import {
  checkFanoutOptions,
  FANOUT_OPTIONS,
  runFanout,
  type FanoutContext,
  type FanoutOptions,
  type FanoutResult,
  type FanoutTarget,
} from "./fanout.ts";
import { realSchedule, type Schedule } from "../schedule.ts";
import { awaitFirst, CLIENT_GUESSES } from "../dialect/box-names.ts";
import { checkOptions, defineGuesses } from "../dialect/refusals.ts";
import { fleetEvents } from "./fleet-events.ts";
import { standalone, type StandaloneMachine } from "./machine.ts";
import { policyStore } from "./policy-store.ts";
import type { DevicePolicy } from "./policy.ts";
import { roster, type Seat } from "./roster.ts";
import { toolDescriptors } from "./tools.ts";

export type { FanoutContext, FanoutOptions, FanoutResult, FanoutTarget } from "./fanout.ts";
export type { Schedule } from "../schedule.ts";
export type {
  FleetEvent,
  FleetEventOptions,
  FleetEventSource,
  FleetEventTopic,
} from "./fleet-events.ts";
export type { DurableResultStatus } from "./durable-result.ts";
export type { SentRequest } from "./executor-invoke.ts";
export type { ExecutorMode } from "./executor.ts";
export type { DevicePolicy } from "./policy.ts";
export type {
  CapabilityTokenMintInput,
  CapabilityTokenMintResult,
} from "./capability-token-mint.ts";

export type MachineFindQuery = {
  readonly tag?: string;
  readonly os?: string;
  readonly arch?: string;
};

const FLEET = "the fleet";
export type BunshinOptions = {
  readonly now?: () => number;
  /** Each `events()` iterator's queue bound (bunshin's is 1000); a full queue marks gap. */
  readonly eventQueueLimit?: number;
  /** The timer behind fanout's `timeoutSeconds`; tests pass one they fire themselves. */
  readonly schedule?: Schedule;
  /** "off" keeps every call on the caller side. */
  readonly executor?: ExecutorMode;
  /** How a request reaches a machine's endpoint; tests pass one that answers in memory. */
  readonly transport?: TransportFactory;
  /** Called as each invoke request is first sent, so a caller can keep its id for resultOf. */
  readonly onRequest?: (sent: SentRequest) => void;
  /** Where an events() failure goes, a process warning by default, and an error onRequest throws. */
  readonly reportError?: (error: unknown) => void;
};

export const bunshinClient = (hc: Hc, given: BunshinOptions = {}) => {
  const now = given.now ?? Date.now;
  const report = given.reportError ?? warn;
  const schedule = given.schedule ?? realSchedule;
  const fleet = roster(hc);
  const { seats, seatFor, remoteOf } = fleet;
  const executor = executorFleet({
    mode: given.executor ?? "auto",
    factory: given.transport ?? endpointTransport({ schedule }),
    now,
    schedule,
    onRequest: given.onRequest,
    report,
  });

  const machineOf = async (seat: Seat): Promise<StandaloneMachine> => {
    const { row, policy } = await fleet.listed(seat);
    const remote = { ...remoteOf(seat), policy: () => Promise.resolve(policy) };
    return standalone(remote, row, now, executor);
  };

  const policyOn = async (machineId: string) =>
    policyStore(hc, (await fleet.seatById(machineId)).on);

  const listAll = (): Promise<readonly StandaloneMachine[]> =>
    session("machines.list", FLEET, async () => Promise.all((await seats()).map(machineOf)));

  const getOne = (idOrAlias: string): Promise<StandaloneMachine> =>
    session("machines.get", idOrAlias, async () => machineOf(await seatFor(idOrAlias)));

  const findOne = async (query: MachineFindQuery): Promise<StandaloneMachine> => {
    checkOptions(fail, "machines.find", query, ["tag", "os", "arch"]);
    return session("machines.find", FLEET, async () => {
      const said = `{${Object.entries(query)
        .map(([key, value]) => `${key}:${value}`)
        .join(",")}}`;
      const hits = (await listAll()).filter(
        (machine) =>
          (query.os === undefined || machine.os === query.os) &&
          (query.arch === undefined || machine.arch === query.arch) &&
          (query.tag === undefined || machine.tags.includes(query.tag)),
      );
      if (hits.length > 1) {
        throw new AmbiguousMachineLookupError(
          said,
          hits.map((hit) => hit.alias),
        );
      }
      const [hit] = hits;
      if (hit === undefined) throw new MachineNotFoundError(said);
      return hit;
    });
  };

  const resolveTargets = async (
    targets: "all" | readonly FanoutTarget[],
    tag: string | undefined,
  ) => {
    if (targets === "all") {
      const all = await listAll();
      return tag === undefined ? all : all.filter((machine) => machine.tags.includes(tag));
    }
    return Promise.all(
      targets.map(async (target) =>
        typeof target === "string" ? machineOf(await seatFor(target)) : target,
      ),
    );
  };

  const fanout = async <T>(
    targets: "all" | readonly FanoutTarget[],
    work: (machine: StandaloneMachine, context: FanoutContext) => Promise<T>,
    options: FanoutOptions = {},
  ): Promise<FanoutResult<T>> => {
    checkOptions(fail, "machines.fanout", options, FANOUT_OPTIONS);
    return session("machines.fanout", FLEET, async () => {
      checkFanoutOptions(options);
      if (targets !== "all" && options.tag !== undefined) {
        throw new FanoutOptionsError(
          `fanout received an explicit target list and a tag ("${options.tag}"); pass targets or a tag, not both`,
          'fanout("all", work, { tag }) takes the tagged machines; else drop tag',
        );
      }
      return runFanout(await resolveTargets(targets, options.tag), work, options, schedule);
    });
  };

  const fleetFeed = fleetEvents({
    roster: fleet,
    executor,
    schedule,
    now,
    report,
    ...(given.eventQueueLimit === undefined ? {} : { queueLimit: given.eventQueueLimit }),
  });

  const results = durableResults(executor, async (machineId) => {
    const seat = (await seats()).find((each) => each.id === machineId);
    return seat === undefined ? undefined : { alias: seat.alias, remote: remoteOf(seat) };
  });
  const close = async (): Promise<void> => {
    fleetFeed.close();
  };

  const client = {
    machines: {
      list: listAll,
      get: (idOrAlias: string) => awaitFirst(getOne(idOrAlias), fail),
      find: (query: MachineFindQuery) => awaitFirst(findOne(query), fail),
      fanout,
    },
    events: fleetFeed.events,
    listTools: async (idOrAlias: string) =>
      toolDescriptors(servedOps(executor.serves((await getOne(idOrAlias)).id))),
    // The policy lives on the device, in a document its own hc core keeps.
    setPolicy: async (machineId: string, policy: DevicePolicy): Promise<DevicePolicy> =>
      (await policyOn(machineId)).set(policy),
    getPolicy: async (machineId: string): Promise<DevicePolicy> =>
      (await policyOn(machineId)).get(),
    ...results,
    mintCapabilityToken: (input: CapabilityTokenMintInput) =>
      mintCapabilityToken(
        executor,
        async (machineId) => {
          const seat = await fleet.seatById(machineId);
          return { id: seat.id, alias: seat.alias, remote: remoteOf(seat) };
        },
        input,
      ),
    close,
    [Symbol.asyncDispose]: close,
  };
  return defineGuesses(client, "bunshin", CLIENT_GUESSES, fail);
};

export type BunshinClient = ReturnType<typeof bunshinClient>;
