import type { SessionLink } from "./session-link.ts";
import type { WakeClock } from "./wake-watch.ts";

// The relay expires an unanswered OPEN after 10 s. Allow a second for transit and scheduling
// skew between the OPEN and CLOSE. A client can also close with 4408, so a code alone is not proof.
const MIN_WAIT_MS = 9_000;
// Match the relay's silent-host observation window. A slow host can answer seconds after two timeouts.
const SILENCE_MS = 60_000;

/** Progress of new sessions on one uplink (#4095). A pong establishes only that the relay still answers. */
export class SessionProgress {
  readonly #clock: Pick<WakeClock, "mono">;
  readonly #requests = new WeakMap<SessionLink, number>();
  #first: number | undefined;
  #last = 0;

  constructor(clock: Pick<WakeClock, "mono">) {
    this.#clock = clock;
  }

  requested(session: SessionLink): void {
    if (!this.#requests.has(session)) this.#requests.set(session, this.#clock.mono());
  }

  answered(): void {
    this.#first = undefined;
  }

  /** A relay timeout after a real request. An OPEN alone can be an abandoned connection race. */
  stalled(session: SessionLink): boolean {
    const sent = this.#requests.get(session);
    const now = this.#clock.mono();
    if (sent === undefined || now - sent < MIN_WAIT_MS) return false;
    if (this.#first === undefined || now - this.#last > SILENCE_MS) this.#first = now;
    this.#last = now;
    return now - this.#first >= SILENCE_MS;
  }
}
