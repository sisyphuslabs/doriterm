/**
 * Direct-vendor analytics sink rules for all 5 prohibited vendor families:
 * PostHog, Firebase / Google Analytics, Mixpanel, Amplitude, Segment.
 */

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
    description: "Direct PostHog ingest endpoint (/i/v0/e, /capture, /batch, /e/)",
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
    description: "Direct Google Analytics / GTM ingest host (google-analytics.com, googletagmanager.com)",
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

const POSTHOG_READONLY_EXEMPT = /^(?:(?:default|read|query)_)?posthog_(?:personal_api_key|api_host)$/;

const PUBLIC_PREFIX = "(?:next_public|vite|public|expo_public|react_app)";

export const CONFIG_PATTERNS = [
  [
    "posthog-config",
    new RegExp(
      `(?:^|_)posthog_(?:(?:project|ingest|capture|public)_)?(?:(?:(?:api|write)_)?(?:key|token)|host(?:name)?|url)$|(?:^|_)${PUBLIC_PREFIX}_posthog_[a-z0-9_]+$`,
    ),
  ],
  [
    "firebase-ga-config",
    new RegExp(
      `(?:^|_)(?:firebase_measurement_id|ga4?_measurement_id|google_analytics_(?:id|measurement_id|tracking_id|api_secret)|ga4?_(?:api_secret|tracking_id)|(?:${PUBLIC_PREFIX}|default)_ga4?_id)$|^ga4?_id$`,
    ),
  ],
  [
    "mixpanel-config",
    new RegExp(
      `(?:^|_)mixpanel_(?:(?:project|ingest|api|write)_)?(?:token|key|host(?:name)?|url)$|(?:^|_)${PUBLIC_PREFIX}_mixpanel_[a-z0-9_]+$`,
    ),
  ],
  [
    "amplitude-config",
    new RegExp(
      `(?:^|_)amplitude_(?:(?:project|ingest|api|secret|write)_)?(?:key|token|host(?:name)?|url)$|(?:^|_)${PUBLIC_PREFIX}_amplitude_[a-z0-9_]+$`,
    ),
  ],
  [
    "segment-config",
    new RegExp(
      `(?:^|_)segment_(?:write|api|ingest|analytics)_(?:key|token)$|(?:^|_)${PUBLIC_PREFIX}_segment_(?:write_)?(?:key|token)$`,
    ),
  ],
];

export const matchConfigNameRule = (token) => {
  const norm = normalizeConfigToken(token);
  if (norm.length < 5 || POSTHOG_READONLY_EXEMPT.test(norm)) return undefined;
  for (const [ruleId, pattern] of CONFIG_PATTERNS) {
    if (pattern.test(norm)) return ruleById(ruleId);
  }
  return undefined;
};

export const PACKAGE_PATTERNS = [
  [
    "posthog-sdk",
    /^(?:posthog(?:[-_](?:js(?:-lite)?|node|react(?:-native)?|web|rs|python|flutter|ios|android))?|@posthog\/[a-z0-9._-]+|github\.com\/posthog\/posthog-go(?:\/.*)?)$/i,
  ],
  [
    "firebase-ga-sdk",
    /^(?:firebase\/(?:compat\/)?analytics|@firebase\/analytics(?:-[a-z0-9._-]+)?|@react-native-firebase\/analytics|@next\/third-parties(?:\/google)?|react-ga4?|vue-gtag|gtag|firebase[_-]analytics|firebaseanalytics)$/i,
  ],
  [
    "mixpanel-sdk",
    /^(?:mixpanel(?:[-_](?:browser|node|react-native|flutter|swift|android|iphone))?|@mixpanel\/[a-z0-9._-]+|github\.com\/mixpanel\/mixpanel-go(?:\/.*)?)$/i,
  ],
  [
    "amplitude-sdk",
    /^(?:@amplitude\/analytics-[a-z0-9._-]+|amplitude[-_](?:js|node|flutter|swift|android)|amplitudeswift|github\.com\/amplitude\/analytics-go(?:\/.*)?)$/i,
  ],
  [
    "segment-sdk",
    /^(?:@segment\/analytics-[a-z0-9._-]+|analytics-node|segment-analytics|flutter_segment|analytics-swift|github\.com\/segmentio\/analytics-go(?:\/.*)?)$/i,
  ],
];

export const REPO_ALIAS_PATTERNS = [
  [
    "posthog-sdk",
    /(?:^|\/|:)(?:posthog\/posthog-(?:js|node|react|rs|python|ios|android|flutter|go)|posthog-(?:js|node|rs)(?:-[0-9]|\.tgz))/i,
  ],
  [
    "firebase-ga-sdk",
    /(?:^|\/|:)(?:firebase\/firebase-(?:js|ios|android)-sdk|react-native-firebase\/analytics|@?react-native-firebase(?:%2f|\/)analytics|@?next(?:%2f|\/)third-parties|react-ga4?(?:-[0-9]|\.tgz))/i,
  ],
  [
    "mixpanel-sdk",
    /(?:^|\/|:)(?:mixpanel\/mixpanel-(?:js|node|swift|android|python|go)|mixpanel-(?:browser|node)(?:-[0-9]|\.tgz))/i,
  ],
  [
    "amplitude-sdk",
    /(?:^|\/|:)(?:amplitude\/amplitude-(?:typescript|javascript|swift|kotlin|python|go)|@?amplitude(?:%2f|\/)analytics-[a-z0-9._-]+)/i,
  ],
  [
    "segment-sdk",
    /(?:^|\/|:)(?:segmentio\/analytics-(?:next|node|swift|kotlin|go)|@?segment(?:%2f|\/)analytics-[a-z0-9._-]+)/i,
  ],
];

export const GRADLE_COORDINATE_PATTERNS = [
  ["posthog-sdk", /^com\.posthog(?:\.|:)/i],
  ["firebase-ga-sdk", /^com\.google\.firebase:firebase-analytics\b/i],
  ["mixpanel-sdk", /^com\.mixpanel(?:\.|:)/i],
  ["amplitude-sdk", /^com\.amplitude(?:\.|:)/i],
  ["segment-sdk", /^com\.segment\.analytics(?:\.|:)/i],
];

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
  const npmMatch = /^npm:((?:@[A-Za-z0-9._-]+\/)?[A-Za-z0-9._-]+)/i.exec(value);
  if (npmMatch !== null) return matchVendorPackageRule(npmMatch[1]);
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

export const HOST_PATTERNS = [
  [
    "posthog-host",
    /(?<![a-z0-9.-])(?:[a-z0-9-]+\.i\.posthog\.com|(?:us|eu|app)\.posthog\.com|posthog\.com\/(?:static|i\/v0\/e|capture|batch|e\/))(?![a-z0-9.-])/gi,
  ],
  [
    "firebase-ga-host",
    /(?<![a-z0-9.-])(?:(?:www|region[0-9]+|ssl)\.)?(?:google-analytics\.com|googletagmanager\.com)(?![a-z0-9.-])/gi,
  ],
  ["mixpanel-host", /(?<![a-z0-9.-])(?:api(?:-eu|-in)?|cdn\.mxpnl)\.?(?:mixpanel\.com|mxpnl\.com)(?![a-z0-9.-])/gi],
  ["amplitude-host", /(?<![a-z0-9.-])(?:api2?|api\.eu|cdn)\.amplitude\.com(?![a-z0-9.-])/gi],
  [
    "segment-host",
    /(?<![a-z0-9.-])(?:api\.segment\.io|cdn\.segment\.com|[a-z0-9-]+\.segmentapis\.com)(?![a-z0-9.-])/gi,
  ],
];

export const POSTHOG_READONLY_API_HOSTS = /^(?:us|eu|app)\.posthog\.com$/i;
export const READONLY_HOST_BINDING_RE = /\b(?:(?:default|read|query)_)?posthog_api_host\b\s*(?:[=:]|\?\?|\|\|)/i;
export const READONLY_QUERY_PATH_RE = /\/api\/(?:projects\/[^/\s"'`]+\/)?(?:query|events)(?:\/|\?|["'`\s)]|$)/i;
export const POSTHOG_INGEST_PATH_RE =
  /(?:\/i\/v0\/e(?:\/|\?|$|["'`\s)])|(?:["'`}]|\.posthog\.com)\/(?:(?:capture|batch|decide|flags)(?:\/|\?|["'`\s)]|$)|e(?:\/|\?)))/i;
export const POSTHOG_UNCONDITIONAL_ENDPOINT = /\/i\/v0\/e(?:\/|\?|\b)/gi;
export const POSTHOG_PAIRED_ENDPOINT =
  /(?:["'`}]|\.posthog\.com)(\/(?:(?:batch|capture)(?:\/|\?[^"'`\s)]*)?|e(?:\/|\?[^"'`\s)]*)))(?=["'`\s,;)}\]]|$)/gi;
export const GA_ENDPOINT_PATTERN = /(?:^|["'`/])(\/(?:debug\/)?(?:mp|g)\/collect)(?:\/|\?|["'`\s]|$)/gi;
export const KEY_PATTERNS = [["posthog-key", /\bphc_[A-Za-z0-9_-]{16,}\b/g]];

export const CODE_CALL_PATTERNS = [
  ["posthog-sdk", /\bnew\s+PostHog\s*\(/g],
  ["firebase-ga-sdk", /\b(?:window\.)?gtag\s*\(\s*["'`](?:config|event|js|consent|set)["'`]/g],
  ["firebase-ga-sdk", /\bgetAnalytics\s*\(/g],
];

export const SWIFT_IMPORT_RE =
  /^\s*(?:@[A-Za-z_]+\s+)*import\s+(PostHog|FirebaseAnalytics|Mixpanel|AmplitudeSwift|Amplitude)\b/gm;
export const JVM_IMPORT_RE =
  /^\s*import\s+(com\.(?:posthog|google\.firebase\.analytics|mixpanel|amplitude|segment\.analytics)\.[A-Za-z0-9_.*]+)/gm;
export const DART_IMPORT_RE = /^\s*import\s+['"]package:([a-z0-9_]+)\//gm;
export const PODFILE_POD_RE = /^\s*pod\s+['"]([^'"]+)['"]/i;
