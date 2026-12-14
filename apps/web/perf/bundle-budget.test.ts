import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type BundleBudget,
  KB,
  entriesOf,
  initialGraph,
  renderReport,
  staticImportsOf,
  withinBudget,
} from "./bundle-budget.ts";

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/** `bytes` of text that gzip cannot shrink much: a fixed pseudo-random sequence, so every run sizes the same. */
const incompressible = (bytes: number, seed: number): string => {
  let state = seed;
  let out = "";
  while (out.length < bytes) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    out += String.fromCharCode(33 + ((state >>> 0) % 90));
  }
  return out.replaceAll("\\", "/").replaceAll("`", "'");
};

const INDEX = `<!doctype html>
<html>
  <head>
    <script type="module" crossorigin src="/assets/index.js"></script>
    <script src="/legacy.js"></script>
    <script type="module" src="https://cdn.example.com/x.js"></script>
    <link rel="modulepreload" crossorigin href="/assets/vendor.js">
    <link rel="stylesheet" crossorigin href="/assets/index.css">
    <link rel="manifest" href="/manifest.webmanifest">
    <link rel="icon" href="/favicon.svg">
  </head>
  <body><div id="root"></div></body>
</html>`;

/** A dist like Vite's: an entry, a preloaded vendor chunk, a shared chunk both import, a lazy route, a stylesheet. */
const fixtureDist = (entryExtra = ""): string => {
  const root = mkdtempSync(join(tmpdir(), "bundle-budget-"));
  roots.push(root);
  mkdirSync(join(root, "assets"));
  const write = (path: string, text: string) => writeFileSync(join(root, path), text);
  write("index.html", INDEX);
  write(
    "assets/index.js",
    `import{a as r}from"./vendor.js";import"./shared.js";${entryExtra}const l=()=>import("./route.js");export{r,l};`,
  );
  write("assets/vendor.js", `import{s}from"./shared.js";export const a=s+"${incompressible(4_000, 1)}";`);
  write("assets/shared.js", `export const s="${incompressible(2_000, 2)}";`);
  write("assets/route.js", `export default "${incompressible(30_000, 3)}";`);
  write("assets/index.css", `body{margin:0}${".x{color:red}".repeat(100)}`);
  write("assets/big.js", `export const big="${incompressible(70_000, 4)}";`);
  return root;
};

const sum = (dist: string) => initialGraph(dist).reduce((total, file) => total + file.gzip, 0);

describe("entriesOf", () => {
  test("takes module scripts, modulepreloads and stylesheets of the same origin, in document order", () => {
    expect(entriesOf(INDEX)).toEqual(["assets/index.js", "assets/vendor.js", "assets/index.css"]);
  });

  test("reads unquoted and single-quoted attributes and drops a query", () => {
    expect(entriesOf(`<script type=module src='/a.js?v=1'></script><link href=/b.css rel=stylesheet>`)).toEqual([
      "a.js",
      "b.css",
    ]);
  });
});

describe("staticImportsOf", () => {
  test("follows import, bare import and export-from, never import()", () => {
    const code = `import{a}from"./a.js";import"./b.js";export{c}from"./c.js";export*from'./d.js';const e=()=>import("./e.js");import x from"react";`;
    expect(staticImportsOf(code, "assets/index.js")).toEqual([
      "assets/a.js",
      "assets/b.js",
      "assets/c.js",
      "assets/d.js",
    ]);
  });

  test("resolves an absolute path from the dist root", () => {
    expect(staticImportsOf(`import"/assets/x.js";`, "assets/index.js")).toEqual(["assets/x.js"]);
  });
});

describe("initialGraph", () => {
  test("holds index.html, the entry, what it imports statically and the stylesheet, and no lazy or unlinked chunk", () => {
    const files = initialGraph(fixtureDist());
    expect(files.map((file) => file.path).toSorted()).toEqual([
      "assets/index.css",
      "assets/index.js",
      "assets/shared.js",
      "assets/vendor.js",
      "index.html",
    ]);
    expect(files.map((file) => file.gzip)).toEqual(files.map((file) => file.gzip).toSorted((a, b) => b - a));
    expect(files.find((file) => file.path === "assets/index.css")?.kind).toBe("css");
  });

  test("a static import of a 50 KB chunk grows the graph by it, and fails a budget 2% above the old graph", () => {
    const before = sum(fixtureDist());
    const after = sum(fixtureDist(`import"./big.js";`));
    expect(after - before).toBeGreaterThan(50 * KB);
    const budget: BundleBudget = { target: 0, now: before / KB, limit: Math.ceil((before * 1.02) / KB) };
    expect(withinBudget(initialGraph(fixtureDist()), budget)).toBe(true);
    expect(withinBudget(initialGraph(fixtureDist(`import"./big.js";`)), budget)).toBe(false);
  });

  test("the same chunk behind import() stays out of the graph", () => {
    const files = initialGraph(fixtureDist(`const b=()=>import("./big.js");`));
    expect(files.map((file) => file.path)).not.toContain("assets/big.js");
    expect(sum(fixtureDist(`const b=()=>import("./big.js");`)) - sum(fixtureDist())).toBeLessThan(100);
  });
});

describe("renderReport", () => {
  test("names the verdict, the sum and the largest files first, folding the rest into one row", () => {
    const files = initialGraph(fixtureDist(`import"./big.js";`));
    const total = files.reduce((all, file) => all + file.gzip, 0);
    const report = renderReport(files, { target: 1, now: 2, limit: 3 }, 2);
    expect(report).toStartWith("## Bundle budget (B10): OVER BUDGET");
    expect(report).toContain(`**${(total / KB).toFixed(1)} KB gzip**`);
    const rows = report.split("\n").filter((line) => line.startsWith("| "));
    expect(rows.slice(1).map((row) => row.split(" | ")[0])).toEqual([
      "| `assets/big.js`",
      "| `assets/vendor.js`",
      "| 4 more",
    ]);
  });
});

const cli = async (dist: string, limit: number) => {
  const budgets = join(dist, "budgets.json");
  writeFileSync(budgets, JSON.stringify({ budgets: { B10: { target: 1, now: 1, limit } } }));
  const child = Bun.spawn(
    [process.execPath, join(import.meta.dir, "bundle-budget.ts"), "--dist", dist, "--budgets", budgets],
    {
      env: { ...process.env, GITHUB_STEP_SUMMARY: "" },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { code, stdout, stderr };
};

describe("the CLI", () => {
  test("exits 0 within the limit and 1 over it, naming the limit", async () => {
    const dist = fixtureDist(`import"./big.js";`);
    const total = sum(dist) / KB;
    const ok = await cli(dist, Math.ceil(total));
    expect(ok.code).toBe(0);
    expect(ok.stdout).toContain("within budget");
    const over = await cli(dist, Math.floor(total) - 1);
    expect(over.code).toBe(1);
    expect(over.stdout).toContain("OVER BUDGET");
    expect(over.stderr).toContain(`over ${Math.floor(total) - 1} KB gzip`);
  });
});
