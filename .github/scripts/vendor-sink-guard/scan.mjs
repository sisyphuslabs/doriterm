/**
 * Single-file and directory tree scanner + CLI runner for the direct-vendor analytics sink guard.
 * Zero external runtime dependencies (Node.js builtins only).
 */
import { lstat, readdir, readFile } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import {
  classifyGuardFile,
  detectManifestKind,
  normalizeRelativePath,
  scanJsonLine,
  scanNonJsonManifestLine,
  stripCommentsForFile,
} from "./manifests.mjs";
import {
  CODE_CALL_PATTERNS,
  DART_IMPORT_RE,
  GA_ENDPOINT_PATTERN,
  HOST_PATTERNS,
  JVM_IMPORT_RE,
  KEY_PATTERNS,
  matchConfigNameRule,
  matchGradleCoordinateRule,
  matchVendorPackageRule,
  POSTHOG_INGEST_PATH_RE,
  POSTHOG_PAIRED_ENDPOINT,
  POSTHOG_READONLY_API_HOSTS,
  POSTHOG_UNCONDITIONAL_ENDPOINT,
  READONLY_HOST_BINDING_RE,
  READONLY_QUERY_PATH_RE,
  ruleById,
  SWIFT_IMPORT_RE,
} from "./rules.mjs";

const CONFIG_TOKEN = /(?<![A-Za-z0-9_-])_*[A-Za-z][A-Za-z0-9_-]{2,120}(?![A-Za-z0-9_-])/g;
const CONFIG_HINT =
  /(?:posthog|firebase|ga4?[_-]|ga4?(?:id|measurement|tracking|api)|google[_-]?analytics|mixpanel|amplitude|segment)/i;
const ANY_VENDOR_HINT =
  /(?:posthog|phc_|\/i\/v0\/e|firebase|google-analytics|googletagmanager|google[_-]?analytics|gtag|react-ga|\/(?:mp|g)\/collect|ga4?[_-]|ga4?(?:id|measurement|tracking|api)|getanalytics|measurement_?id|mixpanel|mxpnl|amplitude|segment|analytics-node|analytics-swift|@next\/third-parties|pod\s+['"]analytics['"])/i;
const GA4_ID_LITERAL = /\bG-[A-Z0-9]{6,}\b/;
const MEASUREMENT_ID_WORD = /\b(?:measurementId|measurement_id|MEASUREMENT_ID)\b/g;

const FROM_SPECIFIER = /\b(?:import|export)\b[^;]{0,600}?\bfrom\s*["'`]([^"'`\r\n]+)["'`]/g;
const CALL_SPECIFIER =
  /(?:\b(?:import|require)\s*\(\s*["'`]([^"'`\r\n]+)["'`]\s*\)|\bimport\s+["'`]([^"'`\r\n]+)["'`])/g;
const PYTHON_IMPORT = /^\s*(?:from\s+([a-zA-Z0-9_.]+)\s+import\b|import\s+([a-zA-Z0-9_.]+))/gm;
const RUST_USE =
  /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:use\s+(?:::)?(posthog_rs|mixpanel|amplitude|segment)\b|extern\s+crate\s+(posthog_rs)\b)/gm;
const GO_IMPORT =
  /"((?:github\.com\/(?:posthog\/posthog-go|mixpanel\/mixpanel-go|amplitude\/analytics-go|segmentio\/analytics-go))(?:\/[^"\n]*)?)"/g;

export const DEFAULT_SKIPPED_DIRS = new Set([
  ".git",
  ".hg",
  ".svn",
  ".turbo",
  ".next",
  ".nuxt",
  ".wrangler",
  ".venv",
  "__pycache__",
  "node_modules",
  "test-results",
  "playwright-report",
]);

const ANCHORED_OUTPUT_DIRS = [
  /^(?:dist|build|vendor|coverage|target)$/,
  /^(?:packages|apps)\/[^/]+\/(?:dist|build|coverage|target)$/,
  /^crates\/[^/]+\/target$/,
];

const lineNumberAt = (text, index) => {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (text[i] === "\n") line += 1;
  }
  return line;
};

const emit = (findings, seen, file, line, rule, match) => {
  if (rule === undefined) return;
  const key = `${line}\0${rule.id}\0${match}`;
  if (seen.has(key)) return;
  seen.add(key);
  findings.push({
    file,
    line,
    vendor: rule.vendor,
    ruleId: rule.id,
    kind: rule.kind,
    match,
    message: `${rule.description}: ${match}`,
  });
};

const matchPatterns = (patterns, line, onHit) => {
  for (const [ruleId, pattern] of patterns) {
    pattern.lastIndex = 0;
    for (const m of line.matchAll(pattern)) {
      if (m[0] !== "") onHit(ruleId, m[0]);
    }
  }
};

const lineAllowsReadonlyPosthogHost = (line) =>
  !POSTHOG_INGEST_PATH_RE.test(line) && (READONLY_HOST_BINDING_RE.test(line) || READONLY_QUERY_PATH_RE.test(line));

const scanWholeTextImports = (stripped, ext, emitHit) => {
  for (const m of stripped.matchAll(FROM_SPECIFIER))
    emitHit(lineNumberAt(stripped, m.index), matchVendorPackageRule(m[1]), m[1]);
  for (const m of stripped.matchAll(CALL_SPECIFIER)) {
    const spec = m[1] ?? m[2];
    if (spec !== undefined) emitHit(lineNumberAt(stripped, m.index), matchVendorPackageRule(spec), spec);
  }
  if (ext === ".py") {
    for (const m of stripped.matchAll(PYTHON_IMPORT)) {
      const mod = (m[1] ?? m[2] ?? "").split(".")[0];
      if (mod !== "") emitHit(lineNumberAt(stripped, m.index), matchVendorPackageRule(mod), mod);
    }
  } else if (ext === ".rs") {
    for (const m of stripped.matchAll(RUST_USE)) {
      const crate = m[1] ?? m[2];
      if (crate !== undefined)
        emitHit(lineNumberAt(stripped, m.index), matchVendorPackageRule(crate.replaceAll("_", "-")), crate);
    }
  } else if (ext === ".go") {
    for (const m of stripped.matchAll(GO_IMPORT))
      emitHit(lineNumberAt(stripped, m.index), matchVendorPackageRule(m[1]), m[1]);
  } else if (ext === ".swift") {
    for (const m of stripped.matchAll(SWIFT_IMPORT_RE)) {
      const mod = m[1];
      const rule = mod === "Amplitude" ? ruleById("amplitude-sdk") : matchVendorPackageRule(mod);
      emitHit(lineNumberAt(stripped, m.index), rule, mod);
    }
  } else if (ext === ".kt" || ext === ".kts" || ext === ".java") {
    for (const m of stripped.matchAll(JVM_IMPORT_RE)) {
      const pkg = m[1];
      const rule = pkg.startsWith("com.google.firebase.analytics.")
        ? ruleById("firebase-ga-sdk")
        : matchGradleCoordinateRule(pkg);
      emitHit(lineNumberAt(stripped, m.index), rule, pkg);
    }
  } else if (ext === ".dart") {
    for (const m of stripped.matchAll(DART_IMPORT_RE))
      emitHit(lineNumberAt(stripped, m.index), matchVendorPackageRule(m[1]), m[1]);
  }
};

export const scanText = (filePath, content, options = {}) => {
  const category = classifyGuardFile(filePath, options);
  if (category === null || !ANY_VENDOR_HINT.test(content)) return [];
  const file = normalizeRelativePath(filePath);
  const ext = extname(basename(file)).toLowerCase();
  const manifest = detectManifestKind(file);
  const rawLines = content.split(/\r\n|\r|\n/);
  const stripped = stripCommentsForFile(file, content);
  const lines = stripped.split(/\r\n|\r|\n/);
  const mentionsAnyPosthog = /posthog/i.test(stripped);
  const mentionsFirebase = /firebase/i.test(stripped);
  const findings = [];
  const seen = new Set();
  const emitHit = (lineNum, rule, match) => emit(findings, seen, file, lineNum, rule, match);

  if (category === "code" || ext === ".html" || ext === ".htm") scanWholeTextImports(stripped, ext, emitHit);

  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineNum = idx + 1;
    const rawLine = rawLines[idx] ?? "";
    const line = lines[idx] ?? "";
    const allowReadonlyHost = lineAllowsReadonlyPosthogHost(line);
    const recordRule = (rule, match) => emitHit(lineNum, rule, match);
    const record = (ruleId, match) => recordRule(ruleById(ruleId), match);

    matchPatterns(KEY_PATTERNS, rawLine, record);
    matchPatterns(HOST_PATTERNS, line, (ruleId, match) => {
      if (ruleId === "posthog-host" && allowReadonlyHost && POSTHOG_READONLY_API_HOSTS.test(match)) {
        return;
      }
      record(ruleId, match);
    });
    for (const m of line.matchAll(POSTHOG_UNCONDITIONAL_ENDPOINT)) record("posthog-endpoint", m[0]);
    for (const m of line.matchAll(GA_ENDPOINT_PATTERN)) record("firebase-ga-endpoint", m[1] ?? m[0]);
    if (mentionsAnyPosthog) {
      for (const m of line.matchAll(POSTHOG_PAIRED_ENDPOINT)) record("posthog-endpoint", m[1] ?? m[0]);
    }
    if (category === "code" || ext === ".html" || ext === ".htm") matchPatterns(CODE_CALL_PATTERNS, line, record);
    if (manifest === "json") {
      scanJsonLine(line, recordRule);
    } else {
      if (manifest !== null) scanNonJsonManifestLine(manifest, line, recordRule);
      if (CONFIG_HINT.test(line)) {
        for (const m of line.matchAll(CONFIG_TOKEN)) recordRule(matchConfigNameRule(m[0]), m[0]);
      }
    }
    if (mentionsFirebase || GA4_ID_LITERAL.test(line)) {
      for (const m of line.matchAll(MEASUREMENT_ID_WORD)) record("firebase-ga-config", m[0]);
    }
  }
  return findings.toSorted((a, b) => a.line - b.line || a.ruleId.localeCompare(b.ruleId));
};

export const scanDirectory = async (rootDir, options = {}) => {
  const skippedFiles = new Set((options.skippedFiles ?? []).map(normalizeRelativePath));
  const skippedPrefixes = (options.skippedPrefixes ?? []).map(normalizeRelativePath);
  const findings = [];
  let scannedFiles = 0;

  const walk = async (absDir, relPrefix) => {
    const entries = await readdir(absDir, { withFileTypes: true });
    await Promise.all(
      entries.map(async (entry) => {
        const rel = relPrefix === "" ? entry.name : `${relPrefix}/${entry.name}`;
        const abs = join(absDir, entry.name);
        const lst = await lstat(abs);
        if (lst.isDirectory()) {
          if (DEFAULT_SKIPPED_DIRS.has(entry.name) || ANCHORED_OUTPUT_DIRS.some((re) => re.test(rel))) return;
          if (skippedPrefixes.some((p) => rel === p || rel.startsWith(`${p}/`))) return;
          await walk(abs, rel);
        } else if (lst.isFile()) {
          if (skippedFiles.has(rel) || classifyGuardFile(rel, options) === null) return;
          scannedFiles += 1;
          findings.push(...scanText(rel, await readFile(abs, "utf8"), options));
        }
      }),
    );
  };
  await walk(resolve(rootDir), "");
  return { scannedFiles, findings };
};

export const runGuardCli = async ({
  rootDir,
  allowlist = new Map(),
  skippedFiles = [],
  skippedPrefixes = [],
  label,
}) => {
  const { scannedFiles, findings } = await scanDirectory(rootDir, {
    skippedFiles,
    skippedPrefixes,
  });
  const unexpected = findings.filter((f) => !allowlist.has(f.file));
  if (unexpected.length > 0) {
    console.error(`[${label}] Found ${unexpected.length} prohibited direct-vendor analytics sink(s):`);
    for (const f of unexpected) console.error(`  - ${f.file}:${f.line} [${f.ruleId}] ${f.match}`);
    return 1;
  }
  console.log(`[${label}] OK (${scannedFiles} files scanned, ${allowlist.size} allowlisted, 0 unexpected findings).`);
  return 0;
};
