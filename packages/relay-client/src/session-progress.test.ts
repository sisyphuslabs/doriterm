import { expect, test } from "bun:test";
import { JITTER_FRACTION, SLOWEST_REDIAL_MS } from "./backoff.ts";
import type { SessionLink } from "./session-link.ts";
import { SessionProgress } from "./session-progress.ts";

/** The relay ends a session that the host has not answered after this long. */
const PENDING_MS = 10_000;

function watched() {
  let now = 0;
  const progress = new SessionProgress({ mono: () => now });
  const wait = (ms: number): void => void (now += ms);
  const timeout = (): string | undefined => {
    const session = {} as SessionLink;
    progress.requested(session);
    wait(PENDING_MS);
    return progress.stalled(session);
  };
  const untilRedial = (): string => {
    const reason = timeout() ?? untilRedial();
    progress.connected();
    return reason;
  };
  return { progress, wait, timeout, untilRedial };
}

test("our slowest client, failing for a while already, is enough: its third unanswered session (#4095)", () => {
  const { wait, timeout } = watched();
  const slowest = SLOWEST_REDIAL_MS * (1 + JITTER_FRACTION);
  expect(timeout()).toBeUndefined();
  wait(slowest);
  expect(timeout()).toBeUndefined();
  wait(slowest);
  expect(timeout()).toBe("no host answer to 3 new sessions in 308 s");
});

test("each redial that did not help doubles the time to the next, up to half an hour; an answer starts over (#4095)", () => {
  const { progress, untilRedial } = watched();
  expect(untilRedial()).toBe("no host answer to 7 new sessions in 60 s");
  expect(untilRedial()).toBe("no host answer to 13 new sessions in 120 s; the last redial did not help");
  const seconds = Array.from({ length: 5 }, () => Number(/in (\d+) s/.exec(untilRedial())?.[1]));
  expect(seconds).toEqual([240, 480, 960, 1_800, 1_800]);
  progress.answered();
  expect(untilRedial()).toBe("no host answer to 7 new sessions in 60 s");
});
