// A dropped tab eases into its slot over --duration-micro even though the pointer that dropped it is still over it
// (#3536 review, DESIGN.md 6): the hover rule's 0 ms hover-in must not zero the settle's own transition.
import { expect, laidOutBox, openNewTerminal, test } from "./fixtures.ts";
import { tabs } from "./tab-strip.ts";

test.use({ serviceWorkers: "block" });

test("a tab dropped under the pointer slides into its slot over 120 ms, not in one frame", async ({ page }) => {
  await page.goto("/");
  // Three tabs, so the first is dropped into the middle slot: a dragged tab stops at the strip's last slot, where it
  // would land without any settle left to run.
  await openNewTerminal(page);
  await openNewTerminal(page);
  await openNewTerminal(page);
  const dropped = tabs(page).nth(0);
  const id = await dropped.locator("xpath=..").getAttribute("data-tab-id");
  // A transition of no duration is never created, so a snap fires no transitionrun at all; one that runs is recorded
  // with the translate duration the tab had as it started.
  await page.evaluate(() => {
    const runs: { id: string | null; ms: number }[] = [];
    Object.defineProperty(window, "__settleRuns", { value: runs, configurable: true });
    document.addEventListener("transitionrun", (event) => {
      const tab = event.target instanceof HTMLElement ? event.target.closest("[data-tab-id]") : null;
      if (tab === null || tab !== event.target || event.propertyName !== "translate") return;
      const style = getComputedStyle(tab);
      const names = style.transitionProperty.split(",").map((name) => name.trim());
      const durations = style.transitionDuration.split(",").map((value) => Number.parseFloat(value) * 1000);
      const at = names.findIndex((name) => name === "translate" || name === "all");
      runs.push({ id: tab.getAttribute("data-tab-id"), ms: durations[at % durations.length] ?? 0 });
    });
  });
  // The tab is carried one slot and a little past it, so it is dropped a few px off its slot (a settle of 0 px runs no
  // transition) with the pointer over the slot it lands in; then the half pixel a hand still moves after letting go:
  // Chromium recomputes :hover only on a pointer move, so without it the settle could start before the tab reads as
  // hovered.
  const first = await laidOutBox(dropped.locator("xpath=.."));
  const second = await laidOutBox(tabs(page).nth(1).locator("xpath=.."));
  const slot = second.x + second.width - (first.x + first.width) + Math.min(10, first.width / 4);
  const start = { x: first.x + first.width / 2, y: first.y + first.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + slot, start.y, { steps: 16 });
  await page.mouse.up();
  await page.mouse.move(start.x + slot + 0.5, start.y);
  const pointerOver = await page.evaluate(
    (tab) => document.querySelector(`[data-tab-id="${tab}"]`)?.matches(":hover") ?? false,
    id,
  );
  expect(pointerOver, "the pointer that dropped the tab is still over it").toBe(true);
  await expect
    .poll(() =>
      page.evaluate((tab) => {
        const runs: unknown = Reflect.get(window, "__settleRuns");
        return Array.isArray(runs) ? runs.filter((run) => run.id === tab).map((run) => run.ms) : [];
      }, id),
    )
    .toEqual([120]);
});
