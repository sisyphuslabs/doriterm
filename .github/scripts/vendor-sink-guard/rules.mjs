/**
 * Rule catalog and matchers for the direct-vendor analytics sink guard.
 */
import {
  CONFIG_PATTERNS,
  GRADLE_COORDINATE_PATTERNS,
  PACKAGE_PATTERNS,
  REPO_ALIAS_PATTERNS,
} from "./patterns.mjs";

export const VENDOR_SINK_RULES = [
  {
    id: "posthog-sdk",
    vendor: "posthog",
    kind: "sdk",
    description: "Direct PostHog SDK import, dependency, or constructor",
  },
  {
    id: "posthog-host",
    vendor: "posthog",
    kind: "host",
    description: "Direct PostHog ingest host (*.i.posthog.com, app/us/eu.posthog.com)",
  },
  {
    id: "posthog-endpoint",
    vendor: "posthog",
    kind: "endpoint",
    description: "Direct PostHog ingest endpoint (/i/v0/e, /capture, /batch, /decide, /flags, /e/)",
  },
  {
    id: "posthog-key",
    vendor: "posthog",
    kind: "key",
    description: "Direct PostHog project capture key (phc_*)",
  },
  {
    id: "posthog-config",
    vendor: "posthog",
    kind: "config",
    description: "PostHog ingest key, token, or host config name (read-only query creds exempt)",
  },
  {
    id: "firebase-ga-sdk",
    vendor: "firebase-ga",
    kind: "sdk",
    description: "Direct Firebase Analytics / Google Analytics SDK import, dependency, or gtag()",
  },
  {
    id: "firebase-ga-host",
    vendor: "firebase-ga",
    kind: "host",
    description: "Direct Google Analytics / GTM ingest host (google-analytics.com, gtm)",
  },
  {
    id: "firebase-ga-endpoint",
    vendor: "firebase-ga",
    kind: "endpoint",
    description: "Direct Google Analytics Measurement Protocol endpoint (/mp/collect, /g/collect)",
  },
  {
    id: "firebase-ga-config",
    vendor: "firebase-ga",
    kind: "config",
    description: "Firebase / Google Analytics measurement ID or tracking config name",
  },
  {
    id: "mixpanel-sdk",
    vendor: "mixpanel",
    kind: "sdk",
    description: "Direct Mixpanel SDK import or dependency",
  },
  {
    id: "mixpanel-host",
    vendor: "mixpanel",
    kind: "host",
    description: "Direct Mixpanel ingest host (api.mixpanel.com, api-eu.mixpanel.com)",
  },
  {
    id: "mixpanel-config",
    vendor: "mixpanel",
    kind: "config",
    description: "Mixpanel token, key, or host config name",
  },
  {
    id: "amplitude-sdk",
    vendor: "amplitude",
    kind: "sdk",
    description: "Direct Amplitude SDK import or dependency",
  },
  {
    id: "amplitude-host",
    vendor: "amplitude",
    kind: "host",
    description: "Direct Amplitude ingest host (api2.amplitude.com, api.eu.amplitude.com)",
  },
  {
    id: "amplitude-config",
    vendor: "amplitude",
    kind: "config",
    description: "Amplitude API key or host config name",
  },
  {
    id: "segment-sdk",
    vendor: "segment",
    kind: "sdk",
    description: "Direct Segment SDK import or dependency",
  },
  {
    id: "segment-host",
    vendor: "segment",
    kind: "host",
    description: "Direct Segment ingest host (api.segment.io, cdn.segment.com, *.segmentapis.com)",
  },
  {
    id: "segment-config",
    vendor: "segment",
    kind: "config",
    description: "Segment write key config name",
  },
];

const RULE_MAP = new Map(VENDOR_SINK_RULES.map((r) => [r.id, r]));
export const ruleById = (id) => RULE_MAP.get(id);

export const normalizeConfigToken = (token) =>
  token
    .replace(/^_+/, "")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replaceAll("-", "_")
    .toLowerCase();

export const matchConfigNameRule = (token) => {
  const norm = normalizeConfigToken(token);
  if (norm.length < 5) return undefined;
  for (const [ruleId, pattern] of CONFIG_PATTERNS) {
    if (pattern.test(norm)) return ruleById(ruleId);
  }
  return undefined;
};

export const matchVendorPackageRule = (spec) => {
  const cleaned = spec
    .trim()
    .replace(/^npm:/i, "")
    .replace(/(?<=.)@[^/]+$/, "");
  for (const [ruleId, pattern] of PACKAGE_PATTERNS) {
    if (pattern.test(cleaned)) return ruleById(ruleId);
  }
  return undefined;
};

export const matchDependencyAliasRule = (rawValue) => {
  const value = rawValue.trim();
  if (value === "") return undefined;
  const direct = matchVendorPackageRule(value);
  if (direct !== undefined) return direct;
  for (const [ruleId, pattern] of REPO_ALIAS_PATTERNS) {
    if (pattern.test(value)) return ruleById(ruleId);
  }
  return undefined;
};

export const matchGradleCoordinateRule = (coord) => {
  for (const [ruleId, pattern] of GRADLE_COORDINATE_PATTERNS) {
    if (pattern.test(coord.trim())) return ruleById(ruleId);
  }
  return undefined;
};
