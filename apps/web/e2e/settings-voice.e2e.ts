// Settings > Voice input as mockup P6 draws it (#3186): the speech engine as one segment, a note on where the audio
// goes, the Soniox rows backed by the mesh vault (the key never shown), the languages, and a Test dictation that shows
// what it heard. Where the page cannot listen at all it says so instead of showing options that do nothing (#391).
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { openSettingsSection } from "./settings-sections.ts";
import { saveSonioxKey, stubSoniox } from "./soniox-stub.ts";
import { removeSpeech, stubSpeech } from "./speech-stub.ts";

const SECRET = "sk-e2e-not-a-real-soniox-key";

const openVoice = async (page: Page): Promise<void> => {
  await page.goto("/settings");
  await openSettingsSection(page, "Voice input");
  await expect(engine(page)).toBeVisible();
};
/** A reload opens Settings afresh: on a phone at its list of sections, wide at its first section. */
const reload = async (page: Page): Promise<void> => {
  await page.reload();
  await openSettingsSection(page, "Voice input");
};
const engine = (page: Page) => page.getByRole("group", { name: "Speech engine" });
const segment = (page: Page, name: string) => engine(page).getByRole("button", { name, exact: true });
const note = (page: Page) => page.locator("[data-engine-note]");
const row = (page: Page, name: string) => page.getByRole("button", { name: new RegExp(`^${name}`) });
const caption = (page: Page, name: string) => page.getByRole("heading", { name, exact: true });
const testButton = (page: Page) => page.getByRole("button", { name: "Test dictation" });
const heard = (page: Page) => page.locator("[data-test-transcript]");
const box = async (locator: Locator) => {
  const found = await locator.boundingBox();
  if (found === null) throw new Error("not on screen");
  return found;
};

const right = (found: { readonly x: number; readonly width: number }): number => found.x + found.width;

const saveKey = (page: Page): Promise<void> => saveSonioxKey(page, SECRET);

test("finishing a save leaves a reopened Soniox sheet editable with the saved model and a blank key", async ({
  page,
}) => {
  await stubSoniox(page, "unused");
  await openVoice(page);
  await segment(page, "Soniox").click();
  await row(page, "API key").click();
  const sheet = page.getByRole("dialog", { name: "Soniox API key" });
  const key = sheet.getByLabel("API key", { exact: true });
  const model = sheet.getByLabel("Model", { exact: true });
  await key.fill(SECRET);
  await model.fill("saved-model");

  // Hold the next vault round so both visits overlap the same write.
  await page.evaluate(() => {
    const scope: unknown = Reflect.get(window, "__dorifaceVaultScope");
    if (typeof scope !== "function") throw new Error("Missing test vault");
    const held = Promise.withResolvers<void>();
    window.addEventListener("release-write", () => held.resolve(), { once: true });
    Reflect.set(window, "__dorifaceVaultScope", async () => {
      Reflect.set(window, "__dorifaceVaultScope", scope);
      await held.promise;
      return scope();
    });
  });
  await sheet.getByRole("button", { name: "Save to mesh vault" }).click();
  await expect(key).toBeDisabled();
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toHaveCount(0);
  await row(page, "API key").click();
  await expect(key).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new Event("release-write")));

  await expect(model).toHaveValue("saved-model");
  await expect(key).toBeEnabled();
  await expect(key).toHaveValue("");
});

test("the key sheet asks to revoke the previous key once there is one to replace", async ({ page }) => {
  await stubSoniox(page, "unused");
  await openVoice(page);
  await segment(page, "Soniox").click();
  await row(page, "API key").click();
  const sheet = page.getByRole("dialog", { name: "Soniox API key" });
  const hint = sheet.getByText("Be sure to revoke the previous key with your provider.");
  await expect(sheet.getByLabel("API key", { exact: true })).toBeVisible();
  await expect(hint).toHaveCount(0);
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toHaveCount(0);
  await saveKey(page);
  await row(page, "API key").click();
  await expect(hint).toBeVisible();
});

for (const width of [390, 820] as const) {
  test.describe(`${width}`, () => {
    test.use({
      viewport: { width, height: width === 390 ? 844 : 1180 },
      hasTouch: width === 390,
      isMobile: width === 390,
      deviceScaleFactor: width === 390 ? 3 : 1,
    });

    test("the engine is one segment, On device | Browser | Soniox, and the pick survives a reload", async ({
      page,
    }) => {
      await openVoice(page);
      await expect(engine(page).getByRole("button")).toHaveText(["On device", "Browser", "Soniox"]);
      // Nothing chosen yet means the browser's service, asked about on the first dictation.
      await expect(segment(page, "Browser")).toHaveAttribute("aria-pressed", "true");
      await expect(note(page)).toContainText("asks before any audio goes to the browser's speech service");
      await segment(page, "On device").click();
      await expect(note(page)).toContainText("the audio never leaves this device");
      await reload(page);
      await expect(segment(page, "On device")).toHaveAttribute("aria-pressed", "true");
      await segment(page, "Browser").click();
      await expect(note(page)).toContainText("sends the audio to its speech service");
      await segment(page, "Soniox").click();
      await expect(note(page)).toHaveText(
        "Soniox turns speech into text in real time. Audio goes from this device straight to Soniox. These settings live in your mesh vault, encrypted end to end.",
      );
      await reload(page);
      await expect(segment(page, "Soniox")).toHaveAttribute("aria-pressed", "true");
    });

    test("the Soniox key goes into the mesh vault, comes back after a reload, and is never shown", async ({ page }) => {
      await stubSoniox(page, "unused");
      await openVoice(page);
      await saveKey(page);
      await expect(row(page, "API key").getByText("E2E", { exact: true })).toBeVisible();
      await expect(row(page, "Model")).toContainText("stt-rt-v6");
      await expect(row(page, "Base URL")).toContainText("https://api.soniox.com");
      await expect(row(page, "Vault entry")).toContainText(/mesh:\/\/soniox · rev \d+/);
      await reload(page);
      await expect(row(page, "API key")).toContainText("In the mesh vault · 1 device can open it");
      expect(await page.locator("body").innerText()).not.toContain(SECRET);
      await row(page, "Model").click();
      await expect(page.getByLabel("API key", { exact: true })).toHaveValue("");
    });

    test("the page reads top to bottom as the mockup: engine, note, Soniox rows, languages, Test dictation", async ({
      page,
    }) => {
      await stubSoniox(page, "unused");
      await openVoice(page);
      await saveKey(page);
      const order = [
        caption(page, "Speech engine"),
        engine(page),
        note(page),
        caption(page, "Soniox"),
        row(page, "API key"),
        row(page, "Model"),
        row(page, "Base URL"),
        row(page, "Vault entry"),
        caption(page, "Language"),
        row(page, "Languages"),
        testButton(page),
      ];
      const tops = await Promise.all(order.map(async (item) => (await box(item)).y));
      expect(tops).toEqual(tops.toSorted((a, b) => a - b));
      // The segment, the rows' card and the button share one full width.
      const [segmentBox, rowBox, buttonBox] = await Promise.all([
        box(engine(page)),
        box(row(page, "Languages")),
        box(testButton(page)),
      ]);
      expect(Math.abs(right(rowBox) - right(segmentBox))).toBeLessThan(2);
      expect(Math.abs(right(buttonBox) - right(segmentBox))).toBeLessThan(2);
      expect(Math.abs(buttonBox.width - segmentBox.width)).toBeLessThan(2);
      await expect(page.locator("[data-voice-intro]")).toHaveCount(0);
    });

    test("Test dictation runs the browser engine and shows what it heard", async ({ page }) => {
      const speech = await stubSpeech(page);
      await openVoice(page);
      await testButton(page).click();
      // Nothing chosen yet: the first dictation asks before the browser's service hears anything.
      await page.getByRole("button", { name: "Allow" }).click();
      await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
      await speech.say(["testing one two", true]);
      await speech.end();
      await expect(heard(page)).toHaveText("testing one two");
      await expect(testButton(page)).toBeVisible();
      await expect(segment(page, "Browser")).toHaveAttribute("aria-pressed", "true");
    });
  });
}

test("the languages are picked in order, Soniox hears every one, and the Test dictation shows its words", async ({
  page,
}) => {
  const soniox = await stubSoniox(page, "안녕하세요 hello");
  await openVoice(page);
  await saveKey(page);
  await row(page, "Languages").click();
  await page.getByRole("button", { name: "Korean (South Korea)", exact: true }).click();
  await page.getByRole("button", { name: "English (United States)", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(row(page, "Languages")).toContainText("Korean, English");
  await reload(page);
  await expect(row(page, "Languages")).toContainText("Korean, English");
  await testButton(page).click();
  // Soniox keeps listening through the pause its endpoint marks: the words show, and Stop ends the take.
  await expect(page.getByText("안녕하세요 hello")).toBeVisible();
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(heard(page)).toHaveText("안녕하세요 hello");
  const [call] = await soniox.calls();
  expect(call?.protocols).toEqual(["soniox-api-key", SECRET]);
  expect(call?.start).toMatchObject({ model: "stt-rt-v6", language_hints: ["ko", "en"] });
  expect(call?.start).not.toHaveProperty("enable_endpoint_detection");
});

test("where the browser has no speech recognition, the page says so while leaving Soniox selectable", async ({
  page,
}) => {
  await removeSpeech(page);
  await openVoice(page);
  const notice = page.getByRole("status").filter({ hasText: "Dictation isn't available here" });
  await expect(notice).toContainText("This browser has no speech recognition");
  await expect(segment(page, "Soniox")).toBeVisible();
  await expect(row(page, "Languages")).toHaveCount(0);
  await expect(testButton(page)).toHaveCount(0);
});

test("in the desktop app, the page says the app cannot dictate while leaving Soniox selectable", async ({ page }) => {
  await page.addInitScript(() => {
    Reflect.set(window, "doriface", { version: "0.1.0", platform: "darwin" });
  });
  await openVoice(page);
  const notice = page.getByRole("status").filter({ hasText: "Dictation isn't available here" });
  await expect(notice).toContainText("The desktop app can't dictate yet");
  await expect(notice).toContainText("use Doriterm in Chrome or Safari");
  await expect(segment(page, "Soniox")).toBeVisible();
  await expect(row(page, "Languages")).toHaveCount(0);
});

// Q saw the Base URL cut to "htt" in a desktop window (P0, 2026-12-01): the row shows the whole address, wrapping if it
// must, at the dialog's narrowest and at a desktop width.
for (const width of [768, 1440] as const) {
  test(`at ${width} the Soniox rows show the whole Base URL and model, nothing clipped`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await stubSoniox(page, "unused");
    await openVoice(page);
    await saveKey(page);
    const clipped = (name: string, text: string) =>
      row(page, name)
        .getByText(text, { exact: true })
        .evaluate((el) => {
          const own = el.getBoundingClientRect();
          for (let node = el.parentElement; node !== null && node !== document.body; node = node.parentElement) {
            const frame = node.getBoundingClientRect();
            const cuts = getComputedStyle(node).overflow !== "visible";
            if (cuts && (own.right > frame.right + 0.5 || own.left < frame.left - 0.5)) return true;
          }
          return el.scrollWidth > el.clientWidth + 1;
        });
    await expect(row(page, "Base URL").getByText("https://api.soniox.com", { exact: true })).toBeVisible();
    expect(await Promise.all([clipped("Base URL", "https://api.soniox.com"), clipped("Model", "stt-rt-v6")])).toEqual([
      false,
      false,
    ]);
  });
}
