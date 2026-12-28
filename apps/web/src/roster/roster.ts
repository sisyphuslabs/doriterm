import type { HcConnection } from "@doriface/client";
import type { HcEvent } from "@doriface/protocol";
import { type DocState, LAYOUT_DOC, ORDER_DOC, PINS_DOC, readPinsDocument } from "@doriface/protocol/layout";
import { readUiDocument, UI_DOC } from "@doriface/protocol/panels";
import { machineKey } from "./machine-entries.ts";
import type { RosterChange } from "./changes.ts";
import { displaySubscription } from "./display-subscription.ts";
import { docCalls } from "./doc-calls.ts";
import { LayoutDocs } from "./docs.ts";
import { RosterFeed, type Schedule, timers } from "./feed.ts";
import { LineWatch } from "./line-watch.ts";
import { LiveTerminals } from "./live-terminals.ts";
import type { RosterLink } from "./link.ts";
import { MachineRoster, type MachinesRead } from "./machines.ts";
import { SharedOrder } from "./shared-order.ts";
import { NO_TERMINALS, sameShape, type TerminalsState } from "./terminals-state.ts";
import type { TerminalMap } from "./terminals.ts";

/**
 * hc sends no event when a machine's line comes up, drops or wants a login; `missed` covers a line that comes back
 * (it says nothing at all when a line drops, #2056), and the terminals a line brings or takes cover the rest. The line
 * read (line-watch.ts) covers a drop each second while a view watches a line; for every other case machine.list is read
 * on this timer while the page is visible: hc redials within 250 ms to 30 s and one machine.list is a few hundred bytes,
 * so every 10 s keeps that stale state shorter than it takes to notice.
 */
export const MACHINE_REFRESH_MS = 10_000;

export interface RosterSnapshot {
  /**
   * The terminals as of their last change of shape: a `title` or a `foreground` that keeps its directory is not one, so
   * a burst of either leaves this snapshot (and every surface that reads it) as it is (#2607). What a terminal shows
   * right now is read from `roster.live`.
   */
  readonly terminals: TerminalsState;
  readonly machines: MachinesRead;
  /** The person's machine order, read from every machine's `doriface` document as one (#2531). */
  readonly order: DocState;
  /** Counts layout documents landing: readers take each document's state from `roster.docs` as they render. */
  readonly docsLanded: number;
}

/** A `doc` event as the feed carried it: which machine's document (null for this core's), its name and version. */
export type DocHeard = (machine: string | null, name: string, version: number) => void;

export interface RosterOptions {
  readonly schedule?: Schedule;
  readonly every?: (run: () => void, ms: number) => () => void;
  readonly visible?: () => boolean;
  readonly whenVisible?: (run: () => void) => () => void;
  readonly whenAway?: (run: (away: boolean) => void) => () => void;
  readonly now?: () => number;
}

const browser = {
  every: (run: () => void, ms: number): (() => void) => {
    const timer = setInterval(run, ms);
    return () => clearInterval(timer);
  },
  visible: (): boolean => typeof document === "undefined" || document.visibilityState === "visible",
  whenVisible: (run: () => void): (() => void) => {
    if (typeof document === "undefined") return () => undefined;
    const listener = (): void => {
      if (document.visibilityState === "visible") run();
    };
    document.addEventListener("visibilitychange", listener);
    return () => document.removeEventListener("visibilitychange", listener);
  },
  /** A page put out of view may never run again (a phone), and one that reloads or closes may not be hidden first. */
  whenAway: (run: (away: boolean) => void): (() => void) => {
    if (typeof document === "undefined") return () => undefined;
    const follow = (): void => run(document.visibilityState === "hidden");
    const leave = (): void => run(true);
    document.addEventListener("visibilitychange", follow);
    window.addEventListener("pageshow", follow);
    window.addEventListener("pagehide", leave);
    // A page restored in the background starts hidden, and one shown again while nobody listened is no longer away.
    follow();
    return () => {
      document.removeEventListener("visibilitychange", follow);
      window.removeEventListener("pageshow", follow);
      window.removeEventListener("pagehide", leave);
    };
  },
};

/**
 * The one source of a core's roster for every surface: its terminals, its machines and their layout documents, and its
 * machine order, fed by one `events.subscribe` and read again on every gap. It outlives a connection: a reconnect to
 * the same core attaches the new one, keeps what the screen shows, and diffs the fresh reads against it, so a machine
 * or a space is never shown twice and never dropped for a redial. hc has no event for a machine's line (schema
 * 0.1.17 lists none), so `missed` (which hc sends when a line comes back, not when it drops) and the terminals a line
 * brings drive the reads, with two timers for the rest: the line read while a view watches a line, and the 10 s read.
 */
export class Roster {
  readonly machines: MachineRoster;
  readonly docs: LayoutDocs;
  readonly pins: LayoutDocs;
  /** Each machine's `doriterm.ui` document: the inspector column of each space and who holds a panel (#3130). */
  readonly ui: LayoutDocs;
  readonly order: SharedOrder;
  readonly #options: RosterOptions;
  /** Every terminal as it stands now; `snapshot.terminals` holds them as of their last change of shape. */
  readonly live: LiveTerminals;
  readonly #listeners = new Set<() => void>();
  readonly #changes = new Set<(change: RosterChange) => void>();
  /** Doc events heard for a machine the last list did not hold a document for, by the name hc used: versions. */
  readonly #unheard = new Map<string, ReadonlyMap<string, number>>();
  readonly #docHeard = new Set<DocHeard>();
  readonly #gaps = new Set<() => void>();
  readonly #lines: LineWatch;
  #connection: RosterLink;
  #feed: RosterFeed | undefined;
  #snapshot: RosterSnapshot;
  #key: string | undefined;
  #stops: (() => void)[] = [];

  constructor(connection: RosterLink, options: RosterOptions = {}) {
    this.#connection = connection;
    this.#options = options;
    this.live = new LiveTerminals(() => this.subscribe(() => undefined));
    const call: RosterLink["call"] = (method, ...args) => this.#connection.call(method, ...args);
    // A failed document read is read again only while the roster is in use on an open connection (Reread).
    const reading = (): boolean => this.#listeners.size > 0 && !this.#connection.closed;
    const schedule = options.schedule ?? timers;
    this.machines = new MachineRoster(
      () => call("machine.list"),
      (read, changes) => {
        this.#snapshot = { ...this.#snapshot, machines: read };
        for (const docs of this.#perMachine().values()) docs.sync(this.#wanted(), false);
        this.order.sync(this.#wanted(), false, read.listed > 0);
        this.#replayUnheard();
        this.#emit();
        for (const change of changes) for (const listener of this.#changes) listener(change);
      },
      options.now,
    );
    this.docs = new LayoutDocs(
      docCalls({ call }, () => this.machines.read.views),
      (changes) => {
        this.#snapshot = { ...this.#snapshot, docsLanded: this.#snapshot.docsLanded + 1 };
        this.#emit();
        for (const change of changes) for (const listener of this.#changes) listener(change);
      },
      { name: `${connection.hello.core.id}.${LAYOUT_DOC}`, reading, schedule },
    );
    this.pins = new LayoutDocs(
      docCalls({ call }, () => this.machines.read.views, PINS_DOC),
      () => {
        this.#snapshot = { ...this.#snapshot, docsLanded: this.#snapshot.docsLanded + 1 };
        this.#emit();
      },
      { name: `${connection.hello.core.id}.${PINS_DOC}`, read: readPinsDocument, reading, schedule },
    );
    this.ui = new LayoutDocs(
      docCalls({ call }, () => this.machines.read.views, UI_DOC),
      () => {
        this.#snapshot = { ...this.#snapshot, docsLanded: this.#snapshot.docsLanded + 1 };
        this.#emit();
      },
      // Its unsaved edits are not kept: a grant's names where this page listens, which the next page does not (#3207).
      { read: readUiDocument, reading, schedule },
    );
    this.order = new SharedOrder(
      docCalls({ call }, () => this.machines.read.views, ORDER_DOC),
      (state) => {
        this.#snapshot = { ...this.#snapshot, order: state };
        this.#emit();
      },
      { reading, schedule },
    );
    this.#snapshot = { terminals: NO_TERMINALS, machines: this.machines.read, order: this.order.state, docsLanded: 0 };
    const lineRead = (): Promise<void> => (this.#connection.closed ? Promise.resolve() : this.machines.refresh(true));
    this.#lines = new LineWatch(lineRead, options.every ?? browser.every, options.visible ?? browser.visible);
  }

  get snapshot(): RosterSnapshot {
    return this.#snapshot;
  }

  /** Runs this roster on a newer connection to the same core; what the screen shows stays until the fresh reads land. */
  attach(connection: RosterLink): void {
    if (connection === this.#connection) return;
    this.#connection = connection;
    if (this.#listeners.size === 0) return;
    this.#feed?.close();
    this.#feed = this.#openFeed();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    if (this.#listeners.size === 1) this.#start();
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size === 0) this.#stop();
    };
  };

  // A terminal.run reply can immediately follow a layout read. Placement must see the writable layout
  // before that reply, or it remounts the transient view as a loose tab (#4497). A move can also finish
  // saving before the next batch. Its announcement needs the new machine order at that point (#4245).
  readonly subscribeDisplay = displaySubscription((defer, publishNow) => {
    let { docsLanded, order } = this.#snapshot;
    return this.subscribe(() => {
      const next = this.#snapshot;
      if (docsLanded === next.docsLanded && order === next.order) return defer();
      docsLanded = next.docsLanded;
      order = next.order;
      publishNow();
    });
  });

  onChange(listener: (change: RosterChange) => void): () => void {
    this.#changes.add(listener);
    return () => this.#changes.delete(listener);
  }

  onDoc(listener: DocHeard): () => void {
    this.#docHeard.add(listener);
    return () => this.#docHeard.delete(listener);
  }

  onGap(listener: () => void): () => void {
    this.#gaps.add(listener);
    return () => this.#gaps.delete(listener);
  }

  refreshMachines(): Promise<void> {
    return this.machines.refresh();
  }

  /** Reads machine.list every LINE_READ_MS (line-watch.ts) while a view watches an added machine's line; returns the stop. */
  watchLines(): () => void {
    return this.#lines.watch();
  }

  /** Settles once the line read in flight, if any, has: what a test waits on instead of time. */
  linesIdle = (): Promise<void> => this.#lines.idle();

  /** Asks the core for the terminal list and the stream again after a first answer that failed (#819). */
  retryTerminals(): void {
    this.#feed?.start();
  }

  #start(): void {
    this.#feed = this.#openFeed();
    const every = this.#options.every ?? browser.every;
    const visible = this.#options.visible ?? browser.visible;
    const whenVisible = this.#options.whenVisible ?? browser.whenVisible;
    const refresh = (): void => void this.machines.refresh();
    const whenAway = this.#options.whenAway ?? browser.whenAway;
    const away = (gone: boolean): void => {
      for (const docs of this.#perMachine().values()) docs.away(gone);
    };
    this.#stops = [
      every(() => (visible() ? refresh() : undefined), MACHINE_REFRESH_MS),
      whenVisible(refresh),
      whenAway(away),
    ];
  }

  #stop(): void {
    this.#feed?.close();
    this.#feed = undefined;
    for (const stop of this.#stops) stop();
    this.#stops = [];
    this.#key = undefined;
  }

  #openFeed(): RosterFeed | undefined {
    if (this.#connection.closed) return undefined;
    const feed = new RosterFeed(
      this.#connection,
      {
        terminals: (state, byAddress) => this.#terminals(state, byAddress),
        event: (event) => this.#event(event),
        gap: () => this.#gap(),
      },
      this.#options.schedule,
      this.#known,
    );
    feed.start();
    return feed;
  }

  // The snapshot keeps old titles until the shape changes. Compare with the last state of that same shape
  // instead: it still shares unchanged entries with the next update, even after every title has changed.
  #compared: TerminalsState = NO_TERMINALS;
  /** The terminals as last heard of on any connection, which the next one's feed starts from. */
  #known: TerminalMap = new Map();

  #terminals(state: TerminalsState, byAddress: TerminalMap): void {
    this.live.publish(state, byAddress);
    this.#known = byAddress;
    const unchanged = sameShape(this.#compared, state);
    this.#compared = state;
    if (unchanged) return;
    this.#snapshot = { ...this.#snapshot, terminals: state };
    this.#emit();
    if (!state.loaded) return;
    const key = machineKey(state.terminals);
    const changed = this.#key !== undefined && this.#key !== key;
    this.#key = key;
    if (changed) void this.machines.refresh();
  }

  #event(event: HcEvent): void {
    if (event.type !== "doc") return;
    const machine = event.machine ?? null;
    const { name, version } = event.data;
    for (const listener of this.#docHeard) listener(machine, name, version);
    const id = machine === null ? null : this.machines.read.views.find((view) => view.name === machine)?.id;
    if (name === ORDER_DOC) {
      if (id !== undefined && this.order.holds(id)) return this.order.heard(id, version);
    } else {
      const docs = this.#perMachine().get(name);
      if (docs === undefined) return;
      if (id !== undefined && docs.live(id) !== undefined) return docs.heard(id, version);
    }
    // The list is behind this event: the machine is unlisted, listed under an old name, or not connected yet, so no
    // document of its is held. Keep what was heard by the name hc used and read the list again; the answer replays it.
    if (machine === null) return;
    this.#unheard.set(machine, new Map([...(this.#unheard.get(machine) ?? []), [name, version]]));
    void this.machines.refresh();
  }

  /** The documents every connected machine keeps, by the name hc gives them. */
  #perMachine(): ReadonlyMap<string, LayoutDocs> {
    return new Map([
      [LAYOUT_DOC, this.docs],
      [PINS_DOC, this.pins],
      [UI_DOC, this.ui],
    ]);
  }

  /** Each event the list was behind, now that a list carries its machine's name and that machine's documents are held. */
  #replayUnheard(): void {
    for (const [name, heard] of this.#unheard) {
      const id = this.machines.read.views.find((view) => view.name === name)?.id;
      if (id === undefined) continue;
      const owed = [...heard].map(([doc, version]) => ({
        live: doc === ORDER_DOC ? this.order.holds(id) : this.#perMachine().get(doc)?.live(id) !== undefined,
        doc,
        version,
      }));
      for (const { live, doc, version } of owed) {
        if (!live) continue;
        if (doc === ORDER_DOC) this.order.heard(id, version);
        else void this.#perMachine().get(doc)?.live(id)?.heard(version);
      }
      if (owed.every(({ live }) => live)) this.#unheard.delete(name);
    }
  }

  #gap(): void {
    // A gap reads every held document again, so nothing heard before it is still owed.
    this.#unheard.clear();
    for (const docs of this.#perMachine().values()) docs.sync(this.#wanted(), true);
    this.order.sync(this.#wanted(), true, this.machines.read.listed > 0);
    void this.machines.refresh();
    for (const listener of this.#gaps) listener();
  }

  #wanted(): ReadonlySet<string | null> {
    const connected = this.machines.read.views.filter((view) => view.state === "connected").map((view) => view.id);
    return new Set<string | null>([null, ...connected]);
  }

  #emit(): void {
    for (const listener of this.#listeners) listener();
  }
}

const rosters = new Map<string, Roster>();

/** The roster of the core a connection reaches, shared by every surface; a reconnect attaches to the same one. */
export function rosterFor(connection: HcConnection, options?: RosterOptions): Roster {
  const id = connection.hello.core.id;
  const known = rosters.get(id);
  if (known !== undefined) {
    known.attach(connection);
    return known;
  }
  const roster = new Roster(connection, options);
  rosters.set(id, roster);
  return roster;
}
