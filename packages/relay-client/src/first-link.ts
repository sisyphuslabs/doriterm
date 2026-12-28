import { type ClientConnectOptions, dialRelay, type Entrant, openSocket, RELAY_ADMIT_WAIT_MS } from "./connector.ts";
import { firstProtocols } from "./first-message.ts";
import { CloseSignal } from "./inbox.ts";
import {
  type ByteLink,
  type CloseListener,
  type DataListener,
  LinkClosedError,
  RelayCloseError,
  type Unsubscribe,
} from "./link.ts";
import { roomAdmits } from "./socket.ts";
import type { SendWindowStalls } from "./send-window.ts";
import type { WebSocketLink } from "./websocket-link.ts";

const NO_STALLS: SendWindowStalls = { count: 0, totalMs: 0, longestMs: 0 };

/**
 * How long another socket that opened first waits for the one that carries the message: a session on that one is a whole
 * round trip ahead.
 */
export const CARRIER_WAIT_MS = 30;

const discard = (link: WebSocketLink): void => link.close();
const kept = (): Outcome => ({ kind: "kept" });

/** What became of the first message: the host answers it here, or a fresh one must go to `link` or on a new dial. */
type Outcome =
  { readonly kind: "kept" } | { readonly kind: "other"; readonly link: WebSocketLink } | { readonly kind: "refused" };

/**
 * A relay link that opens with its first send: that message travels with the dial, which saves the round trip after the
 * socket is open (#1271). Of a dial's sockets only the first carries it. Nothing the host answers is delivered before the
 * dial is decided, so a session on a socket that lost never confirms its keys.
 */
export class FirstLink implements ByteLink {
  readonly #options: ClientConnectOptions;
  readonly #waiting = new Map<DataListener, Unsubscribe | undefined>();
  readonly #closed = new CloseSignal();
  readonly #cancel = new AbortController();
  readonly #decided = Promise.withResolvers<Outcome>();
  readonly #opening = Promise.withResolvers<void>();
  #sent = false;
  #link: WebSocketLink | undefined;

  constructor(options: ClientConnectOptions) {
    this.#options = options;
    this.#opening.promise.catch(() => undefined);
  }

  /** Whether the relay was reached: settles with the dial, and stays open when the link was closed before that. */
  get opening(): Promise<void> {
    return this.#opening.promise;
  }

  /** Never rejects; stays open while nothing was sent. */
  get outcome(): Promise<Outcome> {
    return this.#decided.promise;
  }

  send(bytes: Uint8Array): void {
    if (this.#link !== undefined) return this.#link.send(bytes);
    if (this.#sent || this.#closed.fired) throw new LinkClosedError("relay socket is not open");
    this.#sent = true;
    void this.#dial(bytes);
  }

  onData(listener: DataListener): Unsubscribe {
    this.#waiting.set(listener, this.#link?.onData(listener));
    return () => {
      this.#waiting.get(listener)?.();
      this.#waiting.delete(listener);
    };
  }

  onClose(listener: CloseListener): Unsubscribe {
    return this.#closed.add(listener);
  }

  heardAt(): number | undefined {
    return this.#link?.heardAt();
  }

  /** Credit stalls of the link the first message went on; zero before one is kept. */
  get stalls(): SendWindowStalls {
    return this.#link?.stalls ?? NO_STALLS;
  }

  close(code?: number): void {
    this.#cancel.abort(new LinkClosedError("relay socket is closed"));
    this.#link?.close(code);
    this.#closed.fire(undefined);
  }

  async #dial(message: Uint8Array): Promise<void> {
    const { firstMessages, relayUrl, signal } = this.#options;
    const onAbort = (): void => this.#cancel.abort(signal?.reason);
    if (signal?.aborted === true) onAbort();
    else signal?.addEventListener("abort", onAbort, { once: true });
    const options = { ...this.#options, signal: this.#cancel.signal };
    const protocols = firstProtocols(message);
    let carrier: { readonly opened: Promise<WebSocketLink>; link?: WebSocketLink } | undefined;
    const carrierIn = Promise.withResolvers<void>();
    let refused = false;
    let ordinary = false;
    const other = (index: number): Entrant => {
      ordinary = true;
      const { ws, opened } = openSocket(options, index);
      const admitted = async (): Promise<boolean> => {
        if (!(await roomAdmits(ws, RELAY_ADMIT_WAIT_MS))) return false;
        await Promise.race([carrierIn.promise, new Promise((resolve) => setTimeout(resolve, CARRIER_WAIT_MS))]);
        return true;
      };
      return { opened, admitted, discard };
    };
    const enter = (index: number): Entrant => {
      if (carrier !== undefined) return other(index);
      const { ws, opened } = openSocket(options, index, protocols);
      const mine: { readonly opened: Promise<WebSocketLink>; link?: WebSocketLink } = {
        opened: opened.then(
          (link) => {
            mine.link = link;
            if (!link.first(message) && protocols !== undefined) firstMessages?.forget(relayUrl);
            return link;
          },
          (error: unknown) => {
            // One that was slow, or given up, was not turned down.
            refused = protocols !== undefined && error instanceof RelayCloseError;
            if (refused) firstMessages?.forget(relayUrl);
            carrierIn.resolve();
            throw error;
          },
        ),
      };
      carrier = mine;
      const admitted = async (): Promise<boolean> => {
        const admits = await roomAdmits(ws, RELAY_ADMIT_WAIT_MS);
        carrierIn.resolve();
        return admits;
      };
      return { opened: mine.opened, admitted, discard };
    };
    try {
      const won = await dialRelay(options, enter);
      this.#opening.resolve();
      if (this.#closed.fired) won.close();
      if (won === carrier?.link) return this.#keep(won);
      this.#decided.resolve({ kind: "other", link: won });
      this.#closed.fire(new LinkClosedError("the session goes over another socket"));
    } catch (error) {
      if (!this.#cancel.signal.aborted) this.#opening.reject(error);
      // An ordinary socket of this dial failed as well: another dial would meet the same.
      this.#decided.resolve({ kind: refused && !ordinary ? "refused" : "kept" });
      this.#closed.fire(error instanceof Error ? error : new Error(String(error)));
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
  }

  #keep(link: WebSocketLink): void {
    this.#link = link;
    link.onClose((error) => this.#closed.fire(error));
    for (const listener of this.#waiting.keys()) this.#waiting.set(listener, link.onData(listener));
    this.#decided.resolve({ kind: "kept" });
  }
}

/**
 * Opens a session whose first message travels with the dial of `link`. `open` runs the handshake on a link; it runs again,
 * with a message of its own, when another socket won or when the relay turned the dial down (`again` dials then).
 */
export async function openWithFirst<T>(
  link: FirstLink,
  open: (link: ByteLink) => Promise<T>,
  again: () => Promise<ByteLink>,
): Promise<T> {
  const opened = open(link);
  const outcome = await Promise.race([link.outcome, opened.then(kept, kept)]);
  if (outcome.kind === "kept") return opened;
  opened.catch(() => undefined);
  link.close();
  return open(outcome.kind === "other" ? outcome.link : await again());
}
