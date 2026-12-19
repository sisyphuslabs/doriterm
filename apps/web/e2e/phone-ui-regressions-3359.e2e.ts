// Regression proofs for #3359:
// 1. Phone key bar pins "Type in a field" (input card toggle) in Actions on both fresh and custom rows.
// 2. Phone terminal header keeps vertical clearance above its bottom border under iOS safe-area insets (--safe-top)
//    and horizontal breathing room between the agent badge and title.
// 3. Phone AgentCard puts name and space · machine on separate lines so neither crushes to ~5 chars at 390 px,
//    aligns the sub-agent fold without colliding or floating over an empty line, and keeps the tree guide tight to the tile.
import { runAddress } from "./run-address.ts";
import type { Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { endAgent, startAgent } from "./agents.ts";
import { expect, laidOutBox, test } from "./fixtures.ts";
import { atRest } from "./at-rest.ts";
import { hcOn } from "./machine-switch.ts";
import { keysBar, openPhoneTerminal, PHONE, seedKeyBar } from "./phone-key-bar.ts";
import { showAges } from "./sidebar-measure.ts";

test.use({ serviceWorkers: "block", ...PHONE });

const SHOTS_DIR = process.env["QA_SHOTS_DIR"];
const PHASE = process.env["QA_PHASE"] ?? "after";

async function maybeShot(page: Page, name: string, clip?: { x: number; y: number; width: number; height: number }) {
  if (!SHOTS_DIR) return;
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.screenshot({ path: join(SHOTS_DIR, `${name}-${PHASE}.png`), ...(clip ? { clip } : {}) });
}

const actionLabels = (page: Page) =>
  keysBar(page)
    .getByRole("group", { name: "Actions", exact: true })
    .getByRole("button")
    .evaluateAll((buttons) => buttons.map((b) => b.getAttribute("aria-label") ?? ""));

const stripLabels = (page: Page) =>
  keysBar(page)
    .getByRole("group", { name: "Keys", exact: true })
    .getByRole("button")
    .evaluateAll((buttons) => buttons.map((b) => b.getAttribute("aria-label") ?? ""));

for (const theme of ["night", "day"] as const) {
  test.describe(`theme=${theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme === "day" ? "light" : "dark" });
      await page.addInitScript((chosen) => {
        localStorage.setItem("doriface.appearance", JSON.stringify({ theme: chosen, custom: [] }));
      }, theme);
    });

    test("bug 1 & 2: pinned Type in a field button on key bar and header spacing under --safe-top: 59px", async ({
      page,
    }) => {
      // Inject a real iPhone Dynamic Island safe-area inset before opening the terminal.
      await page.addInitScript(() => {
        document.addEventListener("DOMContentLoaded", () => {
          const style = document.createElement("style");
          style.textContent = ":root { --safe-top: 59px !important; }";
          document.head.append(style);
        });
      });

      // Start a session with an agent label so the [omo] badge draws in PhoneHeader.
      const run = Date.now().toString(36);
      const sessionName = `worker-session-${run}`;
      const out = hcOn("host", [
        "run",
        "--bg",
        "--name",
        sessionName,
        "--label",
        "space=home-workspace",
        "--label",
        "agent=omo",
        "--",
        "sh",
        "-c",
        "printf '\\033]7501;state=working:app=omo\\033\\\\'; echo '2/8 done; build artifacts verified and all 7 checks completed cleanly'; echo 'line 2 output for terminal header spacing check'; sleep 600; :",
      ]);
      const addr = runAddress(out);
      try {
        // Seed a custom key row like a returning user without "compose".
        await seedKeyBar(page, ["ctrl", "cmd", "shift", "tab", "alt", "esc"]);
        await page.goto("/");
        const row = page.getByRole("button", { name: new RegExp(`\\b${sessionName}\\b`) }).first();
        await expect(row).toBeVisible({ timeout: 20_000 });
        await row.tap();

        const header = page.getByRole("banner");
        await expect(header).toBeVisible({ timeout: 15_000 });
        await expect(keysBar(page)).toBeVisible({ timeout: 15_000 });
        await expect(page.locator(`[data-terminal="${addr}"]`)).toContainText("2/8 done", { timeout: 15_000 });
        await atRest(page);

        await maybeShot(page, `bug2-header-390-${theme}`, { x: 0, y: 0, width: 390, height: 220 });
        await maybeShot(page, `bug1-keybar-390-${theme}`, { x: 0, y: 660, width: 390, height: 184 });

        // Bug 2 assertions: header bottom clearance >= 8 px below circular split button & subtitle under --safe-top: 59px
        const headerBox = await laidOutBox(header);
        const splitBox = await laidOutBox(header.getByRole("button", { name: "Split pane", exact: true }));
        const subBox = await laidOutBox(header.locator("p").first());
        const badgeBox = await laidOutBox(header.locator("[data-agent-badge]"));
        const titleBox = await laidOutBox(header.getByRole("heading", { level: 1 }));

        expect(
          headerBox.y + headerBox.height - (splitBox.y + splitBox.height),
          "split button bottom clearance",
        ).toBeGreaterThanOrEqual(8);
        expect(
          headerBox.y + headerBox.height - (subBox.y + subBox.height),
          "subtitle bottom clearance",
        ).toBeGreaterThanOrEqual(8);
        expect(titleBox.x - (badgeBox.x + badgeBox.width), "agent badge to title gap").toBeGreaterThanOrEqual(8);
        expect(splitBox.y, "split button clears --safe-top").toBeGreaterThanOrEqual(59);

        // Bug 1 assertions: "Type in a field" is pinned in Actions (not missing, not duplicated in Keys)
        expect(await actionLabels(page)).toEqual([
          "Type in a field",
          expect.stringMatching(/^Dictate into /),
          "Show keyboard",
        ]);
        expect(await stripLabels(page)).not.toContain("Type in a field");

        const composeBtn = keysBar(page).getByRole("button", { name: "Type in a field", exact: true });
        await composeBtn.click();
        await expect(composeBtn).toHaveAttribute("aria-pressed", "true");
        await expect(page.getByRole("group", { name: "Input card", exact: true })).toBeVisible();
        await maybeShot(page, `bug1-keybar-card-open-390-${theme}`, { x: 0, y: 560, width: 390, height: 284 });
      } finally {
        endAgent("host", addr);
      }
    });

    test("bug 3: phone AgentCard keeps long names and space·machine readable, aligns sub-agent fold and tree guide", async ({
      page,
    }) => {
      const run = Date.now().toString(36).slice(-3);
      // A 23-character name like Q's personal-yelim-20261202, unique per run: it must fit the first line whole (#3363).
      const parentName = `personal-yelim-${Date.now().toString(36).slice(-8).padStart(8, "0")}`;
      const childName = `sub-worker-2026${run}`;
      const dutyName = `duty-${run}`;
      const space = "workspace-main";

      const p = startAgent("host", parentName, "idle", space);
      const c = startAgent("host", childName, "working", space, p);
      const d = startAgent("host", dutyName, `idle:msg=${btoa("1 monitor live")}`, space);
      try {
        await showAges(page);
        await page.goto("/");
        await expect(page.getByRole("button", { name: new RegExp(`\\b${parentName}\\b`) }).first()).toBeVisible({
          timeout: 20_000,
        });

        // Pin parent and duty so they render together in the Pinned card just like the report.
        const pin = async (name: string) => {
          await page.getByRole("button", { name: `More for ${name}` }).tap();
          await page.getByRole("menuitem", { name: "Pin to top" }).tap();
        };
        await pin(parentName);
        await pin(dutyName);

        const pinned = page.getByRole("region", { name: "Pinned", exact: true });
        const parentCard = pinned.locator("[data-agent-card]").filter({ hasText: parentName }).first();
        const childCard = pinned.locator("[data-agent-card]").filter({ hasText: childName }).first();
        const dutyCard = pinned.locator("[data-agent-card]").filter({ hasText: dutyName }).first();
        await expect(childCard).toBeVisible({ timeout: 15_000 });
        await expect(dutyCard).toBeVisible({ timeout: 15_000 });

        const pinnedBox = await laidOutBox(pinned);
        await maybeShot(page, `bug3-pinned-card-390-${theme}`, {
          x: 0,
          y: Math.max(0, Math.floor(pinnedBox.y) - 8),
          width: 390,
          height: Math.min(844 - Math.max(0, Math.floor(pinnedBox.y) - 8), Math.ceil(pinnedBox.height) + 24),
        });

        // 1. Name and where (space · machine) are on separate lines on every card.
        await Promise.all(
          (
            [
              ["parent", parentCard],
              ["child", childCard],
              ["duty", dutyCard],
            ] as const
          ).map(async ([label, card]) => {
            const [nameBox, whereBox] = await Promise.all([
              laidOutBox(card.locator("[data-card-name]")),
              laidOutBox(card.locator("[data-card-where]").first()),
            ]);
            expect(whereBox.y, `${label}: where sits on a separate line below name`).toBeGreaterThanOrEqual(
              nameBox.y + nameBox.height - 2,
            );
            // The pin and the age share the where line, never the name's (#3363).
            const meta = await laidOutBox(card.locator("time"));
            expect(meta.y, `${label}: age sits below the name`).toBeGreaterThanOrEqual(nameBox.y + nameBox.height - 2);
            expect(
              Math.abs(meta.y + meta.height / 2 - (whereBox.y + whereBox.height / 2)),
              `${label}: age shares the where line`,
            ).toBeLessThanOrEqual(4);
          }),
        );

        // 2. Long names are NOT truncated at 390 px: the 23-character parent name has the whole first line (#3363).
        //    The child's space is whole too; the parent's shares its line with the pin, the age and the fold, so it
        //    keeps at least its row floor (five characters and the ellipsis) instead.
        const measured = await Promise.all(
          [parentCard, childCard].map((card) =>
            card.evaluate((el) => {
              const nameEl = el.querySelector<HTMLElement>("[data-card-name]");
              const whereEl = el.querySelector<HTMLElement>("[data-card-where]");
              const pen = document.createElement("canvas").getContext("2d");
              if (pen !== null && whereEl !== null) pen.font = getComputedStyle(whereEl).font;
              const text = whereEl?.textContent ?? "";
              return {
                nameOverflow: nameEl ? nameEl.scrollWidth - nameEl.clientWidth : -1,
                whereOverflow: whereEl ? whereEl.scrollWidth - whereEl.clientWidth : -1,
                whereWidth: whereEl?.clientWidth ?? 0,
                floor: pen === null ? Number.POSITIVE_INFINITY : pen.measureText(`${text.slice(0, 5)}\u2026`).width,
              };
            }),
          ),
        );
        const [parentFit, childFit] = measured;
        expect(parentFit?.nameOverflow, "parent name must not truncate").toBeLessThanOrEqual(1);
        expect(childFit?.nameOverflow, "child name must not truncate").toBeLessThanOrEqual(1);
        expect(childFit?.whereOverflow, "child space must not truncate").toBeLessThanOrEqual(1);
        expect(parentFit?.whereWidth, "parent space keeps its row floor").toBeGreaterThanOrEqual(
          Math.floor(parentFit?.floor ?? Number.POSITIVE_INFINITY),
        );

        // 3. Sub-agent fold ("1 sub-agent") does not collide with parent where line and sits on the same bottom band.
        const fold = parentCard.locator("..").locator("[data-agent-fold]");
        const foldBox = await laidOutBox(fold);
        const parentWhereBoxes = await parentCard
          .locator("[data-card-where]")
          .evaluateAll((els) => els.map((el) => el.getBoundingClientRect()));
        const lastWhere = parentWhereBoxes.at(-1);
        expect(lastWhere, "parent has where parts").toBeDefined();
        const metaBox = await laidOutBox(parentCard.locator("[data-card-meta]"));
        expect(metaBox.x + metaBox.width, "pin and age do not collide with sub-agent fold").toBeLessThanOrEqual(
          foldBox.x - 4,
        );
        if (lastWhere) {
          expect(lastWhere.right, "where does not collide with pin and age").toBeLessThanOrEqual(metaBox.x);
          expect(
            Math.abs(foldBox.y - lastWhere.y),
            "sub-agent fold aligns vertically with where line",
          ).toBeLessThanOrEqual(8);
        }

        // 4. Child tree guide sits close to the child tile (<= 12 px, not detached by 20 px pl-5).
        const guideBox = await laidOutBox(childCard.locator("[data-tree-guides]"));
        const tileBox = await laidOutBox(childCard.locator("[data-card-tile]"));
        expect(
          tileBox.x - (guideBox.x + guideBox.width),
          "tree guide connects tightly to child tile",
        ).toBeLessThanOrEqual(12);
      } finally {
        endAgent("host", c);
        endAgent("host", p);
        endAgent("host", d);
      }
    });
  });
}

// Keep fresh-bar check too (no custom seed)
test("bug 1 fresh bar: Type in a field is pinned without Settings", async ({ page }) => {
  await openPhoneTerminal(page, 390);
  expect(await actionLabels(page)).toEqual([
    "Type in a field",
    expect.stringMatching(/^Dictate into /),
    "Hide keyboard",
  ]);
});
