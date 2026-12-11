import type { Page } from "@playwright/test";
import { FrameKind } from "../../../packages/protocol/src/frame.ts";
import { expect } from "./fixtures.ts";

export const MAC_INSET_CSS = ":root { --titlebar-inset-start: 78px; --sidebar-rail-width: 76px; }";
export const resizesIn = (frames: readonly Buffer[]): number =>
  frames.filter((frame) => frame[4] === FrameKind.Resize).length;

export interface FrameSample {
  readonly sliding: boolean;
  readonly vert: readonly [number | null, number | null, number | null, number | null];
  readonly width: number | null;
  readonly toggleZ: number;
  readonly ghostZ: number | null;
  readonly tabBarLeft: number | null;
  readonly visibleBrandLeft: number | null;
}

export const startFrameSampler = (page: Page): Promise<void> =>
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
        width: tb === null ? null : Math.round(tb.width * 10) / 10,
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

export const stopFrameSampler = (page: Page): Promise<readonly FrameSample[]> =>
  page.evaluate(() => (Reflect.get(window, "__stopHigSampler") as (() => FrameSample[]) | undefined)?.() ?? []);

export const termRect = (page: Page) =>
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

export async function seedWrappedOutput(page: Page): Promise<void> {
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

export function expectSteadySlide(
  frames: readonly FrameSample[],
  phase: "hide" | "show",
  vert: readonly [number, number, number, number],
  startWidth: number,
): void {
  expect(frames.length).toBeGreaterThan(0);
  let last = startWidth;
  const slidingWidths = new Set<number>();
  for (const frame of frames) {
    expect(frame.vert, `0 px vertical delta during ${phase}`).toEqual(vert);
    if (frame.sliding) {
      // A local terminal follows the content's width every frame (live resize): it only ever moves toward the slide's end.
      const width = frame.width ?? last;
      if (phase === "hide") expect(width, `terminal widens with the hide`).toBeGreaterThanOrEqual(last);
      else expect(width, `terminal narrows with the show`).toBeLessThanOrEqual(last);
      last = width;
      slidingWidths.add(width);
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
  expect(slidingWidths.size, `terminal width moves mid-${phase}`).toBeGreaterThan(1);
}
