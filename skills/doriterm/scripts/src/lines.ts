import { DoritermError, hasCode } from "./errors.ts";
import { isRaw, parseJson, type Raw } from "./json.ts";

/** `send` takes bytes made by `wireLine`: a request is fixed when it is made, not when it is sent. */
export type Line = { readonly send: (wire: Uint8Array) => void; readonly close: () => void };

export const wireLine = (value: unknown): Uint8Array =>
  new TextEncoder().encode(`${JSON.stringify(value)}\n`);

// setTimeout keeps its delay in a signed 32-bit millisecond count; a longer one fires at once.
export const MAX_TIMER_MS = 2 ** 31 - 1;

export const reasonOf = (error: unknown): string => {
  if (!(error instanceof Error)) return String(error);
  const code = "code" in error && typeof error.code === "string" ? `${error.code}: ` : "";
  return `${code}${error.message}`;
};

const DENIED = ["EACCES", "EPERM"];

/** Why a socket did not open. Refused by permission or a sandbox, its server may well be running. */
export const socketError = (unix: string, error: unknown): DoritermError =>
  error instanceof Error && "code" in error && DENIED.some((code) => code === error.code)
    ? new DoritermError(
        "socket_denied",
        `this process may not open ${unix} (${reasonOf(error)})`,
        "allow it to open that socket (its owner and mode, or the sandbox's rules), then retry",
      )
    : new DoritermError(
        "socket_unreachable",
        `nothing answers on ${unix} (${reasonOf(error)})`,
        "start the program that serves this socket, then retry",
      );

/**
 * Opens a unix socket that carries one JSON value per line. `onEnd` runs once, after the last
 * line (a final line without a newline included). A socket nobody listens on rejects with the
 * neutral code `socket_unreachable`, one this process may not open with `socket_denied`; the
 * caller names its peer.
 */
export const openLines = (
  unix: string,
  onLine: (value: Raw) => void,
  onEnd: (error?: Error) => void,
): Promise<Line> => {
  const decoder = new TextDecoder();
  let pending = "";
  let ended = false;
  const deliver = (line: string): void => {
    const value = parseJson(line);
    if (isRaw(value)) onLine(value);
  };
  const end = (error?: Error): void => {
    if (ended) return;
    ended = true;
    const rest = pending + decoder.decode();
    pending = "";
    if (rest.trim() !== "") deliver(rest);
    onEnd(error);
  };
  // A large request does not fit the socket buffer in one write: keep the rest and send it on drain.
  let unsent: Uint8Array = new Uint8Array(0);
  const flush = (socket: { write: (data: Uint8Array) => number }): void => {
    const wrote = socket.write(unsent);
    unsent = unsent.subarray(Math.max(wrote, 0));
  };
  return Bun.connect({
    unix,
    socket: {
      drain: flush,
      data(_socket, chunk) {
        if (ended) return;
        // Only the new chunk is split: a line of many chunks must not be scanned again for each.
        const [head = "", ...rest] = decoder.decode(chunk, { stream: true }).split("\n");
        const lines = [pending + head, ...rest];
        pending = lines.pop() ?? "";
        for (const line of lines) deliver(line);
      },
      close: () => end(),
      error: (_socket, error) => end(error),
    },
  }).then(
    (socket) => ({
      send: (wire: Uint8Array) => {
        unsent = wire;
        flush(socket);
      },
      close: () => {
        socket.end();
      },
    }),
    (error: unknown) => {
      throw socketError(unix, error);
    },
  );
};

export const isSocketError = (error: unknown): error is DoritermError =>
  hasCode(error, "socket_unreachable") || hasCode(error, "socket_denied");

export type Exchange = {
  readonly unix: string;
  readonly request: Raw;
  readonly budgetMs: number;
  /** Aborting it closes the connection and rejects with the signal's reason. */
  readonly signal?: AbortSignal | undefined;
  readonly settle: (line: Raw) => { readonly value: unknown } | Error | undefined;
  /** Names the peer of a `socketError`: the request was not sent. */
  readonly unreachable: (error: DoritermError) => DoritermError;
  readonly closed: (detail: string) => DoritermError;
  readonly timedOut: (ms: number) => DoritermError;
};

export const exchange = async (call: Exchange): Promise<unknown> => {
  const { signal } = call;
  signal?.throwIfAborted();
  const wire = wireLine(call.request);
  const answer = Promise.withResolvers<unknown>();
  const line = await openLines(
    call.unix,
    (reply) => {
      const outcome = call.settle(reply);
      if (outcome instanceof Error) answer.reject(outcome);
      else if (outcome !== undefined) answer.resolve(outcome.value);
    },
    (error) => answer.reject(call.closed(error === undefined ? "" : `: ${reasonOf(error)}`)),
  ).catch((error: unknown) => {
    throw isSocketError(error) ? call.unreachable(error) : error;
  });
  const ms = Math.min(Math.max(call.budgetMs, 0), MAX_TIMER_MS);
  const timer = setTimeout(() => answer.reject(call.timedOut(ms)), ms);
  const abort = (): void => answer.reject(signal?.reason);
  signal?.addEventListener("abort", abort, { once: true });
  try {
    // It may have aborted while the socket opened, before there was a listener.
    if (signal?.aborted === true) abort();
    else line.send(wire);
    return await answer.promise;
  } finally {
    signal?.removeEventListener("abort", abort);
    clearTimeout(timer);
    line.close();
  }
};
