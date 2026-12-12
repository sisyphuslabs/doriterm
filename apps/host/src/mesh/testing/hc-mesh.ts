import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "bun:test";
import { createHcSession, type HcSession } from "../../testing/hc-session.ts";
import { signalProcess } from "../../testing/run-cores.ts";
import { type HcControl, type HcMachines, openHcControl, spawnHcLink } from "../hc-machines.ts";
import { type LineSocket, listenLineSocket } from "../line-socket.ts";
import type { LineGrants } from "../line-grants.ts";
import type { MemberEntry } from "../authorize-index.ts";
import { shellQuote } from "../via.ts";

const CLI = join(import.meta.dir, "..", "..", "cli.ts");

/** Runs the real CLI for the mesh refusal tests. */
export async function bridge(...args: readonly string[]): Promise<{ code: number; reason: string }> {
  const child = Bun.spawn([process.execPath, CLI, "connect", ...args], {
    env: process.env,
    detached: process.platform !== "win32",
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  let stopping: Promise<void> | undefined;
  const stop = (): Promise<void> =>
    (stopping ??= (async () => {
      if (process.platform === "win32") child.kill("SIGKILL");
      else signalProcess(-child.pid, "SIGKILL");
      await child.exited;
    })());
  // A timed-out or abandoned call cannot reach its finally, so the test also owns the entire child group.
  onTestFinished(stop);
  try {
    const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
    return { code, reason: stderr.trim().split("\n").at(-1) ?? "" };
  } finally {
    await stop();
  }
}

/** A scratch herdr core with a control connection, and the mesh member card that names it. */
export interface Core {
  readonly session: HcSession;
  readonly control: HcControl;
  readonly member: MemberEntry;
  dispose(): Promise<void>;
}

/** A hostId the relay client accepts (`[a-z2-7]{25}[aeimquy4]`), derived from a short name. */
export const hostIdFor = (name: string): string => `${name.replaceAll(/[^a-z2-7]/g, "")}host`.padEnd(25, "z") + "a";

export const startCore = (name: string): Promise<Core> => startCoreWith(name, {});

/** As startCore, with `env` joining the environment the core starts with (sshTo's PATH, say). */
export async function startCoreWith(name: string, env: Readonly<Record<string, string>>): Promise<Core> {
  const session = createHcSession(`mesh-${name}`, env);
  const control = await openHcControl({ hc: session.hc, session: session.name, env: session.env });
  const member: MemberEntry = {
    signPub: `sign-${name}`,
    hostId: hostIdFor(name),
    noisePub: `noise-${name}`,
    devicePub: undefined,
    name,
    hcId: control.coreId,
    kind: "machine",
  };
  return {
    session,
    control,
    member,
    dispose: async () => {
      await control.stop();
      await session.dispose();
    },
  };
}

/** A command that reaches `core` directly (a pre-mesh machine entry); the `#` drops the shell line herdr appends. */
export function directVia(core: Core): string {
  const { env, hc, name } = core.session;
  const vars = ["HC_SOCKET", "XDG_STATE_HOME", "XDG_RUNTIME_DIR"].map((key) => `${key}=${shellQuote(env[key] ?? "")}`);
  return `${vars.join(" ")} ${shellQuote(hc)} connect --session ${name} #`;
}

/**
 * The environment of a core whose `ssh` reaches `core` whatever the target: an `ssh` first on its PATH that runs
 * `core`'s `hc connect`, so `machine.add` with a plain target adds `core` the way it adds a machine over ssh.
 */
export function sshTo(core: Core): {
  readonly env: { readonly PATH: string; readonly HC_SSH: string };
  readonly dispose: () => void;
} {
  const bin = mkdtempSync(join(tmpdir(), "ssh-"));
  const { env, hc, name } = core.session;
  const vars = ["HC_SOCKET", "XDG_STATE_HOME", "XDG_RUNTIME_DIR"].map((key) => `${key}=${shellQuote(env[key] ?? "")}`);
  writeFileSync(
    join(bin, "ssh"),
    `#!/bin/sh\nexec env ${vars.join(" ")} ${shellQuote(hc)} connect --session ${name}\n`,
  );
  chmodSync(join(bin, "ssh"), 0o755);
  // hc dials through a login shell, whose profile may set PATH afresh (Debian's /etc/profile does), so the shim is also
  // named by path in HC_SSH, which hc runs as its ssh.
  const shim = { PATH: `${bin}:${process.env["PATH"] ?? "/usr/bin:/bin"}`, HC_SSH: join(bin, "ssh") };
  return { env: shim, dispose: () => rmSync(bin, { recursive: true, force: true }) };
}

/** `hc machine add <target> --name <name>` on `core`: herdr dials the target with `ssh`, as a person's add does. */
export async function addOverSsh(core: Core, name: string, target: string): Promise<void> {
  const { hc, env } = core.session;
  const add = Bun.spawn([hc, "machine", "add", target, "--name", name], { env, stdout: "ignore", stderr: "pipe" });
  const why = new Response(add.stderr).text();
  if ((await add.exited) !== 0) throw new Error(`hc machine add ${target} failed: ${await why}`);
}

export interface LocalHost {
  /** The doriface-host program the vias name: a wrapper whose path holds a space and a `'`. */
  readonly program: string;
  /** This host's state dir (where line.sock lives), also with a space and a `'` in its path. */
  readonly stateDir: string;
  serve(lines: LineGrants): Promise<LineSocket>;
  dispose(): void;
}

export function localHost(): LocalHost {
  const root = mkdtempSync(join(tmpdir(), "m-"));
  const bin = join(root, "it's bin");
  const stateDir = join(root, "st 'a");
  mkdirSync(bin, { recursive: true });
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const program = join(bin, "doriface-host");
  writeFileSync(program, `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(CLI)} "$@"\n`);
  chmodSync(program, 0o755);
  let sockets: LineSocket[] = [];
  return {
    program,
    stateDir,
    async serve(lines) {
      const socket = await listenLineSocket({
        path: join(stateDir, "line.sock"),
        grant: (id) => lines.grant(id),
        log: () => undefined,
      });
      sockets.push(socket);
      return socket;
    },
    dispose() {
      for (const socket of sockets) socket.stop();
      sockets = [];
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** Stands in for the relay and Noise hop: a granted line to a member is piped to that member's real core. */
export const dialCore = (cores: readonly Core[]) => (member: MemberEntry) => {
  const core = cores.find((candidate) => candidate.member.hostId === member.hostId);
  if (core === undefined) return Promise.reject(new Error(`no core for ${member.name}`));
  return Promise.resolve(spawnHcLink({ hc: core.session.hc, session: core.session.name, env: core.session.env }));
};

export interface Recorded extends HcMachines {
  readonly calls: string[];
  readonly maxConcurrentAdds: () => number;
}

/** Wraps the real calls, recording each one and the most adds in flight at once. */
export function recorded(machines: HcMachines): Recorded {
  const calls: string[] = [];
  let inFlight = 0;
  let most = 0;
  return {
    calls,
    maxConcurrentAdds: () => most,
    list: () => machines.list(),
    connect: (name) => machines.connect(name),
    add: async (name, via, temporary) => {
      calls.push(`add ${name}`);
      inFlight += 1;
      most = Math.max(most, inFlight);
      try {
        return await machines.add(name, via, temporary);
      } finally {
        inFlight -= 1;
      }
    },
    rm: (name) => {
      calls.push(`rm ${name}`);
      return machines.rm(name);
    },
    rename: (name, newName) => {
      calls.push(`rename ${name} ${newName}`);
      return machines.rename(name, newName);
    },
    restore: (machine) => {
      calls.push(`restore ${machine.name}`);
      return machines.restore(machine);
    },
  };
}
