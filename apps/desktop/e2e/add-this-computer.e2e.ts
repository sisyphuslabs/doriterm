// Two computers, each with the app and its own host, on one stand-in relay: the second app is paired with the first and adds
// its own computer to that mesh. The first app's own page is a member of its host's mesh from the start, so whoever comes
// after it, the second app and then its computer, shows six digits, which a person types on the first computer.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scratchHcSession } from "./hc-session.ts";
import { launchOptions } from "./launch.ts";
import { type PairRig, pairRig, routeRelay } from "./pair-harness.ts";

test.setTimeout(180_000);

interface Computer {
  readonly app: ElectronApplication;
  readonly page: Page;
  /** Where its host keeps its mesh, once it has one. */
  readonly mesh: string;
}
const stops: (() => Promise<unknown> | void)[] = [];
let rig: PairRig;

async function computer(name: string): Promise<Computer> {
  const hc = scratchHcSession();
  writeFileSync(
    join(hc.env["XDG_STATE_HOME"] ?? "", "herdr-core", hc.env["HC_SESSION"] ?? "", "core.json"),
    JSON.stringify({ id: crypto.randomUUID().replaceAll("-", ""), name }),
  );
  const home = mkdtempSync(join(tmpdir(), "dd-add-"));
  stops.push(() => rmSync(home, { recursive: true, force: true }));
  const env = Object.fromEntries(
    Object.entries({ ...process.env, ...hc.env, ...rig.env, HOME: home, SHELL: "/bin/sh" }).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  const app = await electron.launch(await launchOptions([`--user-data-dir=${join(home, "profile")}`], { env }));
  // The app started its core itself, which then holds the app's output: the app counts as closed once that core has ended.
  stops.push(async () => {
    const exited = new Promise((resolve) => app.process().once("exit", resolve));
    const closed = app.close();
    await exited;
    await hc.dispose();
    await closed;
  });
  const page = await app.firstWindow();
  await routeRelay(page, rig.bridge);
  await page.waitForSelector("#root > *");
  return { app, page, mesh: join(hc.env["XDG_STATE_HOME"] ?? "", "doriface-host", "mesh.json") };
}

const originOf = (page: Page): string => {
  const { protocol, host } = new URL(page.url());
  return `${protocol}//${host}`;
};

test.beforeAll(async () => {
  rig = await pairRig();
});
test.afterAll(async () => {
  // The apps, then the relay.
  await stops.toReversed().reduce<Promise<unknown>>((before, stop) => before.then(stop), Promise.resolve());
  await rig.stop();
});

test("Add this computer shows six digits, and the computer joins once they are typed on the inviting one", async () => {
  const studio = await computer("studio");
  await studio.page.getByRole("button", { name: "Use this computer" }).click({ timeout: 60_000 });
  await expect(studio.page.getByRole("button", { name: "New terminal" }).first()).toBeVisible({ timeout: 60_000 });
  // Its page has joined by then: a first join writes the mesh as it is admitted.
  await expect.poll(() => existsSync(studio.mesh), { timeout: 30_000 }).toBe(true);
  await studio.page.goto(`${originOf(studio.page)}/settings#device`);
  await studio.page.getByRole("button", { name: "Pair a device", exact: true }).click({ timeout: 30_000 });
  const link = await studio.page.getByRole("textbox", { name: "Pairing link" }).inputValue({ timeout: 30_000 });

  const laptop = await computer("laptop");
  await laptop.page.goto(`${originOf(laptop.page)}/pair${link.slice(link.indexOf("#"))}`);
  await laptop.page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
  const device = await laptop.page.locator("[data-waiting-digits]").innerText({ timeout: 60_000 });
  const pairing = studio.page.getByRole("dialog", { name: "Pair a device" });
  await pairing.getByRole("textbox", { name: "Six digits shown on your new device" }).fill(device);
  await pairing.getByRole("button", { name: "Let it in" }).click();
  await expect(pairing.getByText(/^Paired with .+/)).toBeVisible({ timeout: 30_000 });
  await laptop.page
    .getByRole("link", { name: "Open terminals" })
    .or(laptop.page.getByRole("button", { name: "Open terminals" }))
    .click({ timeout: 60_000 });

  await laptop.page.getByRole("button", { name: "Connect a device" }).first().click({ timeout: 60_000 });
  const dialog = laptop.page.getByRole("dialog", { name: "Connect a device" });
  await dialog.getByRole("button", { name: "Computer", exact: true }).click();
  await dialog.getByRole("button", { name: "Add this computer" }).click({ timeout: 30_000 });
  const shown = dialog.getByLabel("Digits of this computer");
  await expect(shown).toHaveText(/^\d{3} \d{3}$/, { timeout: 60_000 });
  const digits = await shown.innerText();

  await studio.page.goto(`${originOf(studio.page)}/`);
  const card = studio.page.locator("[data-join-request]");
  await expect(card.getByRole("heading")).toHaveText("A machine wants to join your mesh", { timeout: 30_000 });
  await expect(card).toContainText("laptop");
  await expect(studio.page.locator("body")).not.toContainText(digits);
  await expect(dialog.getByText("This computer was added")).toHaveCount(0);
  await card.getByRole("textbox", { name: "Six digits shown on your new machine" }).fill(digits);
  await card.getByRole("button", { name: "Let it in" }).click();

  await expect(dialog.getByText("This computer was added")).toBeVisible({ timeout: 60_000 });
  // The inviting computer tells of it by name.
  await studio.page.goto(`${originOf(studio.page)}/settings`);
  await studio.page.getByRole("button", { name: "Machines", exact: true }).first().click();
  await expect(studio.page.getByText('"laptop" joined the mesh')).toBeVisible({ timeout: 30_000 });
});
