import { atRest } from "./at-rest.ts";
import { gridSize } from "./core-size.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import {
  expectSteadySlide,
  MAC_INSET_CSS,
  resizesIn,
  seedWrappedOutput,
  startFrameSampler,
  stopFrameSampler,
  termRect,
} from "./sidebar-hig-probe.ts";

test.use({ serviceWorkers: "block", viewport: { width: 1280, height: 820 }, deviceScaleFactor: 1 });

test("toggling the sidebar keeps 0 px vertical delta and 0 mid-slide cols/host resizes (1 on settle) (#3586)", async ({
  page,
}) => {
  const link = await routeHcSocket(page);
  await page.goto("/");
  await page.addStyleTag({ content: MAC_INSET_CSS });
  await openNewTerminal(page);
  await expect.poll(() => page.locator(":root").getAttribute("data-ready")).toBe("");
  await atRest(page);
  await seedWrappedOutput(page);
  await atRest(page);

  const term = page.locator('[data-focused="true"] [data-terminal]');
  const baseline = await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('[data-focused="true"] [data-terminal]');
    const main = document.querySelector<HTMLElement>("main");
    const tabBar =
      document.querySelector<HTMLElement>('[role="tablist"]')?.closest<HTMLElement>("[data-titlebar]") ?? null;
    const asideHeader = document.querySelector<HTMLElement>('aside[aria-label="Workspace"] [data-titlebar]');
    if (!el || !main || !tabBar || !asideHeader) throw new Error("missing shell");
    const tb = el.getBoundingClientRect();
    const mb = main.getBoundingClientRect();
    return {
      vert: [
        Math.round(tb.y * 10) / 10,
        Math.round(tb.height * 10) / 10,
        Math.round(mb.y * 10) / 10,
        Math.round(mb.height * 10) / 10,
      ] as const,
      held: [Math.round(tb.width * 10) / 10, el.scrollHeight] as const,
      heights: [
        Math.round(tabBar.getBoundingClientRect().height),
        Math.round(asideHeader.getBoundingClientRect().height),
      ],
    };
  });
  expect(baseline.heights, "unified 44 px macOS titlebar").toEqual([44, 44]);

  const openGrid = await gridSize(term);
  const sentBeforeHide = resizesIn(link.sentFrames());
  await startFrameSampler(page);
  await page.getByRole("button", { name: "Hide sidebar" }).click();
  await page.locator("[data-sidebar-sliding]").waitFor();
  expect(await gridSize(term), "0 cols/rows change mid-hide").toBe(openGrid);
  expect(resizesIn(link.sentFrames()) - sentBeforeHide, "0 host RESIZE frames mid-hide").toBe(0);
  await atRest(page);
  expectSteadySlide(await stopFrameSampler(page), "hide", baseline.vert, baseline.held);
  await expect.poll(() => resizesIn(link.sentFrames()) - sentBeforeHide).toBe(1);
  await expect.poll(() => gridSize(term), { message: "cols refits wider once hide settles" }).not.toBe(openGrid);
  const closedGrid = await gridSize(term);
  expect((await termRect(page)).atBottom, "prompt stays anchored at bottom after hide settle").toBe(true);

  const closedHeld = await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('[data-focused="true"] [data-terminal]');
    return [Math.round((el?.getBoundingClientRect().width ?? 0) * 10) / 10, el?.scrollHeight ?? 0] as const;
  });
  const sentBeforeShow = resizesIn(link.sentFrames());
  await startFrameSampler(page);
  await page.getByRole("button", { name: "Show sidebar" }).click();
  await page.locator("[data-sidebar-sliding]").waitFor();
  expect(await gridSize(term), "0 cols/rows change mid-show").toBe(closedGrid);
  expect(resizesIn(link.sentFrames()) - sentBeforeShow, "0 host RESIZE frames mid-show").toBe(0);
  await atRest(page);
  expectSteadySlide(await stopFrameSampler(page), "show", baseline.vert, closedHeld);
  await expect.poll(() => resizesIn(link.sentFrames()) - sentBeforeShow).toBe(1);
  await expect.poll(() => gridSize(term), { message: "cols restores to open width once show settles" }).toBe(openGrid);
  expect((await termRect(page)).atBottom, "prompt stays anchored at bottom after show settle").toBe(true);
});

test("Doriterm wordmark, traffic-lights safe zone, and sidebar toggle stay unclipped and non-overlapping (#3586)", async ({
  page,
}) => {
  await page.goto("/");
  await page.addStyleTag({ content: MAC_INSET_CSS });
  await expect(page.getByRole("complementary", { name: "Workspace" })).toBeVisible({ timeout: 20_000 });
  await atRest(page);

  const checkTitlebar = async (label: string): Promise<void> => {
    const m = await page.evaluate(() => {
      const aside = document.querySelector<HTMLElement>('aside[aria-label="Workspace"]');
      const toggle = document.querySelector<HTMLElement>('[aria-label="Hide sidebar"]');
      const icon = aside?.querySelector<HTMLElement>("[data-titlebar] img") ?? null;
      const wm = [...(aside?.querySelectorAll<HTMLElement>("[data-titlebar] span") ?? [])].find(
        (el) => el.textContent === "Doriterm",
      );
      const search = aside?.querySelector<HTMLElement>('[aria-label="Command palette"]') ?? null;
      if (!aside || !toggle || !icon || !wm || !search) return null;
      const [tr, ir, wr, sr] = [toggle, icon, wm, search].map((el) => el.getBoundingClientRect());
      return { tr, ir, wr, sr, sw: wm.scrollWidth, cw: wm.clientWidth, right: aside.getBoundingClientRect().right };
    });
    expect(m, `${label}: titlebar controls present`).not.toBeNull();
    if (!m || !m.tr || !m.ir || !m.wr || !m.sr) return;
    expect(m.tr.left, `${label}: toggle clears 78 px traffic lights`).toBeGreaterThanOrEqual(78);
    expect(m.ir.left, `${label}: icon clears toggle`).toBeGreaterThanOrEqual(m.tr.right + 11);
    expect(m.wr.left, `${label}: wordmark clears icon`).toBeGreaterThanOrEqual(m.ir.right + 10);
    expect(m.sw, `${label}: Doriterm wordmark never clips`).toBeLessThanOrEqual(m.cw);
    expect(m.sr.left, `${label}: wordmark clears Command palette`).toBeGreaterThanOrEqual(m.wr.right + 4);
    expect(m.sr.right, `${label}: Command palette stays inside sidebar`).toBeLessThanOrEqual(m.right);
  };

  await checkTitlebar("default width (268 px)");
  await page.evaluate(() => {
    const aside = document.querySelector<HTMLElement>('aside[aria-label="Workspace"]');
    if (aside !== null) aside.style.width = "200px";
  });
  await atRest(page);
  await checkTitlebar("narrow sidebar floor (200 px requested)");
});

test("rapid mid-reverse toggles and Off motion settle with 0 px vertical jump and zero orphan state (#3586)", async ({
  page,
}) => {
  await page.goto("/");
  await page.addStyleTag({ content: MAC_INSET_CSS });
  await openNewTerminal(page);
  await expect.poll(() => page.locator(":root").getAttribute("data-ready")).toBe("");
  await atRest(page);

  const before = await termRect(page);
  expect(before.y).not.toBeNull();

  await page.getByRole("button", { name: "Hide sidebar" }).click();
  await page.waitForTimeout(40);
  await page.getByRole("button", { name: "Show sidebar" }).click();
  expect(await page.locator("[data-leaving]").count(), "mid-reverse Show cancels leaving sidebar ghost").toBe(0);
  await page.waitForTimeout(40);
  await page.getByRole("button", { name: "Hide sidebar" }).click();
  await atRest(page);
  expect(await termRect(page)).toMatchObject({ sliding: false, ghosts: 0, marginRight: "", y: before.y, h: before.h });

  await page.evaluate(() => document.documentElement.setAttribute("data-motion", "off"));
  await page.getByRole("button", { name: "Show sidebar" }).click();
  expect(await termRect(page)).toMatchObject({ sliding: false, ghosts: 0, marginRight: "", y: before.y, h: before.h });
});

test("booting with sidebar closed slides cleanly with GridHold on first Show (#3586)", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("doriface.layout", JSON.stringify({ sidebar: false })));
  const link = await routeHcSocket(page);
  await page.goto("/");
  await page.addStyleTag({ content: MAC_INSET_CSS });
  await openNewTerminal(page);
  await expect.poll(() => page.locator(":root").getAttribute("data-ready")).toBe("");
  await atRest(page);

  const term = page.locator('[data-focused="true"] [data-terminal]');
  const closedGrid = await gridSize(term);
  const before = await termRect(page);
  const sentBefore = resizesIn(link.sentFrames());
  await page.getByRole("button", { name: "Show sidebar" }).click();
  await page.locator("[data-sidebar-sliding]").waitFor();
  expect(await gridSize(term), "0 cols/rows change mid-first-show").toBe(closedGrid);
  expect(resizesIn(link.sentFrames()) - sentBefore, "0 host RESIZE frames mid-first-show").toBe(0);
  await atRest(page);
  await expect.poll(() => resizesIn(link.sentFrames()) - sentBefore).toBe(1);
  await expect
    .poll(() => gridSize(term), { message: "cols refits narrower once first Show settles" })
    .not.toBe(closedGrid);
  expect(await termRect(page)).toMatchObject({ sliding: false, ghosts: 0, marginRight: "", y: before.y, h: before.h });
});
