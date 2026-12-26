import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

interface Step {
  readonly name?: string;
  readonly id?: string;
  readonly uses?: string;
  readonly with?: Readonly<Record<string, unknown>>;
}
interface Job {
  readonly "runs-on"?: string;
  readonly steps: readonly Step[];
}

const job = (file: string, id: string): Job => {
  const path = join(import.meta.dir, "..", "..", ".github", "workflows", file);
  const found = (Bun.YAML.parse(readFileSync(path, "utf8")) as { jobs: Record<string, Job> }).jobs[id];
  if (found === undefined) throw new Error(`${file} has no job ${id}`);
  return found;
};
const bench = job("render-bench.yml", "bench");
const fill = job("bench-cache.yml", "fill");
/** What decides a cache's key and content: the steps from the version lookup to the install. */
const cached = ({ steps }: Job): readonly Step[] =>
  steps.slice(
    steps.findIndex((step) => step.id === "playwright"),
    steps.findIndex((step) => step.id === "chromium") + 1,
  );

// A release's bench reads only dev's caches: a key that differs in anything leaves it to download everything again.
test("dev fills the caches under the keys, image and steps the render bench reads them with", () => {
  expect(cached(bench).filter((step) => step.uses?.startsWith("actions/cache")).length).toBe(2);
  expect(cached(fill)).toEqual(cached(bench));
  expect(fill["runs-on"]).toBe(bench["runs-on"]);
});
