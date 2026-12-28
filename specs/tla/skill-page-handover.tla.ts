// dt.browser.handOver() in skills/doriterm/scripts/src/browser-handover.ts, with the desktop app as it answers: an agent
// gives its browser pane to the person. Two connections are open at the start: the agent's own, and one of another
// process, to this pane or to another pane of the same browser session, that hears nothing of the hand-over. Each may
// have a command under way. The app closes every connection, then loads the page anew, and only then asks the person.
// Nobody could end a hand-over that no window shows, so one without the app's `cut` is taken back (`givesUp`). An app
// that asked just then still refuses every agent until the person's press, whatever the document says: any program can
// write it and take the pane out of it, and the app can end and start again. So the app keeps the turn itself, saved
// before it asks, and offers the press also where the pane is gone.
// After a start the pane's machine can still be away: a press then ends the turn in the app alone, which remembers it,
// also over the next start, and the agent is told once that machine is here (`tellsLate`).
// Left out: what the site itself keeps (cookies, stored data), which stays by design, and a load that fails: nobody is
// asked to type then.
type Conn = "own" | "other";
type Hold = "agent" | "human" | "nobody" | "given back" | "granted again" | "pane gone";

let hold: Hold = "agent";
let open: Record<Conn, boolean> = { own: true, other: true };
let command: Record<Conn, boolean> = { own: false, other: false };
let page: "old" | "new" = "old";
let asked = false;
let cut = false;
let blocked = false;
let saved = false;
let typing = false;
let servedWhileTyping = false;
let returned = false;
let heard = false;
let waits = false;
let restarts: 0 | 1 = 0;
let appRestarts: 0 | 1 | 2 = 0;
let away = false;
// The hand-over the person ended while its machine was away, as the app saved it.
let remembered = false;
let pressedAway = false;
let cancelled = false;

export function sends(id: Conn) {
  if (open[id]) command[id] = true;
}

// The app runs a command that reached it over a connection it still serves.
export function serves(id: Conn) {
  if (!command[id]) return;
  command[id] = false;
  if (open[id] && typing) servedWhileTyping = true;
}

// Writes the hold, then closes this client's own connections.
export function handsOver() {
  if (hold === "agent") hold = "human";
}

export function closesOwn() {
  if (hold === "human") open.own = false;
}

// The app sees a hold without a grant: it closes what is left and takes no grant from here on.
export function appCuts() {
  if (hold !== "human" || blocked || away || remembered) return;
  open = { own: false, other: false };
  blocked = true;
  saved = true;
}

// A program takes the pane out of the layout, or the person closes it with its own button.
export function paneGoes() {
  if (hold === "human") hold = "pane gone";
}

// Every connection ends with the app; what it saved is in force before it opens a pane to anyone.
export function appStartsAgain() {
  if (appRestarts === 2) return;
  appRestarts = appRestarts === 0 ? 1 : 2;
  away = true;
  open = { own: false, other: false };
  blocked = saved;
  asked = false;
  typing = false;
  page = "old";
}

export function machineComes() {
  away = false;
}

export function appLoadsAnew() {
  if (blocked && !away) page = "new";
}

export function appWritesCut() {
  if (blocked && hold === "human") cut = true;
}

export function appAsks() {
  if (blocked && page === "new" && cut) asked = true;
}

export function givesUp() {
  if (hold === "human" && !cut) hold = "nobody";
}

// The app marked nothing, as the agent took the hand-over back just before: it lets go of the page again.
export function appLetsGo() {
  if (!blocked || cut || (hold !== "nobody" && hold !== "pane gone")) return;
  blocked = false;
  saved = false;
}

export function personTypes() {
  if (asked) typing = true;
}

// On the page's strip, or in the row above the window where that strip is not in view.
export function personGivesBack() {
  if (!cut) return;
  if (away && hold === "human") {
    remembered = true;
    pressedAway = true;
  }
  typing = false;
  asked = false;
  blocked = false;
  saved = false;
  cut = false;
  page = "old";
  if (away || hold !== "human") return;
  returned = true;
  hold = "given back";
}

// Asked of the app alone: neither which page of it handed the page over, nor whether the pane is drawn.
const canTell = () => remembered;

export function tellsLate() {
  if (away || hold !== "human" || !canTell()) return;
  returned = true;
  hold = "given back";
}

export function waitsForReturn() {
  if (!heard) waits = true;
}

// The wait reads the document after it subscribed, so it needs no event it may have missed.
export function hearsReturn() {
  if (waits && hold === "given back") heard = true;
}

export function hearsCancelled() {
  if (waits && hold === "pane gone") cancelled = true;
}

export function agentRestarts() {
  if (restarts === 1) return;
  restarts = 1;
  waits = false;
  open.own = false;
  command.own = false;
}

// An agent in another pane asks for that one: the app opens no pane while the person has a page.
export function otherConnects() {
  if (blocked) return;
  open.other = true;
}

// dt.browser.connect(): refused by the SDK while the hold says "human", and by the app while it asks.
export function connectsAgain() {
  if (blocked) return;
  if (hold !== "nobody" && (hold !== "given back" || !heard)) return;
  hold = "granted again";
  open.own = true;
}

export const nothingIsServedWhileThePersonTypes = () => !servedWhileTyping;
export const thePersonTypesOnlyIntoTheNewPage = () => !typing || page === "new";
export const noConnectionIsOpenWhileThePersonTypes = () => !typing || (!open.own && !open.other);
// Once the app confirmed it, only the person ends a hand-over.
export const aConfirmedHandOverStands = () => !cut || hold !== "nobody";
// However the pane goes, and whether or not the app starts again: only the person's press opens a pane to an agent.
export const onlyThePressOpensAPane = () => !cut || (blocked && !open.own && !open.other);
export const aReturnIsHeardOnlyAfterItHappened = () => !heard || returned;
export const aLostPaneIsNeverHeardAsAReturn = () => !cancelled || !heard;
// A press is never lost: while the hold still says that the person has the page, the app can tell its agent otherwise.
export const aPressMadeWhileAwayCanStillBeTold = () => !pressedAway || hold !== "human" || canTell();
export const aPageGivenBackIsNotAskedForAgain = () => !pressedAway || !asked;
// Whatever was cut off, an agent that waits again can still hear of the return.
export const aReturnStaysReadable = () => !returned || heard || hold === "given back";
