import type { HcConnection } from "@doriface/client";
import {
  commitArgv,
  diffArgv,
  GIT_REFUSALS,
  parseChanges,
  parseDiff,
  statusArgv,
  type DiffLine,
} from "@doriface/protocol";
import type { ChangesSummary } from "@doriface/protocol/panels";

export type GitRead<T> =
  | { readonly kind: "read"; readonly value: T }
  | { readonly kind: "refused"; readonly reason: string };

const text = (base64: string): string =>
  new TextDecoder().decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));

/** Runs one git script on the folder's machine (`on`; this core when null) and keeps its stdout, or says why it failed. */
export async function run(
  connection: HcConnection,
  argv: readonly string[],
  on: string | null,
): Promise<GitRead<string>> {
  const reply = await connection.call("machine.exec", { argv: [...argv], ...(on === null ? {} : { on }), timeout: 60 });
  const code = reply.code ?? null;
  if (reply.truncated === true) return { kind: "refused", reason: "git printed more than one reply holds" };
  if (reply.timed_out === true) return { kind: "refused", reason: "git did not finish in time" };
  if (code === 0) return { kind: "read", value: text(reply.stdout) };
  const said = text(reply.stderr).trim().split("\n").at(-1) ?? "";
  return {
    kind: "refused",
    reason: (code === null ? undefined : GIT_REFUSALS[code]) ?? (said || `exit ${code ?? "by signal"}`),
  };
}

const mapped = <A, B>(read: GitRead<A>, f: (value: A) => B): GitRead<B> =>
  read.kind === "read" ? { kind: "read", value: f(read.value) } : read;

export const readChanges = async (
  connection: HcConnection,
  folder: string,
  on: string | null,
): Promise<GitRead<ChangesSummary>> => mapped(await run(connection, statusArgv(folder), on), parseChanges);

export const readDiff = async (
  connection: HcConnection,
  folder: string,
  path: string,
  on: string | null,
): Promise<GitRead<readonly DiffLine[]>> => mapped(await run(connection, diffArgv(folder, path), on), parseDiff);

export const commitAll = async (
  connection: HcConnection,
  folder: string,
  message: string,
  on: string | null,
): Promise<GitRead<null>> => mapped(await run(connection, commitArgv(folder, message), on), () => null);
