/** A herdr-core of one run's own, and the terminal in it that writes down what it is given. */
import { hcInstallDir } from "@doriface/host/hc-install";
import type { Page } from "@playwright/test";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { WINDOWS } from "../perf/app-session.ts";
import { type Core, coreCall } from "../perf/core-rpc.ts";
import { terminalOf, until } from "./cases.ts";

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

/** Before the first key: the page's one terminal is in the core this run started, not in anybody else's. */
function mustBeOwn(core: OwnCore): void {
  const listed: unknown = Reflect.get(Object(coreCall(core, "terminal.list", {})), "terminals");
  if (idOf(core) !== core.id || !Array.isArray(listed) || listed.length !== 1)
    throw new Error("the page does not show this run's own core: nothing was typed");
}

/** Notes how much later than asked the page's own timers run: the page asks by timers whether a key is there (#5287). */
export const watchTimers = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const worst = { short: 0, second: 0, frame: 0 };
    Reflect.set(globalThis, "inputCheckTimers", worst);
    const watch = (kind: "short" | "second", ms: number): void => {
      const asked = performance.now();
      setTimeout(() => {
        worst[kind] = Math.max(worst[kind], Math.round(performance.now() - asked - ms));
        watch(kind, ms);
      }, ms);
    };
    watch("short", 8);
    watch("second", 1_000);
    let drawn = performance.now();
    const draw = (): void => {
      const now = performance.now();
      worst.frame = Math.max(worst.frame, Math.round(now - drawn));
      drawn = now;
      requestAnimationFrame(draw);
    };
    requestAnimationFrame(draw);
  });
/** What the page's timers and its drawing did since this was last asked. */
export const timersOf = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const worst = (Reflect.get(globalThis, "inputCheckTimers") ?? {}) as Record<string, number>;
    const said = `timers late by at most ${JSON.stringify(worst)} ms; the page is ${document.visibilityState}, ${document.hasFocus() ? "has" : "does not have"} the focus`;
    for (const kind of Object.keys(worst)) worst[kind] = 0;
    return said;
  });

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
  await watchTimers(page);
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
  await until("the recorder", 60_000, () => existsSync(file));
  await Bun.sleep(1_500);
  return file;
}
