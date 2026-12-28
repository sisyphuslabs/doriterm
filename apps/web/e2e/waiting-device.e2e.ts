// A device that waits for its owner: the owner types the digits the device shows, and nothing on this side shows them.
// The host takes the digits out of the answer as it reads it, so mesh-reader.test.ts checks what the app writes.
import { type JsonValue, MESH_APPROVAL_DOC, MESH_STATUS_DOC, SOLO_JOINS_DOC } from "@doriface/protocol";
import type { Page } from "@playwright/test";
import { getCoreDoc, setCoreDoc } from "./core-doc.ts";
import { expect, test } from "./fixtures.ts";
import { resetMeshDocs } from "./mesh-reset.ts";
import { fakeSoftKeyboard, showKeyboard } from "./phone-key-bar.ts";

const NONCE = "ZGV2aWNlLXdhaXRz";

/** One request without a code waits; `other` is what differs from a phone's. */
function waits(other: Readonly<Record<string, JsonValue>> = {}): void {
  setCoreDoc(SOLO_JOINS_DOC, {
    v: 1,
    self: "zwtofodlvf3djbujxpfsxjeixa",
    pending: [
      {
        nonce: NONCE,
        name: "Chrome on iOS",
        hostId: "ll24ek6y4pustmq275zjb7odpa",
        fingerprint: "0723 2115 F960 F2B0 9FDE 12AD B736 B333 02A1 51EB",
        expiresAt: new Date(Date.now() + 8 * 60_000).toISOString(),
        kind: "device",
        via: "relay",
        joinerConfirmed: true,
        ...other,
      },
    ],
  });
}
test.beforeEach(() => {
  setCoreDoc(MESH_STATUS_DOC, null);
  setCoreDoc(MESH_APPROVAL_DOC, {});
  waits();
});
test.afterEach(() => {
  setCoreDoc(SOLO_JOINS_DOC, null);
  resetMeshDocs({ open: false });
});

const cardOf = (page: Page) => page.locator(`[data-join-request="${NONCE}"]`);
/** What the host makes of the app's answer: it drops an ended request from its document at once. */
function hostAnswers(value: Record<string, string | number | boolean>, over: boolean): void {
  if (over) setCoreDoc(SOLO_JOINS_DOC, null);
  setCoreDoc(MESH_APPROVAL_DOC, value);
}

test("the card asks for six digits, lets the device in once they are typed, and counts wrong tries", async ({
  page,
}) => {
  await page.goto("/");
  const card = cardOf(page);
  await expect(card).toContainText("Chrome on iOS", { timeout: 30_000 });
  await expect(card).toContainText("every terminal and file on");
  await expect(card.getByLabel("Join code")).toHaveCount(0);
  const field = card.getByRole("textbox", { name: "Six digits shown on your new device" });
  const letIn = card.getByRole("button", { name: "Let it in" });
  await expect(letIn).toBeDisabled();
  await field.fill("482913");
  await letIn.click();
  await expect.poll(() => getCoreDoc(MESH_APPROVAL_DOC), { timeout: 20_000 }).toMatchObject({ approve: NONCE });
  hostAnswers({ approve: NONCE, error: "the code does not match, 2 tries left", triesLeft: 2 }, false);
  await expect(card.getByRole("alert")).toContainText("2 tries left", { timeout: 20_000 });
  await expect(field).toHaveValue("");
  await field.fill("111 111");
  await field.press("Enter");
  await expect.poll(() => getCoreDoc(MESH_APPROVAL_DOC), { timeout: 20_000 }).toMatchObject({ approve: NONCE });
  hostAnswers({ approve: NONCE, error: "the code does not match", triesLeft: 0 }, true);
  await expect(card.getByRole("status")).toContainText("The request has ended", { timeout: 20_000 });
  await expect(field).toHaveCount(0);
});

test("saying no stays readable after the host dropped the request, and says what to do next", async ({ page }) => {
  await page.goto("/");
  const card = cardOf(page);
  await card.getByRole("button", { name: "Say no" }).click({ timeout: 30_000 });
  await expect.poll(() => getCoreDoc(MESH_APPROVAL_DOC), { timeout: 20_000 }).toMatchObject({ deny: NONCE });
  hostAnswers({ deny: NONCE, decided: true }, true);
  await expect(card.getByRole("status")).toContainText("It was not let in. Open a new invite", { timeout: 20_000 });
});

for (const { kind, title, label, gives, after } of [
  {
    kind: "machine",
    title: "A machine wants to join your mesh",
    label: "Six digits shown on your new machine",
    gives: "every machine in this mesh",
    after: "Waiting for",
  },
  {
    kind: "client",
    title: "A browser wants to join your mesh",
    label: "Six digits shown on your new browser",
    gives: "every terminal and file on every machine in this mesh",
    after: "Waiting for",
  },
  {
    kind: "agent",
    title: "An assistant wants to connect",
    label: "Six digits shown by your assistant",
    gives: "run commands and write files on",
    after: "It was let in",
  },
])
  test(`a request of kind ${kind} without a code asks for the same six digits, and takes the form away once they are taken`, async ({
    page,
  }) => {
    waits({ kind, name: "runner", joinerConfirmed: kind === "agent" });
    await page.goto("/");
    const card = cardOf(page);
    await expect(card.getByRole("heading")).toHaveText(title, { timeout: 30_000 });
    await expect(card).toContainText(gives);
    const field = card.getByRole("textbox", { name: label });
    await field.fill("482913");
    await card.getByRole("button", { name: "Let it in" }).click();
    await expect.poll(() => getCoreDoc(MESH_APPROVAL_DOC), { timeout: 20_000 }).toMatchObject({ approve: NONCE });
    hostAnswers({ approve: NONCE, decided: true }, false);
    await expect(card).toContainText(after, { timeout: 20_000 });
    await expect(field).toHaveCount(0);
  });

test("the dialog that shows the app's invite takes the digits of the device that used it, then names the device", async ({
  page,
}) => {
  await page.addInitScript(() => {
    let owner = "waits";
    const offer = {
      code: "JYQZVBSS",
      link: "doriface://pair#h=4belvqxk2mja7ntd3r5c6wyezu&k=Q2pX0n&s=ab&r=wss%3A%2F%2Frelay.doriterm.com",
      opens: "desktop",
      hostId: "4belvqxk2mja7ntd3r5c6wyezu",
      fingerprint: "3FA9 4C0E 7B21 D855",
      expiresAt: Date.now() + 120_000,
      slot: "registered",
      codeUsable: true,
    };
    const device = { name: "Chrome on iOS", id: "07232115", pairedAt: new Date().toISOString() };
    const pairOffer = async (request: string) => {
      if (request === "open") return { state: "pending", offer };
      return owner === "waits" ? { state: "approval" } : { state: "paired", device };
    };
    Object.assign(window, { letIn: () => (owner = "typed"), doriface: { pairOffer } });
  });
  await page.goto("/settings#device");
  await page.getByRole("button", { name: "Pair a device", exact: true }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "Pair a device" });
  const field = dialog.getByRole("textbox", { name: "Six digits shown on your new device" });
  await field.fill("482913");
  await dialog.getByRole("button", { name: "Let it in" }).click();
  await expect.poll(() => getCoreDoc(MESH_APPROVAL_DOC), { timeout: 20_000 }).toMatchObject({ approve: NONCE });
  hostAnswers({ approve: NONCE, decided: true }, true);
  await page.evaluate("window.letIn()");
  await expect(dialog.getByText(/^Paired with Chrome on iOS/)).toBeVisible({ timeout: 10_000 });
});

test("Settings, Machines asks the same question", async ({ page }) => {
  await page.goto("/settings#machines");
  const waiting = page.locator('[data-mesh-group="pending"]');
  await expect(waiting).toContainText("Chrome on iOS", { timeout: 30_000 });
  await waiting.getByRole("textbox", { name: "Six digits shown on your new device" }).fill("482-913");
  await waiting.getByRole("button", { name: "Let it in" }).click();
  await expect.poll(() => getCoreDoc(MESH_APPROVAL_DOC), { timeout: 20_000 }).toMatchObject({ approve: NONCE });
});

test.describe("on a phone", () => {
  // Playwright's Firefox has no phone mode: resizing even an empty page never ends there.
  test.use({
    hasTouch: true,
    isMobile: async ({ browserName }, use) => use(browserName !== "firefox"),
    serviceWorkers: "block",
  });
  for (const [width, height, keyboard] of [
    [390, 844, 336],
    [320, 568, 260],
  ] as const)
    test(`the field and both answers stay above the keyboard at ${width} px, each tall enough for a finger`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await fakeSoftKeyboard(page);
      await page.goto("/");
      const card = cardOf(page);
      const field = card.getByRole("textbox");
      const targets = [
        field,
        card.getByRole("button", { name: "Let it in" }),
        card.getByRole("button", { name: "Say no" }),
      ];
      await field.tap({ timeout: 30_000 });
      const heights = await Promise.all(targets.map(async (target) => (await target.boundingBox())?.height));
      for (const each of heights) expect(each).toBeGreaterThanOrEqual(44);
      await showKeyboard(page, keyboard);
      await expect(async () => {
        const boxes = await Promise.all(targets.map((target) => target.boundingBox()));
        for (const box of boxes) {
          expect(box?.y).toBeGreaterThanOrEqual(0);
          expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(height - keyboard);
        }
      }).toPass({ timeout: 5_000 });
      await expect(field).toBeFocused();
    });
});
