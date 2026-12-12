import { prepareExtraCore } from "./extra-core.ts";
import { expect, test } from "./fixtures.ts";
import { machineRow } from "./machine-switch.ts";

test.use({ serviceWorkers: "block" });

test("a machine added while this page is open appears without an interaction, and how long it takes", async ({
  page,
}) => {
  const name = `added-box-${test.info().repeatEachIndex}`;
  const label = `New space on ${name}`;
  const newOnAdded = page.getByRole("button", { name: label });
  const extra = prepareExtraCore(name);
  try {
    await page.goto("/");
    // Wait until the initial machine.list has rendered in Spaces before checking absence, so this never races
    // SpacesLoading (#3554).
    await expect(machineRow(page)).toContainText("connected", { timeout: 20_000 });
    await expect(newOnAdded).toHaveCount(0);

    // The page stamps the frame the row's button first shows in. Timing the expect below instead would measure its retry
    // schedule (re-checks about 0.35 s and 0.85 s in), which reads a row that came at 0.4 s as about 0.85 s. The row can
    // already be in the page but hidden, and it can become visible with no change to the page's elements (a style that
    // settles after the last one): every painted frame is checked, so none is missed (#2365).
    await page.evaluate((ariaLabel) => {
      const probe = { appeared: 0 };
      Object.assign(window, { machineProbe: probe });
      const check = (): void => {
        const button = document.querySelector(`button[aria-label="${ariaLabel}"]`);
        const shown =
          button !== null &&
          button.checkVisibility({ visibilityProperty: true }) &&
          button.closest('[aria-hidden="true"],[inert]') === null;
        if (shown) probe.appeared = Date.now();
        else requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    }, label);

    const opened = Date.now();
    extra.add();
    const added = Date.now();
    await expect(newOnAdded).toBeVisible({ timeout: 30_000 });
    await expect(newOnAdded).toBeEnabled();
    const appeared = await page.evaluate(() => (Reflect.get(window, "machineProbe") as { appeared: number }).appeared);
    const took = appeared - opened;
    const afterAdd = Math.max(0, appeared - added);

    // Q's ask is that a newly added machine shows at once (pushed via missed -> machine.list, never the 10 s poll).
    console.log(`MACHINE_APPEARED_MS ${took} (afterAdd=${afterAdd}, addCall=${added - opened})`);
    expect(appeared).toBeGreaterThanOrEqual(opened);
    expect(took).toBeLessThan(1_000);
  } finally {
    extra.remove();
  }
});
