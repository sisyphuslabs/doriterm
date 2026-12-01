/** A file's path as the viewer header shows it: the folders between the space root and the file, then its name. */
export type Crumbs = { readonly folders: readonly string[]; readonly name: string };

const trimSlashes = (path: string): string => path.replace(/\/+$/, "");

/** The crumbs of `path` under `root`; null when the file is not inside `root`, so the header keeps the full path. */
export function crumbsOf(path: string, root: string): Crumbs | null {
  const base = trimSlashes(root);
  if (base === "" || !path.startsWith(`${base}/`)) return null;
  const parts = path
    .slice(base.length + 1)
    .split("/")
    .filter((part) => part !== "");
  const name = parts.pop();
  return name === undefined ? null : { folders: parts, name };
}
