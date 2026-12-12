// The macOS app with a language this Mac recognizes only on Apple's servers (Korean without its Dictation download):
// Settings says so before any dictation, the first dictation asks with three answers, and nothing reaches Apple's
// servers without the yes. The desktop bridge is faked; speech.mm itself is checked on a real Mac.
import type { Page } from "@playwright/test";
import { agentRow, endAgent, startIdleShell } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { stubMacDictation } from "./mac-dictation-stub.ts";

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const KOREAN = JSON.stringify({ language: "ko-KR", engine: "ask" });
const NAME = "dictate-mac";

const korean = (page: Page) => page.addInitScript((value) => localStorage.setItem("doriface.voice", value), KOREAN);

const openVoiceSection = async (page: Page): Promise<void> => {
  await page.goto("/settings");
  await page
    .getByRole("tab", { name: "Voice input" })
    .or(page.getByRole("button", { name: "Voice input" }))
    .first()
    .click();
  await expect(page.getByRole("heading", { name: "Voice input", level: 2 })).toBeVisible();
};

const dictate = async (page: Page) => {
  await page.getByRole("button", { name: `Dictate into ${NAME}` }).click();
  return page.locator("[data-voice-strip]");
};

test("Settings says the audio never leaves the Mac only while macOS has the language on this Mac", async ({ page }) => {
  await korean(page);
  const mac = await stubMacDictation(page, "server");
  await openVoiceSection(page);
  const note = page.locator("[data-voice-on-mac]");
  await expect(note).toHaveAttribute("data-voice-on-mac", "server");
  await expect(note).toContainText("Apple's servers");
  await expect(note).toContainText("System Settings > Keyboard > Dictation");
  await expect(note).not.toContainText("never leaves");

  // Back from System Settings with the download done: the note follows without a reload.
  await mac.setReach("device");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(note).toHaveAttribute("data-voice-on-mac", "device");
  await expect(note).toContainText("the audio never leaves it");
});

test.describe("the first dictation in a language only Apple's servers recognize here", () => {
  let address = "";
  test.beforeEach(() => {
    address = startIdleShell("host", NAME);
  });
  test.afterEach(() => endAgent("host", address));

  const open = async (page: Page) => {
    await page.goto("/");
    await agentRow(page, NAME, false).click();
    await expect(page.locator(`[data-focused="true"] [data-terminal="${address}"]`)).toContainText("$", {
      timeout: 15_000,
    });
  };

  test("Cancel sends nothing and asks again; Use Apple's servers starts there and is kept", async ({ page }) => {
    await korean(page);
    const mac = await stubMacDictation(page, "server");
    await open(page);

    const strip = await dictate(page);
    await expect(strip).toHaveAttribute("data-voice-strip", "server-consent");
    await expect(strip.getByRole("button", { name: "Use Apple's servers" })).toBeVisible();
    await expect(strip.getByRole("button", { name: "Choose Soniox" })).toBeVisible();
    await expect(strip).toContainText("System Settings > Keyboard > Dictation");
    await strip.getByRole("button", { name: "Cancel" }).click();
    await expect(strip).toHaveCount(0);
    expect(await mac.starts()).toEqual([]);

    await dictate(page);
    await expect(strip).toHaveAttribute("data-voice-strip", "server-consent");
    await strip.getByRole("button", { name: "Use Apple's servers" }).click();
    await expect(strip).toHaveAttribute("data-voice-strip", "listening");
    expect(await mac.starts()).toEqual([{ lang: "ko-KR", server: true }]);

    // macOS's own error is shown with its code, never swallowed.
    await mac.send({ kind: "error", code: "service", detail: "kAFAssistantErrorDomain 1101" });
    await mac.send({ kind: "end" });
    await expect(strip).toHaveAttribute("data-voice-strip", "error");
    await expect(strip).toContainText("kAFAssistantErrorDomain 1101");
    await strip.getByRole("button", { name: "Close" }).click();

    await dictate(page);
    await expect(strip).toHaveAttribute("data-voice-strip", "listening");
    expect(await mac.starts()).toEqual([
      { lang: "ko-KR", server: true },
      { lang: "ko-KR", server: true },
    ]);
  });

  test("Choose Soniox switches the engine and starts nothing on Apple's servers", async ({ page }) => {
    await korean(page);
    const mac = await stubMacDictation(page, "server");
    await open(page);
    const strip = await dictate(page);
    await strip.getByRole("button", { name: "Choose Soniox" }).click();
    await expect.poll(() => page.evaluate(() => localStorage.getItem("doriface.voice"))).toContain('"soniox"');
    // Soniox takes over at once; with no key in this test's vault it says so instead of doing nothing.
    await expect(strip).toHaveAttribute("data-voice-strip", /listening|error/);
    expect(await mac.starts()).toEqual([]);
  });
});
