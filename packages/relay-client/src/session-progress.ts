import { JITTER_FRACTION, SLOWEST_REDIAL_MS } from "./backoff.ts";
import type { SessionLink } from "./session-link.ts";
import type { WakeClock } from "./wake-watch.ts";

// The relay expires an unanswered OPEN after 10 s. Allow a second for transit and scheduling
// skew between the OPEN and CLOSE. A client can also close with 4408, so a code alone is not proof.
const MIN_WAIT_MS = 9_000;
// Match the relay's silent-host observation window. A slow host can answer seconds after two timeouts.
const SILENCE_MS = 60_000;
const MIN_SESSIONS = 3;
// A fault that a new connection does not cure must not cost one every minute.
const MAX_SILENCE_MS = 1_800_000;
// Two timeouts belong together when even our slowest client can have made both: its longest wait, the 10 s its next
// session then has, and as long again for its dial.
const APART_MS = SLOWEST_REDIAL_MS * (1 + JITTER_FRACTION) + 20_000;

/** Progress of new sessions on an uplink (#4095). A pong establishes only that the relay still answers. */
export class SessionProgress {
  readonly #clock: Pick<WakeClock, "mono">;
  readonly #requests = new WeakMap<SessionLink, number>();
  #unanswered = 0;
  #first = 0;
  #last = 0;
  /** How long the host must be silent before its next redial: doubled by each one that did not help. */
  #needed = SILENCE_MS;

  constructor(clock: Pick<WakeClock, "mono">) {
    this.#clock = clock;
  }

  /** A new connection has to show its own silence. */
  connected(): void {
    this.#unanswered = 0;
  }

  requested(session: SessionLink): void {
    if (!this.#requests.has(session)) this.#requests.set(session, this.#clock.mono());
  }

  answered(): void {
    this.#unanswered = 0;
    this.#needed = SILENCE_MS;
  }

  /**
   * A relay timeout after a real request: why the host should redial now, or undefined. An OPEN alone can be an
   * abandoned connection race.
   */
  stalled(session: SessionLink): string | undefined {
    const sent = this.#requests.get(session);
    const now = this.#clock.mono();
    if (sent === undefined || now - sent < MIN_WAIT_MS) return undefined;
    if (this.#unanswered === 0 || now - this.#last > APART_MS) {
      this.#unanswered = 0;
      this.#first = now;
    }
    this.#unanswered += 1;
    this.#last = now;
    const silent = now - this.#first;
    if (this.#unanswered < MIN_SESSIONS || silent < this.#needed) return undefined;
    const again = this.#needed > SILENCE_MS ? "; the last redial did not help" : "";
    this.#needed = Math.min(this.#needed * 2, MAX_SILENCE_MS);
    return `no host answer to ${this.#unanswered} new sessions in ${Math.round(silent / 1000)} s${again}`;
  }
}
