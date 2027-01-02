import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { UpdateNotice } from "@doriface/protocol/desktop";
import {
  AutoInstall,
  AWAY_MS,
  clearAttempt,
  COUNTDOWN_MS,
  POLL_MS,
  type InstallAttempt,
  quitAttempt,
  readAttempt,
  refusedAttempt,
  installAlone,
  restartToUpdate,
  saveAutoInstall,
  savedAutoInstall,
  settleAttempt,
  writeAttempt,
} from "../src/main/auto-install.ts";

const dirs: string[] = [];
const scratch = (name: string): string => {
  const dir = mkdtempSync(join(tmpdir(), "dd-auto-install-"));
  dirs.push(dir);
  return join(dir, name);
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const quiet = (): void => undefined;

/** A computer, a switch and a timer the test drives by hand. */
function rig(options: { enabled?: boolean; failed?: string; installs?: boolean } = {}) {
  const state = { enabled: options.enabled ?? true, idle: 0, failed: options.failed };
  const pending: { run: () => void; ms: number; live: boolean }[] = [];
  const notices: UpdateNotice[] = [];
  const installed: string[] = [];
  const auto = new AutoInstall({
    enabled: () => state.enabled,
    idleMs: () => state.idle,
    failedBefore: (version) => version === state.failed,
    install: (version) => {
      installed.push(version);
      return options.installs ?? true;
    },
    notice: (notice) => notices.push(notice),
    timer: (run, ms) => {
      const entry = { run, ms, live: true };
      pending.push(entry);
      return () => {
        entry.live = false;
      };
    },
  });
  const live = () => pending.filter((entry) => entry.live);
  /** Fires the one live timer, as the clock reaching it would. */
  const tick = (): number => {
    const [next, ...rest] = live();
    if (next === undefined || rest.length > 0) throw new Error(`expected one live timer, found ${live().length}`);
    next.live = false;
    next.run();
    return next.ms;
  };
  return { auto, state, notices, installed, live, tick };
}

describe("Install updates automatically", () => {
  test("is off until it is turned on, and reads back what was saved", () => {
    const file = scratch("auto-install.json");
    expect(savedAutoInstall(file)).toBe(false);
    saveAutoInstall(file, true);
    expect(savedAutoInstall(file)).toBe(true);
    saveAutoInstall(file, false);
    expect(savedAutoInstall(file)).toBe(false);
  });

  test("off, a staged release is announced for a restart or the next quit and nothing waits", () => {
    const { auto, notices, live } = rig({ enabled: false });
    auto.ready("0.2.0");
    expect(notices).toEqual([{ kind: "ready", version: "0.2.0", automatic: false }]);
    expect(live()).toEqual([]);
  });

  test("restarts only after AWAY_MS unused and a countdown nobody interrupted", () => {
    const { auto, state, notices, installed, tick } = rig();
    auto.ready("0.2.0");
    expect(notices).toEqual([{ kind: "ready", version: "0.2.0", automatic: true }]);
    state.idle = AWAY_MS - 1;
    expect(tick()).toBe(POLL_MS);
    expect(installed).toEqual([]);
    state.idle = AWAY_MS;
    expect(tick()).toBe(POLL_MS);
    expect(notices.at(-1)).toEqual({ kind: "restarting", version: "0.2.0", seconds: COUNTDOWN_MS / 1000 });
    state.idle = AWAY_MS + COUNTDOWN_MS;
    expect(tick()).toBe(COUNTDOWN_MS);
    expect(installed).toEqual(["0.2.0"]);
  });

  test("input during the countdown puts the restart off and the wait starts over", () => {
    const { auto, state, notices, installed, tick, live } = rig();
    auto.ready("0.2.0");
    state.idle = AWAY_MS;
    tick();
    state.idle = 5_000;
    tick();
    expect(installed).toEqual([]);
    expect(notices.at(-1)).toEqual({ kind: "postponed", version: "0.2.0" });
    expect(live().map((entry) => entry.ms)).toEqual([POLL_MS]);
  });

  test("input early in a countdown whose timer runs late still puts the restart off", () => {
    const { auto, state, notices, installed, tick } = rig();
    auto.ready("0.2.0");
    state.idle = AWAY_MS;
    tick();
    // A key 5 s into the countdown, read by a timer that ran 30 s late: 85 s idle, more than the countdown itself.
    state.idle = COUNTDOWN_MS + 25_000;
    tick();
    expect(installed).toEqual([]);
    expect(notices.at(-1)).toEqual({ kind: "postponed", version: "0.2.0" });
  });

  test("turning it off during the countdown stops the restart and closes the warning", () => {
    const { auto, state, notices, installed, tick, live } = rig();
    auto.ready("0.2.0");
    state.idle = AWAY_MS;
    tick();
    state.enabled = false;
    auto.changed("0.2.0");
    expect(live()).toEqual([]);
    expect(notices.at(-1)).toEqual({ kind: "postponed", version: "0.2.0" });
    expect(installed).toEqual([]);
  });

  test("turning it on with a release already staged starts the wait once", () => {
    const { auto, state, live } = rig({ enabled: false });
    auto.ready("0.2.0");
    state.enabled = true;
    auto.changed("0.2.0");
    auto.changed("0.2.0");
    expect(live().map((entry) => entry.ms)).toEqual([POLL_MS]);
  });

  test("a release that failed to install on its own never restarts the app again", () => {
    const { auto, state, notices, live } = rig({ failed: "0.2.0" });
    auto.ready("0.2.0");
    expect(notices).toEqual([{ kind: "ready", version: "0.2.0", automatic: false }]);
    state.enabled = true;
    auto.changed("0.2.0");
    expect(live()).toEqual([]);
  });

  // The person pressed Restart to update and the system refused it: an automatic install would be refused too (#5168).
  test("a refusal while it waits ends the wait, and that release never restarts the app on its own again", () => {
    const { auto, state, notices, installed, live } = rig();
    auto.ready("0.2.0");
    state.failed = "0.2.0";
    auto.refused("0.2.0");
    expect(live()).toEqual([]);
    expect(notices).toEqual([{ kind: "ready", version: "0.2.0", automatic: true }]);
    auto.changed("0.2.0");
    expect(live()).toEqual([]);
    expect(installed).toEqual([]);
  });

  test("a refusal during the countdown stops the restart and closes the warning", () => {
    const { auto, state, notices, installed, tick, live } = rig();
    auto.ready("0.2.0");
    state.idle = AWAY_MS;
    tick();
    expect(notices.at(-1)).toMatchObject({ kind: "restarting" });
    state.failed = "0.2.0";
    auto.refused("0.2.0");
    expect(live()).toEqual([]);
    expect(notices.at(-1)).toEqual({ kind: "postponed", version: "0.2.0" });
    expect(installed).toEqual([]);
  });

  test("a refusal of another release leaves the wait alone, and a newer one waits as before", () => {
    const { auto, state, live } = rig();
    auto.ready("0.2.0");
    auto.refused("0.1.9");
    expect(live().map((entry) => entry.ms)).toEqual([POLL_MS]);
    state.failed = "0.2.0";
    auto.refused("0.2.0");
    auto.ready("0.3.0");
    expect(live().map((entry) => entry.ms)).toEqual([POLL_MS]);
  });

  test("a newer release taking its place ends the wait and closes its toast, and is waited for once it is ready (#5747)", () => {
    const { auto, notices, installed, live } = rig();
    auto.ready("0.1.4");
    auto.withdrawn("0.1.4");
    expect({ waiting: live().length, last: notices.at(-1) }).toEqual({
      waiting: 0,
      last: { kind: "postponed", version: "0.1.4" },
    });
    auto.ready("0.1.5");
    expect({ waiting: live().length, last: notices.at(-1), installed }).toEqual({
      waiting: 1,
      last: { kind: "ready", version: "0.1.5", automatic: true },
      installed: [],
    });
  });

  test("a newer release taking its place during the countdown stops the restart and closes the warning once (#5747)", () => {
    const { auto, state, notices, installed, live, tick } = rig();
    auto.ready("0.1.4");
    state.idle = AWAY_MS;
    tick();
    expect(notices.at(-1)).toMatchObject({ kind: "restarting" });
    auto.withdrawn("0.1.4");
    expect({ waiting: live().length, closed: notices.filter(({ kind }) => kind === "postponed"), installed }).toEqual({
      waiting: 0,
      closed: [{ kind: "postponed", version: "0.1.4" }],
      installed: [],
    });
  });

  test("an install that finds nothing staged leaves no timer behind", () => {
    const { auto, state, installed, tick, live } = rig({ installs: false });
    auto.ready("0.2.0");
    state.idle = AWAY_MS;
    tick();
    state.idle = AWAY_MS + COUNTDOWN_MS;
    tick();
    expect(installed).toEqual(["0.2.0"]);
    expect(live()).toEqual([]);
  });
});

describe("an automatic install across its restart", () => {
  test("is written before the restart and read back, and clearing it removes the file", () => {
    const file = scratch("auto-install-attempt.json");
    expect(readAttempt(file)).toBeUndefined();
    writeAttempt(file, { from: "0.1.0", to: "0.2.0", failed: false });
    expect(readAttempt(file)).toEqual({ from: "0.1.0", to: "0.2.0", failed: false });
    clearAttempt(file);
    expect(existsSync(file)).toBe(false);
  });

  test("a switch or an attempt that cannot be written says so", () => {
    const unwritable = join(scratch("no-such-folder"), "saved.json");
    expect(saveAutoInstall(unwritable, false, quiet)).toBe(false);
    expect(writeAttempt(unwritable, { from: "0.1.0", to: "0.2.0", failed: false }, quiet)).toBe(false);
    expect(saveAutoInstall(scratch("auto-install.json"), true, quiet)).toBe(true);
  });

  test("a launch on the new release is done with it and says it updated", () => {
    expect(settleAttempt({ from: "0.1.0", to: "0.2.0", failed: false }, "0.2.0")).toEqual({
      keep: undefined,
      notice: { kind: "installed", version: "0.2.0" },
    });
  });

  test("a launch still on the old release keeps it as failed and says so only once", () => {
    const first = settleAttempt({ from: "0.1.0", to: "0.2.0", failed: false }, "0.1.0");
    expect(first).toEqual({
      keep: { from: "0.1.0", to: "0.2.0", failed: true },
      notice: { kind: "not-installed", version: "0.2.0" },
    });
    expect(settleAttempt(first.keep, "0.1.0")).toEqual({ keep: first.keep, notice: undefined });
  });

  test("a launch on any other version, on a release installed by hand after it failed, or with no attempt, drops it quietly", () => {
    const none = { keep: undefined, notice: undefined };
    expect(settleAttempt({ from: "0.1.0", to: "0.2.0", failed: true }, "0.2.0")).toEqual(none);
    expect(settleAttempt({ from: "0.1.0", to: "0.2.0", failed: true }, "0.3.0")).toEqual(none);
    expect(settleAttempt(undefined, "0.2.0")).toEqual(none);
  });
});

/** A run that kept `before`; `install` stands for the updater's answer, and may refuse as it is asked. */
const restarted = (before: InstallAttempt | undefined, install: (refuse: () => void) => boolean) => {
  const file = scratch("auto-install-attempt.json");
  let attempt = before;
  const keep = (next: InstallAttempt | undefined): boolean => {
    attempt = next;
    if (next !== undefined) return writeAttempt(file, next);
    clearAttempt(file);
    return true;
  };
  keep(before);
  const refuse = (): void => void (attempt !== undefined && keep(refusedAttempt(attempt)));
  const began = restartToUpdate({ current: () => attempt, keep }, "0.1.0", "0.2.0", () => install(refuse));
  return { began, saved: readAttempt(file) };
};
const failedAlone: InstallAttempt = { from: "0.1.0", to: "0.2.0", failed: true };
const starts = (): boolean => true;
const neverBegins = (): boolean => false;
const refused = (refuse: () => void): boolean => {
  refuse();
  return false;
};

describe("Restart to update", () => {
  test("a start still on the old release says once that it was not installed (#5099)", () => {
    const { began, saved } = restarted(undefined, starts);
    expect(began).toBe(true);
    expect(saved).toEqual({ from: "0.1.0", to: "0.2.0", failed: false, asked: true });
    expect(settleAttempt(saved, "0.1.0")).toEqual({
      keep: undefined,
      notice: { kind: "not-installed", version: "0.2.0", asked: true },
    });
  });

  test("a start on the new release says nothing: the person was there", () => {
    expect(settleAttempt(restarted(undefined, starts).saved, "0.2.0")).toEqual({ keep: undefined, notice: undefined });
  });

  test("a release that failed on its own stays marked when a restart did not install it either", () => {
    const first = settleAttempt(restarted(failedAlone, starts).saved, "0.1.0");
    expect(first).toEqual({ keep: failedAlone, notice: { kind: "not-installed", version: "0.2.0", asked: true } });
    expect(settleAttempt(first.keep, "0.1.0").notice).toBeUndefined();
  });

  test("a mark on another release says nothing of this one", () => {
    expect(restarted({ ...failedAlone, to: "0.1.5" }, starts).saved?.failed).toBe(false);
  });

  test("an install that a quit began says at the next start why it did not start, and once (#5309)", () => {
    const file = scratch("auto-install-attempt.json");
    writeAttempt(file, quitAttempt(undefined, "0.1.0", "0.2.0", "Windows said no"));
    const notice = { kind: "not-installed", version: "0.2.0", asked: true } as const;
    const first = settleAttempt(readAttempt(file), "0.1.0");
    expect(first).toEqual({ keep: failedAlone, notice: { ...notice, why: "Windows said no" } });
    expect(settleAttempt(first.keep, "0.1.0").notice).toBeUndefined();
    // Windows still asked for the administrator as the app went: only the next start knows how that ended.
    const open = quitAttempt(undefined, "0.1.0", "0.2.0");
    expect(settleAttempt(open, "0.1.0")).toEqual({ keep: undefined, notice });
    expect(settleAttempt(open, "0.2.0")).toEqual({ keep: undefined, notice: undefined });
    expect(settleAttempt(quitAttempt(failedAlone, "0.1.0", "0.2.0"), "0.1.0").keep).toEqual(failedAlone);
  });

  test("a refused restart was told at once and marks the release: the next start says nothing and never installs it on its own (#5168)", () => {
    for (const before of [undefined, failedAlone]) {
      const { began, saved } = restarted(before, refused);
      expect({ began, saved }).toEqual({ began: false, saved: failedAlone });
      expect(settleAttempt(saved, "0.1.0")).toEqual({ keep: failedAlone, notice: undefined });
    }
  });

  test("one that never began, as when a restart is under way, leaves the record as it was", () => {
    const underWay: InstallAttempt = { from: "0.1.0", to: "0.2.0", failed: false, asked: true };
    expect(restarted(underWay, neverBegins)).toEqual({ began: false, saved: underWay });
    expect(restarted(undefined, neverBegins)).toEqual({ began: false, saved: undefined });
  });
});

const byHand: InstallAttempt = { from: "0.1.0", to: "0.2.0", failed: false, asked: true };
const alone = (before: InstallAttempt | undefined, install: () => boolean, recorded = true) => {
  let attempt = before;
  const keep = (next: InstallAttempt | undefined): boolean => ((attempt = next), recorded);
  return { began: installAlone({ current: () => attempt, keep }, "0.1.0", "0.2.0", install), attempt };
};

describe("the restart nobody asked for", () => {
  test("a countdown that ends while an install by hand is under way leaves that one's record (#5168)", () => {
    expect(alone(byHand, neverBegins)).toEqual({ began: false, attempt: byHand });
  });

  test("one that cannot be recorded is not made", () => {
    let asked = 0;
    expect(alone(undefined, () => (asked += 1) > 0, false)).toEqual({ began: false, attempt: undefined });
    expect(asked).toBe(0);
  });

  test("one that begins is on record", () => {
    expect(alone(undefined, starts).attempt).toEqual({ from: "0.1.0", to: "0.2.0", failed: false });
  });
});
