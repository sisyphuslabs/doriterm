import { HcRpcError, type JsonRpcResponse, type JsonValue } from "@doriface/protocol";

/** From this many bytes on a request can hold a slow line for seconds, and with it every answer behind it. */
const LARGE_REQUEST_BYTES = 64 << 10;

interface Pending {
  readonly settle: (response: JsonRpcResponse) => boolean;
  readonly fail: (error: Error) => void;
}

/** In-flight channel-0 calls by id. Replies may arrive in any order; ids are never reused. */
export class PendingCalls {
  #nextId = 1;
  readonly #pending = new Map<number, Pending>();
  /** The last large request that may still be on its way. */
  #large: number | null = null;

  /**
   * `adopt` runs synchronously while the reply frame is dispatched, so a call that opens a stream
   * can claim its channel before the next frame, which may already belong to that stream, is read.
   * `answered` runs first, on a reply of either kind, so its caller can measure the round trip that produced it.
   */
  start<T>(
    adopt: (result: JsonValue) => T,
    answered: () => void = () => {},
  ): { readonly id: number; readonly promise: Promise<T> } {
    const id = this.#nextId++;
    const { promise, resolve, reject } = Promise.withResolvers<T>();
    this.#pending.set(id, {
      settle: (response) => {
        answered();
        if (response.kind === "failure") {
          reject(new HcRpcError(response.error));
          return true;
        }
        try {
          resolve(adopt(response.result));
          return true;
        } catch (error) {
          reject(error);
          return false;
        }
      },
      fail: reject,
    });
    return { id, promise };
  }

  /**
   * False when no call took the reply: none waits for this id (it timed out, was aborted, or never
   * existed), or its `adopt` refused the result. Either way, anything the reply opened is unowned.
   */
  settle(response: JsonRpcResponse): boolean {
    if (typeof response.id !== "number") return false;
    // The core reads requests in the order they were sent: this answer says that every one up to it has arrived whole.
    if (this.#large !== null && response.id >= this.#large) this.#large = null;
    const pending = this.#pending.get(response.id);
    if (pending === undefined) return false;
    this.#pending.delete(response.id);
    return pending.settle(response);
  }

  /** Notes the size request `id` went out with. */
  sent(id: number, bytes: number): void {
    if (bytes >= LARGE_REQUEST_BYTES) this.#large = id;
  }

  /** Whether a large request's bytes may still be on their way: neither it nor a later request has an answer yet. */
  get uploading(): boolean {
    return this.#large !== null;
  }

  /** A forgotten request's bytes still go out, so it stays an upload until an answer says that they have arrived. */
  forget(id: number): void {
    this.#pending.delete(id);
  }

  failAll(error: Error): void {
    const pending = Array.from(this.#pending.values());
    // A large request still on its way stays noted: what was sent behind it may not have arrived (HcConnection.arrived).
    this.#pending.clear();
    for (const call of pending) call.fail(error);
  }

  get size(): number {
    return this.#pending.size;
  }
}
