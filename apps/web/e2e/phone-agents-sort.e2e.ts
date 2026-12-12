import { devices } from "@playwright/test";
import { endAgent, startAgent } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { hcOn } from "./machine-switch.ts";

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 14"];
test.use({ ...phone, serviceWorkers: "block" });

/** The terminals one core lists, so a spec can end them all and count from zero. */
function addressesOn(core: "host" | "machine"): string[] {
  const listed: unknown = JSON.parse(hcOn(core, ["ls", "--json"]));
  const terminals = typeof listed === "object" && listed !== null ? Reflect.get(listed, "terminals") : undefined;
  if (!Array.isArray(terminals)) return [];
  return terminals.map((terminal: unknown) =>
    typeof terminal === "object" && terminal !== null ? String(Reflect.get(terminal, "address")) : "",
  );
}

test("with agents, the phone lists them by state under filter pills; its header holds New tab and Settings only", async ({
  page,
}) => {
  const blocked = startAgent("host", "pillask", "blocked");
  const working = startAgent("host", "pillwork", "working");
  try {
    await page.goto("/");
    const pills = page.getByRole("radiogroup", { name: "Show agents" });
    await expect(pills.getByRole("radio", { name: /^Needs you/ })).toBeVisible({ timeout: 20_000 });
    await expect(pills.getByRole("radio", { name: "All" })).toHaveAttribute("aria-checked", "true");
    // The pills are the phone's sort: no sort control, and the jump field is its search (phone redesign P1).
    await expect(page.getByRole("button", { name: "Sort agents" })).toHaveCount(0);
    const header = page.locator("header[data-titlebar]");
    const names = await header
      .locator("button, a")
      .evaluateAll((all) => all.map((control) => control.getAttribute("aria-label")));
    expect(names).toEqual(["New tab", "Settings"]);
    const width = page.viewportSize()?.width ?? 0;
    expect(width).toBe(390);
    const edges = await header
      .locator("button, a")
      .evaluateAll((all) => all.map((control) => control.getBoundingClientRect().right));
    expect(Math.max(...edges)).toBeLessThanOrEqual(width);

    // A pill shows its state's card alone; All brings every state back.
    await pills.getByRole("radio", { name: /^Working/ }).click();
    await expect(page.getByRole("region", { name: "Working", exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Needs you", exact: true })).toHaveCount(0);
    await pills.getByRole("radio", { name: "All" }).click();
    await expect(page.getByRole("region", { name: "Needs you", exact: true })).toBeVisible();
  } finally {
    endAgent("host", blocked);
    endAgent("host", working);
  }
});

test("with two machines and no agent, the phone shows no sort control and no filter pills", async ({ page }) => {
  for (const core of ["host", "machine"] as const) {
    for (const address of addressesOn(core)) hcOn(core, ["kill", address]);
  }
  await expect.poll(() => [...addressesOn("host"), ...addressesOn("machine")], { timeout: 20_000 }).toEqual([]);

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("status").filter({ hasText: "No terminals yet" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Sort agents" })).toHaveCount(0);
  await expect(page.getByRole("radiogroup", { name: "Show agents" })).toHaveCount(0);
});
