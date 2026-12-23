import { expect, test } from "bun:test";
import { pageRecovery, RELOAD_GAP_MS } from "../src/main/page-crash.ts";

/** A page whose reload brings its process back, on a clock the test moves. */
function crashingPage() {
  const page = { gone: false, reloads: 0, at: 0 };
  const recovery = pageRecovery(
    {
      isCrashed: () => page.gone,
      reload: () => {
        page.reloads += 1;
        page.gone = false;
      },
    },
    () => page.at,
  );
  const crash = (): void => {
    page.gone = true;
    recovery.crashed();
  };
  return { page, recovery, crash };
}

test("a crashed page is reloaded by itself, and again after a crash much later", () => {
  const { page, crash } = crashingPage();
  crash();
  expect(page).toMatchObject({ gone: false, reloads: 1 });
  page.at = RELOAD_GAP_MS;
  crash();
  expect(page).toMatchObject({ gone: false, reloads: 2 });
});

test("a page that crashes again at once waits for the person to bring the window forward", () => {
  const { page, recovery, crash } = crashingPage();
  crash();
  page.at = RELOAD_GAP_MS - 1;
  crash();
  crash();
  expect(page).toMatchObject({ gone: true, reloads: 1 });
  recovery.shown();
  expect(page).toMatchObject({ gone: false, reloads: 2 });
  recovery.shown();
  expect(page.reloads).toBe(2);
});
