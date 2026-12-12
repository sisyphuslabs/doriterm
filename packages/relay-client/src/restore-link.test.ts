import { expect, test } from "bun:test";
import { restoreLink } from "./restore-link.ts";

/** A listener that accepts the TCP connection and never answers the upgrade, so the socket stays CONNECTING. */
function aRelayThatNeverAnswers(): { readonly port: number; readonly stop: () => void } {
  const server = Bun.listen<undefined>({
    hostname: "127.0.0.1",
    port: 0,
    socket: { data: () => undefined, open: () => undefined, close: () => undefined },
  });
  return { port: server.port, stop: () => void server.stop(true) };
}

test("a restore dial goes through the injected socket factory and closes a socket still connecting at its bound", async () => {
  const relay = aRelayThatNeverAnswers();
  const dialed: string[] = [];
  const settled = Promise.withResolvers<WebSocket>();
  const createSocket = (url: string): WebSocket => {
    dialed.push(new URL(url).pathname);
    const socket = new WebSocket(url);
    socket.addEventListener("close", () => settled.resolve(socket), { once: true });
    socket.addEventListener("error", () => settled.resolve(socket), { once: true });
    return socket;
  };
  try {
    const hostId = "a".repeat(26);
    const error = await restoreLink(`http://127.0.0.1:${relay.port}`, hostId, { createSocket, timeoutMs: 80 }).then(
      () => "opened",
      (caught: unknown) => String(caught),
    );
    expect(error).toContain("the restore holder did not connect");
    expect(dialed).toEqual([`/v1/restore/${hostId}`]);
    const socket = await Promise.race([settled.promise, Bun.sleep(2_000).then(() => undefined)]);
    expect(socket?.readyState).not.toBe(WebSocket.CONNECTING);
  } finally {
    relay.stop();
  }
});

test("a host id that no signing key can have is refused before any socket opens", async () => {
  const dialed: string[] = [];
  const createSocket = (url: string): WebSocket => {
    dialed.push(url);
    return new WebSocket(url);
  };
  await expect(restoreLink("https://relay.example", "b".repeat(26), { createSocket })).rejects.toThrow(
    "invalid restore host id",
  );
  expect(dialed).toEqual([]);
});
