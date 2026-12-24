// openStream in skills/doriterm/scripts/src/hc-stream.ts: one framed stream to the core.
// Window 2 units. Write a has 3 units and waits for credit; write b has 1 and may be made in onData, in the same
// chunk that carries the credit. Left out: what the core does with the bytes, and a frame split across chunks.
type Id = "a" | "b";

let phase: "calling" | "open" | "stopped" = "calling";
let deadline = true;
let credit = 2;
let unacked = 0;
let left = { a: 3, b: 1 };
let state = { a: "unmade", b: "unmade" };
let queue = "";
let unsent = "";
let arrived = "";
let socket: "up" | "half" | "gone" = "up";

// pump(): frames the queue in order while there is credit, in one uninterrupted step.
const pump = () => {
  while (queue !== "" && credit > 0) {
    const id: Id = queue.startsWith("a") ? "a" : "b";
    credit--;
    unacked++;
    left[id]--;
    unsent += id;
    if (left[id] === 0) {
      state[id] = "sent";
      queue = queue.slice(1);
    }
  }
};

// stop(): refuses what still waits; flush() half-closes the socket once nothing is unsent.
const stop = () => {
  phase = "stopped";
  if (state.a === "waiting") state.a = "lost";
  if (state.b === "waiting") state.b = "lost";
  queue = "";
  if (unsent === "" && socket === "up") socket = "half";
};

const make = (id: Id) => {
  state[id] = "waiting";
  queue += id;
  pump();
};

export function replyArrives() {
  if (phase !== "calling") return;
  phase = "open";
  deadline = false;
}

export function deadlineFires() {
  if (phase !== "calling" || !deadline) return;
  deadline = false;
  stop();
}

export function write(id: Id) {
  if (phase === "calling" || state[id] !== "unmade") return;
  if (phase === "stopped") state[id] = "lost";
  else make(id);
}

export function creditArrives(units: 1 | 2, thenData: boolean) {
  if (phase !== "open" || arrived.length < units || unacked < units) return;
  unacked -= units;
  credit += units;
  pump();
  if (thenData && state.b === "unmade") make("b");
}

export function drain() {
  if (unsent === "" || socket !== "up") return;
  arrived += unsent.slice(0, 1);
  unsent = unsent.slice(1);
  if (phase === "stopped" && unsent === "") socket = "half";
}

export function close() {
  if (phase !== "open") return;
  stop();
}

export function connectionLost() {
  if (socket === "gone") return;
  socket = "gone";
  unsent = "";
  deadline = false;
  stop();
}

export const withinCredit = () => credit >= 0 && unacked + credit === 2;
export const writesStayWhole = () => !(arrived + unsent).includes("aba") && !(arrived + unsent).includes("aaba");
export const whatResolvedArrives = () =>
  socket !== "half" ||
  ((state.a !== "sent" || arrived.includes("aaa")) && (state.b !== "sent" || arrived.includes("b")));
export const nothingWaitsAfterTheEnd = () => phase !== "stopped" || (state.a !== "waiting" && state.b !== "waiting");
export const theCallCanAlwaysEnd = () => phase !== "calling" || deadline;
export const aStoppedStreamLetsGo = () => phase !== "stopped" || socket !== "up" || unsent !== "";
