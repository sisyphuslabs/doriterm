import { expect, test } from "bun:test";
import { ciJobsInput, deployInput, workflowInput } from "./workflow-input.ts";

test("workflow inspection retains unmodeled triggers, permissions and job fields", () => {
  const workflow = {
    on: { push: { branches: ["dev"], tags: ["v*"] }, workflow_dispatch: null },
    concurrency: { group: "build" },
    jobs: {
      build: {
        "runs-on": "ubuntu-latest",
        steps: [{ run: "echo ok", shell: "bash" }],
        permissions: { contents: "read", issues: "write" },
      },
    },
  };
  expect(workflowInput.parse(workflow)).toEqual(workflow);
  expect(deployInput.parse(workflow)).toEqual(workflow);
});

test("malformed workflow inputs fail before the assertions read them", () => {
  expect(workflowInput.safeParse({ on: { push: { branches: "dev" } }, jobs: {} }).success).toBe(false);
  expect(ciJobsInput.safeParse({ build: { strategy: { matrix: { shard: 1 } } } }).success).toBe(false);
  expect(
    deployInput.safeParse({
      on: {},
      concurrency: { group: "build" },
      jobs: { build: { "runs-on": "ubuntu-latest", steps: [{ run: false }] } },
    }).success,
  ).toBe(false);
});
