// dt.sessions.restore([a, b]) in skills/doriterm/scripts/src/sessions.ts: rows start one by one, each start and each
// placement can fail, and the caller calls again for the rows it was told never started. Left out: two callers at once,
// and what the core does with a start whose reply was lost, except that the caller may not repeat it unread.
type Row = "a" | "b";
type Told = "nothing" | "started" | "notStarted" | "unknown";

let calls = 0;
let queue = "";
let placing: Row | "none" = "none";
let started = { a: 0, b: 0 };
let result: { a: Told; b: Told } = { a: "nothing", b: "nothing" };
let told: { a: Told; b: Told } = { a: "nothing", b: "nothing" };

const again = (row: Row) => (told[row] === "nothing" || told[row] === "notStarted" ? row : "");

// restore(): the first call names both rows, a later one only what is known not to have started.
export function call() {
  if (calls === 3 || queue !== "" || placing !== "none") return;
  queue = again("a") + again("b");
  if (queue !== "") calls++;
}

const next = () => {
  queue = queue.slice(1);
  if (queue === "") told = { a: result.a, b: result.b };
};

// terminal.run answers, refuses, or its reply is lost after the core may have started the program.
export function run(outcome: "started" | "refused" | "lostAfterStart" | "lostBefore") {
  if (queue === "" || placing !== "none") return;
  const row: Row = queue.startsWith("a") ? "a" : "b";
  if (outcome === "started" || outcome === "lostAfterStart") started[row]++;
  if (outcome === "started") {
    result[row] = "started";
    placing = row;
    return;
  }
  result[row] = outcome === "refused" ? "notStarted" : "unknown";
  next();
}

// placeIn() for each window that can show it, as one step: written or refused, the row keeps its new address.
export function place() {
  if (placing === "none") return;
  placing = "none";
  next();
}

const settled = () => queue === "" && placing === "none";
export const eachStartsOnce = () => started.a <= 1 && started.b <= 1;
export const everyStartIsTold = () =>
  !settled() ||
  ((started.a === 0 || told.a === "started" || told.a === "unknown") &&
    (started.b === 0 || told.b === "started" || told.b === "unknown"));
export const everyRowIsAnswered = () => calls === 0 || !settled() || (told.a !== "nothing" && told.b !== "nothing");
