#!/usr/bin/env bun
/**
 * The bundle budget (B10, #3459): the gzip size of what a first visit to `/` downloads before the app runs, checked
 * against perf/budgets.json on every pull request (ci.yml's Check job, after the web build).
 *
 *   bun perf/bundle-budget.ts [--dist DIST] [--budgets FILE]
 *
 * The initial graph is index.html, its module entry script, every `modulepreload` and stylesheet link, and every module
 * those reach through a static `import`/`export ... from`. A dynamic `import()` is a lazy chunk and is not followed, so
 * a route split out of the entry stays out of the sum. Sizes are gzip at zlib's default level, the figure Vite's build
 * report prints. Over the limit it exits 1 with the table of the largest files, so the run page names what grew.
 */
import { appendFileSync, readFileSync } from "node:fs";
import { join, posix, resolve } from "node:path";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";

export interface GraphFile {
  /** The path the browser asks for, relative to the dist root (`assets/index-x.js`). */
  readonly path: string;
  readonly kind: "html" | "js" | "css";
  readonly raw: number;
  readonly gzip: number;
}

export interface BundleBudget {
  readonly target: number;
  readonly now: number;
  readonly limit: number;
}

/** 1 KB = 1000 B, the unit Vite's report and the #3459 baseline use. */
export const KB = 1000;

const TAG = /<(script|link)\b[^>]*>/gi;
const ATTR = /([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
/** `import x from "./a.js"`, `import "./a.js"`, `export { x } from "./a.js"`; never `import("./a.js")`. */
const STATIC_IMPORT = /\b(?:import|export)\s*(?:[^"'();]*?\bfrom\s*)?["']([^"']+)["']/g;

const attributes = (tag: string): Map<string, string> => {
  const out = new Map<string, string>();
  for (const [, name = "", double, single, bare] of tag.matchAll(ATTR))
    out.set(name.toLowerCase(), double ?? single ?? bare ?? "");
  return out;
};

/** The dist-relative path of a same-origin URL, or null for another origin. */
const local = (url: string, from: string): string | null => {
  if (/^[a-z][a-z\d+.-]*:|^\/\//i.test(url)) return null;
  const path = url.replace(/[?#].*$/, "");
  return path.startsWith("/") ? path.slice(1) : posix.join(posix.dirname(from), path);
};

/** The entry files index.html asks for: its module scripts, modulepreload links and stylesheets. */
export const entriesOf = (html: string): string[] => {
  const out: string[] = [];
  for (const [tag, element = ""] of html.matchAll(TAG)) {
    const attrs = attributes(tag);
    const url =
      element.toLowerCase() === "script"
        ? attrs.get("type") === "module"
          ? attrs.get("src")
          : undefined
        : ["modulepreload", "stylesheet"].includes(attrs.get("rel") ?? "")
          ? attrs.get("href")
          : undefined;
    const path = url === undefined ? null : local(url, "index.html");
    if (path !== null) out.push(path);
  }
  return out;
};

/** The modules a chunk imports statically, as dist-relative paths. */
export const staticImportsOf = (code: string, from: string): string[] => {
  const out: string[] = [];
  for (const [, specifier = ""] of code.matchAll(STATIC_IMPORT)) {
    if (!specifier.startsWith(".") && !specifier.startsWith("/")) continue;
    const path = local(specifier, from);
    if (path !== null) out.push(path);
  }
  return out;
};

const sized = (path: string, kind: GraphFile["kind"], bytes: Uint8Array): GraphFile => ({
  path,
  kind,
  raw: bytes.byteLength,
  gzip: gzipSync(bytes).byteLength,
});

/** Every file of the initial graph of the build in `dist`, largest gzip first. */
export const initialGraph = (dist: string): GraphFile[] => {
  const html = readFileSync(join(dist, "index.html"));
  const files: GraphFile[] = [sized("index.html", "html", html)];
  const seen = new Set<string>(["index.html"]);
  const queue = entriesOf(html.toString("utf8"));
  for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
    if (seen.has(path)) continue;
    seen.add(path);
    const bytes = readFileSync(join(dist, path));
    const kind = path.endsWith(".css") ? "css" : "js";
    files.push(sized(path, kind, bytes));
    if (kind === "js") queue.push(...staticImportsOf(bytes.toString("utf8"), path));
  }
  return files.toSorted((a, b) => b.gzip - a.gzip || a.path.localeCompare(b.path));
};

const kb = (bytes: number): string => (bytes / KB).toFixed(1);

/** The markdown report: the sum against the budget, then the `top` largest files. */
export const renderReport = (files: readonly GraphFile[], budget: BundleBudget, top = 10): string => {
  const gzip = files.reduce((sum, file) => sum + file.gzip, 0);
  const raw = files.reduce((sum, file) => sum + file.raw, 0);
  const verdict = gzip <= budget.limit * KB ? "within budget" : "OVER BUDGET";
  const rows = files
    .slice(0, top)
    .map(
      (file) =>
        `| \`${file.path}\` | ${file.kind} | ${kb(file.raw)} | ${kb(file.gzip)} | ${((file.gzip / gzip) * 100).toFixed(1)}% |`,
    );
  const rest = files.slice(top);
  if (rest.length > 0) {
    const restGzip = rest.reduce((sum, file) => sum + file.gzip, 0);
    rows.push(
      `| ${rest.length} more | | ${kb(rest.reduce((sum, file) => sum + file.raw, 0))} | ${kb(restGzip)} | ${((restGzip / gzip) * 100).toFixed(1)}% |`,
    );
  }
  return [
    `## Bundle budget (B10): ${verdict}`,
    "",
    `Initial graph: ${files.length} files, ${kb(raw)} KB raw, **${kb(gzip)} KB gzip**; limit ${budget.limit} KB, target ${budget.target} KB (perf/budgets.json).`,
    "",
    "| File | Kind | Raw KB | Gzip KB | Share |",
    "|---|---|---:|---:|---:|",
    ...rows,
  ].join("\n");
};

export const withinBudget = (files: readonly GraphFile[], budget: BundleBudget): boolean =>
  files.reduce((sum, file) => sum + file.gzip, 0) <= budget.limit * KB;

if (import.meta.main) {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      dist: { type: "string", default: join(import.meta.dir, "..", "dist") },
      budgets: { type: "string", default: join(import.meta.dir, "budgets.json") },
    },
  });
  const budgets = JSON.parse(readFileSync(resolve(values.budgets), "utf8")) as {
    budgets: { B10: BundleBudget };
  };
  const budget = budgets.budgets.B10;
  const files = initialGraph(resolve(values.dist));
  const report = renderReport(files, budget);
  console.log(report);
  // The run page shows the table without opening the log.
  const summary = process.env["GITHUB_STEP_SUMMARY"];
  if (summary !== undefined && summary !== "") appendFileSync(summary, `${report}\n`);
  if (!withinBudget(files, budget)) {
    console.error(
      `bundle budget: the initial graph is over ${budget.limit} KB gzip; move the new import behind import(), or raise B10 in perf/budgets.json and say why`,
    );
    process.exit(1);
  }
}
