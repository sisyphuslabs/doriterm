import { DoritermError } from "./errors.ts";
import { isRaw, parseJson, type Raw } from "./json.ts";
import { reasonOf } from "./lines.ts";
import { REPLY_MS, replyError } from "./rpc.ts";

// hc's framed mode (schema/README.md, "Framed mode"): [channel u32 LE][kind u8][len u32 LE][payload].
const HEADER = 9;
const DATA = 0;
const CREDIT = 1;
const CLOSE = 2;
const FOCUS = 4;
// What either side may send before the other acknowledges it.
const WINDOW = 256 * 1024;
const CHUNK = 64 * 1024;

const frame = (channel: number, kind: number, payload: Uint8Array): Uint8Array => {
  const out = new Uint8Array(HEADER + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, channel, true);
  view.setUint8(4, kind);
  view.setUint32(5, payload.length, true);
  out.set(payload, HEADER);
  return out;
};

const u32 = (n: number): Uint8Array => {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, n, true);
  return out;
};

/**
 * One call held open on its own framed connection to hc, and the stream channel its reply opens
 * (`net.connect`, `browser.connect`); a reply without a channel (`net.forward`) only holds the
 * connection, whose end ends what the call started.
 */
export type HcStream = {
  readonly result: Raw;
  /**
   * Resolves once hc gave room for every byte: never more than its credit is in flight. Writes
   * go out whole and in the order they were made.
   */
  readonly write: (bytes: Uint8Array) => Promise<void>;
  /** A person looks through this stream (1) or stopped (0). */
  readonly focus: (focused: boolean) => void;
  /**
   * The reason hc ended the stream, or undefined when the connection simply closed. Rejects with
   * what `onData` threw, which ends the stream.
   */
  readonly closed: Promise<Raw | undefined>;
  /** Refuses further writes and delivers what earlier ones resolved for before it disconnects. */
  readonly close: () => void;
};

type Write = { readonly bytes: Uint8Array; at: number; readonly sent: PromiseWithResolvers<void> };

export const openStream = async (
  unix: string,
  method: string,
  params: Raw,
  onData: (bytes: Uint8Array) => void,
): Promise<HcStream> => {
  const reply = Promise.withResolvers<Raw>();
  const closed = Promise.withResolvers<Raw | undefined>();
  const writes: Write[] = [];
  let channel: number | undefined;
  let credit = WINDOW;
  let buffered: Uint8Array = new Uint8Array(0);
  let framed = false;
  let unsent: Uint8Array = new Uint8Array(0);
  // Once false, no frame is taken in or added; what is still unsent drains, then the socket half-closes.
  let open = true;

  type Socket = { write: (data: Uint8Array) => number; shutdown: () => void };
  const flush = (socket: Socket): void => {
    const wrote = socket.write(unsent);
    unsent = unsent.subarray(Math.max(wrote, 0));
    // Half-closed: ending the socket with credit still unread would reset it, and hc would lose the
    // bytes it had not read. hc closes its side once it has them all.
    if (!open && unsent.length === 0) socket.shutdown();
  };
  const lost = (): DoritermError =>
    new DoritermError("hc_stream_lost", `hc ${method}: the stream ended`, "open it again");
  const stop = (socket: Socket): void => {
    if (!open) return;
    open = false;
    for (const write of writes.splice(0)) write.sent.reject(lost());
    flush(socket);
  };
  const send = (socket: Socket, kind: number, payload: Uint8Array): void => {
    if (!open || channel === undefined) return;
    unsent = concat(unsent, frame(channel, kind, payload));
    flush(socket);
  };
  const pump = (socket: Socket): void => {
    for (let next = writes[0]; next !== undefined; next = writes[0]) {
      while (next.at < next.bytes.length) {
        const size = Math.min(credit, CHUNK, next.bytes.length - next.at);
        if (size === 0) return;
        credit -= size;
        next.at += size;
        send(socket, DATA, next.bytes.subarray(next.at - size, next.at));
      }
      writes.shift();
      next.sent.resolve();
    }
  };
  const onReply = (payload: Uint8Array): void => {
    const message = parseJson(new TextDecoder().decode(payload));
    if (!isRaw(message) || message["id"] !== 1) return;
    const error = message["error"];
    if (isRaw(error)) return reply.reject(replyError(method, error));
    const result = isRaw(message["result"]) ? message["result"] : {};
    channel = typeof result["channel"] === "number" ? result["channel"] : undefined;
    reply.resolve(result);
  };
  const onFrame = (socket: Socket, ch: number, kind: number, payload: Uint8Array): void => {
    if (ch === 0 && kind === DATA) return onReply(payload);
    if (ch !== channel || !open) return;
    if (kind === DATA) {
      try {
        onData(payload);
      } catch (error) {
        closed.reject(error);
        return stop(socket);
      }
      send(socket, CREDIT, u32(payload.length));
    } else if (kind === CREDIT && payload.length === 4) {
      credit += new DataView(payload.buffer, payload.byteOffset, 4).getUint32(0, true);
      pump(socket);
    } else if (kind === CLOSE) {
      const reason = parseJson(new TextDecoder().decode(payload));
      closed.resolve(isRaw(reason) ? reason : undefined);
      stop(socket);
    }
  };
  const onEnd = (socket: Socket, error?: Error): void => {
    const why = error === undefined ? "" : `: ${reasonOf(error)}`;
    stop(socket);
    closed.resolve(undefined);
    reply.reject(
      new DoritermError(
        "hc_failed",
        `hc ${method}: the connection closed before a reply${why}`,
        "open it again: hc ends what the call started when its connection closes",
      ),
    );
  };
  const socket = await Bun.connect({
    unix,
    socket: {
      drain: (s) => flush(s),
      data(s, chunk) {
        buffered = concat(buffered, chunk);
        if (!framed) {
          const newline = buffered.indexOf(10);
          if (newline < 0) return;
          framed = true;
          buffered = buffered.subarray(newline + 1);
        }
        while (buffered.length >= HEADER) {
          const view = new DataView(buffered.buffer, buffered.byteOffset, HEADER);
          const len = view.getUint32(5, true);
          if (buffered.length < HEADER + len) break;
          const payload = buffered.slice(HEADER, HEADER + len);
          const [ch, kind] = [view.getUint32(0, true), view.getUint8(4)];
          buffered = buffered.subarray(HEADER + len);
          onFrame(s, ch, kind, payload);
        }
      },
      close: (s) => onEnd(s),
      error: onEnd,
    },
  }).catch((error: unknown) => {
    throw new DoritermError(
      "hc_unreachable",
      `hc core unreachable: ${reasonOf(error)}`,
      "start it: hc server start",
    );
  });
  const hello = { jsonrpc: "2.0", id: 0, method: "hello", params: { framed: true } };
  const call = { jsonrpc: "2.0", id: 1, method, params };
  unsent = concat(
    new TextEncoder().encode(`${JSON.stringify(hello)}\n`),
    frame(0, DATA, new TextEncoder().encode(JSON.stringify(call))),
  );
  flush(socket);
  const timer = setTimeout(
    () =>
      reply.reject(
        new DoritermError(
          "hc_timeout",
          `hc ${method} gave no reply in ${REPLY_MS} ms`,
          "check the core is not stuck (hc server status), then open it again",
        ),
      ),
    REPLY_MS,
  );
  const result = await reply.promise
    .catch((error: unknown) => {
      stop(socket);
      // Nothing was written yet: a core that is stuck must not keep this process alive.
      socket.terminate();
      throw error;
    })
    .finally(() => clearTimeout(timer));
  return {
    result,
    write: (bytes) => {
      if (!open) return Promise.reject(lost());
      const write: Write = { bytes, at: 0, sent: Promise.withResolvers() };
      writes.push(write);
      pump(socket);
      return write.sent.promise;
    },
    focus: (focused) => send(socket, FOCUS, Uint8Array.of(focused ? 1 : 0)),
    closed: closed.promise,
    close: () => {
      send(socket, CLOSE, new Uint8Array(0));
      stop(socket);
    },
  };
};

const concat = (a: Uint8Array, b: Uint8Array): Uint8Array => {
  if (a.length === 0) return b;
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
};
