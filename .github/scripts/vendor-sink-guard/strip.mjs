/**
 * Comment strippers for the direct-vendor analytics sink guard.
 * Preserves `\n` 1-for-1 so reported line numbers stay exact.
 */

const blankKeepingNewlines = (text) => text.replace(/[^\r\n]/g, " ");

const REGEX_PREFIX_CHARS = new Set([
  "(",
  "[",
  "{",
  ",",
  ";",
  ":",
  "=",
  "!",
  "?",
  "&",
  "|",
  "^",
  "~",
  "+",
  "-",
  "*",
  "%",
  "<",
  ">",
]);

const REGEX_PREFIX_KEYWORDS = new Set([
  "return",
  "throw",
  "case",
  "delete",
  "void",
  "typeof",
  "yield",
  "await",
  "in",
  "of",
  "instanceof",
  "new",
  "do",
  "else",
]);

const HASH_QUOTE_PREFIX = new Set(["", "\n", "\r", " ", "\t", "=", ":", "(", "[", ",", "{", ";"]);
const RUST_CHAR_LITERAL = /^'(?:[^'\\\r\n]|\\(?:['"\\nrt0]|x[0-9a-fA-F]{2}|u\{[0-9a-fA-F_]{1,6}\}))'/;

const scanRegexLiteral = (text, start) => {
  let i = start + 1;
  let inClass = false;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\n" || ch === "\r") return -1;
    if (ch === "\\" && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (ch === "[") inClass = true;
    else if (ch === "]" && inClass) inClass = false;
    else if (ch === "/" && !inClass) {
      let end = i + 1;
      while (end < text.length && /[a-z]/i.test(text[end])) end += 1;
      return end;
    }
    i += 1;
  }
  return -1;
};

const scanRustRawString = (text, start) => {
  let i = start;
  const ch = text[i];
  if (ch === "b" || ch === "c") i += 1;
  if (text[i] !== "r") return -1;
  i += 1;
  let hashes = 0;
  while (text[i] === "#") {
    hashes += 1;
    i += 1;
  }
  if (text[i] !== '"') return -1;
  const close = `"${"#".repeat(hashes)}`;
  const end = text.indexOf(close, i + 1);
  return end === -1 ? text.length : end + close.length;
};

/**
 * Strips `//` and `/* ... *\/` comments outside quotes, template literals, regex literals,
 * and Rust raw strings. Resets single/double quotes on unescaped newlines.
 */
export const stripCStyleComments = (text, options = {}) => {
  const supportsRegex = options.supportsRegex ?? true;
  const isRust = options.isRust === true;
  let out = "";
  let i = 0;
  let quote = "";
  let inTemplate = false;
  const templateBraceDepths = [];
  let regexAllowed = true;

  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1] ?? "";

    if (inTemplate) {
      if (ch === "\\" && i + 1 < text.length) {
        out += ch + next;
        i += 2;
        continue;
      }
      if (ch === "$" && next === "{") {
        templateBraceDepths.push(0);
        inTemplate = false;
        regexAllowed = true;
        out += "${";
        i += 2;
        continue;
      }
      out += ch;
      if (ch === "`") {
        inTemplate = false;
        regexAllowed = false;
      }
      i += 1;
      continue;
    }

    if (quote !== "") {
      if (ch === "\\" && i + 1 < text.length) {
        out += ch + next;
        i += 2;
        continue;
      }
      out += ch;
      if (ch === "\n") {
        quote = "";
        regexAllowed = true;
      } else if (ch === quote) {
        quote = "";
        regexAllowed = false;
      }
      i += 1;
      continue;
    }

    if (ch === "/" && next === "/") {
      const nl = text.indexOf("\n", i + 2);
      const end = nl === -1 ? text.length : nl;
      out += " ".repeat(end - i);
      i = end;
      continue;
    }

    if (ch === "/" && next === "*") {
      const close = text.indexOf("*/", i + 2);
      const end = close === -1 ? text.length : close + 2;
      out += blankKeepingNewlines(text.slice(i, end));
      i = end;
      continue;
    }

    if (supportsRegex && regexAllowed && ch === "/") {
      const end = scanRegexLiteral(text, i);
      if (end !== -1) {
        out += text.slice(i, end);
        i = end;
        regexAllowed = false;
        continue;
      }
    }

    if (ch === "`" && supportsRegex) {
      inTemplate = true;
      out += ch;
      i += 1;
      continue;
    }

    if (isRust && (ch === "r" || ch === "b" || ch === "c")) {
      const rawEnd = scanRustRawString(text, i);
      if (rawEnd !== -1) {
        out += text.slice(i, rawEnd);
        i = rawEnd;
        regexAllowed = false;
        continue;
      }
    }

    if (ch === "'") {
      if (isRust) {
        const rustChar = RUST_CHAR_LITERAL.exec(text.slice(i));
        if (rustChar !== null) {
          out += rustChar[0];
          i += rustChar[0].length;
          regexAllowed = false;
          continue;
        }
        out += ch;
        i += 1;
        continue;
      }
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '"' || ch === "`") {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === "{" && templateBraceDepths.length > 0) {
      templateBraceDepths[templateBraceDepths.length - 1] += 1;
      regexAllowed = true;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === "}" && templateBraceDepths.length > 0) {
      const top = templateBraceDepths[templateBraceDepths.length - 1];
      if (top === 0) {
        templateBraceDepths.pop();
        inTemplate = true;
      } else {
        templateBraceDepths[templateBraceDepths.length - 1] = top - 1;
      }
      out += ch;
      i += 1;
      continue;
    }

    if (/[A-Za-z_$]/.test(ch)) {
      let end = i + 1;
      while (end < text.length && /[A-Za-z0-9_$]/.test(text[end])) end += 1;
      const word = text.slice(i, end);
      out += word;
      regexAllowed = REGEX_PREFIX_KEYWORDS.has(word);
      i = end;
      continue;
    }

    if (REGEX_PREFIX_CHARS.has(ch)) regexAllowed = true;
    else if (!/\s/.test(ch)) regexAllowed = false;
    out += ch;
    i += 1;
  }
  return out;
};

/** Strips HTML `<!-- ... -->` comments and C-style comments inside `<script>` tags. */
export const stripHtmlAndScriptComments = (text) => {
  const withoutHtml = text.replace(/<!--[\s\S]*?-->/g, blankKeepingNewlines);
  return withoutHtml.replace(
    /(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi,
    (_m, open, body, close) => `${open}${stripCStyleComments(body, { supportsRegex: true })}${close}`,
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
    if ((ch === '"' || ch === "'") && (HASH_QUOTE_PREFIX.has(prev) || (isPython && /[rRfFbBuU]/.test(prev)))) {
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
