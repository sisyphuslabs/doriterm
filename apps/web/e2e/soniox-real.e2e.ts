// Soniox with recorded speech, against the keys that end a take (#5291). Not a part of the suite: scripts/soniox-real.ts
// makes the recordings and runs this, with the service played by this process, or (--real) with Soniox itself.
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { agentRow, endAgent, startIdleShell } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { hcOn } from "./machine-switch.ts";
import { openSettingsSection } from "./settings-sections.ts";
import { PAGE_KEY, sonioxLine } from "./soniox-line.ts";
import { saveSonioxKey, stubSoniox } from "./soniox-stub.ts";
import { SPEECH } from "./soniox-speech.ts";

const FOLDER = process.env["SONIOX_AUDIO"];
const LANGUAGE = process.env["SONIOX_LANGUAGE"];
const KEY_FILE = process.env["SONIOX_KEY_FILE"];
test.skip(FOLDER === undefined, "runs through scripts/soniox-real.ts only");

const NAME = "soniox-real";
const done = (page: Page) => page.getByRole("button", { name: "Done", exact: true }).click();
const mic = (page: Page) => page.getByRole("button", { name: `Dictate into ${NAME}` });
const TAKES = [
  { language: "ko", key: "Enter", sends: false, end: (page: Page) => page.keyboard.press("Enter") },
  { language: "ko", key: "Ctrl+Enter", sends: true, end: (page: Page) => page.keyboard.press("Control+Enter") },
  { language: "ko", key: "Shift+Enter", sends: false, end: (page: Page) => page.keyboard.press("Shift+Enter") },
  { language: "en", key: "Enter", sends: false, end: (page: Page) => page.keyboard.press("Enter") },
  { language: "en", key: "Ctrl+Enter", sends: true, end: (page: Page) => page.keyboard.press("Control+Enter") },
  { language: "en", key: "Done", sends: false, end: done },
  { language: "en", key: "the mic again", sends: false, end: (page: Page) => mic(page).click() },
] as const;

const letters = (text: string): string => text.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, "");
const packed = (text: string): string => text.replaceAll(/\s/g, "");

/** How many letters differ between what was said and what was heard, as a share of what was said. */
function wrongShare(said: string, heard: string): number {
  const [from, to] = [[...letters(said)], [...letters(heard)]];
  let row = to.map((_, index) => index + 1);
  for (const [index, letter] of from.entries()) {
    let [diagonal, left] = [index, index + 1];
    row = row.map((above, column) => {
      const cost = Math.min(above + 1, left + 1, diagonal + (letter === to[column] ? 0 : 1));
      [diagonal, left] = [above, cost];
      return cost;
    });
  }
  return (row.at(-1) ?? from.length) / from.length;
}

// One language a run: the browser takes its recording as it starts. No trace of a run that may hold somebody's account.
test.use({
  serviceWorkers: "block",
  viewport: { width: 1440, height: 900 },
  trace: "off",
  launchOptions: {
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      `--use-file-for-fake-audio-capture=${join(FOLDER ?? "", `${LANGUAGE}.wav`)}%noloop`,
    ],
  },
});

// Without a language every take is listed and skipped: a spec file without a test counts as one that was forgotten.
for (const { language, key, sends, end } of TAKES.filter(
  (take) => LANGUAGE === undefined || take.language === LANGUAGE,
))
  test(`${language}, ${key}: two sentences with a pause between them arrive whole, as the key says`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const { tag, name, sentences } = SPEECH[language];
    const address = startIdleShell("host", NAME);
    const screen = (): string => packed(hcOn("host", ["read", address]));
    try {
      await stubSoniox(page, null);
      const line = await sonioxLine(
        page,
        sentences.map(({ text }) => text),
        KEY_FILE,
      );
      await page.addInitScript((each) => {
        Object.defineProperty(navigator, "language", { value: each, configurable: true });
        Object.defineProperty(navigator, "languages", { value: [each], configurable: true });
      }, tag);
      await page.goto("/settings");
      await openSettingsSection(page, "Voice input");
      await saveSonioxKey(page, PAGE_KEY);
      await page.goto("/");
      await agentRow(page, NAME, false).click();
      const terminal = page.locator(`[data-focused="true"] [data-terminal="${address}"]`);
      await expect(terminal).toContainText("$", { timeout: 15_000 });
      // cat answers a sent line with the same line, and runs nothing of what was heard.
      await terminal.getByRole("textbox").pressSequentially("cat\n");
      await expect.poll(screen).toContain("$cat");

      await mic(page).click();
      const strip = page.locator("[data-voice-strip]");
      await expect(strip).toContainText(`Listening · ${name}`);
      await line.spoken;
      await expect(strip, "the pause ended nothing").toHaveAttribute("data-voice-strip", "listening");
      expect(screen(), "nothing is typed while listening").toMatch(/\$cat$/);
      await end(page);
      await expect(strip).toHaveCount(0, { timeout: 15_000 });

      const heard = line.words().trim();
      const wrong = wrongShare(sentences.map(({ text }) => text).join(" "), heard);
      console.log(
        `TAKE ${language} | ${key} | ${line.seconds().toFixed(1)} s of audio | ${(wrong * 100).toFixed(1)} % of letters differ | ${heard}`,
      );
      expect(line.finished(), "the service had finished").toBe(true);
      expect(wrong, "both sentences were heard").toBeLessThan(0.2);
      const times = () => screen().split(packed(heard)).length - 1;
      await expect.poll(times).toBe(sends ? 2 : 1);
      if (!sends) {
        // Unsent: it waits at the cursor until the person presses Return.
        await page.keyboard.press("Enter");
        await expect.poll(times).toBe(2);
      }
    } finally {
      endAgent("host", address);
    }
  });
