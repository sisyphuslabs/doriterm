import {
  bunshinClient,
  type ExecutorMode,
  type Schedule,
  type SentRequest,
} from "./src/bunshin/client.ts";
import type { TransportFactory } from "./src/bunshin/endpoint-transport.ts";
import { fail } from "./src/bunshin/errors.ts";
import { checkOptions } from "./src/dialect/refusals.ts";
import { hcClient } from "./src/hc/client.ts";
import { hcRpc, type HcOptions, type Rpc } from "./src/rpc.ts";

export {
  AmbiguousMachineLookupError,
  BunshinError,
  BunshinSessionError,
  CapabilityUnavailableError,
  CommandHandleLostError,
  CommandKilledError,
  ComposedToolInputError,
  DurableResultEnvelopeError,
  FanoutDuplicateTargetError,
  FanoutOptionsError,
  FanoutTimeoutError,
  HubTransportError,
  InvokeDeadlineError,
  LedgerMismatchError,
  MachineNotFoundError,
  ReadLimitError,
  StdinActivityTimeoutError,
  TaskContextRequiredError,
  isKind,
} from "./src/bunshin/errors.ts";
export { KINDS } from "./src/dialect/kinds.ts";
export type { Kind } from "./src/dialect/kinds.ts";
export type { Edit } from "./src/dialect/edits.ts";
export type { FileEntry } from "./src/dialect/posix-files.ts";
export type { ExecOptions, ExecResult } from "./src/bunshin/exec.ts";
export type { FileWritten, ReadRange } from "./src/bunshin/dialect-machine.ts";
export { CapabilityTokenMintError } from "./src/bunshin/capability-mint.ts";
export { FleetEventsError } from "./src/bunshin/fleet-events.ts";
export type {
  BunshinClient,
  CapabilityTokenMintInput,
  CapabilityTokenMintResult,
  DevicePolicy,
  DurableResultStatus,
  ExecutorMode,
  SentRequest,
  FanoutContext,
  FanoutOptions,
  FanoutResult,
  FanoutTarget,
  FleetEvent,
  FleetEventOptions,
  FleetEventSource,
  FleetEventTopic,
  MachineFindQuery,
  Schedule,
} from "./src/bunshin/client.ts";
export type {
  CommandExit,
  CommandHandle,
  CommandState,
  CommandStatus,
  CommandWaitOptions,
  CommandWaitResult,
  SpawnOptions,
} from "./src/bunshin/command.ts";
export type { ProcessInfo } from "./src/bunshin/extras.ts";
export type { ReadHandle } from "./src/bunshin/files.ts";
export type { MachineRow, StandaloneMachine, TaskScopedMachine } from "./src/bunshin/machine.ts";
export type {
  MachineTaskOptions,
  ReplayJournalEntry,
  StepClock,
  StepContext,
  StepFn,
} from "./src/bunshin/task-context.ts";
export type { EndpointTransport, TransportFactory } from "./src/bunshin/endpoint-transport.ts";

export type ConnectOptions = {
  readonly hc?: HcOptions;
  readonly rpc?: Rpc;
  readonly eventQueueLimit?: number;
  readonly now?: () => number;
  readonly schedule?: Schedule;
  readonly executor?: ExecutorMode;
  readonly transport?: TransportFactory;
  readonly onRequest?: (sent: SentRequest) => void;
  readonly reportError?: (error: unknown) => void;
};

const CONNECT_OPTIONS = [
  "hc",
  "rpc",
  "eventQueueLimit",
  "now",
  "schedule",
  "executor",
  "transport",
  "onRequest",
  "reportError",
];

export const connect = (options: ConnectOptions = {}) => {
  checkOptions(fail, "connect", options, CONNECT_OPTIONS);
  return bunshinClient(hcClient(options.rpc ?? hcRpc(options.hc)), {
    ...(options.eventQueueLimit === undefined ? {} : { eventQueueLimit: options.eventQueueLimit }),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.schedule === undefined ? {} : { schedule: options.schedule }),
    ...(options.executor === undefined ? {} : { executor: options.executor }),
    ...(options.transport === undefined ? {} : { transport: options.transport }),
    ...(options.onRequest === undefined ? {} : { onRequest: options.onRequest }),
    ...(options.reportError === undefined ? {} : { reportError: options.reportError }),
  });
};

export const bunshin = connect();

// The default export is bunshin's documented import shape.
export default bunshin;
