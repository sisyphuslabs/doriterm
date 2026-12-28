import { inviteIdOf, parsePairingLink } from "@doriface/crypto";
import type { RunningHostReply } from "./running-host.ts";

/** How long after its offer this app may still answer for itself; the host's offer lives as long. */
const ANSWER_MS = 60_000;

/** Asks the running host on a state folder one control request. */
type Ask = (stateDir: string, request: Readonly<Record<string, unknown>>) => Promise<RunningHostReply>;

const field = (reply: RunningHostReply, key: string): unknown =>
  reply.kind === "ok" ? Reflect.get(Object(reply.result), key) : undefined;

/**
 * This app pairs with a host that already runs on this computer as any device does, and that host asks its owner. The
 * owner is this app's own user, whom the host's local socket checks, so the app sends the digits of its own handshake
 * there: once, within a minute, and only about the device that came on the invite it just fetched through that socket. Both
 * sides hold it to that: the app asks for that invite's request alone, and the host takes the answer for no other.
 */
export class OwnPairing {
  #fetched: { readonly invite: string; readonly until: number } | undefined;
  readonly #ask: Ask;
  readonly #now: () => number;

  constructor(ask: Ask, now: () => number = Date.now) {
    this.#ask = ask;
    this.#now = now;
  }

  /** `link`: the invite the host gave this app, whose device may be answered for. */
  offerFetched(link: string): void {
    try {
      this.#fetched = { invite: inviteIdOf(parsePairingLink(link).linkSecret), until: this.#now() + ANSWER_MS };
    } catch {
      // Not an invite this app can use, so there is no device of its own to answer for.
      this.#fetched = undefined;
    }
  }

  /** Whether the host let this app in. */
  async admit(stateDir: string, digits: string): Promise<boolean> {
    const fetched = this.#fetched;
    this.#fetched = undefined;
    if (fetched === undefined || this.#now() >= fetched.until || !/^\d{3} \d{3}$/.test(digits)) return false;
    const { invite } = fetched;
    const waiting = await this.#ask(stateDir, { op: "mesh-pending", invite });
    const nonce = field(waiting, "nonce");
    if (typeof nonce !== "string" || field(waiting, "kind") !== "device") return false;
    const answer = await this.#ask(stateDir, { op: "mesh-approve", nonce, approve: true, code: digits, invite });
    return field(answer, "decided") === true;
  }
}
