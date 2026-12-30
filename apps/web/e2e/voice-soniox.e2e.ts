// A Soniox take in a terminal goes on until the person ends it (#5291). When something else ends it, the words heard
// until then wait in the strip and nothing reaches the terminal.
import { devices, type Page } from "@playwright/test";
import { agentRow, endAgent, startIdleShell } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { seedLayout } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";
import { openSettingsSection } from "./settings-sections.ts";
import { openTabSwitch } from "./phone-key-bar.ts";
import { saveSonioxKey, type SonioxStub, stubSoniox } from "./soniox-stub.ts";

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const NAME = "soniox-take";
const WORDS = "echo kept-$((6*7)) 안녕하세요";
const strip = (page: Page) => page.locator("[data-voice-strip]");
const mic = (page: Page) => page.getByRole("button", { name: `Dictate into ${NAME}` });
const transcript = (page: Page) => page.getByRole("textbox", { name: `Transcript for ${NAME}` });

let address = "";
test.beforeEach(() => {
  address = startIdleShell("host", NAME);
});
test.afterEach(() => {
  endAgent("host", address);
});

/** Soniox chosen in Settings, then a take into the shell with its words on the strip; `later` is what the next ones hear. */
async function take(page: Page, ...later: readonly string[]): Promise<SonioxStub> {
  const soniox = await stubSoniox(page, [WORDS, ...later]);
  await page.goto("/settings");
  await openSettingsSection(page, "Voice input");
  await saveSonioxKey(page, "sk-e2e-not-a-real-soniox-key");
  await page.goto("/");
  await agentRow(page, NAME, false).click();
  await expect(page.locator(`[data-terminal="${address}"]`)).toContainText("$", {
    timeout: 15_000,
  });
  await mic(page).click();
  await expect(strip(page)).toContainText(WORDS);
  await expect(strip(page)).toHaveAttribute("data-voice-strip", "listening");
  return soniox;
}

async function expectWaiting(page: Page, why: string): Promise<void> {
  await expect(transcript(page)).toHaveValue(WORDS);
  await expect(strip(page).getByRole("alert")).toContainText(why);
  expect(hcOn("host", ["read", address])).not.toContain("echo kept");
}

test("a line that drops during a take leaves the words in the strip with the reason, and types nothing", async ({
  page,
}) => {
  const soniox = await take(page);
  await soniox.drop();
  await expectWaiting(page, "The speech service didn't answer");

  // The words are the person's again: typed at the cursor, unsent, once they say so.
  await page.getByRole("button", { name: `Type into ${NAME}` }).click();
  await expect.poll(() => hcOn("host", ["read", address])).toContain("$ echo kept-$((6*7))");
  expect(hcOn("host", ["read", address])).not.toContain("kept-42");
});

test("a page that goes out of view ends the take: the words wait in the strip, and nothing is typed", async ({
  page,
}) => {
  await take(page);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expectWaiting(page, "Dictation stopped when Doriterm went out of view");
});

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 14"];
const DICTATE = "Control+Alt+Shift+D";
const read = (terminal: string) => hcOn("host", ["read", terminal]);

/** The words that waited stay on the strip while the new take listens for `more`. */
async function expectAdding(page: Page, more: string): Promise<void> {
  await expect(strip(page)).toHaveAttribute("data-voice-strip", "listening");
  await expect(page.locator("[data-voice-before]")).toHaveText("echo kept-$((6*7))");
  await expect(strip(page)).toContainText(more);
}

for (const { on, use } of [
  { on: "a computer", use: {} },
  { on: "a phone", use: phone },
])
  test.describe(`the mic again on ${on} (#5291)`, () => {
    test.use(use);

    test("adds to the words that wait, as edited, and Done types the whole once, unsent", async ({ page }) => {
      const soniox = await take(page, "and-more");
      await soniox.drop();
      await transcript(page).fill("echo kept-$((6*7))");
      await mic(page).click();
      await expectAdding(page, "and-more");
      expect(read(address)).not.toContain("echo kept");

      await page.getByRole("button", { name: "Done", exact: true }).click();
      await expect(strip(page)).toHaveCount(0);
      await expect.poll(() => read(address)).toContain("$ echo kept-$((6*7)) and-more");
      expect(read(address)).not.toContain("kept-42");
    });

    test("keeps everything when the new take fails or hears nothing, and Discard alone clears it", async ({ page }) => {
      const soniox = await take(page, "and-more", "");
      await soniox.drop();
      await transcript(page).fill("echo kept-$((6*7))");
      await mic(page).click();
      await expectAdding(page, "and-more");
      await soniox.drop();
      await expect(transcript(page)).toHaveValue("echo kept-$((6*7)) and-more");

      await mic(page).click();
      await expect(strip(page)).toContainText("Speak now to go on");
      await page.getByRole("button", { name: "Done", exact: true }).click();
      await expect(strip(page).getByRole("alert")).toContainText("Didn't catch anything");
      await expect(transcript(page)).toHaveValue("echo kept-$((6*7)) and-more");

      await page.getByRole("button", { name: "Discard" }).click();
      await expect(strip(page)).toHaveCount(0);
      expect(read(address)).not.toContain("echo kept");
    });

    test("never takes the words that wait to another terminal", async ({ page }) => {
      const other = startIdleShell("host", "soniox-away");
      try {
        seedLayout(
          [address, other].map((terminal, index) => ({ id: `tb-${index}`, root: [{ pane: `p${index}`, terminal }] })),
        );
        const soniox = await take(page, "and-more");
        await soniox.drop();
        await expectWaiting(page, "The speech service didn't answer");
        if (on === "a phone") {
          await openTabSwitch(page);
          await page
            .getByRole("dialog", { name: "Switch" })
            .getByRole("button", { name: /^(?!Close )/ })
            .filter({ hasText: "soniox-away" })
            .click();
        } else await agentRow(page, "soniox-away", false).click();
        await expect(page.locator(`[data-terminal="${other}"]`)).toContainText("$", { timeout: 15_000 });
        await expect(strip(page)).toHaveCount(0);

        await page.getByRole("button", { name: "Dictate into soniox-away" }).click();
        await expect(strip(page)).toContainText("and-more");
        await expect(page.locator("[data-voice-before]")).toHaveCount(0);
        await page.getByRole("button", { name: "Done", exact: true }).click();
        await expect.poll(() => read(other)).toContain("$ and-more");
        for (const terminal of [address, other]) expect(read(terminal)).not.toContain("echo kept");
      } finally {
        endAgent("host", other);
      }
    });
  });

test("the bound Dictate key adds too, from inside the waiting words, and Ctrl+Enter sends the whole (#5291)", async ({
  page,
}) => {
  await page.goto("/settings");
  await page.getByRole("button", { name: "Keybindings" }).first().click();
  await page.getByRole("button", { name: "Record a shortcut for Dictate", exact: true }).click();
  await page.keyboard.press(DICTATE);
  const soniox = await take(page, "and-more");
  await soniox.drop();
  await transcript(page).fill("echo kept-$((6*7))");
  await page.keyboard.press(DICTATE);
  await expectAdding(page, "and-more");
  await page.keyboard.press("Control+Enter");
  await expect(strip(page)).toHaveCount(0);
  await expect.poll(() => read(address)).toContain("kept-42 and-more");
});
