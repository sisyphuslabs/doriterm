// The Devices hub's map (#3273, #3329): one orbit, this device inside the Encrypted Relay and a node and a link for every
// machine hc lists and every paired device; a machine's state change restyles its link in place and plays its one-shot
// arrival; a phone opens a node's sheet with its one action; Map | List is kept; reduced motion runs no animation; with 30
// machines a frame's work, 4x slower, still fits the runner's frame interval.
import type { CDPSession, Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { expect, test } from "./fixtures.ts";
import { addExtraCore, type ExtraCore } from "./extra-core.ts";
import { MACHINE_NAME } from "./machine.ts";
import { machineState, OFFLINE_TEST_TIMEOUT_MS, reconnect, STATE_BOUND_MS, switchTo } from "./machine-switch.ts";

test.use({ serviceWorkers: "block" });

const hubOf = (page: Page) => page.locator('[data-slot="devices-hub"]');
const mapOf = (page: Page) => page.getByRole("group", { name: "Devices map" });
/** A node by its name: its button's accessible name starts with it ("build-box, Connected · 2 terminals"). */
const nodeOf = (page: Page, name: string) => mapOf(page).locator(`[data-slot="dmap-node"][aria-label^="${name},"]`);

async function openHub(page: Page): Promise<void> {
  await page.goto("/");
  await page
    .getByRole("complementary", { name: "Workspace" })
    .locator('[data-slot="sidebar-footer"]')
    .getByRole("button", { name: /^Devices/ })
    .click();
  await expect(mapOf(page)).toBeVisible();
}

/** The link drawn for a node, found by the node's map id. */
async function linkOf(page: Page, name: string) {
  const id = await nodeOf(page, name).getAttribute("data-id");
  if (id === null) throw new Error(`no map node for ${name}`);
  return mapOf(page).locator(`path.dmap-link[data-id="${id}"]`);
}

test("the map draws this device, every machine hc lists, and a link to each (#3273)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openHub(page);
  await expect(nodeOf(page, "This device")).toBeVisible();
  await expect(nodeOf(page, "studio")).toHaveAttribute("aria-label", /Connected/);
  await expect(nodeOf(page, MACHINE_NAME)).toHaveAttribute("aria-label", /Connected/, { timeout: STATE_BOUND_MS });
  const nodes = mapOf(page).locator('[data-slot="dmap-node"]:not(.dmap-self)');
  await expect(mapOf(page).locator("path.dmap-link")).toHaveCount(await nodes.count());
  await expect(await linkOf(page, MACHINE_NAME)).toHaveAttribute("data-tone", /^(in-use|standby)$/);
  // The first sight plays nothing: only a later change does.
  await expect(mapOf(page).locator("[data-changed]")).toHaveCount(0);

  await nodeOf(page, MACHINE_NAME).click();
  const detail = page.locator('[data-slot="dmap-detail"]');
  await expect(detail).toContainText(MACHINE_NAME);
  await expect(detail.getByRole("button", { name: `Open ${MACHINE_NAME}` })).toHaveText("Open");
});

test("a machine asking for a login restyles its link and node in place, plays the arrival once, and offers Sign in", async ({
  page,
}) => {
  test.setTimeout(OFFLINE_TEST_TIMEOUT_MS);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openHub(page);
  const node = nodeOf(page, MACHINE_NAME);
  await expect(node).toHaveAttribute("aria-label", /Connected/, { timeout: STATE_BOUND_MS });
  const box = await node.boundingBox();
  try {
    switchTo("login");
    await expect(node).toHaveAttribute("data-tone", "login", { timeout: OFFLINE_TEST_TIMEOUT_MS });
    await expect(node).toHaveAttribute("data-changed", /^[1-9]/);
    await expect(await linkOf(page, MACHINE_NAME)).toHaveAttribute("data-tone", "login");
    // The node keeps its place: a state change never lays the map out again.
    expect(await node.boundingBox()).toEqual(box);
    await node.click();
    await expect(
      page.locator('[data-slot="dmap-detail"]').getByRole("button", { name: `Open ${MACHINE_NAME}: sign in` }),
    ).toHaveText("Sign in");
  } finally {
    reconnect();
  }
  await expect.poll(machineState, { timeout: STATE_BOUND_MS * 2 }).toBe("connected");
  await expect(node).toHaveAttribute("data-tone", /^(in-use|standby)$/, { timeout: STATE_BOUND_MS });
});

test("at 390 px the orbit fits the phone's width and a tapped node opens its sheet with its one action", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Devices" }).click();
  // A phone opens Devices on its List (audit F3); the map is the segment's second view.
  await hubOf(page)
    .getByRole("group", { name: "Show devices as" })
    .getByRole("button", { name: "Map", exact: true })
    .click();
  await expect(mapOf(page)).toHaveAttribute("data-mode", "compact");
  // The card runs down to the tab bar: no empty page under its legend (review of #3779).
  const card = await page.locator('[data-slot="devices-map"]').boundingBox();
  const bar = await page.getByRole("navigation", { name: "Sections" }).boundingBox();
  expect((bar?.y ?? 0) - ((card?.y ?? 0) + (card?.height ?? 0))).toBeLessThanOrEqual(24);
  const node = nodeOf(page, MACHINE_NAME);
  await expect(node).toHaveAttribute("aria-label", /Connected/, { timeout: STATE_BOUND_MS });
  const map = await mapOf(page).boundingBox();
  const disc = await node.boundingBox();
  expect(disc && map && disc.x).toBeGreaterThanOrEqual(map?.x ?? 0);
  expect(disc && map && disc.x + disc.width).toBeLessThanOrEqual((map?.x ?? 0) + (map?.width ?? 0));
  expect(await hubOf(page).evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  await node.click();
  const sheet = page.getByRole("dialog", { name: MACHINE_NAME });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("button", { name: `Open ${MACHINE_NAME}` })).toBeVisible();
});

test("Map | List switches the hub's view and the choice outlasts a reload", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openHub(page);
  const choice = hubOf(page).getByRole("group", { name: "Show devices as" });
  await choice.getByRole("button", { name: "List", exact: true }).click();
  await expect(mapOf(page)).toHaveCount(0);
  await expect(hubOf(page).getByRole("region", { name: /^Machines/ })).toBeVisible();
  await page.reload();
  await expect(hubOf(page).getByRole("region", { name: /^Machines/ })).toBeVisible({ timeout: 15_000 });
  await choice.getByRole("button", { name: "Map", exact: true }).click();
  await expect(mapOf(page)).toBeVisible();
});

test("under reduced motion the map runs no animation and no link moves", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await openHub(page);
  await expect(nodeOf(page, MACHINE_NAME)).toHaveAttribute("aria-label", /Connected/, { timeout: STATE_BOUND_MS });
  await expect(mapOf(page).locator("[data-moving]")).toHaveCount(0);
  const running = await mapOf(page).evaluate(
    (map) => map.getAnimations({ subtree: true }).filter((animation) => animation.playState === "running").length,
  );
  expect(running).toBe(0);
});

const EXTRA = Array.from({ length: 28 }, (_, index) => `fleet-${String(index + 1).padStart(2, "0")}`);

/** The gaps between `count` animation frames of the page, in ms. */
const frameGaps = (page: Page, count: number): Promise<number[]> =>
  page.evaluate(
    (wanted) =>
      new Promise<number[]>((resolve) => {
        const gaps: number[] = [];
        let last = 0;
        const tick = (now: number) => {
          if (last !== 0) gaps.push(now - last);
          last = now;
          if (gaps.length < wanted) requestAnimationFrame(tick);
          else resolve(gaps);
        };
        requestAnimationFrame(tick);
      }),
    count,
  );

const percentile = (values: readonly number[], at: number): number =>
  values.toSorted((a, b) => a - b)[Math.floor(values.length * at)] ?? Infinity;

/** The main thread's busy time so far in ms, counted in its own CPU time (threadTicks), not the wall clock's. */
const busyMs = async (cdp: CDPSession): Promise<number> =>
  ((await cdp.send("Performance.getMetrics")).metrics.find((metric) => metric.name === "TaskDuration")?.value ?? NaN) *
  1000;

const ROUNDS = 3;
const FRAMES = 90;
const SLOWDOWN = 4;

test("with 30 machines the map keeps every node across frames and fits the Chromium 4x CPU budget", async ({
  page,
  browserName,
}, info) => {
  test.setTimeout(240_000);
  // Real machines, each its own core, then switched off and stopped: hc redials each and lists it connecting, then
  // unreachable, so the map draws its busiest case (moving links) from the core's own state.
  const fleet: ExtraCore[] = [];
  try {
    for (const name of EXTRA) fleet.push(addExtraCore(name));
    for (const machine of fleet) {
      machine.turn("off");
      machine.stopCore();
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await openHub(page);
    const nodes = mapOf(page).locator('[data-slot="dmap-node"]:not(.dmap-self)');
    await expect(nodes).toHaveCount(30, { timeout: STATE_BOUND_MS });
    // What the map costs a frame is read as the main thread's own CPU time, not as wall-clock gaps between frames: other
    // workers on a loaded runner delay every frame that has work in bursts, which no list baseline (a frame with no
    // work) cancels, and a spec timed that way failed on runner load alone (#3326, #3354). CPU time is what the page
    // spent, however long the runner kept it waiting. Emulated throttling is left off because Chromium counts its
    // pauses as main-thread time; the 4x slower CPU is applied to the measured work instead.
    const cdp = browserName === "chromium" ? await page.context().newCDPSession(page) : null;
    await cdp?.send("Performance.enable", { timeDomain: "threadTicks" });
    const busyOver = async (frames: number) => {
      if (!cdp) return { gaps: await frameGaps(page, frames), busy: null };
      const before = await busyMs(cdp);
      const gaps = await frameGaps(page, frames);
      return { gaps, busy: (await busyMs(cdp)) - before };
    };
    // The same hub as a list (no map) and then as the map, in alternating rounds: the list's share is what the page
    // spends per frame without the map (the frame loop, the hub, the cores' updates), so the difference is the map's.
    const choice = hubOf(page).getByRole("group", { name: "Show devices as" });
    const measure = async () => {
      await choice.getByRole("button", { name: "List", exact: true }).click();
      await expect(mapOf(page)).toHaveCount(0);
      const list = await busyOver(FRAMES);
      await choice.getByRole("button", { name: "Map", exact: true }).click();
      await expect(nodes).toHaveCount(30);
      const map = await busyOver(FRAMES);
      // Check the complete orbit again after the sample. WebKit and Firefox expose frame times but no threadTicks.
      await expect(nodes).toHaveCount(30);
      await expect(mapOf(page).locator("path.dmap-link")).toHaveCount(30);
      expect(map.gaps).toHaveLength(FRAMES);
      expect(percentile(map.gaps, 0.5)).toBeGreaterThan(0);
      return {
        interval: percentile(list.gaps, 0.5),
        listBusy: list.busy === null ? null : list.busy / FRAMES,
        mapBusy: map.busy === null ? null : map.busy / FRAMES,
        p95: percentile(map.gaps, 0.95),
      };
    };
    const rounds: Awaited<ReturnType<typeof measure>>[] = [];
    for (let round = 0; round < ROUNDS; round += 1)
      // oxlint-disable-next-line no-await-in-loop -- sequential on purpose: each round measures the page alone
      rounds.push(await measure());
    if (!cdp) {
      writeFileSync(info.outputPath("frame-times.json"), JSON.stringify({ nodes: 30, frames: FRAMES, rounds }));
      return;
    }
    const added = rounds
      .map(({ mapBusy, listBusy }) => {
        if (mapBusy === null || listBusy === null) throw new Error("missing Chromium CPU sample");
        return mapBusy - listBusy;
      })
      .toSorted((a, b) => a - b);
    const median = added[Math.floor(added.length / 2)] ?? Infinity;
    const interval = percentile(
      rounds.map((round) => round.interval),
      0.5,
    );
    const moving = await mapOf(page).locator("[data-moving]").count();
    writeFileSync(
      info.outputPath("frame-times.json"),
      JSON.stringify({ nodes: 30, moving, slowdown: SLOWDOWN, frames: FRAMES, rounds, added, median, interval }),
    );
    // On a CPU 4x slower, the map's work in a frame still fits in the runner's frame interval.
    expect(median * SLOWDOWN).toBeLessThanOrEqual(interval);
  } finally {
    for (const machine of fleet) machine.remove();
  }
});
