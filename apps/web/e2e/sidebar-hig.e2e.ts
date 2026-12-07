import type { Page } from "@playwright/test";
import { FrameKind } from "../../../packages/protocol/src/frame.ts";
import { atRest } from "./at-rest.ts";
import { gridSize } from "./core-size.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";

const MAC_INSET_CSS = ":root { --titlebar-inset-start: 78px; --sidebar-rail-width: 76px; }";
const resizesIn = (frames: readonly Buffer[]): number => frames.filter((frame) => frame[4] === FrameKind.Resize).length;

interface FrameSample {
  readonly sliding: boolean;
  readonly vert: readonly [number | null, number | null, number | null, number | null];
  readonly held: readonly [number | null, number | null];
  readonly toggleZ: number;
  readonly ghostZ: number | null;
  readonly tabBarLeft: number | null;
  readonly visibleBrandLeft: number | null;
}

const startFrameSampler = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const samples: FrameSample[] = [];
    let active = true;
    const tick = (): void => {
      const term = document.querySelector<HTMLElement>('[data-focused="true"] [data-terminal]');
      const main = document.querySelector<HTMLElement>("main");
      const toggleWrap =
        document
          .querySelector<HTMLElement>('[aria-label="Hide sidebar"], [aria-label="Show sidebar"]')
          ?.closest<HTMLElement>("[data-titlebar]") ?? null;
      const ghost = document.querySelector<HTMLElement>("[data-leaving]");
      const tabBar =
        document.querySelector<HTMLElement>('[role="tablist"]')?.closest<HTMLElement>("[data-titlebar]") ?? null;
      const shell = document.querySelector<HTMLElement>("[data-keyboard-mode]");
      let visibleBrandLeft: number | null = null;
      for (const brand of document.querySelectorAll<HTMLElement>("[data-sidebar-brand]")) {
        if (Number.parseFloat(getComputedStyle(brand).opacity) > 0.05) {
          const wm = [...brand.querySelectorAll<HTMLElement>("span")].find((el) => el.textContent === "Doriterm");
          const rect = (wm ?? brand).getBoundingClientRect();
          if (rect.width > 0) visibleBrandLeft = Math.round(rect.left * 10) / 10;
        }
      }
      const tb = term?.getBoundingClientRect() ?? null;
      const mb = main?.getBoundingClientRect() ?? null;
      const tabb = tabBar?.getBoundingClientRect() ?? null;
      const rawToggleZ = toggleWrap === null ? 0 : Number.parseInt(getComputedStyle(toggleWrap).zIndex, 10);
      const rawGhostZ = ghost === null ? null : Number.parseInt(getComputedStyle(ghost).zIndex, 10);
      samples.push({
        sliding: shell?.hasAttribute("data-sidebar-sliding") === true,
        vert: [
          tb === null ? null : Math.round(tb.y * 10) / 10,
          tb === null ? null : Math.round(tb.height * 10) / 10,
          mb === null ? null : Math.round(mb.y * 10) / 10,
          mb === null ? null : Math.round(mb.height * 10) / 10,
        ],
        held: [tb === null ? null : Math.round(tb.width * 10) / 10, term?.scrollHeight ?? null],
        toggleZ: Number.isFinite(rawToggleZ) ? rawToggleZ : 0,
        ghostZ: rawGhostZ === null ? null : Number.isFinite(rawGhostZ) ? rawGhostZ : 0,
        tabBarLeft: tabb === null ? null : Math.round(tabb.left * 10) / 10,
        visibleBrandLeft,
      });
      if (active) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    Reflect.set(window, "__stopHigSampler", () => {
      active = false;
      return samples;
    });
  });

const termRect = (page: Page) =>
  page.evaluate(() => {
    const term = document.querySelector<HTMLElement>('[data-focused="true"] [data-terminal]');
    const tb = term?.getBoundingClientRect();
    return {
      sliding: document.querySelector("[data-keyboard-mode]")?.hasAttribute("data-sidebar-sliding") === true,
      ghosts: document.querySelectorAll("[data-leaving]").length,
      marginRight: document.querySelector<HTMLElement>("main")?.parentElement?.style.marginRight ?? "",
      y: tb === undefined ? null : Math.round(tb.y * 10) / 10,
      h: tb === undefined ? null : Math.round(tb.height * 10) / 10,
      atBottom: term === null ? false : term.scrollHeight - term.scrollTop - term.clientHeight <= 5,
    };
  });

const stopFrameSampler = (page: Page): Promise<readonly FrameSample[]> =>
  page.evaluate(() => (Reflect.get(window, "__stopHigSampler") as (() => FrameSample[]) | undefined)?.() ?? []);

async function seedWrappedOutput(page: Page): Promise<void> {
  const term = page.locator('[data-focused="true"] [data-terminal]');
  await term.click();
  await page.keyboard.type(
    "for i in $(seq 1 40); do printf 'LINE_%02d: %s\\n' $i 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghijklmnopqrstuvwxyz'; done; printf 'READY_%s\\n' 3586",
  );
  await page.keyboard.press("Enter");
  await expect(term).toContainText("READY_3586", { timeout: 15_000 });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const el = document.querySelector<HTMLElement>('[data-focused="true"] [data-terminal]');
        return el !== null && el.scrollHeight > el.clientHeight;
      }),
    )
    .toBe(true);
}

function expectSteadySlide(
  frames: readonly FrameSample[],
  phase: "hide" | "show",
  vert: readonly [number, number, number, number],
  held: readonly [number, number],
): void {
  expect(frames.length).toBeGreaterThan(0);
  for (const frame of frames) {
    expect(frame.vert, `0 px vertical delta during ${phase}`).toEqual(vert);
    if (frame.sliding) {
      expect(frame.held, `grid and scrollback held mid-${phase}`).toEqual(held);
      if (phase === "show" && frame.visibleBrandLeft !== null) {
        expect(frame.visibleBrandLeft, "visible Doriterm clears traffic lights and toggle").toBeGreaterThanOrEqual(104);
      }
    }
    if (phase === "hide" && frame.ghostZ !== null) {
      expect(frame.ghostZ, "ghost stays below toggle").toBeLessThan(frame.toggleZ);
    }
    if (frame.tabBarLeft !== null) {
      expect(frame.tabBarLeft).toBeGreaterThanOrEqual(105);
      expect(frame.tabBarLeft).toBeLessThanOrEqual(269);
    }
  }
}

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
  const closedGrid = await gridSize(term);
  expect(closedGrid, "cols refits wider once hide settles").not.toBe(openGrid);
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
  expect(await gridSize(term), "cols restores to open width once show settles").toBe(openGrid);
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
