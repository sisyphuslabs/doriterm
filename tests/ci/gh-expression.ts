/**
 * Evaluates the subset of GitHub Actions expressions this repository's workflows use (`${{ ... }}`: context paths,
 * string, number and boolean literals, == != ! && || and parentheses, format(), toJSON(), fromJSON(), and the status functions), so a test
 * can ask what a concurrency group or an `if:` comes to for one event instead of pinning the expression's text.
 * Semantics follow GitHub's: == compares values of different types as numbers, && and || return an operand, and strings
 * compare without regard to case.
 */
export type Value = string | number | boolean | null | readonly Value[] | { readonly [key: string]: Value };

export interface Run {
  /** The contexts by name: github, inputs, steps, ... */
  readonly contexts: Readonly<Record<string, Value>>;
  /** The job's status so far, for success(), failure(), cancelled() and always(). */
  readonly status?: "success" | "failure" | "cancelled";
}

const TOKEN = /\s*(?:('(?:[^']|'')*')|(\d+(?:\.\d+)?)|(==|!=|&&|\|\||[!(),])|([A-Za-z_][\w.*-]*))/y;

function tokenize(source: string): string[] {
  const tokens: string[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < source.length) {
    const start = TOKEN.lastIndex;
    const match = TOKEN.exec(source);
    if (match === null) {
      if (source.slice(start).trim() === "") break;
      throw new Error(`cannot read the expression at: ${source.slice(start)}`);
    }
    tokens.push(match[0].trim());
  }
  return tokens;
}

const truthy = (value: Value): boolean => value !== false && value !== 0 && value !== "" && value !== null;

/**
 * A value as `==` sees it: null is 0, a boolean is 1 or 0, a string is `Number(value)` (so '' is 0), and an array or
 * object is NaN.
 */
const asNumber = (value: Value): number => {
  if (value === null) return 0;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "number") return value;
  if (typeof value === "string") return Number(value);
  return Number.NaN;
};

/**
 * GitHub's loose equality: equal types compare directly (strings without regard to case, arrays and objects only by
 * instance), while different types are both converted to a number, so NaN never equals anything.
 * https://docs.github.com/en/actions/reference/workflows-and-actions/expressions#operators
 */
const equal = (left: Value, right: Value): boolean => {
  if (typeof left === typeof right) {
    return typeof left === "string" && typeof right === "string"
      ? left.toLowerCase() === right.toLowerCase()
      : left === right;
  }
  return asNumber(left) === asNumber(right);
};

/**
 * The items `*` selected. A key after it maps over them (`labels.*.name`); a key on any other array is null, because
 * only `*` filters an array in GitHub's expressions.
 * https://docs.github.com/en/actions/reference/workflows-and-actions/expressions#object-filters
 */
class Selection extends Array<Value> {
  static select(items: readonly Value[]): Selection {
    const selection = new Selection();
    selection.push(...items);
    return selection;
  }
}

const isList = (value: Value): value is readonly Value[] => Array.isArray(value);

function children(value: Value): readonly Value[] {
  if (value === null || typeof value !== "object") return [];
  return isList(value) ? value : Object.values(value);
}

function member(value: Value, key: string): Value | undefined {
  if (value === null || typeof value !== "object") return undefined;
  if (isList(value)) return /^\d+$/.test(key) ? value[Number(key)] : undefined;
  return value[key];
}

// A wildcard expands one level. A subsequent key keeps explicit nulls but skips absent members.
function property(value: Value, key: string): Value {
  if (value instanceof Selection) {
    const selected = new Selection();
    for (const item of value) {
      if (key === "*") selected.push(...children(item));
      else {
        const found = member(item, key);
        if (found !== undefined) selected.push(found);
      }
    }
    return selected;
  }
  return key === "*" ? Selection.select(children(value)) : (member(value, key) ?? null);
}

function lookup(path: string, run: Run): Value {
  const [name = "", ...keys] = path.split(".");
  return keys.reduce<Value>((value, key) => property(value, key), run.contexts[name] ?? null);
}

/** The runner's EvaluationResult.ConvertToString representation for interpolated values. */
export function expressionText(value: Value): string {
  if (value === null) return "";
  if (typeof value !== "object") return String(value);
  return isList(value) ? "Array" : "Object";
}

function call(name: string, args: Value[], run: Run): Value {
  const status = run.status ?? "success";
  if (name === "format") {
    const [template = "", ...rest] = args.map(expressionText);
    return template.replace(/\{(\d+)\}/g, (_, index: string) => rest[Number(index)] ?? "");
  }
  if (name === "contains") {
    const [haystack = null, needle = null] = args;
    if (isList(haystack)) return haystack.some((item) => equal(item, needle));
    if (haystack !== null && typeof haystack === "object") return false;
    if (needle !== null && typeof needle === "object") return false;
    return expressionText(haystack).toLowerCase().includes(expressionText(needle).toLowerCase());
  }
  // GitHub's toJSON pretty-prints; the scalars this repository compares come out as null, true, false, a number or a
  // quoted string either way.
  if (name === "toJSON") return JSON.stringify(args[0] ?? null, null, 2);
  if (name === "fromJSON") return JSON.parse(expressionText(args[0] ?? null));
  if (name === "success") return status === "success";
  if (name === "failure") return status === "failure";
  if (name === "cancelled") return status === "cancelled";
  if (name === "always") return true;
  throw new Error(`no function ${name}()`);
}

/** The value of `expression`, with or without its `${{ }}`, for `run`. */
export function evaluate(expression: string, run: Run): Value {
  const tokens = tokenize(expression.trim().replace(/^\$\{\{([\s\S]*)\}\}$/, "$1"));
  let at = 0;
  const peek = (): string | undefined => tokens[at];
  const take = (expected?: string): string => {
    const token = tokens[at++];
    if (token === undefined || (expected !== undefined && token !== expected)) {
      throw new Error(`expected ${expected ?? "a token"} in ${expression}`);
    }
    return token;
  };
  const primary = (): Value => {
    const token = take();
    if (token === "(") {
      const value = or();
      take(")");
      return value;
    }
    if (token === "!") return !truthy(primary());
    if (token.startsWith("'")) return token.slice(1, -1).replaceAll("''", "'");
    if (/^\d/.test(token)) return Number(token);
    if (token === "true" || token === "false") return token === "true";
    if (token === "null") return null;
    if (peek() === "(") {
      take("(");
      const args: Value[] = [];
      while (peek() !== ")") {
        args.push(or());
        if (peek() === ",") take(",");
      }
      take(")");
      return call(token, args, run);
    }
    return lookup(token, run);
  };
  const comparison = (): Value => {
    const left = primary();
    const operator = peek();
    if (operator !== "==" && operator !== "!=") return left;
    take();
    const same = equal(left, primary());
    return operator === "==" ? same : !same;
  };
  const and = (): Value => {
    let value = comparison();
    while (peek() === "&&") {
      take();
      const right = comparison();
      value = truthy(value) ? right : value;
    }
    return value;
  };
  const or = (): Value => {
    let value = and();
    while (peek() === "||") {
      take();
      const right = and();
      value = truthy(value) ? value : right;
    }
    return value;
  };
  const value = or();
  if (at !== tokens.length) throw new Error(`unread tokens in ${expression}: ${tokens.slice(at).join(" ")}`);
  return value;
}
