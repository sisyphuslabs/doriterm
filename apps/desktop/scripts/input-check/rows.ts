/** The rows of the release proof for one computer: each asks the same of what was typed or pasted (`judged`). */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { came, type Outcome, type Place, received, terminalOf, type, until, watch } from "./cases.ts";

/** Page and host are of one build here, so nothing runs later than 10 s after its key, told or not; a second for the way. */
const LATE_MS = 11_000;

interface Seen {
  readonly page: Place["page"];
  readonly say: Place["say"];
  /** How often it arrived, and how long after its key. */
  readonly times: number;
  readonly afterMs: number | undefined;
  readonly words: readonly string[];
  /** Whether the terminal takes keys again, after "Type on" where it is held. */
  readonly works: boolean;
}
/** In time, or not at all and told: never late, never twice, and the terminal works again. */
function judged({ times, afterMs, words, works }: Seen): Outcome {
  const late = afterMs !== undefined && afterMs > LATE_MS;
  const wrong = [
    times > 1 && `arrived ${times} TIMES`,
    times === 0 && words.length === 0 && "MISSING WITHOUT A WORD",
    late && (words.length > 0 ? "RAN LATE, told" : "RAN LATE WITHOUT A WORD"),
    times === 1 && !late && words.length > 0 && "arrived in time, yet the page says something",
    !works && "the terminal TAKES NO KEYS any more",
  ].filter((each) => each !== false);
  const seconds = afterMs === undefined ? "" : ` after ${(afterMs / 1_000).toFixed(1)} s`;
  return {
    ok: wrong.length === 0,
    arrived: times === 0 ? "not at all" : `once${seconds}`,
    notices: words,
    ...(wrong.length === 0 ? {} : { note: wrong.join("; ") }),
  };
}

/** Presses "Type on" where the terminal is held, then types a word until it arrives. */
async function worksAgain(page: Place["page"], arrives: () => boolean, word: string): Promise<boolean> {
  const held = page.locator("[data-held-input]:visible");
  return came("a key at the end", 40_000, async () => {
    if ((await held.count()) > 0)
      await held
        .getByRole("button", { name: "Type on", exact: true })
        .click({ timeout: 3_000 })
        .catch(() => undefined);
    await type(page, word).catch(() => undefined);
    return came("it arrives", 3_000, arrives);
  });
}

/** A command with Enter, typed two seconds after the line went; the line is back `seconds` after it went. */
export const commandAway =
  (gone: "closed" | "standing still", seconds: number) =>
  async (place: Place): Promise<Outcome> => {
    const { page, file, fault, say } = place;
    await type(page, "first;");
    await until("the first word", 20_000, () => received(file).includes("first;"));
    const words = await watch(place);
    const from = Date.now();
    if (gone === "closed") fault.away();
    else if (fault.pause === undefined) throw new Error("this line cannot stand still");
    else fault.pause();
    say(`the line: ${gone}`);
    await Bun.sleep(2_000);
    await type(page, "command");
    await page.keyboard.press("Enter");
    const typedAt = Date.now();
    let ranAt: number | undefined;
    const ran = (async (): Promise<void> => {
      if (await came("the command", seconds * 1_000 + 30_000, () => received(file).includes("command\n")))
        ranAt = Date.now();
    })();
    await Bun.sleep(from + seconds * 1_000 - Date.now());
    fault.back();
    say("the line is back");
    // A word may follow the command by some seconds; when nothing arrives, the notice is what is waited for.
    await Promise.race([
      ran,
      until("a word", seconds * 1_000 + 30_000, () => words.all().length > 0).catch(() => undefined),
    ]);
    await Bun.sleep(8_000);
    const works = await worksAgain(page, () => received(file).includes("end;"), "end;");
    await words.stop();
    const times = received(file).split("command\n").length - 1;
    return judged({
      page,
      say,
      times,
      afterMs: ranAt === undefined ? undefined : ranAt - typedAt,
      words: words.words(),
      works,
    });
  };

/** A shell killed and started again in a break of six seconds: what was typed for the old one must not run in the new one. */
export async function programRestarted(place: Place): Promise<Outcome> {
  const { page, file, fault, say } = place;
  const mark = join(dirname(file), "mark");
  const after = join(dirname(file), "after");
  if (fault.core?.replace === undefined) throw new Error("no way to the program");
  const words = await watch(place);
  const from = Date.now();
  fault.away();
  await Bun.sleep(1_000);
  await type(page, `echo old > ${mark.replaceAll("\\", "/")}`);
  await page.keyboard.press("Enter");
  await fault.core.replace();
  say("the program was replaced");
  await Bun.sleep(Math.max(0, from + 6_000 - Date.now()));
  fault.back();
  await came("a word", 30_000, () => words.all().length > 0);
  await Bun.sleep(5_000);
  const shown = await page.locator("[data-held-input]:visible, [data-unsent-input]:visible").allInnerTexts();
  say(`on the page: ${JSON.stringify(shown)}`);
  say(
    `the terminal: ${JSON.stringify(
      (await terminalOf(page).locator(".term-row").allTextContents())
        .map((row) => row.trimEnd())
        .filter(Boolean)
        .slice(-6),
    )}`,
  );
  const works = await worksAgain(page, () => existsSync(after), `echo new > ${after.replaceAll("\\", "/")}\n`);
  await words.stop();
  const ran = existsSync(mark) && readFileSync(mark).length > 0;
  const outcome = judged({ page, say, times: 0, afterMs: undefined, words: words.words(), works });
  return ran ? { ...outcome, ok: false, arrived: "RAN IN THE NEW PROGRAM" } : outcome;
}

/** A paste, the terminal left at once, the line gone for good meanwhile: told when the terminal is opened again. */
export async function pasteAndLeave(place: Place): Promise<Outcome> {
  const { page, file, fault, say } = place;
  const tabs = page.getByRole("tablist").first().getByRole("tab");
  const words = await watch(place);
  fault.dark?.();
  await terminalOf(page).evaluate((terminal) => {
    const data = new DataTransfer();
    data.setData("text/plain", "pasted;");
    terminal
      .querySelector("textarea, [role=textbox]")
      ?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  const left = (await terminalOf(page).getAttribute("data-terminal")) ?? "";
  await page.getByRole("button", { name: "New tab", exact: true }).click();
  await page
    .getByRole("menuitem", { name: /^Terminal/ })
    .first()
    .click({ timeout: 10_000 })
    .catch(() => undefined);
  await came("another tab", 10_000, async () => (await tabs.count()) === 2);
  say(`views of the terminal that was left: ${await page.locator(`[data-terminal="${left}"]`).count()}`);
  await Bun.sleep(85_000);
  fault.back();
  await Bun.sleep(8_000);
  await tabs.first().click();
  await terminalOf(page).waitFor({ timeout: 60_000 });
  await Bun.sleep(8_000);
  const shown = await page.locator("[data-held-input]:visible, [data-unsent-input]:visible").allInnerTexts();
  const works = await worksAgain(page, () => received(file).includes("end;"), "end;");
  await words.stop();
  const times = received(file).split("pasted;").length - 1;
  return judged({ page, say, times, afterMs: undefined, words: shown.map((each) => each.split("\n")[0] ?? ""), works });
}
