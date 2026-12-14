/**
 * HTML, `<script>`, and `#` comment strippers for the direct-vendor analytics sink guard.
 * Preserves `\n` 1-for-1 so reported line numbers stay exact.
 */
import { stripCStyleComments } from "./strip-c.mjs";
import { blankKeepingNewlines } from "./strip-tokens.mjs";

export { stripCStyleComments };

const HASH_QUOTE_PREFIX = new Set(["", "\n", "\r", " ", "\t", "=", ":", "(", "[", ",", "{", ";"]);

/** Strips HTML `<!-- ... -->` comments and C-style comments inside `<script>` tags. */
export const stripHtmlAndScriptComments = (text) => {
  const withoutHtml = text.replace(/<!--[\s\S]*?-->/g, blankKeepingNewlines);
  return withoutHtml.replace(
    /(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi,
    (_m, open, body, close) =>
      `${open}${stripCStyleComments(body, { supportsRegex: true })}${close}`,
  );
};

/** Strips `# ...` comments only at line start or after whitespace, never mid-URL `#`. */
export const stripHashComments = (text, isPython = false) => {
  let out = "";
  let i = 0;
  let quote = "";
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1] ?? "";
    if (quote !== "") {
      if (ch === "\\" && i + 1 < text.length) {
        out += ch + next;
        i += 2;
        continue;
      }
      out += ch;
      if (ch === "\n" || ch === quote) quote = "";
      i += 1;
      continue;
    }
    const prev = i === 0 ? "\n" : text[i - 1];
    if (
      (ch === '"' || ch === "'") &&
      (HASH_QUOTE_PREFIX.has(prev) || (isPython && /[rRfFbBuU]/.test(prev)))
    ) {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "#" && (prev === "\n" || prev === "\r" || prev === " " || prev === "\t")) {
      const nl = text.indexOf("\n", i + 1);
      const end = nl === -1 ? text.length : nl;
      out += " ".repeat(end - i);
      i = end;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
};
