// A connected machine's row in the Devices hub never counts "0 spaces" while its layout is not read yet: before the first
// read it shows no number, and after one it keeps the last count through a reconnect and a reload (#3226).
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { frameText, hcFrames, routeHcSocket } from "./hc-socket.ts";
import { LAYOUT_DOC, seedSpaces } from "./layout-doc.ts";
import { MACHINE_NAME } from "./machine.ts";
import { machineState, OFFLINE_TEST_TIMEOUT_MS, reconnect, STATE_BOUND_MS, switchTo } from "./machine-switch.ts";

test.use({ serviceWorkers: "block" });

// These specs read the hub's rows: the List view, which this device keeps once chosen (the map is the default, #3273).
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("doriterm.devices.view", "list"));
});

// A row's text runs its cells together ("1 space0 terminals"), so a count is bounded by digits and letters, not \b.
const ZERO = /(?<!\d)0 spaces(?![a-z])/;
const ONE = /(?<!\d)1 space(?![a-z])/;

/** Records each text the added machine's hub row shows, from the first paint on, so a zero that only passes is seen too. */
async function rowTexts(page: Page): Promise<() => Promise<readonly string[]>> {
  await page.addInitScript((name) => {
    const seen: string[] = [];
    Reflect.set(window, "__machineRowTexts", seen);
    new MutationObserver(() => {
      for (const row of document.querySelectorAll('[data-slot="devices-hub"] li')) {
        const text = row.textContent ?? "";
        if (text.includes(name) && seen.at(-1) !== text) seen.push(text);
      }
    }).observe(document, { subtree: true, childList: true, characterData: true });
  }, MACHINE_NAME);
  return () =>
    page.evaluate(() => {
      const seen: unknown = Reflect.get(window, "__machineRowTexts");
      return Array.isArray(seen) ? seen.filter((text): text is string => typeof text === "string") : [];
    });
}

/**
 * Call before page.goto. While on, the core's answers to the page's reads of the added machine's layout are held, so the
 * row shows what it shows before that layout is read; `release` delivers them in order and stops holding.
 */
async function holdMachineLayouts(page: Page): Promise<{ readonly hold: () => void; readonly release: () => void }> {
  let holding = false;
  const held: (() => void)[] = [];
  await page.routeWebSocket(/\/v1\/hc/, (socket) => {
    const server = socket.connectToServer();
    const asked = new Set<string>();
    socket.onMessage((message) => {
      for (const read of frameText(message).matchAll(/"id":(\d+),"method":"doc\.get","params":\{([^}]*)\}/g)) {
        const [, id = "", params = ""] = read;
        if (params.includes(`"name":"${LAYOUT_DOC}"`) && params.includes(`"on":"${MACHINE_NAME}"`)) asked.add(id);
      }
      server.send(message);
    });
    // One host message can batch several frames: hold only the layout answers, so machine.list and machine.event frames
    // in the same message still reach the page.
    const answers = (text: string) => [...asked].some((id) => new RegExp(`"id":${id}[,}]`).test(text));
    server.onMessage((message) => {
      if (typeof message === "string") {
        if (holding && answers(message)) held.push(() => socket.send(message));
        else socket.send(message);
        return;
      }
      const due: Buffer[] = [];
      const flush = (): void => {
        const whole = due.length === 1 ? due[0] : due.length > 1 ? Buffer.concat(due) : undefined;
        if (whole !== undefined) socket.send(whole);
        due.length = 0;
      };
      for (const frame of hcFrames(message)) {
        if (holding && answers(frameText(frame))) {
          flush();
          held.push(() => socket.send(frame));
        } else {
          due.push(frame);
        }
      }
      flush();
    });
  });
  return {
    hold: () => void (holding = true),
    release: () => {
      holding = false;
      for (const send of held.splice(0)) send();
    },
  };
}

function devicesButton(page: Page) {
  return page
    .getByRole("complementary", { name: "Workspace" })
    .locator('[data-slot="sidebar-footer"]')
    .getByRole("button", { name: /^Devices/ });
}

async function openHub(page: Page) {
  await devicesButton(page).click();
  return page
    .locator('[data-slot="devices-hub"]')
    .getByRole("region", { name: /^Machines/ })
    .getByRole("listitem")
    .filter({ hasText: MACHINE_NAME });
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  seedSpaces([{ id: "spc-counted", name: "counted", folder: "/tmp", tabs: [] }], MACHINE_NAME);
});

test("Devices can open a new tab only after the local layout is ready", async ({ page }) => {
  const localSpace = "spc-hub-cold-start";
  seedSpaces([{ id: localSpace, name: "local space", folder: "/tmp", tabs: [] }]);
  const wire = await routeHcSocket(page);
  const held = Promise.withResolvers<void>();
  const release = wire.holdFromHost((frame) => {
    if (!frame.includes(`"id":"${localSpace}"`)) return false;
    held.resolve();
    return true;
  });
  await page.goto("/");
  await held.promise;
  await expect(devicesButton(page)).toBeDisabled();
  release();
  await expect(await openHub(page)).toContainText(ONE);
});

test("a connected machine whose layout is not read yet shows no number, then its own count", async ({ page }) => {
  const texts = await rowTexts(page);
  const layouts = await holdMachineLayouts(page);
  layouts.hold();
  await page.goto("/");
  const row = await openHub(page);
  await expect(row).toContainText("Connected", { timeout: STATE_BOUND_MS });
  await expect(row).toContainText("Counting…");
  // This machine's layout is not held: its row counts while the added machine's waits.
  const local = page.locator('[data-slot="devices-hub"] li').filter({ hasText: "This machine" });
  await expect(local).toContainText(/(?<!\d)\d+ spaces?(?![a-z])/);
  layouts.release();
  await expect(row).toContainText(ONE, { timeout: STATE_BOUND_MS });
  expect((await texts()).filter((text) => ZERO.test(text))).toEqual([]);
});

test("a machine keeps its last count through its reconnect and a reload, never reading 0 spaces", async ({ page }) => {
  test.setTimeout(OFFLINE_TEST_TIMEOUT_MS);
  const texts = await rowTexts(page);
  const layouts = await holdMachineLayouts(page);
  await page.goto("/");
  const row = await openHub(page);
  await expect(row).toContainText(ONE, { timeout: STATE_BOUND_MS });
  try {
    switchTo("drop");
    await expect.poll(machineState, { timeout: STATE_BOUND_MS }).not.toBe("connected");
  } finally {
    reconnect();
  }
  await expect.poll(machineState, { timeout: STATE_BOUND_MS }).toBe("connected");
  await expect(row).toContainText("Connected", { timeout: STATE_BOUND_MS });
  await expect(row).toContainText(ONE);
  expect((await texts()).filter((text) => ZERO.test(text))).toEqual([]);

  // A reload reads every layout again; until the machine's answers, the row keeps the count this device saw last.
  layouts.hold();
  await page.reload();
  const again = page.locator('[data-slot="devices-hub"]').getByRole("listitem").filter({ hasText: MACHINE_NAME });
  await expect(again).toContainText("Connected", { timeout: STATE_BOUND_MS });
  await expect(again).toContainText(ONE);
  layouts.release();
  await expect(again).toContainText(ONE);
  expect((await texts()).filter((text) => ZERO.test(text))).toEqual([]);
});
