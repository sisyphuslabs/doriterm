/** A herdr-core of one run's own, and the terminal in it that writes down what it is given. */
import { hcInstallDir } from "@doriface/host/hc-install";
import type { Page } from "@playwright/test";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { WINDOWS } from "../perf/app-session.ts";
import { type Core, coreCall } from "../perf/core-rpc.ts";
import { came, terminalOf, until } from "./cases.ts";

/** A core this run started: nothing here reaches the one a person on this computer uses. */
export interface OwnCore extends Core {
  readonly id: string;
}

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

/**
 * Starts a core with a session of its own, and with a home folder of its own on a computer people use. A machine GitHub
 * made for this job keeps its home: nobody else is on it, and macOS looks for its keychain there.
 */
export function ownCore(folder: string, session: string): OwnCore {
  const hc = coreProgram();
  const home = join(folder, "home");
  mkdirSync(home);
  const inherited = Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined);
  const env = {
    ...Object.fromEntries(inherited),
    ...(process.env["GITHUB_ACTIONS"] === "true" ? {} : { HOME: home, USERPROFILE: home }),
    HC_BIN: hc,
    HC_SESSION: session,
  };
  const core = { hc, session, env };
  return { ...core, id: idOf(core) };
}

/**
 * Before the first key: the page's one terminal is the one terminal of the core this run started, not anybody else's. The
 * run asks by a session name of its own. Its core may be another process by now: on macOS an app starts it again in the
 * login session.
 */
async function mustBeOwn(core: OwnCore, page: Page): Promise<void> {
  let seen = "";
  let last = "";
  const from = Date.now();
  const ask = (method: string, params: unknown): string => {
    try {
      return JSON.stringify(coreCall(core, method, params)).slice(0, 2_500);
    } catch (error) {
      return String(error).slice(0, 300);
    }
  };
  const own = await came("this run's own terminal", 20_000, async () => {
    const listed: unknown = Reflect.get(Object(coreCall(core, "terminal.list", {})), "terminals");
    const rows: readonly unknown[] = Array.isArray(listed) ? listed : [];
    const ids = rows.map((row) =>
      String(["address", "terminal", "id"].map((name) => Reflect.get(Object(row), name)).find(Boolean)),
    );
    const shown = (await terminalOf(page).getAttribute("data-terminal")) ?? "";
    seen = `the page shows ${shown}, this run's core has ${ids.join(", ") || "none"}; its id ${idOf(core) === core.id ? "is the same" : "has changed"}`;
    // The core's own record of a terminal that ended by itself, taken as soon as it is missing.
    if (ids.length === 0 && shown !== "" && last === "")
      last = ` | RECORD after ${Date.now() - from} ms: ${ask("terminal.get", { terminal: shown })} | SCREEN ${ask("terminal.read", { terminal: shown, lines: 40 })}`;
    return ids.length === 1 && shown === ids[0];
  });
  if (!own) throw new Error(`the page does not show this run's own core, nothing was typed: ${seen}${last}`);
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
  await mustBeOwn(core, page);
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
  await mustBeOwn(core, page);
  await terminal.getByRole("textbox").focus({ timeout: 60_000 });
  await until("a prompt", 60_000, async () =>
    /[>$%#]\s*$/.test((await terminal.locator(".term-row").allTextContents()).join("\n").trimEnd()),
  );
  return join(folder, "received");
}
