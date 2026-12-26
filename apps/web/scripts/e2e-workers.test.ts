import { expect, test } from "bun:test";
import { HOST_BLOCK } from "../e2e/port-block.ts";
import { e2eWorkers } from "./e2e-workers.ts";

test.each([
  [1, 2],
  [2, 2],
  [4, 2],
  [6, 2],
  [8, 2],
  [16, 5],
])("%i cores use %i e2e workers", (cores, workers) => {
  expect(e2eWorkers(cores)).toBe(workers);
});

test.each([40, 64, 66, 68, 128, 256])(
  "%i cores keep web and layout ports outside the worker range (#4330)",
  (cores) => {
    const workers = e2eWorkers(cores);
    expect(workers).toBe(Math.min(Math.max(2, Math.floor(cores / 3)), HOST_BLOCK));
    const slots = Array.from({ length: workers }, (_, slot) => slot);
    expect(slots).not.toContain(HOST_BLOCK);
    expect(slots).not.toContain(HOST_BLOCK + 1);
  },
);
