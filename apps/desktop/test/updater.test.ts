import { describe, expect, test } from "bun:test";
import type { UpdateStatus } from "@doriface/protocol/desktop";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { releasePublicKey, signRelease } from "@doriface/crypto";
import { isBelow, RETRY_MS, STALL_MS, type Updater, UpdateWatch, type WatchOptions } from "../src/main/updater.ts";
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
  keeper?: WatchOptions["keeper"],
  openInstaller?: WatchOptions["openInstaller"],
) {
  const fake = fakeUpdater(check);
  const timer = manualTimer();
  const statuses: UpdateStatus[] = [];
  const verified: Downloaded[] = [];
  // Resolves once the watch enters `state`: the verification of a download settles on its own schedule.
  const waiting: { state: string; resolve: () => void }[] = [];
  const entered = (state: UpdateStatus["state"]) => new Promise<void>((resolve) => waiting.push({ state, resolve }));
  const ready: unknown[] = [];
  const refused: unknown[] = [];
  const logged: string[] = [];
  const reports: string[] = [];
  const updates = new UpdateWatch(fake.updater, {
    currentVersion: version,
    channel: "stable",
    onReady: (staged) => ready.push(staged),
    onRefused: (release) => refused.push(release),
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
    keeper,
    openInstaller,
  });
  return { ...fake, timer, statuses, ready, refused, logged, reports, updates, verified, entered };
}

/** A watch with a download that never ends by itself: the test decides what it reports. */
function slowWatch() {
  const w = watch();
  w.updater.downloadUpdate = () => new Promise(() => undefined);
  w.updates.start();
  w.emit("update-available", { version: "0.1.17" });
  return w;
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
    expect([w.calls.checks, w.updates.status]).toEqual([2, { state: "ready", version: "0.1.17" }]);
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

  test("an install the system refuses says why and can be asked for again, by the button and on quit", async () => {
    const w = watch();
    const quitAndInstall = w.updater.quitAndInstall.bind(w.updater);
    let refusing = true;
    w.updater.quitAndInstall = (...args) => {
      quitAndInstall(...args);
      // electron-updater's own answer to an AppImage in a folder it may not write to: the event, and no quit.
      if (refusing) w.emit("error", new Error("EACCES: permission denied"));
    };
    w.updates.start();
    w.emit("update-available", { version: "0.1.17" });
    const ready = w.entered("ready");
    w.emit("update-downloaded", DOWNLOADED);
    await ready;
    expect(w.updates.install()).toBe(false);
    expect(w.refused).toEqual([{ version: "0.1.17", message: "EACCES: permission denied" }]);
    expect(w.updates.ready).toEqual({ version: "0.1.17" });
    expect(w.reports.filter((report) => report.includes("installed"))).toEqual([]);
    w.updates.quitting(0);
    refusing = false;
    expect(w.updates.install()).toBe(true);
    expect(w.calls.installs).toBe(3);
  });

  test("an install that throws is refused once with its message, and later errors and requests are heard as before", async () => {
    const w = watch();
    const quitAndInstall = w.updater.quitAndInstall.bind(w.updater);
    let fault: "throw" | "event and throw" | undefined = "throw";
    w.updater.quitAndInstall = (...args) => {
      quitAndInstall(...args);
      if (fault === "event and throw") w.emit("error", new Error("spawn EACCES"));
      if (fault !== undefined) throw new Error("spawn EACCES");
    };
    w.updates.start();
    w.emit("update-available", { version: "0.1.17" });
    const ready = w.entered("ready");
    w.emit("update-downloaded", DOWNLOADED);
    await ready;
    expect(w.updates.install()).toBe(false);
    expect(w.refused).toEqual([{ version: "0.1.17", message: "spawn EACCES" }]);
    // An error that comes after it, from a check that was still out, is not another refusal.
    w.emit("error", new Error("late"));
    expect(w.refused).toHaveLength(1);
    fault = "event and throw";
    expect(w.updates.install(true)).toBe(false);
    expect(w.refused).toHaveLength(2);
    fault = "throw";
    expect(() => w.updates.quitting(0)).not.toThrow();
    fault = undefined;
    expect(w.updates.install()).toBe(true);
    expect(w.calls.installs).toBe(4);
    expect(w.reports.filter((report) => report.includes("installed"))).toEqual(["stable installed"]);
  });

  test("an installer that cannot be opened is refused while the app still runs, and installs once it can", async () => {
    let locked = true;
    const opened: string[] = [];
    const w = watch("0.1.16", undefined, undefined, undefined, undefined, (file) => {
      opened.push(file);
      if (locked) throw new Error("the installer is locked");
    });
    w.updates.start();
    w.emit("update-available", { version: "0.1.17" });
    const ready = w.entered("ready");
    w.emit("update-downloaded", DOWNLOADED);
    await ready;
    expect([w.updates.install(), w.calls.installs]).toEqual([false, 0]);
    expect(w.refused).toEqual([{ version: "0.1.17", message: "the installer is locked" }]);
    w.updates.quitting(0);
    expect(w.calls.installs).toBe(0);
    locked = false;
    expect([w.updates.install(), w.calls.installs]).toEqual([true, 1]);
    expect(opened).toEqual(Array(3).fill(DOWNLOADED.downloadedFile));
  });

  test("an installer that Windows did not start is told after the press, once, and can be asked for again (#5309)", async () => {
    const w = watch("0.1.16");
    w.updates.start();
    w.emit("update-available", { version: "0.1.17" });
    const ready = w.entered("ready");
    w.emit("update-downloaded", DOWNLOADED);
    await ready;
    expect(w.updates.install()).toBe(true);
    w.updates.notStarted("Windows said no");
    w.updates.notStarted("Windows said no");
    expect(w.refused).toEqual([{ version: "0.1.17", message: "Windows said no" }]);
    expect([w.updates.install(), w.calls.installs]).toEqual([true, 2]);
  });

  test("the installed app is kept before the installer runs and put back when it refuses; one that cannot be kept is not installed (#5055)", async () => {
    const steps: string[] = [];
    let room = true;
    const w = watch("0.1.16", undefined, undefined, undefined, {
      keep: (file) => {
        steps.push(`keep for ${file}`);
        if (!room) throw new Error("The update needs 200 MB free in /apps.");
      },
      restore: () => steps.push("restore"),
    });
    const quitAndInstall = w.updater.quitAndInstall.bind(w.updater);
    let refusing = true;
    w.updater.quitAndInstall = (...args) => {
      steps.push("install");
      quitAndInstall(...args);
      if (refusing) w.emit("error", new Error("mv failed"));
    };
    w.updates.start();
    w.emit("update-available", { version: "0.1.17" });
    const ready = w.entered("ready");
    w.emit("update-downloaded", DOWNLOADED);
    await ready;
    const kept = `keep for ${DOWNLOADED.downloadedFile}`;
    expect(w.updates.install()).toBe(false);
    expect(steps.splice(0)).toEqual([kept, "install", "restore"]);
    room = false;
    expect(w.updates.install()).toBe(false);
    expect(steps.splice(0)).toEqual([kept, "restore"]);
    expect(w.refused.at(-1)).toEqual({ version: "0.1.17", message: "The update needs 200 MB free in /apps." });
    room = true;
    refusing = false;
    w.updates.quitting(0);
    expect(steps).toEqual([kept, "install"]);
  });

  test("on a Mac a release Squirrel failed to take is handed over again by Restart to update", async () => {
    const w = watch("0.1.16", undefined, undefined, () => undefined);
    w.updates.start();
    w.emit("update-available", { version: "0.1.17" });
    const ready = w.entered("ready");
    w.emit("update-downloaded", DOWNLOADED);
    await ready;
    w.updates.stageFailed("Squirrel could not read the update");
    // electron-updater's MacUpdater starts Squirrel's fetch from quitAndInstall only while this is off.
    expect([w.updates.status.state, w.updater.autoInstallOnAppQuit]).toEqual(["ready", false]);
    expect(w.updates.install()).toBe(true);
    // The button waits for that fetch; when it fails too, the person hears it and can ask again.
    w.updates.stageFailed("Squirrel could not read the update");
    expect(w.refused).toEqual([{ version: "0.1.17", message: "Squirrel could not read the update" }]);
    expect(w.updates.install()).toBe(true);
  });

  test("on a Mac a first fetch that fails tells nobody, and the next good download installs on quit again", async () => {
    let fetches = 0;
    const w = watch("0.1.16", undefined, undefined, () => {
      fetches += 1;
    });
    w.updates.start();
    w.emit("update-available", { version: "0.1.17" });
    const first = w.entered("ready");
    w.emit("update-downloaded", DOWNLOADED);
    await first;
    w.updates.stageFailed("the fetch failed");
    expect([w.refused, w.updates.ready]).toEqual([[], { version: "0.1.17" }]);
    const second = w.entered("ready");
    w.emit("update-downloaded", { version: "0.1.18", downloadedFile: "/cache/Doriterm-0.1.18-mac.zip" });
    await second;
    expect([w.updates.ready, w.updater.autoInstallOnAppQuit, fetches]).toEqual([{ version: "0.1.18" }, true, 2]);
  });

  test("an error that arrives after the install started does not start a second one", async () => {
    const w = watch();
    w.updates.start();
    w.emit("update-available", { version: "0.1.17" });
    const ready = w.entered("ready");
    w.emit("update-downloaded", DOWNLOADED);
    await ready;
    expect(w.updates.install()).toBe(true);
    w.emit("error", new Error("a check that was still out failed"));
    w.updates.quitting(0);
    expect([w.updates.install(), w.calls.installs, w.refused]).toEqual([false, 1, []]);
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

  test("a first check without an answer is made again soon, and the second one finds the update (#5274)", async () => {
    const w = watch();
    w.updates.start();
    w.emit("error", new Error("net::ERR_CONNECTION_REFUSED"));
    expect(w.timer.live()).toEqual([RETRY_MS[0] ?? 0]);
    w.timer.fire();
    expect(w.calls.checks).toBe(2);
    const ready = w.entered("ready");
    w.emit("update-available", { version: "0.1.17" });
    w.emit("update-downloaded", DOWNLOADED);
    await ready;
    expect(w.ready).toEqual([{ version: "0.1.17" }]);
    expect(w.timer.live()).toEqual([]);
  });

  test("the pauses between unanswered checks grow to an hour, one at a time, and start over after an answer", () => {
    const w = watch();
    const fail = (): void => w.emit("error", new Error("offline"));
    w.updates.start();
    fail();
    const pauses = [w.timer.live()];
    for (let again = 0; again < RETRY_MS.length; again++) {
      w.timer.fire();
      fail();
      pauses.push(w.timer.live());
    }
    expect(pauses).toEqual([...RETRY_MS, RETRY_MS.at(-1) ?? 0].map((ms) => [ms]));
    // A check asked for by hand takes the waiting one's place.
    w.updates.check();
    expect(w.timer.live()).toEqual([]);
    w.emit("update-not-available");
    w.updates.check();
    fail();
    expect(w.timer.live()).toEqual([RETRY_MS[0] ?? 0]);
  });

  test("a release that did not start here is not downloaded again, and the next one is (#5125)", () => {
    const { updater, emit, calls } = fakeUpdater();
    const statuses: UpdateStatus[] = [];
    const updates = new UpdateWatch(updater, {
      currentVersion: "0.1.16",
      channel: "stable",
      skipped: "0.1.17",
      onReady: () => undefined,
      onStatus: (status) => statuses.push(status),
      log: () => undefined,
      verify: async () => undefined,
    });
    updates.start();
    emit("update-available", { version: "0.1.17" });
    expect([calls.downloads, statuses.at(-1)]).toEqual([
      0,
      expect.objectContaining({ state: "failed", reason: "skipped" }),
    ]);
    updates.check();
    emit("update-available", { version: "0.1.18" });
    expect([calls.downloads, statuses.at(-1)?.state]).toEqual([1, "downloading"]);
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

  test("a stalled download that goes on again shows its progress, and the ten minutes start again (#5365)", () => {
    const w = slowWatch();
    w.emit("download-progress", { percent: 40 });
    w.timer.fire();
    expect(w.updates.status).toEqual(expect.objectContaining({ state: "failed", reason: "stalled" }));
    expect(w.timer.live()).toEqual([]);
    w.emit("download-progress", { percent: 41 });
    expect(w.updates.status).toEqual({ state: "downloading", version: "0.1.17", percent: 41 });
    expect(w.timer.live()).toEqual([STALL_MS]);
    w.emit("download-progress", { percent: 60 });
    w.emit("download-progress", { percent: 99.4 });
    expect(w.updates.status).toEqual({ state: "downloading", version: "0.1.17", percent: 99 });
    w.timer.fire();
    expect(w.updates.status).toEqual(expect.objectContaining({ state: "failed", reason: "stalled" }));
  });

  test("a stalled download of a channel left since stays quiet when it reports progress (#5365)", () => {
    const w = slowWatch();
    w.updates.setChannel("beta");
    w.timer.fire();
    const stalled = w.updates.status;
    expect(stalled).toEqual(expect.objectContaining({ state: "failed", reason: "stalled" }));
    w.emit("download-progress", { percent: 50 });
    expect([w.updates.status, w.timer.live()]).toEqual([stalled, []]);
  });

  test("late progress after another failure, or while a check runs, changes nothing (#5365)", () => {
    const broken = slowWatch();
    broken.emit("error", new Error("sha512 checksum mismatch"));
    const failed = broken.updates.status;
    broken.emit("download-progress", { percent: 50 });
    expect([broken.updates.status, broken.timer.live()]).toEqual([failed, []]);

    const checking = slowWatch();
    checking.timer.fire();
    checking.updates.check();
    expect(checking.updates.status).toEqual({ state: "checking" });
    checking.emit("download-progress", { percent: 50 });
    expect(checking.updates.status).toEqual({ state: "checking" });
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
      forged: { "SHA256SUMS.txt": sums, "SHA256SUMS.txt.sig": signRelease(Buffer.from(sums), new Uint8Array(32)) },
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
            trustedKeys: [releasePublicKey(new Uint8Array(32).fill(4))],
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
        // A list that never arrived says nothing about the file; the next check verifies it again without a download.
        expect([name, existsSync(file)]).toEqual([name, name === "none"]);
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

  test.each(["update-not-available", "update-available", "error"])(
    "a channel chosen while a check is out is checked next, and the old channel's %s changes nothing",
    async (answer) => {
      const checks = [Promise.withResolvers<unknown>(), Promise.withResolvers<unknown>()];
      let asked = 0;
      const w = watch("0.1.16", () => checks[asked++]?.promise ?? Promise.resolve());
      w.updates.start();
      w.updates.setChannel("beta");
      const again = w.entered("checking");
      w.emit(answer, answer === "error" ? new Error("offline") : { version: "0.1.17" });
      if (answer === "error") checks[0]?.reject(new Error("offline"));
      else checks[0]?.resolve(null);
      await again;
      expect([w.calls.checks, w.calls.downloads, w.updates.status]).toEqual([2, 0, { state: "checking" }]);
      w.emit("update-not-available");
      expect(w.updates.status).toEqual({ state: "current" });
    },
  );
});

test("a version is below a floor by its numbers, and a prerelease is below its own release and later prereleases", () => {
  const cases: [string, string, boolean][] = [
    ["0.1.9", "0.1.10", true],
    ["0.1.10", "0.1.10", false],
    ["0.2.0", "0.1.10", false],
    ["1.0.0", "0.9.9", false],
    ["0.1.10-rc.1", "0.1.10", true],
    ["0.1.10", "0.1.10-rc.1", false],
    ["0.1.10-beta.2", "0.1.10-beta.10", true],
    ["0.1.10-beta.10", "0.1.10-beta.2", false],
  ];
  for (const [version, floor, below] of cases)
    expect([version, floor, isBelow(version, floor)]).toEqual([version, floor, below]);
});
