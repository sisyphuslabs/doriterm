import { coreError, DoritermError } from "./errors.ts";
import type { Hc } from "./hc/client.ts";

export type Ran = {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
};

const isKnownAs = (
  target: string,
  machine: { readonly name: string; readonly target: string; readonly via?: boolean | undefined },
): boolean => machine.name === target || (machine.via !== true && machine.target === target);

const withNote = (error: unknown, note: string): unknown => {
  if (!(error instanceof DoritermError)) return error;
  return coreError(error.code, error.message, [error.hint, note].filter(Boolean).join("; "));
};

/**
 * Runs `work` on the machine hc knows for `target`, or on a temporary machine added for it. Removing
 * the temporary machine is a best-effort cleanup: a failure there is reported in `notes` or in the
 * thrown error's hint, and never replaces the work's own result or error.
 */
export const borrowed = async <T>(
  hc: Hc,
  target: string,
  work: (on: string) => Promise<T>,
): Promise<{ readonly value: T; readonly notes: readonly string[] }> => {
  const known = (await hc.machine.list()).machines.find((machine) => isKnownAs(target, machine));
  if (known !== undefined) return { value: await work(known.name), notes: [] };
  const name = `enroll-${Bun.randomUUIDv7().slice(-8)}`;
  try {
    await hc.machine.add({ target, name, temporary: true });
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    throw new DoritermError(
      "unreachable",
      `hc could not reach ${target}: ${error.message}`,
      "the target must accept key-based ssh without a prompt",
    );
  }
  const removed = (): Promise<readonly string[]> =>
    hc.machine.rm({ machine: name }).then(
      () => [],
      (error: unknown) => [
        `the temporary hc machine ${name} could not be removed (${String(error)}): remove it with hc machine rm ${name}`,
      ],
    );
  let value: T;
  try {
    value = await work(name);
  } catch (error) {
    const [note] = await removed();
    throw note === undefined ? error : withNote(error, note);
  }
  return { value, notes: await removed() };
};

export const exec = async (
  hc: Hc,
  on: string,
  line: string,
  options: {
    readonly stdin?: string;
    readonly seconds: number;
    readonly env?: Readonly<Record<string, string>> | undefined;
  },
): Promise<Ran> => {
  const reply = await hc.machine.exec({
    line,
    on,
    timeout: options.seconds,
    env: options.env,
    input: options.stdin === undefined ? undefined : Buffer.from(options.stdin).toString("base64"),
  });
  return {
    code: reply.code ?? null,
    stdout: Buffer.from(reply.stdout, "base64").toString(),
    stderr: Buffer.from(reply.stderr, "base64").toString(),
  };
};
