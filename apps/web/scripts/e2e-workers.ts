import { HOST_BLOCK } from "../e2e/port-block.ts";

/** Each worker runs Chromium, an e2e host and a core; leave CPU capacity for those processes. */
export function e2eWorkers(cores: number): number {
  return Math.min(HOST_BLOCK, Math.max(2, Math.floor(cores / 3)));
}
