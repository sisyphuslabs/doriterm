// Five window writes one client makes at once: inTurn and change in skills/doriterm/scripts/src/commit.ts.
// Each reads the document, plans, and writes at the version it read, and starts again when another write came first.
// Other sessions write up to three times in between. A call gives up after 60 lost races (src/doc-write.ts), here after
// four, one more than the others can cost it. Left out: what the changes are, and the pause before a new start.
type Call = 0 | 1 | 2 | 3 | 4;

let version = 0;
let turn = 0;
let seen: number[] = [-1, -1, -1, -1, -1];
let lost: number[] = [0, 0, 0, 0, 0];
let state: string[] = ["open", "open", "open", "open", "open"];
let others = 0;

export function read(call: Call) {
  if (call !== turn) return;
  if (state[call] !== "open" || seen[call] !== -1) return;
  seen = seen.with(call, version);
}

export function write(call: Call) {
  if (seen[call] === -1) return;
  if (seen[call] === version) {
    version++;
    state = state.with(call, "written");
    turn++;
  } else {
    lost = lost.with(call, lost[call] + 1);
    if (lost[call] === 4) {
      state = state.with(call, "refused");
      turn++;
    }
  }
  seen = seen.with(call, -1);
}

export function otherSessionWrites() {
  if (others === 3) return;
  others++;
  version++;
}

export const nobodyIsRefused = () => !state.includes("refused");
export const onlyOthersCostARace = () => lost.reduce((sum, each) => sum + each, 0) <= others;
