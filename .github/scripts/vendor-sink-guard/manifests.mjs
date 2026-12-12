/**
 * File classification and dependency manifest scanners for the vendor-sink guard.
 */
import { basename, extname, posix } from "node:path";
import { PODFILE_POD_RE } from "./patterns.mjs";
import {
  matchConfigNameRule,
  matchDependencyAliasRule,
  matchGradleCoordinateRule,
  matchVendorPackageRule,
  ruleById,
} from "./rules.mjs";
import { stripCStyleComments, stripHashComments, stripHtmlAndScriptComments } from "./strip.mjs";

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
  ".py",
  ".rs",
  ".go",
  ".swift",
  ".kt",
  ".kts",
  ".java",
  ".dart",
  ".sh",
  ".bash",
  ".zsh",
  ".ps1",
]);

const CONFIG_EXTS = new Set([
  ".html",
  ".htm",
  ".css",
  ".plist",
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

const JS_REGEX_EXTS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".mdx",
]);
const JSX_EXTS = new Set([".tsx", ".jsx", ".mdx"]);
const HTML_LIKE_EXTS = new Set([".html", ".htm", ".vue", ".svelte", ".astro", ".plist"]);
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
]);

const ENV_OR_DOCKER_NAME =
  /^(?:\.env(?:[.-][\w.-]+)?|\.dev\.vars(?:[.-][\w.-]+)?|(?:[\w.-]+[.-])?(?:dockerfile|containerfile)(?:[.-][\w.-]+)?)$/i;
const REQUIREMENTS_BASE = /^requirements(?:-[\w.-]+)?\.txt$/i;
const REQUIREMENTS_DIR = /(?:^|\/)requirements\/[^/]+\.txt$/i;
const GRADLE_BASE = /^(?:build|settings)\.gradle(?:\.kts)?$/i;

export const normalizeRelativePath = (filePath) => {
  if (filePath === "") return "";
  const normalized = posix.normalize(filePath.replaceAll("\\", "/")).replace(/^(?:\.\/)+/, "");
  return normalized === "." ? "" : normalized;
};

export const detectManifestKind = (filePath) => {
  const norm = normalizeRelativePath(filePath);
  const base = basename(norm);
  const lower = base.toLowerCase();
  const ext = extname(lower);
  if (ext === ".json" || ext === ".jsonc") return "json";
  if (ext === ".toml") return "toml";
  if (REQUIREMENTS_BASE.test(base) || REQUIREMENTS_DIR.test(norm)) return "requirements";
  if (lower === "go.mod") return "gomod";
  if (GRADLE_BASE.test(base)) return "gradle";
  if (lower === "pubspec.yaml" || lower === "pubspec.yml") return "pubspec";
  if (lower === "pnpm-workspace.yaml" || lower === "pnpm-workspace.yml") return "pnpm-workspace";
  if (lower === "podfile") return "podfile";
  if (lower === "package.swift") return "swiftpm";
  return null;
};

export const classifyGuardFile = (filePath, options = {}) => {
  const norm = normalizeRelativePath(filePath);
  const base = basename(norm);
  const lower = base.toLowerCase();
  const ext = extname(lower);
  if (lower === "_headers") return "config";
  if (detectManifestKind(norm) !== null) return "config";
  if (ENV_OR_DOCKER_NAME.test(base)) return "config";
  if (CODE_EXTS.has(ext)) return "code";
  if (CONFIG_EXTS.has(ext)) return "config";
  if (options.includeMarkdown === true && (ext === ".md" || ext === ".markdown")) return "config";
  return null;
};

export const stripCommentsForFile = (filePath, content) => {
  const norm = normalizeRelativePath(filePath);
  const base = basename(norm).toLowerCase();
  const ext = extname(base);
  if (HTML_LIKE_EXTS.has(ext)) return stripHtmlAndScriptComments(content);
  if (
    HASH_COMMENT_EXTS.has(ext) ||
    base === "_headers" ||
    base === "podfile" ||
    ENV_OR_DOCKER_NAME.test(base) ||
    REQUIREMENTS_BASE.test(base) ||
    REQUIREMENTS_DIR.test(norm)
  ) {
    return stripHashComments(content, ext === ".py");
  }
  if (ext === ".rs") return stripCStyleComments(content, { supportsRegex: false, isRust: true });
  if (JS_REGEX_EXTS.has(ext)) {
    return stripCStyleComments(content, { supportsRegex: true, isJsx: JSX_EXTS.has(ext) });
  }
  if (
    CODE_EXTS.has(ext) ||
    ext === ".css" ||
    ext === ".jsonc" ||
    ext === ".tf" ||
    GRADLE_BASE.test(base)
  ) {
    return stripCStyleComments(content, { supportsRegex: false });
  }
  return content;
};

export const scanJsonLine = (line, recordRule) => {
  for (const m of line.matchAll(/"([^"\n]{1,200})"\s*:/g)) {
    recordRule(matchVendorPackageRule(m[1]), m[1]);
    recordRule(matchConfigNameRule(m[1]), m[1]);
  }
  for (const m of line.matchAll(/"[^"\n]{1,200}"\s*:\s*"([^"\n]{1,300})"/g)) {
    recordRule(matchDependencyAliasRule(m[1]), m[1]);
  }
  for (const m of line.matchAll(/"([A-Z][A-Z0-9_]{4,120})"/g)) {
    recordRule(matchConfigNameRule(m[1]), m[1]);
  }
};

const TOML_DEP_LINE = /^\s*([A-Za-z0-9._-]+)\s*=/;
const TOML_SECTION_DEP = /^\s*\[(?:[\w.'-]+\.)*(?:dev-|build-)?dependencies\.([A-Za-z0-9._-]+)\]/;
const TOML_GIT_VALUE = /\bgit\s*=\s*["']([^"'\n]+)["']/g;
const TOML_QUOTED_DEP =
  /["']([A-Za-z0-9._-]+)(?:\[[^\]]+\])?(?:\s*(?:==|>=|<=|~=|!=|>|<|@)[^"'\n]*)?["']/g;
const REQUIREMENTS_DEP = /^\s*([A-Za-z0-9._-]+)(?:\[[^\]]+\])?(?:\s*(?:==|>=|<=|~=|!=|>|<|@)|\s*$)/;
const GO_MOD_DEP = /^\s*(?:require\s+)?([a-z0-9.-]+\/[a-z0-9._/-]+)\s+v[0-9]/i;
const QUOTED_STR = /["']([^"'\n]{3,240})["']/g;
const YAML_ENTRY = /^\s*["']?([@A-Za-z0-9._/-]+)["']?\s*:\s*(.*)$/;

export const scanNonJsonManifestLine = (manifest, line, recordRule) => {
  if (manifest === "toml") {
    const keyMatch = TOML_DEP_LINE.exec(line);
    if (keyMatch !== null) recordRule(matchVendorPackageRule(keyMatch[1]), keyMatch[1]);
    const secMatch = TOML_SECTION_DEP.exec(line);
    if (secMatch !== null) recordRule(matchVendorPackageRule(secMatch[1]), secMatch[1]);
    for (const m of line.matchAll(TOML_GIT_VALUE)) recordRule(matchDependencyAliasRule(m[1]), m[1]);
    for (const m of line.matchAll(TOML_QUOTED_DEP)) recordRule(matchVendorPackageRule(m[1]), m[1]);
    return;
  }
  if (manifest === "requirements") {
    const pkg = REQUIREMENTS_DEP.exec(line)?.[1];
    if (pkg !== undefined) recordRule(matchVendorPackageRule(pkg), pkg);
    return;
  }
  if (manifest === "gomod") {
    const mod = GO_MOD_DEP.exec(line)?.[1];
    if (mod !== undefined) recordRule(matchVendorPackageRule(mod), mod);
    return;
  }
  if (manifest === "gradle") {
    for (const m of line.matchAll(QUOTED_STR)) recordRule(matchGradleCoordinateRule(m[1]), m[1]);
    return;
  }
  if (manifest === "swiftpm") {
    for (const m of line.matchAll(QUOTED_STR)) recordRule(matchDependencyAliasRule(m[1]), m[1]);
    return;
  }
  if (manifest === "pubspec" || manifest === "pnpm-workspace") {
    const m = YAML_ENTRY.exec(line);
    if (m !== null) {
      recordRule(matchVendorPackageRule(m[1]), m[1]);
      const val = m[2].trim().replace(/^["']|["']$/g, "");
      if (val !== "") recordRule(matchDependencyAliasRule(val), val);
    }
    return;
  }
  if (manifest === "podfile") {
    const pod = PODFILE_POD_RE.exec(line)?.[1];
    if (pod !== undefined) {
      if (pod === "Analytics") recordRule(ruleById("segment-sdk"), pod);
      else recordRule(matchVendorPackageRule(pod), pod);
    }
  }
};
