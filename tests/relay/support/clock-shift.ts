import { join } from "node:path";

/** A process environment whose wall clock {@link ClockShift.shift} moves (see clock-shift.c). */
export interface ClockShift {
  readonly env: Readonly<Record<string, string>>;
  /** Moves the wall clock of every process started with {@link env} to the real time plus `ms`. */
  shift(ms: number): Promise<void>;
}

/**
 * Builds clock-shift.c into `dir` once, with the system C compiler, and returns a maker of shifts: each keeps its own
 * shift in `file`, starting at none.
 */
export async function buildClockShift(dir: string): Promise<(file: string) => Promise<ClockShift>> {
  const shim = join(dir, "clock-shift.so");
  const cc = Bun.spawn(["cc", "-shared", "-fPIC", "-O2", "-o", shim, join(import.meta.dir, "clock-shift.c"), "-ldl"], {
    stderr: "pipe",
  });
  if ((await cc.exited) !== 0)
    throw new Error(`building the clock shim failed: ${await new Response(cc.stderr).text()}`);
  return async (file) => {
    await Bun.write(file, "0");
    return {
      env: { LD_PRELOAD: shim, CLOCK_SHIFT_FILE: file },
      shift: async (ms) => void (await Bun.write(file, String(Math.round(ms * 1e6)))),
    };
  };
}
