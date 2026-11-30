// A scroll area's viewport takes Base UI's four overflow distances on every scroll event. Inherited, as custom
// properties are by default, each write restyled every element of the scrolled content, once per scroll event: on an
// iPhone (Base UI skips its own fix in Safari) a fling through Settings or the agents list restyled the whole list on
// every event. The distances stay on the viewport; nothing in the content inherits them.
import { devices } from "@playwright/test";
import { endAgent, startAgent } from "./agents.ts";
import { expect, test } from "./fixtures.ts";

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 14"];
test.use(phone);

test("a scroll writes the overflow distances on the viewport alone, not into the rows it scrolls", async ({ page }) => {
  const started = Array.from({ length: 24 }, (_, at) => startAgent("host", `vars${at}`, "done", "sp-vars"));
  try {
    await page.goto("/");
    const viewport = page.locator('[data-slot="agents-list"]');
    await expect
      .poll(() => viewport.evaluate((element) => element.scrollHeight - element.clientHeight), { timeout: 20_000 })
      .toBeGreaterThan(200);
    await viewport.evaluate((element) => {
      element.scrollTop = 200;
    });
    const read = () =>
      viewport.evaluate((element) => {
        const row = element.querySelector("button");
        const value = (target: Element) => getComputedStyle(target).getPropertyValue("--scroll-area-overflow-y-start");
        return { viewport: value(element), row: row === null ? null : value(row) };
      });
    await expect.poll(async () => (await read()).viewport).not.toBe("0px");
    expect((await read()).row).toBe("0px");
  } finally {
    for (const address of started) endAgent("host", address);
  }
});
