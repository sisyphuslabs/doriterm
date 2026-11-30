import { isOpen } from "./socket.ts";
import { ACK_INTERVAL_BYTES, encodeAck, PING } from "./wire/index.ts";

/** Counts binary bytes received on one relay socket and acks the running total every 64 KiB (contract v1.2 C3). */
export class AckCounter {
  #received = 0;
  #acked = 0;

  ackFor(receivedBytes: number): string | undefined {
    this.#received += receivedBytes;
    if (this.#received - this.#acked < ACK_INTERVAL_BYTES) return undefined;
    this.#acked = this.#received;
    return encodeAck(this.#received);
  }
}

/** Sends `ping` every `intervalMs` while the socket is open (contract v1.2 C6). */
export function keepAlive(ws: WebSocket, intervalMs: number): () => void {
  const timer = setInterval(() => {
    if (isOpen(ws)) ws.send(PING);
  }, intervalMs);
  const stop = (): void => clearInterval(timer);
  ws.addEventListener("close", stop, { once: true });
  return stop;
}

/**
 * Calls `onSilent` once nothing has arrived on `ws` for `afterMs`, counting from now. A socket whose path died without a
 * FIN or RST (a laptop that slept, a VPN or route that dropped) never fires `close`, so only the relay's `pong` to each
 * `ping`, or any other message, shows the far side is still there (#2378).
 */
export function readDeadline(ws: WebSocket, afterMs: number, onSilent: () => void): () => void {
  let heardAt = Date.now();
  const heard = (): void => {
    heardAt = Date.now();
  };
  const check = (): void => {
    const quiet = Date.now() - heardAt;
    if (quiet < afterMs) {
      timer = setTimeout(check, afterMs - quiet);
      return;
    }
    stop();
    onSilent();
  };
  let timer = setTimeout(check, afterMs);
  const stop = (): void => {
    clearTimeout(timer);
    ws.removeEventListener("message", heard);
  };
  ws.addEventListener("message", heard);
  ws.addEventListener("close", stop, { once: true });
  return stop;
}
