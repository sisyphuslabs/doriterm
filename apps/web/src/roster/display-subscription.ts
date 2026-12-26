import { type Schedule, timers } from "./feed.ts";

type Source = (defer: () => void, publishNow: () => void) => () => void;
type Subscribe = (listener: () => void) => () => void;

/**
 * A reconnect can announce hundreds of terminals in separate tasks. Let React read the latest snapshot once per
 * burst. The first event sets the deadline so continuous output cannot postpone it. A timer also runs in hidden
 * windows where animation frames stop. Feed and lifecycle listeners still hear each event synchronously.
 */
export function displaySubscription(subscribe: Source, schedule: Schedule = timers): Subscribe {
  const readers = new Set<() => void>();
  let release: (() => void) | undefined;
  let cancel: (() => void) | undefined;
  const flush = (): void => {
    cancel = undefined;
    for (const read of readers) read();
  };
  return (reader) => {
    readers.add(reader);
    release ??= subscribe(
      () => {
        cancel ??= schedule(flush, 16);
      },
      () => {
        cancel?.();
        flush();
      },
    );
    return () => {
      readers.delete(reader);
      if (readers.size !== 0) return;
      cancel?.();
      cancel = undefined;
      release?.();
      release = undefined;
    };
  };
}
