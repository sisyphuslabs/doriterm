/**
 * Why a wrangler configuration would reach anything but the expected worker and hosts (#816, #1218). A staging job
 * deploys a pull request's own wrangler.jsonc with the deploy token, so a staging section naming a production host, the
 * production worker, or a production resource would reach production from the staging job, past the manual production
 * gate. deploy-wrangler.ts, the only way the deploy jobs run wrangler, refuses any command whose configuration this
 * finds a problem with (#1918). It compares the section that `wrangler deploy --env <env>`
 * reads (the top level for "") with the worker name and the exact route patterns given, with workers.dev and preview
 * URLs off; a non-production job whose only host is "workers.dev" wants that address and no route instead (#2780). For a non-production env it also compares the bindings listed in SCRIPT_BINDINGS and RESOURCE_BINDINGS:
 * none may name the production worker, which the job passes as PRODUCTION_WORKER so a renamed top level cannot move
 * it, and none may name a resource the same file's top level (production) binds. A pull request that drops a binding
 * from the top level in the same edit is not caught by the resource comparison: the job holds no other copy of
 * production's bindings. Binding kinds outside those two lists are not compared.
 */

/** The one host of a job whose Worker has no name of its own yet. */
const WORKERS_DEV = "workers.dev";

/** What a job expects its configuration to deploy: `env` "" is the top level, which is production. */
export interface Target {
  env: string;
  worker: string;
  hosts: readonly string[];
  /** The production worker, from the job rather than the file; required for any env but "". */
  productionWorker: string | undefined;
}

export const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {};

export const bindings = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.map(record) : []);

const at = (value: unknown, path: readonly string[]): unknown =>
  path.reduce<unknown>((node, key) => record(node)[key], value);

/** Every identifier a binding list sets in `fields`, paired with the field that holds it. */
const identifiers = (
  from: Record<string, unknown>,
  path: readonly string[],
  fields: readonly string[],
): { field: string; value: string }[] =>
  bindings(at(from, path)).flatMap((binding) =>
    fields.flatMap((field) => {
      const value = binding[field];
      return typeof value === "string" ? [{ field, value }] : [];
    }),
  );

/** Bindings that name another script, and so must not name the production worker. */
const SCRIPT_BINDINGS: readonly (readonly [readonly string[], readonly string[]])[] = [
  [["services"], ["service"]],
  [["durable_objects", "bindings"], ["script_name"]],
  [["workflows"], ["script_name"]],
  [["tail_consumers"], ["service"]],
];

/** Bindings that name a resource in the account, and so must not name one the production section already binds. */
const RESOURCE_BINDINGS: readonly (readonly [readonly string[], readonly string[]])[] = [
  [["kv_namespaces"], ["id"]],
  [["r2_buckets"], ["bucket_name"]],
  [["d1_databases"], ["database_id", "database_name"]],
  [["queues", "producers"], ["queue"]],
  [["queues", "consumers"], ["queue"]],
  [["hyperdrive"], ["id"]],
  [["vectorize"], ["index_name"]],
];

/** The section `wrangler <command> --env <env>` reads: the top level for "". */
export const sectionOf = (config: Record<string, unknown>, env: string): Record<string, unknown> =>
  env === "" ? config : record(record(config["env"])[env]);

/** Every way `config` (parsed wrangler.jsonc) would deploy elsewhere than `target`; empty when it deploys only there. */
export function targetProblems(config: Record<string, unknown>, target: Target): string[] {
  const { env, worker, hosts, productionWorker } = target;
  const section = sectionOf(config, env);
  /** The Worker's own address under the account's name, which no file here holds. Production never answers there. */
  const onWorkersDev = env !== "" && hosts.length === 1 && hosts[0] === WORKERS_DEV;
  const routes: unknown = section["routes"] ?? [];
  const patterns = Array.isArray(routes) ? routes.map((route) => record(route)["pattern"]) : [];

  /** What a non-production section must not reach: the production worker and the resources production binds. */
  const productionProblems =
    env === ""
      ? []
      : [
          ...(config["name"] === productionWorker
            ? []
            : [`the top level's worker is ${JSON.stringify(config["name"])}, not ${productionWorker ?? ""}`]),
          ...SCRIPT_BINDINGS.flatMap(([path, fields]) =>
            identifiers(section, path, fields)
              .filter(({ value }) => value === productionWorker)
              .map(
                ({ field, value }) => `${path.join(".")}[].${field} ${JSON.stringify(value)} is the production worker`,
              ),
          ),
          ...RESOURCE_BINDINGS.flatMap(([path, fields]) => {
            const production = new Set(identifiers(config, path, fields).map(({ value }) => value));
            return identifiers(section, path, fields)
              .filter(({ value }) => production.has(value))
              .map(
                ({ field, value }) => `${path.join(".")}[].${field} ${JSON.stringify(value)} is a production resource`,
              );
          }),
        ];

  return [
    ...(section["name"] === worker ? [] : [`the worker is ${JSON.stringify(section["name"])}, not ${worker}`]),
    ...(section["route"] === undefined ? [] : ['a "route" field is set; only "routes" is expected']),
    ...(section["workers_dev"] === onWorkersDev ? [] : [`workers_dev is not ${onWorkersDev}`]),
    // Wrangler gives a section without a list of its own the top level's routes, which are production's.
    ...(onWorkersDev && section["routes"] === undefined ? ['"routes" is not set; an empty list is expected'] : []),
    ...(section["preview_urls"] === false ? [] : ["preview_urls is not false"]),
    ...(Array.isArray(routes) ? [] : ['"routes" is not a list']),
    ...patterns
      .filter((pattern) => typeof pattern !== "string" || !hosts.includes(pattern))
      .map((pattern) => `route ${JSON.stringify(pattern)} is not one of ${hosts.join(", ")}`),
    ...(onWorkersDev ? [] : hosts.filter((host) => !patterns.includes(host))).map((host) => `no route for ${host}`),
    ...productionProblems,
  ];
}
