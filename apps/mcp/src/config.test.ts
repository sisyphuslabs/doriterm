import { expect, test } from "bun:test";
import { join } from "node:path";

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
    workers_dev: false,
    preview_urls: false,
  });
  expect(Object.keys(section).filter((key) => !ALLOWED.has(key))).toEqual([]);
  expect(section["analytics_engine_datasets"]).toEqual([{ binding: "CALLS", dataset: expect.any(String) }]);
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
