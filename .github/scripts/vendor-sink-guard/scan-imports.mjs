/**
 * Whole-file multi-language SDK import scanner for the direct-vendor analytics sink guard.
 */
import { DART_IMPORT_RE, JVM_IMPORT_RE, SWIFT_IMPORT_RE } from "./patterns.mjs";
import { matchGradleCoordinateRule, matchVendorPackageRule, ruleById } from "./rules.mjs";

const FROM_SPECIFIER = /\b(?:import|export)\b[^;]{0,600}?\bfrom\s*["'`]([^"'`\r\n]+)["'`]/g;
const CALL_SPECIFIER =
  /(?:\b(?:import|require)\s*\(\s*["'`]([^"'`\r\n]+)["'`]\s*\)|\bimport\s+["'`]([^"'`\r\n]+)["'`])/g;
const PYTHON_IMPORT = /^\s*(?:from\s+([a-zA-Z0-9_.]+)\s+import\b|import\s+([a-zA-Z0-9_.]+))/gm;
const RUST_USE =
  /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:use\s+(?:::)?(posthog_rs|mixpanel|amplitude|segment)\b|extern\s+crate\s+(posthog_rs)\b)/gm;
const GO_IMPORT =
  /"((?:github\.com\/(?:posthog\/posthog-go|mixpanel\/mixpanel-go|amplitude\/analytics-go|segmentio\/analytics-go))(?:\/[^"\n]*)?)"/g;

const lineNumberAt = (text, index) => {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (text[i] === "\n") line += 1;
  }
  return line;
};

export const scanWholeTextImports = (stripped, ext, emitHit) => {
  for (const m of stripped.matchAll(FROM_SPECIFIER)) {
    emitHit(lineNumberAt(stripped, m.index), matchVendorPackageRule(m[1]), m[1]);
  }
  for (const m of stripped.matchAll(CALL_SPECIFIER)) {
    const spec = m[1] ?? m[2];
    if (spec !== undefined) {
      emitHit(lineNumberAt(stripped, m.index), matchVendorPackageRule(spec), spec);
    }
  }
  if (ext === ".py") {
    for (const m of stripped.matchAll(PYTHON_IMPORT)) {
      const mod = (m[1] ?? m[2] ?? "").split(".")[0];
      if (mod !== "") emitHit(lineNumberAt(stripped, m.index), matchVendorPackageRule(mod), mod);
    }
  } else if (ext === ".rs") {
    for (const m of stripped.matchAll(RUST_USE)) {
      const crate = m[1] ?? m[2];
      if (crate !== undefined) {
        const pkg = crate.replaceAll("_", "-");
        emitHit(lineNumberAt(stripped, m.index), matchVendorPackageRule(pkg), crate);
      }
    }
  } else if (ext === ".go") {
    for (const m of stripped.matchAll(GO_IMPORT)) {
      emitHit(lineNumberAt(stripped, m.index), matchVendorPackageRule(m[1]), m[1]);
    }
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
    for (const m of stripped.matchAll(DART_IMPORT_RE)) {
      emitHit(lineNumberAt(stripped, m.index), matchVendorPackageRule(m[1]), m[1]);
    }
  }
};
