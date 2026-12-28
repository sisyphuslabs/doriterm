import type { EventSource, HcEvent } from "../../src/events.ts";
import { ownedEvents } from "../../src/owned-events.ts";

/** A client's event stream whose events the test pushes; the core's snapshot comes first. */
export const scriptedEvents = (onSubscribed: () => void = () => {}) => {
  const queued: HcEvent[] = [];
  let wake = (): void => {};
  let live = 0;
  const source: EventSource = async function* (_filter, signal) {
    signal.addEventListener("abort", () => wake());
    live += 1;
    try {
      onSubscribed();
      yield { kind: "snapshot", value: {} };
      while (!signal.aborted) {
        const next = queued.shift();
        if (next !== undefined) yield next;
        else await new Promise<void>((resolve) => (wake = resolve));
      }
    } finally {
      live -= 1;
    }
  };
  return {
    ...ownedEvents(source),
    push: (event: HcEvent): void => {
      queued.push(event);
      wake();
    },
    /** Subscriptions still open. */
    live: (): number => live,
  };
};
