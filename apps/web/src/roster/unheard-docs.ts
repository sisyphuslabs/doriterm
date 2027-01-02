import type { LayoutDocs } from "./docs.ts";

/**
 * Doc events heard for a machine the last list did not hold a document for, by the name hc used. The list is behind such
 * an event: the machine is unlisted, listed under an old name, or not connected yet.
 */
export class UnheardDocs {
  readonly #versions = new Map<string, ReadonlyMap<string, number>>();

  heard(machine: string, doc: string, version: number): void {
    this.#versions.set(machine, new Map([...(this.#versions.get(machine) ?? []), [doc, version]]));
  }

  /** Each event the list was behind, now that a list carries its machine's name and that machine's documents are held. */
  replay(idOf: (machine: string) => string | undefined, docs: ReadonlyMap<string, LayoutDocs>): void {
    for (const [name, heard] of this.#versions) {
      const id = idOf(name);
      if (id === undefined) continue;
      const owed = [...heard].map(([doc, version]) => ({ live: docs.get(doc)?.live(id), version }));
      for (const { live, version } of owed) void live?.heard(version);
      if (owed.every(({ live }) => live !== undefined)) this.#versions.delete(name);
    }
  }

  clear(): void {
    this.#versions.clear();
  }
}
