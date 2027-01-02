// UpdateWatch (apps/desktop/src/main/updater.ts) driven by electron-updater's events. A finished download is checked
// against its signed checksums asynchronously before it is staged. A check and a transfer are in flight at
// electron-updater whatever the status line says: the stalled line would let a new check in while the transfer it gave
// up on finishes and is verified. So while a verification is pending no check starts, an answer to one already out
// starts no download, and the same file finishing again is not verified again. A check that fails arms one retry timer,
// dropped as soon as the status moves on. Each check and each transfer belongs to the channel it was started for, one of
// each at a time, and counts for nothing once that channel was left. A transfer of a channel left is stopped, and no
// check starts until it has ended, since electron-updater would take it for the next one. A release already staged stays
// offered while it is checked for a newer one, which takes its place (#5747). electron-updater deletes the staged file as
// that download begins, so the staged release is offered no longer from then on, none begins under an installer, and one
// that fails is checked for again soon, once. An install the system refuses leaves the app running, and the release can be
// asked for again.
// status: 0 idle, 1 checking, 2 current, 3 downloading, 4 ready, 5 failed. Channels are 1 and 2; out 0 is no check.
let status = 0;
let checks = 0;
let channel = 1;
let switches = 0;
let out = 0;
let downloading = false;
let transferFrom = 0;
// The transfer's channel was left while it ran: it was told to stop, and whatever comes of it counts for nothing.
let dropped = false;
let stallArmed = false;
let retryArmed = false;
let verifying = 0;
// Releases are 1 and 2, 2 the newer; 0 is none. The feed's, the transfer's and the staged one.
let feed = 1;
let transferOf = 0;
let staged = 0;
let stagings = { first: 0, second: 0 };
// The staged release a newer one took the place of, until that one is staged. The watch checks again once while `replacing`.
let gaveWay = 0;
let replacing = false;
let failedSince = false;
let lostUnasked = false;
let installing = false;
// Installers really started and neither refused nor done: what the watch believes is `installing`.
let underWay = 0;
let tookAnotherChannel = false;
let deletedUnderInstaller = false;

const fail = () => {
  stallArmed = false;
  status = 5;
};
const moveOn = (next: number) => {
  status = next;
  retryArmed = false;
};
// A download that fails; the first after a staged release gave way arms the retry timer.
const failDownload = () => {
  fail();
  if (replacing) retryArmed = true;
  if (gaveWay !== 0 && !failedSince && !retryArmed) lostUnasked = true;
  failedSince = gaveWay !== 0;
  replacing = false;
};
const outdated = () => out !== 0 && out !== channel;
const stray = () => transferFrom !== channel;
const startCheck = () => {
  if (status === 1 || status === 3 || installing || verifying > 0 || checks >= 4) return;
  if (downloading && dropped) return;
  if (status !== 4) moveOn(1);
  if (out !== 0) return;
  checks += 1;
  out = channel;
};
const checkChosen = () => {
  stallArmed = false;
  if (status === 3 || status === 5) moveOn(0);
  startCheck();
};
// The check that is out ends without an answer that counted.
const settle = (failed: boolean) => {
  const old = outdated();
  out = 0;
  if (status === 1) {
    if (old || !failed) moveOn(0);
    else {
      fail();
      retryArmed = true;
    }
  }
  if (old) checkChosen();
};
// An answer that counts takes the check with it.
const heard = () => {
  if (out !== channel) tookAnotherChannel = true;
  out = 0;
};

export const check = () => {
  startCheck();
};
export const newerIsReleased = () => {
  feed = 2;
};
export const switchChannel = () => {
  if (switches >= 3) return;
  switches += 1;
  channel = 3 - channel;
  if (downloading && stray() && !dropped) {
    dropped = true;
    stallArmed = true;
  }
  if (status === 2 || status === 5 || (status === 3 && (dropped || stray()))) moveOn(0);
  startCheck();
};
// A staged release stays the one offered when nothing newer is.
export const notAvailable = () => {
  if (out === 0) return;
  if (outdated()) return settle(false);
  heard();
  if (status !== 4) moveOn(2);
};
export const available = () => {
  if (out === 0) return;
  if (outdated() || verifying > 0) return settle(false);
  heard();
  // It gives way only to a newer release, and not once it installs or while a transfer still ends.
  if (status === 4 && (feed <= staged || installing || downloading)) return;
  // One told to stop is not joined: the check is made again once it has ended.
  if (downloading && dropped) return moveOn(0);
  if (status === 4) {
    gaveWay = staged;
    replacing = true;
    staged = 0;
  }
  moveOn(3);
  // A transfer still under way is joined, not replaced.
  if (!downloading) {
    transferFrom = channel;
    transferOf = feed;
    dropped = false;
    if (underWay > 0) deletedUnderInstaller = true;
  }
  downloading = true;
  stallArmed = true;
};
// A release the watch does not take: this build is below the feed's floor.
export const refusedOffer = () => {
  if (out === 0) return;
  if (outdated() || verifying > 0) return settle(false);
  heard();
  if (status === 4) return;
  if (downloading && dropped) return moveOn(0);
  fail();
};
// A check that settles with no answer event: no feed configured.
export const noAnswer = () => {
  if (out !== 0) settle(false);
};
export const checkError = () => {
  if (out !== 0) settle(true);
};
// The timer asks for a check by the same entry as every other: what refuses one refuses it, too.
export const retry = () => {
  if (!retryArmed) return;
  retryArmed = false;
  startCheck();
};
// The stall timer fails the line; electron-updater keeps the transfer, which may still finish.
export const stall = () => {
  if (stallArmed) fail();
};
export const downloaded = () => {
  if (!downloading) return;
  downloading = false;
  stallArmed = false;
  if (status === 4 || verifying > 0) return;
  if (dropped || stray()) checkChosen();
  else verifying += 1;
};
// While a check is out the error of a late transfer changes nothing: the check's own promise says how that one ended.
export const downloadError = () => {
  if (!downloading) return;
  downloading = false;
  if (dropped) checkChosen();
  else if (status === 3 || (status === 5 && replacing)) failDownload();
};
// The one verification of a file stages the release when it passes, and cancels a stall timer late progress armed.
export const verified = () => {
  if (verifying === 0) return;
  verifying -= 1;
  if (stray()) return checkChosen();
  if (transferFrom !== channel) tookAnotherChannel = true;
  stallArmed = false;
  staged = transferOf;
  if (staged === 1) stagings.first += 1;
  else stagings.second += 1;
  gaveWay = 0;
  failedSince = false;
  replacing = false;
  retryArmed = false;
  status = 4;
};
export const verifyFailed = () => {
  if (verifying === 0) return;
  verifying -= 1;
  if (stray()) checkChosen();
  else failDownload();
};
// Restart to update, AutoInstall's restart after time away (install(true)) and quitting share these guards; only the
// installer's window and the relaunch differ.
const install = () => {
  if (status !== 4 || installing) return;
  installing = true;
  underWay += 1;
};
export const restartToUpdate = () => {
  install();
};
export const autoRestart = () => {
  install();
};
export const quitting = () => {
  install();
};
// By electron-updater's event or a throw before quitAndInstall returns, or by Squirrel.Mac while it waits.
export const refused = () => {
  if (underWay === 0) return;
  underWay -= 1;
  installing = false;
};

export const oneInstallAtATime = () => underWay <= 1;
export const refusedReleaseCanBeAskedForAgain = () => !installing || underWay > 0;
export const installsOnlyStaged = () => underWay === 0 || staged !== 0;
export const readyOnlyWhenStaged = () => status !== 4 || staged !== 0;
export const stagedReleaseStaysOffered = () => staged === 0 || status === 4;
export const givesWayOnlyToANewerRelease = () => gaveWay === 0 || (staged === 0 && transferOf > gaveWay);
export const theSameReleaseIsStagedOnce = () => stagings.first <= 1 && stagings.second <= 1;
export const noDownloadUnderAnInstaller = () => !deletedUnderInstaller;
export const aLostReleaseIsCheckedForAgain = () => !lostUnasked;
export const oneVerificationAtATime = () => verifying <= 1;
export const stallTimerOnlyWhileDownloading = () => !stallArmed || status === 3 || (downloading && dropped);
export const retryTimerOnlyAfterAFailure = () => !retryArmed || status === 5;
export const aChannelLeftCountsForNothing = () => !tookAnotherChannel;
export const checkingMeansACheckIsOut = () => status !== 1 || out !== 0;
