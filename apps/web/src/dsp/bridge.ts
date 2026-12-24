import type { DspSession } from "./session.ts";

/**
 * The terminal's door to a pane's surface session. The session's modules load only once the setting is on, so the pane
 * keeps a bridge from mount: output that arrives before the session is ready is kept and read on attach.
 */
export interface DspBridge {
  /** The program's output, before the terminal writes it into the grid. */
  readonly read: (bytes: Uint8Array) => void;
  /** The pane's output through the Kitty PNG decoder: cut where a flow surface opens once a session is attached. */
  readonly settle: (bytes: Uint8Array, write: (part: Uint8Array) => void) => void;
  /** Drops what the last stream left when the program's connection closes or the setting goes off. */
  readonly reset: () => void;
  readonly attach: (session: DspSession) => () => void;
  readonly subscribe: (listener: () => void) => () => void;
  /** Whether a surface is drawn over the grid, so the terminal's own overlays give way to it. */
  readonly surfaceDrawn: () => boolean;
}

/** Maximum queued bytes kept while waiting for the lazy DSP session module to attach. */
export const MAX_PENDING_BYTES = 4 * 1024 * 1024;

export function createDspBridge(maxPendingBytes = MAX_PENDING_BYTES): DspBridge {
  let session: DspSession | null = null;
  let stopWatching: (() => void) | null = null;
  let pending: Uint8Array[] = [];
  let pendingBytes = 0;
  let drawn = false;
  const listeners = new Set<() => void>();
  const publish = (): void => {
    const next = session !== null && session.getSnapshot().surface !== null;
    if (next === drawn) return;
    drawn = next;
    for (const listener of listeners) listener();
  };
  return {
    read(bytes) {
      if (session !== null) {
        session.read(bytes);
        return;
      }
      if (bytes.byteLength === 0 || maxPendingBytes <= 0) return;
      if (bytes.byteLength >= maxPendingBytes) {
        pending = [bytes.slice(bytes.byteLength - maxPendingBytes)];
        pendingBytes = maxPendingBytes;
        return;
      }
      let drop = 0;
      while (drop < pending.length && pendingBytes + bytes.byteLength > maxPendingBytes) {
        pendingBytes -= pending[drop]?.byteLength ?? 0;
        drop += 1;
      }
      if (drop > 0) pending.splice(0, drop);
      pending.push(bytes.slice());
      pendingBytes += bytes.byteLength;
    },
    settle(bytes, write) {
      if (session !== null) session.settle(bytes, write);
      else write(bytes);
    },
    reset() {
      pending = [];
      pendingBytes = 0;
      session?.reset();
    },
    attach(next) {
      stopWatching?.();
      session = next;
      stopWatching = next.subscribe(publish);
      if (pending.length > 0) {
        const kept = pending;
        pending = [];
        pendingBytes = 0;
        for (const part of kept) next.read(part);
      }
      publish();
      return () => {
        if (session !== next) return;
        stopWatching?.();
        stopWatching = null;
        session = null;
        pending = [];
        pendingBytes = 0;
        publish();
      };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    surfaceDrawn() {
      return drawn;
    },
  };
}
