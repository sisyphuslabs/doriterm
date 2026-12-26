import type { ByteLink } from "@doriface/client";
import {
  encodeFrame,
  type Frame,
  FrameDecoder,
  FrameKind,
  HC_METHODS,
  LineDecoder,
  parseJsonRpc,
  RPC_CHANNEL,
} from "@doriface/protocol";

const encoder = new TextEncoder();
/** A whole hello, so the client takes the connection as open. */
const HELLO = {
  framed: true,
  generation: 1,
  version: "0.1.22",
  features: [],
  methods: [...HC_METHODS],
  core: { id: "test-core", name: "test-host" },
};
const HELLO_REPLY = `${JSON.stringify({ jsonrpc: "2.0", id: 0, result: HELLO })}\n`;

/** A method's reply, or how it is made from the call's params: a promise holds the answer back until it settles. */
export type Reply = object | ((params: unknown) => object | Promise<object>);

/**
 * The core side of an in-memory link: it answers the hello and the calls `watch` makes out of
 * `replies`, or, given none, stays silent — a core that never answers a hello. `helloArrived`
 * settles once the client's hello is in, so a test can stop while the handshake is in flight.
 */
export class AnsweringCore implements ByteLink {
  readonly helloArrived = Promise.withResolvers<void>();
  closed = false;
  readonly #replies: Readonly<Record<string, Reply>> | undefined;
  readonly #data = new Set<(bytes: Uint8Array) => void>();
  readonly #close = new Set<(error: Error | undefined) => void>();
  readonly #hello = new LineDecoder();
  readonly #frames = new FrameDecoder();
  #framed = false;

  constructor(replies: Readonly<Record<string, Reply>> | undefined) {
    this.#replies = replies;
  }

  send(bytes: Uint8Array): void {
    if (this.closed) throw new Error("the fake core is closed");
    this.helloArrived.resolve();
    if (this.#replies === undefined) return;
    if (!this.#framed) {
      const [line] = this.#hello.push(bytes, 1);
      if (line === undefined) return;
      this.#framed = true;
      this.#deliver(encoder.encode(HELLO_REPLY));
      this.#frames.push(this.#hello.takeBuffered()).forEach((frame) => this.#answer(frame));
      return;
    }
    this.#frames.push(bytes).forEach((frame) => this.#answer(frame));
  }

  onData(listener: (bytes: Uint8Array) => void): () => void {
    this.#data.add(listener);
    return () => this.#data.delete(listener);
  }

  onClose(listener: (error: Error | undefined) => void): () => void {
    this.#close.add(listener);
    return () => this.#close.delete(listener);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const listener of this.#close) listener(undefined);
  }

  /** Answers one request frame with the reply its method names, under the request's id. */
  #answer(frame: Frame): void {
    if (frame.channel !== RPC_CHANNEL || frame.kind !== FrameKind.Data) return;
    const request = parseJsonRpc(new TextDecoder().decode(frame.payload));
    if (request.kind !== "request" || this.#replies === undefined) return;
    const reply = this.#replies[request.method];
    if (reply === undefined) return;
    const result = typeof reply === "function" ? reply(request.params) : reply;
    if (result instanceof Promise) void result.then((late: object) => this.#reply(request.id, late));
    else this.#reply(request.id, result);
  }

  #reply(id: unknown, result: object): void {
    if (this.closed) return;
    this.#deliver(
      encodeFrame(RPC_CHANNEL, FrameKind.Data, encoder.encode(JSON.stringify({ jsonrpc: "2.0", id, result }))),
    );
  }

  #deliver(bytes: Uint8Array): void {
    for (const listener of this.#data) listener(bytes);
  }
}
