import { expect, spyOn, test } from "bun:test";
import FailureReporter from "./failure-reporter.ts";

test("a failure is located before suite teardown without printing terminal text (#4413)", () => {
  const log = spyOn(console, "log").mockImplementation(() => {});
  try {
    const reporter = new FailureReporter();
    const location = { file: "/work/e2e/input.e2e.ts", line: 5, column: 1 };
    const result = { duration: 42, workerIndex: 2, retry: 0, steps: [] };
    reporter.onTestEnd({ location, expectedStatus: "passed" }, { ...result, status: "passed" });
    reporter.onTestEnd({ location, expectedStatus: "failed" }, { ...result, status: "failed" });
    reporter.onTestEnd({ location, expectedStatus: "passed" }, { ...result, status: "skipped" });
    expect(log).not.toHaveBeenCalled();
    reporter.onTestEnd(
      { location, expectedStatus: "passed" },
      { ...result, status: "failed", error: { message: "private text", location: { ...location, line: 9 } } },
    );
    expect(log.mock.calls).toEqual([
      ["[web-e2e] input.e2e.ts:5:1 failed at input.e2e.ts:9:1 phase=test duration=42ms worker=2 retry=0"],
    ]);
  } finally {
    log.mockRestore();
  }
});
