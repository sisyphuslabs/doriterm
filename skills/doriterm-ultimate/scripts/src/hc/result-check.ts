import openrpc from "../../schema/hc.openrpc.json" with { type: "json" };
import { isRaw, list, rawOf, text, type Raw } from "../json.ts";
import type { HC_METHODS, HcMethods } from "./__generated__/api.ts";

const document: unknown = openrpc;
const LOCAL_REF = "#/components/schemas/";
const components = rawOf(rawOf(rawOf(document)["components"])["schemas"]);
const results = new Map(
  list(rawOf(document), "methods")
    .filter(isRaw)
    .flatMap((method): [string, unknown][] => {
      const name = text(method, "name");
      return name === undefined ? [] : [[name, rawOf(method["result"])["schema"]]];
    }),
);

const kindOf = (value: unknown): string =>
  value === null ? "null" : Array.isArray(value) ? "array" : typeof value;

const fitsType = (type: string, value: unknown): boolean => {
  if (type === "integer") return Number.isInteger(value);
  if (type === "object") return isRaw(value);
  return kindOf(value) === type;
};

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const typeNames = (schema: Raw): readonly string[] | undefined => {
  const type = schema["type"];
  if (typeof type === "string") return [type];
  return Array.isArray(type) ? type.filter((each) => typeof each === "string") : undefined;
};

const objectMismatch = (schema: Raw, value: Raw, at: string): string | undefined => {
  const properties = rawOf(schema["properties"]);
  for (const key of list(schema, "required")) {
    if (typeof key === "string" && value[key] === undefined) return `${at}.${key} is missing`;
  }
  const extra = schema["additionalProperties"];
  for (const [key, field] of Object.entries(value)) {
    const sub = key in properties ? properties[key] : isRaw(extra) ? extra : undefined;
    const found = mismatch(sub, field, `${at}.${key}`);
    if (found !== undefined) return found;
  }
  return undefined;
};

const choiceMismatch = (schema: Raw, value: unknown, at: string): string | undefined => {
  const anyOf = schema["anyOf"];
  if (Array.isArray(anyOf) && anyOf.every((each) => mismatch(each, value, at) !== undefined)) {
    return `${at} matches none of its ${anyOf.length} shapes`;
  }
  const oneOf = schema["oneOf"];
  if (Array.isArray(oneOf)) {
    const fits = oneOf.filter((each) => mismatch(each, value, at) === undefined).length;
    if (fits !== 1) return `${at} matches ${fits} of its shapes, not exactly one`;
  }
  return undefined;
};

/**
 * The first place `value` differs from a JSON Schema in hc's OpenRPC document, or undefined
 * when it fits. Fields the schema does not name are accepted. A reference outside the document
 * is not checked.
 */
export const mismatch = (schema: unknown, value: unknown, at = "result"): string | undefined => {
  if (!isRaw(schema)) return undefined;
  const ref = text(schema, "$ref");
  if (ref !== undefined && ref.startsWith(LOCAL_REF)) {
    const target = components[ref.slice(LOCAL_REF.length)];
    if (target === undefined) return `${at} refers to ${ref}, which the schema lacks`;
    const found = mismatch(target, value, at);
    if (found !== undefined) return found;
  }
  const types = typeNames(schema);
  if (types !== undefined && !types.some((type) => fitsType(type, value))) {
    return `${at} should be ${types.join(" or ")}, got ${kindOf(value)}`;
  }
  if ("const" in schema && !same(schema["const"], value)) {
    return `${at} should be ${JSON.stringify(schema["const"])}`;
  }
  const choices = schema["enum"];
  if (Array.isArray(choices) && !choices.some((choice) => same(choice, value))) {
    return `${at} is ${JSON.stringify(value)}, not one of ${JSON.stringify(choices)}`;
  }
  const choice = choiceMismatch(schema, value, at);
  if (choice !== undefined) return choice;
  if (isRaw(value)) return objectMismatch(schema, value, at);
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      const found = mismatch(schema["items"], item, `${at}[${index}]`);
      if (found !== undefined) return found;
    }
  }
  return undefined;
};

/** Where a reply differs from the result schema of `method`, or undefined when it fits. */
export const resultMismatch = (method: string, reply: unknown): string | undefined =>
  mismatch(results.get(method), reply);

export const isResultOf = <M extends (typeof HC_METHODS)[number]>(
  method: M,
  reply: unknown,
): reply is HcMethods[M]["result"] => resultMismatch(method, reply) === undefined;
