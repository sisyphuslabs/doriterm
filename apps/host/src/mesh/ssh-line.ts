import { dlopen, FFIType, ptr } from "bun:ffi";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { INPUT_LATE_MS } from "@doriface/protocol";
import { shellQuote } from "./via.ts";

/** The host's own command that ssh reaches a machine through (its ProxyCommand). */
export const SSH_LINE = "ssh-line";

const IPPROTO_TCP = 6;
/** How each system is told to give a connection up once what was sent has had no acknowledgement for so long. */
const GIVE_UP: Partial<
  Record<NodeJS.Platform, { readonly library: string; readonly option: number; readonly unitMs: number }>
> = {
  // TCP_USER_TIMEOUT
  linux: { library: "libc.so.6", option: 18, unitMs: 1 },
  // TCP_RXT_CONNDROPTIME
  darwin: { library: "libSystem.B.dylib", option: 0x80, unitMs: 1_000 },
};

/** Whether this system can cut a line off that has fallen silent. */
export const canCutOff = (platform: NodeJS.Platform = process.platform): boolean => GIVE_UP[platform] !== undefined;

/**
 * Whether it is cut off by the time a page speaks of what was typed ({@link INPUT_LATE_MS}): a page then says that the
 * input may not have arrived. macOS took 11.7 s for its 10, so there a key can still run after that.
 */
export const cutsOffInTime = (platform: NodeJS.Platform): boolean => platform === "linux";

/**
 * Has the system give this connection up, with all that it has not delivered, once the other side has acknowledged nothing
 * for {@link INPUT_LATE_MS} (#5322). A slow line acknowledges all the time, and a slow login does as well.
 */
function giveUpWhenSilent(socket: Socket): void {
  const how = GIVE_UP[process.platform];
  const fd: unknown = Reflect.get(Reflect.get(socket, "_handle") ?? {}, "fd");
  if (how === undefined || typeof fd !== "number" || fd < 0)
    throw new Error("this system cannot cut a silent line off");
  const libc = dlopen(how.library, {
    setsockopt: {
      args: [FFIType.i32, FFIType.i32, FFIType.i32, FFIType.ptr, FFIType.u32],
      returns: FFIType.i32,
    },
  });
  const value = new Int32Array([INPUT_LATE_MS / how.unitMs]);
  if (libc.symbols.setsockopt(fd, IPPROTO_TCP, how.option, ptr(value), value.byteLength) !== 0)
    throw new Error("the system refused to cut a silent line off");
}

/**
 * `ssh-line <host> <port>`: standard input and output over a TCP connection, for ssh. Ending ssh does not end what was
 * typed: the system goes on sending it, and it would run when a silent line is back. Here the system gives it up.
 */
export async function sshLineCommand(args: readonly string[]): Promise<number> {
  const [host, port] = args;
  if (host === undefined || port === undefined) return 2;
  const done = Promise.withResolvers<number>();
  const failed = (error: unknown): void => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    socket.destroy();
    done.resolve(1);
  };
  const socket = connect({ host, port: Number(port), noDelay: true }, () => {
    try {
      giveUpWhenSilent(socket);
    } catch (error) {
      return failed(error);
    }
    process.stdin.on("data", (bytes: Buffer) => {
      if (!socket.write(bytes)) process.stdin.pause();
    });
    process.stdin.on("end", () => socket.end());
  });
  socket.on("drain", () => process.stdin.resume());
  socket.on("data", (bytes) => {
    if (process.stdout.write(bytes)) return;
    socket.pause();
    process.stdout.once("drain", () => socket.resume());
  });
  socket.on("error", failed);
  socket.on("close", () => done.resolve(0));
  const code = await done.promise;
  process.stdin.pause();
  return code;
}

/** How long ssh may take to say what the person's configuration is: a command of theirs in it (Match exec) can hang. */
const CONFIG_MS = 5_000;
const UNKNOWN = "proxycommand unknown";

/**
 * What `argv` (`ssh -G` and a machine) prints of the person's configuration; no connection is made. A proxy nobody knows
 * when ssh fails, takes longer than `limitMs`, or `gone` says that nobody waits any more: ssh is left alone then.
 */
export async function readSshConfig(argv: readonly string[], gone: AbortSignal, limitMs = CONFIG_MS): Promise<string> {
  if (!canCutOff() || gone.aborted) return UNKNOWN;
  try {
    // In a group of its own, so that a command which the configuration runs ends with ssh.
    const ssh = Bun.spawn([...argv], { stdin: "ignore", stdout: "pipe", stderr: "ignore", detached: true });
    const end = (): void => {
      try {
        process.kill(-ssh.pid, "SIGKILL");
      } catch {
        // It has ended by itself just now.
      }
    };
    const limit = setTimeout(end, limitMs);
    gone.addEventListener("abort", end, { once: true });
    const text = new Response(ssh.stdout).text();
    const code = await ssh.exited;
    clearTimeout(limit);
    gone.removeEventListener("abort", end);
    return code === 0 ? await text : UNKNOWN;
  } catch {
    return UNKNOWN;
  }
}

/** Where ssh reads what is set, in its order: what the person wrote, then what holds for the whole computer. */
const SETTINGS = ["~/.ssh/config", "/etc/ssh/ssh_config"];

export interface SshSettings {
  readonly ssh?: readonly string[];
  readonly files?: readonly string[];
}

/** Whether `CheckHostIP` is on only because this ssh has it on by itself: it says "no" when that stands behind all settings. */
async function onByItself(
  args: readonly string[],
  gone: AbortSignal,
  ssh: readonly string[],
  files: readonly string[],
) {
  const dir = mkdtempSync(join(tmpdir(), "ssh-settings-"));
  try {
    const behind = join(dir, "config");
    const lines = [...files.map((file) => `Include "${file}"`), "Match final all", "CheckHostIP no", ""];
    writeFileSync(behind, lines.join("\n"));
    return /^checkhostip no$/im.test(await readSshConfig([...ssh, "-F", behind, "-G", ...args], gone));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * What `ssh -G` with `args` prints, with `checkhostip` as somebody set it. Before OpenSSH 8.5 it is on when nobody did,
 * and ssh does not say which. So ssh is asked once more with "no" put behind all that is set: it keeps the first value it
 * finds, in its final reading, too. Whatever fails leaves the "yes" (before 8.0 ssh has no final reading and refuses).
 */
export async function sshConfigOf(
  args: readonly string[],
  gone: AbortSignal,
  { ssh = ["ssh"], files = SETTINGS }: SshSettings = {},
): Promise<string> {
  const said = await readSshConfig([...ssh, "-G", ...args], gone);
  const yes = /^checkhostip yes$/im;
  if (!yes.test(said) || !(await onByItself(args, gone, ssh, files).catch(() => false))) return said;
  return said.replace(yes, "checkhostip no");
}

/** What ssh applies to a connection that it opens itself, and not to one through a command: each unset, by its name. */
const OWN_CONNECTION: Readonly<Record<string, readonly string[]>> = {
  addressfamily: ["any"],
  bindaddress: [],
  bindinterface: [],
  canonicalizehostname: ["false", "no"],
  checkhostip: ["false", "no"],
};
const PLAIN_HOST = /^[A-Za-z0-9._:-]+$/;

/**
 * ssh's options for a line that runs through {@link sshLineCommand}, by what `ssh -G` says of the person's own
 * configuration for that machine. Null, and ssh is left alone, when that already says how to get there, shares one
 * connection, or sets something that ssh would not apply any more; and only for plain host names.
 */
export function ownLineOptions(
  config: string,
  program: string,
  platform: NodeJS.Platform = process.platform,
): readonly string[] | null {
  if (!canCutOff(platform)) return null;
  const set = new Map(
    config.split(/\r?\n/).map((line) => {
      const [key = "", ...value] = line.trim().split(" ");
      return [key.toLowerCase(), value.join(" ")] as const;
    }),
  );
  const given = (key: string): boolean => ![undefined, "", "none", "false", "no"].includes(set.get(key));
  if (["proxycommand", "proxyjump", "controlmaster", "controlpath"].some(given)) return null;
  const applies = Object.entries(OWN_CONNECTION).some(
    ([key, unset]) => ![undefined, "", ...unset].includes(set.get(key)),
  );
  if (applies || !PLAIN_HOST.test(set.get("hostname") ?? "")) return null;
  const quoted = platform === "win32" ? `"${program}"` : shellQuote(program);
  // ssh reads a percent sign itself.
  const command = `${quoted.replaceAll("%", "%%")} ${SSH_LINE} %h %p`;
  return ["-o", `ProxyCommand=${command}`];
}
