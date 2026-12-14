import { BunshinError } from "./error-base.ts";

export class TaskContextRequiredError extends BunshinError {
  constructor() {
    super(
      "usage",
      "task_context_required",
      "step() requires a task context; call machine.withTask(taskId) first",
      { hint: "call step() on the machine machine.withTask(taskId) returns" },
    );
    this.name = "TaskContextRequiredError";
  }
}

type LedgerMismatchDetails = {
  readonly taskId: string;
  readonly stepName: string;
  readonly opSeq: number;
  readonly expectedOpId: string;
  readonly actualOpId: string;
};

// bunshin's client-errors.ts: a re-driven step whose opId moved aborts instead of running again.
export class LedgerMismatchError extends BunshinError {
  readonly taskId: string;
  readonly stepName: string;
  readonly opSeq: number;
  readonly expectedOpId: string;
  readonly actualOpId: string;
  constructor(details: LedgerMismatchDetails) {
    super(
      "usage",
      "ledger_mismatch",
      `ledger mismatch for task ${details.taskId} step "${details.stepName}" at opSeq ${details.opSeq}: ` +
        `journal recorded ${details.expectedOpId}, re-drive produced ${details.actualOpId}`,
      {
        hint: "re-drive the step with the inputs it first ran with, or start a new taskId",
      },
    );
    this.name = "LedgerMismatchError";
    this.taskId = details.taskId;
    this.stepName = details.stepName;
    this.opSeq = details.opSeq;
    this.expectedOpId = details.expectedOpId;
    this.actualOpId = details.actualOpId;
  }
}
