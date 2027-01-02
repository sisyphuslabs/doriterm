import type { HcEvent } from "@doriface/protocol";
import { type DocCalls, LAYOUT_DOC, ORDER_DOC, PINS_DOC, readPinsDocument } from "@doriface/protocol/layout";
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
import { browserTiming, type PageTiming } from "./page-timing.ts";
import { MachineRoster } from "./machines.ts";
import { SharedOrder } from "./shared-order.ts";
import { NO_TERMINALS, sameShape, type TerminalsState } from "./terminals-state.ts";
import type { TerminalMap } from "./terminals.ts";
import { UnheardDocs } from "./unheard-docs.ts";
import { knownOf, onceRead, rememberedSnapshot, type RememberedRoster } from "./remembered-roster.ts";
import type { RosterSnapshot } from "./roster-snapshot.ts";

/**
 * hc sends no event when a machine's line comes up, drops or wants a login; `missed` covers a line that comes back
 * (it says nothing at all when a line drops, #2056), and the terminals a line brings or takes cover the rest. The line
 * read (line-watch.ts) covers a drop each second while a view watches a line; for every other case machine.list is read
 * on this timer while the page is visible: hc redials within 250 ms to 30 s and one machine.list is a few hundred bytes,
 * so every 10 s keeps that stale state shorter than it takes to notice.
 */
export const MACHINE_REFRESH_MS = 10_000;

/** A `doc` event as the feed carried it: which machine's document (null for this core's), its name and version. */
export type DocHeard = (machine: string | null, name: string, version: number) => void;

export interface RosterOptions extends Partial<PageTiming> {
  readonly schedule?: Schedule;
  readonly now?: () => number;
  readonly remembered?: RememberedRoster | undefined;
}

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
  readonly #schedule: Schedule | undefined;
  readonly #timing: PageTiming;
  /** Every terminal as it stands now; `snapshot.terminals` holds them as of their last change of shape. */
  readonly live: LiveTerminals;
  readonly #listeners = new Set<() => void>();
  readonly #changes = new Set<(change: RosterChange) => void>();
  readonly #unheard = new UnheardDocs();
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
    this.#schedule = options.schedule;
    this.#timing = { ...browserTiming, ...options };
    this.live = new LiveTerminals(() => this.subscribe(() => undefined));
    const call: RosterLink["call"] = (method, ...args) => this.#connection.call(method, ...args);
    // A failed document read is read again only while the roster is in use on an open connection (Reread).
    const reading = (): boolean => this.#listeners.size > 0 && !this.#connection.closed;
    const { remembered, schedule = timers } = options;
    const reads = { reading, schedule };
    this.machines = new MachineRoster(
      () => call("machine.list"),
      (read, changes) => {
        this.#snapshot = { ...this.#snapshot, machines: read };
        this.#sync(false);
        this.#unheard.replay((name) => this.#idOf(name), this.#perMachine());
        this.#emit();
        for (const change of changes) for (const listener of this.#changes) listener(change);
      },
      options.now,
      remembered?.machines,
    );
    const calls = (name: string): DocCalls => docCalls({ call }, () => this.machines.read.views, name);
    const landed = (): void => {
      this.#snapshot = { ...this.#snapshot, docsLanded: this.#snapshot.docsLanded + 1 };
      this.#emit();
    };
    this.docs = new LayoutDocs(
      calls(LAYOUT_DOC),
      (changes) => {
        landed();
        for (const change of changes) for (const listener of this.#changes) listener(change);
      },
      { name: `${connection.hello.core.id}.${LAYOUT_DOC}`, ...reads, remembered: remembered?.docs },
    );
    this.pins = new LayoutDocs(calls(PINS_DOC), landed, {
      name: `${connection.hello.core.id}.${PINS_DOC}`,
      read: readPinsDocument,
      ...reads,
      remembered: remembered?.pins,
    });
    // Its unsaved edits are not kept: a grant's names where this page listens, which the next page does not (#3207).
    this.ui = new LayoutDocs(calls(UI_DOC), landed, { read: readUiDocument, ...reads, remembered: remembered?.ui });
    this.order = new SharedOrder(
      calls(ORDER_DOC),
      onceRead(remembered, (state) => {
        this.#snapshot = { ...this.#snapshot, order: state };
        this.#emit();
      }),
      reads,
    );
    this.#snapshot = { terminals: NO_TERMINALS, machines: this.machines.read, order: this.order.state, docsLanded: 0 };
    if (remembered !== undefined) {
      this.#known = knownOf(remembered);
      this.#snapshot = { ...this.#snapshot, ...rememberedSnapshot(remembered) };
      this.live.publish(this.#snapshot.terminals, this.#known);
    }
    const lineRead = (): Promise<void> => (this.#connection.closed ? Promise.resolve() : this.machines.refresh(true));
    this.#lines = new LineWatch(lineRead, this.#timing.every, this.#timing.visible);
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

  /** Whether events arrive now: without them, what a listener waits for may have happened unheard. */
  get hears(): boolean {
    return this.#feed?.open === true;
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
    const { every, visible, whenVisible, whenAway } = this.#timing;
    const refresh = (): void => void this.machines.refresh();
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
      this.#schedule,
      this.#known,
      this.live.state.remembered,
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
    const id = machine === null ? null : this.#idOf(machine);
    const docs = this.#perMachine().get(name);
    if (docs === undefined) return;
    if (id !== undefined && docs.live(id) !== undefined) return docs.heard(id, version);
    // No document of that machine is held: keep what was heard and read the list again; the answer replays it.
    if (machine === null) return;
    this.#unheard.heard(machine, name, version);
    void this.machines.refresh();
  }

  #idOf(machine: string): string | undefined {
    return this.machines.read.views.find((view) => view.name === machine)?.id;
  }

  /** The documents every connected machine keeps, by the name hc gives them. */
  #perMachine(): ReadonlyMap<string, LayoutDocs> {
    return new Map([
      [LAYOUT_DOC, this.docs],
      [PINS_DOC, this.pins],
      [UI_DOC, this.ui],
      [ORDER_DOC, this.order.docs],
    ]);
  }

  /** Holds the documents of every machine connected now; after a gap (`reread`) the held ones are read again. */
  #sync(reread: boolean): void {
    const wanted = new Set<string | null>([null, ...this.machines.connected]);
    for (const docs of [this.docs, this.pins, this.ui]) docs.sync(wanted, reread);
    this.order.sync(wanted, reread, this.machines.read.listed > 0);
  }

  #gap(): void {
    // A gap reads every held document again, so nothing heard before it is still owed.
    this.#unheard.clear();
    this.#sync(true);
    void this.machines.refresh();
    for (const listener of this.#gaps) listener();
  }

  #emit(): void {
    for (const listener of this.#listeners) listener();
  }
}
