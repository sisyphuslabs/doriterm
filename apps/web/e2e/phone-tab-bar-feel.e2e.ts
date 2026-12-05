// The phone tab bar's feel (#3459 P2): a press shows on the tab's face in the next frame without moving its hit box, the
// selection pill travels on a transform alone and retargets from where it is drawn when pressed again mid-travel, and
// under Reduce Motion nothing travels.
import { type CDPSession, devices, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { endAgent, startAgent } from "./agents.ts";
import { settled } from "./at-rest.ts";
import { expect, test } from "./fixtures.ts";
import { seedSpaces } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";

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

/**
 * The pill's centre, as drawn, in the bar named `label` on the screen in view (not one PushStack keeps under or leaving,
 * which it hides from assistive tech); read in the page each frame from now until `frames` frames have passed. A frame
 * where no pill is drawn counts as NaN.
 */
async function samplePill(page: Page, frames: number, label = "Sections"): Promise<() => Promise<number[]>> {
  const handle = await page.evaluateHandle(
    ([count, name]) => {
      const seen: number[] = [];
      const done = new Promise<number[]>((resolve) => {
        const step = (): void => {
          const nav = [...document.querySelectorAll(`nav[aria-label="${name}"]`)].find(
            (each) => each.closest("[aria-hidden=true]") === null,
          );
          const drawn = nav?.querySelector("[data-slot=tab-pill]");
          const box = drawn?.getBoundingClientRect();
          seen.push(
            nav === undefined || drawn == null || box === undefined || getComputedStyle(drawn).visibility === "hidden"
              ? Number.NaN
              : box.left + box.width / 2 - nav.getBoundingClientRect().left,
          );
          if (seen.length < count) requestAnimationFrame(step);
          else resolve(seen);
        };
        requestAnimationFrame(step);
      });
      return { done };
    },
    [frames, label] as const,
  );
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
 * press lands mid-travel however slow the runner is to answer. Gives where the move that press leads to starts (its first
 * keyframe) and where the move it replaced had the pill at that moment: a ghost replays that move with its own keyframes,
 * timing and start time, so the comparison holds at any frame rate (headless WebKit draws few frames).
 */
const pressWhenPast = (
  page: Page,
  past: number,
  name: string,
): Promise<{ readonly was: number; readonly from: number }> =>
  page.evaluate(
    ([at, label, selector]) => {
      const nav = (): Element | null => document.querySelector(selector);
      const pillOf = (): HTMLElement | null => nav()?.querySelector<HTMLElement>("[data-slot=tab-pill]") ?? null;
      const left = (): number => nav()?.getBoundingClientRect().left ?? 0;
      const startNow = (): number | null => {
        const effect = pillOf()?.getAnimations().at(-1)?.effect;
        const first = effect instanceof KeyframeEffect ? effect.getKeyframes()[0]?.["transform"] : undefined;
        const x = typeof first === "string" ? /translateX\((-?[\d.]+)px\)/.exec(first)?.[1] : undefined;
        return x === undefined ? null : Number(x);
      };
      return new Promise<{ readonly was: number; readonly from: number }>((resolve) => {
        const look = (): void => {
          const drawn = pillOf();
          const tab = [...(nav()?.querySelectorAll("button") ?? [])].find((each) =>
            (each.getAttribute("aria-label") ?? "").startsWith(label),
          );
          const box = drawn?.getBoundingClientRect();
          const old = drawn?.getAnimations().at(-1);
          if (
            drawn === null ||
            box === undefined ||
            tab === undefined ||
            old === undefined ||
            box.left + box.width / 2 - left() <= at
          ) {
            requestAnimationFrame(look);
            return;
          }
          const effect = old.effect;
          if (!(effect instanceof KeyframeEffect)) throw new Error("the pill's move has no keyframes");
          const ghost = document.createElement("div");
          ghost.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;visibility:hidden";
          document.body.append(ghost);
          const replay = ghost.animate(effect.getKeyframes(), effect.getTiming());
          replay.startTime = old.startTime;
          const half = drawn.offsetWidth / 2;
          const before = startNow();
          // The route commits the next move in some later task; a change to the bar marks that commit.
          const watch = new MutationObserver(() => {
            const from = startNow();
            if (from === null || from === before) return;
            watch.disconnect();
            const was = new DOMMatrixReadOnly(getComputedStyle(ghost).transform).m41;
            ghost.remove();
            resolve({ was: was + half, from: from + half });
          });
          watch.observe(document.body, { subtree: true, childList: true, attributes: true });
          tab.click();
        };
        requestAnimationFrame(look);
      });
    },
    [past, name, "nav[aria-label=Sections]"] as const,
  );

/**
 * How far a move's start may sit from the ghost's reading. Chromium freezes the animation clock for the task, so the two
 * agree to the pixel; WebKit's clock runs on within it, so they may differ by up to one frame of travel at the curve's
 * peak speed (about a quarter of a tab's distance at 60 Hz).
 */
const startTolerance = (browserName: string, distance: number): number =>
  browserName === "chromium" ? 2 : 0.25 * distance;

const PHONES = { "iPhone 14": devices["iPhone 14"], "Pixel 7": devices["Pixel 7"] };

for (const [phoneName, device] of Object.entries(PHONES)) {
  test.describe(`${phoneName} at 393x852`, () => {
    const { defaultBrowserType: _engine, ...metrics } = device;
    test.use({ ...metrics, viewport: { width: 393, height: 852 }, serviceWorkers: "block" });
    const material = phoneName === "Pixel 7";

    test("a press shows on the tab's face in the next frame, the hit box stays, and the release eases out", async ({
      page,
      browserName,
    }) => {
      test.skip(browserName !== "chromium", "the touch is sent as CDP touch events, which only Chromium takes");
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
      browserName,
    }) => {
      await openAgents(page);
      const start = await iconCentre(page, "Agents");
      const spaces = await iconCentre(page, "Spaces");
      const read = await samplePill(page, 40);
      await tabNamed(page, "Spaces").tap();
      const pressed = await pressWhenPast(page, start + 0.4 * (spaces - start), "Devices");
      expect(
        Math.abs(pressed.from - pressed.was),
        `the move to Devices starts where the pill was: ${JSON.stringify(pressed)}`,
      ).toBeLessThan(startTolerance(browserName, spaces - start));
      const seen = await read();
      await bar(page).evaluateAll(settled);
      const end = await iconCentre(page, "Devices");
      if (browserName === "chromium") {
        // Chromium draws every frame headless, so the frames themselves show no jump and no step back.
        const steps = seen.slice(1).map((x, index) => x - (seen[index] ?? x));
        expect(Math.min(...steps), `never back towards Agents: ${seen.map(Math.round).join(" ")}`).toBeGreaterThan(-1);
        expect(largestStep(seen), `no jump: ${seen.map(Math.round).join(" ")}`).toBeLessThan(0.35 * (end - start));
      }
      expect(Math.max(...seen), "never past Devices").toBeLessThan(end + 1);
      near(await drawnOnce(page), end);
      for (const later of await (await samplePill(page, 20))()) near(later, end, "a late end does not move it");
    });

    test("a press back to Agents mid-travel turns the pill round where it is instead of snapping", async ({
      page,
      browserName,
    }) => {
      await openAgents(page);
      const start = await iconCentre(page, "Agents");
      const spaces = await iconCentre(page, "Spaces");
      const read = await samplePill(page, 40);
      await tabNamed(page, "Spaces").tap();
      const pressed = await pressWhenPast(page, start + 0.4 * (spaces - start), "Agents");
      expect(
        Math.abs(pressed.from - pressed.was),
        `the way back starts where the pill was: ${JSON.stringify(pressed)}`,
      ).toBeLessThan(startTolerance(browserName, spaces - start));
      const turned = await read();
      if (browserName === "chromium") {
        expect(pressed.from, "turned round on its way to Spaces, not at it").toBeLessThan(spaces - 1);
        const shown = turned.map(Math.round).join(" ");
        expect(largestStep(turned), `no snap back to Agents: ${shown}`).toBeLessThan(0.35 * (spaces - start));
        expect(Math.max(...turned), `it turned before Spaces: ${shown}`).toBeLessThan(spaces - 1);
      }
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

// Where the bar meets routes that are not its tabs and screens PushStack keeps mounted (review of #3507).
/** A git repository in the core's home with one changed file, so the space has Files and Changes to show. */
function repo(): string {
  const out = hcOn("host", ["exec", "--json", "--", "sh", "-c", 'printf %s "$HOME"']);
  const said: unknown = Reflect.get(Object(JSON.parse(out)), "stdout");
  const home = typeof said === "string" ? Buffer.from(said, "base64").toString() : "";
  const dir = realpathSync(mkdtempSync(join(home, "tab-feel-")));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "e2e");
  git("config", "user.email", "e2e@example.com");
  writeFileSync(join(dir, "README.md"), "# site\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  writeFileSync(join(dir, "README.md"), "# site, changed\n");
  return dir;
}

/** The icon centre of the tab named `name` in the space bar on the screen in view. */
const spaceIcon = (page: Page, name: string): Promise<number> =>
  page.evaluate((label) => {
    const nav = [...document.querySelectorAll('nav[aria-label="This space"]')].find(
      (each) => each.closest("[aria-hidden=true]") === null,
    );
    const tab = [...(nav?.querySelectorAll("button") ?? [])].find((each) =>
      (each.getAttribute("aria-label") ?? "").startsWith(label),
    );
    const box = tab?.querySelector("[data-slot=tab-icon]")?.getBoundingClientRect();
    return box === undefined || nav === undefined
      ? Number.NaN
      : box.left + box.width / 2 - nav.getBoundingClientRect().left;
  }, name);

/** Presses the tab named `name` in the space bar on the screen in view, from inside the page, at once. */
const pressInView = (page: Page, name: string): Promise<void> =>
  page.evaluate((label) => {
    const nav = [...document.querySelectorAll('nav[aria-label="This space"]')].find(
      (each) => each.closest("[aria-hidden=true]") === null,
    );
    const tab = [...(nav?.querySelectorAll("button") ?? [])].find((each) =>
      (each.getAttribute("aria-label") ?? "").startsWith(label),
    );
    if (tab === undefined) throw new Error(`no ${label} tab in view`);
    tab.click();
  }, name);

const currentInView = (page: Page): Promise<string | null> =>
  page.evaluate(() => {
    const nav = [...document.querySelectorAll('nav[aria-label="This space"]')].find(
      (each) => each.closest("[aria-hidden=true]") === null,
    );
    return nav?.querySelector("[aria-current=page]")?.getAttribute("aria-label") ?? null;
  });

test.describe("iPhone 14 at 393x852, routes and stacked screens", () => {
  const { defaultBrowserType: _engine, ...metrics } = devices["iPhone 14"];
  test.use({ ...metrics, viewport: { width: 393, height: 852 }, serviceWorkers: "block" });

  test("on Sessions, a route that is none of the bar's tabs, no pill shows, and Agents gets its pill in place", async ({
    page,
  }) => {
    await page.goto("/?v=sessions");
    await expect(page.getByRole("heading", { level: 1, name: "Sessions" })).toBeVisible({ timeout: 20_000 });
    await expect(pill(page), "no tab is current, so no pill").toBeHidden();
    const read = await samplePill(page, 30);
    await tabNamed(page, "Agents").tap();
    const seen = (await read()).filter((x) => !Number.isNaN(x));
    await bar(page).evaluateAll(settled);
    const agents = await iconCentre(page, "Agents");
    expect(Math.min(...seen), `not slid in from the bar's edge: ${seen.map(Math.round).join(" ")}`).toBeGreaterThan(
      agents - 1,
    );
    near(await drawnOnce(page), agents);
  });

  test("Changes pressed, then Back mid-push: the space's bar is on Terminals again, not stuck on Changes", async ({
    page,
  }) => {
    const agent = startAgent("host", "pillagent", "idle", "website");
    seedSpaces([
      { id: "spc-web", name: "website", folder: repo(), tabs: [{ id: "tb-web", name: "", terminal: agent }] },
    ]);
    try {
      await page.goto("/?v=spaces");
      await page
        .getByRole("main")
        .getByRole("button", { name: /^website\b/ })
        .first()
        .click({ timeout: 20_000 });
      await expect.poll(() => currentInView(page), { timeout: 20_000 }).toBe("Terminals");
      await page.locator("body").evaluateAll(settled);
      await pressInView(page, "Changes");
      await page.goBack();
      await expect.poll(() => currentInView(page), { timeout: 5_000 }).toBe("Terminals");
      await page.locator("body").evaluateAll(settled);
      const [drawn] = await (await samplePill(page, 1, "This space"))();
      near(drawn ?? Number.NaN, await spaceIcon(page, "Terminals"));
    } finally {
      endAgent("host", agent);
    }
  });
});
