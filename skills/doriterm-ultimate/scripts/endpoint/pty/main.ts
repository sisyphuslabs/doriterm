import { realClock } from "./clock.ts";
import { checkSession, resolveRoots } from "./paths.ts";
import { servePty } from "./server.ts";
import { startSession } from "./session.ts";
import { bunPtySpawner, type PtySize } from "./spawner.ts";

const USAGE = "usage: pty <session> [--cols N] [--rows N] -- <program> [args...]";

export type PtyArgs = {
  readonly session: string;
  readonly size: Partial<PtySize>;
  readonly argv: readonly string[];
};

const dimension = (flag: string, value: string | undefined): number => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10_000) {
    throw new Error(`${flag} must be a positive whole number\n${USAGE}`);
  }
  return parsed;
};

export const parsePtyArgs = (args: readonly string[]): PtyArgs => {
  const split = args.indexOf("--");
  const [session, ...options] = split < 0 ? args : args.slice(0, split);
  const argv = split < 0 ? [] : args.slice(split + 1);
  if (session === undefined || argv.length === 0) throw new Error(USAGE);
  let size: Partial<PtySize> = {};
  for (let at = 0; at < options.length; at += 2) {
    const flag = options[at];
    if (flag === "--cols") size = { ...size, cols: dimension(flag, options[at + 1]) };
    else if (flag === "--rows") size = { ...size, rows: dimension(flag, options[at + 1]) };
    else throw new Error(`unknown option ${String(flag)}\n${USAGE}`);
  }
  return { session: checkSession(session), size, argv };
};

const ownSize = (): PtySize => ({
  cols: process.stdout.isTTY ? process.stdout.columns : 80,
  rows: process.stdout.isTTY ? process.stdout.rows : 24,
});

/** Runs a program in a recorded PTY and resolves with its exit code (128 plus a signal's number). */
export const runPty = async (args: readonly string[]): Promise<number> => {
  const parsed = parsePtyArgs(args);
  const roots = resolveRoots(process.env);
  const session = startSession({
    handleId: parsed.session,
    argv: parsed.argv,
    size: { ...ownSize(), ...parsed.size },
    spawner: bunPtySpawner,
    clock: realClock,
    tee: (bytes) => {
      process.stdout.write(bytes);
    },
  });
  const server = servePty(roots, parsed.session, session);
  const stdin = process.stdin;
  const raw = stdin.isTTY;
  const typed = (chunk: Buffer): void => session.type(chunk);
  const resized = (): void => session.resize(ownSize());
  if (raw) stdin.setRawMode(true);
  stdin.on("data", typed);
  if (process.stdout.isTTY && parsed.size.cols === undefined && parsed.size.rows === undefined) {
    process.on("SIGWINCH", resized);
  }
  try {
    const final = await server.closed;
    if (final.lifecycle.state === "exited") return final.lifecycle.exitCode;
    return final.lifecycle.state === "killed" ? 128 + 9 : 1;
  } finally {
    stdin.off("data", typed);
    if (raw) stdin.setRawMode(false);
    stdin.pause();
    process.off("SIGWINCH", resized);
  }
};
