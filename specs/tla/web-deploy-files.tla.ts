// The hosted web app across deploys (.github/scripts/keep-assets.ts, apps/web/src/update/chunk-recovery.ts, src/sw.ts):
// a page loads its lazy file from whatever the edge serves, reloads once per entry when that file is missing, and a
// service worker precaches a build and serves its index.html from then on. Three builds. While a deploy settles, a
// request may still be answered by the build before; a page's own later requests never go back to a build older than
// the one that served it. A deploy carries the files of the builds before it, and they expire only once the edge has
// settled, since they are kept for a day. A worker install reads sw.js and index.html in two requests; the browser
// checks index.html against the hash sw.js names, so a mix of two builds is not installed.
type Answer = "live" | "before";

const KEEPS_FILES = true;
const CHECKS_INDEX = true;

let live = 1;
let settling = false;
// The oldest build whose files the edge still has.
let oldest = 1;
let page = 0;
let crashed = false;
let reloading = false;
let reloadedFor = { 1: false, 2: false, 3: false };
// The worker's build, and the build of the index.html in its cache; 0 is none.
let worker = 0;
let workerIndex = 0;

const answers = (from: Answer): number => (from === "before" && settling ? live - 1 : live);
const has = (serving: number, build: number): boolean =>
  build === serving || (KEEPS_FILES && build < serving && build >= oldest);

export const deploy = () => {
  if (settling || live >= 3) return;
  live += 1;
  settling = true;
};
export const settle = () => {
  settling = false;
};
export const expire = () => {
  if (!settling) oldest = live;
};
// A navigation: the worker's cached page, or the edge's.
export const load = (from: Answer) => {
  if (crashed || (page !== 0 && !reloading)) return;
  page = workerIndex !== 0 ? workerIndex : answers(from);
  reloading = false;
};
// recoverChunk: one reload per entry in a tab, then the import's own error reaches the crash screen.
export const loadLazyFile = (from: Answer) => {
  if (crashed || page === 0 || reloading) return;
  const serving = answers(from);
  if (serving < page) return;
  if (worker === page || has(serving, page)) return;
  const build = page === 1 ? 1 : page === 2 ? 2 : 3;
  if (reloadedFor[build]) crashed = true;
  else {
    reloadedFor[build] = true;
    reloading = true;
  }
};
// The first install, or Reload to update taking a newer worker.
export const installWorker = (script: Answer, index: Answer) => {
  if (page === 0 || crashed) return;
  const next = answers(script);
  const html = answers(index);
  if (next <= worker || !has(live, next)) return;
  if (CHECKS_INDEX && html !== next) return;
  worker = next;
  workerIndex = html;
};

export const aDeployNeverShowsTheCrashScreen = () => !crashed;
export const theWorkerServesItsOwnPage = () => worker === workerIndex;
