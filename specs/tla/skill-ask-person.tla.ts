// dt.ask in skills/doriterm/scripts/src/ask-person.ts: one question in the doriterm.asks document, answered by a press on
// one of two devices, withdrawn, and asked again under the same key as a new round. Every write is doc.set at the version
// it read, so each writer is a read step and a write step, and a refused write reads again. Two processes wait: the one
// that asked and the one that took its place after a restart. Left out: the pruning of old closed questions, a doc.set
// whose reply is lost, and a program that writes the document without these rules.
type Device = "phone" | "laptop";
type Waiter = "asker" | "restarted";
type State = "none" | "open" | "answered" | "withdrawn";
type Round = 0 | 1 | 2;

let version = 0;
let round: Round = 0;
let state: State = "none";
let by: "nobody" | Device = "nobody";
let received = false;

// What a device shows, what it read before its write, and what it told the person.
let shown: { phone: Round; laptop: Round } = { phone: 0, laptop: 0 };
let pressing = { phone: "no", laptop: "no" };
let pressRead = { phone: 0, laptop: 0 };
let told = { phone: "nothing", laptop: "nothing" };

let withdrawing: "no" | "read" = "no";
let withdrawRead = 0;
let toldWithdrawn = { first: false, second: false };

let waiting = { asker: "no", restarted: "no" };
let pinned: { asker: Round; restarted: Round } = { asker: 0, restarted: 0 };
let waitRead = { asker: 0, restarted: 0 };

let answers = { first: 0, second: 0 };
let firsts = { first: 0, second: 0 };
let answeredAnotherRound = false;
const nth = (of: Round) => (of === 1 ? "first" : "second");

// ask.person(): a key whose last round was withdrawn is free, and the new round has an id of its own.
export function ask() {
  if (state !== "none" && state !== "withdrawn") return;
  if (round === 2) return;
  round = round === 0 ? 1 : 2;
  state = "open";
  by = "nobody";
  received = false;
  version++;
}

export function show(device: Device) {
  if (state !== "open" || pressing[device] !== "no") return;
  shown[device] = round;
  told[device] = "nothing";
}

export function pressReads(device: Device) {
  if (shown[device] === 0 || pressing[device] !== "no" || told[device] !== "nothing") return;
  if (round !== shown[device] || state === "withdrawn") told[device] = "withdrawn";
  else if (state === "answered") told[device] = "other";
  else {
    pressRead[device] = version;
    pressing[device] = "read";
  }
}

export function pressWrites(device: Device) {
  if (pressing[device] !== "read") return;
  pressing[device] = "no";
  // A refused write: the device reads again.
  if (pressRead[device] !== version) return;
  if (round !== shown[device]) answeredAnotherRound = true;
  answers[nth(round)]++;
  state = "answered";
  by = device;
  told[device] = "won";
  version++;
}

export function withdrawReads() {
  if (withdrawing !== "no" || state !== "open") return;
  withdrawRead = version;
  withdrawing = "read";
}

export function withdrawWrites() {
  if (withdrawing !== "read") return;
  withdrawing = "no";
  if (withdrawRead !== version) return;
  state = "withdrawn";
  toldWithdrawn[nth(round)] = true;
  version++;
}

// ask.wait() stays with the round it found first.
export function waitReads(waiter: Waiter) {
  if (round === 0 || (waiting[waiter] !== "no" && waiting[waiter] !== "looking")) return;
  if (waiting[waiter] === "no") pinned[waiter] = round;
  if (pinned[waiter] !== round || state === "withdrawn") waiting[waiter] = "withdrawn";
  else if (state === "answered" && received) waiting[waiter] = "again";
  else if (state === "answered") {
    waitRead[waiter] = version;
    waiting[waiter] = "taking";
  } else waiting[waiter] = "looking";
}

export function waitTakes(waiter: Waiter) {
  if (waiting[waiter] !== "taking") return;
  if (waitRead[waiter] !== version) {
    waiting[waiter] = "looking";
    return;
  }
  received = true;
  firsts[nth(round)]++;
  waiting[waiter] = "first";
  version++;
}

export const oneAnswerWins = () => answers.first <= 1 && answers.second <= 1;
export const noAnswerAfterTheWithdrawal = () =>
  !(toldWithdrawn.first && answers.first > 0) && !(toldWithdrawn.second && answers.second > 0);
export const aPressAnswersOnlyTheRoundItsCardShowed = () => !answeredAnotherRound;
export const theAnswerIsFirstOnce = () => firsts.first <= 1 && firsts.second <= 1;
export const onlyTheWinnerIsToldItWon = () =>
  !(told.phone === "won" && told.laptop === "won" && shown.phone === shown.laptop);
export const theOtherDeviceIsToldTheTruth = () =>
  !(told.phone === "other" && shown.phone === round && by !== "laptop") &&
  !(told.laptop === "other" && shown.laptop === round && by !== "phone");
export const aWaitSaysWithdrawnOnlyWhenItWas = () =>
  !(waiting.asker === "withdrawn" && answers[nth(pinned.asker)] > 0) &&
  !(waiting.restarted === "withdrawn" && answers[nth(pinned.restarted)] > 0);
