// Two photos, one Send at a time. A put may land before its reply. An abort knows
// only acknowledged paths. A lost answer or browser crash leaves the terminal as
// the last owner of a completed copy until hc removes its directory at exit.
// Bounds: one interrupted attempt and one retry. Omit bytes (see file-pieces).
let screen: "open" | "away" | "crashed" | "ended" = "open";
let selected = 0;
let urls = 0;
let attempt = 0;
let lastDisconnected = 0;
let savedSelection = 0;
let late = 0;
let active = false;
let inFlight = false;
let landed = 0;
let acknowledged = 0;
let deleting = 0;
let terminalOwned = 0;
let hostFiles = 0;
let dispatched = 0;
let required = 0;
let failed = false;

export const select = () => {
  if (screen !== "open" || active || selected === 2 || dispatched > 0) return;
  selected += 1;
  urls += 1;
};
export const send = () => {
  if (screen !== "open" || selected === 0 || active || attempt === 2 || failed) return;
  attempt += 1;
  active = true;
  inFlight = true;
};
export const hostFinishes = () => {
  if (!inFlight) return;
  inFlight = false;
  landed += 1;
  hostFiles += 1;
};
export const answer = () => {
  if (!active || acknowledged === landed) return;
  acknowledged += 1;
  if (acknowledged < selected) inFlight = true;
};
export const dispatch = () => {
  if (!active || acknowledged !== selected) return;
  required = selected;
  dispatched = acknowledged;
  selected = 0;
  urls = 0;
  active = false;
  acknowledged = 0;
  landed = 0;
};

// An RPC that left the browser can still land after the signal fired.
export const lateFinish = () => {
  if (late === 0) return;
  late -= 1;
  hostFiles += 1;
  if (screen === "open") deleting += 1;
  else terminalOwned += 1;
};

function abort() {
  if (inFlight) late += 1;
  deleting += landed;
  landed = 0;
  acknowledged = 0;
  inFlight = false;
  active = false;
}

export const remove = () => {
  if (screen !== "open" || selected === 0) return;
  abort();
  selected -= 1;
  urls -= 1;
  failed = false;
};
export const cancel = () => {
  if (!active) return;
  abort();
  failed = true;
};
export const retry = () => {
  if (screen === "open") failed = false;
};
export const disconnect = () => {
  if (screen !== "open") return;
  savedSelection = selected;
  lastDisconnected = attempt;
  terminalOwned += landed - acknowledged;
  landed = acknowledged;
  abort();
  urls = 0;
  screen = "away";
};
export const reconnect = () => {
  if (screen !== "away") return;
  screen = "open";
  urls = selected;
};
export const crash = () => {
  if (screen === "ended" || screen === "crashed") return;
  screen = "crashed";
  if (inFlight) late += 1;
  terminalOwned += landed + deleting;
  landed = 0;
  deleting = 0;
  acknowledged = 0;
  active = false;
  inFlight = false;
  selected = 0;
  urls = 0;
};
export const unlink = () => {
  if (deleting === 0) return;
  deleting -= 1;
  hostFiles -= 1;
};
export const unlinkUnavailable = () => {
  if (deleting === 0) return;
  deleting -= 1;
  terminalOwned += 1;
};
export const terminalEnds = () => {
  screen = "ended";
  late = 0;
  active = false;
  inFlight = false;
  urls = 0;
  selected = 0;
  hostFiles = 0;
  landed = 0;
  acknowledged = 0;
  deleting = 0;
  terminalOwned = 0;
};

export const noLeakedUrls = () => urls === (screen === "open" ? selected : 0);
export const onlyCompleteSends = () => dispatched === required && acknowledged <= landed;
export const noStaleAttempt = () => active || (!inFlight && landed === 0 && acknowledged === 0);
export const reconnectRequiresFreshSend = () => !active || (screen === "open" && attempt > lastDisconnected);
export const disconnectKeepsSelectionOnly = () =>
  screen !== "away" || (selected === savedSelection && acknowledged === 0 && urls === 0);
export const everyCopyAccountedFor = () =>
  screen === "ended" ? hostFiles === 0 : hostFiles === landed + deleting + terminalOwned + dispatched;
export const noFilesBeforeSend = () => attempt > 0 || hostFiles === 0;
export const noPendingCrashWork = () => screen !== "crashed" || (deleting === 0 && landed === 0 && urls === 0);
export const noOrphansAfterTerminalGc = () => screen !== "ended" || hostFiles === 0;
