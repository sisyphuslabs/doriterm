import type { Breadcrumb, ErrorEvent, Exception, StackFrame } from "@sentry/core";

export type SentrySurface = "desktop-main" | "desktop-renderer" | "web" | "mobile-ios" | "mobile-android" | "host";

const REDACTED = "[redacted]";

/**
 * Rewrites safe for any string, stack frames included: credentials and queries in URLs, tokens recognisable by their
 * shape or prefix, and home-directory user names. A frame keeps its file basename and function names.
 */
const LOCATION_RULES: readonly (readonly [RegExp, string])[] = [
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@"'<>]*@/gi, "$1"],
  [/\b([a-z][a-z0-9+.-]*:\/\/[^\s?#"'<>()]*)[?#][^\s"'<>()]*/gi, "$1"],
  [/\beyJ[\w-]+\.[\w-]+(?:\.[\w-]+)?/g, REDACTED],
  [/\b(?:gh[pousr]_|github_pat_|xox[abprs]-|sk-|pk_|rk_|AKIA)[\w-]{8,}/g, REDACTED],
  [/(\/Users\/|\/home\/)[^/\s'"]+/g, "$1~"],
  [/([A-Za-z]:\\(?:Users|Documents and Settings)\\)[^\\\s'"]+/gi, "$1~"],
];

/**
 * Rewrites for free text (messages, exception values, breadcrumbs) on top of LOCATION_RULES: commands, env and vault
 * values, ids (room, session, UUID, long hex or base64url), pairing codes and addresses. These would also match hashed
 * asset names and long identifiers, so they never touch stack frames.
 */
const TEXT_RULES: readonly (readonly [RegExp, string])[] = [
  [/Command failed:.*/gs, "Command failed: [command]"],
  ...LOCATION_RULES.slice(0, 2),
  [/\b(?:bearer|basic|token)\s+[\w.~+/=-]{8,}/gi, REDACTED],
  [/\b(?:authorization|cookie|set-cookie|x-[\w-]*(?:key|token))\s*[:=]\s*[^\n]*/gi, REDACTED],
  ...LOCATION_RULES.slice(2, 4),
  [/\b([A-Z][A-Z0-9_]{2,})=\S+/g, `$1=${REDACTED}`],
  [
    /\b(?:vault|secret|password|passphrase|api[_-]?key|private[_-]?key)\b(\s*(?:value)?\s*[:=]\s*)\S+(?:-\S+)*/gi,
    REDACTED,
  ],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, REDACTED],
  [/\b[0-9a-f]{16,}\b/gi, REDACTED],
  [/\b[A-Za-z0-9_-]{32,}\b/g, REDACTED],
  [/\b[0-9A-HJKMNP-TV-Z]{4}[ -]?[0-9A-HJKMNP-TV-Z]{4}\b/g, REDACTED],
  [/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, REDACTED],
  [/\[?\b(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}\b\]?/gi, REDACTED],
  [/\[?(?:\b[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)?::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*\b)?\]?/gi, REDACTED],
  ...LOCATION_RULES.slice(4),
];

/**
 * Terminal output is recognised by its control characters (C0 controls other than tab, line feed and carriage return,
 * ESC-led ANSI/CSI/OSC sequences, DEL, C1 CSI) and replaced whole: no part of a screen is worth the risk of sending the
 * rest of it. A Windows line ending alone is ordinary multi-line text.
 */
// eslint-disable-next-line no-control-regex -- terminal output is exactly what carries these characters
const TERMINAL_OUTPUT = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u009b]/;

const rewrite = (text: string, rules: readonly (readonly [RegExp, string])[]): string =>
  rules.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text);

/** Scrubs a frame's filename, path, module or function: locations and tokens only, identifiers kept. */
export function scrubFrameText(text: string): string {
  return rewrite(text, LOCATION_RULES);
}

export function scrubText(text: string): string {
  if (TERMINAL_OUTPUT.test(text)) return "[terminal output]";
  return rewrite(text, TEXT_RULES);
}

function scrubFrame(frame: StackFrame): StackFrame {
  const kept: StackFrame = {};
  if (frame.filename !== undefined) kept.filename = scrubFrameText(frame.filename);
  if (frame.abs_path !== undefined) kept.abs_path = scrubFrameText(frame.abs_path);
  if (frame.module !== undefined) kept.module = scrubFrameText(frame.module);
  if (frame.function !== undefined) kept.function = scrubFrameText(frame.function);
  if (frame.lineno !== undefined) kept.lineno = frame.lineno;
  if (frame.colno !== undefined) kept.colno = frame.colno;
  if (frame.in_app !== undefined) kept.in_app = frame.in_app;
  return kept;
}

function scrubException(exception: Exception): Exception {
  const kept: Exception = {};
  if (exception.type !== undefined) kept.type = scrubText(exception.type);
  if (exception.value !== undefined) kept.value = scrubText(exception.value);
  if (exception.mechanism !== undefined) {
    const { type, handled } = exception.mechanism;
    kept.mechanism = handled === undefined ? { type } : { type, handled };
  }
  const frames = exception.stacktrace?.frames;
  if (frames !== undefined) kept.stacktrace = { frames: frames.map(scrubFrame) };
  return kept;
}

/**
 * The event rebuilt from an allowlist: the error, its stack, the release, the operating system and the surface. Every
 * other field the SDK or an integration may have filled (user, request, extra, contexts, server name, breadcrumbs) is
 * left out, so a field added by a future SDK version cannot leak by default. The one user field is `crashId`, this
 * install's random id for crash reports, which lets Sentry count affected installs.
 */
export function scrubEvent(event: ErrorEvent, surface: SentrySurface, crashId?: string): ErrorEvent {
  const kept: ErrorEvent = { type: undefined, tags: { surface }, breadcrumbs: [] };
  if (crashId !== undefined) kept.user = { id: crashId };
  if (event.event_id !== undefined) kept.event_id = event.event_id;
  if (event.timestamp !== undefined) kept.timestamp = event.timestamp;
  if (event.level !== undefined) kept.level = event.level;
  if (event.platform !== undefined) kept.platform = event.platform;
  if (event.release !== undefined) kept.release = event.release;
  if (event.environment !== undefined) kept.environment = event.environment;
  if (event.sdk?.name !== undefined && event.sdk.version !== undefined) {
    // Sentry must not fill the user's address in from the request either.
    kept.sdk = { name: event.sdk.name, version: event.sdk.version, settings: { infer_ip: "never" } };
  }
  if (event.message !== undefined) kept.message = scrubText(event.message);
  if (event.fingerprint !== undefined) kept.fingerprint = event.fingerprint.map(scrubText);
  const os = event.contexts?.["os"];
  if (os !== undefined) {
    const name = typeof os["name"] === "string" ? os["name"] : undefined;
    const version = typeof os["version"] === "string" ? os["version"] : undefined;
    kept.contexts = { os: { ...(name === undefined ? {} : { name }), ...(version === undefined ? {} : { version }) } };
  }
  const images = (event.debug_meta?.images ?? []).flatMap((image) =>
    image.type === "sourcemap"
      ? [{ type: "sourcemap" as const, debug_id: image.debug_id, code_file: scrubFrameText(image.code_file) }]
      : [],
  );
  if (images.length > 0) kept.debug_meta = { images };
  const values = event.exception?.values;
  if (values !== undefined) kept.exception = { values: values.map(scrubException) };
  return kept;
}

const BLOCKED_BREADCRUMB = /^(?:console|ui\.|dom)/;

/** Console and DOM breadcrumbs are dropped; any other keeps its category, scrubbed message, level and time only. */
export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  if (breadcrumb.category === undefined || BLOCKED_BREADCRUMB.test(breadcrumb.category)) return null;
  const kept: Breadcrumb = { category: breadcrumb.category };
  if (breadcrumb.message !== undefined) kept.message = scrubText(breadcrumb.message);
  if (breadcrumb.level !== undefined) kept.level = breadcrumb.level;
  if (breadcrumb.timestamp !== undefined) kept.timestamp = breadcrumb.timestamp;
  return kept;
}
