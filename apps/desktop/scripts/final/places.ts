/** Where the input check runs: the published web page or the installed app, against a released host of this run's own. */
import { type BrowserType, chromium, devices, type Page, webkit } from "@playwright/test";
import { existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { UPDATES_ENV } from "../../src/main/update-mode.ts";
import { WINDOWS, attach } from "../perf/app-session.ts";
import { coreCall, corePids } from "../perf/core-rpc.ts";
import { cdpSocket, launchTiming, startApp } from "../perf/launch-timing.ts";
import { endProcesses } from "../perf/process-memory.ts";
import { type Fault, until } from "./fault.ts";
import { ownHostFault, relayFault } from "./line-fault.ts";
import type { Budget } from "./budget.ts";
import { Line } from "./line.ts";
import { type OwnCore, ownCore, runFolder } from "./own-terminal.ts";
import { hostsAmong, runs, treeOf, workingIn } from "./processes.ts";
import { type Host, throwawayHost } from "./throwaway-host.ts";

export const WEB = "https://app.doriterm.com";
/** WebKit here is Playwright's on Linux, which is not Safari. */
export type Way = "chromium" | "webkit" | "chromium-phone" | "webkit-phone" | "app" | "app-own-host";

/** Words that only a refusal brings: the relay's 429 or 4429, as the host logs it and as the page says it. */
export const refusalIn = (text: string): string | undefined =>
  /^.*(?:too many attempts|\(4429\b|with 4429|response code: 429|status of 429|rate limiting).*$/im
    .exec(text)?.[0]
    .slice(0, 200);

/** A page that connects again shows no words for a refusal, so each socket closed with the relay's code is written down. */
export const noteRefusals = (page: Page): Promise<unknown> =>
  page.addInitScript(() => {
    const Native = WebSocket;
    globalThis.WebSocket = class extends Native {
      constructor(...given: ConstructorParameters<typeof WebSocket>) {
        super(...given);
        this.addEventListener("close", ({ code }) => code === 4429 && console.warn("a socket was closed with 4429"));
      }
    };
  });

/** The two programs of an unpacked build: an AppImage's folder, macOS' app or an installed folder on Windows. Whole paths, as they start in other folders. */
export function programsIn(build: string): { readonly app: string; readonly host: string } {
  const [app, host] =
    process.platform === "darwin"
      ? ["Doriterm.app/Contents/MacOS/Doriterm", "Doriterm.app/Contents/Resources/bin/doriface-host"]
      : WINDOWS
        ? ["Doriterm.exe", "resources/bin/doriface-host.exe"]
        : ["squashfs-root/Doriterm", "squashfs-root/resources/bin/doriface-host"];
  return { app: resolve(build, app), host: resolve(build, host) };
}

export interface Opened {
  readonly page: Page;
  readonly fault: Fault;
  readonly folder: string;
  readonly core: OwnCore;
  /** What the page and the host say of themselves. */
  readonly versions: string;
  /** Connections of the page or app, and of its host; how long one was held back for the count. */
  readonly connections: () => string;
  readonly refusal: () => Promise<string | undefined>;
  /** What the app wrote so far, as it is: whoever prints it takes links and codes out. */
  readonly appSaid: () => readonly string[];
  /** Ends this computer's host and starts it again: the app is quit and opened where the host is its own. */
  readonly restart: () => Promise<string>;
  /** Ends everything this run started and removes its host; answers what is left of it. */
  readonly end: () => Promise<string>;
}

/** The build a page was made from, as it serves it. */
const builtFrom = (page: Page): Promise<string> =>
  page
    .evaluate(async () => (await fetch("/build.json")).text())
    .then(
      (text) => text.replaceAll(/[\s"{}]/g, "").slice(0, 120),
      () => "says none",
    );

async function answerQuestions(page: Page): Promise<void> {
  const question = page.getByRole("alertdialog", { name: "Diagnostics and usage analytics" });
  await page.addLocatorHandler(question, (shown) => shown.getByRole("button", { name: "Decline all" }).click());
}

async function throughPairing(page: Page, address: string): Promise<void> {
  await page.goto(address);
  await page.getByRole("button", { name: "They match" }).click({ timeout: 60_000 });
  const terminals = page
    .getByRole("link", { name: "Open terminals" })
    .or(page.getByRole("button", { name: "Open terminals" }));
  await terminals.click({ timeout: 60_000 });
}

export async function open(
  way: Way,
  budget: Budget,
  programs: { host: string; app: string },
  at: string,
): Promise<Opened> {
  const folder = runFolder("input-check-");
  const [line, hostLine] = [new Line(budget), new Line(budget)];
  const [proxy, hostProxy] = await Promise.all([line.listen(), hostLine.listen()]);
  const core = ownCore(folder, `ic-${at}`);
  const heard: string[] = [];
  let appLog: readonly string[] = [];
  let said = (): readonly string[] => appLog;
  const endings: (() => unknown)[] = [];
  let page: Page;
  let host: Host | undefined;
  let fault = relayFault(line);
  let restart = async (): Promise<string> => {
    if (host === undefined) throw new Error("no host of this run's own to restart");
    await host.restart();
    return "its host ended and started again";
  };
  try {
    if (way !== "app-own-host") host = await throwawayHost(programs.host, folder, hostProxy, core);
    if (host !== undefined)
      fault = {
        ...fault,
        host,
        core: {
          read: () => {
            const listed: unknown = Reflect.get(Object(coreCall(core, "terminal.list", {})), "terminals");
            const rows: unknown[] = Array.isArray(listed) ? listed : [];
            return rows.map((row) =>
              String(
                Reflect.get(
                  Object(
                    coreCall(core, "terminal.read", {
                      terminal: String(
                        Reflect.get(Object(row), "terminal") ??
                          Reflect.get(Object(row), "address") ??
                          Reflect.get(Object(row), "id"),
                      ),
                      lines: 5_000,
                    }),
                  ),
                  "text",
                ),
              ),
            );
          },
          terminals: () => {
            const listed: unknown = Reflect.get(Object(coreCall(core, "terminal.list", {})), "terminals");
            const rows = Array.isArray(listed) ? listed : [];
            return JSON.stringify(rows.map((row) => [Reflect.get(Object(row), "id"), Reflect.get(Object(row), "pid")]));
          },
          kill: () => {
            for (const pid of corePids(core)) process.kill(pid, "SIGKILL");
          },
        },
      };
    if (way !== "app" && way !== "app-own-host") {
      const isChromium = way.startsWith("chromium");
      const kind: BrowserType = isChromium ? chromium : webkit;
      const browser = await kind.launch({
        proxy: { server: proxy },
        args:
          isChromium && process.env["RELAY_KEY"] !== undefined
            ? [`--ignore-certificate-errors-spki-list=${process.env["RELAY_KEY"]}`]
            : [],
      });
      endings.push(() => browser.close());
      const { defaultBrowserType: _browser, ...phone } = devices[isChromium ? "Pixel 7" : "iPhone 14"];
      const context = await browser.newContext({
        ...(way.endsWith("-phone") ? phone : { viewport: { width: 1200, height: 800 } }),
        // WebKit has no list of keys to trust, as Chromium has for the relay on this computer.
        ignoreHTTPSErrors: !isChromium && process.env["RELAY_KEY"] !== undefined,
        ...(process.env["WEB_DIR"] === undefined ? {} : { serviceWorkers: "block" as const }),
      });
      // A published build given as a folder: served under the page's real address, so its relay and its sockets are the usual ones.
      const build = process.env["WEB_DIR"] || undefined;
      if (build !== undefined)
        await context.route(`${WEB}/**`, (route) => {
          const asked = join(build, new URL(route.request().url()).pathname);
          const isFile = statSync(asked, { throwIfNoEntry: false })?.isFile() === true;
          return route.fulfill({ path: isFile ? asked : join(build, "index.html") });
        });
      page = await context.newPage();
    } else {
      const profile = join(folder, "profile");
      mkdirSync(profile);
      const args = [`--user-data-dir=${profile}`, `--proxy-server=${proxy}`];
      if (process.env["RELAY_KEY"] !== undefined)
        args.push(`--ignore-certificate-errors-spki-list=${process.env["RELAY_KEY"]}`);
      if (process.platform === "linux") args.push("--no-sandbox", "--disable-gpu");
      const own = {
        ...core.env,
        // Only the host's folder is its own: under XDG_STATE_HOME macOS keeps the core's socket as well, and the app would start
        // a second core there.
        DORIFACE_HOST_STATE_DIR: join(folder, "state", "doriface-host"),
        HTTPS_PROXY: hostProxy,
        https_proxy: hostProxy,
        DORIFACE_RELAY_TRAFFIC: "test",
      };
      const env = { ...own, [UPDATES_ENV]: "off" };
      let running = await startApp(programs.app, args, env);
      endings.push(() => endProcesses(treeOf(running.child.pid)));
      await launchTiming(running, /never/, true);
      page = (await attach(running)).page;
      appLog = running.log;
      const hosts = (): readonly number[] => hostsAmong(treeOf(running.child.pid));
      if (way === "app-own-host") {
        fault = ownHostFault(hosts, join(folder, "received"));
        restart = async () => {
          const before = hosts();
          const quit = new Promise((done) => running.child.once("exit", done));
          const app = await cdpSocket(running.browserWs);
          void app.send("Browser.close");
          await Promise.race([quit, Bun.sleep(30_000)]);
          if (running.child.exitCode === null && running.child.signalCode === null)
            throw new Error("the app did not quit in 30 s");
          await until("the end of the app's host", 30_000, () => !before.some(runs));
          running = await startApp(programs.app, args, env);
          await launchTiming(running, /never/, true);
          const [earlier, { log }] = [said(), running];
          said = () => [...earlier, ...log];
          return `the app quit by itself, its host ${before.join(", ")} with it, and opened again`;
        };
      }
    }
    page.on("websocket", (socket) => socket.on("socketerror", (error) => heard.push(error)));
    page.on("console", (message) => heard.push(message.text()));
    page.on("response", (answer) => answer.status() === 429 && heard.push(`${answer.url()} status of 429`));
    await answerQuestions(page);
    await noteRefusals(page);
    if (host === undefined)
      await page.getByRole("button", { name: "Use this computer", includeHidden: true }).click({ timeout: 60_000 });
    else {
      const origin = way === "app" ? "app://doriface" : WEB;
      await throughPairing(page, `${origin}/pair?traffic=test#${host.link}`);
    }
  } catch (error) {
    await end();
    throw error;
  }
  async function end(): Promise<string> {
    await Promise.all(endings.map((step) => Promise.resolve(step()).catch(() => undefined)));
    host?.stop();
    await Bun.sleep(1_000);
    // Asked once: the question itself starts a core where none runs.
    const mine = [...corePids(core), ...workingIn(folder)];
    endProcesses(mine);
    line.close();
    hostLine.close();
    await Bun.sleep(500);
    const alive = new Set([...mine.filter(runs), ...workingIn(folder)]);
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    return `${alive.size} processes, host state ${existsSync(folder) ? "STILL THERE" : "removed"}`;
  }
  return {
    page,
    fault,
    folder,
    core,
    versions: `page ${await builtFrom(page)}, ${host?.version ?? "its own host"}`,
    connections: () => `${line.opened} + ${hostLine.opened}, held ${Math.max(line.heldMs, hostLine.heldMs)} ms`,
    appSaid: () => said(),
    restart: () => restart(),
    refusal: async () =>
      refusalIn(
        [
          host?.log() ?? "",
          ...said(),
          ...heard,
          await page
            .locator("body")
            .innerText()
            .catch(() => ""),
        ].join("\n"),
      ),
    end,
  };
}
