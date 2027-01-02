import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { AppImageUpdater } from "electron-updater/out/AppImageUpdater";
import type { UpdateStatus } from "@doriface/protocol/desktop";
import { RETRY_MS, STALL_MS, UpdateWatch } from "../src/main/updater.ts";

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((clean) => clean()));

const fileOf = (version: string): string => `Doriterm-${version}-x86_64.AppImage`;
const bytesOf = (version: string): Buffer => Buffer.from(`the AppImage of ${version}`.repeat(64));

/**
 * electron-updater itself on Linux, with its check, its download over HTTP and its cache on disk, against a feed on this
 * computer whose release the test moves. Only the installer's start is left out: `installed` holds what it was handed.
 */
async function computer({ skipped }: { skipped?: string } = {}) {
  const root = mkdtempSync(join(tmpdir(), "newer-release-"));
  const feed: {
    version: string;
    broken: boolean;
    offline: boolean;
    forged: boolean;
    floor?: string;
    stuck?: Promise<void>;
  } = {
    version: "0.1.4",
    broken: false,
    offline: false,
    forged: false,
  };
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const name = basename(new URL(request.url).pathname);
      if (name.endsWith(".yml")) {
        if (feed.offline) return new Response("offline", { status: 503 });
        const [file, bytes] = [fileOf(feed.version), bytesOf(feed.version)];
        const sha512 = createHash("sha512").update(bytes).digest("base64");
        const entry = `url: ${file}\n    sha512: ${sha512}\n    size: ${bytes.length}`;
        const floor = feed.floor === undefined ? "" : `minimumVersion: ${feed.floor}\n`;
        return new Response(
          `${floor}version: ${feed.version}\nfiles:\n  - ${entry}\npath: ${file}\nsha512: ${sha512}\n`,
        );
      }
      await feed.stuck;
      const version = /^Doriterm-(.+)-x86_64\.AppImage$/.exec(name)?.[1];
      if (version === undefined || feed.broken) return new Response("gone", { status: 404 });
      return new Response(new Uint8Array(bytesOf(version)));
    },
  });
  // The AppImage that runs, which electron-updater reads to download one.
  const running = process.env["APPIMAGE"];
  process.env["APPIMAGE"] = join(root, fileOf("0.1.3"));
  cleanups.push(() => {
    if (running === undefined) delete process.env["APPIMAGE"];
    else process.env["APPIMAGE"] = running;
    void server.stop(true);
    rmSync(root, { recursive: true, force: true });
  });
  const updater = new AppImageUpdater(null, {
    version: "0.1.3",
    name: "Doriterm",
    isPackaged: true,
    appUpdateConfigPath: join(root, "app-update.yml"),
    userDataPath: root,
    baseCachePath: root,
    whenReady: () => Promise.resolve(),
    relaunch: () => undefined,
    quit: () => undefined,
    onQuit: () => undefined,
  });
  await Bun.write(
    join(root, "app-update.yml"),
    "provider: generic\nurl: http://127.0.0.1\nupdaterCacheDirName: updates\n",
  );
  updater.logger = null;
  updater.disableDifferentialDownload = true;
  const installed: string[] = [];
  Object.assign(updater, {
    // Off an AppImage it checks nothing.
    isUpdaterActive: () => true,
    // Electron's own network stack, which a test has none of.
    httpExecutor: {
      request: async (options: { protocol: string; hostname: string; port: string; path: string }) => {
        const response = await fetch(`${options.protocol}//${options.hostname}:${options.port}${options.path}`);
        if (!response.ok) throw new Error(`the feed answered HTTP ${response.status}`);
        return response.text();
      },
      download: async (url: URL, destination: string) => {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`${basename(url.pathname)} answered HTTP ${response.status}`);
        await Bun.write(destination, await response.bytes());
      },
    },
    doInstall: () => {
      installed.push(readFileSync(Reflect.get(updater, "installerPath") as string, "utf8").slice(0, 21));
      // The app would quit now: it runs on, as nothing here is an app.
      return false;
    },
  });
  const checks: Promise<unknown>[] = [];
  const ask = updater.checkForUpdates.bind(updater);
  updater.checkForUpdates = () => {
    const asked = ask();
    checks.push(asked);
    return asked;
  };
  const files: string[] = [];
  const withdrawn: string[] = [];
  const seen: { readonly state: UpdateStatus["state"]; readonly heard: () => void }[] = [];
  const timers: { readonly run: () => void; readonly ms: number; live: boolean }[] = [];
  const updates = new UpdateWatch(updater, {
    currentVersion: "0.1.3",
    channel: "stable",
    origin: server.url.origin,
    ...(skipped === undefined ? {} : { skipped }),
    onReady: () => undefined,
    onWithdrawn: ({ version }) => withdrawn.push(version),
    onStatus: (status) => {
      for (const wait of seen.filter(({ state }) => state === status.state)) {
        seen.splice(seen.indexOf(wait), 1);
        wait.heard();
      }
    },
    log: () => undefined,
    timer: (run, ms) => {
      const timer = { run, ms, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
    verify: async ({ file }) => {
      files.push(file);
      if (feed.forged) throw new Error("sha256 checksum mismatch");
    },
  });
  /** Resolves the next time the watch enters or repeats `state`. */
  const next = (state: UpdateStatus["state"]) => new Promise<void>((heard) => seen.push({ state, heard }));
  const fire = (which: readonly number[]): number[] => {
    const due = timers.filter(({ live, ms }) => live && which.includes(ms));
    for (const timer of due) {
      timer.live = false;
      timer.run();
    }
    return due.map(({ ms }) => ms);
  };
  /** The check that is out has its answer, and the watch has heard it. */
  const answered = async (): Promise<void> => {
    await Promise.allSettled(checks);
    await new Promise((resolve) => setImmediate(resolve));
  };
  const first = next("ready");
  updates.start();
  await first;
  await answered();
  return { updates, feed, files, withdrawn, installed, next, fire, answered, checks };
}

describe("a newer release comes out while one waits for its restart (#5747)", () => {
  test("the next check fetches it, and one restart installs it instead of the one before", async () => {
    const { updates, feed, files, withdrawn, installed, next } = await computer();
    expect(updates.status).toEqual({ state: "ready", version: "0.1.4" });
    feed.version = "0.1.5";
    const ready = next("ready");
    updates.check();
    await ready;
    expect(updates.status).toEqual({ state: "ready", version: "0.1.5" });
    // electron-updater keeps one release: the file of the one before is gone.
    expect(files.map((file) => [basename(file), existsSync(file)])).toEqual([
      [fileOf("0.1.4"), false],
      [fileOf("0.1.5"), true],
    ]);
    updates.install();
    expect({ withdrawn, installed }).toEqual({ withdrawn: ["0.1.4"], installed: ["the AppImage of 0.1.5"] });
  });

  test("when its download fails, the lost file is not offered or installed, and a check soon after fetches it again", async () => {
    const { updates, feed, files, installed, next, fire } = await computer();
    Object.assign(feed, { version: "0.1.5", broken: true });
    const failed = next("failed");
    updates.check();
    await failed;
    expect(updates.status).toMatchObject({ state: "failed", reason: "download" });
    expect(files.map((file) => existsSync(file))).toEqual([false]);
    expect({ offered: updates.ready, installing: updates.install() }).toEqual({ offered: null, installing: false });
    updates.quitting(0);
    expect(installed).toEqual([]);
    feed.broken = false;
    const ready = next("ready");
    expect(fire(RETRY_MS)).toEqual([60_000]);
    await ready;
    updates.install();
    expect({ status: updates.status, installed }).toEqual({
      status: { state: "ready", version: "0.1.5" },
      installed: ["the AppImage of 0.1.5"],
    });
  });

  test("a download that fails every time is asked for again soon only once, then with the usual checks", async () => {
    const { updates, feed, next, fire } = await computer();
    Object.assign(feed, { version: "0.1.5", broken: true });
    const failed = next("failed");
    updates.check();
    await failed;
    const again = next("failed");
    expect(fire(RETRY_MS)).toHaveLength(1);
    await again;
    expect(fire(RETRY_MS)).toEqual([]);
    feed.broken = false;
    const ready = next("ready");
    updates.check();
    await ready;
    expect(updates.status).toEqual({ state: "ready", version: "0.1.5" });
  });

  test("a download that stalls and then fails is asked for again, too", async () => {
    const { updates, feed, next, fire } = await computer();
    const stuck = Promise.withResolvers<void>();
    Object.assign(feed, { version: "0.1.5", broken: true, stuck: stuck.promise });
    const downloading = next("downloading");
    updates.check();
    await downloading;
    expect(fire([STALL_MS])).toHaveLength(1);
    expect(updates.status).toMatchObject({ state: "failed", reason: "stalled" });
    const failed = next("failed");
    stuck.resolve();
    await failed;
    expect(updates.status).toMatchObject({ state: "failed", reason: "download" });
    expect(fire(RETRY_MS)).toHaveLength(1);
  });

  test("a download that fails its verification after a check has failed leaves one check to be made again", async () => {
    const { updates, feed, next, fire, answered } = await computer();
    const stuck = Promise.withResolvers<void>();
    Object.assign(feed, { version: "0.1.5", stuck: stuck.promise, forged: true });
    const downloading = next("downloading");
    updates.check();
    await downloading;
    await answered();
    fire([STALL_MS]);
    feed.offline = true;
    const unanswered = next("failed");
    updates.check();
    await unanswered;
    await answered();
    expect(updates.status).toMatchObject({ state: "failed", reason: "check" });
    const failed = next("failed");
    stuck.resolve();
    await failed;
    expect(updates.status).toMatchObject({ state: "failed", reason: "download" });
    expect(fire(RETRY_MS)).toHaveLength(1);
  });

  const unmoved: [string, { version?: string; offline?: boolean; floor?: string }][] = [
    ["offers the same release", {}],
    ["was moved back to an older one", { version: "0.1.3" }],
    ["was moved back to one between", { version: "0.1.4-beta.1" }],
    ["cannot be reached", { version: "0.1.5", offline: true }],
    ["offers one this version is too old for", { version: "0.1.5", floor: "0.1.4" }],
    ["offers one that did not start here", { version: "0.1.6" }],
  ];
  test.each(unmoved)("a feed that %s leaves the staged release ready, and it installs", async (_what, now) => {
    const { updates, feed, files, withdrawn, installed, answered, checks } = await computer({ skipped: "0.1.6" });
    Object.assign(feed, now);
    updates.check();
    expect({ asked: checks.length, status: updates.status.state }).toEqual({ asked: 2, status: "ready" });
    await answered();
    expect({ status: updates.status, withdrawn, kept: files.map((file) => existsSync(file)) }).toEqual({
      status: { state: "ready", version: "0.1.4" },
      withdrawn: [],
      kept: [true],
    });
    updates.install();
    expect(installed).toEqual(["the AppImage of 0.1.4"]);
  });

  test("an answer that arrives once the staged release installs leaves the installer its file, and no check starts", async () => {
    const { updates, feed, files, withdrawn, answered, checks } = await computer();
    feed.version = "0.1.5";
    updates.check();
    expect(updates.install()).toBe(true);
    await answered();
    updates.check();
    expect({ checks: checks.length, withdrawn, kept: files.map((file) => existsSync(file)) }).toEqual({
      checks: 2,
      withdrawn: [],
      kept: [true],
    });
  });
});
