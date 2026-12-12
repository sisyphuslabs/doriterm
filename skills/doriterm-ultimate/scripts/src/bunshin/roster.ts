import type { Hc } from "../hc/client.ts";
import { AmbiguousMachineLookupError, MachineNotFoundError } from "./errors.ts";
import { CAPABILITIES } from "./invoke.ts";
import type { MachineRow } from "./machine-row.ts";
import { rowWithPolicy } from "./policy-apply.ts";
import { policyStore } from "./policy-store.ts";
import type { DevicePolicy } from "./policy.ts";
import { run, type Remote } from "./remote.ts";

export type Seat = {
  readonly id: string;
  readonly alias: string;
  readonly on: string | undefined;
  readonly online: boolean;
  readonly version: string;
  readonly via: boolean;
};

/** A machine as bunshin lists it, with the device policy that shaped its row. */
export type Listed = { readonly row: MachineRow; readonly policy: DevicePolicy };

const OS: Readonly<Record<string, string>> = { Darwin: "darwin", Linux: "linux" };
const ARCH: Readonly<Record<string, string>> = {
  x86_64: "x64",
  amd64: "x64",
  aarch64: "arm64",
  arm64: "arm64",
};
const PROBE =
  "uname -s; uname -m; nproc 2>/dev/null || sysctl -n hw.ncpu; cut -d' ' -f1 /proc/loadavg 2>/dev/null || sysctl -n vm.loadavg | cut -d' ' -f2";

const connectionOf = (seat: Seat): MachineRow["connection"] => {
  if (!seat.online) return "none";
  if (seat.on === undefined) return "direct";
  return seat.via ? "relay" : "ssh";
};

/** The machines the local hc core knows, as seats, and each seat's row. */
export const roster = (hc: Hc) => {
  const remoteOf = (seat: Seat): Remote => ({ hc, on: seat.on, alias: seat.alias });

  const seats = async (): Promise<readonly Seat[]> => {
    const [status, listed] = await Promise.all([hc.server.status(), hc.machine.list()]);
    return [
      {
        id: status.core.id,
        alias: status.core.name,
        on: undefined,
        online: true,
        version: status.version,
        via: false,
      },
      ...listed.machines.map((machine) => ({
        id: machine.id,
        alias: machine.name,
        on: machine.name,
        online: machine.state === "connected",
        version: machine.version,
        via: machine.via === true,
      })),
    ];
  };

  // Best effort, like the probe: a machine whose policy cannot be read is listed without one.
  // getPolicy reports the failure itself.
  const policyOf = (seat: Seat): Promise<DevicePolicy> =>
    seat.online
      ? policyStore(hc, seat.on)
          .get()
          .catch((): DevicePolicy => ({}))
      : Promise.resolve({});

  const listed = async (seat: Seat): Promise<Listed> => {
    // Best effort: the probe only fills in os, arch and load. A machine hc lists as connected is
    // reachable whatever its shell answered, so a failed probe leaves those unknown, not offline.
    const [probed, policy] = await Promise.all([
      seat.online
        ? run(remoteOf(seat), PROBE, { timeoutSeconds: 20 }).catch(() => undefined)
        : undefined,
      policyOf(seat),
    ]);
    const { online } = seat;
    const facts = probed?.code === 0 ? probed.stdout.trim().split("\n") : [];
    const [os = "", arch = "", cores = "", load = ""] = facts;
    const host = facts.length >= 4 ? { host: { load1: Number(load), cores: Number(cores) } } : {};
    const row: MachineRow = {
      id: seat.id,
      kind: "enrolled",
      alias: seat.alias,
      os: OS[os] ?? "unknown",
      arch: ARCH[arch] ?? "unknown",
      tags: [],
      state: online ? "online" : "offline",
      connection: connectionOf(seat),
      transport: "hc",
      routes: [
        { kind: "direct", machineId: seat.id, online, capabilities: online ? CAPABILITIES : [] },
      ],
      protocolFeatures: online ? ["herdr-bunshin:v1"] : [],
      build: { version: seat.version },
      ...host,
      hcName: seat.on ?? "local",
    };
    return { row: rowWithPolicy(row, policy), policy };
  };

  const one = (hits: readonly Seat[], lookup: string): Seat | undefined => {
    if (hits.length > 1) {
      throw new AmbiguousMachineLookupError(
        lookup,
        hits.map((hit) => hit.alias),
      );
    }
    return hits[0];
  };

  const seatFor = async (idOrAlias: string): Promise<Seat> => {
    const all = await seats();
    const wanted = idOrAlias.toLowerCase();
    const named = one(
      all.filter(
        (seat) =>
          seat.id === idOrAlias ||
          seat.alias.toLowerCase() === wanted ||
          (seat.on === undefined && wanted === "local"),
      ),
      idOrAlias,
    );
    if (named !== undefined) return named;
    // A policy can give a machine another alias: only a name hc does not know is looked up there.
    const policies = await Promise.all(
      all.map(async (seat) => ({ seat, policy: await policyOf(seat) })),
    );
    const renamed = one(
      policies
        .filter((each) => each.policy.alias?.toLowerCase() === wanted)
        .map((each) => each.seat),
      idOrAlias,
    );
    if (renamed === undefined) throw new MachineNotFoundError(idOrAlias);
    return renamed;
  };

  const seatById = async (machineId: string): Promise<Seat> => {
    const seat = (await seats()).find((each) => each.id === machineId);
    if (seat === undefined) throw new MachineNotFoundError(machineId);
    return seat;
  };

  return { remoteOf, seats, listed, seatFor, seatById };
};

export type Roster = ReturnType<typeof roster>;
