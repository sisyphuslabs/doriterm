// UpdateWatch (apps/desktop/src/main/updater.ts), the class itself, as macOS runs it (a stage option is given), driven
// by a fake electron-updater that keeps 6.8.11's rules: one check and one download in flight, a second call joining the
// one in flight; a check emits its answer and then settles; a download reports progress, then emits update-downloaded
// and resolves, or emits error and rejects; a finished download is forgotten, so a later downloadUpdate reports it
// again. The feed can answer with either of two releases (a newer one published during a stall, or the other channel's).
// As in 6.8.11, downloading a release other than the one in the cache empties the cache first, and quitAndInstall
// installs the file downloaded last. So a staged release is withdrawn as a newer one's download begins (#5747), and what
// the page offers (onReady, onWithdrawn) follows it. The stall timer, the timer that makes a failed check again (told
// apart by their length) and each verify promise are fakes the model holds: a verification settles in its own step, after whatever ran meanwhile, which is the await in #downloaded split into its two halves,
// and one that fails deletes the file it checked, unless the checksum list never arrived, as update-verify.ts does.
import {
  RETRY_MS,
  UpdateWatch,
  isBelow,
  type AvailableUpdate,
  type Updater,
} from "../../apps/desktop/src/main/updater.ts";

type Floor = "none" | "older" | "newer";
type Release = "first" | "second";
type Settle = { readonly resolve: () => void; readonly reject: (error: Error) => void };
type InFlight = Settle & { readonly promise: Promise<unknown> };
type Heard = {
  available: ((info: AvailableUpdate) => void) | undefined;
  notAvailable: (() => void) | undefined;
  progress: ((progress: { readonly percent: number }) => void) | undefined;
  downloaded: ((info: { readonly version: string; readonly downloadedFile: string }) => void) | undefined;
  error: ((error: Error) => void) | undefined;
};

const CURRENT = "1.5.0";
const VERSIONS: Record<Release, string> = { first: "2.0.0", second: "2.1.0" };
const FILES: Record<Release, string> = { first: "/updates/Doriterm-2.0.0.zip", second: "/updates/Doriterm-2.1.0.zip" };
const releaseOf = (version: string): Release => (version === VERSIONS.first ? "first" : "second");
const OLDER_FLOOR = "1.4.0";
const NEWER_FLOOR = "1.6.0";
const FLOORS: Record<Floor, string | undefined> = { none: undefined, older: OLDER_FLOOR, newer: NEWER_FLOOR };
const MAX_CHECKS = 3;

let heard: Heard = {
  available: undefined,
  notAvailable: undefined,
  progress: undefined,
  downloaded: undefined,
  error: undefined,
};
let check: InFlight | undefined;
// `stopped`: told to stop. It still ends in a step of its own, with an error or, too late to stop it, with its file.
let transfer: (InFlight & { readonly release: Release; readonly from: string; readonly stopped: boolean }) | undefined;
let checksAsked = 0;
let offered: Floor | undefined = undefined;
let offeredRelease: Release = "first";
let stallTimers: { readonly run: () => void }[] = [];
let retryTimers: { readonly run: () => void }[] = [];
let verifications: (Settle & { readonly release: Release })[] = [];
let staged = false;
let installs = 0;
let downloadedBelowFloor = false;
// The channel the check in flight reads, and the one the last answer came from.
let askedChannel = "stable";
let answeredChannel = "stable";
let downloadedOtherChannel = false;
// The channel that offered the file quitAndInstall installs, and whether a release of a channel left since was offered.
let installerFrom = "stable";
let stagedOtherChannel = false;
// The update cache: the files on disk, those that passed their check, and the one quitAndInstall installs.
let onDisk: readonly Release[] = [];
let passed: readonly Release[] = [];
let installer: Release | undefined = undefined;
let installedUnverified = false;
let installedMissing = false;
// Whether the system refuses the next install, as it does for an app in a folder the user may not write to.
let refuses: "no" | "by its event" | "by a throw" = "no";
let deadButton = false;
// The release the page offers, and whether one was withdrawn for anything but a newer one.
let shown: string | undefined = undefined;
let withdrawnForNoNewer = false;
let deletedUnderInstaller = false;
// Whether a transfer of the chosen channel that was not told to stop reported progress and the line still said it stalled.
let movedButStalled = false;

const inFlight = (): InFlight => {
  let settle: Settle = { resolve: () => undefined, reject: () => undefined };
  const promise = new Promise<unknown>((resolve, reject) => {
    settle = { resolve: () => resolve(undefined), reject };
  });
  return { promise, resolve: settle.resolve, reject: settle.reject };
};

let updater: Updater = {
  autoDownload: true,
  autoInstallOnAppQuit: true,
  disableWebInstaller: false,
  on: (event: string, listener: (value: never) => void) => {
    if (event === "update-available") heard.available = listener as (info: AvailableUpdate) => void;
    else if (event === "update-not-available") heard.notAvailable = listener as () => void;
    else if (event === "download-progress") heard.progress = listener as Heard["progress"];
    else if (event === "update-downloaded") heard.downloaded = listener as Heard["downloaded"];
    else if (event === "error") heard.error = listener as (error: Error) => void;
  },
  setFeedURL: () => undefined,
  checkForUpdates: () => {
    if (check === undefined) {
      check = inFlight();
      checksAsked += 1;
      askedChannel = watch.channel;
    }
    return check.promise;
  },
  downloadUpdate: () => {
    if (offered === "newer") downloadedBelowFloor = true;
    if (answeredChannel !== watch.channel) downloadedOtherChannel = true;
    if (transfer === undefined) {
      const release = offeredRelease;
      transfer = { ...inFlight(), release, from: answeredChannel, stopped: false };
      if (installs > 0) deletedUnderInstaller = true;
      onDisk = onDisk.filter((held) => held === release);
      passed = passed.filter((held) => held === release);
    }
    return transfer.promise;
  },
  quitAndInstall: () => {
    if (refuses === "by a throw") throw new Error("refused");
    if (refuses === "by its event") {
      heard.error?.(new Error("refused"));
      return;
    }
    installs += 1;
    if (installer === undefined || !onDisk.includes(installer)) installedMissing = true;
    else if (!passed.includes(installer)) installedUnverified = true;
  },
};

let watch = new UpdateWatch(updater, {
  currentVersion: CURRENT,
  channel: "stable",
  onReady: ({ version }) => {
    shown = version;
    if (installerFrom !== watch.channel) stagedOtherChannel = true;
  },
  onWithdrawn: ({ version }) => {
    shown = undefined;
    const status = watch.status;
    if (status.state !== "downloading" || !isBelow(version, status.version)) withdrawnForNoNewer = true;
  },
  onStatus: () => undefined,
  log: () => undefined,
  cancellation: () => ({
    cancel: () => {
      if (transfer !== undefined) transfer = { ...transfer, stopped: true };
    },
  }),
  timer: (run, ms) => {
    const timer = { run };
    if (RETRY_MS.includes(ms)) {
      retryTimers = [...retryTimers, timer];
      return () => {
        retryTimers = retryTimers.filter((other) => other !== timer);
      };
    }
    stallTimers = [...stallTimers, timer];
    return () => {
      stallTimers = stallTimers.filter((other) => other !== timer);
    };
  },
  verify: (update) =>
    new Promise<void>((resolve, reject) => {
      verifications = [...verifications, { resolve, reject, release: releaseOf(update.version) }];
    }),
  stage: () => {
    staged = true;
  },
});
watch.start();

const answered = (answer: () => void, fails: boolean) => {
  const asked = check;
  if (asked === undefined) return;
  answeredChannel = askedChannel;
  answer();
  check = undefined;
  if (fails) asked.reject(new Error("check"));
  else asked.resolve();
};

export const notAvailable = () => answered(() => heard.notAvailable?.(), false);
export const available = (floor: Floor, release: Release) =>
  answered(() => {
    offered = floor;
    offeredRelease = release;
    heard.available?.({ version: VERSIONS[release], minimumVersion: FLOORS[floor] });
    // Read only by the downloadUpdate the offer led to: remembering it longer would tell equal states apart.
    offered = undefined;
    offeredRelease = "first";
  }, false);
export const checkFails = () => answered(() => heard.error?.(new Error("check")), true);
// A check that settles with no answer event: no feed configured.
export const noFeed = () => answered(() => undefined, false);
export const progress = () => {
  if (transfer === undefined) return;
  heard.progress?.({ percent: 50 });
  const status = watch.status;
  const live = !transfer.stopped && transfer.from === watch.channel;
  if (live && status.state === "failed" && status.reason === "stalled") movedButStalled = true;
};
export const downloaded = (file: "named" | "missing") => {
  const done = transfer;
  if (done === undefined) return;
  if (file === "named") {
    if (!onDisk.includes(done.release)) onDisk = [...onDisk, done.release];
    installer = done.release;
    installerFrom = done.from;
  }
  heard.downloaded?.({
    version: VERSIONS[done.release],
    downloadedFile: file === "named" ? FILES[done.release] : "",
  });
  transfer = undefined;
  done.resolve();
};
export const downloadFails = () => {
  const failed = transfer;
  if (failed === undefined) return;
  heard.error?.(new Error("download"));
  transfer = undefined;
  failed.reject(new Error("download"));
};
export const stall = () => {
  const timer = stallTimers[0];
  if (timer === undefined) return;
  stallTimers = stallTimers.slice(1);
  timer.run();
};
export const retry = () => {
  const timer = retryTimers[0];
  if (timer === undefined || checksAsked >= MAX_CHECKS) return;
  retryTimers = retryTimers.slice(1);
  timer.run();
};
// A file that is gone cannot match its checksum: only verifyFails settles its verification.
export const verified = () => {
  const first = verifications[0];
  if (first === undefined || !onDisk.includes(first.release)) return;
  verifications = verifications.slice(1);
  if (!passed.includes(first.release)) passed = [...passed, first.release];
  first.resolve();
};
export const verifyFails = () => {
  const first = verifications[0];
  if (first === undefined) return;
  verifications = verifications.slice(1);
  onDisk = onDisk.filter((held) => held !== first.release);
  passed = passed.filter((held) => held !== first.release);
  first.reject(new Error("checksum"));
};
export const listUnreachable = () => {
  const first = verifications[0];
  if (first === undefined) return;
  verifications = verifications.slice(1);
  first.reject(new Error("offline"));
};
export const recheck = () => {
  if (checksAsked < MAX_CHECKS) watch.check();
};
export const switchChannel = () => {
  if (checksAsked < MAX_CHECKS) watch.setChannel(watch.channel === "stable" ? "beta" : "stable");
};
export const restartToUpdate = () => {
  const askable = watch.ready !== null && installs === 0 && refuses === "no";
  if (!watch.install() && askable) deadButton = true;
};
// What the system refuses matters only once a release is offered, so nothing is explored for it before that.
export const systemRefuses = (now: typeof refuses) => {
  if (watch.ready !== null) refuses = now;
};
// Windows did not start the installer, which is known only after quitAndInstall has returned.
export const installerDoesNotStart = () => {
  if (installs === 0) return;
  installs -= 1;
  watch.notStarted("Windows did not start the installer");
};
// AutoInstall's restart after time away (apps/desktop/src/main/auto-install.ts): the same entry, asked to be quiet.
export const autoRestart = () => {
  watch.install(true);
};
export const quit = (exitCode: 0 | 1) => {
  watch.quitting(exitCode);
};

const state = () => watch.status.state;

export const installsAtMostOnce = () => installs <= 1;
// What quitAndInstall hands the installer is a file that is there and passed its check.
export const installsOnlyAVerifiedFile = () => !installedUnverified && !installedMissing;
export const readyReleaseIsTheVerifiedFileOnDisk = () =>
  state() !== "ready" ||
  (installer !== undefined &&
    onDisk.includes(installer) &&
    passed.includes(installer) &&
    watch.ready?.version === VERSIONS[installer]);
export const oneVerificationAtATime = () => verifications.length <= 1;
export const installsOnlyStaged = () => installs === 0 || staged;
export const readyOnlyWhenStaged = () => state() !== "ready" || staged;
export const thePageOffersWhatIsReady = () => shown === watch.ready?.version;
export const givesWayOnlyToANewerRelease = () => !withdrawnForNoNewer;
export const noDownloadUnderAnInstaller = () => !deletedUnderInstaller;
// electron-updater installs on quit whenever autoInstallOnAppQuit is set: only a verified, staged release may be.
export const quitInstallsOnlyStaged = () => !updater.autoInstallOnAppQuit || state() === "ready";
export const anOfferedReleaseCanAlwaysBeAskedFor = () => !deadButton;
export const anAnswerCountsForItsOwnChannel = () => !downloadedOtherChannel;
export const aDownloadCountsForItsOwnChannel = () => !stagedOtherChannel;
export const upToDateSpeaksOfTheChosenChannel = () => state() !== "current" || answeredChannel === watch.channel;
export const checkingMeansACheckIsOut = () => state() !== "checking" || check !== undefined;
export const neverDownloadsBelowFloor = () => !downloadedBelowFloor;
export const stallTimerOnlyWhileDownloading = () =>
  stallTimers.length === 0 || (stallTimers.length === 1 && (state() === "downloading" || transfer?.stopped === true));
// A stalled download that goes on again is shown as downloading (#5365).
export const aDownloadThatMovesIsShown = () => !movedButStalled;
export const retryTimerOnlyAfterAFailure = () =>
  retryTimers.length === 0 || (retryTimers.length === 1 && state() === "failed");
// While a finished download is verified no check may start: that download answers instead. Nor while one that was told to
// stop still runs: the check is made once it has ended.
export const aFailedCheckIsMadeAgain = () =>
  watch.status.state !== "failed" ||
  watch.status.reason !== "check" ||
  retryTimers.length === 1 ||
  verifications.length > 0 ||
  transfer?.stopped === true;
export const floorsBracketTheRunningVersion = () => isBelow(CURRENT, NEWER_FLOOR) && !isBelow(CURRENT, OLDER_FLOOR);
