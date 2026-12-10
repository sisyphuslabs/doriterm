// PR 2: iPad UX polish at landscape 1180x820 (doriterm#3564 review): sidebar header icons sit on their title's line.
import type { Page } from "@playwright/test";
import { endAgent } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { fold } from "./fold.ts";
import { hcOn } from "./machine-switch.ts";

const TAG = `ipad2-${Date.now().toString(36)}`;
const sidebar = (page: Page) => page.getByRole("complementary", { name: "Workspace" });

const namedAgent = (name: string, state: string, space: string): string =>
  String(
    Reflect.get(
      JSON.parse(
        hcOn("host", [
          "run",
          "--bg",
          "--name",
          name,
          "--label",
          `space=${space}`,
          "--",
          "sh",
          "-c",
          `printf '\\033]7501;state=${state}:app=omo\\033\\\\'; sleep 600; :`,
        ]),
      ) as object,
      "address",
    ),
  );

/** Each sidebar section header with an action: the vertical middle of its title's text and of its button's icon. */
const headerLines = (page: Page) =>
  sidebar(page).evaluate((aside) =>
    [...aside.querySelectorAll("section > header")].flatMap((header) => {
      const title = header.querySelector("h2");
      const button = header.querySelector("button");
      const icon = button?.querySelector("svg");
      if (title === null || button === null || button === undefined || icon === null || icon === undefined) return [];
      const text = document.createRange();
      text.selectNodeContents(title);
      const t = text.getBoundingClientRect();
      const i = icon.getBoundingClientRect();
      const after = getComputedStyle(button, "::after");
      return [
        {
          title: title.textContent ?? "",
          offset: (i.top + i.bottom) / 2 - (t.top + t.bottom) / 2,
          header: header.getBoundingClientRect().height,
          hitHeight: button.getBoundingClientRect().height - 2 * Number.parseFloat(after.top),
          width: button.getBoundingClientRect().width,
        },
      ];
    }),
  );

test.describe("iPad UX PR 2: landscape 1180x820 sidebar polish", () => {
  test.use({ hasTouch: true, isMobile: true, serviceWorkers: "block" });

  test("header icons sit on their title's line, keep a 44 px hit area and their 44 px width", async ({ page }) => {
    const agents = [namedAgent(`${TAG}-wait`, "blocked", "website"), namedAgent(`${TAG}-work`, "working", "website")];
    try {
      await fold(page, { width: 1180, height: 820 });
      await page.goto("/");
      await expect(sidebar(page).getByRole("region", { name: /^Working/ })).toBeAttached({ timeout: 20_000 });

      const lines = await headerLines(page);
      expect(lines.map((line) => line.title)).toEqual(expect.arrayContaining(["Spaces", "Agents"]));
      for (const line of lines) {
        // The fine pointer's own offset is 3.5 px (a 26 px button at the foot of a 28 px header); 44 px buttons made it 13.
        expect(Math.abs(line.offset), line.title).toBeLessThanOrEqual(4);
        expect(line.header, line.title).toBeLessThanOrEqual(28);
        expect(line.hitHeight, line.title).toBeGreaterThanOrEqual(44);
        // Neighbouring header actions (Filter and New space with one machine) sit 2 px apart: keeping the 44 px width
        // keeps them as far apart as before, so no halo reaches into its neighbour's drawn box.
        expect(line.width, line.title).toBeGreaterThanOrEqual(44);
      }
    } finally {
      for (const agent of agents) endAgent("host", agent);
    }
  });
});
