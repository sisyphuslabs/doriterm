import type { OpenConnection } from "./connect.ts";
import type { ConnectionState } from "./store.ts";
import type { HostStartFailure } from "../desktop/bridge.ts";
import type { LocalHostStarter } from "./store.ts";
import type { ConnectionSettings, MemberTarget, Saver } from "./settings.ts";
import { lockRelay, normalizeSettings, savedMembers, saveSettings } from "./settings.ts";
import { placeInAddress } from "./place-in-address.ts";
import { sameTarget, scopedSettings, shownSettings } from "./member-scope.ts";
import { pageHidden, type ReconnectSight } from "./visibility-watch.ts";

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
  /** Marks whether this member is the workspace's selected machine; unselected offline peers use slower backoff. */
  setSelected?(selected: boolean): void;
}

/** One change to the paired machines, made on this window's own list and on the one storage holds. */
type RosterEdit = (members: readonly MemberTarget[]) => readonly MemberTarget[];

const unchanged: RosterEdit = (members) => members;

export type StoreFactory = (settings: ConnectionSettings, save: Saver) => MemberConnection;

/** One member and the connection this app holds to it, which is independent of every other member's. */
export interface MemberEntry {
  readonly target: MemberTarget;
  readonly state: ConnectionState;
  readonly lastSeen?: number | undefined;
}

/** The one object `state` answers with when there is no connection to show: a fresh one per read would loop any rendering store. */
const UNSET: ConnectionState = { phase: "unconfigured" };

/**
 * One connection per member, so a machine going away removes that machine and nothing else.
 *
 * Before this, the app held a single connection and, when it failed, moved the selection to the next member and dialled again:
 * one machine stopping meant every session this app had died with it, which is the behaviour Q reported ("if Air turns off,
 * everything turns off"). Here every member of the roster gets its own connection and its own retry ladder, so the others are
 * untouched when one host stops.
 *
 * A member's store is dialled with a roster of just itself. Rotation inside a store exists for the single-connection case, and
 * a per-member store that rotated would dial a member that already has its own connection; with a one-entry roster that code
 * cannot move at all.
 */
export class MeshConnections {
  #settings: ConnectionSettings;
  /** Whether storage held this window's last write; when it did not, only `#settings` has this window's machines. */
  #kept = true;
  #view: readonly MemberTarget[] = [];
  #selection: string | undefined;
  /**
   * A member shown in place of the chosen one (`#chosenId`) while that one has not been reached since the start (`#failOver`).
   * It is never the person's choice: the chosen member is shown again as soon as it opens, so a joined machine that
   * answered first at boot does not keep this computer's own host out of view for the session (#3633).
   */
  #standIn: string | undefined;
  #visibleSettings: ConnectionSettings | undefined;
  readonly #make: StoreFactory;
  readonly #sight: ReconnectSight | undefined;
  readonly #holdsPlace: () => boolean;
  readonly #stores = new Map<string, MemberConnection>();
  readonly #targets = new Map<string, MemberTarget>();
  readonly #lastSeen = new Map<string, number>();
  readonly #listeners = new Set<() => void>();
  readonly #unsubscribes = new Map<string, () => void>();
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
  /** The members that have been handed to `start()`, so a settings change dials a store that never started and leaves an open one alone. */
  readonly #started = new Set<string>();
  /**
   * The list `entries()` answers with. Rebuilt only when something changes, because it is read through
   * `useSyncExternalStore`, which compares snapshots by identity and would re-render forever on a fresh array per call.
   */
  #snapshot: readonly MemberEntry[] = [];

  constructor(
    settings: ConnectionSettings,
    make: StoreFactory,
    sight?: ReconnectSight,
    holdsPlace: () => boolean = () => placeInAddress(),
  ) {
    this.#settings = normalizeSettings(settings);
    this.#make = make;
    this.#sight = sight;
    this.#holdsPlace = holdsPlace;
    this.#sync();
    this.#refresh();
  }

  get settings(): ConnectionSettings {
    return this.#visibleSettings ?? this.#settings;
  }

  /** The selected member's connection, which is the one the workspace shows: the saved selection, or the first member. */
  get selected(): MemberConnection | undefined {
    return (this.#standIn === undefined ? undefined : this.#stores.get(this.#standIn)) ?? this.#chosen();
  }

  /** The member the person chose (or the boot did), whatever stands in for it meanwhile. */
  #chosenId(): string {
    return this.#selection ?? this.#settings.hostId;
  }

  #chosen(): MemberConnection | undefined {
    const chosen = this.#stores.get(this.#chosenId());
    if (chosen !== undefined) return chosen;
    // A saved selection the roster does not hold cannot be dialled, and reporting it as unset would make every screen read "not
    // connected" while members are up. The first member answers for it until the person picks another.
    return this.#stores.values().next().value;
  }

  get state(): ConnectionState {
    return this.selected?.state ?? UNSET;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Every member and its own connection state, for a list that marks one machine offline instead of the whole app. */
  entries(): readonly MemberEntry[] {
    return this.#snapshot;
  }

  /** Verified view targets are ephemeral: only the bundle persists them, never the pairing settings. */
  setViewMembers(members: readonly MemberTarget[]): void {
    this.#view = members.map((member) => ({ ...member, directUrl: "" }));
    this.#sync();
    if (this.#selection !== undefined && !this.#targets.has(this.#selection)) this.#selection = undefined;
    if (this.#standIn !== undefined && !this.#targets.has(this.#standIn)) this.#standIn = undefined;
    this.#syncSelection();
    if (this.#running) this.#startAll();
    this.#notify();
  }

  /** Takes new settings and keeps the roster: an edit to how this app dials, not a choice of what it dials. */
  update(settings: ConnectionSettings): void {
    this.#apply(settings, () => settings.members);
  }

  /**
   * Applies the fields a form changed to the settings as they are now, rather than a copy the form read when it opened:
   * the shown machine and the roster move on their own meanwhile, and a stale copy would restore them (#1006).
   */
  edit(fields: Partial<ConnectionSettings>): void {
    this.#apply({ ...this.#settings, ...fields }, unchanged);
  }

  /**
   * Pairs with one machine, which ADDS it to what this app reaches.
   *
   * One phone reaches several computers: a machine paired earlier stays in the roster until it is removed on purpose, and
   * removal is its own act rather than a side effect of pairing again (#942).
   */
  pair(settings: ConnectionSettings, opened?: OpenConnection): void {
    // The name belongs to the host that said it (#496), so the machine just paired starts without one and its own hello
    // fills it in.
    const paired: MemberTarget = {
      hostId: settings.hostId,
      hostName: "",
      hostKey: settings.hostKey,
      directUrl: settings.directUrl,
    };
    const added: RosterEdit = (members) => [...members.filter((member) => member.hostId !== paired.hostId), paired];
    // The store runs on the relay this build may dial (#452); a session the pairing proved on another relay is not one it
    // could carry on after a drop, so it is closed and the machine dialled once on its own relay instead (#3458).
    const carried = lockRelay(settings).relayUrl === settings.relayUrl ? opened : undefined;
    if (carried === undefined) opened?.connection.close();
    this.#apply({ ...settings, hostName: "", members: this.#settings.members }, added, carried);
  }

  /** `opened` is a session to the selected member that pairing already proved: its store runs on it instead of dialing. */
  #apply(settings: ConnectionSettings, roster: RosterEdit, opened?: OpenConnection): void {
    this.#selection = undefined;
    this.#standIn = undefined;
    this.#save(settings, roster);
    // A settings change is the app asking to dial with them, which is how the boot path replaces a stale saved port. Members that
    // already dialled are left alone; one that was stopped (by `restoring()`) is dialled again, which is the boot case where the
    // endpoint never changed and nothing else would start it (review of #994).
    this.#running = true;
    this.#sync(opened);
    this.#startAll();
    this.#notify();
  }

  /**
   * Takes `settings` with `roster` made on them, and saves them with `roster` made on the machines storage holds now:
   * another open window may have paired one since this window read them, and a write from here must not unpair it.
   */
  #save(settings: ConnectionSettings, roster: RosterEdit = unchanged): void {
    const saved = this.#kept ? savedMembers() : null;
    this.#settings = normalizeSettings({ ...settings, members: roster(settings.members) });
    this.#kept = saveSettings({ ...this.#settings, members: saved === null ? this.#settings.members : roster(saved) });
  }

  /** Shows another member's connection without touching any connection: the others stay open while this app looks elsewhere. */
  select(hostId: string): void {
    const target = this.#targets.get(hostId);
    if (target === undefined) return;
    // A pick ends any stand-in: picking the machine standing in keeps it, picking the chosen one shows it again.
    const stoodIn = this.#standIn !== undefined;
    this.#standIn = undefined;
    if (hostId === this.#chosenId()) {
      if (!stoodIn) return;
      this.#syncSelection();
      this.#wakeIfOffline(hostId);
      this.#notify();
      return;
    }
    if (!this.#settings.members.some((member) => member.hostId === hostId)) {
      this.#selection = hostId;
      this.#syncSelection();
      this.#wakeIfOffline(hostId);
      this.#notify();
      return;
    }
    this.#selection = undefined;
    this.#save({
      ...this.#settings,
      hostId: target.hostId,
      hostName: target.hostName,
      hostKey: target.hostKey,
      directUrl: target.directUrl,
    });
    this.#syncSelection();
    this.#wakeIfOffline(hostId);
    this.#notify();
  }

  /**
   * Begins dialling every member that is not open or connecting.
   *
   * This is also the "Try now" the first-connect screen offers, which means retry every member that failed: with the started set
   * left in place a member that had already dialled was skipped and the button did nothing (caught by first-connect-offline in
   * CI). A member that is open or mid-connect is left alone, because its store's `start()` stops it first: an open session would
   * close and a connecting one would go back to its first attempt (#1005).
   */
  start(): void {
    this.#running = true;
    for (const [hostId, store] of this.#stores) {
      const phase = store.state.phase;
      if (phase !== "open" && phase !== "connecting") this.#started.delete(hostId);
    }
    this.#startAll();
  }

  /** Starts every member that has not been started yet; a member already dialling keeps its connection. */
  #startAll(): void {
    for (const [hostId, store] of this.#stores) {
      if (this.#started.has(hostId)) continue;
      this.#started.add(hostId);
      store.start();
    }
  }

  /** The desktop app restarting this computer's own host: only the member on loopback is affected, and it will be dialled again. */
  restoring(): void {
    // The store stops itself; this records that it must be dialled again by the settings the boot path hands over next. Only that
    // member is forgotten: the next settings change starts every member not in the set, and `start()` on an open store closes it
    // (#1140). A member standing in for this computer's host is not it.
    const store = this.#chosen();
    if (store === undefined) return;
    for (const [hostId, held] of this.#stores) if (held === store) this.#started.delete(hostId);
    store.restoring();
  }

  restartsLocalHost(starter: LocalHostStarter): void {
    this.#localHost = starter;
    for (const store of this.#stores.values()) store.restartsLocalHost(starter);
  }

  hostStartFailed(failure: HostStartFailure): void {
    this.#chosen()?.hostStartFailed(failure);
  }

  stop(): void {
    this.#running = false;
    this.#started.clear();
    for (const store of this.#stores.values()) store.stop();
  }

  /** Retries one member: the row a person clicked, not every connection this app holds. */
  retry(hostId: string): void {
    this.#stores.get(hostId)?.retryNow();
  }

  /**
   * Another online peer signaled that `hostId` is back (presence / connected line in its mesh status): wake a failed or
   * resuming member immediately (0 ms) instead of waiting out its background offline backoff. Ignored while hidden.
   */
  signalPresence(hostId: string): void {
    if (pageHidden(this.#sight)) return;
    this.#wakeIfOffline(hostId);
  }

  retryNow(): void {
    for (const store of this.#stores.values()) store.retryNow();
  }

  #wakeIfOffline(hostId: string): void {
    const store = this.#stores.get(hostId);
    if (store === undefined) return;
    const { state } = store;
    if (state.phase === "failed" || (state.phase === "open" && state.resuming === true)) store.retryNow();
  }

  #syncSelection(): void {
    const active = this.selected;
    for (const store of this.#stores.values()) store.setSelected?.(store === active);
  }

  /** The members this app dials: the roster, plus the selected host when the two disagree so it is never left unreachable. */
  #roster(): readonly MemberTarget[] {
    const paired = this.#pairedRoster();
    return [...paired, ...this.#view.filter((view) => !paired.some((member) => member.hostId === view.hostId))];
  }

  #pairedRoster(): readonly MemberTarget[] {
    const { members, hostId, hostName, hostKey, directUrl } = this.#settings;
    const selected: MemberTarget = { hostId, hostName, hostKey, directUrl };
    if (members.length > 0) {
      return hostId !== "" && !members.some((member) => member.hostId === hostId) ? [selected, ...members] : members;
    }
    // No roster yet: this computer's own host over loopback is the one machine there is. In relay mode with nothing paired
    // there is nothing to dial at all.
    return hostId === "" && this.#settings.mode !== "loopback" ? [] : [selected];
  }

  /** `opened` goes to the selected member's store, which then runs on it and dials nothing; unused, it is closed. */
  #sync(opened?: OpenConnection): void {
    const roster = this.#roster();
    const keep = new Set(roster.map((member) => member.hostId));
    const rekeyed = this.#rekeyThisComputer(keep);
    for (const [hostId, unsubscribe] of this.#unsubscribes) {
      if (keep.has(hostId)) continue;
      unsubscribe();
      this.#unsubscribes.delete(hostId);
      this.#stores.get(hostId)?.stop();
      this.#stores.delete(hostId);
      this.#started.delete(hostId);
      this.#targets.delete(hostId);
    }
    // The store the proved session goes to, adopted once every store is listened to: its first open must reach #onMember.
    let adoption: (() => void) | undefined;
    for (const member of roster) {
      const existing = this.#stores.get(member.hostId);
      this.#targets.set(member.hostId, member);
      const proved = member.hostId === this.#settings.hostId ? opened : undefined;
      if (existing !== undefined) {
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
      this.#stores.set(member.hostId, store);
      if (proved !== undefined) adoption = () => store.adopt(proved);
    }
    this.#syncSelection();
    if (adoption === undefined) return opened?.connection.close();
    this.#started.add(this.#settings.hostId);
    adoption();
  }

  /**
   * One member's settings as its store holds them: the shared ones, with that member's own address and a roster of just
   * itself, on the relay this build may dial. Comparing a store with anything else would see a change on every sync.
   */
  #scoped(member: MemberTarget): ConnectionSettings {
    const learned = !this.#pairedRoster().some((paired) => paired.hostId === member.hostId);
    return lockRelay(scopedSettings(this.#settings, member, learned));
  }

  /**
   * This computer's own host is dialled over loopback before its id is known, under `""`. Recording the id moves that
   * store to it rather than stopping it and dialling again: the session, and every page view on it, stays (#3381).
   * When membership admission published the host as a learned view member just beforehand (`setViewMembers`), that
   * redundant learned store is retired so the live loopback store takes its place. Returns the id moved to, if any.
   */
  #rekeyThisComputer(keep: ReadonlySet<string>): string | undefined {
    const { mode, hostId } = this.#settings;
    const store = this.#stores.get("");
    if (mode !== "loopback" || hostId === "" || store === undefined) return undefined;
    if (keep.has("") || !keep.has(hostId)) return undefined;
    const learned = this.#stores.get(hostId);
    if (learned !== undefined) {
      if (learned.settings.viewMember !== true) return undefined;
      this.#unsubscribes.get(hostId)?.();
      this.#unsubscribes.delete(hostId);
      learned.stop();
      this.#stores.delete(hostId);
      this.#started.delete(hostId);
      this.#targets.delete(hostId);
      this.#lastSeen.delete(hostId);
    }
    this.#unsubscribes.get("")?.();
    this.#unsubscribes.delete("");
    this.#stores.delete("");
    this.#targets.delete("");
    this.#stores.set(hostId, store);
    this.#unsubscribes.set(
      hostId,
      store.subscribe(() => this.#onMember(hostId, store)),
    );
    if (this.#started.delete("")) this.#started.add(hostId);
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
    const chosenId = this.#selection ?? this.#settings.hostId;
    store.setSelected?.(chosenId === "" ? this.#stores.size === 0 : member.hostId === chosenId);
    if (this.#localHost !== null) store.restartsLocalHost(this.#localHost);
    if (!adopting && this.#running) {
      this.#started.add(member.hostId);
      store.start();
    }
    this.#unsubscribes.set(
      member.hostId,
      store.subscribe(() => this.#onMember(member.hostId, store)),
    );
    return store;
  }

  /**
   * A member names itself as it answers, and that name is the only way to label it while it is down (#496). The name arrives on
   * the member's own store, so it is folded back into the roster and saved here, the one place the roster is written.
   */
  /**
   * A member reported a change. The name it answers with is folded into the roster, and the shown machine moves off one this
   * app has not reached since it started.
   *
   * A store holds a one-member roster, so the rotation inside `ConnectionStore` cannot run for it: without this a start whose
   * saved machine is down would show nothing while the others were open (review of #994). A machine that was reached is the
   * one the person is looking at, so its drop never moves them to another: its workspace stays, saying it reconnects (#2464).
   */
  #onMember(hostId: string, store: MemberConnection): void {
    if (store.state.phase === "open") this.#lastSeen.set(hostId, Date.now());
    // A restarted local host rotates both values. A later membership sync must compare against that endpoint,
    // not redial the dead one and discard the workspace while its replacement is starting.
    const { mode, loopbackUrl, token } = store.settings;
    if (
      hostId === this.#settings.hostId &&
      mode === "loopback" &&
      this.#settings.mode === "loopback" &&
      (loopbackUrl !== this.#settings.loopbackUrl || token !== this.#settings.token)
    ) {
      this.#save({ ...this.#settings, loopbackUrl, token });
    }
    this.#adoptName(hostId, store);
    if (this.#standIn !== undefined && this.#chosen()?.state.phase === "open") {
      this.#standIn = undefined;
      this.#syncSelection();
    }
    this.#failOver();
    // One notification for both: a reader must see the new selection, not the dead machine the name update was about.
    this.#notify();
  }

  #failOver(): void {
    const current = this.selected;
    if (current === undefined) return;
    const phase = current.state.phase;
    if (phase === "open" || phase === "connecting") return;
    const shown = [...this.#stores.entries()].find(([, store]) => store === current)?.[0];
    if (shown !== undefined && this.#lastSeen.has(shown)) return;
    // A space or terminal the address names is on this machine and no other: wait for it while a retry can bring it back.
    if (this.#holdsPlace() && current.state.phase === "failed" && current.state.retryInMs !== null) return;
    const live = [...this.#stores.entries()].find(([, store]) => store.state.phase === "open");
    if (live === undefined) return;
    const [hostId] = live;
    if (!this.#targets.has(hostId) || hostId === this.settings.hostId) return;
    // Shown in its place, not chosen: the chosen member is shown again once it opens (#3633).
    this.#standIn = hostId;
    this.#syncSelection();
  }

  #adoptName(hostId: string, store: MemberConnection): void {
    const name = store.settings.hostName;
    const target = this.#targets.get(hostId);
    // Loopback is one gateway for every member, so the hello that answers says nothing about which member replied: adopting it
    // would rename every machine after the one local host.
    if (store.settings.mode === "loopback") return;
    if (store.settings.viewMember === true) return;
    if (target === undefined || name === "" || name === target.hostName) return;
    const renamed: MemberTarget = { ...target, hostName: name };
    this.#targets.set(hostId, renamed);
    const selected = this.#settings.hostId === hostId ? { hostName: name } : {};
    this.#save({ ...this.#settings, ...selected }, (members) =>
      members.map((member) => (member.hostId === hostId ? { ...member, hostName: name } : member)),
    );
  }

  #refresh(): void {
    const selected =
      (this.#standIn === undefined ? undefined : this.#targets.get(this.#standIn)) ??
      this.#targets.get(this.#chosenId()) ??
      this.#targets.values().next().value;
    const learned = selected !== undefined && !this.#pairedRoster().some((paired) => paired.hostId === selected.hostId);
    this.#visibleSettings =
      selected === undefined || selected.hostId === this.#settings.hostId
        ? this.#settings
        : shownSettings(this.#settings, selected, learned);
    this.#snapshot = [...this.#targets.values()].map((target) =>
      Object.assign(
        {
          target,
          state: this.#stores.get(target.hostId)?.state ?? UNSET,
        },
        this.#lastSeen.has(target.hostId) ? { lastSeen: this.#lastSeen.get(target.hostId) } : {},
      ),
    );
  }

  #notify(): void {
    this.#refresh();
    for (const listener of this.#listeners) listener();
  }
}
