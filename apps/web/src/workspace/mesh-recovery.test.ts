import { expect, test } from "bun:test";
import { recoveryStep } from "./mesh-recovery.ts";

test.each([
  ["nothing is said: nothing to do", { shown: false, canRestart: true, attempted: false, restarting: false }, "none"],
  [
    "said, first: the app restarts its host itself",
    { shown: true, canRestart: true, attempted: false, restarting: false },
    "restart",
  ],
  [
    "while that restart runs: no button yet",
    { shown: true, canRestart: true, attempted: true, restarting: true },
    "restarting",
  ],
  ["still out after it: Try again", { shown: true, canRestart: true, attempted: true, restarting: false }, "retry"],
  ["a browser has no host to restart", { shown: true, canRestart: false, attempted: false, restarting: false }, "none"],
] as const)("%s (#2378)", (_name, facts, step) => {
  expect(recoveryStep(facts)).toBe(step);
});
