// The terminal labelled dori.role=lead reads "Lead" wherever a person picks a terminal; a lane and an unlabelled one do not.
import { devices, type Locator, type Page } from "@playwright/test";
import { endAgent } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { seedSpaces } from "./layout-doc.ts";
import { MACHINE_NAME } from "./machine.ts";
import { hcOn } from "./machine-switch.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { rows } from "./sidebar-measure.ts";
import { tabOf } from "./tab-strip.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block" });

endOwnTerminals();

const { defaultBrowserType: _browser, ...iphone } = devices["iPhone 14"];
const badge = (scope: Locator) => scope.locator('[data-slot="badge"]').filter({ hasText: /^Lead$/ });

/** An idle agent in the space `shop`, with the role a Dori gives it, if any. */
function startAgent(name: string, role?: string, core: "host" | "machine" = "host"): string {
  const labels = ["--label", "space=shop", ...(role === undefined ? [] : ["--label", `dori.role=${role}`])];
  const report = "printf '\\033]7501;state=idle\\033\\\\'; sleep 600; :";
  const started: unknown = JSON.parse(hcOn(core, ["run", "--bg", "--name", name, ...labels, "--", "sh", "-c", report]));
  if (typeof started !== "object" || started === null || !("address" in started)) throw new Error("hc run: no address");
  return String(started.address);
}

/** The lead and a lane side by side in one tab, and an agent with no role in the next. */
function seed(): { readonly lead: string; readonly lane: string; readonly plain: string } {
  const made = { lead: startAgent("orders", "lead"), lane: startAgent("icon-set", "lane"), plain: startAgent("notes") };
  seedSpaces([
    {
      id: "spc-shop",
      name: "shop",
      folder: "",
      tabs: [
        { id: "tb-lead", name: "", terminal: made.lead, beside: [made.lane] },
        { id: "tb-plain", name: "", terminal: made.plain },
      ],
    },
  ]);
  return made;
}

const place = (page: Page) => page.locator("[data-lead-place]");
const paneOf = (page: Page, address: string) => page.locator(`[data-terminal="${address}"]`);

/** The lead on the added machine, and an agent on this one to look at meanwhile; ends the lead, which is not this core's. */
async function withLeadAway(run: (lead: string) => Promise<void>): Promise<void> {
  const lead = startAgent("orders", "lead", "machine");
  startAgent("notes");
  try {
    await run(`${MACHINE_NAME}/${lead}`);
  } finally {
    endAgent("machine", lead);
  }
}

const row = (page: Page, name: string) =>
  rows(page.getByRole("complementary", { name: "Workspace" })).filter({ has: page.locator(`[title="${name}"]`) });

test("the sidebar, the tab, the pane header and the palette mark the lead alone, and follow its label", async ({
  page,
}) => {
  const { lead, lane, plain } = seed();
  await page.goto(`/?t=${lead}`);
  await expect(row(page, "orders")).toHaveAccessibleName(/\borders Lead\b/, { timeout: 20_000 });
  await expect(badge(row(page, "icon-set"))).toHaveCount(0);
  await expect(badge(row(page, "notes"))).toHaveCount(0);

  await expect(await tabOf(page, lead)).toHaveAccessibleName(/\borders Lead\b/);
  await expect(badge(await tabOf(page, plain))).toHaveCount(0);
  const header = (address: string) =>
    page.locator("[data-pane-kind=terminal]", { has: page.locator(`[data-terminal="${address}"]`) }).locator("header");
  await expect(badge(header(lead))).toBeVisible();
  await expect(badge(header(lane))).toHaveCount(0);

  await page.keyboard.press("ControlOrMeta+Shift+P");
  await page.getByRole("combobox", { name: "Command" }).fill("lead");
  await expect(page.getByRole("group", { name: "Agents" }).getByRole("option")).toHaveText([/^ordersLead/]);
  await page.keyboard.press("Escape");

  // The role is read live: a terminal that stops leading loses the mark without a reload.
  hcOn("host", ["label", lead, "dori.role=lane"]);
  await expect(badge(page.locator("body"))).toHaveCount(0);
});

test("the status bar says where a lead on another machine is, and a press opens it", async ({ page }) => {
  await withLeadAway(async (lead) => {
    await page.goto("/");
    await row(page, "notes").click({ timeout: 20_000 });
    await expect(place(page)).toHaveAccessibleName(new RegExp(`^Lead ${MACHINE_NAME} .*shop$`), { timeout: 20_000 });
    await place(page).click();
    await expect(paneOf(page, lead)).toBeVisible({ timeout: 20_000 });
    // The only lead is in focus: the bar's own breadcrumb says where it is.
    await expect(place(page)).toHaveCount(0);
  });
});

test.describe("on a phone", () => {
  test.use({ ...iphone });

  test("the agents list, the space's tabs and the terminal's header mark the lead alone", async ({ page }) => {
    const { plain } = seed();
    await page.goto("/");
    const card = (name: string) => page.locator("[data-agent-card]", { has: page.locator(`[title="${name}"]`) });
    await expect(card("orders")).toHaveAccessibleName(/\borders Lead\b/, { timeout: 20_000 });
    await expect(badge(page.locator("[data-agent-card]"))).toHaveCount(1);

    await page
      .getByRole("navigation", { name: "Sections" })
      .getByRole("button", { name: /^Spaces/ })
      .click();
    await page
      .getByRole("button", { name: /^shop\b/ })
      .first()
      .click();
    const tab = (name: string) => page.locator("[data-tab-map]").filter({ hasText: name });
    // The split tab's header, and in its map the one pane that leads.
    await expect(badge(tab("orders"))).toHaveCount(2);
    await expect(badge(tab("notes"))).toHaveCount(0);

    await page
      .getByRole("navigation", { name: "Sections" })
      .getByRole("button", { name: /^Agents/ })
      .click();
    await card("orders").click();
    await expect(badge(page.getByRole("banner"))).toBeVisible();
    await page.getByRole("button", { name: "Back to agents" }).click();
    await card("notes").click();
    await expect(page.locator(`[data-terminal="${plain}"]`)).toBeVisible({ timeout: 20_000 });
    await expect(badge(page.getByRole("banner"))).toHaveCount(0);
  });

  test("the sheet of several leads does not come back open with a later second lead", async ({ page }) => {
    const { lane } = seed();
    const role = (value: string) => hcOn("host", ["label", lane, `dori.role=${value}`]);
    role("lead");
    await page.goto("/");
    await place(page).filter({ hasText: "2 leads" }).click({ timeout: 20_000 });
    const sheet = page.getByRole("dialog", { name: "Leads" });
    await expect(sheet.getByRole("button", { name: /^Lead / })).toHaveCount(2);
    role("lane");
    await expect(sheet).toHaveCount(0);
    role("lead");
    await expect(place(page)).toContainText("2 leads");
    await expect(sheet).toHaveCount(0);
  });

  test("a line over the tab bar says where a lead on another machine is, on every list, and a tap opens it", async ({
    page,
  }) => {
    await withLeadAway(async (lead) => {
      await page.goto("/?v=spaces");
      await expect(page.getByRole("heading", { level: 1, name: "Spaces" })).toBeVisible({ timeout: 20_000 });
      await expect(place(page)).toHaveText(`Leadordersshop·${MACHINE_NAME}`, { timeout: 20_000 });
      await page.getByRole("button", { name: /^Devices/ }).click();
      await place(page).click();
      await expect(paneOf(page, lead)).toBeVisible({ timeout: 20_000 });
    });
  });
});
