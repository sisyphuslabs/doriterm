#!/usr/bin/env bun
/**
 * Probes a deployed web app (apps/web/wrangler.jsonc) against the build in apps/web/dist: the shell at / and at a client
 * route (/pair, the SPA fallback), the Worker's /healthz, the manifest's scope, the service worker and the caching
 * headers, the page as the service worker asks for it, and /build.json, the version, commit (sha) and build time the build names; with EXPECTED_SHA set (the
 * production readback) that sha must be the commit just deployed. The shell loads the build's entry script and the
 * served sw.js precaches it, so an installed app's next load offers this build rather than keeping a stale shell. It
 * retries while the origin still serves something else, since a first deploy's custom domain takes a while to answer.
 * Once the origin passes, the version, commit and entry it serves go to the job summary (GITHUB_STEP_SUMMARY).
 *
 * Usage: bun .github/scripts/probe-web.ts <origin> [attempts]
 */
import { appendFileSync } from "node:fs";
import { join } from "node:path";

const DIST = join(import.meta.dir, "..", "..", "apps", "web", "dist");
const SHOWN = ["content-type", "cache-control", "x-content-type-options", "x-frame-options", "referrer-policy"];
const WAIT_MS = 10_000;

/** A browser's own words, since an edge setting that rewrites pages may leave other clients alone. */
const BROWSER = {
  "user-agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
  "accept-language": "en-US,en;q=0.9",
};
const NAVIGATION = {
  ...BROWSER,
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "sec-fetch-dest": "document",
  "sec-fetch-mode": "navigate",
  "sec-fetch-site": "none",
};
const WORKER_FETCH = {
  ...BROWSER,
  accept: "*/*",
  "sec-fetch-dest": "empty",
  "sec-fetch-mode": "cors",
  "sec-fetch-site": "same-origin",
};

export interface Probe {
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  /** Follows a redirect, as the browser does for the worker; a page must answer without one. */
  readonly follow?: boolean;
  readonly check: (response: Response, body: string) => string | undefined;
}

const header = (response: Response, name: string): string => response.headers.get(name) ?? "";

/** The Content-Security-Policy that public/_headers gives every page: the deployed shell must carry exactly this one. */
function declaredPolicy(headersFile: string): string {
  const policy = /^\/\*\n(?:  .*\n)*?  Content-Security-Policy: (.+)$/m.exec(headersFile)?.[1];
  if (policy === undefined) throw new Error("dist/_headers gives /* no Content-Security-Policy");
  return policy;
}

/** The build's entry script: the module the shell loads. */
function entryOf(index: string): string {
  const entry = /<script type="module"[^>]*\ssrc="(\/assets\/[^"]+\.js)"/.exec(index)?.[1];
  if (entry === undefined) throw new Error("dist/index.html loads no /assets/*.js module");
  return entry;
}

export function probes(index: string, worker: string, policy: string, build: string): readonly Probe[] {
  const asset = entryOf(index);
  // The precache list sw.js carries names its URLs relative to the scope, without the leading slash.
  if (!worker.includes(asset.slice(1))) throw new Error(`dist/sw.js does not precache ${asset}`);
  const shell = (response: Response, body: string): string | undefined => {
    if (!header(response, "content-type").startsWith("text/html")) return "not text/html";
    // Byte-equal: an edge that injected a script (Web Analytics) into the page fails here.
    if (body !== index) return "not this build's index.html";
    if (!header(response, "cache-control").includes("no-transform")) return "no no-transform";
    if (header(response, "x-content-type-options") !== "nosniff") return "no nosniff";
    if (header(response, "content-security-policy") !== policy) return "not _headers' Content-Security-Policy";
    return undefined;
  };
  return [
    { path: "/", headers: NAVIGATION, check: shell },
    { path: "/pair", headers: NAVIGATION, check: shell },
    // The worker installs this page only when its hash is the build's (vite.config.ts, #4995): one byte changed on the way
    // would refuse every later worker, in silence and for everyone.
    { path: "/index.html", headers: WORKER_FETCH, follow: true, check: shell },
    {
      // #3043: the uptime check's liveness route, the Worker's own answer and never a page.
      path: "/healthz",
      check: (response, body) => {
        if (header(response, "content-type") !== "application/json") return "not application/json";
        if (header(response, "cache-control") !== "no-store") return "not no-store";
        return body === '{"ok":true,"service":"doriface-web"}' ? undefined : "not the health answer";
      },
    },
    {
      path: "/manifest.webmanifest",
      check: (response, body) => {
        if (!header(response, "content-type").includes("manifest+json")) return "not application/manifest+json";
        const manifest: unknown = JSON.parse(body);
        const field = (key: string): unknown =>
          typeof manifest === "object" && manifest !== null ? Reflect.get(manifest, key) : undefined;
        return field("scope") === "/" && field("start_url") === "/" ? undefined : "scope or start_url is not /";
      },
    },
    {
      path: "/sw.js",
      check: (response, body) => {
        if (!header(response, "content-type").includes("javascript")) return "not javascript";
        if (!header(response, "cache-control").includes("no-cache")) return "cached without revalidation";
        return body === worker ? undefined : "not this build's sw.js";
      },
    },
    {
      path: "/build.json",
      check: (response, body) => {
        if (!header(response, "content-type").includes("json")) return "not json";
        if (!header(response, "cache-control").includes("no-cache")) return "cached without revalidation";
        return body === build ? undefined : "not this build's build.json";
      },
    },
    {
      path: asset,
      check: (response) => (header(response, "cache-control").includes("immutable") ? undefined : "not immutable"),
    },
  ];
}

export async function run(origin: string, probe: Probe): Promise<{ line: string; failure: string | undefined }> {
  const response = await fetch(`${origin}${probe.path}`, {
    headers: { ...probe.headers },
    redirect: probe.follow === true ? "follow" : "manual",
    cache: "no-store",
  });
  const body = await response.text();
  const shown = SHOWN.filter((name) => response.headers.has(name)).map((name) => `${name}: ${header(response, name)}`);
  const failure = response.status === 200 ? probe.check(response, body) : `status ${response.status}`;
  return { line: `${probe.path} -> ${response.status} | ${shown.join(" | ")}`, failure };
}

async function main(): Promise<void> {
  const origin = (Bun.argv[2] ?? "").replace(/\/+$/, "");
  const attempts = Number(Bun.argv[3] ?? "60");
  if (!/^https:\/\/[^/]+$/.test(origin) || !Number.isInteger(attempts) || attempts < 1) {
    console.error("usage: bun .github/scripts/probe-web.ts <https origin> [attempts]");
    process.exit(2);
  }
  const index = await Bun.file(join(DIST, "index.html")).text();
  const build = await Bun.file(join(DIST, "build.json")).text();
  const expectedSha = process.env["EXPECTED_SHA"] ?? "";
  const builtSha: unknown = Reflect.get(Object(JSON.parse(build)), "sha");
  if (expectedSha !== "" && builtSha !== expectedSha) {
    console.error(
      `::error title=Web probe::build.json names ${String(builtSha)}, not the deployed commit ${expectedSha}`,
    );
    process.exit(1);
  }
  const checks = probes(
    index,
    await Bun.file(join(DIST, "sw.js")).text(),
    declaredPolicy(await Bun.file(join(DIST, "_headers")).text()),
    build,
  );

  /** What the origin now serves, for the job summary: every row was just compared with this build. */
  function summarize(): void {
    const summary = process.env["GITHUB_STEP_SUMMARY"];
    if (summary === undefined || summary === "") return;
    const named = Object(JSON.parse(build));
    const version = String(Reflect.get(named, "version"));
    const builtAt = String(Reflect.get(named, "builtAt"));
    const rows = [
      `## Live: ${origin}`,
      "",
      "| Field | Value |",
      "| --- | --- |",
      `| Version | ${version} |`,
      `| Commit (build.json sha) | ${typeof builtSha === "string" ? builtSha : "none named"} |`,
      `| Built at | ${builtAt} |`,
      `| Entry script | ${entryOf(index)} |`,
      "| sw.js | this build's, precaching the entry |",
      "",
    ];
    appendFileSync(summary, rows.join("\n"));
  }

  /** One round of every probe; the next round starts WAIT_MS later, until one passes or the attempts run out. */
  async function attempt(n: number): Promise<boolean> {
    const results = await Promise.all(
      checks.map((probe) =>
        run(origin, probe).catch((error: unknown) => ({ line: `${probe.path} -> error`, failure: String(error) })),
      ),
    );
    const failed = results.filter((result) => result.failure !== undefined);
    if (failed.length === 0) {
      for (const result of results) console.log(result.line);
      console.log(`${origin}: serves this build (attempt ${n})`);
      summarize();
      return true;
    }
    console.log(`attempt ${n}: ${failed.map((result) => `${result.line} [${result.failure}]`).join("; ")}`);
    if (n >= attempts) return false;
    await Bun.sleep(WAIT_MS);
    return attempt(n + 1);
  }

  if (!(await attempt(1))) {
    console.error(`::error title=Web probe::${origin} does not serve this build`);
    process.exit(1);
  }
}

if (import.meta.main) await main();
