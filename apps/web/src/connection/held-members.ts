import type { HcConnection } from "@doriface/client";
import type { HostStartFailure } from "../desktop/bridge.ts";
import type { OpenConnection } from "./open-connection.ts";
import { sameTarget, scopedSettings } from "./member-scope.ts";
import type { SavedRoster } from "./saved-roster.ts";
import { type ConnectionSettings, lockRelay, type MemberTarget, type Saver } from "./settings.ts";
import type { ConnectionState, LocalHostStarter } from "./store.ts";

/**
 * What the mesh needs from one member's connection. `ConnectionStore` satisfies it structurally; declaring it here keeps this
 * module free of a runtime import back into the store, so the two never form an import cycle.
 */
export interface MemberConnection {
  readonly settings: ConnectionSettings;
  readonly state: ConnectionState;
  subscribe(listener: () => void): () => void;
  start(): void;
  /** Runs on a session that is already open instead of dialing one; `settings`, when given, replace its own first. */
  adopt(opened: OpenConnection, settings?: ConnectionSettings): void;
  stop(): void;
  retryNow(): void;
  update(settings: ConnectionSettings): void;
  /** Takes settings that name the same link (this computer's host id once learned) without dialling again (#3381). */
  relabel(settings: ConnectionSettings): void;
  restoring(): void;
  restartsLocalHost(starter: LocalHostStarter): void;
  hostStartFailed(failure: HostStartFailure): void;
  /** Shows the workspace an earlier page kept (an ended connection) until the first one opens (#3232). */
  remember?(connection: HcConnection): void;
  /** Marks whether this member is the workspace's selected machine; unselected offline peers use slower backoff. */
  setSelected?(selected: boolean): void;
}

export type StoreFactory = (settings: ConnectionSettings, save: Saver) => MemberConnection;

export interface Member {
  target: MemberTarget;
  readonly store: MemberConnection;
  /** Handed to `start()`, so a settings change dials a store that never started and leaves an open one alone. */
  started: boolean;
  unsubscribe: () => void;
}

/** What the one who holds the members says about them, and hears. */
export interface MembersOwner {
  readonly chosenId: () => string;
  /** The connection the workspace shows. */
  readonly shown: () => MemberConnection | undefined;
  /** A member's own connection changed. */
  readonly changed: (hostId: string, store: MemberConnection) => void;
}

/** The connections this app holds, one record per machine, dialed and ended as the roster says. */
export class HeldMembers {
  readonly #members = new Map<string, Member>();
  /** Kept past a member's leaving: one that comes back was reached before. */
  readonly #lastSeen = new Map<string, number>();
  readonly #saved: SavedRoster;
  readonly #make: StoreFactory;
  readonly #owner: MembersOwner;
  /**
   * The desktop app's own-host starter, kept here rather than handed to one connection.
   *
   * A fresh install has no member yet when the app registers it, and every connection built afterwards (a pairing, a roster
   * change) needs it too; forwarding it to whatever happened to exist at boot lost it for all of them (review of #994).
   */
  #localHost: LocalHostStarter | null = null;
  /**
   * Whether this app is dialling at all.
   *
   * Nothing is dialled when the settings are merely read: the boot path decides, because in the desktop app it must stop a stale
   * saved port before the saved link is tried, and because starting here made every member dial twice (review of #994).
   */
  #running = false;

  constructor(saved: SavedRoster, make: StoreFactory, owner: MembersOwner) {
    this.#saved = saved;
    this.#make = make;
    this.#owner = owner;
  }

  get running(): boolean {
    return this.#running;
  }

  has(hostId: string): boolean {
    return this.#members.has(hostId);
  }

  get(hostId: string | undefined): Member | undefined {
    return hostId === undefined ? undefined : this.#members.get(hostId);
  }

  all(): MapIterator<Member> {
    return this.#members.values();
  }

  seen(hostId: string): number | undefined {
    return this.#lastSeen.get(hostId);
  }

  reached(hostId: string): void {
    this.#lastSeen.set(hostId, Date.now());
  }

  /** Tells every member whether it is the one shown. */
  markShown(): void {
    const shown = this.#owner.shown();
    for (const { store } of this.#members.values()) store.setSelected?.(store === shown);
  }

  restartsLocalHost(starter: LocalHostStarter): void {
    this.#localHost = starter;
    for (const { store } of this.#members.values()) store.restartsLocalHost(starter);
  }

  /** From now on a member that is added is dialed at once. */
  begin(): void {
    this.#running = true;
  }

  /** Dials every member that is neither open nor connecting. */
  start(): void {
    this.begin();
    for (const member of this.#members.values()) {
      const { phase } = member.store.state;
      if (phase !== "open" && phase !== "connecting") member.started = false;
    }
    this.startNew();
  }

  /** Starts every member that has not been started yet; a member already dialling keeps its connection. */
  startNew(): void {
    for (const member of this.#members.values()) {
      if (member.started) continue;
      member.started = true;
      member.store.start();
    }
  }

  stop(): void {
    this.#running = false;
    for (const member of this.#members.values()) member.started = false;
    for (const { store } of this.#members.values()) store.stop();
  }

  /** `opened` goes to the selected member's store, which then runs on it and dials nothing; unused, it is closed. */
  sync(roster: readonly MemberTarget[], opened?: OpenConnection): void {
    const keep = new Set(roster.map((member) => member.hostId));
    const rekeyed = this.#rekeyThisComputer(keep);
    for (const hostId of this.#members.keys()) if (!keep.has(hostId)) this.#retire(hostId);
    // The store the proved session goes to, adopted once every store is listened to: its first open must reach the owner.
    let adoption: (() => void) | undefined;
    for (const member of roster) {
      const held = this.#members.get(member.hostId);
      const proved = member.hostId === this.#saved.settings.hostId ? opened : undefined;
      if (held !== undefined) {
        held.target = member;
        const existing = held.store;
        // The shared settings can change under a member that is already dialled: a new relay, another mode, a fresh loopback
        // token. Only the members whose slice changed are told, so an untouched connection is not torn down for an edit that
        // does not concern it. A member taking a proved session gets its slice with it, so it does not dial first.
        const scoped = this.#scoped(member);
        if (proved !== undefined) adoption = () => existing.adopt(proved, scoped);
        else if (
          member.hostId === rekeyed &&
          existing.settings.mode === "loopback" &&
          existing.settings.loopbackUrl === scoped.loopbackUrl &&
          existing.settings.token === scoped.token
        )
          existing.relabel(scoped);
        else if (!sameTarget(existing.settings, scoped)) existing.update(scoped);
        continue;
      }
      const store = this.#dial(member, proved !== undefined);
      if (proved !== undefined) adoption = () => store.adopt(proved);
    }
    this.markShown();
    if (adoption === undefined) return opened?.connection.close();
    const adopting = this.#members.get(this.#saved.settings.hostId);
    if (adopting !== undefined) adopting.started = true;
    adoption();
  }

  /**
   * One member's settings as its store holds them: the shared ones, with that member's own address and a roster of just
   * itself, on the relay this build may dial. Comparing a store with anything else would see a change on every sync.
   */
  #scoped(member: MemberTarget): ConnectionSettings {
    const learned = !this.#saved.isPaired(member.hostId);
    return lockRelay(scopedSettings(this.#saved.settings, member, learned));
  }

  /**
   * This computer's own host is dialled over loopback before its id is known, under `""`. Recording the id moves that
   * store to it rather than stopping it and dialling again: the session, and every page view on it, stays (#3381).
   * When membership admission published the host as a learned view member just beforehand (`setViewMembers`), that
   * redundant learned store is retired so the live loopback store takes its place. Returns the id moved to, if any.
   */
  #rekeyThisComputer(keep: ReadonlySet<string>): string | undefined {
    const { mode, hostId } = this.#saved.settings;
    const held = this.#members.get("");
    if (mode !== "loopback" || hostId === "" || held === undefined) return undefined;
    if (keep.has("") || !keep.has(hostId)) return undefined;
    const learned = this.#members.get(hostId);
    if (learned !== undefined) {
      if (learned.store.settings.viewMember !== true) return undefined;
      this.#retire(hostId);
      this.#lastSeen.delete(hostId);
    }
    held.unsubscribe();
    this.#members.delete("");
    this.#members.set(hostId, { ...held, unsubscribe: this.#follow(hostId, held.store) });
    const seen = this.#lastSeen.get("");
    this.#lastSeen.delete("");
    if (seen !== undefined) this.#lastSeen.set(hostId, seen);
    return hostId;
  }

  /** `adopting`: the store is about to take a proved session, so it is not started. */
  #dial(member: MemberTarget, adopting = false): MemberConnection {
    const scoped = this.#scoped(member);
    // A member's store holds a slice of a roster this object owns, so it must not write: saving its slice would replace the
    // roster with one member.
    const store = this.#make(scoped, () => undefined);
    const chosenId = this.#owner.chosenId();
    store.setSelected?.(chosenId === "" ? this.#members.size === 0 : member.hostId === chosenId);
    if (this.#localHost !== null) store.restartsLocalHost(this.#localHost);
    const started = !adopting && this.#running;
    if (started) store.start();
    this.#members.set(member.hostId, {
      target: member,
      store,
      started,
      unsubscribe: this.#follow(member.hostId, store),
    });
    return store;
  }

  #follow(hostId: string, store: MemberConnection): () => void {
    return store.subscribe(() => this.#owner.changed(hostId, store));
  }

  /** Ends a member's connection and forgets it. */
  #retire(hostId: string): void {
    const member = this.#members.get(hostId);
    member?.unsubscribe();
    member?.store.stop();
    this.#members.delete(hostId);
  }
}
