// UpdateWatch (apps/desktop/src/main/updater.ts) driven by electron-updater's events. A finished download is checked
// against its signed checksums asynchronously before it is staged. A check and a transfer are in flight at
// electron-updater whatever the status line says: the stalled line would let a new check in while the transfer it gave
// up on finishes and is verified. So while a verification is pending no check starts, an answer to one already out
// starts no download, and the same file finishing again is not verified again. A check that fails arms one retry timer,
// dropped as soon as the status moves on. Each check and each transfer belongs to the channel it was started for, one of
// each at a time, and counts for nothing once that channel was left. A transfer of a channel left is stopped, and no
// check starts until it has ended, since electron-updater would take it for the next one. A release already staged stays
// offered. An install the system refuses leaves the app running, and the release can be asked for again.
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
let staged = false;
let stagings = 0;
let installing = false;
// Installers really started and neither refused nor done: what the watch believes is `installing`.
let underWay = 0;
let tookAnotherChannel = false;

const fail = () => {
  stallArmed = false;
  status = 5;
};
const moveOn = (next: number) => {
  status = next;
  retryArmed = false;
};
const outdated = () => out !== 0 && out !== channel;
const stray = () => transferFrom !== channel;
const startCheck = () => {
  if (status === 1 || status === 3 || status === 4 || verifying > 0 || checks >= 3) return;
  if (downloading && dropped) return;
  moveOn(1);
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
// A staged release stays the one offered: an answer that arrives once it is ready changes nothing.
export const notAvailable = () => {
  if (out === 0) return;
  if (outdated()) return settle(false);
  heard();
  if (status !== 4) status = 2;
};
export const available = () => {
  if (out === 0) return;
  if (outdated() || status === 4 || verifying > 0) return settle(false);
  heard();
  // One told to stop is not joined: the check is made again once it has ended.
  if (downloading && dropped) return moveOn(0);
  status = 3;
  // A transfer still under way is joined, not replaced.
  if (!downloading) {
    transferFrom = channel;
    dropped = false;
  }
  downloading = true;
  stallArmed = true;
};
// A release the watch does not take: this build is below the feed's floor.
export const refusedOffer = () => {
  if (out === 0) return;
  if (outdated() || status === 4 || verifying > 0) return settle(false);
  heard();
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
  else verifying = 1;
};
// While a check is out the error of a late transfer changes nothing: the check's own promise says how that one ended.
export const downloadError = () => {
  if (!downloading) return;
  downloading = false;
  if (dropped) checkChosen();
  else if (status === 3) fail();
};
// The one verification of a file stages the release when it passes, and cancels a stall timer late progress armed.
export const verified = () => {
  if (verifying === 0) return;
  verifying -= 1;
  if (stray()) return checkChosen();
  if (transferFrom !== channel) tookAnotherChannel = true;
  stallArmed = false;
  staged = true;
  stagings += 1;
  retryArmed = false;
  status = 4;
};
export const verifyFailed = () => {
  if (verifying === 0) return;
  verifying -= 1;
  if (stray()) checkChosen();
  else fail();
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
export const installsOnlyStaged = () => underWay === 0 || staged;
export const readyOnlyWhenStaged = () => status !== 4 || staged;
export const stagedReleaseStaysOffered = () => !staged || status === 4;
export const stagedOnce = () => stagings <= 1;
export const oneVerificationAtATime = () => verifying <= 1;
export const stallTimerOnlyWhileDownloading = () => !stallArmed || status === 3 || (downloading && dropped);
export const retryTimerOnlyAfterAFailure = () => !retryArmed || status === 5;
export const aChannelLeftCountsForNothing = () => !tookAnotherChannel;
export const checkingMeansACheckIsOut = () => status !== 1 || out !== 0;
