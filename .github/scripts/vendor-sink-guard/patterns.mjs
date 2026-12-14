/**
 * Vendor regex tables for the direct-vendor analytics sink guard.
 * Covers PostHog, Firebase / Google Analytics, Mixpanel, Amplitude, and Segment.
 */

const PUBLIC_PREFIX = "(?:next_public|vite|public|expo_public|react_app)";

export const CONFIG_PATTERNS = [
  [
    "posthog-config",
    new RegExp(
      `(?:^|_)posthog_(?:(?:project|ingest|capture|public)_)?` +
        `(?:(?:(?:api|write)_)?(?:key|token)|host(?:name)?|url)$|` +
        `(?:^|_)${PUBLIC_PREFIX}_posthog_[a-z0-9_]+$`,
    ),
  ],
  [
    "firebase-ga-config",
    new RegExp(
      `(?:^|_)(?:firebase_measurement_id|ga4?_measurement_id|` +
        `google_analytics_(?:id|measurement_id|tracking_id|api_secret)|` +
        `ga4?_(?:api_secret|tracking_id)|(?:${PUBLIC_PREFIX}|default)_ga4?_id)$|^ga4?_id$`,
    ),
  ],
  [
    "mixpanel-config",
    new RegExp(
      `(?:^|_)mixpanel_(?:(?:project|ingest|api|write)_)?` +
        `(?:token|key|host(?:name)?|url)$|(?:^|_)${PUBLIC_PREFIX}_mixpanel_[a-z0-9_]+$`,
    ),
  ],
  [
    "amplitude-config",
    new RegExp(
      `(?:^|_)amplitude_(?:(?:project|ingest|api|secret|write)_)?` +
        `(?:key|token|host(?:name)?|url)$|(?:^|_)${PUBLIC_PREFIX}_amplitude_[a-z0-9_]+$`,
    ),
  ],
  [
    "segment-config",
    new RegExp(
      `(?:^|_)segment_(?:write|api|ingest|analytics)_(?:key|token)$|` +
        `(?:^|_)${PUBLIC_PREFIX}_segment_(?:write_)?(?:key|token)$`,
    ),
  ],
];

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

export const HOST_PATTERNS = [
  [
    "posthog-host",
    /(?<![a-z0-9.-])(?:[a-z0-9-]+\.i\.posthog\.com|(?:us|eu|app)\.posthog\.com|posthog\.com\/(?:static|i\/v0\/e|capture|batch|decide|flags|e\/))(?![a-z0-9.-])/gi,
  ],
  [
    "firebase-ga-host",
    /(?<![a-z0-9.-])(?:(?:www|region[0-9]+|ssl)\.)?(?:google-analytics\.com|googletagmanager\.com)(?![a-z0-9.-])/gi,
  ],
  [
    "mixpanel-host",
    /(?<![a-z0-9.-])(?:api(?:-eu|-in)?|cdn\.mxpnl)\.?(?:mixpanel\.com|mxpnl\.com)(?![a-z0-9.-])/gi,
  ],
  ["amplitude-host", /(?<![a-z0-9.-])(?:api2?|api\.eu|cdn)\.amplitude\.com(?![a-z0-9.-])/gi],
  [
    "segment-host",
    /(?<![a-z0-9.-])(?:api\.segment\.io|cdn\.segment\.com|[a-z0-9-]+\.segmentapis\.com)(?![a-z0-9.-])/gi,
  ],
];

export const POSTHOG_READONLY_API_HOSTS = /^(?:us|eu|app)\.posthog\.com$/i;
export const READONLY_HOST_BINDING_RE =
  /\b(?:(?:default|read|query)_)?posthog_api_host\b\s*(?:[=:]|\?\?|\|\|)/i;
export const READONLY_QUERY_PATH_RE =
  /\/api\/(?:projects\/[^/\s"'`]+\/)?(?:query|events)(?:\/|\?|["'`\s)]|$)/i;
export const POSTHOG_INGEST_PATH_RE =
  /(?:\/i\/v0\/e(?:\/|\?|$|["'`\s)])|(?:["'`}]|\.posthog\.com)\/(?:(?:capture|batch|decide|flags)(?:\/|\?|["'`\s)]|$)|e(?:\/|\?)))/i;
export const POSTHOG_UNCONDITIONAL_ENDPOINT = /\/i\/v0\/e(?:\/|\?|\b)/gi;
export const POSTHOG_PAIRED_ENDPOINT =
  /(?:["'`}]|\.posthog\.com)(\/(?:(?:batch|capture|decide|flags)(?:\/(?:\?[^"'`\s)]*)?|\?[^"'`\s)]*)?|e(?:\/(?:\?[^"'`\s)]*)?|\?[^"'`\s)]*)))(?=["'`\s,;)}\]]|$)/gi;
export const GA_ENDPOINT_PATTERN =
  /(?:^|["'`/])(\/(?:debug\/)?(?:mp|g)\/collect)(?:\/|\?|["'`\s]|$)/gi;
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
