// Machines and host: the calls where the SDK adds logic over raw hc (the roster, a fan-out that
// reports every machine, the relay log).
import type { Doriterm, Fanout } from "../sdk.ts";
import { describeError, op } from "../vendor/surface/surface.ts";
import { s } from "../vendor/surface/schema.ts";

const SELECTOR = s.optional(
  s.array(s.string(), {
    description:
      'Machine names from machines_list; ["all"] or ["remote"] pick by roster. Default: ["local"].',
  }),
);

const selectorOf = (on: readonly string[] | undefined) => {
  if (on === undefined) return ["local"];
  const [only] = on;
  return on.length === 1 && (only === "all" || only === "remote") ? only : on;
};

const reported = <T>(outcome: Fanout<T>) => ({
  fulfilled: outcome.fulfilled,
  rejected: outcome.rejected.map(({ machine, error }) => ({
    machine,
    error: describeError(error),
  })),
  skipped: outcome.skipped,
});

export const fleetOps = (dt: Doriterm) => ({
  machines: {
    list: op({
      description:
        "The machines this core reaches, local first: name, host, state (connected, connecting, needs_login, unreachable), hc version.",
      input: s.object({}),
      annotations: { readOnly: true, idempotent: true },
      run: () => dt.machines.list(),
    }),
    exec: op({
      description:
        "Run one shell command on one or more machines and return each outcome. A machine that is not connected is skipped and listed; hc ends the command after 60 s by default, 600 s at most.",
      input: s.object({
        command: s.string({ description: "A POSIX shell script, run by sh on each machine." }),
        on: SELECTOR,
        cwd: s.optional(
          s.string({ description: "Working directory (default: that machine's home)." }),
        ),
        stdin: s.optional(s.string()),
        timeoutSeconds: s.optional(
          s.number({ description: "Seconds before hc ends it (max 600)." }),
        ),
      }),
      annotations: { destructive: true, openWorld: true },
      run: async ({ command, on, cwd, stdin, timeoutSeconds }, { signal }) => {
        const options = {
          signal,
          ...(cwd === undefined ? {} : { cwd }),
          ...(stdin === undefined ? {} : { stdin }),
          ...(timeoutSeconds === undefined ? {} : { timeoutSeconds }),
        };
        return reported(
          await dt.machines.fanout(selectorOf(on), (box) => box.exec(command, options)),
        );
      },
      // So that `machines exec ... && next` goes on only when it ran on every machine and succeeded.
      exitStatus: ({ fulfilled, rejected, skipped }) =>
        rejected.length === 0 &&
        skipped.length === 0 &&
        fulfilled.every(({ value }) => value.exitCode === 0)
          ? 0
          : 1,
    }),
    stats: op({
      description:
        "Cores, load per core, memory and disk in bytes, running containers (undefined without docker), bun and omo versions, per machine. Skipped and failed machines are listed.",
      input: s.object({ on: SELECTOR }),
      annotations: { readOnly: true, idempotent: true, openWorld: true },
      run: async ({ on }) =>
        reported(await dt.machines.fanout(selectorOf(on), (box) => box.stats())),
    }),
    propose: op({
      description:
        "When the machine meant for the work is full, names at most one connected machine with room and its numbers, read with box.stats(). Nothing is opened or changed there; ask the person before any work goes to it.",
      input: s.object({
        on: s.optional(
          s.string({ description: "The machine meant for the work (default: local)." }),
        ),
      }),
      annotations: { readOnly: true, idempotent: true, openWorld: true },
      run: ({ on }) => dt.machines.propose(on === undefined ? {} : { on }),
    }),
  },
  host: {
    status: op({
      description:
        "The Doriterm host on this machine: its state dir, whether it is running and answered, and the relay state it last logged.",
      input: s.object({}),
      annotations: { readOnly: true, idempotent: true },
      run: () => dt.host.status(),
    }),
    devices: op({
      description: "Phones and browsers paired with this host.",
      input: s.object({}),
      annotations: { readOnly: true, idempotent: true },
      run: () => dt.host.devices(),
    }),
  },
});
