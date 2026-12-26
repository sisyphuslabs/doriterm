// A recorded command's readers in skills/doriterm/scripts/src/bunshin/recorded-command*.ts. The program prints a, b, c;
// a is in the frame the spawn answered. Two status() calls share one reader; one wait({ until }) starts where the latest
// read ended; a write() gets a frame it hands to nobody. Left out: gaps in what the machine kept, output() and wait().
type Call = "one" | "two";

const TEXT = "abc";
let printed: 1 | 2 | 3 = 1;
let written = false;
let statusAt = 0;
let lastRead = 0;
let handedTo = 0;
let status = { one: "idle", two: "idle" };
let from = { one: 0, two: 0 };
let statusText = "";
let wait: "idle" | "polling" | "done" = "idle";
let waitFrom = 0;
let waitAt = 0;
let waitText = "";
let polls = 0;

const handOut = () => {
  if (handedTo < printed) handedTo = printed;
  lastRead = printed;
};

export function print() {
  if (printed === 1) printed = 2;
  else if (printed === 2) printed = 3;
}

// send() in recorded-command-write.ts: the frame says the state; the text stays unread.
export function write() {
  if (written) return;
  written = true;
}

// inStatusTurn(): the second call starts once the first has moved the reader on.
export function statusAsks(id: Call) {
  if (status[id] !== "idle") return;
  if (status.one === "asking" || status.two === "asking") return;
  from[id] = statusAt;
  status[id] = "asking";
}

export function statusHears(id: Call) {
  if (status[id] !== "asking") return;
  statusText += TEXT.slice(from[id], printed);
  statusAt = printed;
  handOut();
  status[id] = "answered";
}

export function waitStarts() {
  if (wait !== "idle") return;
  waitFrom = lastRead;
  waitAt = lastRead;
  wait = "polling";
}

// waitUntil(): each poll adds to what the ones before it read.
export function waitHears(matched: boolean) {
  if (wait !== "polling") return;
  waitText += TEXT.slice(waitAt, printed);
  waitAt = printed;
  handOut();
  polls++;
  if (matched || polls === 3) wait = "done";
}

export const statusRepeatsNothing = () => statusText === TEXT.slice(0, statusText.length);
export const waitAnswersAllItRead = () => waitText === TEXT.slice(waitFrom, waitAt);
export const nothingIsSkippedUnseen = () => wait === "idle" || waitFrom <= handedTo;
