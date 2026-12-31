// #2003 (DORITERM-16): a terminal on an added machine resized while that machine's line is down has its grid's pty size
// once the line is back, as one resized while the page's own link is down has (terminal-pty-size.e2e.ts).
import { endAgent, startIdleShell } from "./agents.ts";
import { E2E_HOST_PORT, E2E_TOKEN } from "./config.ts";
import { gridSize } from "./core-size.ts";
import { expect, test } from "./fixtures.ts";
import { seedSpaces } from "./layout-doc.ts";
import { MACHINE_NAME } from "./machine.ts";
import { hcOn, machineRow, newOn, reconnect, switchTo } from "./machine-switch.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block" });

/** The pty size the machine's own core holds for its terminal `id`, as "rows cols", read with hc so nothing is typed. */
function machineSize(id: string): string {
  const terminal: unknown = JSON.parse(hcOn("machine", ["get", id, "--json"]));
  return `${String(Reflect.get(Object(terminal), "rows"))} ${String(Reflect.get(Object(terminal), "cols"))}`;
}

test.afterEach(() => reconnect());

test("a terminal on an added machine resized while its line is down has its grid's pty size once the line is back", async ({
  page,
}) => {
  await page.goto("/");
  await expect(machineRow(page)).toContainText("connected", { timeout: 20_000 });
  await newOn(page).click({ force: true });
  const terminal = page.locator('[data-focused="true"] [data-terminal]');
  await expect(terminal).toHaveAttribute("data-terminal", new RegExp(`^${MACHINE_NAME}/t[0-9a-z]+$`), {
    timeout: 15_000,
  });
  const id = ((await terminal.getAttribute("data-terminal")) ?? "").slice(MACHINE_NAME.length + 1);
  await expect.poll(async () => machineSize(id) === (await gridSize(terminal)), { timeout: 15_000 }).toBe(true);

  switchTo("drop");
  const away = page.getByRole("status").filter({ hasText: `Reconnecting to ${MACHINE_NAME}.` });
  await expect(away).toBeVisible({ timeout: 15_000 });
  const before = await gridSize(terminal);
  // Narrower, yet still the wide layout (>= 1024, width-tier.ts): only the grid changes, not the shell around it.
  await page.setViewportSize({ width: 1100, height: 600 });
  await expect.poll(() => gridSize(terminal)).not.toBe(before);

  reconnect();
  await expect(away).toBeHidden({ timeout: 30_000 });
  // Read from the machine's core, so nothing typed can make this viewer active and apply the size for it.
  await expect.poll(() => machineSize(id), { timeout: 10_000 }).toBe(await gridSize(terminal));
});

test("a terminal on an added machine that another viewer made wider takes its pane's size back at a press in the app", async ({
  page,
  browser,
}) => {
  const id = startIdleShell("machine", "wider-viewer");
  const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1600, height: 720 } });
  try {
    seedSpaces(
      [{ id: "spc-wider", name: "wider", folder: "", tabs: [{ id: "tb-wider", name: "", terminal: id }] }],
      MACHINE_NAME,
    );
    await page.goto("/");
    const terminal = page.locator(`[data-terminal="${MACHINE_NAME}/${id}"]`);
    const session = page.getByRole("button", { name: /wider/ }).first();
    await expect(terminal).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => machineSize(id) === (await gridSize(terminal)), { timeout: 15_000 }).toBe(true);
    const own = await gridSize(terminal);
    // The keyboard is elsewhere in the app, as after a press in the sidebar: the pane then follows another viewer's size.
    await terminal.getByRole("textbox").blur();

    const settings = {
      mode: "loopback",
      relayUrl: "wss://relay-doriface.omo.dev",
      directUrl: "",
      hostId: "",
      loopbackUrl: `ws://127.0.0.1:${E2E_HOST_PORT}/v1/hc`,
      token: E2E_TOKEN,
    };
    await context.addInitScript(
      (value) => localStorage.setItem("doriface.connection", value),
      JSON.stringify(settings),
    );
    const other = await context.newPage();
    await other.goto("/");
    await other.locator(`[data-terminal="${MACHINE_NAME}/${id}"]`).click({ timeout: 20_000 });
    await expect(page.locator("[data-pty-fit-scale]")).toHaveCount(1, { timeout: 15_000 });
    expect(machineSize(id)).not.toBe(own);

    // The other viewer stays open. The session on screen is pressed in the sidebar, not left for another one and back.
    await session.click();
    await expect.poll(() => machineSize(id), { timeout: 10_000 }).toBe(own);
    await expect.poll(() => gridSize(terminal)).toBe(own);
    await expect(page.locator("[data-pty-fit-scale]")).toHaveCount(0);
  } finally {
    await context.close();
    endAgent("machine", id);
  }
});
