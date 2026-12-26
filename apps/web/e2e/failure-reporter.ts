import type { Location, Reporter, TestCase, TestResult, TestStep } from "@playwright/test/reporter";
import { basename } from "node:path";

function failureStep(steps: readonly TestStep[]): TestStep | undefined {
  const failed = steps.find((step) => step.error !== undefined);
  return failed && (failureStep(failed.steps) ?? failed);
}

function at(location: Location): string {
  return `${basename(location.file)}:${location.line}:${location.column}`;
}

// A cancelled shard may never print the list reporter's final summary (#4413). Emit the failing
// location immediately. Error messages, assertion values and step titles can contain terminal data.
export default class FailureReporter implements Reporter {
  onTestEnd(
    test: Pick<TestCase, "location" | "expectedStatus">,
    result: Pick<TestResult, "status" | "steps" | "duration" | "workerIndex" | "retry" | "error">,
  ): void {
    if (result.status === test.expectedStatus || result.status === "skipped") return;
    const step = failureStep(result.steps);
    const location = result.error?.location ?? step?.location ?? test.location;
    console.log(
      `[web-e2e] ${at(test.location)} ${result.status} at ${at(location)} ` +
        `phase=${step?.category ?? "test"} duration=${result.duration}ms worker=${result.workerIndex} retry=${result.retry}`,
    );
  }
}
