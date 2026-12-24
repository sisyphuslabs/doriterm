import { signRelease } from "@doriface/crypto";
import { hcTarget } from "@doriface/host/hc-install";
import { _electron as electron, type ElectronApplication, expect, type Page, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  accessSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { Channel } from "../src/shared/bridge.ts";
import { scratchHcSession } from "./hc-session.ts";
import { launchOptions, pressNewTab } from "./launch.ts";
import { E2E_RELEASE_SECRET } from "./release-secret.ts";

/** The real hc the fixture release serves: CI's HC_BIN, else the one installed on this machine. */
const realHc = process.env["HC_BIN"] || join(homedir(), ".local", "bin", "herdr-core");

const runnable = (path: string): boolean => {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** This machine's PATH without any folder that holds an hc, so the app finds none until it installs one. */
const pathWithoutHc = (): string[] =>
  (process.env["PATH"] ?? "")
    .split(delimiter)
    .filter((dir) => dir !== "" && !runnable(join(dir, "hc")) && !runnable(join(dir, "herdr-core")));

/**
 * A release server serving latest.json, its signature and one archive holding the real hc; `sha256` is what the
 * manifest claims, and the archive is sent once `archiveReady` resolves. The signature is by the e2e build's key (scripts/build.ts with DORITERM_E2E_RELEASE_KEYS=1).
 */
async function releaseServer(archive: Buffer, version: string, target: string) {
  const state = { sha256: "0".repeat(64), archiveReady: Promise.resolve() };
  const server: Server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://x").pathname;
    const origin = `http://127.0.0.1:${String((server.address() as { port: number }).port)}`;
    const build = { url: `${origin}/core/${version}/herdr-core-${target}.tar.gz`, sha256: state.sha256 };
    const manifest = JSON.stringify({ version, generation: 1, notes: "fixture", targets: { [target]: build } });
    if (path === "/core/latest.json") {
      response.setHeader("content-type", "application/json");
      response.end(manifest);
    } else if (path === `/core/${version}/manifest.json.sig`) {
      response.end(signRelease(new TextEncoder().encode(manifest), E2E_RELEASE_SECRET));
    } else if (path === `/core/${version}/herdr-core-${target}.tar.gz`) {
      void state.archiveReady.then(() => response.end(archive));
    } else {
      response.statusCode = 404;
      response.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    state,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/** Every alert and install step the page shows from now on, so a screen that came and went is seen too. */
const recordScreens = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const seen = { alerts: [] as string[], steps: [] as string[] };
    Object.assign(window, { seenScreens: seen });
    new MutationObserver(() => {
      for (const alert of document.querySelectorAll("[role=alert]")) seen.alerts.push(alert.textContent ?? "");
      const step = document.querySelector("[data-hc-install-phase]")?.getAttribute("data-hc-install-phase");
      if (step != null && seen.steps.at(-1) !== step) seen.steps.push(step);
    }).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  });

/** Records every install step the main process sends the page from now on, ending with the null that closes them. */
const recordSentSteps = (app: ElectronApplication): Promise<void> =>
  app.evaluate(({ BrowserWindow }, channel) => {
    const sent: unknown[] = [];
    Object.assign(globalThis, { sentSteps: sent });
    for (const { webContents } of BrowserWindow.getAllWindows()) {
      const send = webContents.send.bind(webContents);
      webContents.send = (to: string, ...args: unknown[]) => {
        if (to === channel) sent.push(args[0]);
        send(to, ...args);
      };
    }
  }, Channel.hcInstallPhase);

/** Makes `installAnswered` in the main process: it resolves once the install has been answered. */
const recordInstallAnswer = (app: ElectronApplication): Promise<void> =>
  app.evaluate(({ ipcMain }, channel) => {
    // Electron keeps the handlers of ipcMain.handle here; the app's own one still does the install.
    const handlers = Reflect.get(ipcMain, "_invokeHandlers") as Map<string, (...args: unknown[]) => Promise<unknown>>;
    const install = handlers.get(channel);
    if (install === undefined) throw new Error(`the app handles no ${channel}`);
    const answered = Promise.withResolvers<void>();
    Object.assign(globalThis, { installAnswered: answered.promise });
    handlers.set(channel, (...args) => install(...args).finally(() => answered.resolve()));
  }, Channel.installHc);

/** A computer with no hc anywhere, the release server it would install from, and the app on its first run. */
async function newComputer(
  use: (it: {
    readonly app: ElectronApplication;
    readonly page: Page;
    readonly bin: string;
    readonly serveIntact: () => void;
    /** Keeps the archive back until the returned function is called. */
    readonly holdArchive: () => () => void;
  }) => Promise<void>,
): Promise<void> {
  test.setTimeout(120_000);
  const target = hcTarget(process.platform, process.arch);
  test.skip(
    target === undefined || process.platform === "win32",
    "the fixture archive is a tar.gz of this machine's hc",
  );
  if (target === undefined) return;
  if (!runnable(realHc)) throw new Error(`the install test needs a real hc at ${realHc} (or HC_BIN)`);

  const dir = mkdtempSync(join(tmpdir(), "dd-hc-install-"));
  const home = join(dir, "home");
  const bin = join(home, ".local", "bin");
  mkdirSync(home, { recursive: true });
  // Its own core, state and socket: the installed hc must never reach (or start) this machine's default core.
  const hc = scratchHcSession(realHc);
  const isolated = { ...process.env, ...hc.env };
  const version = execFileSync(realHc, ["--version"], { env: isolated, encoding: "utf8" }).trim().replace(/^hc /, "");

  const build = join(dir, "build");
  mkdirSync(build);
  copyFileSync(realHc, join(build, "herdr-core"));
  execFileSync("tar", ["-czf", join(dir, "hc.tar.gz"), "-C", build, "herdr-core"]);
  const archive = readFileSync(join(dir, "hc.tar.gz"));
  const release = await releaseServer(archive, version, target);

  // A shell that starts clean, as in terminal.e2e.ts.
  writeFileSync(join(home, "clean-shell"), "#!/bin/sh\nexec /bin/bash --noprofile --norc -i\n", { mode: 0o755 });
  const env = Object.fromEntries(
    Object.entries({
      ...isolated,
      HC_BIN: undefined,
      HC_INSTALL_DIR: undefined,
      HC_VERSION: undefined,
      HERDR_RELEASES_URL: release.url,
      HOME: home,
      XDG_CONFIG_HOME: join(dir, "config"),
      XDG_DATA_HOME: join(dir, "data"),
      XDG_CACHE_HOME: join(dir, "cache"),
      DORIFACE_HOST_STATE_DIR: join(dir, "host-state"),
      PATH: [home, ...pathWithoutHc()].join(delimiter),
      SHELL: "clean-shell",
      PS1: "$ ",
      ENV: "",
    }).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  const app = await electron.launch(await launchOptions([`--user-data-dir=${join(dir, "profile")}`], { env }));
  try {
    await use({
      app,
      page: await app.firstWindow(),
      bin,
      serveIntact: () => (release.state.sha256 = createHash("sha256").update(archive).digest("hex")),
      holdArchive: () => {
        const ready = Promise.withResolvers<void>();
        release.state.archiveReady = ready.promise;
        return ready.resolve;
      },
    });
  } finally {
    await app.close();
    await release.close();
    await hc.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Installed, then the host started again on its own: the workspace is there and its terminal attaches. */
async function expectWorkspace(page: Page, bin: string): Promise<void> {
  await pressNewTab(page, { timeout: 45_000 });
  await expect(page.locator('[data-focused="true"] [data-terminal]')).toContainText("$", { timeout: 30_000 });
  expect(readFileSync(join(bin, "herdr-core")).equals(readFileSync(realHc))).toBe(true);
  expect(readlinkSync(join(bin, "hc"))).toBe("herdr-core");
}

test("with no hc anywhere, Use this computer installs it and opens the workspace, with no error and no second click (#4720)", async () => {
  await newComputer(async ({ app, page, bin, serveIntact, holdArchive }) => {
    serveIntact();
    const sendArchive = holdArchive();
    await recordScreens(page);
    await recordSentSteps(app);
    await page.getByRole("button", { name: "Use this computer" }).click();
    // The page draws only the newest of several steps that arrive together, so a step is sure to show only while it lasts.
    await expect(page.locator("[data-hc-install-phase]")).toHaveAttribute("data-hc-install-phase", "download");
    sendArchive();
    await expectWorkspace(page, bin);
    const seen = (await page.evaluate(() => Reflect.get(window, "seenScreens") as unknown)) as {
      alerts: string[];
      steps: string[];
    };
    expect(seen.alerts).toEqual([]);
    expect(seen.steps).toContain("download");
    expect(seen.steps).toContain("install");
    expect(await app.evaluate(() => Reflect.get(globalThis, "sentSteps") as unknown)).toEqual([
      "manifest",
      "signature",
      "download",
      "verify",
      "extract",
      "check",
      "install",
      null,
    ]);
  });
});

test("the page takes every install step before the answer, though both wait for a page that was busy (#4763)", async () => {
  await newComputer(async ({ app, page, bin, serveIntact, holdArchive }) => {
    serveIntact();
    const sendArchive = holdArchive();
    await recordScreens(page);
    await recordInstallAnswer(app);
    await page.getByRole("button", { name: "Use this computer" }).click();
    await expect(page.locator("[data-hc-install-phase]")).toHaveAttribute("data-hc-install-phase", "download");
    // The page is busy from here until the main process has sent the last steps and the answer, so both wait for it.
    const inspector = await page.context().newCDPSession(page);
    await inspector.send("Runtime.enable");
    // Runtime.enable repeats what the page logged before, so only the loop's own line says that it runs.
    const busy = new Promise<void>((resolve) => {
      inspector.on("Runtime.consoleAPICalled", ({ args }) => {
        if (args[0]?.value === "install test: busy") resolve();
      });
    });
    const loop = inspector
      .send("Runtime.evaluate", { expression: "console.log('install test: busy'); for (;;);" })
      .catch(String);
    await busy;
    sendArchive();
    await app.evaluate(() => Reflect.get(globalThis, "installAnswered") as Promise<void>);
    await inspector.send("Runtime.terminateExecution");
    await loop;
    await inspector.detach();
    await expectWorkspace(page, bin);
    const steps = await page.evaluate(() => (Reflect.get(window, "seenScreens") as { steps: string[] }).steps);
    expect(steps.at(-1)).toBe("install");
  });
});

test("a page reloaded during the install joins it when asked again, and shows its steps to the end (#4768)", async () => {
  await newComputer(async ({ app, page, bin, serveIntact, holdArchive }) => {
    serveIntact();
    const sendArchive = holdArchive();
    await recordSentSteps(app);
    const step = page.locator("[data-hc-install-phase]");
    await page.getByRole("button", { name: "Use this computer" }).click();
    await expect(step).toHaveAttribute("data-hc-install-phase", "download");
    await page.reload();
    await recordScreens(page);
    await page.getByRole("button", { name: "Use this computer" }).click();
    await expect(step).toHaveAttribute("data-hc-install-phase", "download");
    sendArchive();
    await expectWorkspace(page, bin);
    const steps = await page.evaluate(() => (Reflect.get(window, "seenScreens") as { steps: string[] }).steps);
    expect(steps.at(-1)).toBe("install");
    // One install ran: its steps, with the one it was in sent again to the page that joined.
    expect(await app.evaluate(() => Reflect.get(globalThis, "sentSteps") as unknown)).toEqual([
      "manifest",
      "signature",
      "download",
      "download",
      "verify",
      "extract",
      "check",
      "install",
      null,
    ]);
  });
});

test("with no hc anywhere, a damaged download is refused with its cause, and Retry install installs a verified one", async () => {
  await newComputer(async ({ page, bin, serveIntact }) => {
    await page.getByRole("button", { name: "Use this computer" }).click();
    const notice = page.getByRole("alert").filter({ hasText: "This computer's host did not start" });
    await expect(notice.locator("[data-host-start-code]")).toHaveAttribute(
      "data-host-start-code",
      "hc-binary-missing",
      {
        timeout: 20_000,
      },
    );

    // The manifest's sha256 is not the archive's: refused, with the cause, and nothing lands in ~/.local/bin.
    const refused = notice.locator("[data-hc-install-error]");
    await expect(refused).toContainText("the download is damaged (checksum mismatch", { timeout: 20_000 });
    expect(existsSync(join(bin, "herdr-core"))).toBe(false);
    await page.screenshot({ path: test.info().outputPath("hc-install-refused.png") });

    serveIntact();
    await notice.getByRole("button", { name: "Retry install" }).click();
    await expectWorkspace(page, bin);
    await page.screenshot({ path: test.info().outputPath("hc-installed-terminal.png") });
  });
});
