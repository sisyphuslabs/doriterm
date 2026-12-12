import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyFile, hasSink, isSource, scanText } from "./check-posthog-sinks.mjs";

function ruleIds(source, filePath = "src/probe.ts") {
  return [...new Set(scanText(filePath, source).map((finding) => finding.ruleId))];
}

test("each rule has an isolated witness across all 5 vendor families", () => {
  const isolatedCases = [
    // PostHog (each rule triggered by ONLY that rule)
    ['import { PostHog } from "posthog-node"', "src/a.ts", ["posthog-sdk"]],
    ['const p = require("posthog-js")', "src/a.ts", ["posthog-sdk"]],
    ["const p = await import(`posthog-js`)", "src/a.ts", ["posthog-sdk"]],
    ["const p = await import(\n  `posthog-js`\n)", "src/a.ts", ["posthog-sdk"]],
    ["const p = require(`@posthog/core`)", "src/a.ts", ["posthog-sdk"]],
    ["const client = new PostHog(key)", "src/a.ts", ["posthog-sdk"]],
    // Isolated posthog-host (no /capture/ or /batch/ endpoint overlap)
    ['const base = "https://us.i.posthog.com"', "src/a.ts", ["posthog-host"]],
    ['const base = "https://eu.posthog.com"', "src/a.ts", ["posthog-host"]],
    ['const base = "https://${region}.posthog.com"', "src/a.ts", ["posthog-host"]],
    // Isolated posthog-endpoint
    ['fetch(proxy + "/i/v0/e/")', "src/a.ts", ["posthog-endpoint"]],
    ['const posthogBase = proxy; fetch(posthogBase + "/batch/")', "src/a.ts", ["posthog-endpoint"]],
    ['const posthogBase = proxy; fetch(posthogBase + "/capture/")', "src/a.ts", ["posthog-endpoint"]],
    // Isolated posthog-key
    [`const key = "phc_${"abcdefgh12345678"}"`, "src/a.ts", ["posthog-key"]],
    // Isolated posthog-config
    ["const key = process.env.POSTHOG_API_KEY", "src/a.ts", ["posthog-config"]],
    ["const host = import.meta.env.VITE_POSTHOG_HOST", "src/a.ts", ["posthog-config"]],
    ["NEXT_PUBLIC_POSTHOG_KEY=test", ".env.production", ["posthog-config"]],

    // Firebase / Google Analytics
    ['import { getAnalytics } from "firebase/analytics"', "src/a.ts", ["firebase-ga-sdk"]],
    ['import "firebase/compat/analytics"', "src/a.ts", ["firebase-ga-sdk"]],
    ["const mod = await import(`firebase/compat/analytics`)", "src/a.ts", ["firebase-ga-sdk"]],
    ['window.gtag("event", "purchase")', "src/a.ts", ["firebase-ga-sdk"]],
    // Isolated firebase-ga-host (no /mp/collect overlap)
    ['fetch("https://www.googletagmanager.com/gtag/js")', "src/a.ts", ["firebase-ga-host"]],
    ['const origin = "https://www.google-analytics.com"', "src/a.ts", ["firebase-ga-host"]],
    // Isolated firebase-ga-endpoint (no google-analytics.com host overlap)
    ['fetch(proxy + "/mp/collect")', "src/a.ts", ["firebase-ga-endpoint"]],
    ['fetch(proxy + "/g/collect?v=2")', "src/a.ts", ["firebase-ga-endpoint"]],
    ['fetch(proxy + "/debug/mp/collect")', "src/a.ts", ["firebase-ga-endpoint"]],
    // Isolated firebase-ga-config
    ["FIREBASE_MEASUREMENT_ID=G-TEST1234", ".env.local", ["firebase-ga-config"]],
    ["const id = process.env.GA4_MEASUREMENT_ID", "src/a.ts", ["firebase-ga-config"]],
    ["const id = process.env.GA_ID", "src/a.ts", ["firebase-ga-config"]],

    // Mixpanel
    ['import mixpanel from "mixpanel-browser"', "src/a.ts", ["mixpanel-sdk"]],
    ['fetch("https://api.mixpanel.com/track")', "src/a.ts", ["mixpanel-host"]],
    ["MIXPANEL_TOKEN=abc", ".env", ["mixpanel-config"]],
    ["NEXT_PUBLIC_MIXPANEL_KEY=abc", ".env", ["mixpanel-config"]],

    // Amplitude
    ['import * as amplitude from "@amplitude/analytics-browser"', "src/a.ts", ["amplitude-sdk"]],
    ['fetch("https://api2.amplitude.com/2/httpapi")', "src/a.ts", ["amplitude-host"]],
    ["AMPLITUDE_API_KEY=abc", ".env", ["amplitude-config"]],
    ["VITE_AMPLITUDE_HOST=https://example.com", ".env", ["amplitude-config"]],

    // Segment
    ['import { AnalyticsBrowser } from "@segment/analytics-next"', "src/a.ts", ["segment-sdk"]],
    ['fetch("https://api.segment.io/v1/t")', "src/a.ts", ["segment-host"]],
    ["SEGMENT_WRITE_KEY=abc", ".env", ["segment-config"]],
    ["NEXT_PUBLIC_SEGMENT_WRITE_KEY=abc", ".env", ["segment-config"]],
  ];

  for (const [source, filePath, expected] of isolatedCases) {
    assert.deepEqual(ruleIds(source, filePath), expected, `${filePath}: ${source}`);
    assert.equal(hasSink(source, filePath), true, `${filePath}: ${source}`);
  }
});

test("HTML script tags, CSP headers (_headers/json/toml), and manifests are scanned", () => {
  assert.deepEqual(
    ruleIds(
      '<script async src="https://www.googletagmanager.com/gtag/js?id=G-ABC12345"></script>',
      "apps/web/index.html",
    ),
    ["firebase-ga-host"],
  );
  assert.deepEqual(ruleIds("<script>await import(`posthog-js`)</script>", "apps/web/index.html"), ["posthog-sdk"]);
  assert.deepEqual(
    ruleIds("/*\n  Content-Security-Policy: connect-src 'self' https://us.i.posthog.com\n", "apps/web/public/_headers"),
    ["posthog-host"],
  );
  assert.deepEqual(
    ruleIds(
      "/*\n  Content-Security-Policy: script-src 'self' https://www.googletagmanager.com\n",
      "apps/landing/public/_headers",
    ),
    ["firebase-ga-host"],
  );
  assert.deepEqual(
    ruleIds(
      '{"headers":[{"key":"Content-Security-Policy","value":"connect-src https://api.mixpanel.com"}]}',
      "vercel.json",
    ),
    ["mixpanel-host"],
  );
  assert.deepEqual(
    ruleIds(
      '[[headers]]\n  [headers.values]\n    Content-Security-Policy = "connect-src https://api.segment.io"\n',
      "netlify.toml",
    ),
    ["segment-host"],
  );
  assert.deepEqual(ruleIds('{"globalEnv": ["POSTHOG_API_KEY"]}', "turbo.json"), ["posthog-config"]);
  assert.deepEqual(ruleIds('{"dependencies": {"ph": "npm:posthog-js@^1.0.0"}}', "package.json"), ["posthog-sdk"]);
  assert.deepEqual(ruleIds('{"dependencies": {"ph": "github:posthog/posthog-js"}}', "package.json"), ["posthog-sdk"]);
  assert.deepEqual(ruleIds('[dependencies]\nposthog-rs = "0.3"\n', "Cargo.toml"), ["posthog-sdk"]);
});

test("collector, read-only PostHog query creds, comments, and unrelated code are clean", () => {
  for (const [source, filePath] of [
    ['fetch("https://t.omo.dev/v1/logs")', "src/a.ts"],
    ["const posthogDocs = 1", "src/a.ts"],
    ['route("/api/capture-screen")', "src/a.ts"],
    ['const label = "analytics summary"', "src/a.ts"],
    ['// migrated off https://us.i.posthog.com and import("posthog-js")', "src/a.ts"],
    ["<!-- https://www.googletagmanager.com/gtag/js -->", "apps/web/index.html"],
    [
      "# no https://us.i.posthog.com here\n/*\n  Content-Security-Policy: connect-src 'self' https://t.omo.dev\n",
      "apps/web/public/_headers",
    ],
    ["POSTHOG_PERSONAL_API_KEY=phx_readonly", ".env"],
    ["POSTHOG_API_HOST=https://us.posthog.com", ".env"],
  ]) {
    assert.deepEqual(ruleIds(source, filePath), [], `${filePath}: ${source}`);
    assert.equal(hasSink(source, filePath), false, `${filePath}: ${source}`);
  }
});

test("source/config classification scans tracked HTML, JSON, TOML, env, and _headers while skipping tests/docs/vendor", () => {
  assert.equal(classifyFile("src/telemetry.ts"), "code");
  assert.equal(classifyFile("apps/web/index.html"), "config");
  assert.equal(classifyFile("apps/desktop/test-fixtures/web/index.html"), "config");
  assert.equal(classifyFile("apps/web/public/_headers"), "config");
  assert.equal(classifyFile("apps/landing/public/_headers"), "config");
  assert.equal(classifyFile("package.json"), "config");
  assert.equal(classifyFile("wrangler.jsonc"), "config");
  assert.equal(classifyFile("Cargo.toml"), "config");
  assert.equal(classifyFile(".env.example"), "config");

  for (const path of [
    "src/a.test.ts",
    "test/x.ts",
    "docs/a.ts",
    "node_modules/p/i.js",
    "src/types.d.ts",
    ".github/scripts/check-posthog-sinks.mjs",
  ]) {
    assert.equal(isSource(path), false, path);
  }
});
