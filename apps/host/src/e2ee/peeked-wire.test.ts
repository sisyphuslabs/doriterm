import { describe, expect, test } from "bun:test";
import type { E2eeWire } from "./links.ts";
import { PeekedWire } from "./peeked-wire.ts";

function fakeWire(): E2eeWire & {
  readonly closes: (number | undefined)[];
  emitClose(): void;
} {
  const data = new Set<(bytes: Uint8Array) => void>();
  const closeListeners = new Set<(error: Error | undefined) => void>();
  const closes: (number | undefined)[] = [];
  return {
    closes,
    send: () => undefined,
    flushed: () => Promise.resolve(),
    readWhen: () => undefined,
    onData: (listener) => {
      data.add(listener);
      return () => data.delete(listener);
    },
    onClose: (listener) => {
      closeListeners.add(listener);
      return () => closeListeners.delete(listener);
    },
    close: (code) => {
      closes.push(code);
    },
    emitClose: () => {
      for (const listener of closeListeners) listener(undefined);
    },
  };
}

describe("PeekedWire", () => {
  test("clears the first-message timeout timer when the underlying wire closes early", async () => {
    const timeoutMs = 4_321;
    const armed = new Set<ReturnType<typeof setTimeout>>();
    const cleared = new Set<ReturnType<typeof setTimeout>>();
    const originalSetTimeout = globalThis.setTimeout;
    const originalClearTimeout = globalThis.clearTimeout;
    globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
      const handle = originalSetTimeout(...args);
      if (args[1] === timeoutMs) armed.add(handle);
      return handle;
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((handle?: ReturnType<typeof setTimeout>) => {
      if (handle !== undefined) cleared.add(handle);
      return originalClearTimeout(handle);
    }) as typeof clearTimeout;
    try {
      const inner = fakeWire();
      const wire = new PeekedWire(inner, timeoutMs);
      expect(armed.size).toBe(1);
      inner.emitClose();
      await expect(wire.first).rejects.toThrow("the link closed before its first message");
      for (const handle of armed) expect(cleared.has(handle)).toBe(true);
      expect(inner.closes).toEqual([]);
    } finally {
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
    }
  });
});
