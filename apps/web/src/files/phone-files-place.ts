import type { DirEntry } from "@doriface/protocol";

/** A Files folder (`/`, `/src`) under the space's folder, as the path hc reads. */
export const folderPath = (root: string, folder: string): string =>
  folder === "/" ? root : `${root.replace(/\/+$/, "")}${folder}`;

/** A path as people read it: `~/website` under one of the home's forms, else as it is (also while it is unknown). */
export function homeShort(path: string, homes: readonly string[]): string {
  for (const home of homes) {
    const clean = home.replace(/\/+$/, "");
    if (clean === "") continue;
    if (path === clean) return "~";
    if (path.startsWith(`${clean}/`)) return `~${path.slice(clean.length)}`;
  }
  return path;
}

/** What a row opens: a folder as the next Files screen (`/src/lib`), a file as its viewer (`src/lib/a.ts`). */
export function entryTarget(folder: string, entry: DirEntry): { readonly folder: string } | { readonly file: string } {
  const inside = folder === "/" ? `/${entry.name}` : `${folder}/${entry.name}`;
  return entry.kind === "dir" ? { folder: inside } : { file: inside.slice(1) };
}
