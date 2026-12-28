// docs/getting-started.md, end to end through the hosted relay (#672): the desktop app starts this computer's host,
// Settings > Machines > From a terminal > Pair a device shows its QR code, and a fresh browser opens what that QR code
// encodes, the hosted web app's pair page, checks the key, shows six digits that are typed in the app, pairs and types into a
// terminal on this computer. One round loads the app's page anew right after Use this computer. Nothing is
// stood in: the host dials relay-doriface.omo.dev and the page is doriface.omo.dev, as for a user. The release smoke
// runs it against the downloaded AppImage, and the From zero workflow against a packed build.
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Locator,
  type Page,
} from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PAIRING_WEB_ORIGIN } from "../src/config/deep-link.ts";
import { type DrivenApp, launchApp } from "./app-driver.ts";
import { keepAppLog } from "./app-log.ts";
import { watchPairingFailure } from "./pairing-failure.ts";
import { scratchHcSession } from "./hc-session.ts";
import { appDir, pressNewTab } from "./launch.ts";

test.skip(
  process.env["DORIFACE_HOSTED_RELAY_SMOKE"] !== "1",
  "pairs through the production relay and the hosted web app: runs only with DORIFACE_HOSTED_RELAY_SMOKE=1",
);
test.setTimeout(300_000);

const BROWSER_APP = join(appDir, "e2e", "browser-window.cjs");

let hc: ReturnType<typeof scratchHcSession> | undefined;
let profile: string | undefined;
let app: DrivenApp | undefined;
let log: Promise<Error | undefined> | undefined;
let phone: ElectronApplication | undefined;
let phoneProfile: string | undefined;

test.afterEach(async () => {
  await phone?.close().catch(() => undefined);
  await app?.close().catch(() => undefined);
  const logError = await log;
  await hc?.dispose().catch(() => undefined);
  if (profile !== undefined) rmSync(profile, { recursive: true, force: true });
  if (phoneProfile !== undefined) rmSync(phoneProfile, { recursive: true, force: true });
  phone = app = log = hc = profile = phoneProfile = undefined;
  if (logError !== undefined) throw logError;
});

for (const [when, reload] of [
  ["", false],
  [", the app's page loaded anew at once", true],
] as const)
  test(`a fresh browser pairs with the desktop app through the hosted relay once its digits are typed${when}, and types into its terminal`, () =>
    pairs(reload));

async function pairs(reload: boolean): Promise<void> {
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
  app = await launchApp([`--user-data-dir=${profile}`], { env });
  // Keep the host relay lines in the failure artifact, including output during shutdown.
  let inviteClosedAt: number | undefined;
  log = keepAppLog(app.process(), test.info().outputPath("desktop-main.log"), () => {
    inviteClosedAt ??= Date.now();
  });
  const page = await app.firstWindow();
  const started = page.getByRole("button", { name: "Use this computer" });
  const workspace = page
    .getByRole("button", { name: "New tab" })
    .or(page.getByRole("button", { name: "New terminal" }))
    .first();
  await expect(started.or(workspace)).toBeVisible({ timeout: 120_000 });
  if (await started.isVisible()) await started.click();
  await expect(workspace).toBeVisible({ timeout: 120_000 });
  if (reload) {
    await page.reload();
    await expect(workspace).toBeVisible({ timeout: 120_000 });
  }

  await page.keyboard.press("ControlOrMeta+Comma");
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
  await watchPairingFailure(
    browser,
    () => inviteClosedAt,
    (body) => test.info().attach("pairing-crash", { body, contentType: "text/plain" }),
    () => completePairing(browser, dialog, fingerprint),
  );
}

/** Waits for the paired browser's workspace; one that stays away is reported with what the page showed (#3603). */
async function workspaceOpens(browser: Page): Promise<void> {
  const workspace = browser
    .getByRole("button", { name: "New tab" })
    .or(browser.getByRole("button", { name: "New terminal" }))
    .first();
  try {
    await expect(workspace).toBeVisible({ timeout: 120_000 });
  } catch (cause) {
    const { origin, pathname } = new URL(browser.url());
    const shown = await Promise.all(
      (["heading", "status", "alert", "dialog", "alertdialog"] as const).map(async (role) => [
        role,
        await browser.getByRole(role).allInnerTexts(),
      ]),
    );
    throw new Error(
      `The workspace did not open at ${origin}${pathname}: ${JSON.stringify(Object.fromEntries(shown))}`,
      {
        cause,
      },
    );
  }
}

async function completePairing(browser: Page, dialog: Locator, fingerprint: string): Promise<void> {
  // A fresh browser on the hosted web app is a first visit: with telemetry on there (#3652) it asks the first-run
  // telemetry choice over the pair page, and a user answers it, as this browser does. The dialog loads in a chunk of its
  // own, so it can mount before or after the pair page: the handler answers it whenever it shows, through pairing.
  const consent = browser.getByRole("alertdialog", { name: "Diagnostics and usage analytics" });
  await browser.addLocatorHandler(consent, (choice) => choice.getByRole("button", { name: "Decline all" }).click(), {
    times: 1,
  });
  const alert = browser.getByRole("alert");
  const checkKey = browser.getByRole("heading", { name: "Check the host's key" });
  const match = browser.getByRole("button", { name: "They match", exact: true });
  try {
    await expect(checkKey.or(alert).first()).toBeVisible({ timeout: 120_000 });
    expect(await alert.allInnerTexts()).toEqual([]);
    // Run actionability checks (including the consent handler) without accepting the key yet.
    await match.click({ trial: true });
    await expect(consent).toBeHidden();
    await expect(browser.locator("main figure p")).toHaveText(fingerprint);
    await match.click();
  } catch (cause) {
    // The pairing secret lives in the URL fragment.
    const { origin, pathname } = new URL(browser.url());
    const headings = await browser.getByRole("heading").allInnerTexts();
    const alerts = await alert.allInnerTexts();
    throw new Error(`Host key check failed at ${origin}${pathname}: ${JSON.stringify({ headings, alerts })}`, {
      cause,
    });
  }
  // The first device of this computer is asked about as every other: it shows six digits, and they are typed in the app.
  const paired = browser.getByText("Paired", { exact: true });
  const digits = browser.locator("[data-waiting-digits]");
  await expect(digits.or(paired).or(alert).first()).toBeVisible({ timeout: 120_000 });
  expect(await alert.allInnerTexts()).toEqual([]);
  await expect(paired).toHaveCount(0);
  await expect(digits).toHaveText(/^\d{3} \d{3}$/);
  await dialog
    .getByRole("textbox", { name: "Six digits shown on your new device" })
    .fill(await digits.innerText(), { timeout: 60_000 });
  await dialog.getByRole("button", { name: "Let it in" }).click();
  // The pair page answers within seconds either way; a refusal is reported as itself, not as a 120 s timeout (#3520).
  await expect(paired.or(alert)).toBeVisible({ timeout: 120_000 });
  expect(await alert.allInnerTexts()).toEqual([]);
  await expect(paired).toBeVisible();
  await expect(dialog.getByText(/^Paired with .+/)).toBeVisible({ timeout: 60_000 });

  await browser.getByRole("link", { name: "Open terminals" }).click();
  await workspaceOpens(browser);
  await pressNewTab(browser, { timeout: 120_000 });
  const terminal = browser.locator('[data-focused="true"] [data-terminal]');
  await expect(terminal).toContainText("$", { timeout: 120_000 });
  await terminal.click({ timeout: 15_000 }).catch(() => undefined);
  await browser.keyboard.type("echo hosted-relay-$((40+2))");
  await browser.keyboard.press("Enter");
  await expect(terminal).toContainText("hosted-relay-42", { timeout: 60_000 });
}
