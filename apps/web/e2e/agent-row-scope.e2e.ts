import { expect, test } from "./fixtures.ts";
import { agentRow } from "./agents.ts";
import { MACHINE_NAME } from "./machine.ts";

// The helper's own scoping guarantee (#3771): a page with a `Close <name>` tab button and an Agents row
// resolves the row, never the tab action. No app or host state is needed — the page is the whole fixture.

test("agentRow(page, ...) matches the Agents list's row, never a tab's Close button (#3771)", async ({ page }) => {
  await page.setContent(`
    <button>Close alpha</button>
    <section aria-label="Agents">
      <button>alpha</button>
    </section>
  `);

  // The page-wide form once matched whichever came first in the document; the tab's Close button
  // sits before the list, so the old helper resolved it.
  const row = agentRow(page, "alpha", false);
  await expect(row).toHaveCount(1);
  await expect(row).toHaveAccessibleName("alpha");
  await expect(row).not.toHaveAccessibleName(/Close/);
});

test("agentRow(page, ..., true) still filters rows by the machine's name (#3771)", async ({ page }) => {
  await page.setContent(`
    <button>Close alpha</button>
    <section aria-label="Agents">
      <button>alpha on ${MACHINE_NAME}</button>
      <button>alpha here</button>
    </section>
  `);

  await expect(agentRow(page, "alpha", true)).toHaveAccessibleName(`alpha on ${MACHINE_NAME}`);
  await expect(agentRow(page, "alpha", false)).toHaveAccessibleName("alpha here");
});

test("agentRow on a locator scope is taken as given, not re-scoped to the Agents region (#3771)", async ({ page }) => {
  await page.setContent(`
    <section aria-label="Agents">
      <button>beta</button>
    </section>
    <div data-sheet>
      <section aria-label="rows">
        <button>beta</button>
      </section>
    </div>
  `);

  // A caller that passes a narrower region (a sheet's own `rows` region, e2e/phone-visible-rows.e2e.ts)
  // must keep matching inside it even though no `Agents` region encloses it.
  const sheetRows = page.getByRole("region", { name: "rows", exact: true });
  await expect(agentRow(sheetRows, "beta", false)).toHaveAccessibleName("beta");
});
