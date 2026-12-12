import { CapabilityUnavailableError, direct } from "./errors.ts";
import { CAPABILITIES, type Capability } from "./invoke.ts";
import type { OpEffect } from "./wire.ts";

// bunshin's operation registry (packages/protocol/src/op-registry.ts at ef8b2205): every name it
// knows, what the op does to the machine, who may call it, and what it disrupts. `fs.edit` is
// herdr-bunshin's own addition.
export type OpExposure = "invoke" | "agent-to-hub" | "hub-http" | "control";
export type OpDisruption = "none" | "jobs" | "agent" | "host";

export type CatalogEntry = {
  readonly op: string;
  readonly effect: OpEffect;
  readonly exposure: OpExposure;
  readonly disruption: OpDisruption;
};

export const NATIVE_OPS: readonly CatalogEntry[] = [
  { op: "echo", effect: "read", exposure: "invoke", disruption: "none" },
  { op: "shell", effect: "mutate", exposure: "invoke", disruption: "none" },
  { op: "exec.command", effect: "mutate", exposure: "invoke", disruption: "none" },
  { op: "exec_command", effect: "mutate", exposure: "invoke", disruption: "none" },
  { op: "write_stdin", effect: "mutate", exposure: "invoke", disruption: "none" },
  { op: "wait_for_command", effect: "read", exposure: "invoke", disruption: "none" },
  { op: "kill_terminal", effect: "mutate", exposure: "invoke", disruption: "none" },
  { op: "fs.read", effect: "read", exposure: "invoke", disruption: "none" },
  { op: "fs.write", effect: "mutate", exposure: "invoke", disruption: "none" },
  { op: "fs.stat", effect: "read", exposure: "invoke", disruption: "none" },
  { op: "fs.list", effect: "read", exposure: "invoke", disruption: "none" },
  { op: "fs.glob", effect: "read", exposure: "invoke", disruption: "none" },
  { op: "fs.grep", effect: "read", exposure: "invoke", disruption: "none" },
  { op: "doctor.report", effect: "read", exposure: "invoke", disruption: "none" },
  { op: "service.restart", effect: "mutate", exposure: "invoke", disruption: "none" },
  { op: "release", effect: "mutate", exposure: "invoke", disruption: "none" },
  { op: "capability.manifest", effect: "read", exposure: "agent-to-hub", disruption: "none" },
  { op: "agent.restart", effect: "mutate", exposure: "invoke", disruption: "agent" },
  { op: "process.info", effect: "read", exposure: "invoke", disruption: "none" },
  { op: "mesh.message", effect: "mutate", exposure: "invoke", disruption: "none" },
  { op: "bridge.list", effect: "read", exposure: "invoke", disruption: "none" },
  { op: "bridge.probe", effect: "read", exposure: "invoke", disruption: "none" },
  { op: "bridge.invoke", effect: "mutate", exposure: "invoke", disruption: "none" },
  { op: "artifact.put", effect: "mutate", exposure: "hub-http", disruption: "none" },
  { op: "artifact.get", effect: "read", exposure: "hub-http", disruption: "none" },
  { op: "artifact.transfer.ticket", effect: "mutate", exposure: "hub-http", disruption: "none" },
  { op: "artifact.transfer.serve", effect: "mutate", exposure: "invoke", disruption: "none" },
];

export const EXTENSION_OPS: readonly CatalogEntry[] = [
  { op: "fs.edit", effect: "mutate", exposure: "invoke", disruption: "none" },
];

const BY_NAME = new Map([...NATIVE_OPS, ...EXTENSION_OPS].map((entry) => [entry.op, entry]));

export const catalogEntry = (op: string): CatalogEntry | undefined => BY_NAME.get(op);

/** bunshin treats a name its registry lacks as a mutation (`OP_EFFECTS[capability] ?? "mutate"`). */
export const effectOf = (op: string): OpEffect => BY_NAME.get(op)?.effect ?? "mutate";

/** The ops only an executor answers; a machine without Bun has none. */
export const EXECUTOR_OPS = ["agent.restart", "doctor.report"] as const;
export type ExecutorOp = (typeof EXECUTOR_OPS)[number];

/**
 * What invoke serves, lists and hands out as a tool on one machine: the shared op functions (invoke.ts
 * CAPABILITIES) everywhere, and the executor's own ops where an executor runs. An op becomes served
 * by joining one of the two lists.
 */
export const servedOps = (onExecutor: boolean): readonly ServedOp[] =>
  onExecutor ? [...CAPABILITIES, ...EXECUTOR_OPS] : CAPABILITIES;

export type ServedOp = Capability | ExecutorOp;

export const isServedOn = (onExecutor: boolean, name: string): boolean =>
  servedOps(onExecutor).some((op) => op === name);

export const isServedAnywhere = (name: string): boolean => isServedOn(true, name);

const NO_BRIDGE = "hc has no bridge: every machine is reached directly through its own core";

// Why each invoke op bunshin's registry has is not served. A served op is never refused, so an op
// that joins the served lists leaves this table by itself.
const REFUSED = new Map<string, string>([
  [
    "service.restart",
    "hc keeps no named service commands: restartAgent restarts the executor, shell runs a service's own restart",
  ],
  [
    "release",
    "there is no hub release channel: write a release archive with files.write and unpack and switch it with shell",
  ],
  ["bridge.list", NO_BRIDGE],
  ["bridge.probe", NO_BRIDGE],
  ["bridge.invoke", NO_BRIDGE],
  [
    "artifact.transfer.serve",
    "hc has no peer artifact transfer: an executor's artifacts are read through hc",
  ],
]);

/** The error invoke throws as it is for a name no machine serves. */
export const refusalOf = (op: string): CapabilityUnavailableError => {
  const entry = BY_NAME.get(op);
  const why =
    REFUSED.get(op) ??
    (entry === undefined
      ? "herdr-bunshin has no such operation"
      : `bunshin serves it ${entry.exposure}, not through invoke`);
  return direct(new CapabilityUnavailableError(op, why));
};
