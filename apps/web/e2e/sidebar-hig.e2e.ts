import type { Page } from "@playwright/test";
import { atRest } from "./at-rest.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";

/** macOS hidden-inset titlebar variables injected by apps/desktop (78 px traffic-light safe zone, 76 px rail). */
const MAC_INSET_CSS = ":root { --titlebar-inset-start: 78px; --sidebar-rail-width: 76px; }";
const TRAFFIC_LIGHT_SAFE_RIGHT = 78;
const TITLEBAR_HEIGHT = 44;

interface FrameSample {
  readonly sliding: boolean;
  readonly termY: number | null;
  readonly termH: number | null;
  readonly termW: number | null;
  readonly mainY: number | null;
  readonly mainH: number | null;
  readonly scrollHeight: number | null;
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
      const toggleBtn = document.querySelector<HTMLElement>('[aria-label="Hide sidebar"], [aria-label="Show sidebar"]');
      const toggleWrap = toggleBtn?.closest<HTMLElement>("[data-titlebar]") ?? null;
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
        termY: tb === null ? null : Math.round(tb.y * 10) / 10,
        termH: tb === null ? null : Math.round(tb.height * 10) / 10,
        termW: tb === null ? null : Math.round(tb.width * 10) / 10,
        mainY: mb === null ? null : Math.round(mb.y * 10) / 10,
        mainH: mb === null ? null : Math.round(mb.height * 10) / 10,
        scrollHeight: term?.scrollHeight ?? null,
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
    const shell = document.querySelector<HTMLElement>("[data-keyboard-mode]");
    const content = document.querySelector<HTMLElement>("main")?.parentElement ?? null;
    const tb = document.querySelector<HTMLElement>('[data-focused="true"] [data-terminal]')?.getBoundingClientRect();
    return {
      sliding: shell?.hasAttribute("data-sidebar-sliding") === true,
      ghosts: document.querySelectorAll("[data-leaving]").length,
      marginRight: content?.style.marginRight ?? "",
      y: tb === undefined ? null : Math.round(tb.y * 10) / 10,
      h: tb === undefined ? null : Math.round(tb.height * 10) / 10,
    };
  });

const stopFrameSampler = (page: Page): Promise<readonly FrameSample[]> =>
  page.evaluate(() => {
    const stop = Reflect.get(window, "__stopHigSampler") as (() => FrameSample[]) | undefined;
    return stop?.() ?? [];
  });

async function seedWrappedOutput(page: Page): Promise<void> {
  const term = page.locator('[data-focused="true"] [data-terminal]');
  await term.click();
  await page.keyboard.type(
    "for i in $(seq 1 40); do printf 'LINE_%02d: %s\\n' $i 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghijklmnopqrstuvwxyz'; done; echo READY_3586",
  );
  await page.keyboard.press("Enter");
  await expect(term).toContainText("READY_3586", { timeout: 15_000 });
}

function expectSteadySlide(
  frames: readonly FrameSample[],
  phase: "hide" | "show",
  vert: readonly [number, number, number, number],
  held: readonly [number, number],
): void {
  expect(frames.length).toBeGreaterThan(0);
  for (const frame of frames) {
    expect([frame.termY, frame.termH, frame.mainY, frame.mainH], `0 px vertical delta during ${phase}`).toEqual(vert);
    if (frame.sliding) {
      expect([frame.termW, frame.scrollHeight], `grid and scrollback held mid-${phase}`).toEqual(held);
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

test("toggling the sidebar keeps 0 px vertical terminal delta and holds scrollback steady mid-slide (#3586)", async ({
  page,
}) => {
  await page.goto("/");
  await page.addStyleTag({ content: MAC_INSET_CSS });
  await openNewTerminal(page);
  await expect.poll(() => page.locator(":root").getAttribute("data-ready")).toBe("");
  await atRest(page);
  await seedWrappedOutput(page);
  await atRest(page);

  const baseline = await page.evaluate(() => {
    const term = document.querySelector<HTMLElement>('[data-focused="true"] [data-terminal]');
    const main = document.querySelector<HTMLElement>("main");
    const tabBar =
      document.querySelector<HTMLElement>('[role="tablist"]')?.closest<HTMLElement>("[data-titlebar]") ?? null;
    const asideHeader = document.querySelector<HTMLElement>('aside[aria-label="Workspace"] [data-titlebar]');
    if (term === null || main === null || tabBar === null || asideHeader === null) throw new Error("missing shell");
    const tb = term.getBoundingClientRect();
    const mb = main.getBoundingClientRect();
    return {
      termY: Math.round(tb.y * 10) / 10,
      termH: Math.round(tb.height * 10) / 10,
      termW: Math.round(tb.width * 10) / 10,
      mainY: Math.round(mb.y * 10) / 10,
      mainH: Math.round(mb.height * 10) / 10,
      scrollHeight: term.scrollHeight,
      tabBarH: Math.round(tabBar.getBoundingClientRect().height),
      asideHeaderH: Math.round(asideHeader.getBoundingClientRect().height),
    };
  });
  expect(baseline.tabBarH, "tab bar matches 44 px macOS titlebar height").toBe(TITLEBAR_HEIGHT);
  expect(baseline.asideHeaderH, "sidebar header matches 44 px macOS titlebar height").toBe(TITLEBAR_HEIGHT);

  const vert = [baseline.termY, baseline.termH, baseline.mainY, baseline.mainH] as const;

  await startFrameSampler(page);
  await page.getByRole("button", { name: "Hide sidebar" }).click();
  await atRest(page);
  expectSteadySlide(await stopFrameSampler(page), "hide", vert, [baseline.termW, baseline.scrollHeight]);

  const closed = await page.evaluate(() => {
    const term = document.querySelector<HTMLElement>('[data-focused="true"] [data-terminal]');
    return {
      w: Math.round((term?.getBoundingClientRect().width ?? 0) * 10) / 10,
      sh: term?.scrollHeight ?? 0,
      atBottom: term === null ? false : term.scrollHeight - term.scrollTop - term.clientHeight <= 5,
    };
  });
  expect(closed.w, "terminal refits wider once hide settles").toBeGreaterThan(baseline.termW);
  expect(closed.atBottom, "prompt stays anchored at bottom after hide settle").toBe(true);

  await startFrameSampler(page);
  await page.getByRole("button", { name: "Show sidebar" }).click();
  await atRest(page);
  expectSteadySlide(await stopFrameSampler(page), "show", vert, [closed.w, closed.sh]);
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
      const wm =
        [...(aside?.querySelectorAll<HTMLElement>("[data-titlebar] span") ?? [])].find(
          (el) => el.textContent === "Doriterm",
        ) ?? null;
      const search = aside?.querySelector<HTMLElement>('[aria-label="Command palette"]') ?? null;
      if (!aside || !toggle || !icon || !wm || !search) return null;
      return {
        toggle: toggle.getBoundingClientRect(),
        icon: icon.getBoundingClientRect(),
        wm: wm.getBoundingClientRect(),
        wmScrollW: wm.scrollWidth,
        wmClientW: wm.clientWidth,
        search: search.getBoundingClientRect(),
        asideRight: aside.getBoundingClientRect().right,
      };
    });
    expect(m, `${label}: titlebar controls present`).not.toBeNull();
    if (m === null) return;
    expect(m.toggle.left, `${label}: toggle clears 78 px traffic lights`).toBeGreaterThanOrEqual(
      TRAFFIC_LIGHT_SAFE_RIGHT,
    );
    expect(m.icon.left, `${label}: icon clears toggle`).toBeGreaterThanOrEqual(m.toggle.right + 11);
    expect(m.wm.left, `${label}: wordmark clears icon`).toBeGreaterThanOrEqual(m.icon.right + 10);
    expect(m.wmScrollW, `${label}: Doriterm wordmark never clips`).toBeLessThanOrEqual(m.wmClientW);
    expect(m.search.left, `${label}: wordmark clears Command palette`).toBeGreaterThanOrEqual(m.wm.right + 4);
    expect(m.search.right, `${label}: Command palette stays inside sidebar`).toBeLessThanOrEqual(m.asideRight);
  };

  await checkTitlebar("default width (268 px)");
  await page.evaluate(() => {
    const aside = document.querySelector<HTMLElement>('aside[aria-label="Workspace"]');
    if (aside !== null) aside.style.width = "200px";
  });
  await atRest(page);
  await checkTitlebar("narrow sidebar floor (200 px requested)");
});

test("rapid sidebar toggles settle cleanly with 0 px vertical jump and no stale slide state (#3586)", async ({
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
  expect(await termRect(page)).toEqual({ sliding: false, ghosts: 0, marginRight: "", y: before.y, h: before.h });

  // Off / reduced motion toggles instantaneously with 0 px vertical delta and no slide state.
  await page.evaluate(() => document.documentElement.setAttribute("data-motion", "off"));
  await page.getByRole("button", { name: "Show sidebar" }).click();
  expect(await termRect(page)).toEqual({ sliding: false, ghosts: 0, marginRight: "", y: before.y, h: before.h });
});
