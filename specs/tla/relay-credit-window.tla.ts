// The client's half of a relay session's credit: SendWindow and WebSocketLink (packages/relay-client), the host's credit
// reports (session-link.ts) and the relay's own check (contract v1.7.2). One unit is 32 KiB: the window is 16, the
// contract's step 2. A message is 1, 3 or LARGEST units.
// Bounds: five messages and one session. Omitted: resume, the host's sends, and the first batch sized to what is free.
const WINDOW = 16;
const CONTRACT_STEP = 2;
/** What hosts since v0.1.39 let gather before they credit it, until #5062. */
const OLD_HOST_STEP = 8;
const CLIENT_STEP = CONTRACT_STEP;
/** MAX_DIALER_BATCH_BYTES. At 16 (MAX_BATCH_BYTES) this client stalls on an old host, or with step 8 is ended. */
const LARGEST = 8;

let hostStep = CONTRACT_STEP;
let sends = 0;
/** What waits for credit, oldest first: s, m or l for 1, 3 or LARGEST units. */
let waiting = "";
/** Sent and not yet credited, as the client counts it and as the relay does. */
let inFlight = 0;
let uncredited = 0;
/** With the host but not taken by its reader; taken but not credited; credited but not yet told to the client. */
let arrived = 0;
let held = 0;
let onTheWay = 0;
let ended = false;

const unitsOf = (size: string) => (size === "s" ? 1 : size === "m" ? 3 : LARGEST);

const pump = () => {
  while (waiting.length > 0) {
    const size = unitsOf(waiting.slice(0, 1));
    if (inFlight >= CLIENT_STEP && inFlight + size > WINDOW) return;
    waiting = waiting.slice(1);
    inFlight += size;
    if (uncredited >= CONTRACT_STEP && uncredited + size > WINDOW) ended = true;
    uncredited += size;
    arrived += size;
  }
};

/** The session's host is one that credits every 256 KiB. */
export const meetsOldHost = () => {
  if (sends === 0) hostStep = OLD_HOST_STEP;
};
export const send = (size: "s" | "m" | "l") => {
  if (ended || sends === 5) return;
  sends++;
  waiting += size;
  pump();
};
export const hostTakes = (size: "s" | "m" | "l") => {
  const units = unitsOf(size);
  if (ended || arrived < units) return;
  arrived -= units;
  held += units;
  if (held < hostStep) return;
  uncredited -= held;
  onTheWay += held;
  held = 0;
};
export const creditArrives = () => {
  if (ended || onTheWay === 0) return;
  inFlight -= onTheWay;
  onTheWay = 0;
  pump();
};

export const relayNeverEndsIt = () => !ended;
/** A message that waits has credit coming: bytes the host will still take, or credit on its way. */
export const neverStalls = () => ended || waiting === "" || arrived > 0 || onTheWay > 0;
export const relayCountsNoMore = () => uncredited <= inFlight;
