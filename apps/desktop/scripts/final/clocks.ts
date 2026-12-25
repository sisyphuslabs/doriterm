/**
 * macOS' two clocks. Bun's timers follow CLOCK_MONOTONIC, which the system speeds up and slows down to set the time;
 * `performance.now` follows CLOCK_UPTIME_RAW, which it leaves alone. While the first runs fast, a timer comes early by the
 * second. Other systems: only the timers are counted.
 */
import { dlopen, FFIType } from "bun:ffi";

const [MONOTONIC, UPTIME_RAW] = [6, 8];
const WAIT_MS = 30_000;

const libSystem =
  process.platform === "darwin"
    ? dlopen("/usr/lib/libSystem.B.dylib", {
        clock_gettime_nsec_np: { args: [FFIType.i32], returns: FFIType.u64 },
      })
    : undefined;
const readMs = (clock: number): number => Number(libSystem?.symbols.clock_gettime_nsec_np(clock) ?? 0) / 1e6;

/** CLOCK_MONOTONIC minus CLOCK_UPTIME_RAW, in ms: the closest of 200 readings. */
function apart(): { readonly up: number; readonly ms: number } {
  if (libSystem === undefined) return { up: performance.now(), ms: Number.NaN };
  let best = { width: Number.POSITIVE_INFINITY, up: performance.now(), ms: Number.NaN };
  for (let nth = 0; nth < 200; nth += 1) {
    const before = readMs(UPTIME_RAW);
    const monotonic = readMs(MONOTONIC);
    const after = readMs(UPTIME_RAW);
    const up = (before + after) / 2;
    if (after - before < best.width) best = { width: after - before, up, ms: monotonic - up };
  }
  return best;
}

/** Reads the clocks now, and starts a 30 s timer twice a second; the answer says what became of both. */
export function watchClocks(): () => string {
  const from = apart();
  const off: number[] = [];
  const starts = setInterval(() => {
    const due = performance.now() + WAIT_MS;
    setTimeout(() => off.push(performance.now() - due), WAIT_MS).unref();
  }, 500);
  return () => {
    clearInterval(starts);
    const to = apart();
    const early = off.filter((ms) => ms < 0);
    const ppm = ((to.ms - from.ms) / (to.up - from.up)) * 1e6;
    const clocks =
      libSystem === undefined
        ? "clocks not read on this system"
        : `CLOCK_MONOTONIC - CLOCK_UPTIME_RAW ${from.ms.toFixed(3)} ms at the start, ${to.ms.toFixed(3)} ms at the end, change ${(to.ms - from.ms).toFixed(3)} ms in ${((to.up - from.up) / 1000).toFixed(1)} s = ${ppm.toFixed(1)} ppm`;
    const least = off.length === 0 ? "" : `, first at ${Math.min(...off).toFixed(3)} ms`;
    return `${clocks}; 30 s timers here: ${off.length} fired, ${early.length} before their time${least}`;
  };
}
