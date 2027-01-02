import type { JsonObject } from "@doriface/protocol";
import { type DocCalls, type DocState, LayoutDoc, readDocument, type UnsavedEdits } from "@doriface/protocol/layout";
import { guardedSessionStorage } from "../storage/guarded.ts";
import { diffSpaces, type SpaceChange } from "./changes.ts";
import { type Schedule, timers } from "./feed.ts";
import { Reread } from "./reread.ts";

export interface LayoutDocsOptions {
  /** What this browser tab's next page finds the unsaved edits under (#5050): the core and the document; else none are kept. */
  readonly name?: string;
  /** The document's reading rules: herdr-app's layout by default. */
  readonly read?: typeof readDocument;
  /** Whether a failed read may be read again now (Reread): the roster is in use on an open connection. */
  readonly reading?: () => boolean;
  /** When a failed read is read again (Reread); real timers by default. */
  readonly schedule?: Schedule;
  /** The documents an earlier page of this device kept (#3232): shown, and not taken for a read. */
  readonly remembered?: KeptDocs | undefined;
}

/** The last document read from each machine, by its permanent id (null for this core). */
export type KeptDocs = readonly (readonly [string | null, JsonObject | null])[];

/** A note as this version writes it, or null: one cut short, or left by a version that wrote another shape, is no note. */
function readUnsaved(note: string | null): UnsavedEdits | null {
  try {
    const { version, docs } = JSON.parse(note ?? "{}") as Partial<UnsavedEdits>;
    return typeof version === "number" && Array.isArray(docs) ? { version, docs } : null;
  } catch {
    return null;
  }
}

/**
 * The herdr-app layout document of this core (`null`) and of every connected added machine, by permanent machine id.
 * A document is read when its machine is first wanted, again on each `doc` event naming it, and all of them again on a
 * gap, as hc asks (schema/README.md, Documents: documents are not in snapshots and changes in a gap are not replayed).
 * Every read that lands is diffed against the one before by space id. The last document read from a machine is kept
 * after the machine drops, so its tabs stay on screen read-only. A read that fails is read again by itself (Reread).
 */
export class LayoutDocs {
  readonly #calls: DocCalls;
  readonly #landed: (changes: readonly SpaceChange[]) => void;
  readonly #read: typeof readDocument;
  readonly #name: string | undefined;
  /** The documents whose unsaved edits, left by an earlier page, have been taken up. */
  readonly #resumed = new Set<string | null>();
  #away = false;
  readonly #reading: () => boolean;
  readonly #schedule: Schedule;
  readonly #live = new Map<string | null, LayoutDoc>();
  readonly #rereads = new Map<string | null, Reread>();
  readonly #kept: Map<string | null, JsonObject | null>;
  readonly #shown = new Map<string | null, JsonObject | null>();

  /** `landed` runs on every state a document publishes (loading, ready, unreadable, unavailable), with what changed. */
  constructor(calls: DocCalls, landed: (changes: readonly SpaceChange[]) => void, options: LayoutDocsOptions = {}) {
    this.#calls = calls;
    this.#landed = landed;
    this.#name = options.name;
    this.#read = options.read ?? readDocument;
    this.#reading = options.reading ?? (() => true);
    this.#schedule = options.schedule ?? timers;
    this.#kept = new Map(options.remembered);
  }

  stateOf(id: string | null): DocState | undefined {
    return this.#live.get(id)?.state;
  }

  /** Every document held now, by machine. */
  get held(): ReadonlyMap<string | null, LayoutDoc> {
    return this.#live;
  }

  live(id: string | null): LayoutDoc | undefined {
    return this.#live.get(id);
  }

  /** The last document read from that machine, even once it dropped; undefined when none was ever read. */
  kept(id: string | null): JsonObject | null | undefined {
    return this.#kept.get(id);
  }

  get everyKept(): KeptDocs {
    return [...this.#kept];
  }

  /**
   * Keeps a document per wanted machine: a newly wanted one is read now, one no longer wanted loses its live document
   * (kept stays). After a gap (`reread`) the ones already held are read again too, whatever version this page holds.
   */
  sync(ids: ReadonlySet<string | null>, reread: boolean): void {
    for (const id of this.#live.keys()) if (!ids.has(id)) this.#forget(id);
    for (const id of ids) {
      const held = this.#live.get(id);
      if (held !== undefined) {
        if (reread) void held.refresh();
        continue;
      }
      const doc = new LayoutDoc(
        this.#calls,
        id,
        (state) => this.#published(id, state),
        this.#read,
        () => this.#away && this.#keep(id),
      );
      this.#live.set(id, doc);
      this.#rereads.set(id, new Reread(() => void doc.refresh(), this.#reading, this.#schedule));
      void doc.refresh();
    }
  }

  heard(id: string | null, version: number): void {
    void this.#live.get(id)?.heard(version);
  }

  /**
   * The page is out of view or going (`away`), or back in view. Only then are unsaved edits written down: a page in view
   * keeps none, so an edit costs nothing more and a page that ends without a word leaves nothing old behind.
   */
  away(away: boolean): void {
    this.#away = away;
    for (const id of this.#resumed) this.#keep(id);
  }

  clear(): void {
    for (const id of this.#live.keys()) this.#forget(id);
  }

  #forget(id: string | null): void {
    this.#live.delete(id);
    this.#rereads.get(id)?.stop();
    this.#rereads.delete(id);
  }

  #place(id: string | null): string {
    return `doriface.unsaved.${this.#name}.${id ?? ""}`;
  }

  /** A document that cannot be read now (the link dropped) keeps what was written down while it could. */
  #keep(id: string | null): void {
    const live = this.#live.get(id);
    if (this.#name === undefined || (this.#away && live?.state.phase !== "ready")) return;
    const unsaved = this.#away ? (live?.unsaved() ?? null) : null;
    if (unsaved === null) guardedSessionStorage().removeItem(this.#place(id));
    else guardedSessionStorage().setItem(this.#place(id), JSON.stringify(unsaved));
  }

  /** The first read has landed: an earlier page's unsaved edits go in the queue ahead of any this page makes. */
  #resume(id: string | null): void {
    this.#resumed.add(id);
    if (this.#name === undefined) return;
    const unsaved = readUnsaved(guardedSessionStorage().getItem(this.#place(id)));
    guardedSessionStorage().removeItem(this.#place(id));
    // Refused, they are lost as they were before: nobody on this page is waiting for them.
    if (unsaved !== null)
      void this.#live
        .get(id)
        ?.resume(unsaved)
        .catch(() => undefined);
  }

  #published(id: string | null, state: DocState): void {
    if (this.#live.get(id)?.state !== state) return;
    this.#rereads.get(id)?.published(state.phase);
    if (state.phase !== "ready") return this.#landed([]);
    if (!this.#resumed.has(id)) this.#resume(id);
    this.#kept.set(id, state.doc);
    const before = this.#shown.get(id);
    this.#shown.set(id, state.doc);
    this.#landed(diffSpaces(id, before ?? null, state.doc));
  }
}
