import { afterEach, describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkPrivacyDocs,
  countCapExceptions,
  interfaceFields,
  pageProblems,
  schemaNames,
  unionMembers,
} from "./check-privacy-docs.ts";

const ROOT = join(import.meta.dir, "..", "..");
const COPIED = [
  "docs/telemetry-and-privacy.md",
  "apps/get/src/datapoint.ts",
  "apps/push-bridge/src/request.ts",
  "packages/telemetry-schema/telemetry-schema.json",
  ".github/scripts/probe-landing.ts",
  "apps/landing",
];

const copies: string[] = [];
afterEach(() => {
  for (const dir of copies.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A copy of the files the check reads, so a test can change one and see the check fail. */
function copyOfRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "privacy-docs-"));
  copies.push(dir);
  for (const path of COPIED) {
    cpSync(join(ROOT, path), join(dir, path), {
      recursive: true,
      filter: (source) => !/[/\\](node_modules|dist)$/.test(source),
    });
  }
  return dir;
}

async function edit(dir: string, path: string, change: (text: string) => string): Promise<void> {
  const file = join(dir, path);
  await Bun.write(file, change(await Bun.file(file).text()));
}

describe("the repository", () => {
  test("documents every data field and wires both notice pages", async () => {
    expect(await checkPrivacyDocs(ROOT)).toEqual([]);
  });
});

describe("drift fails the check", () => {
  test("a new download field", async () => {
    const dir = copyOfRepo();
    await edit(dir, "apps/get/src/datapoint.ts", (text) =>
      text.replace("readonly qa: boolean;", "readonly qa: boolean;\n  readonly userAgent: string;"),
    );
    expect(await checkPrivacyDocs(dir)).toEqual([
      "docs/telemetry-and-privacy.md: download field `userAgent` is not documented",
    ]);
  });

  test("a new push provider", async () => {
    const dir = copyOfRepo();
    await edit(dir, "apps/push-bridge/src/request.ts", (text) =>
      text.replace('"apns" | "apns-sandbox" | "fcm"', '"apns" | "apns-sandbox" | "fcm" | "wns"'),
    );
    expect(await checkPrivacyDocs(dir)).toEqual([
      "docs/telemetry-and-privacy.md: push provider `wns` is not documented",
    ]);
  });

  test("a new schema event and attribute", async () => {
    const dir = copyOfRepo();
    await edit(dir, "packages/telemetry-schema/telemetry-schema.json", (text) => {
      const schema = JSON.parse(text);
      schema.events["omo.doriterm_secret_event"] = { "omo.hidden_attribute": { type: "string" } };
      return JSON.stringify(schema);
    });
    expect(await checkPrivacyDocs(dir)).toEqual([
      "docs/telemetry-and-privacy.md: telemetry schema name `omo.doriterm_secret_event` is not documented",
      "docs/telemetry-and-privacy.md: telemetry schema name `omo.hidden_attribute` is not documented",
    ]);
  });

  test("a footer without the notice links", async () => {
    const dir = copyOfRepo();
    await edit(dir, "apps/landing/docs/mcp/index.html", (text) =>
      text.replace(/\s*<a href="\/privacy\/">Privacy<\/a>/, ""),
    );
    expect(await checkPrivacyDocs(dir)).toEqual([
      "apps/landing/docs/mcp/index.html: the footer has no link to /privacy/",
    ]);
  });

  test("a notice page left out of the sitemap, the probe and staging's Worker routes", async () => {
    const dir = copyOfRepo();
    await edit(dir, "apps/landing/public/sitemap.xml", (text) => text.replace("https://doriterm.com/telemetry/", "x"));
    await edit(dir, ".github/scripts/probe-landing.ts", (text) => text.replace('"/telemetry/"', '"/t/"'));
    await edit(dir, "apps/landing/wrangler.jsonc", (text) => text.replace('"/telemetry/*"', '"/t/*"'));
    expect(await checkPrivacyDocs(dir)).toEqual([
      "sitemap.xml: no /telemetry/",
      "probe-landing.ts: no probe of /telemetry/",
      "wrangler.jsonc: staging run_worker_first lacks /telemetry/*",
    ]);
  });

  test("a missing notice document", async () => {
    const dir = copyOfRepo();
    rmSync(join(dir, "docs/telemetry-and-privacy.md"));
    expect(await checkPrivacyDocs(dir)).toEqual(["docs/telemetry-and-privacy.md is missing"]);
  });
});

describe("pageProblems", () => {
  const head =
    '<link rel="canonical" href="https://doriterm.com/privacy/" />' +
    '<link rel="alternate" hreflang="en" href="https://doriterm.com/privacy/" />';

  test("passes a page whose contents links all land", () => {
    expect(pageProblems("privacy", `${head}<a href="#a">A</a><h2 id="a">A</h2>`)).toEqual([]);
  });

  test("names a contents link with no matching id, a placeholder and missing head links", () => {
    expect(pageProblems("privacy", '<a href="#gone">x</a><p>TBD</p>')).toEqual([
      "/privacy/: no canonical link to https://doriterm.com/privacy/",
      '/privacy/: no hreflang="en" link to https://doriterm.com/privacy/',
      "/privacy/: the link #gone has no matching id",
      '/privacy/: placeholder "TBD"',
    ]);
  });
});

describe("source readers", () => {
  test("read interface fields, union members and schema names", () => {
    expect(interfaceFields("export interface A {\n  readonly x: string;\n  readonly y?: number;\n}", "A")).toEqual([
      "x",
      "y",
    ]);
    expect(unionMembers('export type P = "a" | "b";', "P")).toEqual(["a", "b"]);
    expect(schemaNames({ resource: { r: {} }, events: { e: { a: {} } } })).toEqual(["r", "e", "a"]);
  });
});

describe("count cap disclosure", () => {
  test("the schema's counts above 1000 are exactly the three named exceptions", async () => {
    const schema = JSON.parse(await Bun.file(join(ROOT, "packages/telemetry-schema/telemetry-schema.json")).text());
    expect(countCapExceptions(schema)).toEqual([
      "omo.agent_tool_calls_count",
      "omo.key_bar_presses_count",
      "omo.mesh_runs_count",
    ]);
  });

  test("a notice that drops an exception from the count-cap sentence fails", async () => {
    const root = copyOfRepo();
    const path = join(root, "docs/telemetry-and-privacy.md");
    const doc = await Bun.file(path).text();
    await Bun.write(path, doc.replace("`omo.mesh_runs_count` and ", ""));
    expect(await checkPrivacyDocs(root)).toContain(
      "docs/telemetry-and-privacy.md: `omo.mesh_runs_count` allows more than 1000; name it in the count-cap sentence",
    );
  });
});
