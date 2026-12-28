import { CAPABILITIES, invokeCall, type TerminalCalls } from "../src/bunshin/invoke.ts";
import { policyStore } from "../src/bunshin/policy-store.ts";
import type { Remote } from "../src/bunshin/remote.ts";
import { terminalTools } from "../src/bunshin/terminal-tools.ts";
import { hcClient } from "../src/hc/client.ts";
import { setting, type HcOptions } from "../src/hc-socket.ts";
import type { Rpc } from "../src/rpc.ts";
import type { Clock } from "./clock.ts";
import { DOCTOR_OP, machineDoctor } from "./doctor-host.ts";
import { waitingForSlots } from "./exec-slots.ts";
import type { Handler } from "./ledger.ts";
import { resolveRoots } from "./pty/paths.ts";
import { recorderDial } from "./terminal-ops-dial.ts";
import { recordedTerminalOps } from "./terminal-ops.ts";

export type Handlers = ReadonlyMap<string, Handler>;

/** What a new recorded terminal runs: Bun and this tree's endpoint/main.ts, as `main.ts pty`. */
export type Recorder = {
  readonly bun: string;
  readonly main: string;
  readonly clock: Clock;
};

export type LocalCore = {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly rpcOf: (options: HcOptions) => Rpc;
  readonly now: () => number;
  readonly recorder: Recorder;
};

// hc gives a program started by `terminal.run` the socket of the core that runs it in
// HC_TERMINAL_SOCKET (and nothing to one started by `machine.exec`). A machine may run several hc
// sessions, so the worker talks to that core, and to hc's default only when the variable is unset.
export const localSocket = (env: LocalCore["env"]): HcOptions => {
  const socket = setting(env, "HC_TERMINAL_SOCKET");
  return socket === undefined ? {} : { socket };
};

// The four terminal ops run as pty recordings, so a handle's bytes, cursors and exit outlive the
// call that started it; a handle that is no recording (the person's own terminal) keeps the guarded
// hc path of terminalTools.
const terminalsOf = (core: LocalCore, remote: Remote): TerminalCalls => {
  const roots = resolveRoots(core.env);
  const { clock, bun, main } = core.recorder;
  return recordedTerminalOps({
    hc: remote.hc,
    roots,
    bun,
    main,
    clock,
    dial: recorderDial(roots, clock),
    fallback: terminalTools(remote, core.now, (_op, work) => work()).tools,
  });
};

export const localHandlers = (core: LocalCore): Handlers => {
  let local: { readonly rpc: Rpc; readonly remote: Remote; readonly terminals: TerminalCalls };
  const ready = () => {
    if (local === undefined) {
      const rpc = core.rpcOf(localSocket(core.env));
      const hc = hcClient(rpc);
      const remote: Remote = {
        hc,
        on: undefined,
        alias: "local",
        policy: () => policyStore(hc, undefined).get(),
      };
      local = { rpc, remote, terminals: terminalsOf(core, remote) };
    }
    return local;
  };
  return new Map([
    ...CAPABILITIES.map((name): [string, Handler] => [
      name,
      (args) => {
        const { rpc, remote, terminals } = ready();
        const hc = hcClient(waitingForSlots(rpc, core.recorder.clock));
        return invokeCall(
          { ...remote, hc, schedule: core.recorder.clock.after },
          name,
          args,
          terminals,
          core.now,
        );
      },
    ]),
    [DOCTOR_OP, () => machineDoctor(core.env, ready().remote.hc)],
  ]);
};
