import { expect, test } from "bun:test";
import { type Job, NOT_ACQUIRED, planRerun } from "../../.github/scripts/macos-rerun.ts";

const LOSS = `The job ${NOT_ACQUIRED} even after multiple attempts`;
const lost = (name: string): Job => ({
  id: 1,
  name,
  labels: ["macos-latest"],
  conclusion: "cancelled",
  stepConclusions: [],
  annotations: [
    LOSS,
    "Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.",
  ],
});
const green = (name: string): Job => ({
  id: 2,
  name,
  labels: ["ubuntu-latest"],
  conclusion: "success",
  stepConclusions: ["success"],
  annotations: [],
});

// Runs 46458784207 to 46483349088 on 2026-11-30: only macOS jobs lost, so Deploy web shipped nothing until a hand re-run.
test("a first attempt that failed only on macOS runner losses re-runs those jobs", () => {
  expect(planRerun(1, [green("Check"), lost("Install (macOS)"), lost("Desktop (macOS)")])).toEqual({
    rerun: true,
    jobs: ["Install (macOS)", "Desktop (macOS)"],
  });
});

test("any other failure, a macOS job that really failed, or a second attempt stays red for a person", () => {
  expect(planRerun(1, [lost("iOS"), { ...green("Check"), conclusion: "failure" }]).rerun).toBe(false);
  expect(planRerun(1, [{ ...lost("iOS"), stepConclusions: ["success", "failure"] }]).rerun).toBe(false);
  expect(planRerun(1, [{ ...lost("iOS"), annotations: ["The run was canceled by @someone."] }]).rerun).toBe(false);
  expect(planRerun(1, [{ ...lost("iOS"), labels: ["ubuntu-latest"] }]).rerun).toBe(false);
  expect(planRerun(2, [lost("iOS")]).rerun).toBe(false);
  expect(planRerun(1, [green("Check")]).rerun).toBe(false);
});
