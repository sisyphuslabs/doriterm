import { join } from "node:path";

/** A vector file under vectors/, parsed as unknown: every read below checks its shape, so a missing vector throws. */
export const loadVectorFile = (name: string): Promise<unknown> =>
  Bun.file(join(import.meta.dir, "..", "..", "vectors", name)).json();

/** The value at `path`; throws when any step is missing, so a vector can never pass silently. */
export function at(value: unknown, ...path: readonly string[]): unknown {
  let current = value;
  for (const key of path) {
    if (typeof current !== "object" || current === null || !(key in current))
      throw new Error(`vector ${path.join(".")}`);
    current = Object.entries(current).find(([name]) => name === key)?.[1];
  }
  return current;
}

export function text(value: unknown, ...path: readonly string[]): string {
  const found = at(value, ...path);
  if (typeof found !== "string") throw new Error(`vector ${path.join(".")} is not a string`);
  return found;
}

export function list(value: unknown, ...path: readonly string[]): readonly unknown[] {
  const found = at(value, ...path);
  if (!Array.isArray(found) || found.length === 0) throw new Error(`vector ${path.join(".")} is not a non-empty list`);
  return found;
}

export const hexAt = (value: unknown, ...path: readonly string[]): Uint8Array =>
  Uint8Array.fromHex(text(value, ...path).toLowerCase());
