/**
 * Token-level helpers for the C-style / JS / TS / JSX / Rust comment stripper.
 */

export const blankKeepingNewlines = (text) => text.replace(/[^\r\n]/g, " ");

export const REGEX_PREFIX_CHARS = new Set([
  "(",
  "[",
  "{",
  "}",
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

export const REGEX_PREFIX_KEYWORDS = new Set([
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

export const CONTROL_PAREN_KEYWORDS = new Set(["if", "while", "for", "with"]);
export const URL_SCHEME_PREFIX = /(?:https?|wss?):$/i;
export const RUST_CHAR_LITERAL =
  /^'(?:[^'\\\r\n]|\\(?:['"\\nrt0]|x[0-9a-fA-F]{2}|u\{[0-9a-fA-F_]{1,6}\}))'/;

export const scanRegexLiteral = (text, start) => {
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

export const scanRustRawString = (text, start) => {
  let i = start;
  if (text[i] === "b" || text[i] === "c") i += 1;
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
