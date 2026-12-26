import type { Browser, Locator, Page } from "@playwright/test";
import { E2E_HOST_PORT, E2E_TOKEN } from "./config.ts";
import { coreSize, gridSize } from "./core-size.ts";
import { startIdleShell } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { seedSpaces } from "./layout-doc.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { fakeSoftKeyboard } from "./phone-key-bar.ts";

// One terminal on a phone and on a desktop, used in turn: the program draws for the device in use, and the other one draws
// at that size too (#2976).
test.use({ serviceWorkers: "block" });
endOwnTerminals();

const SETTINGS = JSON.stringify({
  mode: "loopback",
  relayUrl: "wss://relay-doriface.omo.dev",
  directUrl: "",
  hostId: "",
  loopbackUrl: `ws://127.0.0.1:${E2E_HOST_PORT}/v1/hc`,
  token: E2E_TOKEN,
});

async function withPhone(browser: Browser, run: (phone: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext({
    serviceWorkers: "block",
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  try {
    await context.addInitScript((value) => localStorage.setItem("doriface.connection", value), SETTINGS);
    const phone = await context.newPage();
    await fakeSoftKeyboard(phone);
    await run(phone);
  } finally {
    await context.close();
  }
}

function sharedShell(name: string): string {
  const address = startIdleShell("host", name);
  seedSpaces([{ id: `spc-${name}`, name, folder: "", tabs: [{ id: `tb-${name}`, name: "", terminal: address }] }]);
  return address;
}

async function openOn(phone: Page, name: string, address: string): Promise<Locator> {
  await phone.goto("/");
  await phone
    .getByRole("button", { name: new RegExp(name) })
    .first()
    .click();
  const terminal = phone.locator(`[data-terminal="${address}"]:visible`);
  await expect(terminal).toContainText("$", { timeout: 20_000 });
  return terminal;
}

const rowsWith = (terminal: Locator, text: string): Promise<number> =>
  terminal.evaluate(
    (element, wanted) =>
      [...element.querySelectorAll(".term-row")].filter((row) => (row.textContent ?? "").includes(wanted)).length,
    text,
  );

/** A row as wide as the pty, drawn in place five times as a program's footer is: a narrower grid keeps pieces of it. */
const REDRAW =
  "w=$(stty size | cut -d' ' -f2); bar=$(printf '%*s' $((w-12)) '' | tr ' ' '='); " +
  "for i in 1 2 3 4 5; do printf '\\r\\033[2Kstatus-%s %s\\n\\033[1A' $i \"$bar\"; done; echo; echo drawn-$((40+2))";

test("a phone that was typed on draws at the desktop's size once the desktop is typed on, and takes the size back when it is typed on again (#2976)", async ({
  page,
  browser,
}) => {
  const address = sharedShell("handoff");
  await withPhone(browser, async (phone) => {
    const onPhone = await openOn(phone, "handoff", address);
    await phone.getByRole("button", { name: "Show keyboard", exact: true }).click();
    await phone.keyboard.type("echo from-the-phone");
    await phone.keyboard.press("Enter");
    await expect(onPhone).toContainText("from-the-phone");
    const phoneSize = await gridSize(onPhone);
    await expect.poll(() => coreSize(address)).toBe(phoneSize);

    await page.goto("/");
    const onDesk = page.locator(`[data-terminal="${address}"]`);
    await expect(onDesk).toBeVisible({ timeout: 20_000 });
    await onDesk.getByRole("textbox").focus();
    await page.keyboard.type(REDRAW);
    await page.keyboard.press("Enter");
    await expect(onPhone).toContainText("drawn-42", { timeout: 15_000 });
    const deskSize = await gridSize(onDesk);
    expect(coreSize(address)).toBe(deskSize);
    expect([await rowsWith(onPhone, "status-5"), await rowsWith(onPhone, "status-1")]).toEqual([1, 0]);
    expect(await gridSize(onPhone)).toBe(deskSize);

    await phone.keyboard.type("echo back-on-the-phone");
    await phone.keyboard.press("Enter");
    await expect.poll(() => coreSize(address)).toBe(phoneSize);
    await expect.poll(() => gridSize(onPhone)).toBe(phoneSize);
  });
});
