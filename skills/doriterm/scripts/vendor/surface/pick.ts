// `--pick a,b.c` on the command line: keep only those dotted paths of a printed result, the way `gh --jq` is used
// to cut a large answer down. A list is picked item by item wherever a path meets one, and so is an `items` list
// inside a wrapper object.
const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const get = (value: unknown, path: readonly string[]): unknown => {
  const [key, ...rest] = path;
  if (key === undefined) return value;
  if (Array.isArray(value)) return value.map((each) => get(each, path));
  return isObject(value) ? get(value[key], rest) : undefined;
};

/** Whether a path names something in the value; an empty list has no items to tell by. */
const has = (value: unknown, path: readonly string[]): boolean => {
  const [key, ...rest] = path;
  if (key === undefined) return true;
  if (Array.isArray(value))
    return value.length === 0 || value.some((each) => has(each, path));
  return isObject(value) && Object.hasOwn(value, key) && has(value[key], rest);
};

const projectOne = (value: unknown, paths: readonly string[]): unknown => {
  if (!isObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const path of paths) out[path] = get(value, path.split("."));
  return out;
};

/** The picked result, and the paths that named nothing in it: a misspelled one looks like an empty answer. */
export const pick = (
  result: unknown,
  paths: readonly string[],
): { readonly picked: unknown; readonly unmatched: readonly string[] } => {
  if (paths.length === 0) return { picked: result, unmatched: [] };
  const items = isObject(result) ? result["items"] : undefined;
  const namesWrapperKey = (path: string) =>
    isObject(result) && Object.hasOwn(result, path.split(".")[0] ?? "");
  const wrapped =
    isObject(result) && Array.isArray(items) && !paths.some(namesWrapperKey);
  const from = wrapped ? items : result;
  const picked = Array.isArray(from)
    ? from.map((each) => projectOne(each, paths))
    : projectOne(from, paths);
  return {
    picked: wrapped ? { ...result, items: picked } : picked,
    unmatched: paths.filter((path) => !has(from, path.split("."))),
  };
};
