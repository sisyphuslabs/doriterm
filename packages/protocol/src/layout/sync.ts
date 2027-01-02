import { messageOf } from "../message-of.ts";
import { type JsonObject, type JsonValue } from "../json.ts";
import { isConflict } from "../jsonrpc.ts";
import { readDocument, type ReadDocument } from "./document.ts";
import { fateOf, sameJson, type SentWrite, UnansweredWriteError } from "./sent-write.ts";

export interface DocCalls {
  readonly get: (on: string | null) => Promise<{ readonly value: JsonValue; readonly version: number }>;
  readonly set: (on: string | null, value: JsonValue, version: number) => Promise<{ readonly version: number }>;
}

export type DocState =
  | { readonly phase: "loading" }
  | { readonly phase: "ready"; readonly doc: JsonObject | null; readonly version: number }
  | { readonly phase: "unreadable"; readonly reason: string; readonly version: number }
  | { readonly phase: "unavailable"; readonly reason: string };

/**
 * An edit of the whole document: null when it no longer applies (its target went away), and nothing is written. It may
 * run more than once: again on a fresh document after a conflict, and as a `trial` whenever a hidden page writes down
 * what waits (`unsaved`). A trial may be the only run there is, when the link then dies: it must leave nothing outside
 * itself. A real run sets anything it reports outside every time, since the last one is the one that counts.
 */
export type DocEdit = (doc: JsonObject | null, trial?: boolean) => JsonObject | null;

/** Documents one page made in turn, the first at `version` and each later one at the version after. */
export interface UnsavedEdits {
  readonly version: number;
  readonly docs: readonly (JsonObject | null)[];
}

/**
 * When an edit reaches the screen: `at once` as it is written (what a person does shows without a round trip), or
 * `once saved`, only as the host took it. An edit no person made that names new ids (adopting loose terminals) is shown
 * once saved: another device may make the same edit with other ids first, and a list keyed by ids this one dropped on
 * the conflict would drop what was open on them (#1572).
 */
export type EditShown = "at once" | "once saved";

const CONFLICT_RETRIES = 8;
const unwritable = (state: Exclude<DocState, { readonly phase: "ready" }>): string =>
  state.phase === "loading" ? "it is still loading" : state.reason;

/**
 * Why an edit was not saved, for a caller that words it in its own document's terms: the document kept changing on
 * another device through every retry (`conflict`), it cannot take writes now (`unwritable`: loading, unreadable or not
 * reachable), with `detail` saying which, or another device wrote over a write whose answer was lost, so nothing can say
 * whether it was saved (`unconfirmed`). The message stays the layout's own wording.
 */
export class DocWriteError extends Error {
  readonly kind: "conflict" | "unwritable" | "unconfirmed";
  readonly detail: string;

  constructor(kind: DocWriteError["kind"], detail: string, message: string) {
    super(message);
    this.name = "DocWriteError";
    this.kind = kind;
    this.detail = detail;
  }
}

/**
 * One machine's herdr-app document, kept the way herdr-app keeps it (`src/mirror_sync.rs`): read with `doc.get`, every
 * write a compare-and-set at the version that was read, and a conflict re-reads the document and replaces ours with it.
 * Unlike herdr-app, which writes its whole model, doriface writes edits: after a conflict the person's edit is made
 * again on the fresh document, or dropped when it no longer applies. Writes go one at a time, in order. `read` gives
 * the document's reading rules: herdr-app's by default; another document kept the same way (doriface's own) brings its own.
 */
export class LayoutDoc {
  readonly #calls: DocCalls;
  readonly #on: string | null;
  readonly #changed: (state: DocState) => void;
  readonly #read: (value: JsonValue) => ReadDocument;
  readonly #queued: () => void;
  #state: DocState = { phase: "loading" };
  #reads = 0;
  /** The latest read of the document, settled or not. */
  #newest: Promise<void> = Promise.resolve();
  #queue: Promise<unknown> = Promise.resolve();
  /** The edits not yet settled, in order; the first is the one being written. */
  readonly #waiting: { readonly change: DocEdit; readonly sent: SentWrite | undefined }[] = [];
  /** The write whose answer is owed: the core holds either of its documents. */
  #out: UnsavedEdits | null = null;
  #writing = 0;
  /** The newest version a doc event named while our writes were in flight: read once they are done. */
  #missed = -1;

  constructor(
    calls: DocCalls,
    on: string | null,
    changed: (state: DocState) => void,
    read: (value: JsonValue) => ReadDocument = readDocument,
    /** Told each time an edit joins the queue, is sent or is settled: `unsaved` answers something else then. */
    queued: () => void = () => undefined,
  ) {
    this.#calls = calls;
    this.#on = on;
    this.#changed = changed;
    this.#read = read;
    this.#queued = queued;
  }

  get state(): DocState {
    return this.#state;
  }

  /** A write is out and unanswered: the state may show what the core has not taken. */
  get saving(): boolean {
    return this.#out !== null;
  }

  #publish(state: DocState): void {
    this.#state = state;
    this.#changed(state);
  }

  /** Reads the document; a read that an edit or a later read overtook is not shown. */
  refresh(): Promise<void> {
    this.#newest = this.#readAgain();
    return this.#newest;
  }

  /** Reads the document, and waits for every read that overtakes this one: only the last says what the document is. */
  async #readNow(read = this.refresh()): Promise<void> {
    await read;
    if (read !== this.#newest) await this.#readNow(this.#newest);
  }

  async #readAgain(): Promise<void> {
    const read = ++this.#reads;
    try {
      const { value, version } = await this.#calls.get(this.#on);
      if (read === this.#reads) this.#show(value, version);
    } catch (cause) {
      if (read === this.#reads) this.#publish({ phase: "unavailable", reason: messageOf(cause) });
    }
  }

  #show(value: JsonValue, version: number): void {
    const read = this.#read(value);
    if (read.kind === "unreadable") this.#publish({ phase: "unreadable", reason: read.reason, version });
    else this.#publish({ phase: "ready", doc: read.kind === "ok" ? read.doc : null, version });
  }

  /**
   * A `doc` event: another client wrote the document, so read it unless this one wrote that version. While a write is
   * in flight the event can name a version past ours before our reply arrives; it is kept and read once writing ends.
   */
  heard(version: number): Promise<void> {
    if (version === this.#known()) return Promise.resolve();
    if (this.#writing === 0) return this.refresh();
    this.#missed = Math.max(this.#missed, version);
    return Promise.resolve();
  }

  #known(): number {
    return this.#state.phase === "ready" ? this.#state.version : -1;
  }

  /**
   * Applies an edit and writes it; resolves false when the edit no longer applies (nothing is written), and rejects with
   * the reason when the document cannot take it: not readable or loaded, or changed by others past every retry. An
   * UnansweredWriteError may have been saved: whoever makes that edit again passes its `sent`, and the edit resolves true
   * with nothing written when the first write turns out to have landed.
   */
  edit(change: DocEdit, shown: EditShown = "at once", sent?: SentWrite): Promise<boolean> {
    this.#waiting.push({ change, sent });
    this.#queued();
    const run = this.#queue.then(() => this.#write(change, shown, sent));
    this.#queue = run.catch(() => undefined);
    return run;
  }

  /**
   * What the core can hold until every waiting edit is saved; null when none waits. Writes go one at a time, so a page
   * that goes away takes the later ones with it: the next page hands this to `resume`. The waiting edits run here as a
   * trial and again when they are written, with other ids where they make some: `queued` says when to ask anew.
   */
  unsaved(): UnsavedEdits | null {
    if (this.#state.phase !== "ready") return null;
    const { version, docs } = this.#out ?? { version: this.#state.version, docs: [this.#state.doc] };
    const states = [...docs];
    for (const { change, sent } of this.#waiting.slice(docs.length - 1)) {
      const doc = states.at(-1) ?? null;
      const fate = sent === undefined ? "open" : fateOf(sent, { doc, version: version + states.length - 1 });
      // Saved already, or nothing can say whether it was: the write itself would not make it again either.
      if (fate === "landed" || fate === "unknown") continue;

      const next = change(doc, true);
      if (next !== null) states.push(next);
    }
    return states.length > 1 ? { version, docs: states } : null;
  }

  /**
   * Saves what an earlier page left `unsaved`, only over a document that page left: each of its writes made one version,
   * so the same content at another version is another device's, which may have undone them.
   */
  resume({ version, docs }: UnsavedEdits): Promise<boolean> {
    const last = docs.length - 1;
    return this.edit((doc) => {
      const at = this.#known() - version;
      const left = at >= 0 && at < last && sameJson(doc, docs[at] ?? null);
      return left ? (docs[last] ?? null) : null;
    }, "once saved");
  }

  async #write(change: DocEdit, shown: EditShown, sent: SentWrite | undefined): Promise<boolean> {
    this.#writing += 1;
    try {
      return await this.#attempt(change, shown, CONFLICT_RETRIES, sent);
    } finally {
      this.#writing -= 1;
      this.#waiting.shift();
      this.#queued();
      const missed = this.#missed;
      if (this.#writing === 0 && missed !== -1) {
        this.#missed = -1;
        if (missed > this.#known()) await this.refresh();
      }
    }
  }

  /** Whether `sent` is saved, by the document as it was last read; rejects when another device's write hides it. */
  #landed(sent: SentWrite | undefined): boolean {
    if (sent === undefined || this.#state.phase !== "ready") return false;
    const fate = fateOf(sent, this.#state);
    if (fate !== "unknown") return fate === "landed";
    throw new DocWriteError(
      "unconfirmed",
      "another device changed it before this change was confirmed",
      "Another device changed the layout before this change was confirmed. Look whether it is there before making it again.",
    );
  }

  async #attempt(change: DocEdit, shown: EditShown, left: number, sent: SentWrite | undefined): Promise<boolean> {
    // A re-read that failed once (a dropped link, a doc.get past its deadline on a loaded host) leaves the document
    // unavailable until something reads it again. An edit the person asked for reads it again itself rather than being
    // refused for that past failure: it writes if the read succeeds, and says the read's own reason if it fails (#2436).
    // A document last read unreadable is read again too: another device may have repaired it, and its doc event may not
    // have landed yet, so a Retry right after the repair is made on the repaired document, not refused for the old one.
    if (this.#state.phase === "unavailable" || this.#state.phase === "unreadable") await this.#readNow();
    const state = this.#state;
    if (left === 0) {
      throw new DocWriteError(
        "conflict",
        "",
        "The layout kept changing on another device, so this change was not saved",
      );
    }
    if (state.phase !== "ready") {
      const detail = unwritable(state);
      throw new DocWriteError("unwritable", detail, `The layout cannot take changes now: ${detail}`);
    }
    if (this.#landed(sent)) return true;
    const next = change(state.doc);
    if (next === null) return false;
    // While the version has not moved, a write sent before at it can still land first: this one then meets a conflict.
    const open = sent?.version === state.version ? sent : undefined;
    this.#reads += 1;
    if (shown === "at once") this.#publish({ phase: "ready", doc: next, version: state.version });
    this.#out = { version: state.version, docs: [state.doc, next] };
    this.#queued();
    try {
      const { version } = await this.#calls.set(this.#on, next, state.version);
      this.#publish({ phase: "ready", doc: next, version });
      return true;
    } catch (cause) {
      // Any other failure may have come after the core took the write: the re-read says so when it can. When the link
      // closed under the write the re-read is refused too, and that refusal must not stand in for the cause (#698).
      if (!isConflict(cause)) {
        await this.refresh();
        const tried: SentWrite = { version: state.version, docs: [...(open?.docs ?? []), next] };
        if (this.#landed(tried)) return true;
        throw new UnansweredWriteError(cause, tried);
      }
      const { value, version } = await this.#calls.get(this.#on);
      this.#show(value, version);
    } finally {
      this.#out = null;
    }
    return this.#attempt(change, shown, left - 1, open);
  }
}
