/** What the walk of v0.1.155 shares: words without secrets, pictures without secrets, and the installed app of each version. */
import type { Browser, Locator, Page } from "@playwright/test";
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { findHc } from "../../src/main/host-command.ts";
import { attach, PROMPT, WINDOWS } from "../perf/app-session.ts";
import { launchTiming, startApp } from "../perf/launch-timing.ts";

mkdirSync("shots", { recursive: true });
const SCRATCH = process.env["RUNNER_TEMP"] ?? "";
if (SCRATCH === "") throw new Error("RUNNER_TEMP names the scratch folder");

const secrets = new Set<string>();
/** Never shown from now on: a key, a link, a code or an id. */
export const hide = (...values: readonly string[]): void => {
  for (const value of values) if (value.length > 3) secrets.add(value);
};
/** `text` without what the walk knows to be secret, and without anything that looks like it. */
export function clean(text: string): string {
  let shown = text;
  for (const secret of [...secrets].toSorted((a, b) => b.length - a.length)) shown = shown.replaceAll(secret, "<cut>");
  return shown
    .replaceAll(/(?:doriface|https?):\/\/\S*#[^\s'"]*/g, "<link>")
    .replaceAll(/(?:[0-9A-F]{4}[ -]?){4,}/g, "<cut>")
    .replaceAll(/[A-Za-z0-9_-]{22,}/g, "<cut>")
    .replaceAll(/\s+/g, " ")
    .trim();
}
export const tell = (line: string): void =>
  console.log(`${new Date().toISOString().slice(11, 19)}Z ${clean(line).slice(0, 1200)}`);
for (const event of ["uncaughtException", "unhandledRejection"] as const)
  process.on(event, (error: unknown) => {
    tell(`the walk itself failed: ${String(error)}`);
    process.exit(1);
  });

const PLACES =
  "pre, code, input, textarea, figure, [data-pair-code], [data-selectable], [data-terminal], [aria-label='Join code']";
/**
 * A picture in which every place stays empty that can show a link, a code, a key or a terminal. The places are emptied by
 * the page's own style objects, because the app's policy refuses a style sheet; words that are not visible are not in
 * `innerText`, so a page that still shows a secret there gets no picture.
 */
export async function shoot(page: Page, name: string, part: Locator = page.locator("body")): Promise<void> {
  try {
    const empty = (hidden: boolean): Promise<void> =>
      page.evaluate(
        ([places, now]) => {
          for (const place of document.querySelectorAll<HTMLElement>(places))
            for (const each of [place, ...place.querySelectorAll<HTMLElement>("*")])
              if (now) each.style.setProperty("visibility", "hidden", "important");
              else each.style.removeProperty("visibility");
        },
        [PLACES, hidden] as const,
      );
    await empty(true);
    const left = await part.innerText();
    if ([...secrets].some((secret) => left.includes(secret)) || /#h=/.test(left))
      tell(`no picture ${name}: a secret shows`);
    else await part.screenshot({ path: join("shots", `${name}.png`), timeout: 10_000 });
    await empty(false);
  } catch (error) {
    tell(`no picture ${name}: ${String(error)}`);
  }
}

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
export async function within(ms: number, holds: () => boolean | Promise<boolean>): Promise<boolean> {
  const deadline = Date.now() + ms;
  // oxlint-disable-next-line no-await-in-loop -- the app works outside this process; its state is read again
  while (!(await holds())) {
    if (Date.now() > deadline) return false;
    // oxlint-disable-next-line no-await-in-loop -- as above
    await sleep(250);
  }
  return true;
}

const results: string[] = [];
export const failed = (): boolean => results.some((line) => line.includes("FAIL"));
export const passed = (number: string): boolean => results.some((line) => line.startsWith(`STEP ${number} PASS`));
/** One step; `walk` answers what was seen and what of it is wrong. */
export async function step(
  number: string,
  name: string,
  needs: readonly string[],
  walk: () => Promise<{ readonly seen: string; readonly wrong: readonly (string | false)[] }>,
): Promise<void> {
  const missing = needs.filter((other) => !other.split("|").some(passed));
  const answer = await (missing.length > 0
    ? Promise.resolve({ seen: `not reached: step ${missing.join(", ")} failed`, wrong: ["not reached"] })
    : walk().catch((error: unknown) => ({ seen: String(error).slice(0, 900), wrong: ["it did not get to its end"] })));
  const wrong = answer.wrong.filter((problem) => problem !== false);
  results.push(`STEP ${number} ${wrong.length === 0 ? "PASS" : "FAIL"} ${name}`);
  tell(`${results.at(-1)} | ${answer.seen}${wrong.length === 0 ? "" : ` | WRONG: ${wrong.join("; ")}`}`);
}
export function summary(): void {
  tell("== the walk");
  for (const line of results) tell(line);
}

/** One version as it is installed: the app to start and the host it carries. */
export interface Installed {
  readonly exe: string;
  readonly host: string;
}
const program = (name: string): string => (WINDOWS ? `${name}.exe` : name);
/** Installs `from` over what is there: a setup.exe, a Mac app, or on Linux an unpacked AppImage, which stays where it is. */
export function install(from: string): Installed {
  if (WINDOWS) {
    execFileSync(from, ["/S"], { stdio: "ignore", timeout: 240_000 });
    const programs = join(process.env["LOCALAPPDATA"] ?? "", "Programs");
    const folder = readdirSync(programs).find((name) => existsSync(join(programs, name, "Doriterm.exe")));
    if (folder === undefined) throw new Error("no Doriterm.exe after the setup");
    const root = join(programs, folder);
    return { exe: join(root, "Doriterm.exe"), host: join(root, "resources", "bin", program("doriface-host")) };
  }
  if (process.platform === "darwin") {
    const app = "/Applications/Doriterm.app";
    rmSync(app, { recursive: true, force: true });
    execFileSync("ditto", [from, app]);
    const contents = join(app, "Contents");
    return { exe: join(contents, "MacOS", "Doriterm"), host: join(contents, "Resources", "bin", "doriface-host") };
  }
  const exe = readdirSync(from).find((name) => name.toLowerCase() === "doriterm") ?? "doriterm";
  return { exe: join(from, exe), host: join(from, "resources", "bin", "doriface-host") };
}
/** A copy of a host that stays when the next version is installed. */
export function keepHost({ host }: Installed): string {
  const folder = join(SCRATCH, "old-host");
  mkdirSync(folder, { recursive: true });
  const kept = join(folder, program("doriface-host"));
  cpSync(host, kept);
  return kept;
}

const environment = (more: Readonly<Record<string, string>> = {}): Record<string, string> => ({
  ...Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  ),
  DORITERM_UPDATES: "off",
  DORIFACE_RELAY_TRAFFIC: "test",
  ...more,
});

export interface OpenApp {
  readonly page: Page;
  /** What its host has said about the relay, handshakes and pairings, the last lines of it. */
  readonly hostSaid: () => string;
  readonly quit: () => Promise<void>;
}
const declineSharing = (page: Page): Promise<void> =>
  page.addLocatorHandler(page.getByRole("alertdialog", { name: "Diagnostics and usage analytics" }), (choice) =>
    choice.getByRole("button", { name: "Decline all" }).click(),
  );
let starts = 0;
export async function openApp(
  { exe }: Installed,
  more: Readonly<Record<string, string>> = {},
  profile?: string,
): Promise<OpenApp> {
  starts += 1;
  const log = join("shots", `host-of-start-${starts}.txt`);
  const flags = [
    ...(WINDOWS ? ["--enable-logging=stderr"] : []),
    ...(process.platform === "linux" ? ["--no-sandbox"] : []),
    ...(profile === undefined ? [] : [`--user-data-dir=${profile}`]),
  ];
  const running = await startApp(exe, flags, environment(more));
  await launchTiming(running, PROMPT, true);
  const { browser, page } = await attach(running);
  await declineSharing(page);
  const gone = (): boolean => running.child.exitCode !== null || running.child.signalCode !== null;
  return {
    page,
    hostSaid: () =>
      running.log
        .filter((line) => /doriface-host: .*(?:relay|e2ee|pair|refused|session|exited)/i.test(line))
        .slice(-14)
        .join(" / "),
    quit: async () => {
      const session = await browser.newBrowserCDPSession();
      await session.send("Browser.close").catch(() => undefined);
      if (!(await within(20_000, gone))) running.child.kill();
      if (!(await within(10_000, gone))) throw new Error("the app did not end");
      writeFileSync(
        log,
        running.log
          .filter((line) => line.includes("doriface-host"))
          .map(clean)
          .join("\n"),
      );
      const at = hosts();
      // Its host ends with it, and lets go of its files a moment later.
      await sleep(3_000);
      tell(`app ${starts} quit: ${at}; 3 s later: ${hosts()}`);
    },
  };
}
/** The browser a person already has, on the web app a pairing link opens. */
export async function browserPage(browser: Browser, link: string): Promise<Page> {
  const page = await browser.newPage();
  await declineSharing(page);
  await page.goto(link);
  return page;
}

/** A new second computer: a folder only this person may change, as the host demands of a place for its keys. */
export const secondComputer = (): string => mkdtempSync(join(homedir(), "walk-second-"));
/** Runs one command of a host to its end. */
export function run(host: string, args: readonly string[], stateDir?: string): { code: number | null; text: string } {
  const env = environment(stateDir === undefined ? {} : { DORIFACE_HOST_STATE_DIR: stateDir });
  const done = spawnSync(host, args, { env, encoding: "utf8", timeout: 90_000, stdio: ["ignore", "pipe", "pipe"] });
  return { code: done.status, text: `${done.stdout}${done.stderr}` };
}
export interface Running {
  readonly child: ChildProcess;
  readonly out: () => string;
  readonly err: () => string;
  /** Its exit code, or undefined when it still runs after `ms`. */
  readonly ended: (ms: number) => Promise<number | null | undefined>;
}
export function start(
  file: string,
  args: readonly string[],
  more: Readonly<Record<string, string>>,
  input: boolean,
): Running {
  const child = spawn(file, args, { env: environment(more), stdio: [input ? "pipe" : "ignore", "pipe", "pipe"] });
  let [out, err] = ["", ""];
  child.stdout?.setEncoding("utf8").on("data", (part: string) => (out += part));
  child.stderr?.setEncoding("utf8").on("data", (part: string) => (err += part));
  const gone = (): boolean => child.exitCode !== null || child.signalCode !== null;
  return {
    child,
    out: () => out,
    err: () => err,
    ended: async (ms) => ((await within(ms, gone)) ? child.exitCode : undefined),
  };
}
/** Every host that runs on this computer: its number, its parent, its age and its program. */
export function hosts(): string {
  const listed = WINDOWS
    ? execFileSync("powershell.exe", [
        "-NoProfile",
        "-Command",
        'Get-CimInstance Win32_Process -Filter "Name=\'doriface-host.exe\'" | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $([int]((Get-Date) - $_.CreationDate).TotalSeconds)s $($_.ExecutablePath)" }',
      ]).toString()
    : spawnSync("ps", ["-axww", "-o", "pid=,ppid=,etime=,command="], { encoding: "utf8" }).stdout;
  const found = listed
    .split(/\r?\n/)
    .filter((line) => /^\s*\d+ +\d+ +\S+ +\S*doriface-host(?:\.exe)?(?: |$)/.test(line));
  return `${found.length} hosts${found.map((line) => ` [${line.trim().split(/\s+/).slice(0, 4).join(" ")}]`).join("")}`;
}
/** The herdr-core the app has installed. */
export function core(): string {
  const { platform, env } = process;
  const own = join(env["LOCALAPPDATA"] ?? "", "Programs", "herdr-core");
  const windows = ["hc.exe", "herdr-core.exe"].map((name) => join(own, name)).find((path) => existsSync(path));
  if (WINDOWS && windows !== undefined) return windows;
  const found = findHc({ packaged: true, resourcesPath: "", appPath: "", platform, home: homedir(), env });
  if (found === undefined) throw new Error("no hc after the app was used");
  return found;
}
