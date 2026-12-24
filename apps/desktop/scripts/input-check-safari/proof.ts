/** Whether the line that was cut was the page's only line: a run in which it was not says nothing about the product. */
import type { Seen } from "./cases.ts";
import { clock } from "./line.ts";

/** A page goes on saying Connected for 10 s after its line broke, and says "Reconnecting" only then. */
export const HONEST_MS = 12_000;

/** Every moment the page said Connected although its line was away: again after other words, or for longer than it honestly can. */
export function saidConnected(
  seen: readonly Seen[],
  downs: readonly { readonly from: number; readonly to: number }[],
  now = Date.now(),
): string[] {
  const states = seen.filter(({ unsent }) => !unsent);
  return downs.flatMap(({ from, to }) => {
    const back = Math.min(to, now);
    return states.flatMap(({ at, what }, index) => {
      if (what !== "Connected" || at >= back) return [];
      const until = Math.min(states[index + 1]?.at ?? now, back);
      const again = index > 0 && at > from;
      const long = until > from + HONEST_MS;
      if (!again && !long) return [];
      return [`Connected from ${clock(Math.max(at, from))} to ${clock(until)}, the line was away from ${clock(from)}`];
    });
  });
}
