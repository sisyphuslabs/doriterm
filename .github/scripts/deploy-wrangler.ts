#!/usr/bin/env bun
/**
 * The only way the deploy jobs run wrangler (#1918). Before wrangler starts, and so before any Cloudflare API call, it
 * reads the configuration wrangler is about to use and refuses the command when that configuration would reach a worker,
 * host or resource outside the job's allow-list (deploy-target.ts). Checking in a separate step left the deploy itself
 * unguarded: the staging token's route permission is per zone, and staging shares its zones with production, so a
 * staging deploy that skipped or reordered the check could attach a production hostname.
 *
 * What wrangler deploys is the file plus its command line, so the command line is held to the commands the jobs run,
 * and the wrapper appends `--config <file> --env <env>` itself: an explicit --config also stops wrangler following a
 * .wrangler/deploy/config.json redirect to a file this never read.
 *
 * Usage: bun .github/scripts/deploy-wrangler.ts <command>...
 * Env (the job's allow-list): WRANGLER (wrangler@<x.y.z>), DEPLOY_CONFIG (wrangler.jsonc, from the repository root),
 * DEPLOY_ENV ("" is production), DEPLOY_WORKER, DEPLOY_HOSTS (space-separated) and, for any env but "",
 * PRODUCTION_WORKER.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { bindings, record, sectionOf, type Target, targetProblems } from "./deploy-target.ts";

export type Spawn = (
  argv: string[],
  options: { cwd: string; capture: boolean },
) => Promise<{ code: number; stdout: string }>;

export interface Io {
  spawn: Spawn;
  log: (line: string) => void;
}

type Env = Record<string, string | undefined>;

/** A command a deploy job runs: the words that name it, how many operands follow, and the flags it may carry. */
interface Command {
  words: readonly string[];
  operands: number;
  switches: readonly string[];
  values: readonly string[];
}

const COMMANDS: readonly Command[] = [
  { words: ["deploy"], operands: 0, switches: [], values: ["--var"] },
  { words: ["versions", "upload"], operands: 0, switches: [], values: [] },
  { words: ["versions", "deploy"], operands: 1, switches: ["--yes"], values: [] },
  { words: ["rollback"], operands: 1, switches: ["-y", "--yes"], values: ["-m", "--message"] },
  { words: ["deployments", "status"], operands: 0, switches: ["--json"], values: [] },
  { words: ["d1", "migrations", "apply"], operands: 1, switches: ["--remote"], values: [] },
];

const PINNED_WRANGLER = /^wrangler@\d+\.\d+\.\d+$/;

/** Why `args` is not a command the deploy jobs run against `section`; empty when it is. */
function commandProblems(args: readonly string[], section: Record<string, unknown>): string[] {
  const command = COMMANDS.find(({ words }) => words.every((word, index) => args[index] === word));
  if (command === undefined) return [`\`wrangler ${args.join(" ")}\` is not a command the deploy jobs run`];
  const name = command.words.join(" ");
  const operands: string[] = [];
  const problems: string[] = [];
  for (let index = command.words.length; index < args.length; index++) {
    const arg = args[index] ?? "";
    if (command.values.includes(arg)) {
      if (args[index + 1] === undefined) problems.push(`${arg} has no value`);
      index++;
    } else if (arg.startsWith("-") && !command.switches.includes(arg)) {
      problems.push(`\`wrangler ${name}\` may not carry ${arg}`);
    } else if (!arg.startsWith("-")) {
      operands.push(arg);
    }
  }
  if (operands.length !== command.operands) {
    problems.push(`\`wrangler ${name}\` takes ${command.operands} operand(s), not ${operands.length}`);
  }
  if (name === "d1 migrations apply") {
    const own = new Set(bindings(section["d1_databases"]).map((database) => database["database_name"]));
    problems.push(...operands.filter((database) => !own.has(database)).map((d) => `${d} is not bound here`));
  }
  return problems;
}

/** The job's allow-list from its env, or why it is incomplete. */
function targetOf(env: Env): { target: Target; config: string } | { missing: string } {
  const { DEPLOY_CONFIG: config, DEPLOY_ENV: deployEnv, DEPLOY_WORKER: worker, WRANGLER: wrangler } = env;
  const hosts = (env["DEPLOY_HOSTS"] ?? "").split(" ").filter((host) => host !== "");
  const productionWorker = env["PRODUCTION_WORKER"] || undefined;
  if (wrangler === undefined || !PINNED_WRANGLER.test(wrangler)) return { missing: "WRANGLER as wrangler@<x.y.z>" };
  if (!config) return { missing: "DEPLOY_CONFIG" };
  if (deployEnv === undefined) return { missing: 'DEPLOY_ENV ("" for production)' };
  if (!worker) return { missing: "DEPLOY_WORKER" };
  if (hosts.length === 0) return { missing: "DEPLOY_HOSTS" };
  if (deployEnv !== "" && productionWorker === undefined) return { missing: `PRODUCTION_WORKER for env ${deployEnv}` };
  return { target: { env: deployEnv, worker, hosts, productionWorker }, config };
}

/**
 * Runs `wrangler <args>` for the job whose allow-list `env` holds, or refuses without starting anything: exit 2 for an
 * incomplete allow-list, 1 for a command or configuration that would deploy elsewhere.
 */
export async function deployWrangler(
  args: readonly string[],
  env: Env,
  root: string,
  io: Io,
  capture = false,
): Promise<{ code: number; stdout: string }> {
  const job = targetOf(env);
  if ("missing" in job) {
    io.log(`::error title=Deploy target::deploy-wrangler.ts needs ${job.missing} in the job's env`);
    return { code: 2, stdout: "" };
  }
  const file = resolve(root, job.config);
  const config = record(Bun.JSONC.parse(readFileSync(file, "utf8")));
  const problems = [...commandProblems(args, sectionOf(config, job.target.env)), ...targetProblems(config, job.target)];
  const stage = job.target.env === "" ? "production" : job.target.env;
  if (problems.length > 0) {
    io.log(`::error title=Deploy target::${job.config} (${stage}) would deploy elsewhere: ${problems.join("; ")}`);
    return { code: 1, stdout: "" };
  }
  io.log(`${job.config} (${stage}) deploys ${job.target.worker} to ${job.target.hosts.join(", ")} only`);
  const argv = ["bunx", env["WRANGLER"] ?? "", ...args, "--config", file, "--env", job.target.env];
  return io.spawn(argv, { cwd: dirname(file), capture });
}

/** Starts wrangler with this process's stdin and stderr, and its stdout either too or captured. */
export const spawnWrangler: Spawn = async (argv, { cwd, capture }) => {
  const child = Bun.spawn(argv, { cwd, stdin: "inherit", stdout: capture ? "pipe" : "inherit", stderr: "inherit" });
  const stdout = capture && child.stdout instanceof ReadableStream ? await new Response(child.stdout).text() : "";
  return { code: await child.exited, stdout };
};

/** The repository root: DEPLOY_CONFIG is relative to it whichever directory a step runs in. */
export const ROOT = resolve(import.meta.dir, "..", "..");

if (import.meta.main) {
  const { code } = await deployWrangler(Bun.argv.slice(2), process.env, ROOT, {
    spawn: spawnWrangler,
    log: (line) => console.log(line),
  });
  process.exit(code);
}
