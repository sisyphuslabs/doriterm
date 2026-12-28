// As many bunshin commands at once as a core has exec slots (3 here, 16 in hc). Each caller's request takes one slot
// (executor-invoke.ts run()), and the worker's exec of the command takes one on the same core
// (endpoint/exec-slots.ts waitingForSlots()). One tick is HOLD_MS; the worker gives up after more ticks than a caller holds.
// Left out: the caller's later looks, which take a slot for a moment only, and execs by others on that core.
type Call = "a" | "b" | "c";

let caller = { a: "new", b: "new", c: "new" };
let held = { a: 0, b: 0, c: 0 };
let op = { a: "none", b: "none", c: "none" };
let waited = { a: 0, b: 0, c: 0 };

const one = (yes: boolean) => (yes ? 1 : 0);
const taken = () =>
  one(caller.a === "holding") +
  one(caller.b === "holding") +
  one(caller.c === "holding") +
  one(op.a === "running") +
  one(op.b === "running") +
  one(op.c === "running");

export function send(call: Call) {
  if (caller[call] !== "new" || taken() >= 3) return;
  caller[call] = "holding";
  op[call] = "waiting";
}
export function takeSlot(call: Call) {
  if (op[call] !== "waiting" || taken() >= 3) return;
  op[call] = "running";
}
export function finish(call: Call) {
  if (op[call] === "running") op[call] = "done";
}
// The request ends when the op settled, or after HOLD_MS.
export function letGo(call: Call) {
  if (caller[call] !== "holding") return;
  if (op[call] === "done" || op[call] === "gaveUp" || held[call] >= 1) caller[call] = "gone";
}

const mayHoldOn = (call: Call) => caller[call] !== "holding" || held[call] < 1;
const mayWaitOn = (call: Call) => op[call] !== "waiting" || taken() >= 3;

// Time passes only once every request past HOLD_MS ended and no op leaves a free slot untaken.
export function tick() {
  if (!mayHoldOn("a") || !mayHoldOn("b") || !mayHoldOn("c")) return;
  if (!mayWaitOn("a") || !mayWaitOn("b") || !mayWaitOn("c")) return;
  if (caller.a === "holding") held.a++;
  if (caller.b === "holding") held.b++;
  if (caller.c === "holding") held.c++;
  if (op.a === "waiting" && waited.a < 3) waited.a++;
  if (op.b === "waiting" && waited.b < 3) waited.b++;
  if (op.c === "waiting" && waited.c < 3) waited.c++;
}
export function giveUp(call: Call) {
  if (op[call] === "waiting" && waited[call] >= 3) op[call] = "gaveUp";
}

export const everyCommandRuns = () => op.a !== "gaveUp" && op.b !== "gaveUp" && op.c !== "gaveUp";
export const noMoreThanTheSlots = () => taken() <= 3;
