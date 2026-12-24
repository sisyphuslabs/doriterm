export interface HcCore {
  readonly id: string;
  readonly name: string;
}

export interface HcCoreOptions {
  readonly hc: string;
  readonly session?: string | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  /** How long `hc connect` may take to answer the hello before it is killed (default 10 s). */
  readonly timeoutMs?: number | undefined;
}

const HELLO = '{"jsonrpc":"2.0","id":0,"method":"hello","params":{}}\n';

/** The core a line of hc's wire names, when it is the reply to a `hello`. */
export function coreOf(line: string): HcCore | undefined {
  let message: unknown;
  try {
    message = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof message !== "object" || message === null || !("result" in message)) return undefined;
  const result = message.result;
  const core = typeof result === "object" && result !== null && "core" in result ? result.core : undefined;
  if (typeof core !== "object" || core === null || !("id" in core) || !("name" in core)) return undefined;
  return typeof core.id === "string" && typeof core.name === "string" ? { id: core.id, name: core.name } : undefined;
}

/**
 * The herdr core this host serves: its id (a member card's `hcId`) and its name (the default mesh name), read from
 * the reply to a plain `hello` on `hc connect`.
 */
export async function readHcCore(options: HcCoreOptions): Promise<HcCore> {
  const session = options.session === undefined ? [] : ["--session", options.session];
  const proc = Bun.spawn([options.hc, "connect", ...session], {
    env: { ...(options.env ?? process.env) },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "ignore",
  });
  const timer = setTimeout(() => proc.kill(), options.timeoutMs ?? 10_000);
  let text = "";
  try {
    await proc.stdin.write(HELLO);
    await proc.stdin.flush();
    for await (const chunk of proc.stdout.pipeThrough(new TextDecoderStream())) {
      text += chunk;
      for (const line of text.split("\n").slice(0, -1)) {
        const core = coreOf(line);
        if (core !== undefined) return core;
      }
    }
  } finally {
    clearTimeout(timer);
    proc.kill();
  }
  throw new Error(`\`${options.hc} connect\` answered no hello with a core`);
}

/** Reads the core once and reuses it; a failed read is not kept, so the next call asks `hc connect` again. */
export function hcCoreReader(options: HcCoreOptions): () => Promise<HcCore> {
  let core: Promise<HcCore> | undefined;
  return () =>
    (core ??= readHcCore(options).catch((error: unknown) => {
      core = undefined;
      throw error;
    }));
}
