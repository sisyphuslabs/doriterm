import { join } from "node:path";
import { parseJson, rawOf, type Raw } from "../../src/json.ts";
import { scratchDir, socketDir, startGroup } from "./scratch.ts";

const MAIN = join(import.meta.dir, "..", "..", "endpoint", "main.ts");

type Started = ReturnType<typeof startGroup>;

/** A state folder short enough for a unix socket, and an hc socket nothing listens on. */
export const endpointEnv = (): Record<string, string> => ({
  PATH: process.env["PATH"] ?? "/usr/bin:/bin",
  HOME: scratchDir(),
  XDG_STATE_HOME: socketDir(),
  XDG_CONFIG_HOME: scratchDir(),
  XDG_RUNTIME_DIR: scratchDir(),
  HC_SOCKET: join(scratchDir(), "no-core.sock"),
});

export const socketOf = (env: Record<string, string>): string =>
  join(env["XDG_STATE_HOME"] ?? "", "herdr-bunshin", "endpoint", "worker.sock");

export const endStarted = (proc: Started): void => {
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  try {
    process.kill(-proc.pid, "SIGKILL");
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ESRCH") throw error;
  }
};

const firstLineMatching = async (
  stream: ReadableStream<Uint8Array>,
  pattern: RegExp,
): Promise<string> => {
  const decoder = new TextDecoder();
  let seen = "";
  for await (const chunk of stream) {
    seen += decoder.decode(chunk, { stream: true });
    const hit = seen.split("\n").find((each) => pattern.test(each));
    if (hit !== undefined) return hit;
  }
  throw new Error(`the stream ended before a line matched ${pattern}: ${seen}`);
};

export const serve = (env: Record<string, string>) => {
  const proc = startGroup([process.execPath, MAIN, "serve", "--machine-id", "m1"], {
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdout = proc.stdout;
  if (!(stdout instanceof ReadableStream)) throw new Error("serve has no stdout pipe");
  return { proc, ready: firstLineMatching(stdout, /^READY |already answers/) };
};

export const call = async (
  env: Record<string, string>,
  request: unknown,
  main: string = MAIN,
): Promise<{ readonly reply: Raw; readonly code: number }> => {
  const proc = startGroup([process.execPath, main, "call"], {
    env,
    stdin: new TextEncoder().encode(`${JSON.stringify(request)}\n`),
    stdout: "pipe",
    stderr: "pipe",
  });
  try {
    const stdout = proc.stdout;
    if (!(stdout instanceof ReadableStream)) throw new Error("call has no stdout pipe");
    const out = await new Response(stdout).text();
    return { reply: rawOf(parseJson(out.trim())), code: await proc.exited };
  } finally {
    endStarted(proc);
  }
};
