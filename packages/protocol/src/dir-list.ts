/**
 * Listing one folder on any machine through hc's `machine.exec`, with no program beyond POSIX sh: the Files inspector
 * reads its tree this way, one folder at a time as the person opens it (design, screen 1).
 */

/** The most entries a folder shows, as herdr-app's files mod (`defaults/mods/files/main.js`). */
export const FOLDER_LIMIT = 500;

/** The most entries a tree holds across every folder opened, as herdr-app's files mod. */
export const TREE_LIMIT = 5000;

/**
 * A leading ~/ is the machine's home. Exit 3: no such folder; exit 4: not a folder. Prints one record per entry,
 * "kind<TAB>name<NUL>", kind d (folder), l (link) or f (anything else), and stops after `$2` records; one more record
 * than the limit tells the reader the folder holds more.
 */
export const LIST_SCRIPT = `case "$1" in "~/"*) set -- "$HOME/\${1#"~/"}" "$2";; "~") set -- "$HOME" "$2";; esac; [ -e "$1" ] || exit 3; [ -d "$1" ] || exit 4; n=0; for f in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$f" ] || [ -L "$f" ] || continue; [ "$n" -gt "$2" ] && break; if [ -L "$f" ]; then k=l; elif [ -d "$f" ]; then k=d; else k=f; fi; printf '%s\\t%s\\0' "$k" "\${f##*/}"; n=$((n + 1)); done`;

/** The argv that lists `path`; the path goes in as an argument, never into a shell line. */
export const dirListArgv = (path: string): readonly string[] => [
  "sh",
  "-c",
  LIST_SCRIPT,
  "sh",
  path,
  String(FOLDER_LIMIT),
];

export const DIR_REFUSALS: Readonly<Record<number, string>> = { 3: "no such folder", 4: "not a folder" };

export type EntryKind = "dir" | "link" | "file";

export interface DirEntry {
  readonly name: string;
  readonly kind: EntryKind;
}

export interface DirList {
  readonly entries: readonly DirEntry[];
  /** The folder holds more than `FOLDER_LIMIT` entries and only the first ones are listed. */
  readonly limited: boolean;
}

const KINDS: Readonly<Record<string, EntryKind>> = { d: "dir", l: "link", f: "file" };

const order = (a: DirEntry, b: DirEntry): number =>
  Number(b.kind === "dir") - Number(a.kind === "dir") || a.name.localeCompare(b.name);

/** The script's records as entries, folders first and then by name, cut to `FOLDER_LIMIT`. */
export function parseDirList(out: Uint8Array): DirList {
  const entries: DirEntry[] = [];
  for (const record of new TextDecoder().decode(out).split("\0")) {
    const tab = record.indexOf("\t");
    const kind = KINDS[record.slice(0, tab)];
    if (tab === -1 || kind === undefined) continue;
    entries.push({ kind, name: record.slice(tab + 1) });
  }
  return { entries: entries.toSorted(order).slice(0, FOLDER_LIMIT), limited: entries.length > FOLDER_LIMIT };
}
