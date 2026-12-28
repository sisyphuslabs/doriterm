// What a flag's text means under its schema: the kinds it takes, the label `--help` shows, and the
// value it becomes.
import { problems, resolve, type JsonSchema } from "./schema.ts";
import { SurfaceError } from "./surface.ts";

export const isObject = (
  value: unknown,
): value is { readonly [key: string]: unknown } =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const kindOf = (schema: JsonSchema): string => {
  const kind = schema["type"];
  if (typeof kind === "string") return kind;
  if (Array.isArray(kind))
    return kind.find((each) => each !== "null") ?? "json";
  return Array.isArray(schema["enum"]) ? "string" : "json";
};

/** The schemas a union or a `$ref` stands for; undefined for a schema that is neither. */
const branchesOf = (
  schema: JsonSchema,
  root: JsonSchema,
): readonly JsonSchema[] | undefined => {
  const here = resolve(schema, root);
  const union = [here["anyOf"], here["oneOf"]]
    .flatMap((each) => (Array.isArray(each) ? each : []))
    .filter(isObject);
  if (union.length > 0)
    return union.flatMap((each) => branchesOf(each, root) ?? [each]);
  return here === schema ? undefined : [here];
};

const takesText = (schema: JsonSchema): boolean =>
  typeof schema["const"] === "string" || kindOf(schema) === "string";

export const typeLabel = (schema: JsonSchema, root: JsonSchema): string => {
  const branches = branchesOf(schema, root);
  if (branches !== undefined) {
    const labels = branches
      .filter((each) => kindOf(each) !== "null")
      .map((each) =>
        kindOf(each) === "array" ? "json" : typeLabel(each, root),
      );
    return [...new Set(labels)].join("|");
  }
  if (Array.isArray(schema["enum"]))
    return schema["enum"].map(String).join("|");
  if ("const" in schema) return String(schema["const"]);
  const kind = kindOf(schema);
  if (kind === "array")
    return `${typeLabel(isObject(schema["items"]) ? schema["items"] : {}, root)}...`;
  return kind === "object" ? "json" : kind;
};

const jsonOf = (text: string): { readonly value: unknown } | undefined => {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return undefined;
  }
};

export const parseJson = (text: string, what: string): unknown => {
  const json = jsonOf(text);
  if (json !== undefined) return json.value;
  throw new SurfaceError(
    "usage",
    `${what} is not valid JSON (${text.length} characters given)`,
    "check the quoting; --help lists the flags that read a file instead",
  );
};

export const valueOf = (
  schema: JsonSchema,
  raw: string,
  flag: string,
  root: JsonSchema,
): unknown => {
  const kind = kindOf(schema);
  if (kind === "string") return raw;
  if (kind === "boolean") {
    if (raw === "true" || raw === "false") return raw === "true";
    throw new SurfaceError(
      "usage",
      `--${flag} takes true or false, not ${raw}`,
    );
  }
  if (kind === "number" || kind === "integer") {
    const value = Number(raw);
    if (raw.trim() === "" || !Number.isFinite(value)) {
      throw new SurfaceError("usage", `--${flag} takes a number, not ${raw}`);
    }
    return value;
  }
  if (branchesOf(schema, root)?.some(takesText) !== true)
    return parseJson(raw, `--${flag}`);
  const conforms = (value: unknown) =>
    problems(schema, value, root).length === 0;
  // JSON first: where text and a list both conform, '["a","b"]' is the list.
  const json = jsonOf(raw);
  if (json !== undefined && conforms(json.value)) return json.value;
  if (conforms(raw)) return raw;
  throw new SurfaceError(
    "usage",
    `--${flag} takes ${typeLabel(schema, root)}, not ${raw}`,
  );
};
