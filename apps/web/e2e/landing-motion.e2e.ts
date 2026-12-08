import { type ChildProcess, spawn } from "node:child_process";
import { createServer } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { expect, type Locator, type Page, type Route, test } from "@playwright/test";

// The landing's loops (the relay's caret and ciphertext streams, the pairing QR's scan line) play whenever they are on
// screen, with no page control to stop them; only the system's reduced-motion setting does. The live mockups are
// iframes on the landing's own vite server, so this spec serves apps/landing itself.
// The landing's vite compiles each mockup (React and the app's stylesheet) on its first request.
test.setTimeout(180_000);

const LANDING = join(import.meta.dirname, "..", "..", "landing");
const LOOPS = [".caret", ".wire__stream", ".qr .scan"];
let server: ChildProcess | undefined;
let origin = "";

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const probe = createServer();
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => (typeof address === "object" && address !== null ? resolve(address.port) : reject()));
    });
  });

test.beforeAll(async () => {
  test.setTimeout(120_000);
  const port = await freePort();
  origin = `http://127.0.0.1:${port}`;
  // Playwright sets FORCE_COLOR for its workers; vite would colour the line this waits for.
  const { FORCE_COLOR: _colour, ...inherited } = process.env;
  server = spawn("bunx", ["--bun", "vite", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
    cwd: LANDING,
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...inherited, NO_COLOR: "1" },
  });
  if (server.stdout === null) throw new Error("the landing's vite has no stdout");
  for await (const line of createInterface({ input: server.stdout })) if (line.includes(`${origin}/`)) return;
  throw new Error("the landing's vite ended before it listened");
});

test.afterAll(async () => {
  const running = server;
  if (running === undefined) return;
  running.kill("SIGTERM");
  await expect.poll(() => running.exitCode ?? running.signalCode, { timeout: 30_000 }).not.toBeNull();
});

/** Resolves once the page has not scrolled for ten frames in a row: a smooth scroll, the reader's or any other, is over. */
const scrollSettled = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        let last = Number.NaN;
        let still = 0;
        const tick = () => {
          still = scrollY === last ? still + 1 : 0;
          last = scrollY;
          if (still >= 10) resolve();
          else requestAnimationFrame(tick);
        };
        tick();
      }),
  );

/**
 * What keeps `loop` from playing in view: off screen, or an animation that is not running or whose time stands still
 * while 200 ms of the page's timeline pass (a computed animation-play-state can disagree with the animation itself).
 */
const stalled = (loop: Locator) =>
  loop.evaluate(async (element) => {
    const box = element.getBoundingClientRect();
    if (box.bottom <= 0 || box.top >= innerHeight)
      return [`off screen at top ${Math.round(box.top)}, scrollY ${scrollY}`];
    const animations = element.getAnimations();
    if (animations.length === 0) return ["no animation"];
    const before = animations.map((animation) => Number(animation.currentTime));
    const from = Number(document.timeline.currentTime);
    await new Promise<void>((resolve) => {
      const tick = () =>
        Number(document.timeline.currentTime) - from >= 200 ? resolve() : requestAnimationFrame(tick);
      tick();
    });
    return animations.flatMap((animation, at) => {
      const name = animation instanceof CSSAnimation ? animation.animationName : animation.id;
      const time = Number(animation.currentTime);
      return animation.playState === "running" && time > (before[at] ?? Number.NaN)
        ? []
        : [`${name} ${animation.playState} ${before[at]}->${time}`];
    });
  });

async function open(page: Page, reducedMotion: "reduce" | "no-preference"): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion });
  await page.goto(origin);
  // The mockups start loading once the page has loaded and gone idle; from then on a frame loads as the reader nears it.
  await expect(page.locator(".hero__stage .app-desktop iframe")).toHaveAttribute("src", /mockup/, { timeout: 30_000 });
}

for (const selector of LOOPS) {
  test(`${selector} plays once the reader scrolls to it, and stays in view while the mockups on the way load`, async ({
    page,
  }) => {
    await open(page, "no-preference");
    const loop = page.locator(selector).first();
    // The mockups below the hero are held until the reader reaches the loop, so they draw while it is on screen.
    // Once released, every mockup request goes straight on, a late one included.
    const held: Route[] = [];
    let released = false;
    await page.route(
      (url) => url.pathname.startsWith("/mockup"),
      (route) => (released ? route.continue() : void held.push(route)),
    );
    // The reader passes every live mockup on the way down, and each asks for its page as it nears the screen.
    const boxes = page.locator(".live");
    const count = await boxes.count();
    expect(count).toBeGreaterThan(2);
    for (let at = 0; at < count; at += 1) {
      const box = boxes.nth(at);
      // oxlint-disable-next-line no-await-in-loop -- the reader passes the mockups one after another, top to bottom
      if (!(await box.evaluate((element) => (element as HTMLElement).offsetParent !== null))) continue;
      // oxlint-disable-next-line no-await-in-loop
      await box.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
      // oxlint-disable-next-line no-await-in-loop
      await expect(box.locator("iframe")).toHaveAttribute("src", /mockup/);
    }
    await expect.poll(() => held.length).toBeGreaterThan(0);
    // The reader is at the loop as those frames draw: one that scrolls its tab strip must not scroll the page too.
    await loop.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
    released = true;
    await Promise.all(held.map((route) => route.continue()));
    const frames = page.locator(".live iframe[src]");
    const drawn = await frames.count();
    for (let at = 0; at < drawn; at += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one frame at a time keeps each timeout its own
      await expect(page.frameLocator(".live iframe[src]").nth(at).locator("#root > *").first()).toBeAttached({
        timeout: 60_000,
      });
    }
    await scrollSettled(page);
    await expect.poll(() => stalled(loop), { timeout: 10_000 }).toEqual([]);
  });
}

test("with reduced motion asked for by the system, none of the loops plays", async ({ page }) => {
  await open(page, "reduce");
  for (const selector of LOOPS) {
    // Some loops are not drawn at all under reduced motion, so this scrolls without waiting for them to show.
    // oxlint-disable-next-line no-await-in-loop -- one loop at a time, each scrolled to before it is read
    const playing = await page
      .locator(selector)
      .first()
      .evaluate((element) => {
        element.scrollIntoView({ block: "center", behavior: "instant" });
        return element.getAnimations().filter((animation) => animation.playState === "running").length;
      });
    expect(playing, selector).toBe(0);
  }
});
