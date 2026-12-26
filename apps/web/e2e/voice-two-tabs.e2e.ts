// The choice of speech engine is one for every open tab: a person who picks on-device only in one tab is heard by no
// speech service in another, neither by the dictation already listening there nor by the next one.
import type { Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { openSettingsSection } from "./settings-sections.ts";
import { stubSpeech } from "./speech-stub.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block" });

const VOICE_KEY = "doriface.voice";
const strip = (page: Page) => page.locator("[data-voice-strip]");
const segment = (page: Page, name: string) =>
  page.getByRole("group", { name: "Speech engine" }).getByRole("button", { name, exact: true });
const savedEngine = (page: Page) =>
  page.evaluate((key) => String(Reflect.get(JSON.parse(localStorage.getItem(key) ?? "{}"), "engine")), VOICE_KEY);

async function openVoiceSettings(page: Page): Promise<void> {
  await page.goto("/settings");
  await openSettingsSection(page, "Voice input");
  await expect(segment(page, "On device")).toBeVisible();
}

async function choose(page: Page, name: string): Promise<void> {
  await segment(page, name).click();
  await expect(segment(page, name)).toHaveAttribute("aria-pressed", "true");
}

test("on-device only picked in another tab ends the dictation a speech service is hearing here", async ({
  page,
  context,
}) => {
  const speech = await stubSpeech(page);
  const other = await context.newPage();
  await stubSpeech(other);
  await openVoiceSettings(other);
  await choose(other, "Browser");
  await page.goto("/");
  await openNewTerminal(page);
  const listen = async (nth: number): Promise<void> => {
    await page.getByRole("button", { name: /^Dictate into/ }).click();
    await expect(strip(page)).toHaveAttribute("data-voice-strip", "listening");
    await expect.poll(async () => (await speech.started()).length).toBe(nth);
    expect((await speech.started()).at(-1)?.processLocally).toBe(false);
  };

  // Words already heard are offered to edit; the recognizer is aborted, since a stop may still send what it recorded.
  await listen(1);
  await speech.say(["keep these words", false]);
  await choose(other, "On device");
  await expect(strip(page)).toHaveAttribute("data-voice-strip", "ready");
  await expect(strip(page).getByRole("textbox")).toHaveValue("keep these words");
  expect([await speech.aborts(), await speech.stops()]).toEqual([1, 0]);
  await strip(page).getByRole("button", { name: "Discard" }).click();
  await expect(strip(page)).toHaveCount(0);

  // The speech is over and its last words are owed: that session ends as well.
  await choose(other, "Browser");
  await listen(2);
  await speech.say(["said before the end", true]);
  await speech.speechEnd();
  await expect(strip(page)).toHaveAttribute("data-voice-strip", "transcribing");
  await choose(other, "On device");
  await expect(strip(page).getByRole("textbox")).toHaveValue("said before the end");
  expect([await speech.aborts(), await speech.stops()]).toEqual([2, 0]);
  await strip(page).getByRole("button", { name: "Discard" }).click();

  // Nothing heard yet: the strip just goes.
  await choose(other, "Browser");
  await listen(3);
  await choose(other, "On device");
  await expect(strip(page)).toHaveCount(0);
  expect([await speech.aborts(), await speech.stops()]).toEqual([3, 0]);
});

test("a tab the browser has not told of on-device only neither writes the old service back nor starts it", async ({
  page,
  context,
}) => {
  const speech = await stubSpeech(page);
  // The other tab's change stays unannounced here, as in a tab whose storage event is late.
  await page.addInitScript(() => {
    window.addEventListener("storage", (event) => event.stopImmediatePropagation(), { capture: true });
  });
  await openVoiceSettings(page);
  await choose(page, "Browser");
  const other = await context.newPage();
  await stubSpeech(other);
  await openVoiceSettings(other);
  await choose(other, "On device");
  await expect(segment(page, "Browser")).toHaveAttribute("aria-pressed", "true");

  // A setting saved here keeps the other tab's choice.
  await page.getByRole("button", { name: /^Languages/ }).click();
  await page.getByRole("button", { name: "Korean (South Korea)", exact: true }).click();
  await expect
    .soft(page.getByRole("button", { name: /^Korean \(South Korea\)/ }))
    .toHaveAttribute("aria-pressed", "true");
  expect.soft(await savedEngine(page)).toBe("device");

  // So does a dictation started here. The stub has no on-device recognizer, so nothing may listen at all.
  await page.reload();
  await openSettingsSection(page, "Voice input");
  await choose(page, "Browser");
  await choose(other, "On device");
  await expect(segment(page, "Browser")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Test dictation" }).click();
  await expect(page.getByText("Not available on this device")).toBeVisible();
  expect(await speech.started()).toEqual([]);
});
