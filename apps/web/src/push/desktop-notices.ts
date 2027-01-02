import { machineName } from "../connection/attached-name.ts";
import type { EventFeed, HcConnection } from "@doriface/client";
import {
  coreOfMachine,
  type HcEvent,
  migrateMuted,
  type NoticeContext,
  type PushPrefs,
  type RouteCores,
  NoticeTrigger,
  type NoticeHit,
  messageOf,
} from "@doriface/protocol";
import { type ConnectionState, connectionStore } from "../connection/store.ts";
import { type NoticeBridge, noticeBridge, permissionOf } from "./notice-bridge.ts";
import { wanted } from "./notice-wanted.ts";
import type { NoticeStep, PushView } from "./push-settings.ts";
import { describeHit } from "./describe-hit.ts";
import { CoreIds } from "./core-ids.ts";
import { DESKTOP_NOTICES_KEY, type NoticeStorage, parseSavedNotices, type SavedNotices } from "./saved-notices.ts";
import { guardedLocalStorage } from "../storage/guarded.ts";
import { REFUSAL_REPORT_MS, retryDelay, type Schedule, timers } from "./notice-timing.ts";
import { testRefusal } from "./test-refusal.ts";
import { Listeners } from "../storage/listeners.ts";

export interface DesktopNoticesOptions {
  readonly bridge: NoticeBridge;
  readonly storage: NoticeStorage;
  readonly connection: Pick<typeof connectionStore, "state" | "subscribe">;
  /** The connected host as people name it, for a notice about one of its own terminals; empty when it has none. */
  readonly hostName?: () => string;
  readonly now?: () => number;
  readonly schedule?: Schedule;
}

/**
 * Settings > Notifications in the desktop app: native notifications from this app's own event feed, on the same
 * triggers, kinds and machine mutes as web push. They come while the app runs, its window in the background or hidden.
 */
export class DesktopNotices {
  readonly #options: DesktopNoticesOptions;
  readonly #listeners = new Listeners();
  readonly #trigger = new NoticeTrigger();
  #view: PushView;
  #connection: HcConnection | null = null;
  #feed: EventFeed | undefined;
  #opening: Promise<void> | undefined;
  #shown: string | null = null;
  #attempts = 0;
  #pendingRetry: (() => void) | null = null;
  #refusalReportedAt: number | null = null;
  readonly #cores = new CoreIds(
    (connection) => this.#connection === connection,
    (cores) => this.#coresRead(cores),
  );
  /** Notices show in the order the feed told them, each after the one before, whatever their lookups take. */
  #shows: Promise<void> = Promise.resolve();

  constructor(options: DesktopNoticesOptions) {
    this.#options = options;
    const saved = parseSavedNotices(options.storage.getItem(DESKTOP_NOTICES_KEY));
    this.#view = {
      support: "supported",
      permission: null,
      busy: null,
      error: null,
      tested: false,
      retry: null,
      waiting: null,
      ...saved,
    };
    options.connection.subscribe(() => this.#follow());
    this.#follow();
  }

  readonly subscribe = this.#listeners.subscribe;

  get view(): PushView {
    return this.#view;
  }

  /** Reads what this system can show and whether it allows this app to; never asks, the OS does at the first notice. */
  async load(): Promise<void> {
    await this.#run("check-again", "read the notification settings", async () => {
      const [supported, authorization] = await Promise.all([
        this.#options.bridge.supported(),
        this.#options.bridge.permission(),
      ]);
      this.#set({ support: supported ? "supported" : "desktop-app", permission: permissionOf(authorization) });
    });
  }

  async turnOn(): Promise<void> {
    this.#save({ on: true });
  }

  async turnOff(): Promise<void> {
    this.#save({ on: false, tested: false });
  }

  async setPrefs(prefs: PushPrefs): Promise<void> {
    this.#save({ prefs });
    this.#count();
  }

  /** Shows a test notice only past the gates an agent's notice passes, so a pass means one would show. */
  async test(): Promise<void> {
    await this.#run("test", "send a test notification", async () => {
      await this.#opening;
      const refusal = testRefusal({
        view: this.#view,
        following: this.#feed !== undefined,
        machines: this.#trigger.machines(),
        cores: this.#cores.known,
        hostName: () => this.#hostName(),
      });
      if (refusal !== undefined) throw new Error(refusal);
      const answer = await this.#options.bridge.show({ kind: "test", terminal: null });
      if (!answer.accepted) throw new Error(answer.reason);
      this.#set({ tested: true });
    });
  }

  /** The connected host's core as its hello names it: the machine the feed gives no name. */
  #hostName(): string {
    const state = this.#options.connection.state;
    return state.phase === "open" ? machineName(state.connection) : "the host";
  }

  /** The pane this window shows focused and visible, or null: no notification comes about it. */
  focus(terminal: string | null): void {
    this.#shown = terminal;
  }

  #now(): number {
    return (this.#options.now ?? Date.now)();
  }

  #heard(event: HcEvent): void {
    const hit = this.#trigger.event(event, this.#now());
    this.#count();
    if (hit === undefined || !this.#view.on || !wanted(hit, this.#view.prefs, this.#shown, this.#cores.known)) return;
    const connection = this.#connection;
    const described =
      connection === null
        ? Promise.resolve(undefined)
        : describeHit(connection, hit, this.#options.hostName?.() ?? "").catch(() => undefined);
    // A machine the ids do not list yet (added since they were read) is looked up before the notice is decided.
    const cores = this.#cores.known;
    const resolved =
      connection === null || (cores !== undefined && coreOfMachine(hit.machine, cores) !== undefined)
        ? undefined
        : this.#cores.read(connection);
    this.#shows = this.#shows.then(async () => {
      await resolved;
      return this.#show(hit, await described);
    });
  }

  /** Keeps mutes saved before #2567 as the ids they meant on this host. */
  #coresRead(cores: RouteCores): void {
    const { prefs } = this.#view;
    const muted = migrateMuted(prefs.muted, cores);
    if (muted.join("\n") !== prefs.muted.join("\n")) this.#save({ prefs: { ...prefs, muted } });
    this.#count();
  }

  /**
   * A notice whose terminal could not be read in time shows all the same, with the fixed text. Turn off, a changed
   * preference or the pane brought into view while it was looked up wins: it shows nothing (#1929).
   */
  async #show(hit: NoticeHit, context: NoticeContext | undefined): Promise<void> {
    if (!this.#view.on || !wanted(hit, this.#view.prefs, this.#shown, this.#cores.known)) return;
    try {
      const answer = await this.#options.bridge.show({
        kind: hit.kind,
        terminal: hit.terminal,
        ...(context === undefined ? {} : { context }),
      });
      if (!answer.accepted) this.#refused(answer.reason);
    } catch (error) {
      this.#refused(messageOf(error));
    }
  }

  #refused(reason: string): void {
    const now = this.#now();
    if (this.#refusalReportedAt !== null && now - this.#refusalReportedAt < REFUSAL_REPORT_MS) return;
    this.#refusalReportedAt = now;
    this.#set({ error: `Could not show a notification. ${reason}` });
  }

  /** How many agents the feed last reported in a state this device asked to hear about; null without a feed. */
  #count(): void {
    const waiting =
      this.#feed === undefined
        ? null
        : this.#trigger.waiting().filter((hit) => wanted(hit, this.#view.prefs, null, this.#cores.known)).length;
    if (waiting !== this.#view.waiting) this.#set({ waiting });
  }

  /** Keeps one event feed open on the live connection while notifications are on, and none otherwise. */
  #follow(): void {
    const state: ConnectionState = this.#options.connection.state;
    const connection = this.#view.on && state.phase === "open" ? state.connection : null;
    if (connection === this.#connection) return;
    const old = this.#feed;
    this.#feed = undefined;
    this.#connection = connection;
    this.#cores.forget();
    this.#stopRetrying();
    old?.close();
    this.#count();
    this.#opening = connection === null ? undefined : this.#attach(connection);
  }

  async #attach(connection: HcConnection): Promise<void> {
    let feed: EventFeed;
    if (this.#cores.known === undefined) void this.#cores.read(connection);
    try {
      feed = await connection.subscribe();
    } catch (error) {
      if (this.#connection === connection) this.#retry(connection, messageOf(error));
      return;
    }
    if (this.#connection !== connection) return feed.close();
    this.#feed = feed;
    this.#stopRetrying();
    this.#trigger.baseline(feed.snapshot.terminals);
    this.#count();
    feed.onSnapshot((snapshot) => {
      this.#trigger.baseline(snapshot.terminals);
      this.#count();
    });
    feed.onEvent((event) => this.#heard(event));
    // A feed that ended while the connection stays (a missed heartbeat) is opened again.
    feed.onClose(() => {
      if (this.#feed !== feed) return;
      this.#feed = undefined;
      this.#connection = null;
      this.#count();
      if (!connection.closed) this.#follow();
    });
  }

  #retry(connection: HcConnection, reason: string): void {
    const inMs = retryDelay(this.#attempts);
    this.#attempts += 1;
    this.#set({ retry: { reason, inMs } });
    this.#pendingRetry = (this.#options.schedule ?? timers)(() => {
      this.#pendingRetry = null;
      if (this.#connection === connection) void this.#attach(connection);
    }, inMs);
  }

  #stopRetrying(): void {
    this.#pendingRetry?.();
    this.#pendingRetry = null;
    this.#attempts = 0;
    if (this.#view.retry !== null) this.#set({ retry: null });
  }

  #save(change: Partial<SavedNotices> & Partial<PushView>): void {
    this.#set(change);
    const { on, prefs } = this.#view;
    this.#options.storage.setItem(DESKTOP_NOTICES_KEY, JSON.stringify({ on, prefs }));
    this.#follow();
  }

  async #run(busy: NoticeStep, what: string, step: () => Promise<void>): Promise<void> {
    this.#set({ busy, error: null });
    try {
      await step();
      this.#set({ busy: null });
    } catch (error) {
      this.#set({ busy: null, error: `Could not ${what}. ${messageOf(error)}` });
    }
  }

  #set(change: Partial<PushView>): void {
    this.#view = { ...this.#view, ...change };
    this.#listeners.notify();
  }
}

const bridge = noticeBridge();

/** The desktop app's notifications; null in a browser, where web push does this. */
export const desktopNotices: DesktopNotices | null =
  bridge === null
    ? null
    : new DesktopNotices({
        bridge,
        storage: guardedLocalStorage(),
        connection: connectionStore,
        hostName: () => connectionStore.settings.hostName,
      });
