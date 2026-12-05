// The Devices hub's map (#3273, #3329): one orbit, this device inside the Encrypted Relay and a node and a link for every
// machine hc lists and every paired device; a machine's state change restyles its link in place and plays its one-shot
// arrival; a phone opens a node's sheet with its one action; Map | List is kept; reduced motion runs no animation; 30
// machines hold the frame rate the runner holds.
import type { Page } from "@playwright/test";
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
  await expect(mapOf(page)).toHaveAttribute("data-mode", "compact");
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

const ROUNDS = 3;
const FRAMES = 90;

test("with 30 machines the map draws every node and holds the runner's frame rate on a 4x slower CPU", async ({
  page,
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
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    // The runner's own pace is measured beside the map, not once before it: the same hub as a list (no map) and then
    // as the map, in alternating rounds. A late frame is one past 1.5x that round's list interval, so a runner that
    // gets busier or quieter mid-test moves both halves of a round, and the median round's difference is the map's own
    // cost (#3326).
    const choice = hubOf(page).getByRole("group", { name: "Show devices as" });
    const measure = async () => {
      await choice.getByRole("button", { name: "List", exact: true }).click();
      await expect(mapOf(page)).toHaveCount(0);
      const list = await frameGaps(page, FRAMES);
      await choice.getByRole("button", { name: "Map", exact: true }).click();
      await expect(nodes).toHaveCount(30);
      const map = await frameGaps(page, FRAMES);
      const interval = percentile(list, 0.5);
      const late = (gaps: readonly number[]) => gaps.filter((gap) => gap > interval * 1.5).length;
      return { listLate: late(list), mapLate: late(map), interval, p95: percentile(map, 0.95) };
    };
    const rounds: Awaited<ReturnType<typeof measure>>[] = [];
    for (let round = 0; round < ROUNDS; round += 1)
      // oxlint-disable-next-line no-await-in-loop -- sequential on purpose: each round measures the page alone
      rounds.push(await measure());
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    const added = rounds.map((round) => round.mapLate - round.listLate).toSorted((a, b) => a - b);
    const median = added[Math.floor(added.length / 2)] ?? Infinity;
    const moving = await mapOf(page).locator("[data-moving]").count();
    writeFileSync(
      info.outputPath("frame-times.json"),
      JSON.stringify({ nodes: 30, moving, cpuThrottle: 4, frames: FRAMES, rounds, added, median }),
    );
    // The map may add at most 1 late frame in 20 to what the runner drops on its own.
    expect(median).toBeLessThanOrEqual(FRAMES / 20);
  } finally {
    for (const machine of fleet) machine.remove();
  }
});
