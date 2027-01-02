import { describe, expect, test } from "bun:test";
import electronUpdater from "electron-updater";
import { AppImageUpdater } from "electron-updater/out/AppImageUpdater";
import type { UpdateStatus } from "@doriface/protocol/desktop";
import { type Updater, UpdateWatch } from "../src/main/updater.ts";

const STABLE = { version: "2.0.0", downloadedFile: "/tmp/doriterm-2.0.0.zip" };
const BETA = { version: "2.1.0-beta.1", downloadedFile: "/tmp/doriterm-2.1.0-beta.1.zip" };

type Call = PromiseWithResolvers<unknown>;

/**
 * A watch on the stable channel over an electron-updater that runs one check and one download at a time, as the real one
 * does: asked again while one runs, it answers with that one. Its answers and each verification are settled by hand.
 */
function watch() {
  const listeners = new Map<string, ((value: never) => void)[]>();
  const checks: { readonly call: Call; readonly feed: string }[] = [];
  const downloads: { readonly call: Call; cancelled: boolean }[] = [];
  let [checking, downloading]: (Call | undefined)[] = [];
  let feed = "";
  let installs = 0;
  const emit = (event: string, value?: unknown): void => {
    for (const listener of listeners.get(event) ?? []) listener(value as never);
  };
  const updater: Updater = {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    disableWebInstaller: false,
    on(event: string, listener: (value: never) => void) {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      return updater;
    },
    setFeedURL: ({ url }) => {
      feed = url.split("/").at(-1) ?? "";
    },
    checkForUpdates() {
      if (checking !== undefined) return checking.promise;
      const call: Call = Promise.withResolvers();
      checking = call;
      checks.push({ call, feed });
      return call.promise;
    },
    downloadUpdate(cancellation) {
      if (downloading !== undefined) return downloading.promise;
      const call: Call = Promise.withResolvers();
      downloading = call;
      const entry = { call, cancelled: false };
      downloads.push(entry);
      if (cancellation !== undefined)
        cancellation.cancel = () => {
          entry.cancelled = true;
        };
      return call.promise;
    },
    quitAndInstall() {
      installs += 1;
    },
  };
  const timers: { readonly run: () => void; live: boolean }[] = [];
  const verifications: Call[] = [];
  const ready: unknown[] = [];
  const updates = new UpdateWatch(updater, {
    currentVersion: "1.0.0",
    channel: "stable",
    onReady: (release) => ready.push(release),
    onStatus: () => undefined,
    log: () => undefined,
    cancellation: () => ({ cancel: () => undefined }),
    timer: (run) => {
      const timer = { run, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
    verify: async () => {
      const call: Call = Promise.withResolvers();
      verifications.push(call);
      await call.promise;
    },
  });
  /** The check that is out ends, after its answer event; electron-updater is free for the next one by then. */
  const answered = async (event: string, value?: unknown): Promise<void> => {
    const call = checking;
    checking = undefined;
    emit(event, value);
    call?.resolve(null);
    await settled();
  };
  /** The transfer ends: with its file, or with an error it tells of by its event first. */
  const transferred = async (file: typeof STABLE | Error): Promise<void> => {
    const call = downloading;
    emit(file instanceof Error ? "error" : "update-downloaded", file);
    downloading = undefined;
    if (file instanceof Error) call?.reject(file);
    else call?.resolve([]);
    await settled();
  };
  const stall = (): void => timers.filter((timer) => timer.live).forEach((timer) => timer.run());
  const feeds = (): string[] => checks.map((check) => check.feed);
  updates.start();
  return { updates, answered, transferred, stall, feeds, downloads, verifications, ready, installs: () => installs };
}

/** Every reaction to a promise just settled has run. */
const settled = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const CHECKING: UpdateStatus = { state: "checking" };

describe("UpdateWatch: a channel left while its update is under way (#5167)", () => {
  test("a check that is still out when the stalled download fails is not taken for the chosen channel's", async () => {
    const w = watch();
    await w.answered("update-available", { version: STABLE.version });
    w.stall();
    w.updates.check();
    await w.transferred(new Error("net::ERR_CONNECTION_RESET"));
    expect(w.updates.status).toEqual(CHECKING);
    w.updates.setChannel("beta");
    await w.answered("update-available", { version: STABLE.version });
    expect({ feeds: w.feeds(), downloads: w.downloads.length, status: w.updates.status }).toEqual({
      feeds: ["stable", "stable", "beta"],
      downloads: 1,
      status: CHECKING,
    });
    await w.answered("update-available", { version: BETA.version });
    expect(w.updates.status).toEqual({ state: "downloading", version: BETA.version, percent: 0 });
  });

  test("a download is stopped, and the chosen channel is checked once it has ended", async () => {
    const w = watch();
    await w.answered("update-available", { version: STABLE.version });
    w.updates.setChannel("beta");
    expect({ cancelled: w.downloads[0]?.cancelled, feeds: w.feeds(), status: w.updates.status }).toEqual({
      cancelled: true,
      feeds: ["stable"],
      status: { state: "idle" },
    });
    await w.transferred(new Error("cancelled"));
    expect({ feeds: w.feeds(), status: w.updates.status }).toEqual({ feeds: ["stable", "beta"], status: CHECKING });
    await w.answered("update-available", { version: BETA.version });
    await w.transferred(BETA);
    w.verifications[0]?.resolve(null);
    await settled();
    expect({ ready: w.ready, status: w.updates.status }).toEqual({
      ready: [{ version: BETA.version }],
      status: { state: "ready", version: BETA.version },
    });
  });

  test("a download that finishes all the same is not verified, offered or installed on quit", async () => {
    const w = watch();
    await w.answered("update-available", { version: STABLE.version });
    w.updates.setChannel("beta");
    await w.transferred(STABLE);
    w.updates.quitting(0);
    expect({
      verified: w.verifications.length,
      ready: w.ready,
      installs: w.installs(),
      feeds: w.feeds(),
      status: w.updates.status,
    }).toEqual({ verified: 0, ready: [], installs: 0, feeds: ["stable", "beta"], status: CHECKING });
  });

  test.each(["passes", "fails"])("a verification that %s after the change offers nothing", async (end) => {
    const w = watch();
    await w.answered("update-available", { version: STABLE.version });
    await w.transferred(STABLE);
    w.updates.setChannel("beta");
    expect(w.feeds()).toEqual(["stable"]);
    if (end === "passes") w.verifications[0]?.resolve(null);
    else w.verifications[0]?.reject(new Error("sha256 checksum mismatch"));
    await settled();
    w.updates.quitting(0);
    expect({ ready: w.ready, installs: w.installs(), feeds: w.feeds(), status: w.updates.status }).toEqual({
      ready: [],
      installs: 0,
      feeds: ["stable", "beta"],
      status: CHECKING,
    });
  });

  test("a check still out when the verification fails is not taken for the chosen channel's", async () => {
    const w = watch();
    await w.answered("update-available", { version: STABLE.version });
    w.stall();
    w.updates.check();
    await w.transferred(STABLE);
    w.verifications[0]?.reject(new Error("sha256 checksum mismatch"));
    await settled();
    w.updates.setChannel("beta");
    await w.answered("update-available", { version: STABLE.version });
    expect({ feeds: w.feeds(), downloads: w.downloads.length, status: w.updates.status }).toEqual({
      feeds: ["stable", "stable", "beta"],
      downloads: 1,
      status: CHECKING,
    });
  });

  test("an offer does not join a download that was stopped, after a change there and back", async () => {
    const w = watch();
    await w.answered("update-available", { version: STABLE.version });
    w.stall();
    w.updates.check();
    w.updates.setChannel("beta");
    w.updates.setChannel("stable");
    await w.answered("update-available", { version: STABLE.version });
    expect({ downloads: w.downloads.length, status: w.updates.status }).toEqual({
      downloads: 1,
      status: { state: "idle" },
    });
    await w.transferred(new Error("cancelled"));
    await w.answered("update-available", { version: STABLE.version });
    expect({ feeds: w.feeds(), downloads: w.downloads.length, status: w.updates.status }).toEqual({
      feeds: ["stable", "stable", "stable"],
      downloads: 2,
      status: { state: "downloading", version: STABLE.version, percent: 0 },
    });
  });

  test("a stalled download does not hold the chosen channel up", async () => {
    const w = watch();
    await w.answered("update-available", { version: STABLE.version });
    w.stall();
    w.updates.setChannel("beta");
    expect(w.downloads[0]?.cancelled).toBe(true);
    await w.transferred(new Error("cancelled"));
    await w.answered("update-available", { version: BETA.version });
    expect({ downloads: w.downloads.length, status: w.updates.status }).toEqual({
      downloads: 2,
      status: { state: "downloading", version: BETA.version, percent: 0 },
    });
  });

  // electron-updater hears of the cancellation only with the next bytes while it downloads the changed parts of a file.
  test("a download that does not end when it is stopped is said to be stalled, and the check follows once it has", async () => {
    const w = watch();
    await w.answered("update-available", { version: STABLE.version });
    w.updates.setChannel("beta");
    expect(w.updates.status).toEqual({ state: "idle" });
    w.stall();
    expect(w.updates.status).toMatchObject({ state: "failed", reason: "stalled" });
    w.updates.check();
    expect({ feeds: w.feeds(), status: w.updates.status.state }).toEqual({ feeds: ["stable"], status: "failed" });
    await w.transferred(new Error("cancelled"));
    expect({ feeds: w.feeds(), status: w.updates.status }).toEqual({ feeds: ["stable", "beta"], status: CHECKING });
    w.stall();
    expect(w.updates.status).toEqual(CHECKING);
  });

  test("going back to the first channel before its download has ended checks it again", async () => {
    const w = watch();
    await w.answered("update-available", { version: STABLE.version });
    w.updates.setChannel("beta");
    w.updates.setChannel("stable");
    await w.transferred(new Error("cancelled"));
    expect({ feeds: w.feeds(), status: w.updates.status }).toEqual({ feeds: ["stable", "stable"], status: CHECKING });
  });

  test("a release already offered stays offered while the chosen channel is checked, and gives way to a newer one there", async () => {
    const w = watch();
    await w.answered("update-available", { version: STABLE.version });
    await w.transferred(STABLE);
    w.verifications[0]?.resolve(null);
    await settled();
    w.updates.setChannel("beta");
    expect({ feeds: w.feeds(), status: w.updates.status }).toEqual({
      feeds: ["stable", "beta"],
      status: { state: "ready", version: STABLE.version },
    });
    await w.answered("update-available", { version: BETA.version });
    expect({ status: w.updates.status, installed: w.updates.install() }).toEqual({
      status: { state: "downloading", version: BETA.version, percent: 0 },
      installed: false,
    });
  });
});

// electron-updater's own check and download run here; only its network is left out: a transfer that never moves, which
// ends as its HTTP requests do, by the cancellation.
test("electron-updater ends a stuck download of the channel left, and downloads the chosen channel's release (#5167)", async () => {
  const updater = new AppImageUpdater(null, {
    version: "1.0.0",
    name: "Doriterm",
    isPackaged: true,
    appUpdateConfigPath: "",
    userDataPath: "",
    baseCachePath: "",
    whenReady: () => Promise.resolve(),
    relaunch: () => undefined,
    quit: () => undefined,
    onQuit: () => undefined,
  });
  updater.logger = null;
  let feed = "";
  const transfers: string[] = [];
  Object.assign(updater, {
    setFeedURL: ({ url }: { url: string }) => {
      feed = url.split("/").at(-1) ?? "";
    },
    getUpdateInfoAndProvider: async () => ({
      info: { version: feed === "beta" ? BETA.version : STABLE.version, files: [] },
      provider: {},
    }),
    // Off an AppImage it checks nothing.
    isUpdaterActive: () => true,
    isUpdateAvailable: async () => true,
    computeRequestHeaders: () => ({}),
    doDownloadUpdate: (options: {
      updateInfoAndProvider: { info: { version: string } };
      cancellationToken: InstanceType<typeof electronUpdater.CancellationToken>;
    }) => {
      transfers.push(options.updateInfoAndProvider.info.version);
      return options.cancellationToken.createPromise(() => undefined);
    },
  });
  const began: (() => void)[] = [];
  const watched = new UpdateWatch(updater, {
    currentVersion: "1.0.0",
    channel: "stable",
    onReady: () => undefined,
    onStatus: (status) => {
      if (status.state === "downloading") began.shift()?.();
    },
    log: () => undefined,
    timer: () => () => undefined,
    cancellation: () => new electronUpdater.CancellationToken(),
    verify: () => Promise.resolve(),
  });
  const nextDownload = () => new Promise<void>((resolve) => began.push(resolve));
  const first = nextDownload();
  watched.start();
  await first;
  const second = nextDownload();
  watched.setChannel("beta");
  await second;
  await settled();
  expect({ transfers, status: watched.status }).toEqual({
    transfers: [STABLE.version, BETA.version],
    status: { state: "downloading", version: BETA.version, percent: 0 },
  });
});
