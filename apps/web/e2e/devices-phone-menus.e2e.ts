import { encodeFrame, FrameKind, HEADER_BYTES, type MachineView, RPC_CHANNEL } from "@doriface/protocol";
import { devices, type Page } from "@playwright/test";
import { endAgent, startAgent } from "./agents.ts";
import { atRest } from "./at-rest.ts";
import { expect, test } from "./fixtures.ts";
import { hcFrames } from "./hc-socket.ts";

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 14"];
test.use({ ...phone, viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

// The local machine plus thirteen peers. Seven mesh members have a real More menu in List.
async function showFleet(page: Page) {
  const machines = Array.from({ length: 13 }, (_, i): MachineView => {
    const name = `peer-${i + 1}`;
    const member = String.fromCharCode(97 + i).repeat(25) + "a";
    return {
      name,
      host: name,
      id: String(i + 1).padStart(32, "0"),
      version: "",
      state: i < 11 ? "connected" : "unreachable",
      via: i < 7,
      target: i < 7 ? `doriface-host connect --mesh --state-dir '/tmp' ${member}` : name,
    };
  });
  // The loopback fixture has no Disconnect capability. Supply it as in mesh-disconnect.e2e.ts.
  await page.addInitScript(() => {
    Reflect.set(window, "doriface", { meshRevoke: async () => ({ written: false, subjects: [], clients: [] }) });
  });
  // Answer just the roster read so the phone sees the reported counts without starting thirteen extra cores.
  const list = '"method":"machine.list"';
  await page.routeWebSocket(/\/v1\/hc/, (socket) => {
    const host = socket.connectToServer();
    socket.onMessage((message) => {
      if (typeof message === "string" || !message.includes(list)) return host.send(message);
      for (const frame of hcFrames(message)) {
        if (!frame.includes(list)) {
          host.send(frame);
          continue;
        }
        const { id } = JSON.parse(frame.subarray(HEADER_BYTES).toString()) as { id: number };
        const reply = JSON.stringify({ jsonrpc: "2.0", id, result: { machines } });
        socket.send(Buffer.from(encodeFrame(RPC_CHANNEL, FrameKind.Data, Buffer.from(reply))));
      }
    });
  });
}

// Query the whole page by CSS. A role query skips aria-hidden tabs even when their buttons paint.
async function checkMenus(page: Page, view: "map" | "list") {
  await atRest(page);
  const menus = page.locator('button:is([aria-label^="More for "], :has(.lucide-ellipsis)):visible');
  const orphans = await menus.evaluateAll((buttons) =>
    buttons
      .filter((button) => {
        const row = button.closest('[data-slot="devices-hub"] li[data-list-row]');
        if (row === null || getComputedStyle(row).visibility !== "visible") return true;
        const box = button.getBoundingClientRect();
        const bounds = row.getBoundingClientRect();
        return box.left < bounds.left || box.top < bounds.top || box.right > bounds.right || box.bottom > bounds.bottom;
      })
      .map((button) => button.getAttribute("aria-label")),
  );
  expect.soft(orphans, view).toEqual([]);
  expect.soft(await menus.count(), view).toBe(view === "map" ? 0 : 7);
}

test("phone Devices shows only overflow menus inside their own machine rows", async ({ page }) => {
  const agents: string[] = [];
  try {
    for (let i = 0; i < 5; i++) agents.push(startAgent("host", `task-${i}`, "idle", `project-${i}`));
    await showFleet(page);
    await page.goto("/");
    const tabs = page.getByRole("navigation", { name: "Sections" });
    // Visit both lists so their touch menus stay mounted behind Devices.
    const agentMenu = page.getByRole("button", { name: "More for task-0" });
    await expect(agentMenu).toBeVisible({ timeout: 20_000 });
    await tabs.getByRole("button", { name: "Spaces" }).tap();
    await expect(page.getByRole("button", { name: "More for project-0" })).toBeVisible();
    await tabs.getByRole("button", { name: "Devices" }).tap();
    const hub = page.locator('[data-slot="devices-hub"]');
    // A phone opens Devices on its List (audit F3): Map is picked first here, then List again.
    await hub.getByRole("button", { name: "Map", exact: true }).tap();
    await expect(hub.locator('[data-slot="dmap-node"]:not(.dmap-self)')).toHaveCount(14);
    await checkMenus(page, "map");
    await hub.getByRole("button", { name: "List", exact: true }).tap();
    // The list groups machines by what they ask of the person (audit F3): every machine is in one group.
    await expect(
      hub.getByRole("region", { name: /^(Needs attention|Connecting|Connected)/ }).getByRole("listitem"),
    ).toHaveCount(14);
    await checkMenus(page, "list");
    await hub.getByRole("button", { name: "More for peer-1", exact: true }).tap();
    await expect(page.getByRole("menuitem", { name: /Disconnect/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await tabs.getByRole("button", { name: /^Agents/ }).tap();
    await expect(agentMenu).toBeVisible();
  } finally {
    for (const address of agents) endAgent("host", address);
  }
});
