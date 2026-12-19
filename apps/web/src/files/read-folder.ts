import {
  DIR_REFUSALS,
  dirListArgv,
  type GitMarks,
  type HcParams,
  type HcResult,
  gitMarksArgv,
  parseDirList,
  parseGitMarks,
  STAT_FN,
  statLine,
} from "@doriface/protocol";
import type { FolderRead } from "./file-tree.ts";

const decode = (base64: string): Uint8Array => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));

export interface FolderConnection {
  call(
    method: "machine.exec",
    params: HcParams<"machine.exec"> & { readonly argv: readonly string[] },
  ): Promise<Pick<HcResult<"machine.exec">, "code" | "stdout" | "stderr">>;
}

const exec = (connection: FolderConnection, argv: readonly string[], on: string | null) =>
  connection.call("machine.exec", { argv: [...argv], ...(on === null ? {} : { on }), timeout: 30 });

/** One folder on its machine (`on`; this core when null), or why it could not be listed. */
export async function readFolder(connection: FolderConnection, path: string, on: string | null): Promise<FolderRead> {
  const reply = await exec(connection, dirListArgv(path), on);
  const code = reply.code ?? null;
  if (code === 0) return { phase: "read", ...parseDirList(decode(reply.stdout)) };
  const said = new TextDecoder().decode(decode(reply.stderr)).trim();
  const reason = (code === null ? undefined : DIR_REFUSALS[code]) ?? (said || `exit ${code ?? "by signal"}`);
  return { phase: "failed", reason };
}

/**
 * The machine's home folder (`on`; this core when null) as written and as it resolves (a home behind a symlink, as
 * macOS's /tmp is), to show paths under either as `~/...`; empty when it cannot be read.
 */
export async function readHome(connection: FolderConnection, on: string | null): Promise<readonly string[]> {
  const reply = await exec(connection, ["sh", "-c", 'printf "%s\\n" "$HOME"; cd "$HOME" && pwd -P'], on);
  if (reply.code !== 0) return [];
  return new TextDecoder()
    .decode(decode(reply.stdout))
    .split("\n")
    .filter((line) => line.startsWith("/"));
}

/** When the file at `path` was last written (ms since the epoch), or null when it cannot be read (gone, refused). */
export async function readModified(
  connection: FolderConnection,
  path: string,
  on: string | null,
): Promise<number | null> {
  const reply = await exec(connection, ["sh", "-c", `${STAT_FN}; st -L "$1"`, "sh", path], on);
  if (reply.code !== 0) return null;
  const { type, mtime } = statLine(new TextDecoder().decode(decode(reply.stdout)).trim());
  return type === "file" && mtime > 0 ? mtime * 1000 : null;
}

/** The git marks of the repository holding `folder`, or null when it is in none (the tree then shows no letters). */
export async function readMarks(
  connection: FolderConnection,
  folder: string,
  on: string | null,
): Promise<GitMarks | null> {
  const reply = await exec(connection, gitMarksArgv(folder), on);
  if (reply.code !== 0) return null;
  return parseGitMarks(decode(reply.stdout));
}
