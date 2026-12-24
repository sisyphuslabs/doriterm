// Who a machine asks in a round, and when: Round.run (apps/host/src/mesh/round.ts) with Gossip.toAsk's order.
// Machines 0 and 1 return, each at any moment, and ask the others in turn, each from the one after itself on. Machine 2
// was there all along and only answers; machine 3 never answers. An answer takes any time.
// Omitted: the time between questions, the round's limit, dial budgets, and a machine that joins meanwhile: no round
// running then asks it (round.test.ts).
const MACHINES = 4;
const ASKING = 2;
const AT_ONCE = 2;
type Question = "none" | "out" | "slow" | "done";

/** How many of the others machine i has gone through, in turn. */
let step: readonly number[] = [0, 0];
/** asked[i * MACHINES + j]: machine i's question to machine j. */
let asked: readonly Question[] = Array.from({ length: ASKING * MACHINES }, () => "none");
/** met[i * MACHINES + j]: a session between i and j has answered both. */
let met: readonly boolean[] = Array.from({ length: ASKING * MACHINES }, () => false);
let tooMany = false;
let askedTwice = false;

const at = (from: number, to: number) => from * MACHINES + to;
const outOf = (from: number) =>
  Array.from({ length: MACHINES }, (_, to) => asked[at(from, to)]).filter((question) => question === "out").length;

export const asksNext = (machine: 0 | 1) => {
  if (step[machine] === MACHINES - 1 || outOf(machine) >= AT_ONCE) return;
  const to = (machine + 1 + step[machine]) % MACHINES;
  step = step.map((count, index) => (index === machine ? count + 1 : count));
  if (asked[at(machine, to)] !== "none") askedTwice = true;
  asked = asked.map((question, index) =>
    index === at(machine, to) ? (met[at(machine, to)] ? "done" : "out") : question,
  );
  if (outOf(machine) > AT_ONCE) tooMany = true;
};
export const answers = (machine: 0 | 1, to: 0 | 1 | 2) => {
  if (asked[at(machine, to)] !== "out" && asked[at(machine, to)] !== "slow") return;
  asked = asked.map((question, index) => (index === at(machine, to) ? "done" : question));
  met = met.map((was, index) => was || index === at(machine, to) || index === at(to, machine));
};
/** A question without an answer for a second holds back no other. */
export const secondPasses = (machine: 0 | 1, to: 0 | 1 | 2 | 3) => {
  if (asked[at(machine, to)] !== "out") return;
  asked = asked.map((question, index) => (index === at(machine, to) ? "slow" : question));
};

export const atMostTwoAtOnce = () => !tooMany;
export const nobodyIsAskedTwice = () => !askedTwice;
/** A machine that has gone through all others has asked each of them or met it. */
export const nobodyIsLeftOut = () =>
  [0, 1].every(
    (machine) =>
      step[machine] !== MACHINES - 1 ||
      Array.from({ length: MACHINES }, (_, to) => to).every(
        (to) => to === machine || asked[at(machine, to)] !== "none",
      ),
  );
export const onlyWhoAnsweredIsMet = () => [0, 1].every((machine) => !met[at(machine, 3)]);
