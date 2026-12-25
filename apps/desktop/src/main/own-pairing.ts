import { requestRunningHost, type RunningHostReply } from "./running-host.ts";

/** How long after its offer this app may still answer for itself; the host's offer lives as long. */
const ANSWER_MS = 60_000;

const field = (reply: RunningHostReply, key: string): unknown =>
  reply.kind === "ok" ? Reflect.get(Object(reply.result), key) : undefined;

/**
 * This app pairs with a host that already runs on this computer as any device does, and that host asks its owner. The
 * owner is this app's own user, whom the host's local socket checks, so the app sends the digits of its own handshake
 * there: once, and only for the offer it just fetched through that socket.
 */
export class OwnPairing {
  #until = 0;
  readonly #ask: typeof requestRunningHost;
  readonly #now: () => number;

  constructor(ask: typeof requestRunningHost = requestRunningHost, now: () => number = Date.now) {
    this.#ask = ask;
    this.#now = now;
  }

  offerFetched(): void {
    this.#until = this.#now() + ANSWER_MS;
  }

  /** Whether the host let this app in. */
  async admit(stateDir: string, digits: string): Promise<boolean> {
    const open = this.#now() < this.#until;
    this.#until = 0;
    if (!open || !/^\d{3} \d{3}$/.test(digits)) return false;
    const waiting = await this.#ask(stateDir, { op: "mesh-pending" });
    const nonce = field(waiting, "nonce");
    if (typeof nonce !== "string" || field(waiting, "kind") !== "device") return false;
    const answer = await this.#ask(stateDir, { op: "mesh-approve", nonce, approve: true, code: digits });
    return field(answer, "decided") === true;
  }
}
