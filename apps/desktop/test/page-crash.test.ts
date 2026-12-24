import { expect, test } from "bun:test";
import { pageRecovery, RELOAD_GAP_MS } from "../src/main/page-crash.ts";

/** A page whose reload brings its process back, on a clock and timers the test moves. */
function crashingPage() {
  const page = { gone: false, reloads: 0, at: 0 };
  const timers = new Set<{ readonly run: () => void; readonly at: number }>();
  const recovery = pageRecovery(
    {
      isCrashed: () => page.gone,
      reload: () => {
        page.reloads += 1;
        page.gone = false;
      },
    },
    () => page.at,
    (run, ms) => {
      const timer = { run, at: page.at + ms };
      timers.add(timer);
      return () => void timers.delete(timer);
    },
  );
  const crash = (): void => {
    page.gone = true;
    recovery.crashed();
  };
  const pass = (ms: number): void => {
    page.at += ms;
    for (const timer of timers) {
      if (timer.at > page.at) continue;
      timers.delete(timer);
      timer.run();
    }
  };
  return { page, recovery, crash, pass, timers };
}

test("a crashed page is reloaded by itself, and again after a crash much later", () => {
  const { page, crash, pass } = crashingPage();
  crash();
  expect(page).toMatchObject({ gone: false, reloads: 1 });
  pass(RELOAD_GAP_MS);
  crash();
  expect(page).toMatchObject({ gone: false, reloads: 2 });
});

test("a page that crashes again at once comes back when the minute is over, so it cannot loop", () => {
  const { page, crash, pass } = crashingPage();
  crash();
  for (let minute = 1; minute <= 3; minute++) {
    pass(1_000);
    crash();
    pass(RELOAD_GAP_MS - 1_001);
    expect(page).toMatchObject({ gone: true, reloads: minute });
    pass(1);
    expect(page).toMatchObject({ gone: false, reloads: minute + 1 });
  }
});

test("opening the app again brings the page back before that, once", () => {
  const { page, recovery, crash, pass } = crashingPage();
  crash();
  crash();
  recovery.shown();
  expect(page).toMatchObject({ gone: false, reloads: 2 });
  recovery.shown();
  pass(RELOAD_GAP_MS);
  expect(page.reloads).toBe(2);
});

test("a page that crashes as soon as the person has brought it back waits its minute again", () => {
  const { page, recovery, crash, pass } = crashingPage();
  crash();
  pass(RELOAD_GAP_MS - 1);
  crash();
  recovery.shown();
  pass(2);
  crash();
  expect(page).toMatchObject({ gone: true, reloads: 2 });
  pass(RELOAD_GAP_MS - 2);
  expect(page).toMatchObject({ gone: false, reloads: 3 });
});

test("a window that closes meanwhile is not reloaded", () => {
  const { page, recovery, crash, pass, timers } = crashingPage();
  crash();
  crash();
  recovery.closed();
  pass(RELOAD_GAP_MS);
  expect([page.reloads, timers.size]).toEqual([1, 0]);
});
