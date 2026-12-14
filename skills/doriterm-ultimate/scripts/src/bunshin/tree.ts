import { lstat, readdir, readlink } from "node:fs/promises";
import { isAbsolute, join, posix } from "node:path";

const ALWAYS_SKIPPED = new Set([".git", "node_modules", "target", ".DS_Store"]);

export type Entry = {
  readonly path: string;
  readonly kind: "file" | "dir" | "symlink";
  readonly size: number;
  readonly mode: number;
  readonly link?: string;
};

/** bunshin's rule: an ignore pattern matches the whole path relative to the tree's root. */
export const skipper = (ignore: readonly string[]) => {
  const globs = ignore.map((pattern) => new Bun.Glob(pattern));
  return (path: string): boolean =>
    path.split("/").some((part) => ALWAYS_SKIPPED.has(part)) ||
    globs.some((glob) => glob.match(path));
};

const staysInside = (path: string, target: string): boolean =>
  !isAbsolute(target) && !posix.normalize(posix.join(posix.dirname(path), target)).startsWith("..");

export const walk = async (
  root: string,
  skipped: (path: string) => boolean,
  dir = "",
): Promise<readonly Entry[]> => {
  const names = await readdir(join(root, dir));
  const nested = await Promise.all(
    names.map(async (name): Promise<readonly Entry[]> => {
      const path = dir === "" ? name : `${dir}/${name}`;
      if (skipped(path)) return [];
      const full = join(root, path);
      const info = await lstat(full);
      const mode = info.mode & 0o7777;
      if (info.isSymbolicLink()) {
        const link = await readlink(full);
        return staysInside(path, link) ? [{ path, kind: "symlink", size: 0, mode, link }] : [];
      }
      if (info.isDirectory())
        return [{ path, kind: "dir", size: 0, mode }, ...(await walk(root, skipped, path))];
      return info.isFile() ? [{ path, kind: "file", size: info.size, mode }] : [];
    }),
  );
  return nested.flat();
};

export const sha256 = (bytes: Uint8Array): string =>
  new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
