// Adding a missing member's machine around this host's own settle (apps/host/src/mesh, #4576): one member, at most two
// outages. Model code only: jitter lengths, the dial budget and the bridge's own process are left out.
type Phase = "idle" | "refused" | "asked";
let settling = false;
/** Settle timers not yet fired; only the newest one ends the settle (DialPolicy.uplinkReturned). */
let wakes = 0;
let outages = 0;
let present = false;
let presenceDue = false;
/** A reconcile asked for and not yet run (Reconciler.reconcile coalesces). */
let queued = true;
let phase: Phase = "idle";
/** The probe backoff after a real failure (ProbeBackoff.later). */
let backoff = false;
let failures = 0;
let added = false;
let askedDuringSettle = false;

export const uplinkReturned = () => {
  if (outages === 2) return;
  outages++;
  wakes++;
  settling = true;
  present = false;
};
export const settleWake = () => {
  if (wakes === 0) return;
  wakes--;
  if (wakes === 0) settling = false;
  if (!present) queued = true;
};

// DialPolicy.presence marks the member now and makes it due after its jitter; Reconciler.presence ends a backoff early.
export const presence = () => {
  if (present) return;
  present = true;
  presenceDue = true;
};
export const presenceWake = () => {
  if (!presenceDue) return;
  presenceDue = false;
  backoff = false;
  queued = true;
};

// Reconciler.#run up to the reservation, whose settle check is synchronous (LineGrants.reserveAdd).
export const reconcile = () => {
  if (!queued || phase !== "idle") return;
  queued = false;
  if (added || backoff) return;
  phase = settling && !present ? "refused" : "asked";
  if (phase === "asked" && settling && !present) askedDuringSettle = true;
};
// ProbeBackoff.deferred: no timer and no failure counted.
export const refusalRead = () => {
  if (phase !== "refused") return;
  phase = "idle";
};
export const herdrAnswers = (reached: boolean) => {
  if (phase !== "asked" || (!reached && failures === 2)) return;
  phase = "idle";
  if (reached) {
    added = true;
    return;
  }
  failures++;
  backoff = true;
};
export const backoffEnds = () => {
  if (!backoff) return;
  backoff = false;
  queued = true;
};

/** Something still pending will add a missing member. */
export const neverStranded = () => added || queued || phase !== "idle" || backoff || wakes > 0 || presenceDue;
/** A settle is no failed probe: only an answer from herdr starts the probe backoff. */
export const backoffFollowsAProbe = () => !backoff || failures > 0;
export const herdrNotAskedDuringSettle = () => !askedDuringSettle;
/** The policy's settle and its wake end together, so no refusal can outlive the wake that answers it. */
export const settleHasWake = () => !settling || wakes > 0;
