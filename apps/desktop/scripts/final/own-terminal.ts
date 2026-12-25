/** A herdr-core of one run's own, and the terminal in it that writes down what it is given. */
import { hcInstallDir } from "@doriface/host/hc-install";
import type { Page } from "@playwright/test";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { WINDOWS } from "../perf/app-session.ts";
import { type Core, coreCall } from "../perf/core-rpc.ts";
import { terminalOf, until } from "./fault.ts";

/** A core this run started: nothing here reaches the one a person on this computer uses. */
export interface OwnCore extends Core {
  readonly id: string;
}

/** A folder for one run. macOS keeps a core's socket in it, whose whole path may have 103 bytes there: its own temporary folder is too long. */
export const runFolder = (name: string): string =>
  mkdtempSync(join(process.platform === "darwin" ? "/tmp" : tmpdir(), name));

const coreProgram = (): string => {
  const given = process.env["HC_BIN"] ?? "";
  if (given !== "") return given;
  const dir = hcInstallDir(process.platform, homedir(), process.env);
  const names = WINDOWS ? ["herdr-core.exe", "hc.exe"] : ["herdr-core", "hc"];
  const found = names.map((name) => join(dir, name)).find((path) => existsSync(path));
  if (found === undefined) throw new Error(`no herdr-core in ${dir}: run the host's --install-hc first`);
  return found;
};

const idOf = (core: Core): string => {
  const about: unknown = Reflect.get(Object(coreCall(core, "server.status", {})), "core");
  const id: unknown = Reflect.get(Object(about), "id");
  if (typeof id !== "string") throw new Error("this run's core does not say its id");
  return id;
};

let started = 0;
/**
 * Starts a core with a session of its own, and with a home folder of its own on a computer people use. A machine GitHub
 * made for this job keeps its home: nobody else is on it, and macOS looks for its keychain there.
 */
export function ownCore(folder: string, name: string): OwnCore {
  // Never the name of a core before it: on GitHub's machines all share one home, and a core finds its computers again.
  started += 1;
  const session = `${name}-${started}`;
  const hc = coreProgram();
  const home = join(folder, "home");
  mkdirSync(home);
  const inherited = Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined);
  const env = {
    ...Object.fromEntries(inherited),
    ...(process.env["GITHUB_ACTIONS"] === "true" ? {} : { HOME: home, USERPROFILE: home }),
    HC_BIN: hc,
    HC_SESSION: session,
    // FRESH_HOME=1: nothing of a run before it is there. macOS keeps its keychain in the home folder, so that one stays.
    ...(process.env["FRESH_HOME"] === "1"
      ? {
          XDG_STATE_HOME: join(folder, "s"),
          XDG_CONFIG_HOME: join(folder, "c"),
          XDG_DATA_HOME: join(folder, "d"),
          XDG_CACHE_HOME: join(folder, "k"),
          ...(process.platform === "darwin" ? {} : { HOME: home, USERPROFILE: home }),
        }
      : {}),
  };
  const core = { hc, session, env };
  return { ...core, id: idOf(core) };
}

/** Before the first key: the page's one terminal is in the core this run started, not in anybody else's. */
function mustBeOwn(core: OwnCore): void {
  const listed: unknown = Reflect.get(Object(coreCall(core, "terminal.list", {})), "terminals");
  if (idOf(core) !== core.id || !Array.isArray(listed) || listed.length !== 1)
    throw new Error("the page does not show this run's own core: nothing was typed");
}

/** A terminal of its own that records what it is given into the file. */
export async function record({
  page,
  folder,
  core,
}: {
  readonly page: Page;
  readonly folder: string;
  readonly core: OwnCore;
}): Promise<string> {
  const terminal = terminalOf(page);
  const fresh = page.getByRole("button", { name: "New terminal" }).first();
  await terminal.or(fresh).first().waitFor({ timeout: 60_000 });
  if (!(await terminal.isVisible())) await fresh.click();
  await terminal.waitFor({ timeout: 60_000 });
  mustBeOwn(core);
  await terminal.getByRole("textbox").focus({ timeout: 60_000 });
  const screen = async (): Promise<string> =>
    (await terminal.locator(".term-row").allTextContents()).join("\n").trimEnd();
  await until("a prompt", 60_000, async () => /[>$%#]\s*$/.test(await screen()));
  const file = join(folder, "received");
  // Forward slashes: PowerShell takes them too, and no shell reads them as an escape.
  const command = [process.execPath, join(import.meta.dirname, "recorder.ts"), file].join(" ").replaceAll("\\", "/");
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
  await until("the recorder", 60_000, () => existsSync(file));
  await Bun.sleep(1_500);
  return file;
}

/** A terminal of its own at its shell's prompt; its folder has the files the late words are looked for in. */
export async function shell({
  page,
  folder,
  core,
}: {
  readonly page: Page;
  readonly folder: string;
  readonly core: OwnCore;
}): Promise<string> {
  const terminal = terminalOf(page);
  const fresh = page.getByRole("button", { name: "New terminal" }).first();
  await terminal.or(fresh).first().waitFor({ timeout: 60_000 });
  if (!(await terminal.isVisible())) await fresh.click();
  await terminal.waitFor({ timeout: 60_000 });
  mustBeOwn(core);
  await terminal.getByRole("textbox").focus({ timeout: 60_000 });
  await until("a prompt", 60_000, async () =>
    /[>$%#]\s*$/.test((await terminal.locator(".term-row").allTextContents()).join("\n").trimEnd()),
  );
  return join(folder, "received");
}
