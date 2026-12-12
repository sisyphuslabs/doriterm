// No direct external analytics sink (Product Event Publishing Standard v1, Gates E1-E4):
// product events go through the omo collector, never directly to PostHog, Firebase/GA,
// Mixpanel, Amplitude, or Segment. The allowlist is EMPTY by design; any new sink fails CI.
//
// Standalone zero-dependency implementation: this repository is AGPL-3.0-only and does not
// depend on private @sisyphuslabs/dori-common. Rules mirror @sisyphuslabs/dori-common/telemetry/guard
// and add Cloudflare Pages `_headers` scanning across code, HTML, JSON/JSONC, TOML, YAML, env,
// Dockerfile, and manifest files.
//
// Static-scanner scope: dynamically computed require(expr) and runtime-concatenated split-string
// hostnames are outside static-scanner reach and must be caught in code review.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename, extname, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SKIPPED_DIRS = new Set([
  "node_modules",
  ".git",
  ".hg",
  ".svn",
  ".turbo",
  ".next",
  ".nuxt",
  ".wrangler",
  ".venv",
  "__pycache__",
  "dist",
  "build",
  "out",
  ".repos",
  "vendor",
  "coverage",
  "target",
  "test",
  "tests",
  "__tests__",
  "fixtures",
  "docs",
]);

const CODE_EXTS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".mdx",
  ".vue",
  ".svelte",
  ".astro",
  ".rs",
  ".py",
  ".go",
  ".swift",
  ".kt",
  ".sh",
  ".bash",
  ".zsh",
  ".ps1",
]);

const CONFIG_EXTS = new Set([
  ".html",
  ".htm",
  ".json",
  ".jsonc",
  ".yml",
  ".yaml",
  ".toml",
  ".tf",
  ".tfvars",
  ".ini",
  ".properties",
]);

const C_COMMENT_EXTS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".rs",
  ".go",
  ".swift",
  ".kt",
  ".jsonc",
  ".tf",
  ".tfvars",
]);

const HASH_COMMENT_EXTS = new Set([
  ".py",
  ".sh",
  ".bash",
  ".zsh",
  ".ps1",
  ".yml",
  ".yaml",
  ".toml",
  ".ini",
  ".properties",
  ".tf",
  ".tfvars",
]);

const HTML_LIKE_EXTS = new Set([".html", ".htm", ".vue", ".svelte", ".astro"]);

const ENV_OR_DOCKER_OR_HEADERS_NAME =
  /^(?:_headers|\.env(?:[.-][\w.-]+)?|\.dev\.vars(?:[.-][\w.-]+)?|(?:[\w.-]+[.-])?(?:dockerfile|containerfile)(?:[.-][\w.-]+)?)$/i;
const REQUIREMENTS_BASE = /^requirements(?:-[\w.-]+)?\.txt$/i;
const REQUIREMENTS_DIR_PATH = /(?:^|\/)requirements\/[^/]+\.txt$/i;
const GRADLE_BASE = /^(?:build|settings)\.gradle(?:\.kts)?$/i;

const INTERP_PREFIX = "[a-z0-9._-]*\\$\\{[^}\\r\\n]+\\}[a-z0-9._-]*";
const PUBLIC_PREFIX = "(?:next_public|vite|public|expo_public|react_app)";

const POSTHOG_READONLY_EXEMPT = /^(?:(?:default|read|query)_)?posthog_(?:personal_api_key|api_host)$/;
const POSTHOG_READONLY_API_HOST = /^(?:(?:default|read|query)_)?posthog_api_host$/;
const POSTHOG_READONLY_API_HOSTS = /^(?:us|eu|app)\.posthog\.com$/i;
const READONLY_POSTHOG_HOST_INLINE = /(?<![a-z0-9.-])(?:us|eu|app)\.posthog\.com(?![a-z0-9.-])/gi;

export const PACKAGE_PATTERNS = [
  [
    "posthog-sdk",
    /^(?:@posthog\/.+|posthog(?:-[a-z0-9_-]+)?(?:\/.*)?|posthog_flutter|github\.com\/posthog\/posthog-go(?:\/.*)?)$/i,
  ],
  [
    "firebase-ga-sdk",
    /^(?:@?firebase(?:-admin)?\/(?:compat\/)?analytics(?:[/-].*)?|@react-native-firebase\/analytics(?:\/.*)?|@next\/third-parties\/google(?:\/.*)?|react-ga4?|firebase_analytics)$/i,
  ],
  [
    "mixpanel-sdk",
    /^(?:@mixpanel\/.+|mixpanel(?:-(?:browser|node|js|react-native))?(?:\/.*)?|mixpanel_flutter|github\.com\/mixpanel\/mixpanel-go(?:\/.*)?)$/i,
  ],
  [
    "amplitude-sdk",
    /^(?:@amplitude\/(?:analytics|experiment|unified)[^/\s]*(?:\/.*)?|amplitude-(?:js|javascript|typescript|analytics)(?:\/.*)?|amplitude_flutter|github\.com\/amplitude\/analytics-go(?:\/.*)?)$/i,
  ],
  [
    "segment-sdk",
    /^(?:@segment\/analytics[^/\s]*(?:\/.*)?|analytics-node(?:\/.*)?|segment-analytics(?:-python)?(?:\/.*)?|flutter_segment|(?:github\.com|gopkg\.in)\/segmentio\/analytics-go(?:[/.].*)?)$/i,
  ],
];

const VENDOR_OWNER_REPO_PATTERNS = [
  ["posthog-sdk", /^posthog\/posthog(?:-[a-z0-9._-]+)?$/i],
  [
    "segment-sdk",
    /^segmentio\/(?:analytics-(?:next|node|js|go|python|ios|android|swift|kotlin|react-native|ruby|php|java|csharp)|analytics\.js.*)$/i,
  ],
  ["mixpanel-sdk", /^mixpanel\/mixpanel(?:-[a-z0-9._-]+)?$/i],
  [
    "amplitude-sdk",
    /^amplitude\/(?:amplitude-(?:js|javascript|typescript|node|browser|analytics|react-native|python|go|ios|android)|analytics-(?:browser|node|go|python|ios|android|react-native)|unified.*)$/i,
  ],
  ["firebase-ga-sdk", /^firebase\/(?:firebase-js-sdk|analytics)$/i],
];

export const HOST_PATTERNS = [
  [
    "posthog-host",
    new RegExp(`(?<![a-z0-9.-])(?:[a-z0-9-]+\\.i|app|us|eu|${INTERP_PREFIX})\\.posthog\\.com(?![a-z0-9.-])`, "gi"),
  ],
  [
    "firebase-ga-host",
    new RegExp(
      `(?<![a-z0-9.-])(?:(?:(?:${INTERP_PREFIX}|[a-z0-9-]+)\\.)*(?:google-analytics\\.com|googletagmanager\\.com)|analytics\\.google\\.com)(?![a-z0-9.-])`,
      "gi",
    ),
  ],
  [
    "mixpanel-host",
    new RegExp(
      `(?<![a-z0-9.-])(?:(?:api(?:-[a-z0-9-]+)?|${INTERP_PREFIX})\\.mixpanel\\.com|cdn\\.mxpnl\\.com)(?![a-z0-9.-])`,
      "gi",
    ),
  ],
  [
    "amplitude-host",
    new RegExp(
      `(?<![a-z0-9.-])(?:api2?|api\\.eu|regionconfig|cdn|${INTERP_PREFIX})\\.amplitude\\.com(?![a-z0-9.-])`,
      "gi",
    ),
  ],
  [
    "segment-host",
    new RegExp(
      `(?<![a-z0-9.-])(?:(?:api|${INTERP_PREFIX})\\.segment\\.io|(?:cdn|${INTERP_PREFIX})\\.segment\\.com|(?:(?:events|in)\\.eu1|${INTERP_PREFIX})\\.segmentapis\\.com)(?![a-z0-9.-])`,
      "gi",
    ),
  ],
];

export const CONFIG_PATTERNS = [
  [
    "posthog-config",
    /(?:^|_)posthog_(?:(?:project|ingest|capture|public)_)?(?:(?:(?:api|write)_)?(?:key|token)|host(?:name)?|url)$/,
  ],
  ["posthog-config", new RegExp(`(?:^|_)${PUBLIC_PREFIX}_posthog_[a-z0-9_]+$`)],
  [
    "firebase-ga-config",
    new RegExp(
      `(?:^|_)(?:firebase_measurement_id|ga4?_measurement_id|google_analytics_(?:id|measurement_id|tracking_id|api_secret)|ga4?_(?:api_secret|tracking_id)|(?:${PUBLIC_PREFIX}|default)_ga4?_id)$`,
    ),
  ],
  ["firebase-ga-config", /^ga4?_id$/],
  ["mixpanel-config", /(?:^|_)mixpanel_(?:(?:project|ingest|api|write)_)?(?:token|key|host(?:name)?|url)$/],
  ["mixpanel-config", new RegExp(`(?:^|_)${PUBLIC_PREFIX}_mixpanel_[a-z0-9_]+$`)],
  ["amplitude-config", /(?:^|_)amplitude_(?:(?:project|ingest|api|secret|write)_)?(?:key|token|host(?:name)?|url)$/],
  ["amplitude-config", new RegExp(`(?:^|_)${PUBLIC_PREFIX}_amplitude_[a-z0-9_]+$`)],
  ["segment-config", /(?:^|_)segment_(?:write|api|ingest|analytics)_(?:key|token)$/],
  ["segment-config", new RegExp(`(?:^|_)${PUBLIC_PREFIX}_segment_(?:write_)?(?:key|token)$`)],
];

export const CODE_CALL_PATTERNS = [
  ["posthog-sdk", /\bnew\s+PostHog\b/g],
  ["firebase-ga-sdk", /(?<![A-Za-z0-9_$.])(?:(?:window|globalThis|self)\??\.)?gtag\s*(?:\?\.)?\s*\(/g],
];

export const KEY_PATTERNS = [["posthog-key", /\bphc_[A-Za-z0-9_]{8,}\b/g]];
export const POSTHOG_UNCONDITIONAL_ENDPOINT = /\/i\/v0\/e\/?(?=["'`?#\s]|$)/gi;
export const POSTHOG_PAIRED_ENDPOINT =
  /(?:["'`](?:https?:\/\/[^\s"'`]+)?|\}|https?:\/\/[^\s"'`]+)(\/(?:batch|capture)\/?)(?=["'`?#\s]|$)/gi;
export const GA_ENDPOINT_PATTERN = /(?:["'`}]|https?:\/\/[^\s"'`]+)(\/(?:debug\/mp|mp|g)\/collect\/?)(?=["'`?#\s]|$)/gi;

const FROM_SPECIFIER = /\bfrom\s+(?:"([^"\r\n]{1,200})"|'([^'\r\n]{1,200})')/g;
const CALL_OR_SIDE_EFFECT_SPECIFIER =
  /\b(?:import\s*\(\s*|require(?:\.resolve)?\s*\(\s*)(?:"([^"\r\n]{1,200})"|'([^'\r\n]{1,200})'|`([^`${\r\n]{1,200})`)|\bimport\s+(?:"([^"\r\n]{1,200})"|'([^'\r\n]{1,200})')/g;
const JSON_KEY_PAIR = /"([^"\r\n\\]{1,200})"\s*:/g;
const JSON_STRING_LITERAL = /"([A-Za-z_][A-Za-z0-9_-]{2,120})"/g;
const JSON_NPM_ALIAS = /"npm:((?:@[A-Za-z0-9._-]+\/)?[A-Za-z0-9._-]+)(?:@[^"\r\n]*)?"/gi;
const JSON_VCS_ALIAS =
  /"(?:(?:github|gitlab|bitbucket):|(?:git\+)?https?:\/\/(?:github|gitlab|bitbucket)\.[^/\s"]+\/)([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+?)(?:\.git)?(?:#[^"\r\n]*)?"/gi;
const TOML_DEP_PATTERNS = [
  ["posthog-sdk", /^\s*posthog(?:-rs)?\s*=/g],
  ["mixpanel-sdk", /^\s*mixpanel\s*=/g],
  ["amplitude-sdk", /^\s*amplitude(?:-analytics)?\s*=/g],
  ["segment-sdk", /^\s*segment-analytics(?:-python)?\s*=/g],
];
const PYTHON_IMPORT = /(?:^|[;:])\s*(?:from\s+([A-Za-z0-9_.]+)\s+import\b|import\s+([A-Za-z0-9_.]+))/g;
const CONFIG_TOKEN = /(?<![A-Za-z0-9_-])_*[A-Za-z][A-Za-z0-9_-]{2,120}(?![A-Za-z0-9_-])/g;
const GA4_ID_LITERAL = /\bG-[A-Z0-9]{6,}\b/;
const MEASUREMENT_ID_WORD = /\b(?:measurementId|measurement_id|MEASUREMENT_ID)\b/g;

function normalizePath(filePath) {
  if (filePath === "") return "";
  const normalized = posix.normalize(filePath.replaceAll("\\", "/")).replace(/^(?:\.\/)+/, "");
  return normalized === "." ? "" : normalized;
}

function normalizeConfigToken(token) {
  return token
    .replace(/^_+/, "")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replaceAll("-", "_")
    .toLowerCase();
}

function lineNumberAt(text, offset) {
  let line = 1;
  for (let i = 0; i < offset; i += 1) {
    if (text[i] === "\n") line += 1;
  }
  return line;
}

function matchPackageRule(specifier) {
  for (const [ruleId, pattern] of PACKAGE_PATTERNS) {
    if (pattern.test(specifier)) return ruleId;
  }
  return undefined;
}

function matchOwnerRepoRule(pair) {
  for (const [ruleId, pattern] of VENDOR_OWNER_REPO_PATTERNS) {
    if (pattern.test(pair)) return ruleId;
  }
  return undefined;
}

function matchConfigNameRule(token) {
  const normalized = normalizeConfigToken(token);
  if (POSTHOG_READONLY_EXEMPT.test(normalized)) return undefined;
  for (const [ruleId, pattern] of CONFIG_PATTERNS) {
    if (pattern.test(normalized)) return ruleId;
  }
  return undefined;
}

function detectManifestKind(filePath) {
  const norm = normalizePath(filePath);
  const base = basename(norm);
  const lower = base.toLowerCase();
  const ext = extname(base).toLowerCase();
  if (ext === ".json" || ext === ".jsonc") return "json";
  if (ext === ".toml") return "toml";
  if (lower === "go.mod") return "gomod";
  if (lower === "pubspec.yaml") return "pubspec";
  if (lower === "pnpm-workspace.yaml" || lower === "pnpm-workspace.yml") return "pnpm-workspace";
  if (GRADLE_BASE.test(base)) return "gradle";
  if (REQUIREMENTS_BASE.test(base) || REQUIREMENTS_DIR_PATH.test(norm)) return "requirements";
  return null;
}

export function classifyFile(filePath) {
  const norm = normalizePath(filePath);
  if (norm === "" || /\.d\.[cm]?ts$/.test(norm)) return null;
  if (/\.(?:test|spec|fixture)\./.test(norm)) return null;
  if (norm.endsWith("check-posthog-sinks.mjs")) return null;
  if (norm.split("/").some((part) => SKIPPED_DIRS.has(part))) return null;
  const base = basename(norm);
  const ext = extname(base).toLowerCase();
  if (CODE_EXTS.has(ext)) return "code";
  if (CONFIG_EXTS.has(ext) || ENV_OR_DOCKER_OR_HEADERS_NAME.test(base) || detectManifestKind(norm) !== null)
    return "config";
  return null;
}

export function isSource(filePath) {
  return classifyFile(filePath) !== null;
}

function stripCComments(text) {
  let out = "";
  let quote = "";
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (quote !== "") {
      out += ch;
      if (ch === "\\" && next !== undefined) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote) quote = "";
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
        out += text[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      if (i < text.length) {
        out += "  ";
        i += 2;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function stripHashComments(text) {
  let out = "";
  let quote = "";
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (quote !== "") {
      out += ch;
      if (ch === "\\" && next !== undefined) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote || ch === "\n") quote = "";
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "#") {
      while (i < text.length && text[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function stripHtmlComments(text) {
  return text.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, " "));
}

function stripCommentsForFile(filePath, content) {
  const norm = normalizePath(filePath);
  const base = basename(norm);
  const ext = extname(base).toLowerCase();
  let text = content;
  if (C_COMMENT_EXTS.has(ext)) text = stripCComments(text);
  if (HTML_LIKE_EXTS.has(ext)) text = stripHtmlComments(text);
  if (HASH_COMMENT_EXTS.has(ext) || ENV_OR_DOCKER_OR_HEADERS_NAME.test(base)) text = stripHashComments(text);
  return text;
}

function lineHasReadonlyPosthogApiHost(line) {
  CONFIG_TOKEN.lastIndex = 0;
  for (const m of line.matchAll(CONFIG_TOKEN)) {
    if (POSTHOG_READONLY_API_HOST.test(normalizeConfigToken(m[0]))) return true;
  }
  return false;
}

function hasNonExemptPosthogMention(lines) {
  for (const line of lines) {
    let scrubbed = line.replace(CONFIG_TOKEN, (tok) =>
      POSTHOG_READONLY_EXEMPT.test(normalizeConfigToken(tok)) ? "" : tok,
    );
    if (lineHasReadonlyPosthogApiHost(line)) scrubbed = scrubbed.replace(READONLY_POSTHOG_HOST_INLINE, "");
    if (/posthog/i.test(scrubbed)) return true;
  }
  return false;
}

function scanPatternList(patterns, line, onHit) {
  for (const [ruleId, pattern] of patterns) {
    pattern.lastIndex = 0;
    for (const m of line.matchAll(pattern)) {
      if (m[0] !== "") onHit(ruleId, m[0]);
    }
  }
}

export function scanText(filePath, content) {
  const category = classifyFile(filePath);
  if (category === null) return [];
  const norm = normalizePath(filePath);
  const base = basename(norm);
  const ext = extname(base).toLowerCase();
  const manifest = detectManifestKind(norm);
  const isHtml = HTML_LIKE_EXTS.has(ext);
  const rawLines = content.split(/\r\n|\r|\n/);
  const stripped = stripCommentsForFile(norm, content);
  const lines = stripped.split(/\r\n|\r|\n/);
  const mentionsPosthog = hasNonExemptPosthogMention(lines);
  const mentionsFirebase = /firebase/i.test(stripped);

  const findings = [];
  const seen = new Set();
  const record = (line, ruleId, match) => {
    if (ruleId === undefined) return;
    const key = `${line}\0${ruleId}\0${match}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({ file: norm, line, ruleId, match });
  };

  if (category === "code" || isHtml) {
    FROM_SPECIFIER.lastIndex = 0;
    for (const m of stripped.matchAll(FROM_SPECIFIER)) {
      const spec = m[1] ?? m[2];
      if (spec !== undefined) record(lineNumberAt(stripped, m.index ?? 0), matchPackageRule(spec), spec);
    }
    CALL_OR_SIDE_EFFECT_SPECIFIER.lastIndex = 0;
    for (const m of stripped.matchAll(CALL_OR_SIDE_EFFECT_SPECIFIER)) {
      const spec = m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5];
      if (spec !== undefined) record(lineNumberAt(stripped, m.index ?? 0), matchPackageRule(spec), spec);
    }
  }

  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineNum = idx + 1;
    const rawLine = rawLines[idx] ?? "";
    const line = lines[idx] ?? "";
    const bindsReadonlyApiHost = lineHasReadonlyPosthogApiHost(line);

    scanPatternList(KEY_PATTERNS, rawLine, (ruleId, match) => record(lineNum, ruleId, match));
    scanPatternList(HOST_PATTERNS, line, (ruleId, match) => {
      if (ruleId === "posthog-host" && bindsReadonlyApiHost && POSTHOG_READONLY_API_HOSTS.test(match)) return;
      record(lineNum, ruleId, match);
    });

    POSTHOG_UNCONDITIONAL_ENDPOINT.lastIndex = 0;
    for (const m of line.matchAll(POSTHOG_UNCONDITIONAL_ENDPOINT)) record(lineNum, "posthog-endpoint", m[0]);
    GA_ENDPOINT_PATTERN.lastIndex = 0;
    for (const m of line.matchAll(GA_ENDPOINT_PATTERN)) record(lineNum, "firebase-ga-endpoint", m[1] ?? m[0]);
    if (mentionsPosthog) {
      POSTHOG_PAIRED_ENDPOINT.lastIndex = 0;
      for (const m of line.matchAll(POSTHOG_PAIRED_ENDPOINT)) record(lineNum, "posthog-endpoint", m[1] ?? m[0]);
    }

    if (category === "code" || isHtml) {
      scanPatternList(CODE_CALL_PATTERNS, line, (ruleId, match) => record(lineNum, ruleId, match));
      if (ext === ".py") {
        PYTHON_IMPORT.lastIndex = 0;
        for (const m of line.matchAll(PYTHON_IMPORT)) {
          const mod = m[1] ?? m[2];
          if (mod !== undefined) {
            const rootMod = mod.replaceAll(".", "/");
            record(lineNum, matchPackageRule(rootMod) ?? matchPackageRule(mod), mod);
          }
        }
      }
    }

    if (manifest === "json") {
      JSON_KEY_PAIR.lastIndex = 0;
      for (const m of line.matchAll(JSON_KEY_PAIR)) {
        const key = m[1];
        if (key !== undefined) {
          record(lineNum, matchPackageRule(key), key);
          record(lineNum, matchConfigNameRule(key), key);
        }
      }
      JSON_STRING_LITERAL.lastIndex = 0;
      for (const m of line.matchAll(JSON_STRING_LITERAL)) {
        const tok = m[1];
        if (tok !== undefined) record(lineNum, matchConfigNameRule(tok), tok);
      }
      JSON_NPM_ALIAS.lastIndex = 0;
      for (const m of line.matchAll(JSON_NPM_ALIAS)) {
        const pkg = m[1];
        if (pkg !== undefined) record(lineNum, matchPackageRule(pkg), pkg);
      }
      JSON_VCS_ALIAS.lastIndex = 0;
      for (const m of line.matchAll(JSON_VCS_ALIAS)) {
        const pair = m[1];
        if (pair !== undefined) record(lineNum, matchOwnerRepoRule(pair), pair);
      }
    } else {
      if (manifest === "toml") {
        scanPatternList(TOML_DEP_PATTERNS, line, (ruleId, match) => record(lineNum, ruleId, match.trim()));
      }
      CONFIG_TOKEN.lastIndex = 0;
      for (const m of line.matchAll(CONFIG_TOKEN)) record(lineNum, matchConfigNameRule(m[0]), m[0]);
    }

    if (mentionsFirebase || GA4_ID_LITERAL.test(line)) {
      MEASUREMENT_ID_WORD.lastIndex = 0;
      for (const m of line.matchAll(MEASUREMENT_ID_WORD)) record(lineNum, "firebase-ga-config", m[0]);
    }
  }
  return findings;
}

export function hasSink(source, filePath = "src/probe.ts") {
  return scanText(filePath, source).length > 0;
}

export function check(root) {
  const paths = execFileSync("git", ["ls-files", "-z"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\0")
    .filter((filePath) => filePath !== "" && isSource(filePath));
  const findings = [];
  const sinks = [];
  for (const filePath of paths) {
    const fileFindings = scanText(filePath, readFileSync(resolve(root, filePath), "utf8"));
    if (fileFindings.length > 0) {
      sinks.push(filePath);
      findings.push(...fileFindings);
    }
  }
  return { scanned: paths.length, sinks, findings };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { scanned, sinks, findings } = check(resolve(fileURLToPath(import.meta.url), "../../.."));
  for (const finding of findings)
    console.error(
      `${finding.file}:${finding.line} [${finding.ruleId}]: direct external analytics sink (${finding.match}); send through the omo collector`,
    );
  console.log(
    `vendor-sinks: ${scanned} scanned files; ${sinks.length} files / ${findings.length} findings (allowlist is empty)`,
  );
  if (findings.length > 0) process.exitCode = 1;
}
