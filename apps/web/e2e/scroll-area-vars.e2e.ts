// ScrollArea renders a native scroll viewport and a sibling overlay track; scrolling must never mutate attributes,
// inline styles, or custom overflow CSS variables on the viewport or the rows inside it.
import { devices } from "@playwright/test";
import { endAgent, startAgent } from "./agents.ts";
import { expect, test } from "./fixtures.ts";

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 14"];
test.use(phone);

interface TrackedScrollWindow extends Window {
  scrollAreaMutations?: string[];
  scrollAreaObserver?: MutationObserver;
}

test("a scroll never writes attributes, inline styles, or overflow CSS variables onto the viewport or its rows", async ({
  page,
}) => {
  const started = Array.from({ length: 24 }, (_, at) => startAgent("host", `vars${at}`, "done", "sp-vars"));
  try {
    await page.goto("/");
    const viewport = page.locator('[data-slot="agents-list"]');
    await expect
      .poll(() => viewport.evaluate((element) => element.scrollHeight - element.clientHeight), { timeout: 20_000 })
      .toBeGreaterThan(200);
    await expect(viewport).toHaveAttribute("tabindex", "0");

    await viewport.evaluate((element) => {
      const win = window as TrackedScrollWindow;
      const row = element.querySelector("button");
      if (row === null) throw new Error("missing agent row");
      win.scrollAreaObserver?.disconnect();
      const mutations: string[] = [];
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          const role = record.target === element ? "viewport" : "row";
          mutations.push(`${role}:${record.attributeName ?? ""}`);
        }
      });
      observer.observe(element, { attributes: true });
      observer.observe(row, { attributes: true });
      win.scrollAreaMutations = mutations;
      win.scrollAreaObserver = observer;
      element.scrollTop = 200;
    });

    const track = viewport.locator("xpath=following-sibling::div[1]");
    await expect.poll(() => track.getAttribute("data-visible")).toBe("");

    const result = await viewport.evaluate((element) => {
      const win = window as TrackedScrollWindow;
      win.scrollAreaObserver?.disconnect();
      const row = element.querySelector("button");
      return {
        mutations: win.scrollAreaMutations ?? [],
        viewportStyle: element.getAttribute("style"),
        viewportVar: getComputedStyle(element).getPropertyValue("--scroll-area-overflow-y-start"),
        rowVar: row === null ? null : getComputedStyle(row).getPropertyValue("--scroll-area-overflow-y-start"),
      };
    });
    expect(result.mutations).toEqual([]);
    expect(result.viewportStyle).toBeNull();
    expect(result.viewportVar).toBe("");
    expect(result.rowVar).toBe("");
  } finally {
    for (const address of started) endAgent("host", address);
  }
});
