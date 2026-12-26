// useGitFacts: four reads in any order, with one change of connection or machine list.
// A round settles when Promise.all returns, including failures and unchanged documents.
// `applied` tracks calls to setRounds, not whether React needed to redraw the row.
type Read = { effect: number; round: number; done: boolean };
let reads: Read[] = [];
let effect = 1;
let live = true;
let started = 0;
let applied = 0;
let retiredWrite = false;

// Initial read, interval tick or visibility resume.
export const start = () => {
  if (live && reads.length < 4) {
    started++;
    reads = [...reads, { effect, round: started, done: false }];
  }
};

export const cleanup = () => {
  live = false;
};

export const replace = () => {
  if (!live && effect === 1) {
    effect++;
    live = true;
    started = 0;
    applied = 0;
  }
};

const complete = (index: number) => {
  const read = reads[index];
  if (read === undefined || read.done) return;
  reads = reads.map((item, i) => (i === index ? { ...item, done: true } : item));
  // Only the current effect's captured `live` flag is still true.
  if (!live || read.effect !== effect || read.round <= applied) return;
  retiredWrite = !live || read.effect !== effect;
  applied = read.round;
};

export const first = () => complete(0);
export const second = () => complete(1);
export const third = () => complete(2);
export const fourth = () => complete(3);

export const noRetiredWrite = () => !retiredWrite;
export const coversCompletedReads = () =>
  !live || reads.every((read) => read.effect !== effect || !read.done || read.round <= applied);
export const neverApplyPending = () =>
  applied === 0 || reads.some((read) => read.effect === effect && read.round === applied && read.done);
