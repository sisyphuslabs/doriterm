// The Devices map (#3273) in both themes at 1440 and 390, and a recording of live state changes on it:
// CAPTURE=1 CAPTURE_OUT=<dir> bunx playwright test devices-map-capture --workers=1
import { type Browser, devices, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { E2E_HOST_PORT, E2E_TOKEN } from "./config.ts";
import { expect, test } from "./fixtures.ts";
import { addExtraCore, type ExtraCore } from "./extra-core.ts";
import { MACHINE_NAME } from "./machine.ts";
import { machineState, OFFLINE_TEST_TIMEOUT_MS, reconnect, STATE_BOUND_MS, switchTo } from "./machine-switch.ts";

const OUT = process.env["CAPTURE_OUT"] ?? join(import.meta.dirname, "../../../docs/design/app");
const SHOTS = [
  { width: "1440", theme: "day" },
  { width: "1440", theme: "night" },
  { width: "390", theme: "day" },
  { width: "390", theme: "night" },
] as const;
type Shot = (typeof SHOTS)[number];

/** Machines of their own, switched off once added, so the map shows what hc lists for a machine that went away. */
const EXTRA = ["gpu-box", "ci-runner-1", "ci-runner-2", "staging-db", "lab-mac"];

test.skip(process.env["CAPTURE"] !== "1", "captures run only with CAPTURE=1");
test.describe.configure({ mode: "serial" });

const fleet: ExtraCore[] = [];
test.beforeAll(() => {
  test.setTimeout(120_000);
  mkdirSync(OUT, { recursive: true });
  for (const name of EXTRA) fleet.push(addExtraCore(name));
  // Two ask for a login when hc redials them, the rest refuse: the map shows each way a machine can be away.
  for (const [index, machine] of fleet.entries()) {
    machine.turn(index < 2 ? "login" : "off");
    machine.stopCore();
  }
});
test.afterAll(() => {
  for (const machine of fleet.splice(0)) machine.remove();
});

async function openPage(browser: Browser, shot: Shot, video?: string) {
  const size = shot.width === "1440" ? { viewport: { width: 1440, height: 900 } } : devices["iPhone 14"];
  const { defaultBrowserType: _browser, ...use } = { defaultBrowserType: "chromium", ...size };
  const context = await browser.newContext({
    ...use,
    colorScheme: shot.theme === "day" ? "light" : "dark",
    serviceWorkers: "block",
    ...(video === undefined ? {} : { recordVideo: { dir: video, size: use.viewport } }),
  });
  const connection = {
    mode: "loopback",
    relayUrl: "",
    directUrl: "",
    hostId: "",
    hostName: "",
    loopbackUrl: `ws://127.0.0.1:${E2E_HOST_PORT}/v1/hc`,
    token: E2E_TOKEN,
  };
  await context.addInitScript(
    ([chosen, stored]) => {
      localStorage.setItem("doriface.appearance", JSON.stringify({ theme: chosen, custom: [] }));
      localStorage.setItem("doriface.connection", stored);
    },
    [shot.theme, JSON.stringify(connection)] as const,
  );
  const page = await context.newPage();
  return { page, close: () => context.close() };
}

async function openMap(page: Page, phone: boolean): Promise<void> {
  await page.goto("/");
  if (phone) await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Devices" }).click();
  else
    await page
      .getByRole("complementary", { name: "Workspace" })
      .locator('[data-slot="sidebar-footer"]')
      .getByRole("button", { name: /^Devices/ })
      .click();
  const node = page.locator('[data-slot="dmap-node"]').filter({ hasText: MACHINE_NAME });
  await expect(node).toContainText("Connected", { timeout: STATE_BOUND_MS });
  await Promise.all(
    EXTRA.map((name) =>
      expect(page.locator('[data-slot="dmap-node"]').filter({ hasText: name })).toHaveAttribute(
        "data-tone",
        /^(connecting|login|unreachable)$/,
        { timeout: STATE_BOUND_MS * 2 },
      ),
    ),
  );
  await page.evaluate(() => document.fonts.ready);
}

for (const shot of SHOTS) {
  test(`devices-map ${shot.width} ${shot.theme}`, async ({ browser }) => {
    test.setTimeout(120_000);
    const { page, close } = await openPage(browser, shot);
    try {
      await openMap(page, shot.width === "390");
      // A phone's map starts below the hub's header: the shot shows the map, as a person scrolls to it.
      if (shot.width === "390") await page.locator('[data-slot="devices-map"]').evaluate((map) => map.scrollIntoView());
      await page.screenshot({ path: join(OUT, `devices-map-${shot.width}-${shot.theme}.png`), animations: "disabled" });
    } finally {
      await close();
    }
  });
}

/** A viewer's pause in the recording: footage time is what this test makes, so it waits on the clock on purpose. */
const HOLD_MS = 3500;

test("devices-map recording: a machine asks for a login, comes back, drops and comes back", async ({ browser }) => {
  test.setTimeout(OFFLINE_TEST_TIMEOUT_MS * 2);
  const { page, close } = await openPage(browser, { width: "1440", theme: "day" }, join(OUT, "video"));
  const hold = () => page.waitForTimeout(HOLD_MS);
  const nodeNamed = (name: string) => page.locator('[data-slot="dmap-node"]').filter({ hasText: name });
  try {
    await openMap(page, false);
    await hold();
    await nodeNamed("studio").click();
    await hold();
    const find = page.getByRole("searchbox", { name: "Find a machine" });
    await find.pressSequentially("ci", { delay: 250 });
    await hold();
    await find.press("Enter");
    await hold();
    await find.fill("");
    const node = nodeNamed(MACHINE_NAME);
    await node.click();
    await hold();
    try {
      switchTo("login");
      await expect(node).toHaveAttribute("data-tone", "login", { timeout: OFFLINE_TEST_TIMEOUT_MS });
      await hold();
    } finally {
      reconnect();
    }
    await expect.poll(machineState, { timeout: STATE_BOUND_MS * 2 }).toBe("connected");
    await expect(node).toHaveAttribute("data-tone", /^(in-use|standby)$/, { timeout: STATE_BOUND_MS });
    await hold();
    try {
      switchTo("drop");
      await expect(node).not.toHaveAttribute("data-tone", /^(in-use|standby)$/, { timeout: OFFLINE_TEST_TIMEOUT_MS });
      await hold();
    } finally {
      reconnect();
    }
    await expect.poll(machineState, { timeout: STATE_BOUND_MS * 2 }).toBe("connected");
    await expect(node).toHaveAttribute("data-tone", /^(in-use|standby)$/, { timeout: STATE_BOUND_MS });
    await hold();
    await page.getByRole("button", { name: "Zoom out" }).click();
    await hold();
    await page.getByRole("button", { name: "Fit the map" }).click();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await hold();
    const choice = page.getByRole("group", { name: "Show devices as" });
    await choice.getByRole("button", { name: "List", exact: true }).click();
    await hold();
    await choice.getByRole("button", { name: "Map", exact: true }).click();
    await hold();
  } finally {
    await close();
  }
});
