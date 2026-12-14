import { existsSync, statfsSync } from "node:fs";
import {
  arch,
  cpus,
  freemem,
  loadavg,
  networkInterfaces,
  platform,
  release,
  totalmem,
} from "node:os";
import type { Hc } from "../src/hc/client.ts";

// bunshin's DoctorReport (packages/protocol/src/doctor.ts) as its node agent fills it
// (packages/machine-sdk/src/handlers-doctor.ts collectDoctorReport): the same fields from the same
// node:os calls. bunshin's `key-storage` permission names its identity module, which hc has none of;
// the core this worker reaches stands in its place.

export const DOCTOR_OP = "doctor.report";

export type DoctorPermission = {
  readonly name: string;
  readonly granted: boolean;
  readonly details?: string;
};

export type HcReach =
  | { readonly status: "reachable"; readonly version: string; readonly uptimeMs: number }
  | { readonly status: "unreachable"; readonly details: string };

export type HostReport = {
  readonly status: "ok" | "warn";
  readonly os: string;
  readonly arch: string;
  readonly kernel: string;
  readonly shell: string;
  readonly gitBash?: string;
  readonly sandboxAvailable: false;
  readonly cpu: { readonly cores: number; readonly model: string };
  readonly memTotal: number;
  readonly memFree: number;
  readonly load: readonly [number, number, number];
  readonly disk: readonly {
    readonly mount: string;
    readonly total: number;
    readonly free: number;
  }[];
  readonly netIfaces: readonly { readonly name: string; readonly addresses: readonly string[] }[];
  readonly permissions: readonly DoctorPermission[];
  readonly network: { readonly transferPairs: readonly never[] };
};

const bytesFor = (blocks: number, blockSize: number): number => {
  const bytes = blocks * blockSize;
  return Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : 0;
};

const diskReport = (): HostReport["disk"] => {
  try {
    const filesystem = statfsSync("/");
    return [
      {
        mount: "/",
        total: bytesFor(filesystem.blocks, filesystem.bsize),
        free: bytesFor(filesystem.bavail, filesystem.bsize),
      },
    ];
  } catch (error) {
    if (error instanceof Error) return [];
    throw error;
  }
};

const GIT_BASH = [
  "C:\\Program Files\\Git\\bin\\bash.exe",
  "C:\\Program Files (x86)\\Git\\bin\\bash.exe",
];

const gitBash = (): { readonly gitBash?: string } => {
  if (process.platform !== "win32") return {};
  const found = GIT_BASH.find((candidate) => existsSync(candidate));
  return found === undefined ? {} : { gitBash: found };
};

const loadOf = (): HostReport["load"] => {
  const [one = 0, five = 0, fifteen = 0] = loadavg();
  return [one, five, fifteen];
};

/** Asks the core the worker uses how it is; a core that does not answer is reported, not thrown. */
export const reachHc = async (hc: Hc): Promise<HcReach> => {
  try {
    const status = await hc.server.status({});
    return { status: "reachable", version: status.version, uptimeMs: status.uptime_ms };
  } catch (error) {
    return {
      status: "unreachable",
      details: error instanceof Error ? error.message : String(error),
    };
  }
};

export const hostReport = (
  env: Readonly<Record<string, string | undefined>>,
  hc: HcReach,
): HostReport => {
  const kernel = release() || "unknown";
  const permissions: readonly DoctorPermission[] = [
    hc.status === "reachable"
      ? { name: "hc-core", granted: true, details: `hc ${hc.version}` }
      : { name: "hc-core", granted: false, details: hc.details },
    kernel === "unknown"
      ? { name: "kernel-probe", granted: false, details: "kernel version is unavailable" }
      : { name: "kernel-probe", granted: true },
  ];
  const cpu = cpus();
  return {
    status: permissions.every(({ granted }) => granted) ? "ok" : "warn",
    os: platform(),
    arch: arch(),
    kernel,
    shell: env["SHELL"] ?? env["ComSpec"] ?? "unknown",
    ...gitBash(),
    sandboxAvailable: false,
    cpu: { cores: cpu.length, model: cpu.at(0)?.model ?? "unknown" },
    memTotal: totalmem(),
    memFree: freemem(),
    load: loadOf(),
    disk: diskReport(),
    netIfaces: Object.entries(networkInterfaces()).flatMap(([name, addresses]) =>
      addresses === undefined ? [] : [{ name, addresses: addresses.map(({ address }) => address) }],
    ),
    permissions,
    network: { transferPairs: [] },
  };
};

/** The machine half of doctor.report: the host and the core; the worker adds its own facts. */
export const machineDoctor = async (
  env: Readonly<Record<string, string | undefined>>,
  hc: Hc,
): Promise<HostReport & { readonly hc: HcReach }> => {
  const reach = await reachHc(hc);
  return { ...hostReport(env, reach), hc: reach };
};
