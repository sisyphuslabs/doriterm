export type Clock = {
  /** Monotonic milliseconds: waits, the quiet window and elapsed time are measured on it. */
  readonly now: () => number;
  readonly epochMs: () => number;
  /** Resolves when `change` settles or `ms` has passed, whichever is first (bunshin's TerminalWait). */
  readonly wait: (change: Promise<void>, ms: number) => Promise<void>;
};

export const realClock: Clock = {
  now: () => performance.now(),
  epochMs: () => Date.now(),
  wait: async (change, ms) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    });
    try {
      await Promise.race([change, timeout]);
    } finally {
      clearTimeout(timer);
    }
  },
};
