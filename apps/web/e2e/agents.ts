import type { Locator, Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { MACHINE_NAME } from "./machine.ts";
import { hcOn } from "./machine-switch.ts";

/**
 * The argv of a stand-in agent a spec types into: it prints a `$ ` prompt and runs each line it is sent, so a typed
 * `printf` reports a status over OSC 7501 and a typed `echo` prints, as in a shell. It runs under `sh -c` rather than
 * being the terminal's interactive shell, because hc 0.1.20 clears a terminal's status whenever its own interactive
 * shell is back in the foreground (an agent exited to the shell, herdr-core #166): a report typed into a plain `sh`
 * would be gone again on hc's next foreground check, while an agent's status stays until it reports another (#2133).
 */
export const AGENT_SHELL = ["sh", "-c", `while printf '$ ' && IFS= read -r line; do eval "$line"; done`] as const;

/**
 * AGENT_SHELL that first reports `state=idle` over OSC 7501: a prompt that is an Agents row. The Agents list lists only
 * terminals running an agent, never a bare shell (#3408), so a spec that opens its terminal from that list starts this.
 */
export const IDLE_SHELL = ["sh", "-c", `printf '\\033]7501;state=idle\\033\\\\'; ${AGENT_SHELL[2]}`] as const;

/** A program that reports `state` over OSC 7501 and then waits, started straight on one core. */
export function startAgent(
  core: "host" | "machine",
  name: string,
  state: string,
  space = "api",
  parent?: string,
): string {
  // Keep the foreground shell's -c argv stable after it reports. Across an exec, hc can sample the old shell name
  // without its command args and clear the status as if the agent had returned to an interactive prompt (#2710).
  const report = `printf '\\033]7501;state=${state}\\033\\\\'; sleep 600; :`;
  const from = parent === undefined ? [] : ["--parent", parent];
  return run(core, [...from, "--name", name, "--label", `space=${space}`], ["sh", "-c", report]);
}

/** `hc run --bg` with these options and program on one core, and the address it answers with. */
function run(core: "host" | "machine", options: readonly string[], argv: readonly string[]): string {
  const out = hcOn(core, ["run", "--bg", ...options, "--", ...argv]);
  const started: unknown = JSON.parse(out);
  if (typeof started !== "object" || started === null || !("address" in started)) throw new Error(out);
  return String(started.address);
}

const PLAIN_SHELL = ["env", "PS1=$ ", "sh"] as const;

/** A plain shell with a neutral prompt, started straight on one core. It is no Agents row (#3408). */
export function startShell(core: "host" | "machine", name: string): string {
  return run(core, ["--name", name, "--label", "space=api"], PLAIN_SHELL);
}

/** An IDLE_SHELL started straight on one core: a `$ ` prompt that runs each line it is sent, listed under Idle. */
export function startIdleShell(core: "host" | "machine", name: string, space = "api"): string {
  return run(core, ["--name", name, "--label", `space=${space}`], IDLE_SHELL);
}

/**
 * A shell hc keeps: if its program dies, hc revives a shell in the same terminal (`run --keep`). `argv` is the program
 * it starts with, a plain shell unless a spec needs an Agents row for it (IDLE_SHELL); the revived one is a shell.
 */
export function startKeptShell(core: "host" | "machine", name: string, argv: readonly string[] = PLAIN_SHELL): string {
  return run(core, ["--keep", "--name", name, "--label", "space=api"], argv);
}

/** Kills a terminal's program with SIGKILL, as a crash would, after checking the pid is that terminal's shell. */
export function crashProgram(core: "host" | "machine", address: string): void {
  const got: unknown = JSON.parse(hcOn(core, ["get", address, "--json"]));
  const pid = typeof got === "object" && got !== null && "pid" in got ? Number(got.pid) : Number.NaN;
  if (!Number.isInteger(pid) || pid <= 1) throw new Error(`no program pid for ${address}`);
  const command = execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" });
  if (!/\bsh\b/.test(command)) throw new Error(`pid ${pid} is not the shell: ${command}`);
  process.kill(pid, "SIGKILL");
}

/** Ends and removes a terminal on the core that started it, so later specs count the machine's terminals from zero. */
export function endAgent(core: "host" | "machine", address: string): void {
  hcOn(core, ["kill", address]);
  removeEnded(core, address, Date.now() + 10_000);
}

/**
 * `hc kill` returns once it has hung the program up, which may still be exiting, and `hc rm` refuses a live terminal:
 * it is asked again until the program has ended, within the deadline.
 */
function removeEnded(core: "host" | "machine", address: string, deadline: number): void {
  try {
    hcOn(core, ["rm", address]);
  } catch (error) {
    if (!(error instanceof Error && error.message.includes('"kind":"live"')) || Date.now() > deadline) throw error;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    removeEnded(core, address, deadline);
  }
}

/** The row of an agent in a page or a section: on the added machine (`remote`) or on this one. */
export function agentRow(scope: Page | Locator, name: string, remote: boolean) {
  // A page scope reaches the whole document, where an open terminal tab carries a `Close <name>` button that a name
  // search matches too (#3771); the row lives in the Agents list's region. A locator scope is already the caller's
  // own narrower choice (a drawer's Agents region, a sheet's rows region) and is taken as given.
  const agents = "goto" in scope ? scope.getByRole("region", { name: "Agents", exact: true }) : scope;
  const rows = agents.getByRole("button", { name: new RegExp(`\\b${name}\\b`) });
  return (remote ? rows.filter({ hasText: MACHINE_NAME }) : rows.filter({ hasNotText: MACHINE_NAME })).first();
}
