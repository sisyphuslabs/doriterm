import assert from "node:assert/strict";
import { test } from "node:test";
import { hasSink, isSource } from "./check-posthog-sinks.mjs";

test("each direct external analytics sink shape is caught across all 5 vendor families", () => {
  for (const source of [
    // PostHog
    'import { PostHog } from "posthog-node"',
    'const p = require("posthog-js")',
    "const client = new PostHog(key)",
    'fetch("https://us.i.posthog.com/capture/")',
    `const key = "phc_${"abcdefgh12345678"}"`,
    'post("/batch/")',
    // Firebase / Google Analytics
    'import { getAnalytics } from "firebase/analytics"',
    'fetch("https://www.google-analytics.com/mp/collect")',
    'window.gtag("event", "purchase")',
    'fetch("https://www.googletagmanager.com/gtag/js")',
    // Mixpanel
    'import mixpanel from "mixpanel-browser"',
    'fetch("https://api.mixpanel.com/track")',
    // Amplitude
    'import * as amplitude from "@amplitude/analytics-browser"',
    'fetch("https://api2.amplitude.com/2/httpapi")',
    // Segment
    'import { AnalyticsBrowser } from "@segment/analytics-next"',
    'fetch("https://api.segment.io/v1/t")',
  ])
    assert.equal(hasSink(source), true, source);
});

test("collector and unrelated code is not a sink", () => {
  for (const source of [
    'fetch("https://t.omo.dev/v1/logs")',
    "const posthogDocs = 1",
    'route("/api/capture-screen")',
    'const label = "analytics summary"',
  ])
    assert.equal(hasSink(source), false, source);
});

test("tests, fixtures, docs and vendored trees are not scanned", () => {
  assert.equal(isSource("src/telemetry.ts"), true);
  for (const path of ["src/a.test.ts", "test/x.ts", "docs/a.ts", "node_modules/p/i.js", "src/types.d.ts"])
    assert.equal(isSource(path), false, path);
});
