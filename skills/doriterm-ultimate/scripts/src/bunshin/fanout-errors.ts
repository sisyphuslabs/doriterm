import { BunshinError } from "./error-base.ts";

// bunshin's fanout errors: options refused before any target runs, and a target past its limit.
export class FanoutOptionsError extends BunshinError {
  constructor(message: string, hint: string) {
    super("usage", "fanout_options", message, { hint });
    this.name = "FanoutOptionsError";
  }
}

export class FanoutDuplicateTargetError extends BunshinError {
  readonly machineId: string;
  constructor(machineId: string, alias: string) {
    super(
      "usage",
      "fanout_duplicate_target",
      `fanout target list contains machine ${machineId} (${alias}) more than once`,
      { hint: 'name each machine once, or pass { dedup: "first" }' },
    );
    this.name = "FanoutDuplicateTargetError";
    this.machineId = machineId;
  }
}

export class FanoutTimeoutError extends BunshinError {
  constructor(alias: string, machineId: string, limit: string) {
    super("timeout", "fanout_timeout", `fanout target ${alias} (${machineId}) exceeded ${limit}`, {
      hint: "raise timeoutSeconds, or check what still runs on that machine before retrying it",
    });
    this.name = "FanoutTimeoutError";
  }
}
