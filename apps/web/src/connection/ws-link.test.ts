import { CloseCode } from "@doriface/crypto";
import { afterEach, expect, jest, test } from "bun:test";
import { type FakeSocket, fakeWebSockets } from "./fake-websocket.test-support.ts";
import { LinkAbortedError, openWebSocketLink } from "./ws-link.ts";

const URL = "ws://127.0.0.1:7767/v1/e2ee";
const PROTOCOLS = ["doriface.v1"];
const PING_MS = 30_000;

let sockets: ReturnType<typeof fakeWebSockets> | undefined;
afterEach(() => {
  jest.useRealTimers();
  sockets?.restore();
  sockets = undefined;
});

/** A link opened on a socket the test holds, so it can watch every send and close it as a browser would. */
async function opened(
  options: Parameters<typeof openWebSocketLink>[2] = {},
): Promise<{ readonly link: Awaited<ReturnType<typeof openWebSocketLink>>; readonly socket: FakeSocket }> {
  sockets = fakeWebSockets();
  const opening = openWebSocketLink(URL, PROTOCOLS, options);
  const socket = sockets.created[0];
  if (socket === undefined) throw new Error("the link opened no socket");
  socket.open();
  return { link: await opening, socket };
}

test("a closed link stops pinging and clears its interval (#1114)", async () => {
  jest.useFakeTimers();
  const { link, socket } = await opened({ pingIntervalMs: PING_MS });
  jest.advanceTimersByTime(PING_MS);
  expect(socket.sent).toEqual(["ping"]);

  link.close();
  expect(socket.closedWith).toBe(1000);
  jest.advanceTimersByTime(PING_MS * 4);
  // The socket is closed, so no ping can leave it; the interval behind them must be gone too.
  expect(socket.sent).toEqual(["ping"]);
  expect(jest.getTimerCount()).toBe(0);
});

test("a link given up as silent says so: the host keeps the session for a resume, and ends it at any other close", async () => {
  const silent = await opened();
  silent.link.close(CloseCode.IdleTimeout);
  expect(silent.socket.closedWith).toBe(CloseCode.IdleTimeout);
  sockets?.restore();
  const failed = await opened();
  failed.link.close(CloseCode.CryptoFailure);
  expect(failed.socket.closedWith).toBe(1000);
});

test("an abort after the link opened stops pinging and clears its interval (#1114)", async () => {
  jest.useFakeTimers();
  const cancelled = new AbortController();
  const { socket } = await opened({ pingIntervalMs: PING_MS, signal: cancelled.signal });
  jest.advanceTimersByTime(PING_MS);
  expect(socket.sent).toEqual(["ping"]);

  cancelled.abort();
  expect(socket.closedWith).toBe(1000);
  jest.advanceTimersByTime(PING_MS * 4);
  expect(socket.sent).toEqual(["ping"]);
  expect(jest.getTimerCount()).toBe(0);
});

test("an abort after the link opened closes it as link.close does, and its close listeners run once (#1841)", async () => {
  const cancelled = new AbortController();
  const { link, socket } = await opened({ signal: cancelled.signal });
  const closes: (Error | undefined)[] = [];
  link.onClose((error) => closes.push(error));

  cancelled.abort();
  expect(socket.closedWith).toBe(1000);
  // No error: the page closed the link itself, as for link.close().
  expect(closes).toEqual([undefined]);

  // What ConnectionStore.stop() does next.
  link.close();
  expect(closes).toEqual([undefined]);
});

test("an abort while the socket is still connecting closes it and rejects the attempt", async () => {
  sockets = fakeWebSockets();
  const cancelled = new AbortController();
  const reason = new Error("woke");
  const opening = openWebSocketLink(URL, PROTOCOLS, { signal: cancelled.signal });
  cancelled.abort(reason);
  const error = await opening.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(LinkAbortedError);
  expect((error as Error).cause).toBe(reason);
  expect(sockets.created[0]?.closedWith).toBe(1005);
});

test("a pre-aborted signal preserves its reason on LinkAbortedError", async () => {
  const cancelled = new AbortController();
  const reason = new Error("already-woke");
  cancelled.abort(reason);
  const error = await openWebSocketLink(URL, PROTOCOLS, { signal: cancelled.signal }).catch(
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(LinkAbortedError);
  expect((error as Error).cause).toBe(reason);
});
