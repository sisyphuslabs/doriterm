import type { HcConnection } from "@doriface/client";
import type { HostStartFailure } from "../desktop/bridge.ts";
import { Listeners } from "../storage/listeners.ts";
import type { OpenConnection } from "./open-connection.ts";
import { HeldMembers, type Member, type MemberConnection, type StoreFactory } from "./held-members.ts";
import { shownSettings } from "./member-scope.ts";
import { placeInAddress } from "./place-in-address.ts";
import { type RosterEdit, SavedRoster, unchanged } from "./saved-roster.ts";
import { type ConnectionSettings, lockRelay, type MemberTarget } from "./settings.ts";
import type { ConnectionState, LocalHostStarter } from "./store.ts";
import { pageHidden, type ReconnectSight } from "./visibility-watch.ts";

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
  readonly #saved: SavedRoster;
  #view: readonly MemberTarget[] = [];
  #selection: string | undefined;
  /**
   * A member shown in place of the chosen one (`#chosenId`) while that one has not been reached since the start (`#failOver`).
   * It is never the person's choice: the chosen member is shown again as soon as it opens, so a joined machine that
   * answered first at boot does not keep this computer's own host out of view for the session (#3633).
   */
  #standIn: string | undefined;
  #visibleSettings: ConnectionSettings | undefined;
  readonly #sight: ReconnectSight | undefined;
  readonly #holdsPlace: () => boolean;
  readonly #members: HeldMembers;
  readonly #listeners = new Listeners();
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
    this.#saved = new SavedRoster(settings);
    this.#members = new HeldMembers(this.#saved, make, {
      chosenId: () => this.#chosenId(),
      shown: () => this.selected,
      changed: (hostId, store) => this.#onMember(hostId, store),
    });
    this.#sight = sight;
    this.#holdsPlace = holdsPlace;
    this.#sync();
    this.#refresh();
  }

  get settings(): ConnectionSettings {
    return this.#visibleSettings ?? this.#saved.settings;
  }

  /** The selected member's connection, which is the one the workspace shows: the saved selection, or the first member. */
  get selected(): MemberConnection | undefined {
    return this.#shown()?.store;
  }

  /** The member the person chose (or the boot did), whatever stands in for it meanwhile. */
  #chosenId(): string {
    return this.#selection ?? this.#saved.settings.hostId;
  }

  #shown(): Member | undefined {
    return this.#members.get(this.#standIn) ?? this.#chosen();
  }

  #chosen(): Member | undefined {
    const chosen = this.#members.get(this.#chosenId());
    if (chosen !== undefined) return chosen;
    // A saved selection the roster does not hold cannot be dialled, and reporting it as unset would make every screen read "not
    // connected" while members are up. The first member answers for it until the person picks another.
    return this.#members.all().next().value;
  }

  get state(): ConnectionState {
    return this.selected?.state ?? UNSET;
  }

  readonly subscribe = this.#listeners.subscribe;

  /** Every member and its own connection state, for a list that marks one machine offline instead of the whole app. */
  entries(): readonly MemberEntry[] {
    return this.#snapshot;
  }

  /** Verified view targets are ephemeral: only the bundle persists them, never the pairing settings. */
  setViewMembers(members: readonly MemberTarget[]): void {
    this.#view = members.map((member) => ({ ...member, directUrl: "" }));
    this.#sync();
    if (this.#selection !== undefined && !this.#members.has(this.#selection)) this.#selection = undefined;
    if (this.#standIn !== undefined && !this.#members.has(this.#standIn)) this.#standIn = undefined;
    this.#members.markShown();
    if (this.#members.running) this.#members.startNew();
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
    this.#apply({ ...this.#saved.settings, ...fields }, unchanged);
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
    this.#apply({ ...settings, hostName: "", members: this.#saved.settings.members }, added, carried);
  }

  /** `opened` is a session to the selected member that pairing already proved: its store runs on it instead of dialing. */
  #apply(settings: ConnectionSettings, roster: RosterEdit, opened?: OpenConnection): void {
    this.#selection = undefined;
    this.#standIn = undefined;
    this.#saved.save(settings, roster);
    // A settings change is the app asking to dial with them, which is how the boot path replaces a stale saved port. Members that
    // already dialled are left alone; one that was stopped (by `restoring()`) is dialled again, which is the boot case where the
    // endpoint never changed and nothing else would start it (review of #994).
    this.#members.begin();
    this.#sync(opened);
    this.#members.startNew();
    this.#notify();
  }

  /** Shows another member's connection without touching any connection: the others stay open while this app looks elsewhere. */
  select(hostId: string): void {
    const target = this.#members.get(hostId)?.target;
    if (target === undefined) return;
    // A pick ends any stand-in: picking the machine standing in keeps it, picking the chosen one shows it again.
    const stoodIn = this.#standIn !== undefined;
    this.#standIn = undefined;
    if (hostId === this.#chosenId()) {
      if (!stoodIn) return;
      this.#members.markShown();
      this.#wakeIfOffline(hostId);
      this.#notify();
      return;
    }
    if (!this.#saved.settings.members.some((member) => member.hostId === hostId)) {
      this.#selection = hostId;
      this.#members.markShown();
      this.#wakeIfOffline(hostId);
      this.#notify();
      return;
    }
    this.#selection = undefined;
    this.#saved.save({
      ...this.#saved.settings,
      hostId: target.hostId,
      hostName: target.hostName,
      hostKey: target.hostKey,
      directUrl: target.directUrl,
    });
    this.#members.markShown();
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
    this.#members.start();
  }

  /** The desktop app restarting this computer's own host: only the member on loopback is affected, and it will be dialled again. */
  restoring(): void {
    // The store stops itself; this records that it must be dialled again by the settings the boot path hands over next. Only that
    // member is forgotten: the next settings change starts every member not in the set, and `start()` on an open store closes it
    // (#1140). A member standing in for this computer's host is not it.
    const member = this.#chosen();
    if (member === undefined) return;
    member.started = false;
    member.store.restoring();
  }

  restartsLocalHost(starter: LocalHostStarter): void {
    this.#members.restartsLocalHost(starter);
  }

  hostStartFailed(failure: HostStartFailure): void {
    this.#chosen()?.store.hostStartFailed(failure);
  }

  /** The chosen machine shows what an earlier page kept of it until it opens (#3232). */
  remember(connection: HcConnection): void {
    this.#chosen()?.store.remember?.(connection);
  }

  stop(): void {
    this.#members.stop();
  }

  /** Retries one member: the row a person clicked, not every connection this app holds. */
  retry(hostId: string): void {
    this.#members.get(hostId)?.store.retryNow();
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
    for (const { store } of this.#members.all()) store.retryNow();
  }

  #wakeIfOffline(hostId: string): void {
    const store = this.#members.get(hostId)?.store;
    if (store === undefined) return;
    const { state } = store;
    if (state.phase === "failed" || (state.phase === "open" && state.resuming === true)) store.retryNow();
  }

  #sync(opened?: OpenConnection): void {
    this.#members.sync(this.#roster(), opened);
  }

  /** The members this app dials: the paired ones and the ones its membership shows. */
  #roster(): readonly MemberTarget[] {
    const paired = this.#saved.paired();
    return [...paired, ...this.#view.filter((view) => !paired.some((member) => member.hostId === view.hostId))];
  }

  /**
   * A member reported a change. The name it answers with is folded into the roster, and the shown machine moves off one this
   * app has not reached since it started.
   *
   * A store holds a one-member roster, so the rotation inside `ConnectionStore` cannot run for it: without this a start whose
   * saved machine is down would show nothing while the others were open (review of #994). A machine that was reached is the
   * one the person is looking at, so its drop never moves them to another: its workspace stays, saying it reconnects (#2464).
   */
  #onMember(hostId: string, store: MemberConnection): void {
    if (store.state.phase === "open") this.#members.reached(hostId);
    // A restarted local host rotates both values. A later membership sync must compare against that endpoint,
    // not redial the dead one and discard the workspace while its replacement is starting.
    const { mode, loopbackUrl, token } = store.settings;
    if (
      hostId === this.#saved.settings.hostId &&
      mode === "loopback" &&
      this.#saved.settings.mode === "loopback" &&
      (loopbackUrl !== this.#saved.settings.loopbackUrl || token !== this.#saved.settings.token)
    ) {
      this.#saved.save({ ...this.#saved.settings, loopbackUrl, token });
    }
    this.#adoptName(hostId, store);
    if (this.#standIn !== undefined && this.#chosen()?.store.state.phase === "open") {
      this.#standIn = undefined;
      this.#members.markShown();
    }
    this.#failOver();
    // One notification for both: a reader must see the new selection, not the dead machine the name update was about.
    this.#notify();
  }

  #failOver(): void {
    const shown = this.#shown();
    if (shown === undefined) return;
    const { state } = shown.store;
    const { phase } = state;
    if (phase === "open" || phase === "connecting") return;
    if (this.#members.seen(shown.target.hostId) !== undefined) return;
    // A space or terminal the address names is on this machine and no other: wait for it while a retry can bring it back.
    if (this.#holdsPlace() && state.phase === "failed" && state.retryInMs !== null) return;
    const live = Array.from(this.#members.all()).find(({ store }) => store.state.phase === "open")?.target.hostId;
    if (live === undefined || live === this.settings.hostId) return;
    // Shown in its place, not chosen: the chosen member is shown again once it opens (#3633).
    this.#standIn = live;
    this.#members.markShown();
  }

  /**
   * A member names itself as it answers, and that name is the only way to label it while it is down (#496). The name arrives on
   * the member's own store, so it is folded back into the roster and saved here.
   */
  #adoptName(hostId: string, store: MemberConnection): void {
    const name = store.settings.hostName;
    const member = this.#members.get(hostId);
    // Loopback is one gateway for every member, so the hello that answers says nothing about which member replied: adopting it
    // would rename every machine after the one local host.
    if (store.settings.mode === "loopback") return;
    if (store.settings.viewMember === true) return;
    if (member === undefined || name === "" || name === member.target.hostName) return;
    member.target = { ...member.target, hostName: name };
    const selected = this.#saved.settings.hostId === hostId ? { hostName: name } : {};
    this.#saved.save({ ...this.#saved.settings, ...selected }, (members) =>
      members.map((paired) => (paired.hostId === hostId ? { ...paired, hostName: name } : paired)),
    );
  }

  #refresh(): void {
    const selected = this.#shown()?.target;
    const learned = selected !== undefined && !this.#saved.isPaired(selected.hostId);
    this.#visibleSettings =
      selected === undefined || selected.hostId === this.#saved.settings.hostId
        ? this.#saved.settings
        : shownSettings(this.#saved.settings, selected, learned);
    this.#snapshot = Array.from(this.#members.all(), ({ target, store }) => {
      const lastSeen = this.#members.seen(target.hostId);
      return lastSeen === undefined ? { target, state: store.state } : { target, state: store.state, lastSeen };
    });
  }

  #notify(): void {
    this.#refresh();
    this.#listeners.notify();
  }
}
