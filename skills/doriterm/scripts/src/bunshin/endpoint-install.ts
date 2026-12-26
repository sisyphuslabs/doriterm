import { join, posix } from "node:path";
import { CapabilityUnavailableError, direct } from "./errors.ts";
import { sendBytes } from "./files.ts";
import { must, pathArg, quote, run, type Remote } from "./remote.ts";
import { sha256 } from "./tree.ts";
import { ENDPOINT_FOLDER, STATE_FOLDER } from "./wire.ts";

/** Where the endpoint lives on one machine: its Bun, its state folder and the installed tree. */
export type Placement = {
  readonly bun: string;
  readonly state: string;
  readonly hash: string;
  readonly tree: string;
};

/** The folder holding this SDK: `endpoint/`, `src/` and `schema/` sit under it. */
export const SDK_ROOT = join(import.meta.dir, "..", "..");

const ENTRY = "endpoint/main.ts";
const MIN_BUN: readonly [number, number] = [1, 5];

/** The code one hash names: the bytes that were hashed are the bytes that ship. */
export type Tree = { readonly hash: string; readonly files: ReadonlyMap<string, Uint8Array> };

const typescript = new Bun.Transpiler({ loader: "ts" });

const importedBy = (path: string, bytes: Uint8Array): readonly string[] =>
  path.endsWith(".ts")
    ? typescript
        .scanImports(bytes)
        .filter((found) => found.path.startsWith("."))
        .map((found) => posix.join(posix.dirname(path), found.path))
    : [];

const readTree = async (root: string): Promise<Tree> => {
  const files = new Map<string, Uint8Array>();
  for (let wave: readonly string[] = [ENTRY]; wave.length > 0;) {
    const read = await Promise.all(
      wave.map(async (path) => [path, await Bun.file(join(root, path)).bytes()] as const),
    );
    for (const [path, bytes] of read) files.set(path, bytes);
    const next = new Set(read.flatMap(([path, bytes]) => importedBy(path, bytes)));
    wave = [...next].filter((path) => !files.has(path));
  }
  const hasher = new Bun.CryptoHasher("sha256");
  for (const [path, bytes] of [...files].toSorted(([a], [b]) => (a < b ? -1 : 1))) {
    hasher.update(`${path}\0`);
    hasher.update(bytes);
    hasher.update("\0");
  }
  return { hash: hasher.digest("hex").slice(0, 16), files };
};

const trees = new Map<string, Promise<Tree>>();

/**
 * What `endpoint/main.ts` reaches by its imports, read once per process, and its hash16: SHA-256
 * over the sorted relative paths and bytes.
 */
export const treeOf = (root: string): Promise<Tree> => {
  const known = trees.get(root);
  if (known !== undefined) return known;
  const read = readTree(root).catch((error: unknown) => {
    trees.delete(root);
    throw error;
  });
  trees.set(root, read);
  return read;
};

// The tree travels as one gzip archive into a new stage folder. Nothing runs from a stage
// yet, so it needs no file modes, links or clean-up of an older tree.
const ship = async (remote: Remote, files: Tree["files"], into: string): Promise<void> => {
  const archive = await new Bun.Archive(Object.fromEntries(files), { compress: "gzip" }).bytes();
  const landing = (await must(remote, "mktemp -d")).stdout.trim();
  try {
    const file = `${landing}/endpoint.tgz`;
    await sendBytes(remote, file, archive);
    const sum = `(sha256sum ${pathArg(file)} 2>/dev/null || shasum -a 256 ${pathArg(file)}) | cut -d' ' -f1`;
    if ((await must(remote, sum)).stdout.trim() !== sha256(archive)) {
      throw new Error("the endpoint archive's checksum differs after the transfer");
    }
    await must(
      remote,
      `mkdir -p ${pathArg(into)} && tar -xzf ${pathArg(file)} -C ${pathArg(into)}`,
    );
  } finally {
    // Best effort: the install's own failure is the error to report.
    await run(remote, `rm -rf -- ${pathArg(landing)}`).catch(() => undefined);
  }
};

const newEnough = (version: string): boolean => {
  const [major = 0, minor = 0] = version.trim().split(".").map(Number);
  const [wantMajor, wantMinor] = MIN_BUN;
  return major > wantMajor || (major === wantMajor && minor >= wantMinor);
};

const probeScript = (hash: string): string =>
  [
    'b=$(command -v bun 2>/dev/null) || b=""',
    '[ -n "$b" ] || b="$HOME/.bun/bin/bun"',
    'if [ -x "$b" ]; then printf \'%s\\n\' "$b"; "$b" --version; else printf \'\\n\\n\'; fi',
    `s="\${XDG_STATE_HOME:-$HOME/.local/state}/${STATE_FOLDER}"`,
    "printf '%s\\n' \"$s\"",
    `if [ -d "$s/${ENDPOINT_FOLDER}/tree/${hash}" ]; then echo have; else echo need; fi`,
  ].join("\n");

// rename(2) refuses a folder onto a non-empty one, so of two clients installing at once the
// second drops its own copy and both end with the first one's whole tree.
const RENAME =
  'const fs=require("node:fs");try{fs.renameSync(process.env.HB_FROM,process.env.HB_TO)}catch(e){if(e.code!=="ENOTEMPTY"&&e.code!=="EEXIST")throw e;fs.rmSync(process.env.HB_FROM,{recursive:true,force:true})}';

/** A state root a script may remove or rename under: absolute, and the herdr-bunshin folder. */
export const isStateRoot = (root: string): boolean =>
  root.startsWith("/") && root.endsWith(`/${STATE_FOLDER}`) && !root.split("/").includes("..");

const refuseUnless = (variable: string, pattern: string, what: string): string =>
  `case "$${variable}" in ${pattern}) ;; *) echo "refusing ${what} '$${variable}'" >&2; exit 64;; esac`;

const NAME_GUARD = (variable: string): string =>
  `case "$${variable}" in ''|.|..|*[!A-Za-z0-9._-]*) echo "refusing tree name '$${variable}'" >&2; exit 64;; esac`;

/**
 * Moves a staged tree into place (when `stage` is given) and points `current` at `hash`. Every path
 * it renames or removes is built from the checked root and a checked name, under `set -eu`.
 */
export const finalizeScript = (
  bun: string,
  root: string,
  hash: string,
  stage: string | undefined,
): string =>
  [
    "set -eu",
    `root=${quote(root)}`,
    `hash=${quote(hash)}`,
    `stage=${quote(stage ?? "")}`,
    refuseUnless("root", `/*/${STATE_FOLDER}`, "state root"),
    `case "$root" in */../*|*/..) echo "refusing state root '$root'" >&2; exit 64;; esac`,
    NAME_GUARD("hash"),
    'if [ -n "$stage" ]; then',
    `  ${NAME_GUARD("stage")}`,
    `  HB_FROM="$root/${ENDPOINT_FOLDER}/tree/$stage" HB_TO="$root/${ENDPOINT_FOLDER}/tree/$hash" ${quote(bun)} -e ${quote(RENAME)}`,
    "fi",
    `printf '%s\\n' "$hash" > "$root/${ENDPOINT_FOLDER}/current.$$"`,
    `mv -f "$root/${ENDPOINT_FOLDER}/current.$$" "$root/${ENDPOINT_FOLDER}/current"`,
  ].join("\n");

/** Finds Bun on the machine and installs the code tree when that hash is not there yet. */
export const install = async (remote: Remote, root: string = SDK_ROOT): Promise<Placement> => {
  const { hash, files } = await treeOf(root);
  const [bun = "", version = "", state = "", have = ""] = (
    await must(remote, probeScript(hash))
  ).stdout.split("\n");
  if (bun === "" || !newEnough(version)) {
    throw direct(
      new CapabilityUnavailableError(
        "executor",
        `${remote.alias} has no Bun ${MIN_BUN.join(".")} or newer (command -v bun, $HOME/.bun/bin/bun)`,
      ),
    );
  }
  if (!isStateRoot(state)) {
    throw new Error(
      `${remote.alias} named '${state}' as its state root; refusing to install there`,
    );
  }
  const folder = `${state}/${ENDPOINT_FOLDER}/tree`;
  const stage = have === "have" ? undefined : `.stage-${Bun.randomUUIDv7()}`;
  if (stage !== undefined) {
    await ship(remote, files, `${folder}/${stage}`);
  }
  await must(remote, finalizeScript(bun, state, hash, stage));
  return { bun, state, hash, tree: `${folder}/${hash}` };
};
