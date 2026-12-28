import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { evaluate } from "./gh-expression.ts";

interface Job {
  readonly "runs-on": string;
  readonly strategy?: { readonly matrix: object };
}
const { jobs } = Bun.YAML.parse(
  readFileSync(join(import.meta.dir, "..", "..", ".github", "workflows", "release.yml"), "utf8"),
) as { jobs: Record<string, Job> };

/** The runner each movable Mac job asks for, given the repository variable and a dispatch's choice ("" on a tag). */
const runners = (variable: string, choice: string): unknown[] => {
  const contexts = { inputs: { mac_runners: choice }, vars: { DORITERM_RELEASE_MAC_RUNNERS: variable } };
  return [jobs["desktop-mac"], jobs["smoke-mac"]].map((job) => evaluate(job?.["runs-on"] ?? "", { contexts }));
};
const both = (label: string): string[] => [label, label];
const INSTABOX = both("instabox-macos");
const BLACKSMITH = both("blacksmith-6vcpu-macos-26");

test("a tag's Mac build and smoke run on InstaBox unless the repository variable says blacksmith", () => {
  expect(runners("", "")).toEqual(INSTABOX);
  expect(runners("anything else", "")).toEqual(INSTABOX);
  expect(runners("blacksmith", "")).toEqual(BLACKSMITH);
});

test("a dispatch follows the variable by default, and its own choice wins over it", () => {
  expect(runners("blacksmith", "variable")).toEqual(BLACKSMITH);
  expect(runners("", "variable")).toEqual(INSTABOX);
  expect(runners("", "blacksmith")).toEqual(BLACKSMITH);
  expect(runners("blacksmith", "instabox")).toEqual(INSTABOX);
});

test("no matrix depends on a repository variable: a changed one would build a finished release anew (#5267)", () => {
  expect(Object.keys(jobs).filter((name) => JSON.stringify(jobs[name]?.strategy ?? {}).includes("vars."))).toEqual([]);
});
