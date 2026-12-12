/**
 * Shared unit & regression test suite for the direct-vendor analytics sink guard (part 1:
 * core rules, read-only PostHog bypass probes, comment stripping, and directory walk).
 */
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerManifestSuite } from "./manifest-suite.mjs";
import { scanDirectory, scanText } from "./scan.mjs";

const ruleIds = (file, content) => [...new Set(scanText(file, content).map((f) => f.ruleId))].toSorted();

export const registerGuardSuite = ({
  describe,
  it,
  expect,
  repoRoot,
  allowlist,
  skippedFiles,
  skippedPrefixes,
  requiredPaths = [],
}) => {
  describe("vendor-sink-guard: read-only exemption vs ingest bypasses", () => {
    it("catches POSTHOG_API_HOST concatenated or templated with /capture/, /batch/, and /e/", () => {
      expect(ruleIds("src/a.ts", 'fetch(process.env.POSTHOG_API_HOST + "/capture/");')).toEqual(["posthog-endpoint"]);
      expect(ruleIds("src/b.ts", "fetch(`${process.env.POSTHOG_API_HOST}/capture/`);")).toEqual(["posthog-endpoint"]);
      expect(ruleIds("src/c.ts", 'const h = process.env.POSTHOG_API_HOST;\nfetch(h + "/batch/");')).toEqual([
        "posthog-endpoint",
      ]);
      expect(ruleIds("src/d.ts", 'const h = process.env.POSTHOG_API_HOST;\nfetch(h + "/e/");')).toEqual([
        "posthog-endpoint",
      ]);
    });

    it("never exempts us/eu/app.posthog.com when an ingest path is on the same line as POSTHOG_API_HOST", () => {
      const ids = ruleIds("src/e.ts", 'const POSTHOG_API_HOST = "x"; fetch("https://us.posthog.com/capture/");');
      expect(ids).toEqual(["posthog-endpoint", "posthog-host"]);
    });

    it("allows legitimate read-only PostHog query credentials and query/events read endpoints", () => {
      const code = [
        'const host = process.env.POSTHOG_API_HOST ?? "https://us.posthog.com";',
        "const key = process.env.POSTHOG_PERSONAL_API_KEY;",
        "await fetch(`${host}/api/projects/123/query/`, { headers: { Authorization: `Bearer ${key}` } });",
        'await fetch("https://us.posthog.com/api/projects/123/events/?limit=5");',
      ].join("\n");
      expect(scanText("src/query.ts", code)).toEqual([]);
    });
  });

  describe("vendor-sink-guard: comment stripping edge cases", () => {
    it("handles quotes and slashes inside regex literals without hiding ingest calls on the same line", () => {
      expect(ruleIds("src/re1.ts", 'const re = /"/; fetch("https://us.i.posthog.com/i/v0/e/");')).toEqual([
        "posthog-endpoint",
        "posthog-host",
      ]);
      expect(ruleIds("src/re2.ts", 'const re = /[/"/]/; fetch("https://us.i.posthog.com/i/v0/e/");')).toEqual([
        "posthog-endpoint",
        "posthog-host",
      ]);
    });

    it("does not treat mid-URL # fragments in YAML or _headers as comments", () => {
      const yaml = "url: https://example.com/#frag https://us.i.posthog.com/i/v0/e/\n";
      expect(ruleIds("config.yaml", yaml)).toEqual(["posthog-endpoint", "posthog-host"]);
    });

    it("ignores commented-out hosts and imports while still flagging leaked phc_ keys", () => {
      expect(scanText("src/c.ts", '// import posthog from "posthog-js"\n/* https://us.i.posthog.com */\n')).toEqual([]);
      expect(
        scanText("public/index.html", "<!-- https://us.i.posthog.com --><script>// gtag('event','x')\n</script>"),
      ).toEqual([]);
      expect(scanText("cfg.yaml", "# https://api.mixpanel.com\nname: ok\n")).toEqual([]);
      expect(ruleIds("src/key.ts", "// leaked phc_0123456789abcdef0123456789\n")).toEqual(["posthog-key"]);
    });
  });

  describe("vendor-sink-guard: isolated 5-vendor hosts, endpoints, calls, and config names", () => {
    it("flags each vendor host rule in isolation", () => {
      expect(ruleIds("src/a.ts", 'const u = "https://us.i.posthog.com";')).toEqual(["posthog-host"]);
      expect(ruleIds("src/b.ts", 'const u = "https://www.google-analytics.com";')).toEqual(["firebase-ga-host"]);
      expect(ruleIds("src/c.ts", 'const u = "https://api-eu.mixpanel.com";')).toEqual(["mixpanel-host"]);
      expect(ruleIds("src/d.ts", 'const u = "https://api2.amplitude.com";')).toEqual(["amplitude-host"]);
      expect(ruleIds("src/e.ts", 'const u = "https://api.segment.io";')).toEqual(["segment-host"]);
    });

    it("flags GA measurement endpoints, direct SDK calls, and GA4 measurementId", () => {
      expect(ruleIds("src/a.ts", 'fetch("/mp/collect?v=2");')).toEqual(["firebase-ga-endpoint"]);
      expect(ruleIds("src/b.ts", 'fetch("/i/v0/e/?ip=1");')).toEqual(["posthog-endpoint"]);
      expect(ruleIds("src/c.ts", "const c = new PostHog(k);")).toEqual(["posthog-sdk"]);
      expect(ruleIds("src/d.ts", 'window.gtag("event", "click");')).toEqual(["firebase-ga-sdk"]);
      expect(ruleIds("src/e.ts", "const a = getAnalytics(app);")).toEqual(["firebase-ga-sdk"]);
      expect(ruleIds("src/f.ts", 'const cfg = { measurementId: "G-ABCD123456" };')).toEqual(["firebase-ga-config"]);
    });

    it("flags config env names for all 5 vendor families", () => {
      expect(ruleIds(".env.example", "NEXT_PUBLIC_POSTHOG_KEY=x\n")).toEqual(["posthog-config"]);
      expect(ruleIds(".env.example", "GA_MEASUREMENT_ID=G-1\n")).toEqual(["firebase-ga-config"]);
      expect(ruleIds(".env.example", "MIXPANEL_TOKEN=x\n")).toEqual(["mixpanel-config"]);
      expect(ruleIds(".env.example", "AMPLITUDE_API_KEY=x\n")).toEqual(["amplitude-config"]);
      expect(ruleIds(".env.example", "SEGMENT_WRITE_KEY=x\n")).toEqual(["segment-config"]);
    });

    it("scans Cloudflare Pages _headers, HTML script tags, CSS, and Info.plist", () => {
      expect(
        ruleIds("public/_headers", "/*\n  Content-Security-Policy: connect-src 'self' https://us.i.posthog.com\n"),
      ).toEqual(["posthog-host"]);
      expect(ruleIds("public/index.html", '<script src="https://www.googletagmanager.com/gtag/js"></script>')).toEqual([
        "firebase-ga-host",
      ]);
      expect(ruleIds("src/app.css", 'body { background: url("https://api2.amplitude.com/px.gif"); }')).toEqual([
        "amplitude-host",
      ]);
      expect(ruleIds("ios/Info.plist", "<string>https://api.segment.io/v1/t</string>")).toEqual(["segment-host"]);
    });
  });

  registerManifestSuite({ describe, it, expect, ruleIds });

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
        expect(res.findings.map((f) => f.file).toSorted()).toEqual([
          "apps/landing/docs/index.html",
          "apps/landing/docs/mcp/index.html",
        ]);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });

    it("scans the live repository cleanly with zero unexpected findings", async () => {
      const res = await scanDirectory(repoRoot, { skippedFiles, skippedPrefixes });
      expect(res.scannedFiles).toBeGreaterThan(0);
      expect(res.findings.filter((f) => !allowlist.has(f.file))).toEqual([]);
      const probes = await Promise.all(requiredPaths.map((reqPath) => scanDirectory(join(repoRoot, reqPath))));
      for (const probe of probes) {
        expect(probe.scannedFiles).toBeGreaterThan(0);
      }
    }, 30_000);
  });
};
