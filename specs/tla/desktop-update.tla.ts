// UpdateWatch (apps/desktop/src/main/updater.ts) driven by electron-updater's events. A finished download is checked
// against its signed checksums asynchronously before it is staged. A check and a transfer are in flight at
// electron-updater whatever the status line says: the stalled line would let a new check in while the transfer it gave
// up on finishes and is verified. So while a verification is pending no check starts, an answer to one already out
// starts no download, and the same file finishing again is not verified again. A check that fails arms one retry timer,
// dropped as soon as the status moves on.
// status: 0 idle, 1 checking, 2 current, 3 downloading, 4 ready, 5 failed.
let status = 0;
let checks = 0;
let checking = false;
let downloading = false;
let stallArmed = false;
let retryArmed = false;
let verifying = 0;
let staged = false;
let stagings = 0;
let installing = false;
let installs = 0;

const fail = () => {
  stallArmed = false;
  status = 5;
};

export const check = () => {
  if (status !== 1 && status !== 3 && status !== 4 && verifying === 0 && checks < 3) {
    status = 1;
    retryArmed = false;
    checks += 1;
    checking = true;
  }
};
// A staged release stays the one offered: an answer that arrives once it is ready changes nothing.
export const notAvailable = () => {
  if (!checking) return;
  checking = false;
  if (status !== 4) status = 2;
};
export const available = () => {
  if (!checking) return;
  checking = false;
  if (status === 4 || verifying > 0) return;
  status = 3;
  downloading = true;
  stallArmed = true;
};
export const belowFloor = () => {
  if (!checking) return;
  checking = false;
  if (status !== 4) fail();
};
// A check that settles with no answer event: no feed configured.
export const noAnswer = () => {
  if (!checking) return;
  checking = false;
  if (status === 1) status = 0;
};
export const checkError = () => {
  if (!checking) return;
  checking = false;
  if (status === 1) {
    fail();
    retryArmed = true;
  }
};
// The timer asks for a check by the same entry as every other: a verification that is pending still refuses it.
export const retry = () => {
  if (!retryArmed || checks >= 3) return;
  retryArmed = false;
  if (verifying === 0) {
    status = 1;
    checks += 1;
    checking = true;
  }
};
// The stall timer fails the line; electron-updater keeps the transfer, which may still finish.
export const stall = () => {
  if (stallArmed) fail();
};
export const downloaded = () => {
  if (!downloading) return;
  downloading = false;
  stallArmed = false;
  if (status !== 4 && verifying === 0) verifying = 1;
};
export const downloadError = () => {
  if (!downloading) return;
  downloading = false;
  if (status === 3) fail();
};
// The one verification of a file stages the release when it passes, and cancels a stall timer late progress armed.
export const verified = () => {
  if (verifying === 0) return;
  verifying -= 1;
  stallArmed = false;
  staged = true;
  stagings += 1;
  retryArmed = false;
  status = 4;
};
export const verifyFailed = () => {
  if (verifying === 0) return;
  verifying -= 1;
  fail();
};
export const restartToUpdate = () => {
  if (status === 4 && !installing) {
    installing = true;
    installs += 1;
  }
};
// AutoInstall's restart after time away (apps/desktop/src/main/auto-install.ts) calls install(true), the same entry
// with the same guards as Restart to update; only the installer's window and the relaunch differ.
export const autoRestart = () => {
  if (status === 4 && !installing) {
    installing = true;
    installs += 1;
  }
};
export const quitting = () => {
  if (status === 4 && !installing) {
    installing = true;
    installs += 1;
  }
};

export const installsAtMostOnce = () => installs <= 1;
export const installsOnlyStaged = () => installs === 0 || staged;
export const readyOnlyWhenStaged = () => status !== 4 || staged;
export const stagedReleaseStaysOffered = () => !staged || status === 4;
export const stagedOnce = () => stagings <= 1;
export const oneVerificationAtATime = () => verifying <= 1;
export const stallTimerOnlyWhileDownloading = () => !stallArmed || status === 3;
export const retryTimerOnlyAfterAFailure = () => !retryArmed || status === 5;
