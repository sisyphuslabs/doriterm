export type Json = Record<string, unknown>;

export const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

export const num = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

export const nonEmpty = (value: unknown): string | undefined => {
  const text = str(value);
  return text === undefined || text === "" ? undefined : text;
};

export const isDisabled = (p: Readonly<Record<string, unknown>>): boolean =>
  p["disabled"] === true || nonEmpty(p["disabled"]) !== undefined;

export const object = (value: unknown): Json | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : undefined;

export const strings = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
