import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ARCHIVE } from "./skill-site.ts";

const root = resolve(import.meta.dir, "../../..");

/** Build from clean inputs so yesterday's generated skill cannot hide a missing generation step. */
test("the landing build ships the skill page, source and checked archive alongside both notices", async () => {
  const work = mkdtempSync(join(tmpdir(), "landing-build-"));
  try {
    const landing = join(work, "apps/landing");
    const source = join(root, "apps/landing");
    const ignored = new Set(
      ["dist", "node_modules", "types", "skill", "public/skill"].map((name) => join(source, name)),
    );
    cpSync(source, landing, { recursive: true, filter: (path) => !ignored.has(path) });
    for (const name of ["apps/landing/node_modules", "apps/web", "packages", "skills", "node_modules"]) {
      symlinkSync(join(root, name), join(work, name), "junction");
    }
    cpSync(join(root, "tsconfig.base.json"), join(work, "tsconfig.base.json"));
    const build = Bun.spawn([process.execPath, "run", "build"], {
      cwd: landing,
      stdout: "ignore",
      stderr: "pipe",
    });
    const errors = await new Response(build.stderr).text();
    expect(await build.exited, errors).toBe(0);

    const dist = join(landing, "dist");
    const text = (path: string) => readFileSync(join(dist, path), "utf8");
    const sitemap = text("sitemap.xml");
    for (const page of ["skill", "privacy", "telemetry"]) {
      expect(text(`${page}/index.html`)).toContain("<article");
      expect(sitemap).toContain(`/${page}/</loc>`);
    }
    const html = text("skill/index.html");
    expect(html).toContain('href="/skill/SKILL.md"');
    expect(html).toContain(`href="/skill/${ARCHIVE}"`);
    const raw = readFileSync(join(root, "skills/doriterm/SKILL.md"));
    expect(text("skill/SKILL.md")).toBe(raw.toString());
    const archive = readFileSync(join(dist, "skill", ARCHIVE));
    const entries = await new Bun.Archive(archive).files();
    expect(await entries.get("doriterm/SKILL.md")?.text()).toBe(raw.toString());
    const digest = createHash("sha256").update(archive).digest("hex");
    expect(text("skill/SHA256SUMS")).toContain(`${digest}  ${ARCHIVE}`);
    expect(html).toContain(digest);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}, 60_000);
