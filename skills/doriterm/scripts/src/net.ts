import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail } from "./errors.ts";
import { openStream, type HcStream } from "./hc-stream.ts";
import { LOCAL, onOf } from "./rpc.ts";

/** A port reached through hc, the bytes arriving in `onData`. */
export type NetOptions = { readonly on?: string; readonly onData?: (bytes: Uint8Array) => void };

/**
 * A forward listening here until `close()`, until this process ends, or until the line to its
 * machine is lost: on 127.0.0.1 (`url`, `port`), or with `socket` on a 0600 Unix socket only this
 * account can open (`socket`).
 */
export type Forward = {
  readonly id: number;
  readonly close: () => void;
  readonly closed: Promise<unknown>;
} & (
  | { readonly url: string; readonly port: number; readonly socket?: undefined }
  | { readonly socket: string; readonly url?: undefined; readonly port?: undefined }
);

export type ForwardOptions = {
  readonly on?: string;
  /** Ask the caller's machine to bind this local port instead of an ephemeral one. */
  readonly localPort?: number;
  /** A 0600 Unix socket instead of 127.0.0.1. */
  readonly socket?: boolean;
  /** Refuse a 127.0.0.1 listener on a machine marked shared_host. */
  readonly private?: boolean;
};

// An hc without the capability answers in one of two ways: a core that predates it does not know
// the method, and a core whose machine there predates it says that machine needs an update.
export const needsHc = (method: string, on: string) => (error: unknown) => {
  if (
    error instanceof DoritermError &&
    (error.code === "unknown_method" || error.code === "needs_update")
  ) {
    throw new DoritermError(
      "needs_hc",
      `${on === LOCAL ? "this machine's" : `${on}'s`} hc does not offer ${method}: ${error.message}`,
      `update hc there: hc update${on === LOCAL ? "" : `, then hc machine update ${on}`}`,
    );
  }
  throw error;
};

const port = (value: number): number => {
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new DoritermError(
      "bad_port",
      `port ${value} is not 1 to 65535`,
      "pass the port the server listens on",
      "usage",
    );
  }
  return value;
};

/** `dt.net`: localhost ports on any machine, carried by hc (`net.connect`, `net.forward`). */
export const netApi = (socket: () => string, caller: string | undefined) => ({
  /** One TCP connection to `port` on the machine's loopback, as a byte stream. */
  connect: async (to: number, options: NetOptions = {}): Promise<HcStream> => {
    checkOptions(fail, "net.connect", options, ["on", "onData"]);
    const on = options.on ?? LOCAL;
    return openStream(
      socket(),
      "net.connect",
      { port: port(to), ...onOf(on) },
      options.onData ?? (() => {}),
    ).catch(needsHc("net.connect", on));
  },
  /** `http://127.0.0.1:<port>` here, serving `port` on the machine's loopback (the browser's "via"). */
  forward: async (to: number, options: ForwardOptions = {}): Promise<Forward> => {
    checkOptions(fail, "net.forward", options, ["on", "localPort", "socket", "private"]);
    const on = options.on ?? LOCAL;
    const params = {
      port: port(to),
      ...(options.localPort === undefined ? {} : { localPort: port(options.localPort) }),
      ...onOf(on),
      ...(options.socket === true ? { socket: true } : {}),
      ...(options.private === true ? { private: true } : {}),
      ...(caller === undefined ? {} : { caller }),
    };
    const held = await openStream(socket(), "net.forward", params, () => {}).catch(
      needsHc("net.forward", on),
    );
    const { id, url, port: local, socket: path } = held.result;
    const base = { id: Number(id), close: held.close, closed: held.closed };
    return typeof path === "string"
      ? { ...base, socket: path }
      : { ...base, url: String(url), port: Number(local) };
  },
});
