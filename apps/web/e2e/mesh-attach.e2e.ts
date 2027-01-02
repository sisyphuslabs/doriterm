import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type MeshHosts, pageAt, startMeshHosts } from "./mesh-hosts.ts";
import { PRIVATE_RELAY_SKIP } from "./private-relay.ts";

// G009 C004: the web app paired with ONE mesh member lists another member's machine with its terminals and attaches to
// one of them, typing into it. Two real doriface-hosts with their own hc cores are joined by `mesh pair` and `mesh join`
// through the private relay under wrangler dev (no `hc machine add`), so this needs a relay checkout
// (DORIFACE_RELAY_DIR, as `bun run relay:fetch` makes) and is skipped without one. MESH_ATTACH_OUT keeps the captures.
test.skip(process.env["DORIFACE_RELAY_DIR"] === undefined, PRIVATE_RELAY_SKIP);
test.use({ serviceWorkers: "block" });
test.describe.configure({ mode: "serial" });
test.setTimeout(240_000);

let hosts: MeshHosts;

async function keep(page: Page, name: string): Promise<void> {
  const path = test.info().outputPath(`${name}.png`);
  await page.mouse.move(0, 0);
  await page.screenshot({ path });
  const out = process.env["MESH_ATTACH_OUT"];
  if (out === undefined) return;
  mkdirSync(out, { recursive: true });
  copyFileSync(path, join(out, `${name}.png`));
}

for (const [size, width] of [
  ["1440", 1440],
  ["390", 390],
] as const) {
  for (const theme of ["day", "night"] as const) {
    // Each case pairs an independent browser device. Its private test mesh belongs to that scenario, not the file.
    test.describe(() => {
      test.beforeAll(async () => {
        test.setTimeout(300_000);
        hosts = await startMeshHosts();
      });
      test.afterAll(() => hosts?.stop());
      test(`at ${size} in ${theme}, a terminal on another mesh member is listed under its machine and takes input`, async ({
        browser,
      }) => {
        const { machine } = hosts;
        const page = await hosts.pairedPage(browser, ...pageAt(width, theme));
        const row = page
          .getByRole("button", { name: /\bon-b\b/ })
          .filter({ hasText: machine })
          .first();
        if (width >= 600) {
          const group = page
            .getByRole("complementary", { name: "Workspace" })
            .getByRole("region", { name: machine, exact: true });
          await expect(group).toBeVisible({ timeout: 60_000 });
          await expect(group).toContainText("connected");
        }
        await expect(row).toBeVisible({ timeout: 60_000 });
        await keep(page, `machines-${size}-${theme}`);

        const terminal = await hosts.openOnB(page);
        await page.keyboard.type("echo mesh-$((6*7))-ok\r");
        await expect(terminal).toContainText("mesh-42-ok", { timeout: 30_000 });
        await keep(page, `attached-${size}-${theme}`);
        await page.context().close();
      });
    });
  }
}
