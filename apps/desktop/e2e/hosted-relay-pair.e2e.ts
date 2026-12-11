// docs/getting-started.md, end to end through the hosted relay (#672): the desktop app starts this computer's host,
// Settings > Machines > From a terminal > Pair a device shows its QR code, and a fresh browser opens what that QR code
// encodes, the hosted web app's pair page, checks the key, pairs and types into a terminal on this computer. Nothing is
// stood in: the host dials relay-doriface.omo.dev and the page is doriface.omo.dev, as for a user. The release smoke
// runs it against the downloaded AppImage, and the From zero workflow against a packed build.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { createWriteStream, mkdtempSync, rmSync } from "node:fs";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PAIRING_WEB_ORIGIN } from "../src/config/deep-link.ts";
import { scratchHcSession } from "./hc-session.ts";
import { appDir, launchOptions, pressNewTab } from "./launch.ts";

test.skip(
  process.env["DORIFACE_HOSTED_RELAY_SMOKE"] !== "1",
  "pairs through the production relay and the hosted web app: runs only with DORIFACE_HOSTED_RELAY_SMOKE=1",
);
test.setTimeout(300_000);

const BROWSER_APP = join(appDir, "e2e", "browser-window.cjs");

let hc: ReturnType<typeof scratchHcSession> | undefined;
let profile: string | undefined;
let app: ElectronApplication | undefined;
let phone: ElectronApplication | undefined;
let phoneProfile: string | undefined;

test.afterAll(async () => {
  await phone?.close().catch(() => undefined);
  await app?.close().catch(() => undefined);
  await hc?.dispose().catch(() => undefined);
  if (profile !== undefined) rmSync(profile, { recursive: true, force: true });
  if (phoneProfile !== undefined) rmSync(phoneProfile, { recursive: true, force: true });
});

/**
 * Keeps what the app's main process prints, its host's stderr included ("relay: connecting to", "relay: connected to",
 * "relay: uplink stopped"), in the test's output folder, which the From zero workflow uploads when the test fails: a
 * 4404 from the hosted relay then shows whether and when this computer's host was attached.
 */
function keepAppLog(launched: ElectronApplication): void {
  const file = createWriteStream(test.info().outputPath("desktop-main.log"));
  const started = Date.now();
  const keep = (stream: Readable | null, name: string): void => {
    if (stream === null) return;
    createInterface({ input: stream }).on("line", (line) => file.write(`+${Date.now() - started}ms ${name} ${line}\n`));
  };
  keep(launched.process().stdout, "out");
  keep(launched.process().stderr, "err");
}

const originOf = (page: Page): string => {
  const url = new URL(page.url());
  return `${url.protocol}//${url.host}`;
};

test("a fresh browser pairs with the desktop app through the hosted relay and types into its terminal", async () => {
  hc = scratchHcSession();
  profile = mkdtempSync(join(tmpdir(), "dd-hosted-pair-"));
  const env = Object.fromEntries(
    Object.entries({
      ...process.env,
      ...hc.env,
      DORIFACE_E2E_RELAY_GUARD: "off",
      DORIFACE_RELAY_TRAFFIC: "test",
    }).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  app = await electron.launch(await launchOptions([`--user-data-dir=${profile}`], { env }));
  keepAppLog(app);
  const page = await app.firstWindow();
  const started = page.getByRole("button", { name: "Use this computer" });
  const workspace = page
    .getByRole("button", { name: "New tab" })
    .or(page.getByRole("button", { name: "New terminal" }))
    .first();
  await expect(started.or(workspace)).toBeVisible({ timeout: 120_000 });
  if (await started.isVisible()) await started.click();
  await expect(workspace).toBeVisible({ timeout: 120_000 });

  await page.goto(`${originOf(page)}/settings`);
  await page
    .getByRole("navigation", { name: "Settings", exact: true })
    .getByRole("button", { name: "Machines", exact: true })
    .or(page.locator("[data-settings-list]").getByRole("button", { name: "Machines", exact: true }))
    .filter({ visible: true })
    .click();
  await page.getByRole("button", { name: "Pair a device", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Pair a device" });
  await expect(dialog.getByRole("img", { name: "QR code for this computer's pairing link" })).toBeVisible({
    timeout: 120_000,
  });
  const link = await dialog.getByRole("textbox", { name: "Pairing link" }).inputValue();
  expect(link).toMatch(/&r=wss%3A%2F%2Frelay-doriface\.omo\.dev/);
  // What the QR code encodes is the offer's phoneLink (apps/web/src/settings/pair-device.ts, qrLink); ask the shell for
  // the same live offer the dialog shows, so the browser opens exactly what a phone's camera would.
  const answer = await page.evaluate(() =>
    (window as unknown as { doriface: { pairOffer(request: "state"): Promise<unknown> } }).doriface.pairOffer("state"),
  );
  const scanned = (answer as { offer?: { phoneLink?: string } }).offer?.phoneLink ?? "";
  expect(scanned.startsWith(`${PAIRING_WEB_ORIGIN}/pair#`)).toBe(true);
  expect(scanned.slice(scanned.indexOf("#"))).toBe(link.slice(link.indexOf("#")));
  const fingerprint = (await dialog.locator("figure p").innerText()).replace(/\s/g, "");

  const phoneUrl = new URL(scanned);
  phoneUrl.searchParams.set("traffic", "test");
  phoneProfile = mkdtempSync(join(tmpdir(), "dd-hosted-phone-"));
  phone = await electron.launch({ args: [BROWSER_APP, phoneUrl.toString(), `--user-data-dir=${phoneProfile}`], env });
  const browser = await phone.firstWindow();
  // A fresh browser on the hosted web app is a first visit: with telemetry on there (#3652) it asks the first-run
  // telemetry choice over the pair page, and a user answers it, as this browser does. The dialog loads in a chunk of its
  // own, so it can mount before or after the pair page: the handler answers it whenever it shows, through pairing.
  const consent = browser.getByRole("alertdialog", { name: "Diagnostics and usage analytics" });
  await browser.addLocatorHandler(consent, (choice) => choice.getByRole("button", { name: "Decline all" }).click(), {
    times: 1,
  });
  await expect(browser.getByRole("heading", { name: "Check the host's key" })).toBeVisible({ timeout: 120_000 });
  await expect(browser.locator("body")).toContainText(fingerprint.slice(0, 4));
  await browser.getByRole("button", { name: "They match", exact: true }).click();
  // The pair page answers within seconds either way; a refusal is reported as itself, not as a 120 s timeout (#3520).
  const paired = browser.getByText("Paired", { exact: true });
  await expect(paired.or(browser.getByRole("alert"))).toBeVisible({ timeout: 120_000 });
  expect(await browser.getByRole("alert").allInnerTexts()).toEqual([]);
  await expect(paired).toBeVisible();
  await expect(dialog.getByText(/^Paired with .+/)).toBeVisible({ timeout: 60_000 });

  await browser.getByRole("link", { name: "Open terminals" }).click();
  await pressNewTab(browser, { timeout: 120_000 });
  const terminal = browser.locator('[data-focused="true"] [data-terminal]');
  await expect(terminal).toContainText("$", { timeout: 120_000 });
  await terminal.click({ timeout: 15_000 }).catch(() => undefined);
  await browser.keyboard.type("echo hosted-relay-$((40+2))");
  await browser.keyboard.press("Enter");
  await expect(terminal).toContainText("hosted-relay-42", { timeout: 60_000 });
});
