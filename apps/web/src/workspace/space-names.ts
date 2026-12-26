import { pathParts } from "@doriface/protocol";

/** What a space reads as before its neighbours are looked at, and where that name is from. */
export interface NamedSpace {
  readonly key: string;
  readonly machine: string | undefined;
  readonly name: string;
  /** `saved`: the person's own. `folder`: its folder's. `program`: what it runs, for want of a folder that says anything. */
  readonly from: "saved" | "folder" | "program";
  readonly dir: string;
}

/** The parent directory's name, to tell apart two spaces whose directories end the same way; the whole path at the root. */
function parentName(path: string): string {
  const parts = pathParts(path);
  return parts.length >= 2 ? (parts.at(-2) ?? path) : path;
}

/**
 * The names the spaces are listed by, in their order: two of one machine that would read the same are told apart, by the
 * parent directory where the name is a folder's (#397), by a number where it is a program's (#2663): the first keeps the
 * bare name, unless another space has it. A name the person saved is never changed, and no number makes one of them twice.
 */
export function tellApart(spaces: readonly NamedSpace[]): readonly string[] {
  const machineOf = ({ machine }: NamedSpace): string => machine ?? "";
  const taken = new Map<string, Set<string>>();
  for (const space of spaces) {
    if (space.from === "program") continue;
    taken.set(machineOf(space), (taken.get(machineOf(space)) ?? new Set()).add(space.name));
  }
  return spaces.map((space) => {
    const { name, from } = space;
    if (from === "saved") return name;
    if (from === "folder") {
      const twin = spaces.some(
        (other) => other.key !== space.key && other.machine === space.machine && other.name === name,
      );
      return twin ? `${name} · ${parentName(space.dir)}` : name;
    }
    const used = taken.get(machineOf(space)) ?? new Set<string>();
    taken.set(machineOf(space), used);
    let own = name;
    for (let number = 2; used.has(own); number += 1) own = `${name} ${number}`;
    used.add(own);
    return own;
  });
}
