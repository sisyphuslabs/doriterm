import { rawOf, type Raw } from "../../src/json.ts";
import { execReply } from "./hc-shapes.ts";
import { onCleanUp, startGroup } from "./scratch.ts";

export type Proc = ReturnType<typeof Bun.spawn<"pipe", "pipe", "pipe">>;

const envOf = (home: string, extra: unknown): Record<string, string> => ({
  HOME: home,
  PATH: process.env["PATH"] ?? "/usr/bin:/bin",
  ...Object.fromEntries(
    Object.entries(rawOf(extra)).flatMap(([k, v]): [string, string][] =>
      typeof v === "string" ? [[k, v]] : [],
    ),
  ),
});

// Every process a fake core started is ended when the test run finishes, whatever the tests did.
const spawned = new Set<Proc>();

export const ended = (proc: Proc): boolean => proc.exitCode !== null || proc.signalCode !== null;

const killGroup = (proc: Proc): void => {
  try {
    process.kill(-proc.pid, "SIGKILL");
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error)) throw error;
    // ESRCH: nobody is left in it. macOS says EPERM of a group whose last process just ended.
    if (error.code !== "ESRCH" && error.code !== "EPERM") throw error;
  }
};

export const endGroup = (proc: Proc): void => {
  if (!ended(proc)) killGroup(proc);
};
onCleanUp(() => {
  for (const proc of spawned) endGroup(proc);
});

export const startShell = (line: string, cwd: string, home: string, env: unknown): Proc => {
  const proc = startGroup(["/bin/sh", "-c", line], {
    cwd,
    env: envOf(home, env),
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  spawned.add(proc);
  return proc;
};

export const drain = async (
  stream: ReadableStream<Uint8Array>,
  sink: (chunk: string) => void,
): Promise<void> => {
  const decoder = new TextDecoder();
  for await (const chunk of stream) sink(decoder.decode(chunk, { stream: true }));
};

export const capped = (bytes: Uint8Array, cap: number) => ({
  kept: bytes.subarray(0, cap),
  cut: bytes.length > cap,
});

export type ScreenModel = { readonly rows: number; readonly scrollback: number };

/**
 * What hc's `terminal.read` returns: the screen (its last `rows` lines, blank rows below a short
 * output) plus up to `lines` lines of the history above it, of which the terminal keeps only the
 * last `scrollback`.
 */
export const screenText = (output: string, lines: number, model: ScreenModel): string => {
  const all = output.endsWith("\n") ? output.slice(0, -1).split("\n") : output.split("\n");
  const screen = all.slice(-model.rows);
  const history = all.slice(0, Math.max(0, all.length - model.rows)).slice(-model.scrollback);
  const shown = lines === 0 ? [] : history.slice(-lines);
  const blank = Array.from({ length: model.rows - screen.length }, () => "");
  return [...shown, ...screen, ...blank].join("\n");
};

// hc's timeouts are not waited for: a test fires them with expireDeadlines().
export const deadlineBoard = () => {
  const deadlines = new Set<() => void>();
  const watchers: { readonly method: string; readonly seen: () => void }[] = [];
  return {
    armed: (method: string, expire: () => void): (() => void) => {
      deadlines.add(expire);
      for (const watcher of watchers.filter((each) => each.method === method)) {
        watchers.splice(watchers.indexOf(watcher), 1);
        watcher.seen();
      }
      return () => deadlines.delete(expire);
    },
    /** Resolves once the next call of this method is running and its timeout is armed. */
    nextRunning: (method: string): Promise<void> =>
      new Promise((seen) => {
        watchers.push({ method, seen });
      }),
    expireDeadlines: (): void => {
      for (const expire of [...deadlines]) expire();
    },
  };
};

/** What the terminals of a fake core print, for a test that has to wait for it. */
export const printBoard = () => {
  const outputs = new Map<Proc, string>();
  const watchers = new Set<() => void>();
  return {
    print: (proc: Proc, output: string): void => {
      outputs.set(proc, output);
      for (const look of watchers) look();
    },
    /** Resolves once a terminal has really printed `text`. */
    printed: (text: string): Promise<void> =>
      new Promise((seen) => {
        const look = (): void => {
          if (![...outputs.values()].some((output) => output.includes(text))) return;
          watchers.delete(look);
          seen();
        };
        watchers.add(look);
        look();
      }),
  };
};

const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");

/** hc's machine.exec on a started process: stdin, its caps, and a deadline a test fires. */
// A command that ends without reading its input closes the pipe. As with hc (measured: a 2 MB
// input to `exit 3` answers code 3), that is not a failure of the call.
const feed = async (proc: Proc, input: string | undefined): Promise<void> => {
  try {
    if (input !== undefined) await proc.stdin.write(Buffer.from(input, "base64"));
    await proc.stdin.end();
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "EPIPE") throw error;
  }
};

export const execOnce = async (
  proc: Proc,
  input: string | undefined,
  armed: (method: string, expire: () => void) => () => void,
  caps: { readonly out: number; readonly err: number },
): Promise<Raw> => {
  const started = performance.now();
  await feed(proc, input);
  let timedOut = false;
  // Like hc, a timeout ends the whole process tree, so no child keeps the pipes open.
  const disarm = armed("machine.exec", () => {
    timedOut = true;
    endGroup(proc);
  });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).bytes(),
    new Response(proc.stderr).bytes(),
    proc.exited,
  ]);
  disarm();
  // As hc: what the command left in the background ends with it.
  killGroup(proc);
  const stdout = capped(out, caps.out);
  const stderr = capped(err, caps.err);
  return execReply({
    code: timedOut ? null : code,
    stdout: b64(stdout.kept),
    stderr: b64(stderr.kept),
    timed_out: timedOut,
    truncated: stdout.cut || stderr.cut,
    ms: Math.round(performance.now() - started),
  });
};
