export class JsonCanonicalizationError extends Error {
  readonly valueType: string;
  constructor(valueType: string) {
    super(`unsupported JSON value for JCS canonicalization: ${valueType}`);
    this.name = "JsonCanonicalizationError";
    this.valueType = valueType;
  }
}

const byKey = ([left]: readonly [string, unknown], [right]: readonly [string, unknown]): number =>
  left < right ? -1 : left > right ? 1 : 0;

/** bunshin's canonical JSON (packages/protocol/src/jcs.ts): keys sorted by code unit, no spaces. */
export const canonicalizeJson = (value: unknown): string => {
  if (value === null || typeof value !== "object") {
    const encoded: string | undefined = JSON.stringify(value);
    if (encoded === undefined) throw new JsonCanonicalizationError(typeof value);
    return encoded;
  }
  if (Array.isArray(value)) return `[${value.map((item) => canonicalizeJson(item)).join(",")}]`;
  const entries = Object.entries(value).toSorted(byKey);
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalizeJson(entry)}`).join(",")}}`;
};
