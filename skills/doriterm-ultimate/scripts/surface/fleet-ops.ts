// Machines, host and mesh: the calls where the SDK adds logic over raw hc (the roster, a fan-out
// that reports every machine, the relay log, the mesh record). Irreversible mesh calls (revoke,
// leave) and the ones that hand out a join link are left to the SDK, where a person approves them.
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
      run: async ({ command, on, cwd, stdin, timeoutSeconds }) => {
        const options = {
          ...(cwd === undefined ? {} : { cwd }),
          ...(stdin === undefined ? {} : { stdin }),
          ...(timeoutSeconds === undefined ? {} : { timeoutSeconds }),
        };
        return reported(
          await dt.machines.fanout(selectorOf(on), (box) => box.exec(command, options)),
        );
      },
    }),
    stats: op({
      description:
        "Cores, load per core, memory and disk in bytes, running containers (undefined without docker), bun and omo versions, per machine. Skipped and failed machines are listed.",
      input: s.object({ on: SELECTOR }),
      annotations: { readOnly: true, idempotent: true, openWorld: true },
      run: async ({ on }) =>
        reported(await dt.machines.fanout(selectorOf(on), (box) => box.stats())),
    }),
  },
  host: {
    status: op({
      description:
        "The Doriterm host on this machine: its state dir, whether host.sock answers, and the relay state it last logged.",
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
  mesh: {
    status: op({
      description:
        "The mesh this host belongs to: its members, their sync line and lag, revoked hosts and pending joins.",
      input: s.object({}),
      annotations: { readOnly: true, idempotent: true },
      run: () => dt.mesh.status(),
    }),
    member: op({
      description: "The one mesh member a name or host id resolves to.",
      input: s.object({ member: s.string({ description: "Member name or host id." }) }),
      annotations: { readOnly: true, idempotent: true },
      run: ({ member }) => dt.mesh.member(member),
    }),
  },
});
