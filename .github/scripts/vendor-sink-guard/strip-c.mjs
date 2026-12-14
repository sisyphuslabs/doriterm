/**
 * C-style / JS / TS / JSX / Rust comment stripper preserving `\n` 1-for-1.
 */
import {
  blankKeepingNewlines,
  CONTROL_PAREN_KEYWORDS,
  REGEX_PREFIX_CHARS,
  REGEX_PREFIX_KEYWORDS,
  RUST_CHAR_LITERAL,
  scanRegexLiteral,
  scanRustRawString,
  URL_SCHEME_PREFIX,
} from "./strip-tokens.mjs";

/**
 * Strips `//` and `/* ... *\/` comments outside quotes, template literals, regex literals,
 * JSX URL schemes (`http://` / `https://`), and Rust raw strings / char literals.
 */
export const stripCStyleComments = (text, options = {}) => {
  const supportsRegex = options.supportsRegex ?? true;
  const isRust = options.isRust === true;
  const isJsx = options.isJsx === true;
  let out = "";
  let i = 0;
  let quote = "";
  let inTemplate = false;
  const templateBraceDepths = [];
  const parenIsControl = [];
  let prevWord = "";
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
        prevWord = "";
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
      if (isJsx && URL_SCHEME_PREFIX.test(text.slice(Math.max(0, i - 6), i))) {
        out += "//";
        i += 2;
        regexAllowed = false;
        prevWord = "";
        continue;
      }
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
        prevWord = "";
        continue;
      }
    }

    if (ch === "`" && supportsRegex) {
      inTemplate = true;
      prevWord = "";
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
        prevWord = "";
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
          prevWord = "";
          continue;
        }
        out += ch;
        i += 1;
        continue;
      }
      quote = ch;
      prevWord = "";
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '"' || ch === "`") {
      quote = ch;
      prevWord = "";
      out += ch;
      i += 1;
      continue;
    }

    if (ch === "{" && templateBraceDepths.length > 0) {
      templateBraceDepths[templateBraceDepths.length - 1] += 1;
      regexAllowed = true;
      prevWord = "";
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
      prevWord = "";
      out += ch;
      i += 1;
      continue;
    }

    if (/[A-Za-z_$]/.test(ch)) {
      let end = i + 1;
      while (end < text.length && /[A-Za-z0-9_$]/.test(text[end])) end += 1;
      const word = text.slice(i, end);
      out += word;
      prevWord = word;
      regexAllowed = REGEX_PREFIX_KEYWORDS.has(word);
      i = end;
      continue;
    }

    if (ch === "(") {
      parenIsControl.push(CONTROL_PAREN_KEYWORDS.has(prevWord));
      prevWord = "";
      regexAllowed = true;
    } else if (ch === ")") {
      regexAllowed = parenIsControl.pop() === true;
      prevWord = "";
    } else if (REGEX_PREFIX_CHARS.has(ch)) {
      regexAllowed = true;
      prevWord = "";
    } else if (!/\s/.test(ch)) {
      regexAllowed = false;
      prevWord = "";
    }
    out += ch;
    i += 1;
  }
  return out;
};
