import type { Command } from "@doriface/ui";

/** The contract's interim cap: at most this many files of one space are listed. */
export const FILE_CAP = 5000;

export const NEEDS_CORE_ROW = "files:needs-core";
const FILE = "file:";

/** Where the palette's files come from: the active space's folder on its machine. */
export interface FileRoot {
  readonly space: string;
  /** The machine name, or undefined for the one this window talks to. */
  readonly machine: string | undefined;
  readonly dir: string;
}

/**
 * The interim listing (contract-approved until R7): git's own file list in the space's folder, new files it does not
 * ignore included, else every file under it, never the .git folder, at most FILE_CAP paths. One shell line, run on the space's machine by machine.exec.
 */
export const listFilesLine = (): string =>
  `{ git ls-files --cached --others --exclude-standard 2>/dev/null || find . -type f -not -path './.git/*' | sed 's|^\\./||'; } | head -n ${FILE_CAP}`;

/** Paths from the listing's stdout (base64, one per line), empty lines dropped, capped. */
export function parseListing(stdoutBase64: string): readonly string[] {
  const text = new TextDecoder().decode(Uint8Array.from(atob(stdoutBase64), (char) => char.charCodeAt(0)));
  return text
    .split("\n")
    .filter((line) => line !== "")
    .slice(0, FILE_CAP);
}

const needsCore = (): Command => ({
  id: NEEDS_CORE_ROW,
  label: "Find files in this space",
  group: "Files",
  disabled: true,
  hint: "Needs a newer core",
});

/**
 * The Files group: the space's files when a listing came back, else one disabled row saying a newer core finds them,
 * so the group is never missing or silently empty.
 */
export function filesGroup(root: FileRoot | null, files: readonly string[] | null): readonly Command[] {
  if (root === null || files === null) return [needsCore()];
  const where = root.machine === undefined ? root.space : `${root.space} \u00b7 ${root.machine}`;
  return files.map((path) => ({ id: `${FILE}${path}`, label: path, group: "Files", hint: where }));
}

/** The file a Files row opens, relative to its root; null for any other row. */
export const fileOfRow = (id: string): string | null => (id.startsWith(FILE) ? id.slice(FILE.length) : null);

/** The Files group's root: the listed space with this key, when it has a folder to list. */
export function fileRootOf(
  spaces: readonly { readonly id: string; readonly name: string; readonly machine?: string; readonly dir: string }[],
  key: string | undefined,
): FileRoot | null {
  const space = spaces.find((each) => each.id === key);
  if (space === undefined || space.dir === "") return null;
  return { space: space.name, machine: space.machine, dir: space.dir };
}
