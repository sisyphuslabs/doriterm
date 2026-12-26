// Exhaustive finite model for a one-line invite: one use, expiry and explicit cancellation.
let state: "idle" | "open" | "used" | "cancelled" | "expired" = "idle";
let now = 0;
let expires = 10;
let joins = 0;

export const mint = () => {
  if (state === "idle" && now < expires) state = "open";
};
export const tick = () => {
  if (now < expires) now += 1;
  if (state === "open" && now >= expires) state = "expired";
};
export const join = () => {
  if (state === "open" && now < expires) {
    state = "used";
    joins += 1;
  }
};
export const cancel = () => {
  if (state === "open") state = "cancelled";
};
export const singleUse = () => joins <= 1;
export const noJoinAfterTerminal = () => state !== "used" || joins === 1;
export const terminalIsSafe = () => state !== "open" || now < expires;
