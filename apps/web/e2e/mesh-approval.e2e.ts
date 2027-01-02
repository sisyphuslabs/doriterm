import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type MeshHosts, pageAt, startMeshHosts } from "./mesh-hosts.ts";
import { PRIVATE_RELAY_SKIP } from "./private-relay.ts";

// The web app paired with ONE mesh member answers an agent that asks on ANOTHER member's machine. The card's key goes the
// way of the person's keyboard, into the terminal the page has open; a call from the first machine
// is refused by the second one's host. Two real doriface-hosts with their own cores, joined through the
// private relay under wrangler dev (DORIFACE_RELAY_DIR), and skipped without one.
test.skip(process.env["DORIFACE_RELAY_DIR"] === undefined, PRIVATE_RELAY_SKIP);
test.use({ serviceWorkers: "block" });
test.setTimeout(240_000);

let hosts: MeshHosts;

async function startScenario(): Promise<void> {
  test.setTimeout(300_000);
  hosts = await startMeshHosts();
}

const AGENTS = import.meta.dirname;

/** Starts an agent in the other machine's shell, from the page itself, and answers with its card and the keys it got. */
async function askedOnB(page: Page, dir: string, agent: string) {
  const log = join(dir, "keys.log");
  // The notice that a machine joined lies over the card's place until the person puts it away.
  await page.getByRole("button", { name: "Dismiss" }).click({ timeout: 60_000 });
  const terminal = await hosts.openOnB(page);
  await page.keyboard.type(`bun ${join(AGENTS, agent).replace(" ", ` ${log} `)}\r`);
  const address = (await terminal.getAttribute("data-terminal")) ?? "";
  const keys = (): unknown[] =>
    existsSync(log)
      ? readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line))
      : [];
  return { address, card: page.locator(`[data-approval="${address}"]`), keys };
}

for (const width of [1440, 390]) {
  // Each case has its own two machines: its agent stays in the one shell there.
  test.describe(() => {
    let dir = "";
    test.beforeAll(async () => {
      dir = mkdtempSync(join(tmpdir(), "df-mesh-ask-"));
      await startScenario();
    });
    test.afterAll(async () => {
      await hosts?.stop();
      rmSync(dir, { recursive: true, force: true });
    });

    test(`at ${width}, the card answers an agent on another mesh member, and a call from the first one is refused`, async ({
      browser,
    }) => {
      const page = await hosts.pairedPage(browser, ...pageAt(width, "day"));
      const { address, card, keys } = await askedOnB(page, dir, "long-permission-agent.ts 1 whole");
      await expect(card).toContainText("echo step 1", { timeout: 30_000 });

      expect(await hosts.ask(`KEYS ${address}`, "KEYED ")).toBe("person_only");
      expect(keys()).toEqual([]);
      await expect(card).toBeVisible();

      await card.locator('[data-option="1"]').click();
      await expect.poll(keys, { timeout: 15_000 }).toEqual(["1"]);
      await expect(card).toHaveCount(0, { timeout: 15_000 });
      await expect(page.getByText(/did not go through|Not confirmed/)).toHaveCount(0);
      await page.context().close();
    });
  });
}

test.describe(() => {
  let dir = "";
  test.beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "df-mesh-ask-"));
    await startScenario();
  });
  test.afterAll(async () => {
    await hosts?.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  test("own words for a question on another mesh member arrive whole, then their Enter", async ({ browser }) => {
    const page = await hosts.pairedPage(browser, ...pageAt(1440, "day"));
    const { card, keys } = await askedOnB(page, dir, "fake-permission-agent.ts question");
    await expect(card).toBeVisible({ timeout: 30_000 });
    await card.locator('[data-option="4"]').click();
    await card.getByRole("textbox").fill("DuckDB please");
    await card.getByRole("button", { name: "Send" }).click();
    await expect.poll(() => keys().join(""), { timeout: 15_000 }).toMatch(/^4.*DuckDB please.*\r$/s);
    await expect(card).toHaveCount(0, { timeout: 15_000 });
    await page.context().close();
  });
});
