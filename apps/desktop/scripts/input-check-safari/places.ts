/** Where the input check runs: the published web page or the installed app, against a released host of this run's own. */
import { type BrowserType, chromium, devices, type Page, webkit } from "@playwright/test";
import { spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UPDATES_ENV } from "../../src/main/update-mode.ts";
import { attach, WINDOWS } from "../perf/app-session.ts";
import { type Core, corePids } from "../perf/core-rpc.ts";
import { launchTiming, startApp } from "../perf/launch-timing.ts";
import { endProcesses } from "../perf/process-memory.ts";
import { type Fault, until } from "./cases.ts";
import { type Budget, Line } from "./line.ts";
import { type OwnCore, ownCore } from "./own-terminal.ts";
import { openBrowser, outside, useLine } from "./safari.ts";
import { hostsAmong, runs, treeOf } from "./processes.ts";

/** The published page, or staging's, where a pull request can be seen before its merge. */
export const WEB = process.env["STAGING"] === "true" ? "https://staging.app.doriterm.com" : "https://app.doriterm.com";
export type Way = "safari" | "chromium" | "webkit-phone" | "app" | "app-own-host";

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
  /** The page's own line, and what was seen going around it while it was away. */
  readonly line: Line;
  readonly around: ReadonlySet<string>;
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

interface Host {
  readonly version: string;
  readonly link: string;
  readonly log: () => string;
  readonly stop: () => void;
}

/** A released host of this run's own, on the hosted relay as test traffic, and its pairing link. */
async function throwawayHost(program: string, folder: string, line: string, core: Core): Promise<Host> {
  const state = join(folder, "host-state");
  const log = join(folder, "host.log");
  const env = {
    ...core.env,
    HTTPS_PROXY: line,
    https_proxy: line,
    DORIFACE_TELEMETRY_DISABLED: "1",
  };
  const options = ["--state-dir", state];
  const child = spawn(
    program,
    [
      "--listen",
      "127.0.0.1:0",
      "--hc",
      core.hc,
      "--session",
      core.session,
      "--relay-traffic",
      "test",
      "--no-resume",
      ...options,
    ],
    { env, stdio: ["ignore", "ignore", "pipe"] },
  );
  const out = createWriteStream(log);
  child.stderr.pipe(out);
  const read = (): string => (existsSync(log) ? readFileSync(log, "utf8") : "");
  await until("the host on the relay", 90_000, () => read().includes("relay: connected")).catch((error: unknown) => {
    const last = read().trim().split("\n").slice(-4).join(" / ");
    throw new Error(`${String(error)}; the host's last words: ${last.slice(0, 600)}`);
  });
  // Not a call that waits: the host's line to the relay runs in this program.
  const pairing = spawn(program, ["pair", "--no-qr", "--wait-host", "60", ...options], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let printed = "";
  for (const stream of [pairing.stdout, pairing.stderr])
    stream.on("data", (bytes: Buffer) => (printed += bytes.toString()));
  const linkIn = (): string | undefined => /doriface:\/\/pair#(\S+)\s/.exec(printed)?.[1];
  await until("the host's pairing link", 60_000, () => linkIn() !== undefined).finally(() => pairing.kill());
  const link = linkIn() ?? "";
  const version = / (doriface-host \S+) listening/.exec(read())?.[1] ?? "a host that says no version";
  return { version, link, log: read, stop: () => void child.kill() };
}

async function answerQuestions(page: Page): Promise<void> {
  const question = page.getByRole("alertdialog", { name: "Diagnostics and usage analytics" });
  await page.addLocatorHandler(question, (shown) => shown.getByRole("button", { name: "Decline all" }).click());
}

/** An ordinary window keeps what earlier rounds paired, and its page then dials their dead hosts on our count of dials. */
export async function forgetEarlierRounds(page: Page): Promise<void> {
  // A file of the same site in which nothing of the page runs, so nothing holds its stores open.
  // Twice: the browser keeps the page before, stores open, until it has gone one page further.
  await page.goto(`${WEB}/robots.txt`);
  await page.goto(`${WEB}/build.json`);
  await page.evaluate(async () => {
    const workers = (await navigator.serviceWorker?.getRegistrations()) ?? [];
    await Promise.all(workers.map((worker) => worker.unregister()));
    localStorage.clear();
    sessionStorage.clear();
    const names = (await indexedDB.databases()).flatMap(({ name }) => (name === undefined ? [] : [name]));
    await Promise.all(
      names.map(
        (name) =>
          new Promise<void>((done, failed) => {
            const asked = indexedDB.deleteDatabase(name);
            asked.addEventListener("success", () => done());
            asked.addEventListener("error", () => failed(new Error(`${name} stays`)));
            // The page before may take a moment to let go of it; the delete then goes on by itself.
            asked.addEventListener(
              "blocked",
              () => void setTimeout(() => failed(new Error(`${name} is held open`)), 30_000),
            );
          }),
      ),
    );
    return names.length;
  });
}

async function throughPairing(page: Page, address: string): Promise<void> {
  await page.goto(address);
  await page.getByRole("button", { name: "They match" }).click({ timeout: 60_000 });
  const terminals = page
    .getByRole("link", { name: "Open terminals" })
    .or(page.getByRole("button", { name: "Open terminals" }));
  await terminals.click({ timeout: 60_000 }).catch(async (error: unknown) => {
    await page.screenshot({ path: `shots/not-open-${Date.now()}.png` }).catch(() => undefined);
    const words = await page
      .locator("body")
      .innerText()
      .catch(() => "it does not answer");
    throw new Error(
      `${String(error).split("\n")[0]?.slice(0, 90)}; the page says: ${words.replaceAll("\n", " / ").slice(0, 500)}`,
    );
  });
}

const relayFault = (line: Line): Fault => ({
  dials: () => line.opened,
  atCut: () => line.atCut,
  onDial: (heard) => {
    line.onDial = heard;
  },
  async stopMidway({ rate, midway = 0, closes = false }) {
    line.silentAfter(midway, rate, !closes);
    await until("the middle", 60_000, () => line.wentSilent);
    line.atCut = `left the app ${line.taken}, passed on ${line.passed}`;
    if (closes) line.cut();
  },
  away: () => line.cut(),
  back: () => {
    line.restore();
    line.release();
  },
  silence: () => line.silence(),
  async cutLanded({ rate, landed }) {
    line.silentAfter(Number.POSITIVE_INFINITY, rate);
    await until("the first bytes in the file", 60_000, landed);
    line.silentNow();
    await Bun.sleep(1_500);
    line.cut();
  },
  async cutMidway({ rate, midway = 0, closes = true } = {}) {
    line.silentAfter(midway, rate);
    if (!Number.isFinite(midway)) return;
    await until("the middle", 60_000, () => line.wentSilent);
    if (!closes) return;
    await Bun.sleep(1_500);
    line.cut();
  },
});

/** The app's own host has no line to cut: it is stopped and continued, or ended by force; the app starts another. */
const ownHostFault = (pids: () => readonly number[], file: string): Fault => {
  const signal = (name: NodeJS.Signals): void => {
    for (const pid of pids()) process.kill(pid, name);
  };
  return {
    away: () => signal("SIGSTOP"),
    back: () => (WINDOWS ? undefined : signal("SIGCONT")),
    async cutMidway() {
      await until("the first bytes", 60_000, () => existsSync(file) && statSync(file).size > 0);
      signal("SIGKILL");
    },
  };
};

export async function open(
  way: Way,
  budget: Budget,
  programs: { host: string; app: string },
  at: string,
): Promise<Opened> {
  const folder = mkdtempSync(join(tmpdir(), "input-check-"));
  const [line, hostLine] = [new Line(budget), new Line(budget)];
  const [proxy, hostProxy] = await Promise.all([line.listen(), hostLine.listen()]);
  const core = ownCore(folder, `input-check-${at}`);
  const heard: string[] = [];
  const around = new Set<string>();
  let appLog: readonly string[] = [];
  const endings: (() => unknown)[] = [];
  let page: Page;
  let host: Host | undefined;
  let fault = relayFault(line);
  try {
    if (way !== "app-own-host") host = await throwawayHost(programs.host, folder, hostProxy, core);
    if (way === "safari") {
      useLine(proxy);
      const browser = await openBrowser();
      endings.push(() => browser.end());
      heard.push(browser.about);
      page = browser.page.asPage;
      const look = async (): Promise<void> => {
        if (!line.up) for (const one of (await outside()).around) around.add(one);
        await Bun.sleep(1_000);
      };
      let looking = true;
      const looks = (async () => {
        // oxlint-disable-next-line no-await-in-loop, no-unmodified-loop-condition -- a look a second; the ending below ends it
        while (looking) await look();
      })();
      endings.push(() => {
        looking = false;
        return looks;
      });
    } else if (way === "chromium" || way === "webkit-phone") {
      const kind: BrowserType = way === "chromium" ? chromium : webkit;
      const browser = await kind.launch({ proxy: { server: proxy } });
      endings.push(() => browser.close());
      const { defaultBrowserType: _browser, ...phone } = devices["iPhone 14"];
      const context = await browser.newContext({
        ...(way === "chromium" ? { viewport: { width: 1200, height: 800 } } : phone),
        ...(process.env["WEB_DIR"] === undefined ? {} : { serviceWorkers: "block" as const }),
      });
      // A published build given as a folder: served under the page's real address, so its relay and its sockets are the usual ones.
      const build = process.env["WEB_DIR"];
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
      if (process.platform === "linux") args.push("--no-sandbox", "--disable-gpu");
      const own = {
        ...core.env,
        XDG_STATE_HOME: join(folder, "state"),
        HTTPS_PROXY: hostProxy,
        https_proxy: hostProxy,
        DORIFACE_RELAY_TRAFFIC: "test",
      };
      const running = await startApp(programs.app, args, { ...own, [UPDATES_ENV]: "off" });
      endings.push(() => endProcesses(treeOf(running.child.pid)));
      await launchTiming(running, /never/, true);
      page = (await attach(running)).page;
      appLog = running.log;
      const hosts = (): readonly number[] => hostsAmong(treeOf(running.child.pid));
      if (way === "app-own-host") fault = ownHostFault(hosts, join(folder, "received"));
    }
    page.on("websocket", (socket) => socket.on("socketerror", (error) => heard.push(error)));
    page.on("console", (message) => heard.push(message.text()));
    page.on("response", (answer) => answer.status() === 429 && heard.push(`${answer.url()} status of 429`));
    await answerQuestions(page);
    await noteRefusals(page);
    if (host === undefined)
      await page.getByRole("button", { name: "Use this computer", includeHidden: true }).click({ timeout: 60_000 });
    else {
      if (way === "safari") await forgetEarlierRounds(page);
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
    const cores = corePids(core);
    endProcesses(cores);
    line.close();
    hostLine.close();
    await Bun.sleep(500);
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    return `${cores.filter(runs).length} processes, host state ${existsSync(folder) ? "STILL THERE" : "removed"}`;
  }
  return {
    page,
    fault,
    line,
    around,
    folder,
    core,
    versions: `page ${await builtFrom(page)}, ${host?.version ?? "its own host"}`,
    connections: () => `${line.opened} + ${hostLine.opened}, held ${Math.max(line.heldMs, hostLine.heldMs)} ms`,
    refusal: async () =>
      refusalIn(
        [
          host?.log() ?? "",
          ...appLog,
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
