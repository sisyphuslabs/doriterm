import { describe, expect, test } from "bun:test";
import type { UpdateStatus } from "../src/shared/update.ts";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { releasePublicKeys } from "@doriface/crypto";
import { releaseSecret, signedFiles } from "@doriface/crypto/testing";
import { isBelow, STALL_MS, type Updater, UpdateWatch } from "../src/main/updater.ts";
import { verifyDownloadedUpdate } from "../src/main/update-verify.ts";

/** electron-updater's autoUpdater as far as the watch uses it: its events are fired by hand. */
function fakeUpdater(check: () => Promise<unknown> = async () => null) {
  const listeners = new Map<string, ((value: never) => void)[]>();
  const calls = { checks: 0, downloads: 0, installs: 0, feeds: [] as string[], installArgs: [] as unknown[][] };
  const updater: Updater = {
    autoDownload: true,
    // electron-updater's default.
    autoInstallOnAppQuit: true,
    // electron-updater's default, which makes it warn on every Windows update (#4089).
    disableWebInstaller: false,
    on(event: string, listener: (value: never) => void) {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      return updater;
    },
    setFeedURL(options) {
      calls.feeds.push(`${options.provider} ${options.url}`);
    },
    async checkForUpdates() {
      calls.checks += 1;
      return check();
    },
    async downloadUpdate() {
      calls.downloads += 1;
      return [];
    },
    quitAndInstall(...args: unknown[]) {
      calls.installs += 1;
      calls.installArgs.push(args);
    },
  };
  const emit = (event: string, value?: unknown): void => {
    for (const listener of listeners.get(event) ?? []) listener(value as never);
  };
  return { updater, emit, calls };
}

/** A timer the test fires by hand: the stall line must not wait ten real minutes. */
function manualTimer() {
  const pending: { run: () => void; ms: number; live: boolean }[] = [];
  const start = (run: () => void, ms: number) => {
    const entry = { run, ms, live: true };
    pending.push(entry);
    return () => {
      entry.live = false;
    };
  };
  const fire = () => pending.filter((entry) => entry.live).forEach((entry) => entry.run());
  return { start, fire, live: () => pending.filter((entry) => entry.live).map((entry) => entry.ms) };
}

interface Downloaded {
  readonly version: string;
  readonly file: string;
}

function watch(
  version = "0.1.16",
  check?: () => Promise<unknown>,
  verify: (update: Downloaded) => Promise<void> = async () => undefined,
  stage?: () => void,
) {
  const fake = fakeUpdater(check);
  const timer = manualTimer();
  const statuses: UpdateStatus[] = [];
  const verified: Downloaded[] = [];
  // Resolves once the watch enters `state`: the verification of a download settles on its own schedule.
  const waiting: { state: string; resolve: () => void }[] = [];
  const entered = (state: UpdateStatus["state"]) => new Promise<void>((resolve) => waiting.push({ state, resolve }));
  const ready: unknown[] = [];
  const logged: string[] = [];
  const reports: string[] = [];
  const updates = new UpdateWatch(fake.updater, {
    currentVersion: version,
    channel: "stable",
    onReady: (staged) => ready.push(staged),
    onStatus: (status) => {
      statuses.push(status);
      for (const wait of waiting.filter((entry) => entry.state === status.state)) wait.resolve();
    },
    log: (line) => logged.push(line),
    report: (attributes) => reports.push(Object.values(attributes).join(" ")),
    timer: timer.start,
    verify: async (update) => {
      verified.push(update);
      await verify(update);
    },
    ...(stage === undefined ? {} : { stage }),
  });
  return { ...fake, timer, statuses, ready, logged, reports, updates, verified, entered };
}

const DOWNLOADED = { version: "0.1.17", downloadedFile: "/cache/pending/Doriterm-0.1.17-x86_64.AppImage" };

describe("UpdateWatch", () => {
  test("it reads get.doriterm.com's stable feed, downloads what is offered and stages it for Restart to update", async () => {
    const w = watch();
    w.updates.start();
    expect(w.updater.autoDownload).toBe(false);
    // Releases are whole NSIS installers, never a web installer (#4089).
    expect(w.updater.disableWebInstaller).toBe(true);
    expect(w.calls.feeds).toEqual(["generic https://get.doriterm.com/desktop/stable"]);
    expect(w.calls.checks).toBe(1);
    expect(w.updates.install()).toBe(false);
    w.emit("update-available", { version: "0.1.17", minimumVersion: "0.1.10" });
    w.emit("download-progress", { percent: 41.6 });
    const ready = w.entered("ready");
    w.emit("update-downloaded", DOWNLOADED);
    await ready;
    expect(w.calls.downloads).toBe(1);
    expect(w.statuses).toEqual([
      { state: "checking" },
      { state: "downloading", version: "0.1.17", percent: 0 },
      { state: "downloading", version: "0.1.17", percent: 42 },
      { state: "ready", version: "0.1.17" },
    ]);
    expect(w.ready).toEqual([{ version: "0.1.17" }]);
    expect(w.timer.live()).toEqual([]);
    w.updates.check();
    expect(w.calls.checks).toBe(1);
    expect(w.updates.install()).toBe(true);
    expect(w.calls.installs).toBe(1);
  });

  test("an automatic install skips the Windows installer's window and relaunches into the release", async () => {
    const w = watch();
    w.updates.start();
    w.emit("update-available", { version: "0.1.17" });
    const ready = w.entered("ready");
    w.emit("update-downloaded", DOWNLOADED);
    await ready;
    expect(w.updates.install(true)).toBe(true);
    expect(w.calls.installArgs).toEqual([[true, true]]);
  });

  test("a staged release stays ready when the stalled transfer it came from finishes again and fails its check", async () => {
    const again = Promise.withResolvers<void>();
    let downloads = 0;
    const w = watch("0.1.16", undefined, () => (++downloads === 1 ? Promise.resolve() : again.promise));
    w.updates.start();
    w.emit("update-available", { version: "0.1.17" });
    w.timer.fire();
    w.updates.check();
    w.emit("update-available", { version: "0.1.17" });
    const ready = w.entered("ready");
    w.emit("update-downloaded", DOWNLOADED);
    await ready;
    w.emit("update-downloaded", DOWNLOADED);
    again.reject(new Error("SHA256SUMS.txt: HTTP 503"));
    await again.promise.catch(() => undefined);
    expect(w.statuses.at(-1)).toEqual({ state: "ready", version: "0.1.17" });
    expect(w.updates.install()).toBe(true);
  });

  test("a second Restart to update while the first installs is refused: one install, one installed report", async () => {
    const w = watch();
    w.updates.start();
    w.emit("update-available", { version: "0.1.17" });
    const ready = w.entered("ready");
    w.emit("update-downloaded", DOWNLOADED);
    await ready;
    expect(w.updates.install()).toBe(true);
    expect(w.updates.install()).toBe(false);
    expect(w.calls.installs).toBe(1);
    expect(w.reports.filter((report) => report.endsWith("installed"))).toEqual(["stable installed"]);
  });

  test("a check that fails has its own line, once, and the next check runs again", async () => {
    const w = watch("0.1.16", async () => {
      throw new Error("latest-linux.yml: 404");
    });
    w.updates.start();
    w.emit("error", new Error("net::ERR_INTERNET_DISCONNECTED"));
    await Bun.sleep(0);
    expect(w.statuses).toEqual([
      { state: "checking" },
      { state: "failed", reason: "check", message: "net::ERR_INTERNET_DISCONNECTED" },
    ]);
    w.updates.check();
    expect(w.calls.checks).toBe(2);
    expect(w.updates.ready).toBeNull();
  });

  test("a build below the feed's floor is told so and downloads nothing", () => {
    const w = watch("0.1.9");
    w.updates.start();
    w.emit("update-available", { version: "0.1.17", minimumVersion: "0.1.10" });
    expect(w.calls.downloads).toBe(0);
    expect(w.statuses.at(-1)).toEqual({
      state: "failed",
      reason: "below-floor",
      message:
        "Doriterm 0.1.9 is older than 0.1.10, the oldest version that can update itself to 0.1.17. Download 0.1.17 from get.doriterm.com.",
    });
  });

  test("a download that stops moving is reported as stalled; progress restarts the clock", () => {
    const w = watch();
    w.updates.start();
    w.emit("update-available", { version: "0.1.17" });
    expect(w.timer.live()).toEqual([STALL_MS]);
    w.emit("download-progress", { percent: 10 });
    expect(w.timer.live()).toEqual([STALL_MS]);
    w.timer.fire();
    expect(w.statuses.at(-1)).toEqual({
      state: "failed",
      reason: "stalled",
      message: "The download of 0.1.17 has made no progress for ten minutes; it keeps waiting on the connection.",
    });
    w.emit("error", new Error("late"));
    expect(w.logged.at(-1)).toBe("update: late");
  });

  test("an error during a download is a download failure, and an up-to-date answer says so", () => {
    const w = watch();
    w.updates.start();
    w.emit("update-not-available");
    expect(w.statuses.at(-1)).toEqual({ state: "current" });
    w.updates.check();
    w.emit("update-available", { version: "0.1.17" });
    w.emit("error", new Error("sha512 checksum mismatch"));
    expect(w.statuses.at(-1)).toEqual({ state: "failed", reason: "download", message: "sha512 checksum mismatch" });
  });

  test("telemetry hears each step once as it is entered, on the channel it ran on, and never a version or message", async () => {
    const w = watch();
    w.updates.start();
    w.emit("update-not-available");
    w.updates.setChannel("beta");
    w.emit("update-available", { version: "0.1.17" });
    w.emit("download-progress", { percent: 10 });
    w.emit("download-progress", { percent: 90 });
    const ready = w.entered("ready");
    w.emit("update-downloaded", DOWNLOADED);
    await ready;
    w.updates.install();
    expect(w.reports).toEqual(["stable up_to_date", "beta available", "beta downloaded", "beta installed"]);
    const failing = watch("0.1.9");
    failing.updates.start();
    failing.emit("update-available", { version: "0.1.17", minimumVersion: "0.1.10" });
    expect(failing.reports).toEqual(["stable failed below_floor"]);
    const broken = watch();
    broken.updates.start();
    broken.emit("update-available", { version: "0.1.17" });
    broken.emit("error", new Error("sha512 checksum mismatch"));
    expect(broken.reports).toEqual(["stable available", "stable failed download"]);
  });

  test("a download that does not match the release's signed checksums is a download failure, never staged or installed on quit", async () => {
    const w = watch("0.1.16", undefined, async () => {
      throw new Error("sha256 checksum mismatch for Doriterm-0.1.17-x86_64.AppImage");
    });
    w.updates.start();
    w.emit("update-available", { version: "0.1.17" });
    const failed = w.entered("failed");
    w.emit("update-downloaded", DOWNLOADED);
    expect(w.statuses.at(-1)?.state).not.toBe("ready");
    expect(w.updater.autoInstallOnAppQuit).toBe(false);
    await failed;
    expect(w.verified).toEqual([{ version: "0.1.17", file: DOWNLOADED.downloadedFile }]);
    expect(w.statuses.at(-1)).toEqual({
      state: "failed",
      reason: "download",
      message: "sha256 checksum mismatch for Doriterm-0.1.17-x86_64.AppImage",
    });
    expect(w.ready).toEqual([]);
    expect(w.updater.autoInstallOnAppQuit).toBe(false);
    w.updates.quitting(0);
    expect([w.updates.install(), w.calls.installs]).toEqual([false, 0]);
  });

  test("a download that matches them is ready as before, and installs when the app quits normally", async () => {
    const w = watch();
    w.updates.start();
    w.emit("update-available", { version: "0.1.17" });
    const ready = w.entered("ready");
    w.emit("update-downloaded", DOWNLOADED);
    await ready;
    expect(w.ready).toEqual([{ version: "0.1.17" }]);
    w.updates.quitting(1);
    expect(w.calls.installs).toBe(0);
    w.updates.quitting(0);
    expect(w.calls.installArgs).toEqual([[true, false]]);
  });

  test("on a Mac a verified download is handed to Squirrel then, as electron-updater would at download time", async () => {
    let staged = 0;
    const w = watch("0.1.16", undefined, undefined, () => (staged += 1));
    w.updates.start();
    w.emit("update-available", { version: "0.1.17" });
    const ready = w.entered("ready");
    w.emit("update-downloaded", DOWNLOADED);
    expect(staged).toBe(0);
    await ready;
    expect([staged, w.updater.autoInstallOnAppQuit]).toEqual([1, true]);
  });

  test("with no signed checksum list, a list whose signature does not verify, or no file, the download fails and is never staged or installed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dd-updater-"));
    const sums = `${new Bun.CryptoHasher("sha256").update("build").digest("hex")}  Doriterm-0.1.17-x86_64.AppImage\n`;
    const served: Record<string, Record<string, string>> = {
      none: {},
      forged: { "SHA256SUMS.txt": sums, ...signedFiles("SHA256SUMS.txt", sums, releaseSecret(0)) },
    };
    try {
      for (const [name, files] of Object.entries(served)) {
        const file = join(dir, "Doriterm-0.1.17-x86_64.AppImage");
        writeFileSync(file, "build");
        let staged = 0;
        const verify = (update: Downloaded) =>
          verifyDownloadedUpdate({
            origin: "https://get.doriterm.com",
            update,
            trustedKeys: releasePublicKeys(releaseSecret(4)),
            fetcher: async (url) => {
              const body = files[url.split("/").at(-1) ?? ""];
              return body === undefined ? new Response("missing", { status: 404 }) : new Response(body);
            },
          });
        const w = watch("0.1.16", undefined, verify, () => (staged += 1));
        w.updates.start();
        w.emit("update-available", { version: "0.1.17" });
        const failed = w.entered("failed");
        w.emit("update-downloaded", { version: "0.1.17", downloadedFile: file });
        expect([name, w.statuses.at(-1)?.state]).not.toEqual([name, "ready"]);
        // oxlint-disable-next-line no-await-in-loop -- the cases share one download path, so they run one after another
        await failed;
        w.updates.quitting(0);
        expect([
          name,
          w.statuses.at(-1)?.state,
          w.ready,
          staged,
          w.updater.autoInstallOnAppQuit,
          w.calls.installs,
        ]).toEqual([name, "failed", [], 0, false, 0]);
        expect(existsSync(file)).toBe(false);
      }
      const nameless = watch();
      nameless.updates.start();
      nameless.emit("update-available", { version: "0.1.17" });
      nameless.emit("update-downloaded", { version: "0.1.17" });
      expect([nameless.statuses.at(-1), nameless.verified]).toEqual([
        { state: "failed", reason: "download", message: "the download of 0.1.17 names no file" },
        [],
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("choosing beta points the feed at the beta channel and checks it at once", () => {
    const w = watch();
    w.updates.start();
    w.emit("update-not-available");
    w.updates.setChannel("beta");
    expect(w.updates.channel).toBe("beta");
    expect(w.calls.feeds.at(-1)).toBe("generic https://get.doriterm.com/desktop/beta");
    expect(w.calls.checks).toBe(2);
  });
});

test("a version is below a floor by its numbers, and a prerelease is below its own release", () => {
  const cases: [string, string, boolean][] = [
    ["0.1.9", "0.1.10", true],
    ["0.1.10", "0.1.10", false],
    ["0.2.0", "0.1.10", false],
    ["1.0.0", "0.9.9", false],
    ["0.1.10-rc.1", "0.1.10", true],
    ["0.1.10", "0.1.10-rc.1", false],
  ];
  for (const [version, floor, below] of cases)
    expect([version, floor, isBelow(version, floor)]).toEqual([version, floor, below]);
});
