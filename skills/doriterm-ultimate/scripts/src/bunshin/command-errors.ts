import { NEXT_STEP } from "../dialect/kinds.ts";
import { BunshinError } from "./errors.ts";
// Names and messages from bunshin's packages/machine-sdk/src/command-handle.ts and terminal-frame.ts.

export class TerminalLifecycleUnsupportedError extends BunshinError {
  constructor() {
    super("unsupported", "terminal_lifecycle", "machine does not advertise terminal-lifecycle:v1", {
      hint: "wait on this machine with handle.wait() without until, or read handle.status()",
    });
    this.name = "TerminalLifecycleUnsupportedError";
  }
}

export class TerminalFrameError extends BunshinError {
  constructor(label: string) {
    super("bug", "terminal_frame", `${label} is not a terminal result`, { hint: NEXT_STEP.bug });
    this.name = "TerminalFrameError";
  }
}
