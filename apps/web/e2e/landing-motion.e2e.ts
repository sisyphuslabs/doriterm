import { type ChildProcess, spawn } from "node:child_process";
import { createServer } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { expect, type Locator, type Page, test } from "@playwright/test";

// #1179: the landing's motion toggle pauses every loop on the page, the spinners in the hero's live mockups included.
// Those mockups are iframes on the landing's own vite server, so this spec serves apps/landing itself.
test.describe.configure({ mode: "serial" });
// The landing's vite compiles each mockup (React and the app's stylesheet) on its first request.
test.setTimeout(180_000);

const LANDING = join(import.meta.dirname, "..", "..", "landing");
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

/**
 * Every animation in a mockup frame that is not where `state` wants it, read from the Web Animations API (a computed
 * animation-play-state can say "paused" while the animation still turns). Paused means playState "paused" and a
 * currentTime that holds still while 200 ms of the frame's own timeline pass; running means every unfinished animation
 * plays and moves on in that time.
 */
const astray = (root: Locator, state: "paused" | "running") =>
  root.evaluate(async (element, wanted) => {
    const view = element.ownerDocument;
    const read = () => new Map(view.getAnimations().map((animation) => [animation, Number(animation.currentTime)]));
    const before = read();
    const from = Number(view.timeline.currentTime);
    // Waits on the frame's own clock, the thing whose passing a paused animation must ignore.
    await new Promise<void>((resolve) => {
      const tick = () =>
        Number(view.timeline.currentTime) - from >= 200 ? resolve() : view.defaultView?.requestAnimationFrame(tick);
      tick();
    });
    const after = read();
    return [...after].flatMap(([animation, time]) => {
      const name = animation instanceof CSSAnimation ? animation.animationName : animation.id;
      const was = before.get(animation);
      if (wanted === "paused") {
        return animation.playState === "paused" && was === time
          ? []
          : [`${name} ${animation.playState} ${was}->${time}`];
      }
      if (animation.playState === "finished") return [];
      return animation.playState === "running" && was !== undefined && time > was
        ? []
        : [`${name} ${animation.playState} ${was}->${time}`];
    });
  }, state);

/**
 * Holds both hero mockups to `state`, once each has drawn. The desktop window's working agents draw spinners; the phone's
 * terminal has none today, but anything that starts animating there is held to the same toggle.
 */
async function expectPlayState(page: Page, state: "paused" | "running"): Promise<void> {
  const desktop = page.frameLocator(".hero__stage .app-desktop iframe");
  await expect(desktop.locator('[data-slot="spinner"]').first()).toBeAttached({ timeout: 30_000 });
  const phone = page.frameLocator(".hero__stage .app-phone iframe").locator("#root > *");
  await expect(phone).toBeAttached({ timeout: 30_000 });
  const body = desktop.locator("body");
  // The spinners are animations the check below actually reads.
  await expect.poll(() => body.evaluate((element) => element.ownerDocument.getAnimations().length)).toBeGreaterThan(0);
  await Promise.all([body, phone].map((root) => expect.poll(() => astray(root, state)).toEqual([])));
}

test("pausing motion pauses the spinners in the hero's live mockups, and a reload keeps them paused", async ({
  page,
}) => {
  // Wide enough that both the desktop window and the phone are laid out (the desktop window hides on phones).
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(origin);
  await expectPlayState(page, "running");

  // The control sits under the hero's live app, not in the nav, and says what a press does next.
  const toggle = page.locator(".hero [data-motion-toggle]");
  await expect(page.locator(".nav [data-motion-toggle]")).toHaveCount(0);
  await expect(toggle).toHaveText("Pause animations");
  await toggle.click();
  await expect(toggle).toHaveText("Play animations");
  await expectPlayState(page, "paused");

  // The pause is remembered: frames that load after it start paused.
  await page.reload();
  await expect(toggle).toHaveText("Play animations");
  await expectPlayState(page, "paused");

  await toggle.click();
  await expect(toggle).toHaveText("Pause animations");
  await expectPlayState(page, "running");
});

// #3627: on a phone the browser scene loads with `&narrow`, and its agent points at and clicks Docs, so the page in the pane
// keeps a Docs link there too. t=6000 holds the scene at the moment the agent points at it.
test("the browser scene keeps a visible, clickable Docs link at 360 px", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(`${origin}/#browser`);
  const frame = page.locator("#browser .live iframe");
  await frame.scrollIntoViewIfNeeded();
  await expect(frame).toHaveAttribute("src", /view=browser&narrow$/, { timeout: 30_000 });
  await frame.evaluate((element: HTMLIFrameElement) => {
    element.src = `${element.src}&t=6000`;
  });
  const docs = page.frameLocator("#browser .live iframe").locator('[data-slot="browser-view"] nav').getByText("Docs", {
    exact: true,
  });
  await expect(docs).toBeVisible({ timeout: 60_000 });
  // The frame's body is inert (mockup/main.tsx), so the scene's click is drawn, not dispatched: the link it clicks has to
  // sit whole inside the pane, where the pointer lands, and wear the highlight ring the pointing phase gives it.
  const pane = await page.frameLocator("#browser .live iframe").locator('[data-slot="browser-view"]').boundingBox();
  const link = await docs.boundingBox();
  if (pane === null || link === null) throw new Error("the browser pane or its Docs link has no box");
  expect(link.width).toBeGreaterThan(0);
  expect(link.x).toBeGreaterThanOrEqual(pane.x);
  expect(link.y).toBeGreaterThanOrEqual(pane.y);
  expect(link.x + link.width).toBeLessThanOrEqual(pane.x + pane.width);
  expect(link.y + link.height).toBeLessThanOrEqual(pane.y + pane.height);
  await expect(docs).not.toHaveCSS("box-shadow", "none");
});
