// The phone's bottom tab bar: Terminals (with how many need you), Files, Changes and Devices (#3197). Terminals holds the
// agents and the spaces; Spaces is its own list at `?v=spaces`, one entry over the agents, so Back from it is the agents
// again; the agents list holds no spaces.
import { devices, type Page } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endAgent, startAgent } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { seedSpaces } from "./layout-doc.ts";

interface Seeded {
  readonly deploy: string;
  readonly review: string;
  readonly tests: string;
  readonly plan: string;
}

/** website (deploy, tests) and infra (plan, review): two agents need you, one is done, one works. */
function seed(): Seeded {
  const root = mkdtempSync(join(tmpdir(), "phone-tab-bar-"));
  const seeded = {
    deploy: startAgent("host", "deploy", "blocked", "website"),
    review: startAgent("host", "review", "blocked", "infra"),
    tests: startAgent("host", "tests", "done", "website"),
    plan: startAgent("host", "plan", "working", "infra"),
  };
  seedSpaces([
    {
      id: "spc-web",
      name: "website",
      folder: mkdtempSync(join(root, "website-")),
      tabs: [
        { id: "tb-deploy", name: "", terminal: seeded.deploy },
        { id: "tb-tests", name: "", terminal: seeded.tests },
      ],
    },
    {
      id: "spc-infra",
      name: "infra",
      folder: mkdtempSync(join(root, "infra-")),
      tabs: [
        { id: "tb-plan", name: "", terminal: seeded.plan },
        { id: "tb-review", name: "", terminal: seeded.review },
      ],
    },
  ]);
  return seeded;
}

const end = (seeded: Seeded): void => Object.values(seeded).forEach((address) => endAgent("host", address));
const param = (page: Page, name: string): string | null => new URL(page.url()).searchParams.get(name);
const bar = (page: Page) => page.getByRole("navigation", { name: "Sections" });
// The bar's Terminals tab holds the agents and the spaces, picked by a switch under the title (#3197).
const agentsTab = (page: Page) => bar(page).getByRole("button", { name: /^Terminals\b/ });
const spacesTab = (page: Page) =>
  page.getByRole("group", { name: "Terminals by" }).getByRole("button", { name: "Spaces", exact: true });
// Settings is the round gear at the header's end; the bar holds Terminals, Files, Changes and Devices (#3197).
const settingsTab = (page: Page) => page.locator("header[data-titlebar]").getByRole("link", { name: /^Settings\b/ });
const title = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true });
/** The router's place of the entry in view in this tab's history (@tanstack/history). */
const entry = (page: Page): Promise<unknown> => page.evaluate(() => Reflect.get(history.state ?? {}, "__TSR_index"));
const spacesList = (page: Page) => page.getByRole("main").getByRole("region", { name: "Spaces" });
const spaceRow = (page: Page, name: string) =>
  spacesList(page).getByRole("button", { name: new RegExp(`^${name}\\b`) });

/** The Agents list, its rows drawn: the agents' groups are in, so the badge has its count. */
async function openAgents(page: Page): Promise<void> {
  await page.goto("/");
  await expect(title(page, "Agents")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: /\bdeploy\b/ }).first()).toBeVisible({ timeout: 20_000 });
}

const PHONES = { "iPhone 14": devices["iPhone 14"], "Pixel 7": devices["Pixel 7"] };

for (const [phoneName, device] of Object.entries(PHONES)) {
  test.describe(`${phoneName} at 390x844`, () => {
    const { defaultBrowserType: _engine, ...metrics } = device;
    test.use({ ...metrics, viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

    test("the Agents list has the bar: four tabs, Terminals current with the Needs-you count, each a full target", async ({
      page,
    }) => {
      const seeded = seed();
      try {
        await openAgents(page);
        await expect(bar(page)).toBeVisible();
        await expect(bar(page).locator("a, button")).toHaveCount(4);
        await expect(agentsTab(page)).toHaveAttribute("aria-current", "page");
        await expect(spacesTab(page)).toHaveAttribute("aria-pressed", "false");
        await expect(settingsTab(page)).not.toHaveAttribute("aria-current", /.*/);

        const needsYou = page
          .getByRole("region", { name: "Needs you" })
          .getByRole("button", { name: /^(?!More for).*\b(deploy|review)\b/ });
        await expect(needsYou).toHaveCount(2);
        await expect(agentsTab(page).locator("[data-slot='tab-badge']")).toHaveText("2");
        await expect(agentsTab(page)).toHaveAccessibleName("Terminals, 2 need you");

        const box = await bar(page).boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(49);
        expect((box?.y ?? 0) + (box?.height ?? 0), "the bar sits on the screen's bottom edge").toBeCloseTo(844, 0);
        const sizes = await Promise.all(
          (await bar(page).locator("a, button").all()).map((target) => target.boundingBox()),
        );
        for (const size of sizes) {
          expect(size?.width ?? 0).toBeGreaterThanOrEqual(44);
          expect(size?.height ?? 0).toBeGreaterThanOrEqual(44);
        }
        await expect(page.getByRole("main").getByRole("region", { name: "Spaces" }), "no spaces on Agents").toHaveCount(
          0,
        );
      } finally {
        end(seeded);
      }
    });

    test("Spaces is its own list at ?v=spaces, grouped rows under it, and Back returns to Agents", async ({ page }) => {
      const seeded = seed();
      try {
        await openAgents(page);
        const entries = await page.evaluate(() => history.length);
        await spacesTab(page).click();
        await expect(title(page, "Spaces")).toBeVisible();
        expect(param(page, "v")).toBe("spaces");
        expect(await page.evaluate(() => history.length), "Spaces is one entry over the agents").toBe(entries + 1);
        await expect(spacesTab(page)).toHaveAttribute("aria-pressed", "true");
        await expect(agentsTab(page), "Spaces is the Terminals tab's").toHaveAttribute("aria-current", "page");
        await expect(spaceRow(page, "website")).toBeVisible({ timeout: 20_000 });
        await expect(spaceRow(page, "infra")).toBeVisible();
        await expect(page.getByRole("button", { name: /\bdeploy\b/ }), "no agent rows on Spaces").toHaveCount(0);

        await page.goBack();
        await expect(title(page, "Agents")).toBeVisible();
        await expect.poll(() => param(page, "v")).toBeNull();
        await expect(agentsTab(page)).toHaveAttribute("aria-current", "page");

        // The Agents tab from Spaces goes back down to the agents rather than stacking an entry.
        await spacesTab(page).click();
        await expect(title(page, "Spaces")).toBeVisible();
        await agentsTab(page).click();
        await expect(title(page, "Agents")).toBeVisible();
        await expect.poll(() => param(page, "v")).toBeNull();
        expect(await page.evaluate(() => history.length)).toBe(entries + 1);
      } finally {
        end(seeded);
      }
    });

    test("a space row opens its screen keeping v=spaces, with no bar there, and its Back returns to Spaces", async ({
      page,
    }) => {
      const seeded = seed();
      try {
        await openAgents(page);
        await spacesTab(page).click();
        await expect(spaceRow(page, "website")).toBeVisible({ timeout: 20_000 });
        await spaceRow(page, "website").click();
        await expect(title(page, "website")).toBeVisible({ timeout: 10_000 });
        expect(param(page, "v")).toBe("spaces");
        expect(param(page, "s")).not.toBeNull();
        await expect(bar(page)).toHaveCount(0);

        await page.getByRole("button", { name: "Back to spaces" }).click();
        await expect(title(page, "Spaces")).toBeVisible();
        await expect.poll(() => param(page, "s")).toBeNull();
        expect(param(page, "v")).toBe("spaces");
        await expect(bar(page)).toBeVisible();
      } finally {
        end(seeded);
      }
    });

    test("an open terminal shows no bar, and closing it brings the bar back", async ({ page }) => {
      const seeded = seed();
      try {
        await openAgents(page);
        await page
          .getByRole("button", { name: /\btests\b/ })
          .first()
          .click();
        await expect(page.locator(`[data-terminal="${seeded.tests}"]`)).toBeVisible({ timeout: 20_000 });
        await expect(bar(page)).toHaveCount(0);
        await page.getByRole("button", { name: "Back to agents" }).click();
        await expect(title(page, "Agents")).toBeVisible();
        await expect(bar(page)).toBeVisible();
      } finally {
        end(seeded);
      }
    });

    test("the Agents tab reaches the agents after a space closed under Spaces replaced its entry", async ({ page }) => {
      const seeded = seed();
      try {
        await openAgents(page);
        await spacesTab(page).click();
        await spaceRow(page, "website").first().click();
        await expect(title(page, "website")).toBeVisible();
        // Another device closes website: its screen gives way to the Spaces list in place, with no agents list under it.
        seedSpaces([
          {
            id: "spc-infra",
            name: "infra",
            folder: mkdtempSync(join(tmpdir(), "phone-tab-bar-left-")),
            tabs: [
              { id: "tb-plan", name: "", terminal: seeded.plan },
              { id: "tb-review", name: "", terminal: seeded.review },
            ],
          },
        ]);
        await expect(title(page, "Spaces")).toBeVisible({ timeout: 15_000 });
        await agentsTab(page).click();
        await expect(title(page, "Agents")).toBeVisible();
        expect(new URL(page.url()).search).toBe("");
      } finally {
        end(seeded);
      }
    });

    test("after a reload on Spaces, the Agents tab still goes back down to the agents under it (#1695)", async ({
      page,
    }) => {
      const seeded = seed();
      try {
        await openAgents(page);
        const agents = await entry(page);
        await spacesTab(page).click();
        await expect(title(page, "Spaces")).toBeVisible();
        await page.reload();
        await expect(spaceRow(page, "website")).toBeVisible({ timeout: 20_000 });
        await agentsTab(page).click();
        await expect(title(page, "Agents")).toBeVisible();
        // Popped down to the agents' own entry, not a second Agents list stacked over it.
        await expect.poll(() => entry(page)).toBe(agents);
      } finally {
        end(seeded);
      }
    });

    test("the header's Settings gear opens Settings", async ({ page }) => {
      const seeded = seed();
      try {
        await openAgents(page);
        await settingsTab(page).click();
        await expect.poll(() => new URL(page.url()).pathname).toBe("/settings");
      } finally {
        end(seeded);
      }
    });
  });
}
