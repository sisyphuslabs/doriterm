import type { ByteLink } from "@doriface/client";
import { CloseCode, type SecureSession, SecureLinkError } from "@doriface/crypto";
import { jittered } from "@doriface/relay-client";
import { isHostOffline } from "./host-failure.ts";
import { recordRelayLink } from "./relay-stall-probe.ts";
import { pageHidden, type ReconnectSight, watchReconnectVisibility } from "./visibility-watch.ts";

/** A session the store can carry on over a new socket (contract v1.11): the session, and how to dial that socket. */
export interface ResumableSession {
  readonly secure: SecureSession;
  /** A fresh socket to the same host on the same path: the relay session's dial, or the direct address's. */
  readonly redial: (signal: AbortSignal) => Promise<ByteLink>;
}

/**
 * How long a visible page dials a detached session, from the drop or from its latest wake, before the store gives it up
 * and opens a new one. A phone that drops in the background dials while it can, and no one is waiting on it there: a
 * hidden page never gives the session up, and a wake gives the budget back whole (#2853). Whether the session is still
 * there is the host's to say (its own window after it noticed the drop, docs/transport.md).
 */
export const RESUME_BUDGET_MS = 60_000;
/**
 * The waits between resume dials: short, since each dial is itself bounded, and cut short by a wake. The first second is
 * dialed at 250, 500 and 1000 ms, so a link back from a sub-second blip is found before the page says anything about it
 * (#2853). No wait is longer than 3 s, so a link back after a longer outage is found within 3 s and the reason the page
 * shows clears with it (#2928). What a dial costs the relay is bounded across the page by relay-dial-budget.ts.
 */
export const RESUME_BACKOFF_MS = [250, 250, 500, 1_000, 2_000, 3_000] as const;
/** The ladder's last step, the wait every later dial keeps. */
const [, , , , , LONGEST_WAIT_MS] = RESUME_BACKOFF_MS;
/**
 * The waits after the relay answers 4404 HostOffline, one step per 4404 in a row, jittered (#3584). The relay holds a dial
 * for 5 s while a host redials, so a 4404 says the host has been gone longer than a blip: dialing it every 3 s for the
 * whole budget cost ~20 relay upgrades a drop. A wake still dials at once.
 */
export const RESUME_OFFLINE_BACKOFF_MS = [3_000, 5_000, 10_000] as const;

export interface ResumeHooks {
  /** The session is being carried on (true) or is carried on or given up (false). */
  readonly resuming: (on: boolean) => void;
  /** The session was carried on over a new socket (just before `resuming(false)`); a session given up never says so. */
  readonly carried?: (() => void) | undefined;
  /** A dial or resume failed and another follows: why, so the page can say the host is not back yet. */
  readonly failed?: ((error: Error) => void) | undefined;
  readonly log?: ((line: string) => void) | undefined;
  readonly now?: (() => number) | undefined;
  /** Whether the page is in the background now; the document's own visibility unless a test passes another. */
  readonly hidden?: (() => boolean) | undefined;
  /** Page visibility and window wake signals (matches `poll-while-visible.ts`); defaults to global `document`/`window`. */
  readonly sight?: ReconnectSight | undefined;
  /** Jitters the waits after a 4404; `Math.random` unless a test passes another. */
  readonly random?: (() => number) | undefined;
}

/**
 * Why a connection dropped after its session could not be carried on: the store reconnects as before, and the
 * workspace says that its terminals were redrawn, since the old screen is replaced rather than continued.
 */
export class ResumeAbandonedError extends SecureLinkError {
  constructor(last: unknown) {
    super(CloseCode.IdleTimeout, `could not resume the session: ${message(last)}`, { cause: last });
  }
}

/**
 * A refusal a later dial cannot change: the host no longer knows this device, or it does not hold this session or
 * cannot join its position (4413), so the store opens a new session at once instead of dialing out the budget.
 */
const isFinal = (error: unknown): boolean =>
  error instanceof Error &&
  "code" in error &&
  (error.code === CloseCode.UnknownDevice ||
    error.code === CloseCode.ResumeRefused ||
    // A host from before resume (contract v1.11) refuses the request as an unknown session kind, and a reply that is no
    // resume answer fails the same way: another dial meets the same host, so the store opens a new session at once.
    error.code === CloseCode.CryptoFailure);

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Why a dial in flight was abandoned: the page woke and a fresh dial replaces it at once. */
const WOKE = new Error("the page woke");

/**
 * Carries a detached session on: dials the host again and resumes the session over the new socket, again after a
 * backoff while that fails, until it succeeds or the budget runs out. Giving up abandons the session with the last
 * failure, which drops the connection the way a dropped link did before, so the store reconnects as it always has.
 */
export class SessionResumer {
  readonly #session: ResumableSession;
  readonly #hooks: ResumeHooks;
  readonly #budgetMs: number;
  #abort: AbortController | null = null;
  #wake: (() => void) | null = null;
  #cancelTimer: (() => void) | null = null;
  #unwatch: (() => void) | null = null;
  #paused = false;
  #forcedWake = false;
  #wokeThisTick = false;
  #running = false;
  #stopped = false;
  /** When the budget started: the drop, or the page's latest wake. */
  #since = 0;
  /** 4404s in a row since the drop or the latest wake, walking {@link RESUME_OFFLINE_BACKOFF_MS}. */
  #offlineStreak = 0;

  constructor(session: ResumableSession, hooks: ResumeHooks, budgetMs = RESUME_BUDGET_MS) {
    this.#session = session;
    this.#hooks = hooks;
    this.#budgetMs = budgetMs;
  }

  get active(): boolean {
    return this.#running;
  }

  /** The session detached for `reason`: dials until it is carried on or the budget is spent. */
  start(reason: Error): void {
    if (this.#running || this.#stopped || this.#session.secure.closed) return;
    this.#running = true;
    this.#hooks.log?.(`session detached (${reason.message}); resuming`);
    this.#hooks.resuming(true);
    void this.#run(reason);
  }

  /**
   * The page can work again: a wait between dials ends now, a dial in flight is replaced by a fresh one, and the budget
   * starts again, since the time the page could not work was not the resume's to spend.
   */
  now(): void {
    if (!this.#running || this.#stopped || this.#wokeThisTick) return;
    this.#markWokeThisTick();
    this.#paused = false;
    this.#forcedWake = true;
    this.#since = (this.#hooks.now ?? Date.now)();
    this.#offlineStreak = 0;
    this.#wake?.();
    this.#abort?.abort(WOKE);
  }

  /** The store is closing the connection: nothing more is dialed. */
  stop(): void {
    this.#stopped = true;
    this.#clearWatch();
    this.#cancelTimer?.();
    this.#cancelTimer = null;
    this.#paused = false;
    this.#abort?.abort(new Error("stopped"));
    this.#wake?.();
    this.#end();
  }

  #isHidden(): boolean {
    return (this.#hooks.hidden?.() ?? false) || pageHidden(this.#hooks.sight);
  }

  #markWokeThisTick(): void {
    this.#wokeThisTick = true;
    queueMicrotask(() => {
      this.#wokeThisTick = false;
    });
  }

  #clearWatch(): void {
    this.#unwatch?.();
    this.#unwatch = null;
  }

  #pauseTimer(): void {
    if (this.#cancelTimer === null) return;
    this.#cancelTimer();
    this.#cancelTimer = null;
    this.#paused = true;
  }

  #onWake(trigger: "visible" | "focus" | "online"): void {
    if (!this.#running || this.#stopped) return;
    if (!this.#paused && trigger !== "online" && !(trigger === "visible" && this.#wake !== null)) return;
    this.#paused = false;
    if (trigger === "focus") this.#forcedWake = true;
    this.#since = (this.#hooks.now ?? Date.now)();
    this.#offlineStreak = 0;
    this.#markWokeThisTick();
    this.#wake?.();
  }

  async #run(reason: Error): Promise<void> {
    const now = this.#hooks.now ?? Date.now;
    this.#since = now();
    let last: unknown = reason;
    this.#offlineStreak = 0;
    this.#unwatch = watchReconnectVisibility(
      {
        onHidden: () => this.#pauseTimer(),
        onResume: (trigger) => this.#onWake(trigger),
      },
      this.#hooks.sight,
    );
    try {
      for (let attempt = 0; !this.#stopped; attempt += 1) {
        const secure = this.#session.secure;
        if (secure.closed) return this.#end();
        if (!secure.detached) return this.#carriedOn();
        if (this.#isHidden() && !this.#forcedWake) {
          // Hidden tabs pause offline resume loops instead of dialing every 3 s forever; a wake dials immediately (0 ms).
          // oxlint-disable-next-line no-await-in-loop -- parked while the page is hidden
          await this.#waitUntilVisible();
          if (this.#stopped) return;
          this.#since = now();
          attempt -= 1;
          continue;
        }
        this.#forcedWake = false;
        const abort = new AbortController();
        this.#abort = abort;
        try {
          // oxlint-disable-next-line no-await-in-loop -- dials run one after another, each after its backoff
          const link = await this.#session.redial(abort.signal);
          recordRelayLink(link);
          if (abort.signal.aborted) {
            link.close();
            throw abort.signal.reason;
          }
          const closeOnAbort = (): void => link.close();
          abort.signal.addEventListener("abort", closeOnAbort, { once: true });
          try {
            // oxlint-disable-next-line no-await-in-loop -- the resume on this dial's socket, before the next dial
            await secure.resume(link);
          } finally {
            abort.signal.removeEventListener("abort", closeOnAbort);
          }
          return this.#carriedOn();
        } catch (error) {
          if (this.#stopped) return;
          // A dial or resume the wake replaced is no failure: the next one goes at once.
          if (error === WOKE || (abort.signal.aborted && abort.signal.reason === WOKE)) {
            attempt -= 1;
            continue;
          }
          last = error;
          if (isFinal(error)) break;
          // Only a page someone is looking at spends the budget; a hidden one pauses until it wakes.
          if (!this.#isHidden() && now() - this.#since >= this.#budgetMs) break;
          this.#hooks.log?.(`resume attempt ${attempt + 1} failed: ${message(error)}`);
          this.#hooks.failed?.(error instanceof Error ? error : new Error(String(error)));
          if (this.#isHidden()) {
            // oxlint-disable-next-line no-await-in-loop -- parked while the page is hidden
            await this.#waitUntilVisible();
            if (this.#stopped) return;
            this.#since = now();
          } else {
            this.#offlineStreak = isHostOffline(error) ? this.#offlineStreak + 1 : 0;
            // oxlint-disable-next-line no-await-in-loop -- dials run one after another, each after its backoff
            await this.#wait(this.#waitAfter(attempt));
          }
        } finally {
          if (this.#abort === abort) this.#abort = null;
        }
      }
      if (this.#stopped) return;
      this.#hooks.log?.(`giving the session up: ${message(last)}`);
      this.#end();
      this.#session.secure.abandon(new ResumeAbandonedError(last));
    } finally {
      this.#clearWatch();
    }
  }

  /** The wait before the next dial: the offline ladder while the relay keeps answering 4404, the resume ladder otherwise. */
  #waitAfter(attempt: number): number {
    const streak = this.#offlineStreak;
    if (streak === 0) return RESUME_BACKOFF_MS[Math.min(attempt, RESUME_BACKOFF_MS.length - 1)] ?? LONGEST_WAIT_MS;
    const step = RESUME_OFFLINE_BACKOFF_MS[Math.min(streak - 1, RESUME_OFFLINE_BACKOFF_MS.length - 1)];
    return jittered(step ?? LONGEST_WAIT_MS, this.#hooks.random);
  }

  #carriedOn(): void {
    this.#hooks.log?.("session resumed");
    if (this.#running) this.#hooks.carried?.();
    this.#end();
  }

  #end(): void {
    this.#clearWatch();
    if (!this.#running) return;
    this.#running = false;
    this.#hooks.resuming(false);
  }

  #waitUntilVisible(): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>();
    this.#paused = true;
    const done = (): void => {
      this.#paused = false;
      resolve();
    };
    this.#wake = done;
    return promise.finally(() => {
      if (this.#wake === done) this.#wake = null;
    });
  }

  #wait(ms: number): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = (): void => clearTimeout(timer);
    const done = (): void => {
      cancel();
      if (this.#cancelTimer === cancel) this.#cancelTimer = null;
      this.#paused = false;
      resolve();
    };
    timer = setTimeout(done, ms);
    this.#cancelTimer = cancel;
    this.#wake = done;
    return promise.finally(() => {
      if (this.#wake === done) this.#wake = null;
      if (this.#cancelTimer === cancel) this.#cancelTimer = null;
    });
  }
}
