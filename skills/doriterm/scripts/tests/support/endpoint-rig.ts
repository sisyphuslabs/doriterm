import { randomUUID } from "node:crypto";
import { computeWireOpId } from "../../src/bunshin/op-id.ts";
import { requestIdFor, WIRE_VERSION, type OpEffect } from "../../src/bunshin/wire.ts";
import { artifactStore } from "../../endpoint/artifacts.ts";
import type { Clock } from "../../endpoint/clock.ts";
import { dispatcher } from "../../endpoint/dispatch.ts";
import type { Handlers } from "../../endpoint/handlers.ts";
import { ledger, type Handler } from "../../endpoint/ledger.ts";
import { endpointPaths, type EndpointPaths } from "../../endpoint/paths.ts";
import { restartGate } from "../../endpoint/restart.ts";
import { openStore, type Store } from "../../endpoint/store.ts";
import { tokenGate } from "../../endpoint/tokens/gate.ts";
import { openIssuer } from "../../endpoint/tokens/issuer.ts";
import { nodeJailFs } from "../../endpoint/tokens/path-jail.ts";
import { revocationsAt } from "../../endpoint/tokens/revocations.ts";
import { scratchDir, settleBeforeCleanUp } from "./scratch.ts";

export const MACHINE = "m1";

export const virtualClock = (start = 1_700_000_000_000) => {
  let now = start;
  const timers: { readonly at: number; readonly fire: () => void }[] = [];
  const clock: Clock = {
    now: () => now,
    after: (ms, fire) => {
      const timer = { at: now + Math.max(ms, 0), fire };
      timers.push(timer);
      return () => {
        const at = timers.indexOf(timer);
        if (at !== -1) timers.splice(at, 1);
      };
    },
  };
  const advance = (ms: number): void => {
    const until = now + ms;
    for (;;) {
      const due = timers.filter((timer) => timer.at <= until).toSorted((a, b) => a.at - b.at)[0];
      if (due === undefined) break;
      timers.splice(timers.indexOf(due), 1);
      now = due.at;
      due.fire();
    }
    now = until;
  };
  return { clock, advance, pending: () => timers.length };
};

export const freshPaths = (): EndpointPaths => endpointPaths({ XDG_STATE_HOME: scratchDir() }, "");

/** The token gate a worker builds, on the rig's state folder and clock. */
export const rigTokens = (paths: EndpointPaths, clock: Clock, cwd?: () => string) => {
  const revocations = revocationsAt(paths.store);
  const issuer = openIssuer({ state: paths.state, machineId: MACHINE });
  settleBeforeCleanUp(issuer);
  const tokens = tokenGate({
    issuer,
    machineId: MACHINE,
    clock,
    fs: nodeJailFs(cwd),
    revocations,
  });
  return { tokens, revocations };
};

export type Rig = ReturnType<typeof rig>;

export const rig = (
  handlers: Handlers,
  paths: EndpointPaths = freshPaths(),
  cwd?: () => string,
) => {
  const time = virtualClock();
  const left: number[] = [];
  const store: Store = openStore(paths.store);
  const artifacts = artifactStore(paths.state);
  const book = ledger({ store, artifacts, clock: time.clock, machineId: MACHINE });
  const restart = restartGate({
    pid: 4242,
    execPath: process.execPath,
    platform: process.platform,
    statOf: () => ({ isFile: () => true, mode: 0o755 }),
    clock: time.clock,
    leave: (code) => left.push(code),
  });
  const worker = {
    pid: 4242,
    tree: "test",
    wire: WIRE_VERSION,
    startedAtMs: 0,
    machineId: MACHINE,
  };
  const { tokens, revocations } = rigTokens(paths, time.clock, cwd);
  const dispatch = dispatcher({ ledger: book, artifacts, handlers, restart, worker, tokens });
  return { paths, time, left, store, artifacts, ledger: book, dispatch, restart, revocations };
};

export type InvokeShape = {
  readonly op?: string;
  readonly args?: unknown;
  readonly taskId?: string;
  readonly opSeq?: number;
  readonly effect?: OpEffect;
  readonly taskScoped?: boolean;
  readonly waitMs?: number;
  readonly requestId?: string;
  readonly capabilityToken?: string;
};

export const invokeRequest = (shape: InvokeShape = {}) => {
  const op = shape.op ?? "work";
  const taskId = shape.taskId ?? "task-1";
  const opSeq = shape.opSeq ?? 0;
  return {
    kind: "invoke",
    wire: WIRE_VERSION,
    requestId: shape.requestId ?? requestIdFor(MACHINE, randomUUID()),
    op,
    ...(shape.args === undefined ? {} : { args: shape.args }),
    taskId,
    opSeq,
    opId: computeWireOpId(MACHINE, taskId, opSeq, op, shape.args),
    effect: shape.effect ?? "mutate",
    taskScoped: shape.taskScoped ?? false,
    waitMs: shape.waitMs ?? 0,
    ...(shape.capabilityToken === undefined ? {} : { capabilityToken: shape.capabilityToken }),
  } as const;
};

export const line = (value: unknown): string => JSON.stringify(value);

export const heldHandler = () => {
  const calls: unknown[] = [];
  let release = Promise.withResolvers<unknown>();
  const handler: Handler = (args) => {
    calls.push(args);
    return release.promise;
  };
  return {
    handler,
    calls,
    resolve: (value: unknown) => release.resolve(value),
    reject: (error: unknown) => release.reject(error),
    reset: () => {
      release = Promise.withResolvers<unknown>();
    },
  };
};

export const table = (entries: Record<string, Handler>): Handlers =>
  new Map(Object.entries(entries));
