// dt.browser.stream() in skills/doriterm/scripts/src/browser-host.ts: it subscribes, connects, and hands the pane over
// once the latest focus state it heard is "nobody". A person may come and go three times; events arrive in order but
// late. A person who comes back after the hand-over, or whose event is still on its way, is left out: no caller can
// know that yet.
let focused = true;
let moves = 0;
// What the core has sent and the SDK has not read, oldest first.
let sent: "" | "L" | "C" | "LC" | "CL" | "LCL" | "CLC" = "";
let heard: "nothing" | "left" | "came" = "nothing";
let subscribed = false;
let reply: "none" | "focused" | "free" = "none";
let call: "pending" | "given" = "pending";
let givenAgainstTheNews = false;

export function subscribe() {
  subscribed = true;
}

export function leaves() {
  if (!focused || moves === 3 || call !== "pending") return;
  focused = false;
  moves++;
  if (!subscribed) return;
  if (sent === "") sent = "L";
  else if (sent === "C") sent = "CL";
  else if (sent === "LC") sent = "LCL";
}

export function comes() {
  if (focused || moves === 3 || call !== "pending") return;
  focused = true;
  moves++;
  if (!subscribed) return;
  if (sent === "") sent = "C";
  else if (sent === "L") sent = "LC";
  else if (sent === "CL") sent = "CLC";
}

export function hears() {
  if (sent === "") return;
  heard = sent === "L" || sent === "LC" || sent === "LCL" ? "left" : "came";
  if (sent === "L" || sent === "C") sent = "";
  else if (sent === "LC") sent = "C";
  else if (sent === "CL") sent = "L";
  else if (sent === "LCL") sent = "CL";
  else sent = "LC";
}

export function connects() {
  if (!subscribed || reply !== "none") return;
  reply = focused ? "focused" : "free";
}

export function handsOver() {
  if (reply === "none" || call !== "pending") return;
  const taken = heard === "nothing" ? reply === "focused" : heard === "came";
  if (taken) return;
  call = "given";
  givenAgainstTheNews = focused && sent === "";
}

export const neverHandedOverWhileFocused = () => !givenAgainstTheNews;
// Once every event is read, a pane nobody looks through can be handed over.
export const aPersonWhoLeftIsHeard = () =>
  focused || reply === "none" || sent !== "" || (heard === "nothing" ? reply === "free" : heard === "left");
