/** Check the files Vite actually shipped. A successful source build alone cannot catch a missing HTML input. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ARCHIVE } from "./skill-site.ts";

const landing = resolve(import.meta.dir, "..");
const text = (path: string) => readFileSync(join(landing, "dist", path), "utf8");
const sitemap = text("sitemap.xml");
for (const page of ["skill", "privacy", "telemetry"]) {
  assert(text(`${page}/index.html`).includes("<article"), `missing article on /${page}/`);
  assert(sitemap.includes(`/${page}/</loc>`), `missing /${page}/ in sitemap`);
}
const html = text("skill/index.html");
const raw = readFileSync(join(landing, "../../skills/doriterm/SKILL.md"), "utf8");
assert(html.includes('href="/skill/SKILL.md"'), "missing raw skill link");
assert(html.includes(`href="/skill/${ARCHIVE}"`), "missing skill download link");
assert.equal(text("skill/SKILL.md"), raw, "the published SKILL.md differs from its source");
const archive = readFileSync(join(landing, "dist/skill", ARCHIVE));
const entries = await new Bun.Archive(archive).files();
assert.equal(await entries.get("doriterm/SKILL.md")?.text(), raw, "the archived SKILL.md differs from its source");
const digest = createHash("sha256").update(archive).digest("hex");
assert(text("skill/SHA256SUMS").split("\n").includes(`${digest}  ${ARCHIVE}`), "incorrect archive checksum");
assert(html.includes(digest), "the page has the wrong archive checksum");
console.log("The built skill page, download and checksums match the source.");
