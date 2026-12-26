import { lstatSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import { join } from "node:path";
import { bundleDigest, MARKER_FILE } from "../skill/agent-skill.ts";

/** Variables that name a folder of the person running the tests, which would lead past a scratch HOME. */
const PERSONAL = [
  "OMO_CODING_AGENT_DIR",
  "DORIFACE_HOST_STATE_DIR",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
  "XDG_CACHE_HOME",
] as const;

type Env = Readonly<Record<string, string | undefined>>;
type Spawn = (options: { readonly cmd: string[]; readonly env: Env }) => unknown;

/** Bun's cache of compiled sources, kept where it is: a cold one makes each CLI a test starts take seconds. */
export const COMPILE_CACHE = {
  BUN_RUNTIME_TRANSPILER_CACHE_PATH:
    process.env["BUN_RUNTIME_TRANSPILER_CACHE_PATH"] ?? join(os.homedir(), ".bun", "install", "cache", "@t@"),
};

/**
 * Moves this test process, and every process it starts, into the home folder `home`. A host a test starts updates the
 * agent skill and the omo extension it finds in its home, which was the home of whoever ran the tests. Setting HOME
 * alone does not hold: `homedir()` and a `Bun.spawn` that names no `env` keep the environment bun started with, and a
 * child whose HOME is missing or empty asks the system for the account's own. So no `env` of a test can take the scratch
 * home away; one that needs a program without a home starts it through `env -u HOME`. `Bun.WebView` gives its browser the
 * environment bun began with and cannot be told otherwise, so a test opens one in a process it starts.
 */
export function moveHome(home: string): void {
  mkdirSync(home, { recursive: true });
  for (const name of PERSONAL) delete process.env[name];
  Object.assign(process.env, COMPILE_CACHE, { HOME: home, USERPROFILE: home });
  os.homedir = () => process.env["HOME"] || home;
  syncBuiltinESMExports();
  const moved = (spawn: unknown) => (first: unknown, second?: object) => {
    const options = Array.isArray(first) ? { ...second, cmd: first } : Object(first);
    const env: Env = options.env ?? process.env;
    const homes = { HOME: env["HOME"] || home, USERPROFILE: env["USERPROFILE"] || home };
    return (spawn as Spawn)({ ...options, env: { ...env, ...homes } });
  };
  Object.assign(Bun, { spawn: moved(Bun.spawn), spawnSync: moved(Bun.spawnSync) });
}

/** Makes `home` one a host would write into: it holds the skill and the extension as an older host left them. */
export function decoyHome(home: string): string {
  const files = [{ path: "SKILL.md", text: "from an older host\n" }];
  const marker = { writer: "doriface-host", version: "0.0.1", digest: bundleDigest(files), installedAt: "2026-01-01" };
  for (const copy of [".agents/skills/doriterm", ".omo/agent/extensions/doriterm-dsp"]) {
    const dir = join(home, copy);
    mkdirSync(dir, { recursive: true });
    for (const file of files) writeFileSync(join(dir, file.path), file.text);
    writeFileSync(join(dir, MARKER_FILE), JSON.stringify(marker));
  }
  return home;
}

/** Every file under `home`, by path, with what changes when it is written; a link is not followed. */
export const filesIn = (home: string): ReadonlyMap<string, string> =>
  new Map(
    readdirSync(home, { recursive: true, withFileTypes: true })
      .filter((entry) => !entry.isDirectory())
      .map((entry) => {
        const path = join(entry.parentPath, entry.name);
        const { size, mtimeMs } = lstatSync(path);
        return [path, `${size} bytes at ${mtimeMs}`];
      }),
  );

/** What happened under `home` since `before` (its {@link filesIn}): one line for each file created, changed or deleted. */
export function changesIn(home: string, before: ReadonlyMap<string, string>): string[] {
  const after = filesIn(home);
  const written = [...after].flatMap(([path, stamp]) =>
    before.get(path) === stamp ? [] : [`${before.has(path) ? "changed" : "created"} ${path}`],
  );
  const deleted = [...before.keys()].filter((path) => !after.has(path)).map((path) => `deleted ${path}`);
  return [...written, ...deleted].toSorted();
}
