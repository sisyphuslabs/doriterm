// A Mac update as Squirrel.Mac's installer does it, with the version kept beside the app (apps/desktop/src/main/
// mac-app-keeper.ts, mac-previous-app.ts). The installer waits until the app has ended, moves the app to a temporary folder
// and the new one in; on another disk both moves are copies, so half an app can lie there. It can be stopped at any step
// and may come back: macOS starts it again as soon as the app it lies in is there, unless the kept version has taken it off
// macOS' list. Versions are numbers; 0 is no app, -1
// half an app. A crash with an update waiting keeps no version: that is the limit the pull request names, so the promise
// is made for orderly ends.
const LAST = 3;
// Whether the app lies on the disk of the temporary folder; an app stays where it is.
let disk: "unknown" | "same" | "other" = "unknown";
// Whether macOS lets the kept version take the installer off its list.
let lets = true;
let app = 1;
let copy = 0;
let moved = 0;
let update = 0;
let running: "none" | "app" | "copy" = "app";
// The version of the app that runs, whatever lies in its place by now.
let runs = 1;
let shown = true;
let installer: "none" | "waits" | "took" | "copies" | "restores" = "none";
let crashed = false;
// The last version that has shown its page.
let proven = 1;
let broken = false;
let replacedNewer = false;
let putUnderInstaller = false;
// The version the kept one has opened that has not shown its page since, and whether a version that starts was sent away.
let tried = 0;
let sentAwayAGoodOne = false;
let takenWhileItRan = false;

// While an update waits, its installer may still come back; and what it put there may never have started.
const drop = () => {
  if (update === 0 && app === runs) copy = 0;
};
const keep = () => {
  if (app !== runs || copy === runs || (copy !== 0 && !shown)) return;
  copy = app;
};

export const liesOn = (its: "same" | "other", letsTakeOff: boolean) => {
  if (disk !== "unknown") return;
  disk = its;
  lets = letsTakeOff;
};
export const squirrelHasAnUpdate = () => {
  if (disk === "unknown" || running !== "app" || update !== 0 || app !== runs || app >= LAST) return;
  update = app + 1;
  installer = "waits";
};
export const quit = () => {
  if (running !== "app") return;
  if (update !== 0) keep();
  running = "none";
};
export const crash = () => {
  if (running !== "app") return;
  if (update !== 0) crashed = true;
  running = "none";
};
export const startApp = () => {
  if (running !== "none" || app <= 0) return;
  running = "app";
  runs = app;
  shown = false;
};
export const pageShown = () => {
  if (running !== "app" || shown) return;
  shown = true;
  proven = runs;
  tried = 0;
  crashed = false;
  drop();
};
export const refused = () => {
  if (running !== "app" || update === 0 || installer !== "waits") return;
  update = 0;
  installer = "none";
  if (shown || copy === runs) drop();
};

export const takesTheApp = () => {
  if (installer !== "waits" || running === "app" || update === 0 || app <= 0) return;
  moved = app;
  app = disk === "same" ? 0 : -1;
  installer = "took";
};
// A rename onto an app that is there fails; across disks the installer removes what is there and copies.
export const putsTheUpdateIn = () => {
  if (installer !== "took") return;
  if (disk === "other") {
    app = -1;
    installer = "copies";
  } else if (app <= 0) {
    app = update;
    update = 0;
    moved = 0;
    installer = "none";
  } else installer = "waits";
};
export const finishesItsCopy = () => {
  if (installer !== "copies") return;
  app = update;
  update = 0;
  moved = 0;
  installer = "none";
};
export const installerStopped = () => {
  installer = "none";
};
// It puts back what it had moved first, whether the app runs or not: a rename fails when an app is there, but across disks
// it removes that one and copies.
export const installerComesBack = () => {
  if (installer !== "none" || update === 0 || app === 0) return;
  if (moved !== 0 && disk === "other") {
    if (running === "app") takenWhileItRan = true;
    app = -1;
    installer = "restores";
  } else installer = "waits";
};
export const finishesItsRestore = () => {
  if (installer !== "restores") return;
  app = moved;
  moved = 0;
  installer = "waits";
};

export const startPrevious = () => {
  if (running === "none" && copy > 0) {
    running = "copy";
    broken = false;
  }
};
// One look of the kept version, on what is there now.
export const look = () => {
  if (running !== "copy") return;
  const found = app;
  if (app <= 0) {
    if (installer !== "none") broken = false;
    else {
      // Off the list first, with all it remembers.
      if (lets) {
        update = 0;
        moved = 0;
      }
      if (app === 0) app = copy;
      else if (broken) app = 0;
      else broken = true;
    }
  }
  // Opened as it is found whole, and in the same step once it has been put back.
  if (app > 0) {
    tried = app;
    running = "app";
    runs = app;
    shown = false;
  }
  if (app > 0 && app < found) replacedNewer = true;
  if (app > 0 && found <= 0 && installer !== "none") putUnderInstaller = true;
};

// Started again after it had opened a version that has never shown its page and does not run now, the kept one asks, and the
// person goes back (#5125). `proven` stands for what the app saves once it has shown its page.
export const goesBack = () => {
  if (running !== "copy" || installer !== "none" || app <= 0 || app !== tried || app === proven || app === copy) return;
  if (app === proven) sentAwayAGoodOne = true;
  app = 0;
};

export const anAppThatStartsIsThere = () => crashed || app > 0 || copy > 0;
export const aVersionThatHasStartedOnceIsThere = () => crashed || app === proven || copy === proven;
export const noVersionIsKeptOnceNothingWaits = () =>
  !(running === "app" && shown && update === 0 && app === runs) || copy === 0;
export const neverOverANewerApp = () => !replacedNewer;
// Without that right only this is lost: a version that starts is still there.
export const theAppThatRunsIsNeverTakenAway = () => !lets || !takenWhileItRan;
export const neverUnderAWorkingInstaller = () => !putUnderInstaller;
export const neverBackFromAVersionThatStarts = () => !sentAwayAGoodOne;
export const theKeptVersionIsNeverNewer = () => copy === 0 || app <= 0 || copy <= app;
