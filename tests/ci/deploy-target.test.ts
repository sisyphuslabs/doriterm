import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Target, targetProblems } from "../../.github/scripts/deploy-target.ts";

const ROOT = join(import.meta.dir, "..", "..");
const WEB = join(ROOT, "apps", "web", "wrangler.jsonc");
const STAGING: Target = {
  env: "staging",
  worker: "doriface-web-staging",
  hosts: ["staging.app.doriterm.com", "doriface-staging.omo.dev"],
  productionWorker: "doriface-web",
};
const PRODUCTION: Target = {
  env: "",
  worker: "doriface-web",
  hosts: ["app.doriterm.com", "doriface.omo.dev"],
  productionWorker: undefined,
};

const web = (): Record<string, unknown> => Bun.JSONC.parse(readFileSync(WEB, "utf8")) as Record<string, unknown>;

/**
 * apps/web/wrangler.jsonc with its staging section, and the production top level, changed as a pull request could
 * change them.
 */
const edited = (
  edit: (staging: Record<string, unknown>, production: Record<string, unknown>) => void,
): Record<string, unknown> => {
  const config = web() as { env: { staging: Record<string, unknown> } };
  edit(config.env.staging, config);
  return config;
};

test("the web app's own configuration deploys staging and production to exactly their hosts", () => {
  expect(targetProblems(web(), STAGING)).toEqual([]);
  expect(targetProblems(web(), PRODUCTION)).toEqual([]);
});

// #816: a staging job runs the pull request's own wrangler.jsonc with the deploy token.
test("a staging section that would reach a production host or worker is refused", () => {
  const configs = [
    edited((staging) => {
      staging["routes"] = [{ pattern: "app.doriterm.com", custom_domain: true }];
    }),
    edited((staging) => {
      staging["name"] = "doriface-web";
    }),
    edited((staging) => {
      staging["routes"] = [
        ...(staging["routes"] as unknown[]),
        { pattern: "doriface.omo.dev/*", zone_name: "omo.dev" },
      ];
    }),
    edited((staging) => {
      staging["workers_dev"] = true;
    }),
    edited((staging) => {
      staging["route"] = "app.doriterm.com/*";
    }),
  ];
  for (const config of configs) expect(targetProblems(config, STAGING)).not.toEqual([]);
});

/** apps/mcp/wrangler.jsonc with its staging section changed. */
const mcp = (edit: (staging: Record<string, unknown>) => void = () => undefined): Record<string, unknown> => {
  const text = readFileSync(join(ROOT, "apps", "mcp", "wrangler.jsonc"), "utf8");
  const config = Bun.JSONC.parse(text) as { env: { staging: Record<string, unknown> } };
  edit(config.env.staging);
  return config;
};

// #2780: a staging Worker without a host of its own. The word stands for the account's address, which no file here names.
test("a staging section may answer on workers.dev alone, only where its job says so, and production never", () => {
  const job: Target = {
    env: "staging",
    worker: "doriterm-mcp-staging",
    hosts: ["workers.dev"],
    productionWorker: "doriterm-mcp",
  };
  expect(targetProblems(mcp(), job)).toEqual([]);
  const production = { env: "", worker: "doriterm-mcp", productionWorker: undefined };
  expect(targetProblems(mcp(), { ...production, hosts: ["mcp.doriterm.com"] })).toEqual([]);
  // Without a list of its own wrangler gives the section the top level's routes, which are production's.
  const inherited = mcp((staging) => delete staging["routes"]);
  expect(targetProblems(inherited, job)).toEqual([expect.stringContaining('"routes" is not set')]);
  const changes: ((staging: Record<string, unknown>) => void)[] = [
    (staging) => void (staging["routes"] = [{ pattern: "mcp.doriterm.com", custom_domain: true }]),
    (staging) => void (staging["workers_dev"] = false),
    (staging) => void (staging["preview_urls"] = true),
    (staging) => void (staging["name"] = "doriterm-mcp"),
  ];
  for (const change of changes) expect(targetProblems(mcp(change), job)).toHaveLength(1);
  // The job must say it, alone: another job's section may not, and neither may production.
  expect(targetProblems(mcp(), { ...job, hosts: ["staging.mcp.doriterm.com"] })).not.toEqual([]);
  expect(targetProblems(mcp(), { ...job, hosts: ["workers.dev", "mcp.doriterm.com"] })).not.toEqual([]);
  const open = { ...mcp(), workers_dev: true, routes: [] };
  expect(targetProblems(open, { ...production, hosts: ["workers.dev"] })).not.toEqual([]);
});

// #1218: what the routes cannot show is that a binding still reaches the production worker or its resources.
test("a staging section whose bindings reach production is refused", () => {
  const shared = (key: string, binding: unknown) =>
    edited((staging, production) => {
      production[key] = [binding];
      staging[key] = [binding];
    });
  const configs = [
    edited((staging) => {
      staging["services"] = [{ binding: "WEB", service: "doriface-web" }];
    }),
    edited((staging) => {
      staging["durable_objects"] = { bindings: [{ name: "ROOM", class_name: "Room", script_name: "doriface-web" }] };
    }),
    shared("kv_namespaces", { binding: "CACHE", id: "production-kv" }),
    shared("r2_buckets", { binding: "MEDIA", bucket_name: "doriface-media" }),
    edited((staging, production) => {
      production["d1_databases"] = [{ binding: "DB", database_name: "doriface", database_id: "production-d1" }];
      staging["d1_databases"] = [{ binding: "DB", database_name: "doriface-staging", database_id: "production-d1" }];
    }),
    edited((staging, production) => {
      production["d1_databases"] = [{ binding: "DB", database_name: "doriface", database_id: "production-d1" }];
      staging["d1_databases"] = [{ binding: "DB", database_name: "doriface", database_id: "staging-d1" }];
    }),
    edited((staging, production) => {
      production["queues"] = { producers: [{ binding: "JOBS", queue: "doriface-jobs" }] };
      staging["queues"] = { producers: [{ binding: "JOBS", queue: "doriface-jobs" }] };
    }),
    edited((staging, production) => {
      production["queues"] = { consumers: [{ queue: "doriface-jobs" }] };
      staging["queues"] = { consumers: [{ queue: "doriface-jobs" }] };
    }),
    edited((staging) => {
      staging["workflows"] = [{ name: "sync", binding: "SYNC", class_name: "Sync", script_name: "doriface-web" }];
    }),
    edited((staging) => {
      staging["tail_consumers"] = [{ service: "doriface-web" }];
    }),
    shared("hyperdrive", { binding: "PG", id: "production-pg" }),
    shared("vectorize", { binding: "INDEX", index_name: "doriface-index" }),
  ];
  for (const config of configs) expect(targetProblems(config, STAGING)).not.toEqual([]);
});

// The baseline for "production" is the worker the workflow names, not the pull request's own top level: renaming the
// top level in the same edit would otherwise let staging bind the real production worker.
test("a staging check takes the production worker from its job and refuses a renamed top level", () => {
  const renamed = edited((staging, production) => {
    production["name"] = "doriface-web-renamed";
    staging["services"] = [{ binding: "WEB", service: "doriface-web" }];
  });
  expect(targetProblems(renamed, STAGING)).toEqual([
    'the top level\'s worker is "doriface-web-renamed", not doriface-web',
    'services[].service "doriface-web" is the production worker',
  ]);
});

test("a staging section that binds its own resources and workers passes", () => {
  const config = edited((staging, production) => {
    production["kv_namespaces"] = [{ binding: "CACHE", id: "production-kv" }];
    production["d1_databases"] = [{ binding: "DB", database_name: "doriface", database_id: "production-d1" }];
    staging["kv_namespaces"] = [{ binding: "CACHE", id: "staging-kv" }];
    staging["d1_databases"] = [{ binding: "DB", database_name: "doriface-staging", database_id: "staging-d1" }];
    staging["services"] = [{ binding: "WEB", service: "doriface-web-staging" }];
    staging["durable_objects"] = { bindings: [{ name: "ROOM", class_name: "Room" }] };
    production["r2_buckets"] = [{ binding: "MEDIA", bucket_name: "doriface-media" }];
    production["queues"] = { producers: [{ binding: "JOBS", queue: "doriface-jobs" }] };
    staging["r2_buckets"] = [{ binding: "MEDIA", bucket_name: "doriface-media-staging" }];
    staging["queues"] = {
      producers: [{ binding: "JOBS", queue: "doriface-jobs-staging" }],
      consumers: [{ queue: "doriface-jobs-staging" }],
    };
  });
  expect(targetProblems(config, STAGING)).toEqual([]);
  expect(targetProblems(config, PRODUCTION)).toEqual([]);
});
