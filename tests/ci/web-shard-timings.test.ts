import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

interface Step {
  readonly if?: string;
  readonly run?: string;
  readonly uses?: string;
  readonly with?: { readonly name?: string; readonly "if-no-files-found"?: string };
}

const workflow = Bun.YAML.parse(readFileSync(join(import.meta.dir, "../../.github/workflows/ci.yml"), "utf8")) as {
  readonly jobs: { readonly "web-e2e-shard": { readonly steps: readonly Step[] } };
};
const steps = workflow.jobs["web-e2e-shard"].steps;

test("only a successful Web shard and timing record can publish coverage on retry (#4408)", () => {
  const play = steps.findIndex((step) => step.run?.includes("bun run test:e2e "));
  const record = steps.findIndex((step) => step.run?.includes("e2e-shards.ts record"));
  const upload = steps.findIndex((step) => step.with?.name?.startsWith("e2e-ran-"));
  expect(play).toBeGreaterThanOrEqual(0);
  expect(record).toBeGreaterThan(play);
  expect(upload).toBeGreaterThan(record);

  // The default step condition is success(). always() previously published the empty
  // output file created by shell redirection after Playwright was canceled.
  expect(steps[record]?.if ?? "success()").toBe("success()");
  expect(steps[upload]?.if ?? "success()").toBe("success()");
  expect(steps[upload]?.with?.["if-no-files-found"]).toBe("error");
});
