/**
 * Shared unit & regression test suite for the direct-vendor analytics sink guard (part 1:
 * core rules, read-only PostHog bypass probes, comment stripping, and directory walk).
 * Uses `node:assert/strict` so it runs identically under both `node --test` and `bun test`.
 */
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerEdgeSuite } from "./edge-suite.mjs";
import { registerManifestSuite } from "./manifest-suite.mjs";
import { scanDirectory, scanText } from "./scan.mjs";

const ruleIds = (file, content) =>
  [...new Set(scanText(file, content).map((f) => f.ruleId))].toSorted();

export const registerGuardSuite = ({
  describe,
  it,
  repoRoot,
  allowlist,
  skippedFiles,
  skippedPrefixes,
  requiredPaths = [],
  expectedGuardDigest,
}) => {
  describe("vendor-sink-guard: read-only exemption vs ingest bypasses", () => {
    it("catches POSTHOG_API_HOST concatenated or templated with /capture/, /batch/, and /e/", () => {
      assert.deepStrictEqual(
        ruleIds("src/a.ts", 'fetch(process.env.POSTHOG_API_HOST + "/capture/");'),
        ["posthog-endpoint"],
      );
      assert.deepStrictEqual(
        ruleIds("src/b.ts", "fetch(`${process.env.POSTHOG_API_HOST}/capture/`);"),
        ["posthog-endpoint"],
      );
      assert.deepStrictEqual(
        ruleIds("src/c.ts", 'const h = process.env.POSTHOG_API_HOST;\nfetch(h + "/batch/");'),
        ["posthog-endpoint"],
      );
      assert.deepStrictEqual(
        ruleIds("src/d.ts", 'const h = process.env.POSTHOG_API_HOST;\nfetch(h + "/e/");'),
        ["posthog-endpoint"],
      );
    });

    it("never exempts us/eu/app.posthog.com when an ingest path is on the same line as POSTHOG_API_HOST", () => {
      assert.deepStrictEqual(
        ruleIds(
          "src/e.ts",
          'const POSTHOG_API_HOST = "x"; fetch("https://us.posthog.com/capture/");',
        ),
        ["posthog-endpoint", "posthog-host"],
      );
    });

    it("allows legitimate read-only PostHog query credentials and query/events read endpoints", () => {
      const code = [
        'const host = process.env.POSTHOG_API_HOST ?? "https://us.posthog.com";',
        "const key = process.env.POSTHOG_PERSONAL_API_KEY;",
        "await fetch(`${host}/api/projects/123/query/`, { headers: { Authorization: `Bearer ${key}` } });",
        'await fetch("https://us.posthog.com/api/projects/123/events/?limit=5");',
      ].join("\n");
      assert.deepStrictEqual(scanText("src/query.ts", code), []);
    });
  });

  describe("vendor-sink-guard: comment stripping edge cases", () => {
    it("handles quotes and slashes inside regex literals without hiding ingest calls on the same line", () => {
      assert.deepStrictEqual(
        ruleIds("src/re1.ts", 'const re = /"/; fetch("https://us.i.posthog.com/i/v0/e/");'),
        ["posthog-endpoint", "posthog-host"],
      );
      assert.deepStrictEqual(
        ruleIds("src/re2.ts", 'const re = /[/"/]/; fetch("https://us.i.posthog.com/i/v0/e/");'),
        ["posthog-endpoint", "posthog-host"],
      );
    });

    it("does not treat mid-URL # fragments in YAML or _headers as comments", () => {
      const yaml = "url: https://example.com/#frag https://us.i.posthog.com/i/v0/e/\n";
      assert.deepStrictEqual(ruleIds("config.yaml", yaml), ["posthog-endpoint", "posthog-host"]);
    });

    it("ignores commented-out hosts and imports while still flagging leaked phc_ keys", () => {
      assert.deepStrictEqual(
        scanText(
          "src/c.ts",
          '// import posthog from "posthog-js"\n/* https://us.i.posthog.com */\n',
        ),
        [],
      );
      assert.deepStrictEqual(
        scanText(
          "public/index.html",
          "<!-- https://us.i.posthog.com --><script>// gtag('event','x')\n</script>",
        ),
        [],
      );
      assert.deepStrictEqual(scanText("cfg.yaml", "# https://api.mixpanel.com\nname: ok\n"), []);
      assert.deepStrictEqual(ruleIds("src/key.ts", "// leaked phc_0123456789abcdef0123456789\n"), [
        "posthog-key",
      ]);
    });
  });

  describe("vendor-sink-guard: isolated 5-vendor hosts, endpoints, calls, and config names", () => {
    it("flags each vendor host rule in isolation", () => {
      assert.deepStrictEqual(ruleIds("src/a.ts", 'const u = "https://us.i.posthog.com";'), [
        "posthog-host",
      ]);
      assert.deepStrictEqual(ruleIds("src/b.ts", 'const u = "https://www.google-analytics.com";'), [
        "firebase-ga-host",
      ]);
      assert.deepStrictEqual(ruleIds("src/c.ts", 'const u = "https://api-eu.mixpanel.com";'), [
        "mixpanel-host",
      ]);
      assert.deepStrictEqual(ruleIds("src/d.ts", 'const u = "https://api2.amplitude.com";'), [
        "amplitude-host",
      ]);
      assert.deepStrictEqual(ruleIds("src/e.ts", 'const u = "https://api.segment.io";'), [
        "segment-host",
      ]);
    });

    it("flags GA measurement endpoints, direct SDK calls, and GA4 measurementId", () => {
      assert.deepStrictEqual(ruleIds("src/a.ts", 'fetch("/mp/collect?v=2");'), [
        "firebase-ga-endpoint",
      ]);
      assert.deepStrictEqual(ruleIds("src/b.ts", 'fetch("/i/v0/e/?ip=1");'), ["posthog-endpoint"]);
      assert.deepStrictEqual(ruleIds("src/c.ts", "const c = new PostHog(k);"), ["posthog-sdk"]);
      assert.deepStrictEqual(ruleIds("src/d.ts", 'window.gtag("event", "click");'), [
        "firebase-ga-sdk",
      ]);
      assert.deepStrictEqual(ruleIds("src/e.ts", "const a = getAnalytics(app);"), [
        "firebase-ga-sdk",
      ]);
      assert.deepStrictEqual(
        ruleIds("src/f.ts", 'const cfg = { measurementId: "G-ABCD123456" };'),
        ["firebase-ga-config"],
      );
    });

    it("flags config env names for all 5 vendor families", () => {
      assert.deepStrictEqual(ruleIds(".env.example", "NEXT_PUBLIC_POSTHOG_KEY=x\n"), [
        "posthog-config",
      ]);
      assert.deepStrictEqual(ruleIds(".env.example", "GA_MEASUREMENT_ID=G-1\n"), [
        "firebase-ga-config",
      ]);
      assert.deepStrictEqual(ruleIds(".env.example", "MIXPANEL_TOKEN=x\n"), ["mixpanel-config"]);
      assert.deepStrictEqual(ruleIds(".env.example", "AMPLITUDE_API_KEY=x\n"), [
        "amplitude-config",
      ]);
      assert.deepStrictEqual(ruleIds(".env.example", "SEGMENT_WRITE_KEY=x\n"), ["segment-config"]);
    });

    it("scans Cloudflare Pages _headers, HTML script tags, CSS, and Info.plist", () => {
      assert.deepStrictEqual(
        ruleIds(
          "public/_headers",
          "/*\n  Content-Security-Policy: connect-src 'self' https://us.i.posthog.com\n",
        ),
        ["posthog-host"],
      );
      assert.deepStrictEqual(
        ruleIds(
          "public/index.html",
          '<script src="https://www.googletagmanager.com/gtag/js"></script>',
        ),
        ["firebase-ga-host"],
      );
      assert.deepStrictEqual(
        ruleIds("src/app.css", 'body { background: url("https://api2.amplitude.com/px.gif"); }'),
        ["amplitude-host"],
      );
      assert.deepStrictEqual(
        ruleIds("ios/Info.plist", "<string>https://api.segment.io/v1/t</string>"),
        ["segment-host"],
      );
    });
  });

  registerManifestSuite({ describe, it, ruleIds });
  registerEdgeSuite({ describe, it, ruleIds, expectedGuardDigest });

  describe("vendor-sink-guard: directory traversal and repository cleanliness", () => {
    it("scans docs/ HTML pages (never skips docs/) while skipping build output dirs", async () => {
      const dir = await mkdtemp(join(tmpdir(), "vsg-walk-"));
      try {
        await mkdir(join(dir, "apps/landing/docs/mcp"), { recursive: true });
        await mkdir(join(dir, "dist"), { recursive: true });
        await writeFile(
          join(dir, "apps/landing/docs/index.html"),
          '<script src="https://us.i.posthog.com/static/array.js"></script>',
        );
        await writeFile(
          join(dir, "apps/landing/docs/mcp/index.html"),
          '<script>fetch("https://api.mixpanel.com/track")</script>',
        );
        await writeFile(join(dir, "dist/bundle.js"), 'fetch("https://api.segment.io/v1/t")');
        const res = await scanDirectory(dir);
        assert.deepStrictEqual(res.findings.map((f) => f.file).toSorted(), [
          "apps/landing/docs/index.html",
          "apps/landing/docs/mcp/index.html",
        ]);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });

    it("scans the live repository cleanly with zero unexpected findings", async () => {
      const res = await scanDirectory(repoRoot, { skippedFiles, skippedPrefixes });
      assert.ok(res.scannedFiles > 0);
      assert.deepStrictEqual(
        res.findings.filter((f) => !allowlist.has(f.file)),
        [],
      );
      const probes = await Promise.all(
        requiredPaths.map((reqPath) => scanDirectory(join(repoRoot, reqPath))),
      );
      for (const probe of probes) {
        assert.ok(probe.scannedFiles > 0);
      }
    });
  });
};
