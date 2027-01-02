import { expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import worker from "./worker.ts";

const APP = join(import.meta.dir, "..");
const config = Bun.JSONC.parse(await Bun.file(join(APP, "wrangler.jsonc")).text()) as Record<string, unknown> & {
  env: Record<string, Record<string, unknown>>;
};
const sections = Object.entries({ production: config, ...config.env });

/** Everything a section may hold. A store, a log or a second Worker needs a line here, and so a reader's eye. */
const ALLOWED = new Set(
  "name main compatibility_date env routes vars workers_dev preview_urls logpush observability analytics_engine_datasets".split(
    " ",
  ),
);

test.each(sections)("%s keeps no log of requests and binds no store (#2780)", (_name, section) => {
  expect(section).toMatchObject({
    logpush: false,
    observability: { enabled: false },
    preview_urls: false,
  });
  expect(Object.keys(section).filter((key) => !ALLOWED.has(key))).toEqual([]);
  expect(section["analytics_engine_datasets"]).toEqual([{ binding: "CALLS", dataset: expect.any(String) }]);
});

test("production answers on its own host only, staging on its workers.dev address only (#2780)", () => {
  const { staging } = config.env;
  expect(config).toMatchObject({
    workers_dev: false,
    routes: [{ pattern: "mcp.doriterm.com", custom_domain: true }],
    vars: { ORIGIN: "https://mcp.doriterm.com" },
  });
  // Wrangler gives a section without its own `routes` the top level's, which are production's: the empty list must stand.
  expect(staging).toMatchObject({ name: "doriterm-mcp-staging", workers_dev: true, routes: [], vars: { ORIGIN: "" } });
  expect(staging?.["name"]).not.toBe(config["name"]);
  expect(staging?.["analytics_engine_datasets"]).not.toEqual(config["analytics_engine_datasets"]);
});

test("with an empty ORIGIN the Worker is known by the address it was asked at (#2780)", async () => {
  const at = "https://doriterm-mcp-staging.example.workers.dev";
  const ask = async (ORIGIN: string): Promise<unknown> => {
    const env = { SIGN_IN: "https://staging.doriterm.com", CALLS: { writeDataPoint: () => undefined }, ORIGIN };
    return (await worker.fetch(new Request(`${at}/.well-known/oauth-protected-resource`), env)).json();
  };
  expect(await ask("")).toMatchObject({ resource: at });
  expect(await ask("https://mcp.doriterm.com")).toMatchObject({ resource: "https://mcp.doriterm.com" });
});

/** Ways to print, to store or to send on that this Worker does not use. */
const KEEPS = /\bconsole\b|\bcaches\b|\bfetch\s*\(\s*["'`]|globalThis|\bprocess\b|waitUntil|\bnode:/;

test("the source prints nothing and writes only the record (#2780)", async () => {
  const files = [...new Bun.Glob("src/**/*.ts").scanSync(APP)].filter((file) => !file.endsWith(".test.ts"));
  expect(files.length).toBeGreaterThan(3);
  const sources = await Promise.all(
    files.map(async (file) => ({ file, text: await Bun.file(join(APP, file)).text() })),
  );
  expect(sources.filter(({ text }) => KEEPS.test(text)).map(({ file }) => file)).toEqual([]);
  expect(sources.filter(({ text }) => text.includes(".writeDataPoint(")).map(({ file }) => file)).toEqual([
    "src/record.ts",
  ]);
});

test("the Worker builds with nothing installed, as the job that deploys it builds it (#2780)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mcp-bare-"));
  try {
    cpSync(join(APP, "src"), join(dir, "src"), { recursive: true });
    const { success, logs } = await Bun.build({ entrypoints: [join(dir, "src/worker.ts")], throw: false });
    expect({ success, logs: logs.map(String) }).toEqual({ success: true, logs: [] });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
