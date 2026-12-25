#!/usr/bin/env bun
/* oxlint-disable no-await-in-loop -- a walk does one step after the other, as a person does */
/**
 * The packed app's first start and its update: walk-app.ts <the release before> <the build> [start|update|service]. Every host
 * dials a relay of this run, never the hosted one, and every folder is this run's own. The log holds no links, codes or keys.
 */
import { hcInstallDir } from "@doriface/host/hc-install";
import { FakeRelay, RelayClientBridge } from "@doriface/host/testing";
import { type Browser, chromium, type Page } from "@playwright/test";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { routeRelay } from "../../e2e/pair-harness.ts";
import { DESKTOP_TELEMETRY_FILE } from "../../src/main/telemetry.ts";
import { UPDATES_ENV } from "../../src/main/update-mode.ts";

const [before = "", build = "", part = "start"] = process.argv.slice(2);
/** Where `--install-hc` puts the core on this system. */
const HC_DIR = hcInstallDir(process.platform, homedir(), process.env);
const HC =
  process.env["HC_BIN"] ??
  ["hc.exe", "herdr-core.exe", "hc"].map((name) => join(HC_DIR, name)).find((path) => existsSync(path)) ??
  "hc";
const SHOTS = process.env["SHOTS"] ?? "shots";
mkdirSync(SHOTS, { recursive: true });
const [WINDOWS, MAC] = [process.platform === "win32", process.platform === "darwin"];
// Short on macOS: a socket's whole path may have 104 characters.
// On Windows the host wants a place for its keys that only this person may change: their own folder.
const root = mkdtempSync(join(MAC ? "/tmp" : WINDOWS ? homedir() : tmpdir(), "wa-"));
/** Where a build keeps its program, its host and its page: a folder, and on macOS the app itself. */
const inside = (app: string) => {
  const resources = MAC ? join(app, "Contents", "Resources") : join(app, "resources");
  const exe = WINDOWS ? "Doriterm.exe" : MAC ? join("Contents", "MacOS", "Doriterm") : "Doriterm";
  return {
    exe: join(app, exe),
    host: join(resources, "bin", WINDOWS ? "doriface-host.exe" : "doriface-host"),
    web: join(resources, "web"),
  };
};
/** Every process with its command line. */
function processes(): readonly { readonly pid: number; readonly args: string }[] {
  const text = WINDOWS
    ? spawnSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-Command",
          'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }',
        ],
        { encoding: "utf8" },
      ).stdout
    : spawnSync("ps", ["-axo", "pid=,args="], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).stdout;
  return text.split("\n").map((line) => ({ pid: Number.parseInt(line, 10), args: line.trim().replace(/^\d+\s+/, "") }));
}
const relay = new FakeRelay();
const bridge = new RelayClientBridge(relay);
const web = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/sw.js") return new Response("", { status: 404 });
    const file = Bun.file(join(inside(build).web, path === "/" ? "index.html" : path));
    return (await file.exists()) ? new Response(file) : new Response(Bun.file(join(inside(build).web, "index.html")));
  },
});
const origin = `http://127.0.0.1:${web.port}`;

const clean = (text: string): string =>
  text
    .replaceAll(/(?:https?|doriface):\/\/\S+/g, "<link>")
    .replaceAll(/(?:[0-9A-F]{4}\s){3,}[0-9A-F]{4}/g, "<key>")
    .replaceAll(/\b[a-z2-7]{26}\b/g, "<id>")
    .replaceAll(/\b[0-9A-F]{8}\b/g, "<id>")
    .replaceAll(/\d{3} ?, ?\d{3}|\d( \d){2} , \d( \d){2}|\d{3} \d{3}/g, "<number>")
    .replaceAll(/\s+/g, " ");
const tell = (line: string): void => console.log(clean(line).slice(0, 900));
const need = (what: string, ok: boolean): void => {
  if (!ok) throw new Error(what);
};
const ends: (() => Promise<void> | void)[] = [];
let missed = 0;
async function step(name: string, run: () => Promise<string>): Promise<void> {
  try {
    tell(`PASS ${name} | ${await run()}`);
  } catch (error) {
    missed += 1;
    tell(`MISSED ${name} | ${error instanceof Error ? error.message : String(error)}`);
  }
}

const hostOf = (app: string): string => inside(app).host;
/** One computer: its own home, state, core and profile. */
function computer(name: string) {
  const dir = join(root, name);
  const shared = {
    HC_SESSION: `walk-${name}`,
    DORIFACE_HC_AUTO_UPDATE: "0",
    DORIFACE_RELAY_TRAFFIC: "test",
    [UPDATES_ENV]: "off",
  };
  // Windows takes a person's folders from the system: there a computer is its own state folder, session and profile.
  const env: Record<string, string> = WINDOWS
    ? {
        ...Object.fromEntries(
          Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
        ),
        ...shared,
        HC_BIN: HC,
        DORIFACE_HOST_STATE_DIR: join(dir, "state"),
      }
    : {
        ...shared,
        PATH: [dirname(HC), "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(delimiter),
        HOME: join(dir, "home"),
        XDG_STATE_HOME: join(dir, "state"),
        XDG_RUNTIME_DIR: join(dir, "run"),
        TMPDIR: join(dir, "tmp"),
        HC_SOCKET: join(dir, "c.sock"),
        SHELL: "/bin/sh",
        PS1: "$ ",
        LANG: "C.UTF-8",
        DISPLAY: process.env["DISPLAY"] ?? "",
        XAUTHORITY: process.env["XAUTHORITY"] ?? "",
      };
  for (const folder of ["home", "state", "run", "tmp"]) mkdirSync(join(dir, folder), { recursive: true, mode: 0o700 });
  const core = join(dir, "state", "herdr-core", shared.HC_SESSION);
  mkdirSync(core, { recursive: true });
  writeFileSync(join(core, "core.json"), JSON.stringify({ id: crypto.randomUUID().replaceAll("-", ""), name }));
  seed({ dir });
  ends.push(() => {
    const held = spawnSync(HC, ["connect", "--session", env["HC_SESSION"] ?? ""], {
      env,
      encoding: "utf8",
      timeout: 15_000,
      input: '{"jsonrpc":"2.0","id":1,"method":"server.stop"}\n',
    });
    if (held.error !== undefined) tell(`the core of ${name} was not stopped: ${held.error.message}`);
  });
  return { name, dir, env };
}
type Computer = ReturnType<typeof computer>;
/** The app's profile, with the first question about telemetry answered. */
function seed({ dir }: { readonly dir: string }): void {
  mkdirSync(join(dir, "profile"), { recursive: true });
  writeFileSync(
    join(dir, "profile", DESKTOP_TELEMETRY_FILE),
    JSON.stringify({ consent: "declined", analyticsEnabled: false, crashReportingEnabled: false }),
  );
}
/** One command to its end; the relay of this run lives in this process, so nothing may block it. */
async function command(bin: string, on: Computer, ...args: string[]) {
  const run = Bun.spawn([bin, ...args], {
    env: on.env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: 60_000,
  });
  const [out, err] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()]);
  return { ok: (await run.exited) === 0, text: `${out}${err}` };
}
async function until<T>(what: string, read: () => T | undefined | false, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value !== undefined && value !== false) return value;
    if (Date.now() > end) throw new Error(`not within ${ms / 1000} s: ${what}`);
    await Bun.sleep(100);
  }
}
const over = (child: ChildProcess): boolean => child.exitCode !== null || child.signalCode !== null;
/** A host that runs by itself, as a service does. */
async function service(bin: string, on: Computer) {
  const child = spawn(
    bin,
    ["--listen", "127.0.0.1:0", "--hc", HC, "--session", on.env["HC_SESSION"] ?? "", "--relay", relay.url],
    { env: on.env, stdio: ["ignore", "pipe", "pipe"] },
  );
  let said = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (said += String(data)));
  const stop = async () => {
    child.kill();
    await until("the host ends", () => over(child));
  };
  ends.push(() => (over(child) ? undefined : stop()));
  await until("the host listens", () => said.includes("listening on"), 60_000).catch((error: unknown) => {
    throw new Error(`${String(error)}; it said: ${said.slice(-500)}`);
  });
  return { stop, said: () => said };
}
/** The app, whose own host dials this run's relay. */
async function open(app: string, on: Computer) {
  // The app names the hosted relay to its host: this run's relay stands in its place, or the host does not start.
  const wrapper = join(on.dir, WINDOWS ? `host-${words}.exe` : "host");
  const source = join(on.dir, "host.ts");
  writeFileSync(
    source,
    `const args = process.argv.slice(2);
const at = args.indexOf("--relay");
if (at >= 0) args.splice(at, 2);
const child = Bun.spawn([${JSON.stringify(hostOf(app))}, "--relay", ${JSON.stringify(relay.url)}, ...args], { stdin: "inherit", stdout: "inherit", stderr: "inherit" });
for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => child.kill(signal));
process.exit(await child.exited);
`,
  );
  const made = spawnSync(process.execPath, ["build", "--compile", source, "--outfile", wrapper], { encoding: "utf8" });
  if (made.status !== 0) throw new Error(`no wrapper: ${made.stderr}`);
  const child = spawn(
    inside(app).exe,
    [
      ...(WINDOWS || MAC ? ["--enable-logging=stderr"] : ["--no-sandbox"]),
      "--disable-gpu",
      "--remote-debugging-port=0",
      "--host-resolver-rules=MAP *.omo.dev ~NOTFOUND",
      `--user-data-dir=${join(on.dir, "profile")}`,
    ],
    {
      env: { ...on.env, DORIFACE_HOST_BIN: wrapper },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let said = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (said += String(data)));
  // Said on its output, and written into its profile. The first start of an app just installed takes its time.
  const active = join(on.dir, "profile", "DevToolsActivePort");
  rmSync(active, { force: true });
  const written = (): string | undefined => {
    const [port, path] = existsSync(active) ? readFileSync(active, "utf8").trim().split(/\r?\n/) : [];
    return port === undefined || path === undefined ? undefined : `ws://127.0.0.1:${port}${path}`;
  };
  const started = Date.now();
  const ws = await until(
    "the app starts",
    () => /DevTools listening on (ws:\S+)/.exec(said)?.[1] ?? written(),
    120_000,
  ).catch((error: unknown) => {
    throw new Error(`${String(error)}; it ended with ${String(child.exitCode)} and said: ${said.slice(-700)}`);
  });
  tell(`the app started in ${Date.now() - started} ms`);
  // A window that is just being made can leave the first try without an answer.
  const attach = async (tries: number): Promise<Browser> =>
    chromium.connectOverCDP(ws, { timeout: 8_000 }).catch((error: unknown) => {
      if (tries === 0) throw error;
      return attach(tries - 1);
    });
  const attached = await attach(4);
  const page = await until("the window", () =>
    attached
      .contexts()[0]
      ?.pages()
      .find((each) => !each.url().startsWith("devtools:")),
  );
  await page.waitForLoadState();
  await routeRelay(page, bridge.url);
  await page.reload();
  const quit = async () => {
    const session = await attached.newBrowserCDPSession();
    await session.send("Browser.close").catch(() => undefined);
    await until("the app ends", () => over(child));
    await Bun.sleep(1_500);
  };
  ends.push(() => (over(child) ? undefined : void child.kill()));
  return { page, quit, said: () => said };
}
const PLACES =
  "[aria-label='Join code'], [data-pair-code], [data-terminal], figure, input, textarea, pre, code, .font-mono";
/** A picture in which every place stays empty that can show a link, a code, a key or a terminal. */
async function shoot(page: Page, name: string): Promise<void> {
  // By the page's own style objects: the app's policy refuses a style sheet.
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
  await page.screenshot({ path: join(SHOTS, `${part}-${name}.png`) });
  await empty(false);
}
/** What a page shows instead of what was waited for, in words and as a picture. */
async function missing(page: Page, error: unknown): Promise<never> {
  await shoot(page, `missed-${(shots += 1)}`);
  throw new Error(`${String(error).slice(0, 60)}; it shows: ${(await page.locator("body").innerText()).slice(0, 500)}`);
}
/** Ends the run if a host of it names another relay than this run's. */
function onlyOurRelay(): void {
  const strange = processes().filter(
    ({ args }) =>
      /--relay\s+(?!http:\/\/127\.0\.0\.1:)/.test(args) && [before, build].some((app) => args.includes(hostOf(app))),
  );
  if (strange.length > 0) throw new Error("a host names another relay");
}
let words = 0;
let shots = 0;
/** A command whose answer is not in it, in the shell of this system. */
const sum = (word: number): string => (WINDOWS ? `echo word${word}-$(40+2)` : `echo word${word}-$((40+2))`);
/** Types a command in a terminal of the page and waits for its answer. */
async function terminal(page: Page): Promise<string> {
  const pane = page.locator("[data-focused='true'] [data-terminal]").first();
  const use = page.getByRole("button", { name: "Use this computer" });
  const fresh = page.getByRole("button", { name: /^New (?:terminal|tab)$/ }).first();
  await pane
    .or(use)
    .or(fresh)
    .first()
    .waitFor({ timeout: 60_000 })
    .catch((error: unknown) => missing(page, error));
  let first = "no first screen";
  if (await use.isVisible()) {
    first = "after Use this computer";
    await use.click();
    await pane.or(fresh).first().waitFor({ timeout: 60_000 });
  }
  if (!(await pane.isVisible())) {
    await fresh.click();
    const item = page.getByRole("menuitem", { name: /^Terminal/ });
    if (
      !(await pane
        .or(item)
        .first()
        .waitFor({ timeout: 15_000 })
        .then(() => pane.isVisible()))
    )
      await item.click();
  }
  onlyOurRelay();
  await pane.getByRole("textbox").focus();
  words += 1;
  await page.keyboard.type(sum(words));
  await page.keyboard.press("Enter");
  await pane.getByText(`word${words}-42`).first().waitFor({ timeout: 30_000 });
  return `a command answered, ${first}`;
}
let chrome: Browser | undefined;
/**
 * A browser that, as the app, cannot find *.omo.dev: an address this run does not route ends there instead of at the hosted
 * relay. It shows that once, before anything is paired.
 */
async function blockedBrowser(): Promise<Browser> {
  const launched = await chromium.launch({
    ...(process.env["CHROME"] ? { executablePath: process.env["CHROME"] } : { channel: "chrome" }),
    args: ["--host-resolver-rules=MAP *.omo.dev ~NOTFOUND"],
  });
  const probe = await launched.newPage();
  const answer = await probe.goto("https://relay-doriface.omo.dev/").then(
    () => "it answered",
    (error: unknown) => String(error),
  );
  await probe.close();
  if (!answer.includes("ERR_NAME_NOT_RESOLVED")) {
    await launched.close();
    throw new Error(`the browser is not kept from the hosted relay: ${answer.slice(0, 200)}`);
  }
  tell("the browser cannot reach the hosted relay: ERR_NAME_NOT_RESOLVED");
  return launched;
}
/** A browser of its own on `link`, up to the button that says the key is right. */
async function browser(link: string, phone = false): Promise<Page> {
  chrome ??= await blockedBrowser();
  const context = await chrome.newContext({
    serviceWorkers: "block",
    ...(phone
      ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
      : { viewport: { width: 1000, height: 760 } }),
  });
  await context.addInitScript(() =>
    localStorage.setItem(
      "doriface.telemetry.preferences.v1",
      JSON.stringify({ consent: "declined", analyticsEnabled: false, crashReportingEnabled: false }),
    ),
  );
  const page = await context.newPage();
  await routeRelay(page, bridge.url);
  page.on("console", (message) => (message.type() === "error" ? tell(`browser: ${message.text()}`) : undefined));
  await page.goto(link);
  await page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
  return page;
}
const PAIRED = "This device now reaches the host through the relay";
const paired = async (page: Page): Promise<void> => {
  await page.getByText(PAIRED).or(page.getByText("Pairing did not finish")).first().waitFor({ timeout: 30_000 });
  if (!(await page.getByText(PAIRED).isVisible())) await missing(page, "not paired");
  await page.getByRole("link", { name: "Open terminals" }).click();
};
/** `doriface-host pair` in a terminal, as a person runs it. */
async function invite(bin: string, on: Computer, ...args: string[]) {
  let screen = "";
  const decoder = new TextDecoder();
  const run = Bun.spawn([bin, "pair", "--no-qr", "--web-origin", origin, ...args], {
    env: on.env,
    terminal: {
      cols: 400,
      rows: 50,
      data: (_terminal, bytes) => void (screen += decoder.decode(bytes, { stream: true })),
    },
  });
  ends.push(() => run.kill());
  // The link ends at a space or, in a Windows terminal, at a sequence of that terminal's own.
  const found = (scheme: string) => new RegExp(`${scheme}/pair#[^\\s\\u001b]+(?=[\\s\\u001b])`).exec(screen)?.[0];
  const link = await until("pair prints a link", () => found(origin) ?? found("doriface:/"));
  return { link, screen: () => screen, exited: run.exited };
}
const members = async (bin: string, on: Computer): Promise<string> => (await command(bin, on, "mesh", "status")).text;
/** A second computer whose host joins by `link`. */
async function join2(bin: string, name: string, link: string): Promise<Computer> {
  const other = computer(name);
  await service(bin, other);
  const joined = await command(
    bin,
    other,
    "mesh",
    "join",
    "--wait-host",
    "30",
    "--yes",
    "--name",
    name,
    "--relay",
    bridge.url,
    link,
  );
  need(`mesh join: ${joined.text}`, joined.ok);
  return other;
}

const [old, now] = [hostOf(before), hostOf(build)];
tell(
  `the release before: ${spawnSync(old, ["--version"], { encoding: "utf8" }).stdout.trim()}; the build: ${spawnSync(now, ["--version"], { encoding: "utf8" }).stdout.trim()}`,
);

/** The app's own invite, as its dialog asks for it. */
const ownInvite = async (page: Page) =>
  Object(
    await page.evaluate(() =>
      (Reflect.get(window, "doriface") as { pairOffer(ask: string): Promise<unknown> }).pairOffer("open"),
    ),
  );

async function start(): Promise<void> {
  const mine = computer("mine");
  const app = await open(build, mine);
  await step("an empty home", async () => terminal(app.page));
  await step("a browser by the app's own invite, in one step", async () => {
    const answer = await ownInvite(app.page);
    need("the app gave no invite", typeof answer.offer?.phoneLink === "string");
    const page = await browser(`${origin}/pair${new URL(String(answer.offer.phoneLink)).hash}`);
    await paired(page);
    const said = await terminal(page);
    return said;
  });
  await app.quit();
}

/** The release before is in use beside a host that runs by itself, and that host becomes the build's, as its own update does it. */
async function serviceUpdated(): Promise<void> {
  const own = computer("own");
  let host = await service(old, own);
  let app = await open(before, own);
  let phone: Page | undefined;
  if (WINDOWS) await step("the app of the release before says what it cannot do", () => saysAnotherRuns(app.page));
  await step("before: the app and a phone-size browser use the host of the release before", async () => {
    const said = WINDOWS ? "the browser alone" : await terminal(app.page);
    const link = WINDOWS
      ? (await invite(old, own)).link
      : `${origin}/pair${new URL(String((await ownInvite(app.page)).offer.phoneLink)).hash}`;
    phone = await browser(link, true);
    await paired(phone);
    await phoneTerminal(phone);
    return `${said}; ${(await command(old, own, "devices", "list")).text}`;
  });
  await host.stop();
  host = await service(now, own);
  tell(`the host is now ${spawnSync(now, ["--version"], { encoding: "utf8" }).stdout.trim()} of the build`);
  await step("the open app goes on by itself", async () => {
    if (WINDOWS) return saysAnotherRuns(app.page);
    const since = Date.now();
    await app.page.getByText("Connected", { exact: true }).first().waitFor({ timeout: 60_000 });
    const said = await terminal(app.page);
    await shoot(app.page, "a");
    return `${said}, ${Math.round((Date.now() - since) / 1000)} s after the new host listened`;
  });
  await step("the open phone-size browser goes on by itself", async () => {
    if (phone === undefined) throw new Error("no phone");
    const page = phone;
    const pane = page.locator("[data-terminal]").filter({ visible: true }).first();
    const [since, seen] = [Date.now(), new Set<string>()];
    for (let tries = 1; Date.now() - since < 180_000; tries += 1) {
      const held = page.locator("[data-held-input]");
      if (await held.isVisible()) {
        seen.add(`held after ${((Date.now() - since) / 1000).toFixed(0)} s, Type on pressed`);
        await held.getByRole("button", { name: "Type on", exact: true }).click();
      }
      for (const said of await page.getByRole("status").filter({ visible: true }).allInnerTexts())
        if (said.trim() !== "") seen.add(said.slice(0, 80));
      await pane.getByRole("textbox").focus();
      words += 1;
      await page.keyboard.type(sum(words));
      await page.keyboard.press("Enter");
      const answered = await pane
        .getByText(`word${words}-42`)
        .first()
        .waitFor({ timeout: 3_000 })
        .then(
          () => true,
          () => false,
        );
      if (answered)
        return `answered after ${((Date.now() - since) / 1000).toFixed(1)} s, try ${tries}; it said meanwhile: ${[...seen].join(" // ") || "nothing"}`;
    }
    await shoot(page, "phone");
    throw new Error(
      `no answer in 180 s; it said: ${[...seen].join(" // ")} | shows: ${(await page.locator("body").innerText()).slice(0, 500)}`,
    );
  });
  await step("the phone-size browser after a reload", async () => {
    if (phone === undefined) throw new Error("no phone");
    await phone.reload();
    return phoneTerminal(phone);
  });
  await app.quit();
  await step("the app quit and opened again", async () => {
    app = await open(before, own);
    const said = await beside(app.page);
    need(`it asked again: ${said}`, WINDOWS || said.includes("no first screen"));
    await shoot(app.page, "again");
    await app.quit();
    return `${said}; ${(await command(now, own, "devices", "list")).text}`;
  });
  await host.stop();
}
/**
 * On Windows the app cannot ask a host that runs by itself for an invite (its control socket is no named pipe), in this
 * release as in those before: it says so and starts no second host.
 */
async function saysAnotherRuns(page: Page): Promise<string> {
  const use = page.getByRole("button", { name: "Use this computer" });
  const says = page.locator("[data-host-start-code]");
  await use
    .or(says)
    .first()
    .waitFor({ timeout: 60_000 })
    .catch((error: unknown) => missing(page, error));
  if (!(await says.isVisible())) await use.click();
  await says
    .first()
    .waitFor({ timeout: 60_000 })
    .catch((error: unknown) => missing(page, error));
  const text = (await says.first().locator("xpath=..").innerText()).replaceAll(/\s+/g, " ");
  await shoot(page, `beside-${(shots += 1)}`);
  need(`it says something else: ${text}`, text.includes("Another Doriterm host is already running on this computer."));
  return `unchanged, #5370: it says: ${text}`;
}
const beside = async (page: Page): Promise<string> => (WINDOWS ? saysAnotherRuns(page) : terminal(page));
/** A command in a terminal at phone size. */
async function phoneTerminal(page: Page): Promise<string> {
  const pane = page.locator("[data-terminal]").filter({ visible: true }).first();
  const fresh = page.getByRole("banner").getByRole("button", { name: "New tab" });
  await pane.or(fresh).first().waitFor({ timeout: 40_000 });
  if (!(await pane.isVisible())) await fresh.click();
  await pane.waitFor({ timeout: 30_000 });
  onlyOurRelay();
  await pane.getByRole("textbox").focus();
  words += 1;
  await page.keyboard.type(sum(words));
  await page.keyboard.press("Enter");
  await pane.getByText(`word${words}-42`).first().waitFor({ timeout: 40_000 });
  return "a command answered at phone size";
}

async function update(): Promise<void> {
  const mine = computer("mine");
  let page: Page | undefined;
  await step("before: the release before, a browser and a machine", async () => {
    const app = await open(before, mine);
    const said = await terminal(app.page);
    const pair = await invite(old, mine);
    page = await browser(pair.link);
    await paired(page);
    await terminal(page);
    const mesh = await command(old, mine, "mesh", "pair", "--auto", "--no-qr");
    await join2(old, "member", /(?:doriface|https?):\/\/pair\S+/.exec(mesh.text)?.[0] ?? "");
    for (let tries = 0; !(await members(old, mine)).includes("member"); tries += 1) {
      need("the member stands in the mesh", tries < 30);
      await Bun.sleep(500);
    }
    await app.quit();
    return said;
  });
  await step("after: the build on the same state", async () => {
    const app = await open(build, mine);
    const said = await terminal(app.page);
    need("the first screen came back", said.includes("no first screen"));
    if (page === undefined) throw new Error("no browser from before");
    await page.reload();
    const web2 = await terminal(page);
    need("the member is gone", (await members(now, mine)).includes("member"));
    const notices = await app.page.locator("[data-mesh-notice]").count();
    await shoot(app.page, "after");
    await app.quit();
    return `the app: ${said}; the browser: ${web2}; the member is there; notices: ${notices}`;
  });
  await step("the build beside a host of the release before", async () => {
    const own = computer("sa");
    const host = await service(old, own);
    const app = await open(build, own);
    const said = await beside(app.page);
    await app.quit();
    await host.stop();
    return said;
  });
  await step("the release before beside its own host", async () => {
    const own = computer("sc");
    const host = await service(old, own);
    const app = await open(before, own);
    const said = await beside(app.page);
    await app.quit();
    await host.stop();
    return said;
  });
}

try {
  await (part === "update" ? update() : part === "service" ? serviceUpdated() : start());
} catch (error) {
  missed += 1;
  tell(`MISSED the walk itself | ${String(error)}`);
} finally {
  for (const end of ends.toReversed())
    await Promise.resolve(end()).catch((error: unknown) => tell(`left: ${String(error)}`));
  await chrome?.close();
  await bridge.stop();
  await relay.stop();
  await web.stop(true);
  rmSync(root, { recursive: true, force: true });
}
tell(missed === 0 ? "ALL PASS" : `${missed} MISSED`);
process.exit(missed === 0 ? 0 : 1);
