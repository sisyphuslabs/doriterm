export type Raw = Readonly<Record<string, unknown>>;

export const isRaw = (value: unknown): value is Raw =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const rawOf = (value: unknown): Raw => (isRaw(value) ? value : {});

export const text = (raw: Raw, key: string): string | undefined => {
  const value = raw[key];
  return typeof value === "string" ? value : undefined;
};

export const count = (raw: Raw, key: string): number | undefined => {
  const value = raw[key];
  return typeof value === "number" ? value : undefined;
};

export const flag = (raw: Raw, key: string): boolean => raw[key] === true;

export const list = (raw: Raw, key: string): readonly unknown[] => {
  const value: unknown = raw[key];
  return Array.isArray(value) ? value : [];
};

export const compact = (params: Raw): Raw =>
  Object.fromEntries(Object.entries(params).filter(([, value]) => value !== undefined));

export const parseJson = (line: string): unknown => {
  try {
    return JSON.parse(line);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
};

export const toBase64 = (content: string | Uint8Array): string =>
  Buffer.from(content).toString("base64");

export const fromBase64 = (encoded: string): string =>
  Buffer.from(encoded, "base64").toString("utf8");

// Key order does not make two documents different.
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (!isRaw(value)) return JSON.stringify(value) ?? "undefined";
  const keys = Object.keys(value).toSorted();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
};

/** Whether two JSON values are the same document, whatever order their keys are in. */
export const sameJson = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b);
