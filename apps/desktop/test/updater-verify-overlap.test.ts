import { describe, expect, test } from "bun:test";
import type { UpdateStatus } from "@doriface/protocol/desktop";
import { type Updater, UpdateWatch } from "../src/main/updater.ts";

const RELEASE = { version: "2.0.0", downloadedFile: "/tmp/doriterm-2.0.0.zip" };
const NEWER = { version: "2.1.0", downloadedFile: "/tmp/doriterm-2.1.0.zip" };

/** A call the test never settles: what it found arrives only as an event the test emits. */
const unsettled = (): Promise<unknown> => new Promise(() => undefined);

/**
 * A watch whose download stalled and whose transfer then finished, so its verification is pending under the stalled
 * line, a state that lets a check in. With `checkOut`, that check was asked before the transfer finished. The updater's
 * answers, the stall timer and each verification are settled by hand.
 */
function stalledThenDownloaded({ stage, checkOut = false }: { stage?: () => void; checkOut?: boolean } = {}) {
  const listeners = new Map<string, ((value: never) => void)[]>();
  const calls = { checks: 0, downloads: 0, installs: 0 };
  const updater: Updater = {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    disableWebInstaller: false,
    on(event: string, listener: (value: never) => void) {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      return updater;
    },
    setFeedURL: () => undefined,
    checkForUpdates() {
      calls.checks += 1;
      return unsettled();
    },
    downloadUpdate() {
      calls.downloads += 1;
      return unsettled();
    },
    quitAndInstall() {
      calls.installs += 1;
    },
  };
  const emit = (event: string, value?: unknown): void => {
    for (const listener of listeners.get(event) ?? []) listener(value as never);
  };
  const timers: { run: () => void; live: boolean }[] = [];
  const fireTimers = (): void => timers.filter((timer) => timer.live).forEach((timer) => timer.run());
  const verifications: { promise: Promise<void>; pass: () => void; fail: (error: Error) => void }[] = [];
  const staged: UpdateStatus[] = [];
  const ready: unknown[] = [];
  const waiting: (() => void)[] = [];
  const updates = new UpdateWatch(updater, {
    currentVersion: "1.0.0",
    channel: "stable",
    onReady: (release) => ready.push(release),
    onStatus: (status) => {
      if (status.state !== "ready") return;
      staged.push(status);
      waiting.splice(0).forEach((resolve) => resolve());
    },
    log: () => undefined,
    timer: (run) => {
      const timer = { run, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
    // The promise itself, so the watch's continuation is the first reaction on it and a test's await on it runs after.
    verify: () => {
      const settle: { pass?: () => void; fail?: (error: Error) => void } = {};
      const promise = new Promise<void>((resolve, reject) => {
        settle.pass = resolve;
        settle.fail = reject;
      });
      verifications.push({ promise, pass: () => settle.pass?.(), fail: (error) => settle.fail?.(error) });
      return promise;
    },
    ...(stage === undefined ? {} : { stage }),
  });
  updates.start();
  emit("update-available", { version: RELEASE.version });
  fireTimers();
  if (checkOut) updates.check();
  emit("update-downloaded", RELEASE);
  const failed = async (index: number, reason: string): Promise<void> => {
    const verification = verifications[index];
    verification?.fail(new Error(reason));
    await verification?.promise.catch(() => undefined);
  };
  const verified = async (index: number): Promise<void> => {
    const entered = new Promise<void>((resolve) => waiting.push(resolve));
    verifications[index]?.pass();
    await entered;
  };
  const live = (): number => timers.filter((timer) => timer.live).length;
  return { updates, updater, emit, calls, verifications, verified, failed, staged, ready, live };
}

describe("UpdateWatch: what arrives while a finished download is being verified", () => {
  test("a check asked under the stalled line is skipped while the verification is pending", () => {
    const { updates, calls, verifications } = stalledThenDownloaded();
    expect(updates.status).toMatchObject({ state: "failed", reason: "stalled" });
    updates.check();
    updates.setChannel("beta");
    expect({ checks: calls.checks, downloads: calls.downloads, verifying: verifications.length }).toEqual({
      checks: 1,
      downloads: 1,
      verifying: 1,
    });
  });

  test("a check already out when the transfer finished starts no download of what it offers, the same release or a newer one", async () => {
    const { updates, emit, calls, verifications, verified, live } = stalledThenDownloaded({ checkOut: true });
    expect({ state: updates.status.state, checks: calls.checks }).toEqual({ state: "checking", checks: 2 });
    emit("update-available", { version: RELEASE.version });
    emit("update-available", { version: NEWER.version });
    expect({ downloads: calls.downloads, verifying: verifications.length, armed: live() }).toEqual({
      downloads: 1,
      verifying: 1,
      armed: 0,
    });
    await verified(0);
    expect(updates.status).toEqual({ state: "ready", version: "2.0.0" });
  });

  test("the verified release stays ready when that check then finds nothing newer, and Restart to update installs it", async () => {
    const { updates, emit, calls, verified } = stalledThenDownloaded();
    updates.check();
    await verified(0);
    emit("update-not-available");
    expect(updates.status).toEqual({ state: "ready", version: "2.0.0" });
    expect({ installed: updates.install(), installs: calls.installs }).toEqual({ installed: true, installs: 1 });
  });

  test("it stays ready when that check offers the release again, and nothing is downloaded a second time", async () => {
    const { updates, emit, calls, verified } = stalledThenDownloaded();
    updates.check();
    await verified(0);
    emit("update-available", { version: "2.0.0" });
    expect({ status: updates.status, downloads: calls.downloads }).toEqual({
      status: { state: "ready", version: "2.0.0" },
      downloads: 1,
    });
  });

  // electron-updater answers downloadUpdate with the transfer that still runs, so the newer one would never arrive.
  test("it stays ready when a newer one is offered while its own transfer still ends, and a later check takes that up", async () => {
    const { updates, emit, calls, verified } = stalledThenDownloaded();
    await verified(0);
    updates.check();
    emit("update-available", { version: NEWER.version });
    expect({ status: updates.status, downloads: calls.downloads }).toEqual({
      status: { state: "ready", version: "2.0.0" },
      downloads: 1,
    });
    updates.check();
    expect(calls.checks).toBe(3);
  });

  // A failed verification deletes the file it checked (update-verify.ts), so the same file is never verified twice.
  test("the same file finishing again, during its verification or after it, starts no second verification and stages once", async () => {
    let handedOver = 0;
    const { emit, verifications, verified, staged, ready } = stalledThenDownloaded({
      stage: () => {
        handedOver += 1;
      },
    });
    emit("update-downloaded", RELEASE);
    await verified(0);
    emit("update-downloaded", RELEASE);
    expect({ verifying: verifications.length, handedOver, staged: staged.length, ready }).toEqual({
      verifying: 1,
      handedOver: 1,
      staged: 1,
      ready: [{ version: "2.0.0" }],
    });
  });

  test("when that one verification fails, the release is not offered and nothing installs", async () => {
    const { updates, emit, calls, failed } = stalledThenDownloaded();
    emit("update-downloaded", RELEASE);
    await failed(0, "sha256 checksum mismatch for doriterm-2.0.0.zip");
    updates.quitting(0);
    expect({ status: updates.status, installed: updates.install(), installs: calls.installs }).toEqual({
      status: { state: "failed", reason: "download", message: "sha256 checksum mismatch for doriterm-2.0.0.zip" },
      installed: false,
      installs: 0,
    });
  });
});

// quitAndInstall installs the file electron-updater downloaded last, whatever the watch staged before it.
describe("UpdateWatch: another release finishing after one was staged", () => {
  test("it is not offered while it is checked, and takes the staged release's place once it passes", async () => {
    const { updates, updater, emit, calls, verified, ready } = stalledThenDownloaded({ stage: () => undefined });
    await verified(0);
    expect(updater.autoInstallOnAppQuit).toBe(true);
    emit("update-downloaded", NEWER);
    expect({ status: updates.status, installed: updates.install(), installs: calls.installs }).toEqual({
      status: { state: "downloading", version: "2.1.0", percent: 100 },
      installed: false,
      installs: 0,
    });
    // On macOS electron-updater would hand the unchecked file to Squirrel.Mac.
    expect(updater.autoInstallOnAppQuit).toBe(false);
    await verified(1);
    expect({ status: updates.status, ready }).toEqual({
      status: { state: "ready", version: "2.1.0" },
      ready: [{ version: "2.0.0" }, { version: "2.1.0" }],
    });
  });

  test("when it finishes while the first is still being checked, the first passing stages nothing: only the last file can", async () => {
    const { updates, emit, calls, verifications, verified, ready } = stalledThenDownloaded();
    emit("update-downloaded", NEWER);
    verifications[0]?.pass();
    await verifications[0]?.promise;
    expect({ ready: updates.ready, installed: updates.install(), installs: calls.installs }).toEqual({
      ready: null,
      installed: false,
      installs: 0,
    });
    await verified(1);
    expect({ status: updates.status, ready }).toEqual({
      status: { state: "ready", version: "2.1.0" },
      ready: [{ version: "2.1.0" }],
    });
  });

  test("when it fails its check nothing is offered or installed, on Restart to update or on quit", async () => {
    let handedOver = 0;
    const { updates, emit, calls, verified, failed } = stalledThenDownloaded({
      stage: () => {
        handedOver += 1;
      },
    });
    await verified(0);
    emit("update-downloaded", NEWER);
    await failed(1, "SHA256SUMS.txt for 2.1.0 does not list doriterm-2.1.0.zip");
    updates.quitting(0);
    expect({ state: updates.status.state, installed: updates.install(), installs: calls.installs, handedOver }).toEqual(
      {
        state: "failed",
        installed: false,
        installs: 0,
        handedOver: 1,
      },
    );
  });
});
