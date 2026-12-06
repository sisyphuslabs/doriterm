// Regression proofs and 390px visual captures for #3550:
// 1. Bottom tab bar active pill clears the top hairline border and centers around the icon (3-tab Home & 4-tab Space).
// 2. Terminal "Opening…" overlay uses terminal-paired colors with WCAG AA+ contrast on dark and light terminal themes.
// 3. Agent tree disclosure labels use "child session" / "child sessions" instead of "sub-agent" / "sub-agents".
// 4. Home 3-tab and Space 4-tab bars share one unified transition (persistent nav, MOTION.layout pill, active color,
//    compositor-only panel dissolve) across Natural, Snappy, Off, and prefers-reduced-motion.
import { devices, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { endAgent, startAgent } from "./agents.ts";
import { atRest, settled } from "./at-rest.ts";
import { expect, laidOutBox, openNewTerminal, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { clearLayout, seedSpaces } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";
import { ready } from "./motion-watch.ts";
import { showAges } from "./sidebar-measure.ts";
import { swipe } from "./touch-swipe.ts";

const { defaultBrowserType: _engine, ...iphone } = devices["iPhone 14"];
test.use({ ...iphone, viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

const SHOTS_DIR = process.env["QA_SHOTS_DIR"];
const PHASE = process.env["QA_PHASE"] ?? "after";

async function maybeShot(
  page: Page,
  name: string,
  clip?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
): Promise<void> {
  if (!SHOTS_DIR) return;
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.screenshot({ path: join(SHOTS_DIR, `${name}-${PHASE}.png`), ...(clip ? { clip } : {}) });
}

function makeRepo(): string {
  const out = hcOn("host", ["exec", "--json", "--", "sh", "-c", 'printf %s "$HOME"']);
  const said: unknown = Reflect.get(Object(JSON.parse(out)), "stdout");
  const home = typeof said === "string" ? Buffer.from(said, "base64").toString() : "";
  const dir = realpathSync(mkdtempSync(join(home, "ui-polish-3550-")));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "e2e");
  git("config", "user.email", "e2e@example.com");
  writeFileSync(join(dir, "README.md"), "# demo\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  writeFileSync(join(dir, "README.md"), "# demo changed\n");
  return dir;
}

function relativeLuminance(cr: number, cg: number, cb: number): number {
  const ch = [cr, cg, cb].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (ch[0] ?? 0) + 0.7152 * (ch[1] ?? 0) + 0.0722 * (ch[2] ?? 0);
}

/** WCAG 2.1 contrast ratio between two resolved `[r, g, b, a]` tuples (`r/g/b` 0..255, `a` 0..1). */
function contrastRatio(
  fg: readonly [number, number, number, number],
  bg: readonly [number, number, number, number],
): number {
  const [br, bgc, bb] = bg;
  const [fr, fgc, fb, fa] = fg;
  const r = fr * fa + br * (1 - fa);
  const g = fgc * fa + bgc * (1 - fa);
  const b = fb * fa + bb * (1 - fa);
  const l1 = relativeLuminance(r, g, b);
  const l2 = relativeLuminance(br, bgc, bb);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

for (const theme of ["day", "night"] as const) {
  test(`fix 1: bottom tab bar pill has top clearance and centers on icon on Home 3-tab and Space 4-tab (${theme})`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme === "day" ? "light" : "dark" });
    await page.addInitScript((chosen) => {
      const appearance = {
        mode: chosen === "night" ? "dark" : "light",
        dark: "night",
        light: "day",
        custom: [],
      };
      localStorage.setItem("doriface.appearance", JSON.stringify(appearance));
    }, theme);

    const dir = makeRepo();
    const agent = startAgent("host", `pill-${theme}`, "idle", "website");
    seedSpaces([
      { id: "spc-pill", name: "website", folder: dir, tabs: [{ id: "tb-pill", name: "", terminal: agent }] },
    ]);
    try {
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1, name: "Agents", exact: true })).toBeVisible({
        timeout: 20_000,
      });
      const homeNav = page.getByRole("navigation", { name: "Sections" });
      const homePill = homeNav.locator("[data-slot=tab-pill]");
      await expect(homePill).toBeVisible();
      await homeNav.evaluateAll(settled);

      const homeNavBox = await laidOutBox(homeNav);
      await maybeShot(page, `1-home-tabbar-390-${theme}`, {
        x: 0,
        y: Math.max(0, Math.floor(homeNavBox.y) - 24),
        width: 390,
        height: Math.min(844 - Math.max(0, Math.floor(homeNavBox.y) - 24), Math.ceil(homeNavBox.height) + 24),
      });

      const homeMetrics = await homeNav.evaluate((nav) => {
        const navRect = nav.getBoundingClientRect();
        const pillRect = nav.querySelector("[data-slot=tab-pill]")?.getBoundingClientRect();
        const current = nav.querySelector('button[aria-current="page"]');
        const iconSvg = current?.querySelector("[data-slot=tab-icon] svg")?.getBoundingClientRect();
        const labelSpan = current?.querySelector("[data-slot=tab-face] > span:last-child")?.getBoundingClientRect();
        return { navRect, pillRect, iconSvg, labelSpan };
      });

      // Open Space 4-tab bar and capture before asserting so before-shots include both bars.
      await homeNav.getByRole("button", { name: "Spaces", exact: true }).click();
      await page
        .getByRole("main")
        .getByRole("button", { name: /^website\b/ })
        .first()
        .click({ timeout: 20_000 });
      const spaceNav = page.getByRole("navigation", { name: "This space" });
      const spacePill = spaceNav.locator("[data-slot=tab-pill]");
      await expect(spacePill).toBeVisible({ timeout: 15_000 });
      await atRest(page);

      const spaceNavBox = await laidOutBox(spaceNav);
      await maybeShot(page, `4-space-tabbar-390-${theme}`, {
        x: 0,
        y: Math.max(0, Math.floor(spaceNavBox.y) - 24),
        width: 390,
        height: Math.min(844 - Math.max(0, Math.floor(spaceNavBox.y) - 24), Math.ceil(spaceNavBox.height) + 24),
      });

      const spaceMetrics = await spaceNav.evaluate((nav) => {
        const navRect = nav.getBoundingClientRect();
        const pillRect = nav.querySelector("[data-slot=tab-pill]")?.getBoundingClientRect();
        const current = nav.querySelector('button[aria-current="page"]');
        const iconSvg = current?.querySelector("[data-slot=tab-icon] svg")?.getBoundingClientRect();
        const labelSpan = current?.querySelector("[data-slot=tab-face] > span:last-child")?.getBoundingClientRect();
        return { navRect, pillRect, iconSvg, labelSpan };
      });

      expect(homeMetrics.pillRect, "home pill exists").toBeDefined();
      expect(homeMetrics.iconSvg, "home active icon exists").toBeDefined();
      expect(homeMetrics.labelSpan, "home active label exists").toBeDefined();
      if (homeMetrics.pillRect && homeMetrics.iconSvg && homeMetrics.labelSpan) {
        expect(homeMetrics.pillRect.top - homeMetrics.navRect.top, "home pill top clearance").toBeGreaterThanOrEqual(7);
        const pillMidY = homeMetrics.pillRect.top + homeMetrics.pillRect.height / 2;
        const iconMidY = homeMetrics.iconSvg.top + homeMetrics.iconSvg.height / 2;
        expect(Math.abs(pillMidY - iconMidY), "home icon centered vertically inside pill").toBeLessThanOrEqual(1.5);
        expect(
          homeMetrics.labelSpan.top - homeMetrics.pillRect.bottom,
          "home pill clears label below",
        ).toBeGreaterThanOrEqual(2);
      }
      if (spaceMetrics.pillRect && spaceMetrics.iconSvg && spaceMetrics.labelSpan) {
        expect(spaceMetrics.pillRect.top - spaceMetrics.navRect.top, "space pill top clearance").toBeGreaterThanOrEqual(
          7,
        );
        const pillMidY = spaceMetrics.pillRect.top + spaceMetrics.pillRect.height / 2;
        const iconMidY = spaceMetrics.iconSvg.top + spaceMetrics.iconSvg.height / 2;
        expect(Math.abs(pillMidY - iconMidY), "space icon centered vertically inside pill").toBeLessThanOrEqual(1.5);
        expect(
          spaceMetrics.labelSpan.top - spaceMetrics.pillRect.bottom,
          "space pill clears label below",
        ).toBeGreaterThanOrEqual(2);
      }
    } finally {
      clearLayout();
      endAgent("host", agent);
    }
  });
}

for (const combo of [
  { id: "day-darkterm", mode: "light", light: "day", dark: "graphite", terminal: "dark" },
  { id: "day-lightterm", mode: "light", light: "day", dark: "night", terminal: "match" },
  { id: "night-darkterm", mode: "dark", light: "day", dark: "night", terminal: "match" },
] as const) {
  test(`fix 2: terminal Opening… overlay is legible with WCAG AA+ contrast (${combo.id})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: combo.mode });
    await page.addInitScript(
      (appearance) => {
        localStorage.setItem("doriface.appearance", JSON.stringify(appearance));
      },
      { ...combo, custom: [] },
    );

    const socket = await routeHcSocket(page);
    const agentName = `open-${combo.id}`;
    const address = startAgent("host", agentName, "working", "website");
    try {
      await page.goto("/");
      const row = page.getByRole("button", { name: new RegExp(`\\b${agentName}\\b`) }).first();
      await expect(row).toBeVisible({ timeout: 20_000 });
      await atRest(page);

      const release = socket.hold("terminal.attach");
      await row.click();
      const opening = page.getByRole("status", { name: "Opening terminal" });
      await expect(opening).toBeAttached({ timeout: 20_000 });
      const label = opening.getByText("Opening…");
      await expect(label).toBeVisible({ timeout: 5_000 });
      await expect(opening.locator('[data-slot="terminal-opening-pill"]')).toBeVisible();
      await expect(opening.locator('[data-slot="spinner"]')).toHaveCount(0);
      await atRest(page);

      await maybeShot(page, `2-terminal-opening-390-${combo.id}`);

      const colors = await opening.evaluate((status) => {
        const canvas = document.createElement("canvas");
        canvas.width = 1;
        canvas.height = 1;
        const ctx = canvas.getContext("2d");
        if (ctx === null) throw new Error("no 2d context");
        const resolve = (css: string): [number, number, number, number] => {
          ctx.clearRect(0, 0, 1, 1);
          ctx.fillStyle = css;
          ctx.fillRect(0, 0, 1, 1);
          const [r = 0, g = 0, b = 0, a = 255] = ctx.getImageData(0, 0, 1, 1).data;
          return [r, g, b, a / 255];
        };
        const pill = status.querySelector("[data-slot=terminal-opening-pill]") ?? status;
        const text = pill.querySelector("span:last-child") ?? status;
        return {
          textColor: resolve(getComputedStyle(text).color),
          pillBg: resolve(getComputedStyle(pill).backgroundColor),
          canvasBg: resolve(getComputedStyle(status).backgroundColor),
        };
      });
      const ratioVsCanvas = contrastRatio(colors.textColor, colors.canvasBg);
      const ratioVsPill = colors.pillBg[3] === 0 ? ratioVsCanvas : contrastRatio(colors.textColor, colors.pillBg);
      expect(
        Math.min(ratioVsCanvas, ratioVsPill),
        `${combo.id}: colors=${JSON.stringify(colors)} ratios=${ratioVsCanvas.toFixed(2)}/${ratioVsPill.toFixed(2)}`,
      ).toBeGreaterThanOrEqual(4.5);

      release();
    } finally {
      endAgent("host", address);
    }
  });
}

for (const theme of ["day", "night"] as const) {
  test(`fix 3: agent card fold and screen-reader labels use "child session(s)" cleanly at 390px (${theme})`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme === "day" ? "light" : "dark" });
    await page.addInitScript((chosen) => {
      localStorage.setItem(
        "doriface.appearance",
        JSON.stringify({ mode: chosen === "night" ? "dark" : "light", dark: "night", light: "day", custom: [] }),
      );
    }, theme);

    const run = Date.now().toString(36).slice(-3);
    const parentName = `lead-handover-${run}`;
    const c1Name = `kakao-dori-${run}`;
    const c2Name = `personal-${run}`;
    const c3Name = `personal-yelim-${run}`;
    const c4Name = `promo-worker-${run}`;
    const space = "workspace-main";

    const p = startAgent("host", parentName, "idle", space);
    const c1 = startAgent("host", c1Name, "idle", space, p);
    const c2 = startAgent("host", c2Name, "idle", space, p);
    const c3 = startAgent("host", c3Name, "idle", space, p);
    const c4 = startAgent("host", c4Name, `idle:msg=${btoa("1 monitor live")}`, space, p);

    try {
      await showAges(page);
      await page.goto("/");
      await expect(page.getByRole("button", { name: new RegExp(`\\b${parentName}\\b`) }).first()).toBeVisible({
        timeout: 20_000,
      });
      await page.getByRole("button", { name: `More for ${parentName}` }).tap();
      await page.getByRole("menuitem", { name: "Pin to top" }).tap();

      const pinned = page.getByRole("region", { name: "Pinned", exact: true });
      const parentCard = pinned.locator("[data-agent-card]").filter({ hasText: parentName }).first();
      const childCard = pinned.locator("[data-agent-card]").filter({ hasText: c1Name }).first();
      await expect(childCard).toBeVisible({ timeout: 15_000 });

      const pinnedBox = await laidOutBox(pinned);
      await maybeShot(page, `3-child-sessions-390-${theme}`, {
        x: 0,
        y: Math.max(0, Math.floor(pinnedBox.y) - 8),
        width: 390,
        height: Math.min(844 - Math.max(0, Math.floor(pinnedBox.y) - 8), Math.ceil(pinnedBox.height) + 24),
      });

      const fold = parentCard.locator("..").locator("[data-agent-fold]");
      await expect(fold.locator("[data-numeric]")).toHaveText("4 child sessions");
      await expect(fold).toHaveAttribute("aria-label", /4 child sessions, expanded/);
      expect(await pinned.textContent()).not.toMatch(/sub-agent/i);
      await expect(childCard).toContainText(`child session of ${parentName}`);

      // Verify no collision between parent meta (pin/age) and the wider "4 child sessions" fold pill at 390px.
      const [foldBox, metaBox] = await Promise.all([
        laidOutBox(fold),
        laidOutBox(parentCard.locator("[data-card-meta]")),
      ]);
      expect(metaBox.x + metaBox.width, "meta does not collide with child sessions fold").toBeLessThanOrEqual(
        foldBox.x - 4,
      );
    } finally {
      endAgent("host", c4);
      endAgent("host", c3);
      endAgent("host", c2);
      endAgent("host", c1);
      endAgent("host", p);
    }
  });
}

test("fix 4: Home 3-tab and Space 4-tab share one unified persistent bar, MOTION.layout pill, and panel dissolve across Natural/Snappy/Off", async ({
  page,
}) => {
  const dir = makeRepo();
  const agent = startAgent("host", "trans-agent", "idle", "website");
  seedSpaces([
    { id: "spc-trans", name: "website", folder: dir, tabs: [{ id: "tb-trans", name: "", terminal: agent }] },
  ]);

  const capturePillTiming = (navSelector: string) =>
    page.evaluateHandle((sel) => {
      const nav = document.querySelector(sel);
      const pill = nav?.querySelector("[data-slot=tab-pill]");
      return {
        seen: new Promise<{ duration: number; easing: string; properties: string[] } | null>((resolve) => {
          const look = (): void => {
            const anim = pill?.getAnimations().at(-1);
            if (!anim) return void requestAnimationFrame(look);
            const effect = anim.effect;
            const frames = effect instanceof KeyframeEffect ? effect.getKeyframes() : [];
            resolve({
              duration: Number(effect?.getComputedTiming().duration ?? 0),
              easing: String(effect?.getComputedTiming().easing ?? ""),
              properties: [...new Set(frames.flatMap((f) => Object.keys(f)))]
                .filter((k) => !["offset", "easing", "composite", "computedOffset"].includes(k))
                .toSorted(),
            });
          };
          nav?.addEventListener("click", () => requestAnimationFrame(look), { once: true, capture: true });
        }),
      };
    }, navSelector);

  try {
    // --- 1. Natural mode: Home 3-tab persistent nav & Space 4-tab persistent nav (no PushStack push/pop!) ---
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "Agents", exact: true })).toBeVisible({ timeout: 20_000 });
    await ready(page);
    await atRest(page);

    // Mark the Home <nav> DOM element to prove switching Agents -> Spaces -> Devices -> Agents never unmounts it!
    await page.evaluate(() => {
      const nav = document.querySelector('nav[aria-label="Sections"]');
      if (nav) Reflect.set(window, "__homeNav", nav);
    });

    const homeTiming = await capturePillTiming('nav[aria-label="Sections"]');
    await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Devices" }).click();
    await expect(
      page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Devices" }),
    ).toHaveAttribute("aria-current", "page");
    expect(await homeTiming.evaluate((w) => w.seen)).toEqual({
      duration: 200,
      easing: "cubic-bezier(0.22, 0.61, 0.12, 1)",
      properties: ["transform"],
    });
    expect(
      await page.evaluate(
        () => document.querySelector('nav[aria-label="Sections"]') === Reflect.get(window, "__homeNav"),
      ),
      "Home bottom bar stays mounted across Devices",
    ).toBe(true);
    await atRest(page);

    // Enter Space -> open Spaces -> click website.
    await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Spaces" }).click();
    await page
      .getByRole("main")
      .getByRole("button", { name: /^website\b/ })
      .first()
      .click({ timeout: 20_000 });
    await expect(page.getByRole("navigation", { name: "This space" })).toBeVisible({ timeout: 15_000 });
    await atRest(page);

    // Mark the Space <nav> DOM element to prove Terminals -> Files -> Changes -> Terminals never pushes/unmounts it!
    await page.evaluate(() => {
      const nav = document.querySelector('nav[aria-label="This space"]');
      if (nav) Reflect.set(window, "__spaceNav", nav);
    });

    const spaceTiming = await capturePillTiming('nav[aria-label="This space"]');
    await page.getByRole("navigation", { name: "This space" }).getByRole("button", { name: "Files" }).click();
    await expect(
      page.getByRole("navigation", { name: "This space" }).getByRole("button", { name: "Files" }),
    ).toHaveAttribute("aria-current", "page");
    // Must stay a single PushStack layer (no 618ms push slide duplicating the bottom bar!).
    expect(
      await page.locator("[data-push-layer]").count(),
      "Terminals -> Files does not push a second PushStack layer",
    ).toBe(1);
    expect(
      await page.evaluate(
        () => document.querySelector('nav[aria-label="This space"]') === Reflect.get(window, "__spaceNav"),
      ),
      "Space bottom bar stays mounted across Terminals -> Files",
    ).toBe(true);
    expect(await spaceTiming.evaluate((w) => w.seen)).toEqual({
      duration: 200,
      easing: "cubic-bezier(0.22, 0.61, 0.12, 1)",
      properties: ["transform"],
    });
    await atRest(page);

    await page.getByRole("navigation", { name: "This space" }).getByRole("button", { name: "Changes" }).click();
    await expect(
      page.getByRole("navigation", { name: "This space" }).getByRole("button", { name: "Changes" }),
    ).toHaveAttribute("aria-current", "page");
    expect(await page.locator("[data-push-layer]").count()).toBe(1);
    expect(
      await page.evaluate(
        () => document.querySelector('nav[aria-label="This space"]') === Reflect.get(window, "__spaceNav"),
      ),
      "Space bottom bar stays mounted across Files -> Changes",
    ).toBe(true);
    await atRest(page);

    await page.getByRole("navigation", { name: "This space" }).getByRole("button", { name: "Terminals" }).click();
    await expect(
      page.getByRole("navigation", { name: "This space" }).getByRole("button", { name: "Terminals" }),
    ).toHaveAttribute("aria-current", "page");
    expect(await page.locator("[data-push-layer]").count(), "Changes -> Terminals does not pop a PushStack layer").toBe(
      1,
    );
    expect(
      await page.evaluate(
        () => document.querySelector('nav[aria-label="This space"]') === Reflect.get(window, "__spaceNav"),
      ),
      "Space bottom bar stays mounted across Changes -> Terminals",
    ).toBe(true);

    // --- 2. Snappy mode: pill uses MOTION.layout = 150ms ---
    await page.addInitScript(() => {
      const cur = JSON.parse(localStorage.getItem("doriface.appearance") ?? "{}") as Record<string, unknown>;
      localStorage.removeItem("doriface.phone-place");
      localStorage.setItem("doriface.appearance", JSON.stringify({ ...cur, motion: "snappy" }));
    });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "Agents", exact: true })).toBeVisible({ timeout: 20_000 });
    await ready(page);
    await atRest(page);
    const snappyTiming = await capturePillTiming('nav[aria-label="Sections"]');
    await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Spaces" }).click();
    expect(await snappyTiming.evaluate((w) => w.seen)).toEqual({
      duration: 150,
      easing: "cubic-bezier(0.22, 0.61, 0.12, 1)",
      properties: ["transform"],
    });

    // --- 3. Off mode: pill uses opacity-only fade (no transform travel) ---
    await page.addInitScript(() => {
      const cur = JSON.parse(localStorage.getItem("doriface.appearance") ?? "{}") as Record<string, unknown>;
      localStorage.removeItem("doriface.phone-place");
      localStorage.setItem("doriface.appearance", JSON.stringify({ ...cur, motion: "off" }));
    });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "Agents", exact: true })).toBeVisible({ timeout: 20_000 });
    await ready(page);
    await atRest(page);
    const offTiming = await capturePillTiming('nav[aria-label="Sections"]');
    await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Spaces" }).click();
    expect(await offTiming.evaluate((w) => w.seen)).toEqual({
      duration: 120,
      easing: "linear",
      properties: ["opacity"],
    });

    // --- 4. System prefers-reduced-motion: reduce overrides Natural to opacity-only fade ---
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => {
      const cur = JSON.parse(localStorage.getItem("doriface.appearance") ?? "{}") as Record<string, unknown>;
      localStorage.removeItem("doriface.phone-place");
      localStorage.setItem("doriface.appearance", JSON.stringify({ ...cur, motion: "natural" }));
    });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "Agents", exact: true })).toBeVisible({ timeout: 20_000 });
    await ready(page);
    await atRest(page);
    const reduceTiming = await capturePillTiming('nav[aria-label="Sections"]');
    await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Spaces" }).click();
    expect(await reduceTiming.evaluate((w) => w.seen)).toEqual({
      duration: 120,
      easing: "linear",
      properties: ["opacity"],
    });
  } finally {
    clearLayout();
    endAgent("host", agent);
  }
});

test("edge-swipe back from Space Files (/) and Changes exits cleanly to list while in-header Back returns to Terminals", async ({
  page,
}) => {
  const dir = makeRepo();
  const agent = startAgent("host", "swipe-space", "idle", "website");
  seedSpaces([
    { id: "spc-swipe", name: "website", folder: dir, tabs: [{ id: "tb-swipe", name: "", terminal: agent }] },
  ]);

  const enterSpace = async () => {
    await page
      .getByRole("navigation", { name: "Sections" })
      .getByRole("button", { name: "Spaces", exact: true })
      .click();
    await page
      .getByRole("main")
      .getByRole("button", { name: /^website\b/ })
      .first()
      .click({ timeout: 20_000 });
    await expect(page.getByRole("navigation", { name: "This space" })).toBeVisible({ timeout: 15_000 });
    await atRest(page);
  };

  try {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "Agents", exact: true })).toBeVisible({ timeout: 20_000 });
    await ready(page);
    await atRest(page);

    await enterSpace();

    // --- 1. Space Files (/): in-header Back returns to Terminals; edge-swipe exits cleanly to Spaces list ---
    const spaceNav = page.getByRole("navigation", { name: "This space" });
    await spaceNav.getByRole("button", { name: "Files", exact: true }).click();
    await expect(spaceNav.getByRole("button", { name: "Files", exact: true })).toHaveAttribute("aria-current", "page");
    await atRest(page);

    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(spaceNav.getByRole("button", { name: "Terminals", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await atRest(page);

    await spaceNav.getByRole("button", { name: "Files", exact: true }).click();
    await expect(spaceNav.getByRole("button", { name: "Files", exact: true })).toHaveAttribute("aria-current", "page");
    await atRest(page);

    await swipe(page, 4, 300, 450);
    await expect(page.getByRole("heading", { level: 1, name: "Spaces", exact: true })).toBeVisible({ timeout: 10_000 });
    await atRest(page);
    await expect(page.locator("[data-push-layer]")).toHaveCount(1);
    await expect(page.locator("[data-layer-cover]")).toHaveCount(0);
    await expect(page.locator('[data-push-layer="peek"]')).toHaveCount(0);

    // UI remains fully interactive after swiping out of Files (/).
    const homeNav = page.getByRole("navigation", { name: "Sections" });
    await homeNav.getByRole("button", { name: "Agents", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Agents", exact: true })).toBeVisible();
    await atRest(page);

    // --- 2. Space Changes: in-header Back returns to Terminals; edge-swipe exits cleanly to Spaces list ---
    await enterSpace();
    await spaceNav.getByRole("button", { name: "Changes", exact: true }).click();
    await expect(spaceNav.getByRole("button", { name: "Changes", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await atRest(page);

    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(spaceNav.getByRole("button", { name: "Terminals", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await atRest(page);

    await spaceNav.getByRole("button", { name: "Changes", exact: true }).click();
    await expect(spaceNav.getByRole("button", { name: "Changes", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await atRest(page);

    await swipe(page, 4, 300, 450);
    await expect(page.getByRole("heading", { level: 1, name: "Spaces", exact: true })).toBeVisible({ timeout: 10_000 });
    await atRest(page);
    await expect(page.locator("[data-push-layer]")).toHaveCount(1);
    await expect(page.locator("[data-layer-cover]")).toHaveCount(0);
    await expect(page.locator('[data-push-layer="peek"]')).toHaveCount(0);

    // UI remains interactive and Home list safe-area wrapper background matches active section (bg-sidebar vs bg-card).
    const spacesColors = await page.evaluate(() => {
      const wrapper = document.querySelector<HTMLElement>('[data-push-layer="current"] > div');
      const header = document.querySelector<HTMLElement>("header[data-titlebar]");
      return {
        wrapperBg: wrapper ? getComputedStyle(wrapper).backgroundColor : null,
        sectionBg: header ? getComputedStyle(header).backgroundColor : null,
      };
    });
    expect(spacesColors.wrapperBg).toBe(spacesColors.sectionBg);

    await homeNav.getByRole("button", { name: "Devices", exact: true }).click();
    await expect(homeNav.getByRole("button", { name: "Devices", exact: true })).toHaveAttribute("aria-current", "page");
    await atRest(page);
    const devicesColors = await page.evaluate(() => {
      const wrapper = document.querySelector<HTMLElement>('[data-push-layer="current"] > div');
      const pane = document.querySelector<HTMLElement>("[data-phone-pane]");
      return {
        wrapperBg: wrapper ? getComputedStyle(wrapper).backgroundColor : null,
        sectionBg: pane ? getComputedStyle(pane).backgroundColor : null,
      };
    });
    expect(devicesColors.wrapperBg).toBe(devicesColors.sectionBg);
    expect(devicesColors.wrapperBg).not.toBe(spacesColors.wrapperBg);
  } finally {
    clearLayout();
    endAgent("host", agent);
  }
});

test.describe("desktop light mode + dark terminal restarting contrast", () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false, serviceWorkers: "block" });

  test("restarting terminal status uses bg-term-bg and WCAG AA+ contrast in Light mode + Dark terminal", async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.addInitScript(() => {
      localStorage.setItem(
        "doriface.appearance",
        JSON.stringify({ mode: "light", light: "day", dark: "graphite", terminal: "dark", custom: [] }),
      );
    });

    await page.goto("/");
    await openNewTerminal(page);
    const terminal = await openNewTerminal(page);
    const address = (await terminal.getAttribute("data-terminal")) ?? "";
    hcOn("host", ["keep", address]);
    try {
      await terminal.getByRole("textbox").focus();
      await page.keyboard.type("kill -9 $$");
      await page.keyboard.press("Enter");

      const restarting = page.getByRole("status").filter({ hasText: "The program in this terminal is restarting" });
      await expect(restarting).toBeVisible({ timeout: 15_000 });

      const colors = await restarting.evaluate((el) => {
        const canvas = document.createElement("canvas");
        canvas.width = 1;
        canvas.height = 1;
        const ctx = canvas.getContext("2d");
        if (ctx === null) throw new Error("no 2d context");
        const resolve = (css: string): [number, number, number, number] => {
          ctx.clearRect(0, 0, 1, 1);
          ctx.fillStyle = css;
          ctx.fillRect(0, 0, 1, 1);
          const [r = 0, g = 0, b = 0, a = 255] = ctx.getImageData(0, 0, 1, 1).data;
          return [r, g, b, a / 255];
        };
        const style = getComputedStyle(el);
        return { fg: resolve(style.color), bg: resolve(style.backgroundColor) };
      });
      expect(colors.bg[3], "restarting status has an opaque bg-term-bg fill").toBe(1);
      expect(contrastRatio(colors.fg, colors.bg), `restarting colors=${JSON.stringify(colors)}`).toBeGreaterThanOrEqual(
        4.5,
      );
    } finally {
      hcOn("host", ["kill", address]);
    }
  });
});
