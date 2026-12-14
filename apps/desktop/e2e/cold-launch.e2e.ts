import { _electron as electron, expect, test } from "@playwright/test";
import { spawn } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  watch,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { LAUNCH_TRACE_ENV, LAUNCH_TRACE_PROMPT_ENV, type LaunchTrace } from "../src/shared/launch-trace.ts";
import { scratchHcSession } from "./hc-session.ts";
import { launchBreakdown, outOfOrder, type LaunchBreakdown } from "./launch-breakdown.ts";
import { guardedEnv, launchOptions, packagedExecutable, pressNewTab } from "./launch.ts";
import { processTree, treeMemory, type TreeMemory } from "./process-memory.ts";

// The cold launch, step by step (#3459 S5): the packaged app is started the way a person starts it (no debugger
// attached) on a profile that already has a terminal, and the app's own launch trace says when each step happened.
// DORITERM_COLD_LAUNCH_AB names more executables (path-delimited) to launch in turn, A B A B, for an A/B on one box;
// _ROUNDS sets the rounds (5), _CACHE=cold drops the compiled code before each launch, _TERMINALS the terminals the
// profile holds, _IDLE_MS a wait before reading the memory of every process, _GPU=on keeps the GPU process on Linux,
// _ARGS more app arguments (space-separated), and _OUT a file that gets one JSON line per launch.
test.skip(packagedExecutable === undefined, "launches the packaged app");

const env = (name: string): string | undefined => process.env[`DORITERM_COLD_LAUNCH_${name}`] || undefined;
const PROMPT = "dt-cold-launch$ ";
const ROUNDS = Number(env("ROUNDS") ?? "5");
const TERMINALS = Number(env("TERMINALS") ?? "1");
const IDLE_MS = Number(env("IDLE_MS") ?? "0");
const GPU = env("GPU") === "on";
// The first launch after an update finds no compiled code for the new build: _CACHE=cold launches every time that way.
const COLD_CODE_CACHE = env("CACHE") === "cold";
const LAUNCH_BOUND_MS = 60_000;
const executables = (env("AB") ?? packagedExecutable ?? "").split(delimiter).filter((path) => path !== "");

interface Launch {
  readonly executable: string;
  readonly round: number;
  readonly breakdown: LaunchBreakdown;
  readonly versions: LaunchTrace["versions"];
  readonly memory: Omit<TreeMemory, "processes"> | undefined;
}

/** Resolves once `file` exists, watching its folder; rejects after `ms`. */
async function fileAppears(file: string, ms: number): Promise<void> {
  const folder = join(file, "..");
  const seen = Promise.withResolvers<void>();
  const watcher = watch(folder, () => {
    if (existsSync(file)) seen.resolve();
  });
  const timer = setTimeout(() => seen.reject(new Error(`${file} did not appear in ${ms} ms`)), ms);
  if (existsSync(file)) seen.resolve();
  try {
    await seen.promise;
  } finally {
    clearTimeout(timer);
    watcher.close();
  }
}

/** The guard wrapper's record of the real host it started after `since`, as epoch milliseconds. */
function hostSpawnedAfter(records: string | undefined, since: number): number | undefined {
  if (records === undefined || !existsSync(records)) return undefined;
  return readFileSync(records, "utf8")
    .split("\n")
    .flatMap((line) => {
      const at: unknown = line === "" ? undefined : Reflect.get(Object(JSON.parse(line)), "at");
      return typeof at === "number" && at >= since ? [at] : [];
    })
    .at(0);
}

async function launchOnce(
  executable: string,
  round: number,
  profile: string,
  launchEnv: Record<string, string>,
): Promise<Launch> {
  const traceFile = join(profile, "..", `trace-${round}.json`);
  rmSync(traceFile, { force: true });
  if (COLD_CODE_CACHE) rmSync(join(profile, "Code Cache"), { recursive: true, force: true });
  // Without a GPU process on Linux, as every other e2e launch there (launch.ts); _GPU=on launches as a person does.
  const args = [
    `--user-data-dir=${profile}`,
    ...(GPU || process.platform !== "linux" ? [] : ["--disable-gpu"]),
    ...(env("ARGS")?.split(" ") ?? []),
  ];
  const spawnedAt = Date.now();
  const child = spawn(executable, args, {
    env: { ...launchEnv, [LAUNCH_TRACE_ENV]: traceFile, [LAUNCH_TRACE_PROMPT_ENV]: PROMPT },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let hostUpAt: number | undefined;
  for (const stream of [child.stdout, child.stderr]) {
    createInterface({ input: stream }).on("line", (line) => {
      if (hostUpAt === undefined && /doriface-host: .*listening on ws:/.test(line)) hostUpAt = Date.now();
    });
  }
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  let tree: number[] = [];
  try {
    await fileAppears(traceFile, LAUNCH_BOUND_MS);
    const trace = JSON.parse(readFileSync(traceFile, "utf8")) as LaunchTrace;
    const pid = child.pid ?? -1;
    // Idle means the launch is over: the memory is read after a quiet wait, which is what is being measured.
    if (IDLE_MS > 0) await delay(IDLE_MS);
    const processes = processTree(pid);
    tree = processes.map((entry) => entry.pid);
    const { processes: _listed, ...memory } = treeMemory(processes);
    const witness = {
      spawnedAt,
      hostSpawnedAt: hostSpawnedAfter(launchEnv["DORIFACE_E2E_HOST_RECORDS"], spawnedAt),
      hostUpAt,
    };
    return {
      executable,
      round,
      breakdown: launchBreakdown(trace, witness),
      versions: trace.versions,
      memory: IDLE_MS > 0 ? memory : undefined,
    };
  } finally {
    // A launch that failed before its memory was read is listed now, before its children lose their parent.
    if (tree.length === 0 && child.pid !== undefined && child.exitCode === null) {
      tree = processTree(child.pid).map((entry) => entry.pid);
    }
    child.kill("SIGTERM");
    await Promise.race([exited, delay(15_000)]);
    // The single-instance lock and the host go with the main process; anything it left is stopped by pid.
    for (const pid of tree) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Already gone.
      }
    }
  }
}

test("a cold launch of the packaged app reaches its first prompt, each step in order", async () => {
  test.setTimeout(120_000 + ROUNDS * executables.length * (LAUNCH_BOUND_MS + IDLE_MS + 20_000));
  const dir = mkdtempSync(join(tmpdir(), "dd-cold-launch-"));
  const hc = scratchHcSession();
  const shellHome = join(dir, "home");
  const profile = join(dir, "profile");
  try {
    // The prompt is set by the shell's own rc file: on macOS a PS1 in the app's environment does not reach the shell.
    const rc = join(dir, "prompt-rc");
    writeFileSync(rc, `PS1=${JSON.stringify(PROMPT)}\n`);
    writeFileSync(join(dir, "clean-shell"), `#!/bin/sh\nexec /bin/bash --noprofile --rcfile '${rc}' -i\n`, {
      mode: 0o755,
    });
    // The host starts in HOME (main.ts), so it must exist.
    mkdirSync(shellHome);
    const launchEnv = await guardedEnv(
      Object.fromEntries(
        Object.entries({
          ...process.env,
          ...hc.env,
          SHELL: "clean-shell",
          PATH: `${dir}${delimiter}${process.env["PATH"] ?? ""}`,
          HOME: shellHome,
          PS1: PROMPT,
          ENV: "",
          BASH_SILENCE_DEPRECATION_WARNING: "1",
        }).filter((entry): entry is [string, string] => entry[1] !== undefined),
      ),
    );
    // The profile a returning person has: this computer in use and its terminals open.
    const seed = await electron.launch(await launchOptions([`--user-data-dir=${profile}`], { env: launchEnv }));
    try {
      const page = await seed.firstWindow();
      await page.getByRole("button", { name: "Use this computer" }).click();
      for (let opened = 0; opened < TERMINALS; opened += 1) {
        // oxlint-disable-next-line no-await-in-loop -- each terminal opens after the one before it holds the keys
        await pressNewTab(page, { timeout: 30_000 });
      }
      await expect(page.locator('[data-focused="true"] [data-terminal]')).toContainText(PROMPT.trim(), {
        timeout: 30_000,
      });
    } finally {
      await seed.close();
    }

    // Each executable keeps a copy of its own: one build's compiled code would be thrown away by the other's launch.
    const profiles = new Map(
      executables.map((executable, index) => {
        const own = `${profile}-${String(index)}`;
        cpSync(profile, own, { recursive: true });
        return [executable, own] as const;
      }),
    );
    const launches: Launch[] = [];
    for (let round = 0; round < ROUNDS; round += 1) {
      // A B A B, and B A B A on odd rounds, so neither side always launches right after the other.
      const order = round % 2 === 0 ? executables : executables.toReversed();
      for (const executable of order) {
        // oxlint-disable-next-line no-await-in-loop -- one app at a time: the second would hand over to the first
        const launch = await launchOnce(executable, round, profiles.get(executable) ?? profile, launchEnv);
        launches.push(launch);
        console.log(`cold-launch ${JSON.stringify(launch)}`);
        const out = env("OUT");
        if (out !== undefined) appendFileSync(out, `${JSON.stringify(launch)}\n`);
      }
    }
    for (const launch of launches) expect(outOfOrder(launch.breakdown)).toBeUndefined();
  } finally {
    await hc.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
