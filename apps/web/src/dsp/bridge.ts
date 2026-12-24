import type { AroundInput, DspSession } from "./session.ts";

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
  /** Told of each input of the person before it is sent; what goes out around it. */
  readonly typed: (data: string | Uint8Array) => AroundInput;
  /** Input that waited for a lost link was not sent. */
  readonly dropped: () => void;
  readonly attach: (session: DspSession) => () => void;
  readonly subscribe: (listener: () => void) => () => void;
  /** Whether a surface is drawn over the grid, so the terminal's own overlays give way to it. */
  readonly surfaceDrawn: () => boolean;
}

export function createDspBridge(): DspBridge {
  let session: DspSession | null = null;
  let stopWatching: (() => void) | null = null;
  let pending: Uint8Array[] = [];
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
      if (session !== null) session.read(bytes);
      else pending.push(bytes.slice());
    },
    settle(bytes, write) {
      if (session !== null) session.settle(bytes, write);
      else write(bytes);
    },
    reset() {
      pending = [];
      session?.reset();
    },
    typed(data) {
      return session?.typed(data) ?? {};
    },
    dropped() {
      session?.dropped();
    },
    attach(next) {
      stopWatching?.();
      session = next;
      stopWatching = next.subscribe(publish);
      if (pending.length > 0) {
        const kept = pending;
        pending = [];
        for (const part of kept) next.read(part);
      }
      publish();
      return () => {
        if (session !== next) return;
        stopWatching?.();
        stopWatching = null;
        session = null;
        pending = [];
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
