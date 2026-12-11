// The phone tab bar's feel (#3459 P2): a press shows on the tab's face in the next frame without moving its hit box, the
// selection pill travels on a transform alone and retargets from where it is drawn when pressed again mid-travel, and
// under Reduce Motion nothing travels.
import { MOTION } from "@doriface/ui";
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

interface PillSample {
  readonly at: number;
  readonly x: number;
}

/**
 * The pill's centre, as drawn, in the bar named `label` on the screen in view (not one PushStack keeps under or leaving,
 * which it hides from assistive tech); read in the page each frame from now until `frames` frames have passed, alongside
 * the animation frame timestamp. A frame where no pill is drawn counts as NaN.
 */
async function samplePill(page: Page, frames: number, label = "Sections"): Promise<() => Promise<PillSample[]>> {
  const handle = await page.evaluateHandle(
    ([count, name]) => {
      const seen: { at: number; x: number }[] = [];
      const done = new Promise<{ at: number; x: number }[]>((resolve) => {
        const step = (at: number): void => {
          const nav = [...document.querySelectorAll(`nav[aria-label="${name}"]`)].find(
            (each) => each.closest("[aria-hidden=true]") === null,
          );
          const drawn = nav?.querySelector("[data-slot=tab-pill]");
          const box = drawn?.getBoundingClientRect();
          seen.push({
            at,
            x:
              nav === undefined || drawn == null || box === undefined || getComputedStyle(drawn).visibility === "hidden"
                ? Number.NaN
                : box.left + box.width / 2 - nav.getBoundingClientRect().left,
          });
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

/** Evaluates a CSS `cubic-bezier(x1, y1, x2, y2)` easing at normalized time `x` in `[0, 1]`. */
function cubicBezierY(x: number, points: readonly [number, number, number, number]): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const [x1, y1, x2, y2] = points;
  const bx = (u: number): number => 3 * (1 - u) ** 2 * u * x1 + 3 * (1 - u) * u ** 2 * x2 + u ** 3;
  const by = (u: number): number => 3 * (1 - u) ** 2 * u * y1 + 3 * (1 - u) * u ** 2 * y2 + u ** 3;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (bx(mid) < x) lo = mid;
    else hi = mid;
  }
  return by((lo + hi) / 2);
}

const parseCubicBezier = (easing: string): readonly [number, number, number, number] => {
  const match = /^cubic-bezier\(\s*([\d.+-]+)\s*,\s*([\d.+-]+)\s*,\s*([\d.+-]+)\s*,\s*([\d.+-]+)\s*\)$/.exec(easing);
  if (match === null) throw new Error(`expected cubic-bezier easing, got ${easing}`);
  return [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
};

const LAYOUT_CURVE = parseCubicBezier(MOTION.layout.easing);

/**
 * Largest fraction of a move's span that `MOTION.layout` can cover over `dt` ms. On the 200 ms travel curve
 * (`cubic-bezier(0.22, 0.61, 0.12, 1)`), a single 16.7 ms frame covers at most 0.291 of the span, while a single
 * dropped frame (33.3 ms step) mathematically covers 0.545 of the span — calibrating each step against its actual rAF
 * delta tolerates a dropped frame on a busy runner while keeping a tighter guard against a snap on normal frames.
 */
function maxCurveFraction(dt: number, duration = MOTION.layout.duration): number {
  if (dt <= 0) return 0;
  if (dt >= duration) return 1;
  const width = dt / duration;
  let best = 0;
  const probes = 200;
  for (let i = 0; i <= probes; i++) {
    const t = ((1 - width) * i) / probes;
    const delta = cubicBezierY(t + width, LAYOUT_CURVE) - cubicBezierY(t, LAYOUT_CURVE);
    if (delta > best) best = delta;
  }
  return best;
}

/**
 * Every frame-to-frame step in `samples` stays within what `MOTION.layout` can travel over that pair's elapsed rAF
 * interval (plus 1 ms clock jitter and 2 px device-pixel rounding). A snap or un-animated jump still exceeds the bound.
 */
function expectStepsWithinCurve(samples: readonly PillSample[], maxSpan: number, label: string): void {
  const shown = samples.map((sample) => Math.round(sample.x)).join(" ");
  for (const sample of samples) {
    expect(Number.isFinite(sample.x), `${label}: pill missing in frame (${shown})`).toBe(true);
  }
  for (let index = 1; index < samples.length; index++) {
    const prev = samples[index - 1];
    const next = samples[index];
    if (prev === undefined || next === undefined) continue;
    const dt = Math.max(0, next.at - prev.at);
    const dx = Math.abs(next.x - prev.x);
    const limit = maxCurveFraction(dt + 1) * maxSpan + 2;
    expect(
      dx,
      `${label}: ${prev.x.toFixed(1)} -> ${next.x.toFixed(1)} (${dx.toFixed(1)} px in ${dt.toFixed(1)} ms) exceeds MOTION.layout ceiling ${limit.toFixed(1)} px (span ${maxSpan.toFixed(1)} px); frames: ${shown}`,
    ).toBeLessThanOrEqual(limit);
  }
}

/** Within a pixel: the pill sits on whole device pixels, the icon's centre may not. */
const near = (seen: number, want: number, what = "the pill's centre"): void =>
  expect(Math.abs(seen - want), `${what}: ${seen} against ${want}`).toBeLessThan(1);
const drawnOnce = async (page: Page): Promise<number> => (await (await samplePill(page, 1))())[0]?.x ?? Number.NaN;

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

        // Arm the listener before touchEnd (via evaluateHandle so it is attached before CDP dispatches), so a slow CDP
        // round-trip or frame stall cannot miss the 120 ms release transition after it finishes.
        const released = await spaces.evaluateHandle((tab) => {
          const done = new AbortController();
          const durations = (): number[] =>
            tab
              .getAnimations({ subtree: true })
              .filter((motion) => motion instanceof CSSTransition)
              .map((motion) => Number(motion.effect?.getComputedTiming().duration ?? 0));
          let seen: number[] = [];
          tab.addEventListener(
            "transitionrun",
            () => {
              if (seen.length === 0) seen = durations();
            },
            { signal: done.signal },
          );
          const ready = new Promise<number[]>((resolve) => {
            const read = (): void => {
              requestAnimationFrame(() => {
                done.abort();
                resolve(seen.length > 0 ? seen : durations());
              });
            };
            tab.addEventListener("pointerup", read, { once: true, signal: done.signal });
            tab.addEventListener("pointercancel", read, { once: true, signal: done.signal });
          });
          return { ready };
        });
        await touch(cdp, "touchEnd", { x: 0, y: 0 });
        const easing = await released.evaluate((watch) => watch.ready);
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
      const xs = seen.map((sample) => sample.x);
      await bar(page).evaluateAll(settled);
      const end = await iconCentre(page, "Devices");
      if (browserName === "chromium") {
        // Chromium draws every frame headless, so the frames themselves show no jump and no step back.
        const steps = xs.slice(1).map((x, index) => x - (xs[index] ?? x));
        expect(Math.min(...steps), `never back towards Agents: ${xs.map(Math.round).join(" ")}`).toBeGreaterThan(-1);
        expectStepsWithinCurve(seen, Math.max(spaces - start, end - pressed.from), "no jump");
      }
      expect(Math.max(...xs), "never past Devices").toBeLessThan(end + 1);
      near(await drawnOnce(page), end);
      for (const later of await (await samplePill(page, 20))()) near(later.x, end, "a late end does not move it");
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
        const xs = turned.map((sample) => sample.x);
        const shown = xs.map(Math.round).join(" ");
        expectStepsWithinCurve(turned, Math.max(spaces - start, pressed.from - start), "no snap back to Agents");
        expect(Math.max(...xs), `it turned before Spaces: ${shown}`).toBeLessThan(spaces - 1);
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
    const seen = (await read()).map((sample) => sample.x).filter((x) => !Number.isNaN(x));
    await bar(page).evaluateAll(settled);
    const agents = await iconCentre(page, "Agents");
    expect(Math.min(...seen), `not slid in from the bar's edge: ${seen.map(Math.round).join(" ")}`).toBeGreaterThan(
      agents - 1,
    );
    near(await drawnOnce(page), agents);
  });

  test("Changes pressed, then Terminals mid-travel: the space's bar is on Terminals again, not stuck on Changes", async ({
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
      await pressInView(page, "Terminals");
      await expect.poll(() => currentInView(page), { timeout: 5_000 }).toBe("Terminals");
      await page.locator("body").evaluateAll(settled);
      const [drawn] = await (await samplePill(page, 1, "This space"))();
      near(drawn?.x ?? Number.NaN, await spaceIcon(page, "Terminals"));
    } finally {
      endAgent("host", agent);
    }
  });
});
