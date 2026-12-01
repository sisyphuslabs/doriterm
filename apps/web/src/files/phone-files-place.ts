import type { DirEntry } from "@doriface/protocol";

/** A Files folder (`/`, `/src`) under the space's folder, as the path hc reads. */
export const folderPath = (root: string, folder: string): string =>
  folder === "/" ? root : `${root.replace(/\/+$/, "")}${folder}`;

/** What a row opens: a folder as the next Files screen (`/src/lib`), a file as its viewer (`src/lib/a.ts`). */
export function entryTarget(folder: string, entry: DirEntry): { readonly folder: string } | { readonly file: string } {
  const inside = folder === "/" ? `/${entry.name}` : `${folder}/${entry.name}`;
  return entry.kind === "dir" ? { folder: inside } : { file: inside.slice(1) };
}
