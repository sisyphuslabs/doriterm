import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const WORKFLOWS = join(import.meta.dir, "..", "..", ".github", "workflows");

/** The ref of every `actions/cache`, `actions/cache/restore` and `actions/cache/save` step in a workflow. */
function cacheRefs(text: string): string[] {
  return [...text.matchAll(/uses:\s*actions\/cache(?:\/restore|\/save)?@(\S+)/g)].map(([, ref = ""]) => ref);
}

test("a workflow pins actions/cache's restore and save sub-actions to the same commit as actions/cache itself (#1147)", () => {
  // The sub-actions ship in the same repository and release: one left on an older commit keeps that release's Node
  // runtime (v4.3.0 runs on Node 20) after the main action moved on.
  const files = readdirSync(WORKFLOWS).filter((name) => name.endsWith(".yml"));
  const split = files.flatMap((name) => {
    const refs = new Set(cacheRefs(readFileSync(join(WORKFLOWS, name), "utf8")));
    return refs.size > 1 ? [`${name}: ${[...refs].join(", ")}`] : [];
  });
  expect(files.length).toBeGreaterThan(0);
  expect(split).toEqual([]);
});

type CacheStep = { uses?: string; with?: { path?: string; key?: string } };
type CacheJob = { steps?: CacheStep[] };

/** Every cache a workflow saves in one step and restores in another: its key's fixed prefix, path and side. */
function splitCaches(): { where: string; side: "save" | "restore"; prefix: string; path: string }[] {
  return readdirSync(WORKFLOWS)
    .filter((name) => name.endsWith(".yml"))
    .flatMap((file) => {
      const workflow = Bun.YAML.parse(readFileSync(join(WORKFLOWS, file), "utf8")) as {
        jobs: Record<string, CacheJob>;
      };
      return Object.entries(workflow.jobs).flatMap(([id, job]) =>
        (job.steps ?? []).flatMap((step) => {
          const side = /^actions\/cache\/(save|restore)@/.exec(step.uses ?? "")?.[1] as "save" | "restore" | undefined;
          if (side === undefined) return [];
          const key = step.with?.key ?? "";
          return [{ where: `${file}:${id}`, side, prefix: key.split("${{")[0] ?? key, path: step.with?.path ?? "" }];
        }),
      );
    });
}

// actions/cache matches a restore to a save only when their path lists are the same: the cache's version is a hash of
// them. ci.yml's Shard plan restored the e2e and relay file times from a path no save used, and from the runner temp
// folder, whose absolute path differs between E2B, InstaBox and GitHub's runners, so no run ever found a record and every
// shard plan split by count (#3846).
test("a cache saved in one job is restored at the same path, and never from a runner-specific folder", () => {
  const caches = splitCaches();
  const problems: string[] = [];
  for (const restore of caches.filter((cache) => cache.side === "restore")) {
    const saves = caches.filter((cache) => cache.side === "save" && cache.prefix.startsWith(restore.prefix));
    for (const save of saves) {
      if (save.where === restore.where) continue;
      if (save.path !== restore.path)
        problems.push(
          `${restore.where} restores ${restore.prefix}* at ${restore.path}, ${save.where} saves it at ${save.path}`,
        );
      if (save.path.includes("runner.temp"))
        problems.push(`${save.where} saves ${save.prefix}* under runner.temp, which differs between runner kinds`);
    }
  }
  expect(caches.some((cache) => cache.prefix === "e2e-timings-" && cache.side === "save")).toBe(true);
  expect(problems).toEqual([]);
});
