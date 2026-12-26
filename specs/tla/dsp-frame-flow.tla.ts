// How extensions/doriterm-dsp/index.ts sends a session's text to apps/web/src/dsp/session.ts: one frame at a time, the
// next once the terminal answers or ACK_TIMEOUT_MS passes. The link keeps order and may be slower than the timeout.
// When it drops, what it carried is lost and the terminal forgets the surface, so the next `adopt` is answered `gone`
// and the whole surface is sent again. Text grows by a letter or is rewritten; three frames and one drop are enough.
const FRAMES = 3;

type Kind = "open" | "adopt" | "frame" | "close" | "ack" | "gone";
type Mode = "append" | "replace";
interface Message {
  kind: Kind;
  s: number;
  mode: Mode;
  text: string;
}

const plain = (kind: Kind, s: number): Message => ({ kind, s, mode: "replace", text: "" });

let toTerminal: Message[] = [];
let toProgram: Message[] = [];
let dropped = false;

// The program: the text it holds, and the update no frame has taken yet.
let text = "";
let pending = false;
let mode: Mode = "replace";
let update = "";
let seq = 0;
let inflight = false;
let closing = false;
let exited = false;
// The program stopped waiting for a frame that may still be answered.
let gaveUp = false;

// The terminal: whether it holds the surface, and the text drawn on it.
let open = false;
let shown = "";

const unanswered = () =>
  toTerminal.some((message) => message.kind === "frame") || toProgram.some((message) => message.kind === "ack");

const setText = (next: string) => {
  if (next.startsWith(text)) {
    if (!pending) mode = "append";
    update += next.slice(text.length);
  } else {
    mode = "replace";
    update = next;
  }
  text = next;
  pending = true;
};
const publish = () => {
  if (inflight) gaveUp = true;
  inflight = false;
  toTerminal.push(plain("open", 0));
  mode = "replace";
  update = text;
  pending = true;
};

export const grow = () => {
  if (closing || text.length === 3) return;
  setText(text + "a");
};
export const rewrite = () => {
  if (closing || text.startsWith("b")) return;
  setText("b");
};
export const flush = () => {
  if (closing || inflight || !pending || seq === FRAMES) return;
  seq += 1;
  inflight = true;
  toTerminal.push({ kind: "frame", s: seq, mode, text: update });
  pending = false;
  update = "";
};
export const beacon = () => {
  if (closing || toTerminal.some((message) => message.kind === "adopt")) return;
  if (toProgram.some((message) => message.kind === "gone")) return;
  toTerminal.push(plain("adopt", 0));
};
export const ackTimesOut = () => {
  if (!inflight) return;
  inflight = false;
  gaveUp = true;
};
export const programReads = () => {
  if (exited || toProgram.length === 0) return;
  const message = toProgram[0];
  toProgram = toProgram.slice(1);
  if (message.kind === "gone") publish();
  else if (message.s === seq) {
    inflight = false;
    gaveUp = false;
  }
};
export const shutdown = () => {
  closing = true;
};
export const exit = () => {
  if (!closing || inflight || exited) return;
  toTerminal.push(plain("close", 0));
  exited = true;
};

export const terminalReads = () => {
  if (toTerminal.length === 0) return;
  const message = toTerminal[0];
  toTerminal = toTerminal.slice(1);
  if (message.kind === "open") {
    open = true;
    shown = "";
  } else if (message.kind === "close") {
    open = false;
    shown = "";
  } else if (message.kind === "adopt") {
    if (!open) toProgram.push(plain("gone", 0));
  } else if (open) {
    shown = message.mode === "append" ? shown + message.text : message.text;
    toProgram.push(plain("ack", message.s));
  }
};
export const linkDrops = () => {
  if (dropped) return;
  dropped = true;
  toTerminal = [];
  toProgram = [];
  open = false;
  shown = "";
};

/** A late answer would reach the shell as typed input once omo is gone. */
export const noAnswerAfterExit = () => !exited || gaveUp || !unanswered();
export const terminalShowsTheText = () => !open || pending || toTerminal.length > 0 || shown === text;
