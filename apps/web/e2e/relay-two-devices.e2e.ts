import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { pressShortcut } from "./platform-keys.ts";
import { type MeshHosts, startMeshHosts } from "./mesh-hosts.ts";
import { PRIVATE_RELAY_SKIP } from "./private-relay.ts";

// #2309: a change made on one device reaches another device behind the real relay without an interaction (#1837,
// fixed by #1876). Two devices pair with host a through the private relay under wrangler dev; b is not in a's mesh yet
// (MESH_JOIN=skip), so it can join while a device is open. The bound is 1.5 s, under the roster's 10 s machine.list read:
// for the space only a pushed document event can meet it; for the machine the 1 s line read (#2178) or a 10 s read that
// happens to land in the window can too, so that case guards the outcome, not one path. Every wait is on a state.
test.skip(process.env["DORIFACE_RELAY_DIR"] === undefined, PRIVATE_RELAY_SKIP);
test.use({ serviceWorkers: "block" });
test.describe.configure({ mode: "serial" });
test.setTimeout(240_000);

const PUSHED_MS = 1_500;
let hosts: MeshHosts;

test.beforeAll(async () => {
  test.setTimeout(300_000);
  hosts = await startMeshHosts({ strangers: true });
});

test.afterAll(() => hosts?.stop());

/** A device paired with a through the relay, on its workspace. */
async function device(browser: Browser): Promise<Page> {
  const page = await hosts.pairedPage(browser, undefined, { viewport: { width: 1440, height: 900 } });
  await expect(spaces(page)).toBeVisible({ timeout: 60_000 });
  return page;
}

const spaces = (page: Page): Locator =>
  page.getByRole("complementary", { name: "Workspace" }).getByRole("region", { name: "Spaces", exact: true });

const rowNames = async (page: Page): Promise<readonly string[]> =>
  (await spaces(page).getByRole("button").allTextContents()).map((text) => text.trim());

test("a space opened on one device shows on another behind the relay within 1.5 s, with no interaction there", async ({
  browser,
}) => {
  const [writer, reader2] = [await device(browser), await device(browser)];
  const before = await rowNames(writer);
  await pressShortcut(writer, "space.new");
  await expect.poll(async () => (await rowNames(writer)).length, { timeout: 30_000 }).toBeGreaterThan(before.length);
  const opened = (await rowNames(writer)).find((name) => !before.includes(name));
  if (opened === undefined) throw new Error("the writer shows no new space row");
  await expect(spaces(reader2).getByRole("button").filter({ hasText: opened })).toBeVisible({ timeout: PUSHED_MS });
  await writer.context().close();
  await reader2.context().close();
});

test("a machine that joins the mesh while a device is open shows there as connected within 1.5 s, untouched", async ({
  browser,
}) => {
  const watcher = await device(browser);
  // The join takes tens of seconds, so the 10 s read may list b as "connecting" before JOINED: the change that must reach
  // the untouched device in time is its line coming up, online.
  const machine = await hosts.ask("JOIN", "JOINED ");
  await expect(
    spaces(watcher).getByRole("region", { name: machine, exact: true }).locator("[data-machine-dot]"),
  ).toHaveAttribute("data-machine-dot", "online", { timeout: PUSHED_MS });
  await watcher.context().close();
});
