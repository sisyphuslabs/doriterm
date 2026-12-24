// One fanout target's command: fanout.ts settle(), executor.ts executorFirst(), executor-invoke.ts run() and
// endpoint-transport.ts send(). The deadline may land between any two steps; a call already sent runs on.
type Step = "install" | "ready" | "noBun" | "sent" | "answered" | "stopped";

let step: Step = "install";
let reported: "" | "value" | "timeout" = "";
let startedLate = false;

const aborted = () => reported === "timeout";

export function deadline() {
  if (reported === "") reported = "timeout";
}

export function installEnds(found: boolean) {
  if (step === "install") step = found ? "ready" : "noBun";
}

// send() checks the target's signal after the install, before machine.exec.
export function sends() {
  if (step !== "ready") return;
  if (aborted()) {
    step = "stopped";
    return;
  }
  step = "sent";
  if (aborted()) startedLate = true;
}

// executorFirst's fallback checks it before it runs the work on the caller side.
export function fallsBack() {
  if (step !== "noBun") return;
  if (aborted()) {
    step = "stopped";
    return;
  }
  step = "sent";
  if (aborted()) startedLate = true;
}

export function answers() {
  if (step !== "sent") return;
  step = "answered";
  if (reported === "") reported = "value";
}

export const nothingStartsAfterTheTimeout = () => !startedLate;
export const onlyATimedOutTargetIsStopped = () => step !== "stopped" || aborted();
