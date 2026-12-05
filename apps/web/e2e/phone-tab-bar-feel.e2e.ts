// The phone tab bar's feel (#3459 P2): a press shows on the tab's face in the next frame without moving its hit box, the
// selection pill travels on a transform alone and retargets from where it is drawn when pressed again mid-travel, and
// under Reduce Motion nothing travels.
import { type CDPSession, devices, type Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { settled } from "./at-rest.ts";

const bar = (page: Page) => page.getByRole("navigation", { name: "Sections" });
const tabNamed = (page: Page, name: string) => bar(page).getByRole("button", { name: new RegExp(`^${name}\\b`) });
const pill = (page: Page) => bar(page).locator("[data-slot=tab-pill]");

async function openAgents(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Agents", exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(pill(page)).toBeVisible();
  await bar(page).evaluateAll(settled);
}

const centre = async (page: Page, name: string): Promise<{ x: number; y: number }> => {
  const box = await tabNamed(page, name).boundingBox();
  if (box === null) throw new Error(`no ${name} tab`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

const touch = async (cdp: CDPSession, type: "touchStart" | "touchEnd", at: { x: number; y: number }) =>
  cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [at] });

/** The pill's centre, as drawn, in the bar; read in the page each frame from now until `frames` frames have passed. */
async function samplePill(page: Page, frames: number): Promise<() => Promise<number[]>> {
  const handle = await page.evaluateHandle((count) => {
    const seen: number[] = [];
    const done = new Promise<number[]>((resolve) => {
      const step = (): void => {
        const nav = document.querySelector("nav[aria-label=Sections]");
        const drawn = nav?.querySelector("[data-slot=tab-pill]");
        if (nav !== null && nav !== undefined && drawn !== null && drawn !== undefined) {
          const box = drawn.getBoundingClientRect();
          seen.push(box.left + box.width / 2 - nav.getBoundingClientRect().left);
        }
        if (seen.length < count) requestAnimationFrame(step);
        else resolve(seen);
      };
      requestAnimationFrame(step);
    });
    return { done };
  }, frames);
  return () => handle.evaluate((watch) => watch.done);
}

/** The largest one-frame step in `seen`: a jump to or from a target shows as one step of a large part of the way. */
const largestStep = (seen: readonly number[]): number =>
  Math.max(0, ...seen.slice(1).map((x, index) => Math.abs(x - (seen[index] ?? x))));

/** Within a pixel: the pill sits on whole device pixels, the icon's centre may not. */
const near = (seen: number, want: number, what = "the pill's centre"): void =>
  expect(Math.abs(seen - want), `${what}: ${seen} against ${want}`).toBeLessThan(1);
const drawnOnce = async (page: Page): Promise<number> => (await (await samplePill(page, 1))())[0] ?? Number.NaN;

const iconCentre = (page: Page, name: string): Promise<number> =>
  tabNamed(page, name)
    .locator("[data-slot=tab-icon]")
    .evaluate((icon) => {
      const nav = icon.closest("nav");
      const box = icon.getBoundingClientRect();
      return box.left + box.width / 2 - (nav?.getBoundingClientRect().left ?? 0);
    });

/**
 * Presses the tab named `name` from inside the page in the frame the pill's centre is first drawn past `past`, so the
 * press lands mid-travel however slow the runner is to answer.
 */
const pressWhenPast = (page: Page, past: number, name: string): Promise<void> =>
  page.evaluate(
    ([at, label]) =>
      new Promise<void>((resolve) => {
        const look = (): void => {
          const nav = document.querySelector("nav[aria-label=Sections]");
          const drawn = nav?.querySelector("[data-slot=tab-pill]");
          const tab = [...(nav?.querySelectorAll("button") ?? [])].find((each) =>
            (each.getAttribute("aria-label") ?? "").startsWith(label),
          );
          if (nav === null || nav === undefined || drawn === null || drawn === undefined || tab === undefined)
            return void requestAnimationFrame(look);
          const box = drawn.getBoundingClientRect();
          if (box.left + box.width / 2 - nav.getBoundingClientRect().left <= at)
            return void requestAnimationFrame(look);
          tab.click();
          resolve();
        };
        requestAnimationFrame(look);
      }),
    [past, name] as const,
  );

const PHONES = { "iPhone 14": devices["iPhone 14"], "Pixel 7": devices["Pixel 7"] };

for (const [phoneName, device] of Object.entries(PHONES)) {
  test.describe(`${phoneName} at 393x852`, () => {
    const { defaultBrowserType: _engine, ...metrics } = device;
    test.use({ ...metrics, viewport: { width: 393, height: 852 }, serviceWorkers: "block" });
    const material = phoneName === "Pixel 7";

    test("a press shows on the tab's face in the next frame, the hit box stays, and the release eases out", async ({
      page,
    }) => {
      await openAgents(page);
      const spaces = tabNamed(page, "Spaces");
      const before = await spaces.boundingBox();
      const style = await bar(page).evaluate((nav) => {
        const computed = getComputedStyle(nav);
        return { touchAction: computed.touchAction, userSelect: computed.userSelect };
      });
      expect(style).toEqual({ touchAction: "manipulation", userSelect: "none" });

      const cdp = await page.context().newCDPSession(page);
      try {
        // The frame after the touch: read once a frame has passed since the pointerdown reached the tab.
        const armed = spaces.evaluate(
          (tab) =>
            new Promise<{ scale: string; opacity: string; layer: string | null }>((resolve) => {
              tab.addEventListener(
                "pointerdown",
                () =>
                  requestAnimationFrame(() => {
                    const face = tab.querySelector("[data-slot=tab-face]");
                    const layer = tab.querySelector("[data-slot=tab-state-layer]");
                    const faceStyle = face === null ? null : getComputedStyle(face);
                    resolve({
                      scale: faceStyle?.scale ?? "",
                      opacity: faceStyle?.opacity ?? "",
                      layer: layer === null ? null : getComputedStyle(layer).opacity,
                    });
                  }),
                { once: true },
              );
            }),
        );
        await touch(cdp, "touchStart", await centre(page, "Spaces"));
        const pressed = await armed;
        if (material) {
          expect(Number(pressed.layer), "Material's state layer is on").toBeCloseTo(0.12, 2);
        } else {
          expect(pressed.scale, "the face shrinks at once").toBe("0.88");
          expect(Number(pressed.opacity)).toBeCloseTo(0.6, 2);
        }
        expect(await spaces.boundingBox(), "a press never changes the hit box").toEqual(before);

        await touch(cdp, "touchEnd", { x: 0, y: 0 });
        const easing = await spaces.evaluate((tab) =>
          tab
            .getAnimations({ subtree: true })
            .filter((motion) => motion instanceof CSSTransition)
            .map((motion) => Number(motion.effect?.getComputedTiming().duration ?? 0)),
        );
        expect(easing.length, "the release eases back").toBeGreaterThan(0);
        for (const duration of easing) expect(duration).toBe(120);
      } finally {
        await cdp.detach();
      }
    });

    test("the pill travels to the tab pressed on a transform alone, on the travel curve", async ({ page }) => {
      await openAgents(page);
      expect(await pill(page).evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThan(0);
      // Read in the page from the press on, each frame, so the move is seen however quickly the runner gets back to it.
      const started = await pill(page).evaluateHandle((element) => ({
        seen: new Promise((resolve) => {
          const look = (): void => {
            const motions = element.getAnimations();
            if (motions.length === 0) return void requestAnimationFrame(look);
            resolve(
              motions.map((motion) => {
                const effect = motion.effect;
                const frames = effect instanceof KeyframeEffect ? effect.getKeyframes() : [];
                return {
                  properties: [...new Set(frames.flatMap((frame) => Object.keys(frame)))]
                    .filter((key) => !["offset", "easing", "composite", "computedOffset"].includes(key))
                    .toSorted(),
                  duration: Number(effect?.getComputedTiming().duration ?? 0),
                  easing: effect?.getComputedTiming().easing ?? "",
                };
              }),
            );
          };
          element
            .closest("nav")
            ?.addEventListener("click", () => requestAnimationFrame(look), { once: true, capture: true });
        }),
      }));
      await tabNamed(page, "Spaces").tap();
      expect(await started.evaluate((watch) => watch.seen)).toEqual([
        { properties: ["transform"], duration: 200, easing: "cubic-bezier(0.22, 0.61, 0.12, 1)" },
      ]);
      await bar(page).evaluateAll(settled);
      near(await drawnOnce(page), await iconCentre(page, "Spaces"));
    });

    test("a second press mid-travel retargets from where the pill is drawn, across the bar Devices rebuilds", async ({
      page,
    }) => {
      await openAgents(page);
      const start = await iconCentre(page, "Agents");
      const spaces = await iconCentre(page, "Spaces");
      const read = await samplePill(page, 40);
      await tabNamed(page, "Spaces").tap();
      await pressWhenPast(page, start + 0.4 * (spaces - start), "Devices");
      const seen = await read();
      await bar(page).evaluateAll(settled);
      const end = await iconCentre(page, "Devices");
      const steps = seen.slice(1).map((x, index) => x - (seen[index] ?? x));
      expect(Math.min(...steps), `never back towards Agents: ${seen.map(Math.round).join(" ")}`).toBeGreaterThan(-1);
      expect(Math.max(...seen), "never past Devices").toBeLessThan(end + 1);
      expect(largestStep(seen), `no jump: ${seen.map(Math.round).join(" ")}`).toBeLessThan(0.35 * (end - start));
      near(seen.at(-1) ?? Number.NaN, end);
      for (const later of await (await samplePill(page, 20))()) near(later, end, "a late end does not move it");
    });

    test("a press back to Agents mid-travel turns the pill round where it is instead of snapping", async ({ page }) => {
      await openAgents(page);
      const start = await iconCentre(page, "Agents");
      const spaces = await iconCentre(page, "Spaces");
      const read = await samplePill(page, 40);
      await tabNamed(page, "Spaces").tap();
      await pressWhenPast(page, start + 0.4 * (spaces - start), "Agents");
      const turned = await read();
      const shown = turned.map(Math.round).join(" ");
      expect(largestStep(turned), `no snap back to Agents: ${shown}`).toBeLessThan(0.35 * (spaces - start));
      expect(Math.max(...turned), `it turned before Spaces: ${shown}`).toBeLessThan(spaces - 1);
      expect(Math.max(...turned), `it got part way first: ${shown}`).toBeGreaterThan(start + 0.4 * (spaces - start));
      await bar(page).evaluateAll(settled);
      near(await drawnOnce(page), start);
    });

    test("under Reduce Motion the pill does not travel: it shows at the new tab, with only a fade", async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await openAgents(page);
      const read = await samplePill(page, 2);
      await tabNamed(page, "Spaces").tap();
      const kinds = await pill(page).evaluate((element) =>
        element
          .getAnimations()
          .flatMap((motion) => (motion.effect instanceof KeyframeEffect ? motion.effect.getKeyframes() : []))
          .flatMap((frame) => Object.keys(frame).filter((key) => key === "transform" || key === "translate")),
      );
      expect(kinds, "no travel").toEqual([]);
      await read();
      near(await drawnOnce(page), await iconCentre(page, "Spaces"));
    });
  });
}
