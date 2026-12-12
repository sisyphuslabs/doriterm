import { DoritermError } from "./errors.ts";
import { isRaw, parseJson, type Raw } from "./json.ts";
import { reasonOf } from "./lines.ts";
import { replyError } from "./rpc.ts";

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
  /** Resolves once hc gave room for every byte: never more than its credit is in flight. */
  readonly write: (bytes: Uint8Array) => Promise<void>;
  /** A person looks through this stream (1) or stopped (0). */
  readonly focus: (focused: boolean) => void;
  /** The reason hc ended the stream, or undefined when the connection simply closed. */
  readonly closed: Promise<Raw | undefined>;
  readonly close: () => void;
};

export const openStream = async (
  unix: string,
  method: string,
  params: Raw,
  onData: (bytes: Uint8Array) => void,
): Promise<HcStream> => {
  let buffered: Uint8Array = new Uint8Array(0);
  let framed = false;
  let channel: number | undefined;
  let credit = WINDOW;
  let roomWaiters: Array<() => void> = [];
  let settle: ((reply: Raw) => void) | undefined;
  let fail: ((error: Error) => void) | undefined;
  let ended: ((reason: Raw | undefined) => void) | undefined;
  const closed = new Promise<Raw | undefined>((resolve) => (ended = resolve));
  const reply = new Promise<Raw>((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  let unsent: Uint8Array = new Uint8Array(0);
  type Socket = { write: (data: Uint8Array) => number; end: () => void };
  const flush = (socket: Socket): void => {
    const wrote = socket.write(unsent);
    unsent = unsent.subarray(Math.max(wrote, 0));
  };
  const finish = (reason: Raw | undefined): void => {
    ended?.(reason);
    for (const wake of roomWaiters) wake();
    roomWaiters = [];
    fail?.(
      new DoritermError("hc_failed", `hc ${method}: the connection closed before a reply`, "retry"),
    );
  };
  const onFrame = (socket: Socket, ch: number, kind: number, payload: Uint8Array): void => {
    if (ch === 0 && kind === DATA) {
      const message = parseJson(new TextDecoder().decode(payload));
      if (!isRaw(message) || message["id"] !== 1) return;
      const error = message["error"];
      if (isRaw(error)) return fail?.(replyError(method, error));
      const result = isRaw(message["result"]) ? message["result"] : {};
      channel = typeof result["channel"] === "number" ? result["channel"] : undefined;
      settle?.(result);
      return;
    }
    if (ch !== channel) return;
    if (kind === DATA) {
      onData(payload);
      unsent = concat(unsent, frame(ch, CREDIT, u32(payload.length)));
      flush(socket);
    } else if (kind === CREDIT && payload.length === 4) {
      credit += new DataView(payload.buffer, payload.byteOffset, 4).getUint32(0, true);
      for (const wake of roomWaiters.splice(0)) wake();
    } else if (kind === CLOSE) {
      const reason = parseJson(new TextDecoder().decode(payload));
      finish(isRaw(reason) ? reason : undefined);
    }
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
      close: () => finish(undefined),
      error: () => finish(undefined),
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
  const result = await reply.catch((error: unknown) => {
    socket.end();
    throw error;
  });
  const send = (kind: number, payload: Uint8Array): void => {
    if (channel === undefined) return;
    unsent = concat(unsent, frame(channel, kind, payload));
    flush(socket);
  };
  let open = true;
  void closed.then(() => (open = false));
  return {
    result,
    write: async (bytes) => {
      let at = 0;
      while (at < bytes.length) {
        if (!open)
          throw new DoritermError(
            "hc_stream_lost",
            `hc ${method}: the stream ended`,
            "open it again",
          );
        if (credit <= 0) {
          await new Promise<void>((wake) => roomWaiters.push(wake));
          continue;
        }
        const n = Math.min(credit, CHUNK, bytes.length - at);
        send(DATA, bytes.subarray(at, at + n));
        credit -= n;
        at += n;
      }
    },
    focus: (focused) => send(FOCUS, Uint8Array.of(focused ? 1 : 0)),
    closed,
    close: () => {
      send(CLOSE, new Uint8Array(0));
      socket.end();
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
