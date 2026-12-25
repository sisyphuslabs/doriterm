/** After a break of the line to another computer: does the pane say that the terminal did not open, how long, and what helps? */
import { join } from "node:path";
import { terminalOf } from "./fault.ts";
import { came, textIn } from "./hands.ts";
import { cutPages, letPagesIn } from "./local-relay.ts";
import type { Other } from "./other-computer.ts";
import type { Opened } from "./places.ts";

const KEYS = "abcdefghijklmnopqrst";
const STANDS_MS = Number(process.env["STANDS_MS"] || "180000");
/** The error came within a minute where it came at all; without one for so long the run goes on. */
const QUIET_MS = Number(process.env["QUIET_MS"] || "100000");

export interface AfterBreak {
  /** The page's own lines that were ended while the other computer was away. */
  readonly cutLines: number;
  /** Seconds after new lines were possible until this computer's core listed the other one as connected. */
  readonly connectedAfter: number;
  readonly arrived: string;
  readonly told: string;
  /** Seconds after the break until the notice stood; undefined without one. */
  readonly toldAt: number | undefined;
  /** Whether the notice stood at the end of the watching. */
  readonly tellsStill: boolean;
  /** Seconds after the line was back; undefined when the error never showed. */
  readonly errorAt: number | undefined;
  /** Seconds after the page was let in again, when it was kept out. */
  readonly errorAfterPage: number | undefined;
  readonly errorWords: string;
  /** How long it stood before it went by itself; undefined when it did not, or never showed. */
  readonly wentAfter: number | undefined;
  readonly stoodStill: boolean;
  readonly button: "not needed" | "opened it" | "did not help" | "COULD NOT BE PRESSED";
  readonly usable: boolean;
  /** For a terminal that stayed shut: both sides' word on the other computer, and what stands on the screen after the press. */
  readonly end: string;
  /** With PROBE=1: seconds after the lines were back until a typed digit arrived. */
  readonly typedAgainAt: number | undefined;
  /** Seconds after the lines were back until the terminal was drawn and not replaced any more. */
  readonly thereAt: number | undefined;
}

export async function afterBreak(
  opened: Opened,
  other: Other,
  file: string,
  { awayMs, picture }: { readonly awayMs: number; readonly picture: string },
): Promise<AfterBreak> {
  const { page } = opened;
  const error = page.getByText("This terminal didn't open");
  const shows = (): Promise<boolean> => error.isVisible().catch(() => false);
  const notice = page.locator("[data-held-input], [data-unsent-input]").filter({ visible: true }).first();
  const start = textIn(file).length;
  await terminalOf(page).getByRole("textbox").focus();
  const from = Date.now();
  let cutLines = 0;
  let pageBack = 0;
  let told = "";
  let toldAt: number | undefined;
  let errorSince = 0;
  let backAt = 0;
  let thereSince = 0;
  let wentAfter: number | undefined;
  let watching = true;
  const looks = (async () => {
    // oxlint-disable-next-line no-unmodified-loop-condition -- ended below
    while (watching) {
      // oxlint-disable-next-line no-await-in-loop -- one look after the other
      if (told === "" && (await notice.count().catch(() => 0)) > 0)
        // oxlint-disable-next-line no-await-in-loop -- as above
        toldAt ??= (Date.now() - from - 500) / 1000;
      if (told === "" && toldAt !== undefined)
        // oxlint-disable-next-line no-await-in-loop -- as above
        told = (await notice.innerText({ timeout: 1_000 }).catch(() => "")).replaceAll(/\s+/g, " ").slice(0, 90);
      // oxlint-disable-next-line no-await-in-loop -- as above
      const shown = await shows();
      if (shown && errorSince === 0) errorSince = Date.now();
      // oxlint-disable-next-line no-await-in-loop -- as above
      const drawn =
        !shown &&
        // oxlint-disable-next-line no-await-in-loop -- as above
        (await terminalOf(page)
          .isVisible()
          .catch(() => false));
      if (!drawn) thereSince = 0;
      else if (backAt > 0) thereSince ||= Date.now();
      if (!shown && errorSince > 0) wentAfter ??= (Date.now() - errorSince) / 1000;
      // oxlint-disable-next-line no-await-in-loop -- as above
      await Bun.sleep(200);
    }
  })();
  for (const [at, key] of [...KEYS].entries()) {
    // oxlint-disable-next-line no-await-in-loop -- each key at its own time
    await Bun.sleep(Math.max(0, from + at * 100 - Date.now()));
    if (at === 5) other.away();
    // oxlint-disable-next-line no-await-in-loop -- as above
    await page.keyboard.press(key);
  }
  // The page wakes up while the other computer is away: its own line ends and it dials and attaches again.
  if (process.env["WAKE_AT"] !== undefined && process.env["WAKE_AT"] !== "") {
    await Bun.sleep(Math.max(0, from + 500 + Number(process.env["WAKE_AT"]) - Date.now()));
    const pageMs = Number(process.env["PAGE_MS"] || "0");
    cutLines = cutPages(pageMs > 0);
    await Bun.sleep(pageMs);
    letPagesIn();
    pageBack = Date.now();
  }
  await Bun.sleep(Math.max(0, from + 500 + awayMs - Date.now()));
  const possible = Date.now();
  await other.back();
  const back = Date.now();
  backAt = back;
  // PROBE=1: a person who wants to go on: answers the notice and types a digit every second until one arrives.
  let typedAgainAt: number | undefined;
  if (process.env["PROBE"] === "1") {
    const had = textIn(file).length;
    await came("a digit arrives", STANDS_MS, async () => {
      if (await shows()) return false;
      await terminalOf(page)
        .getByRole("textbox")
        .focus({ timeout: 1_000 })
        .catch(() => undefined);
      if ((await page.locator("[data-held-input]").count()) > 0) await page.keyboard.press("F8");
      await page.keyboard.press("7");
      await Bun.sleep(1_000);
      return textIn(file).slice(had).includes("7");
    });
    if (textIn(file).slice(had).includes("7")) typedAgainAt = (Date.now() - back) / 1000;
  } else await came("the error, or a quiet while", QUIET_MS, () => errorSince > 0);
  if (errorSince > 0) {
    await page.screenshot({ path: `${picture}-error.png`, timeout: 5_000 }).catch(() => undefined);
    await came("it goes by itself", STANDS_MS, () => wentAfter !== undefined);
  }
  const errorWords = (await shows())
    ? (
        await error
          .locator("xpath=..")
          .innerText()
          .catch(() => "")
      )
        .replaceAll(/\s+/g, " ")
        .slice(0, 160)
    : "";
  const stoodStill = errorSince > 0 && wentAfter === undefined;
  const tellsStill = (await notice.count().catch(() => 0)) > 0;
  watching = false;
  await looks;
  const arrived = textIn(file).slice(start);
  let button: AfterBreak["button"] = "not needed";
  if (stoodStill) {
    const pressed = await page
      .getByRole("button", { name: "Try again" })
      .first()
      .click({ timeout: 5_000 })
      .then(
        () => true,
        () => false,
      );
    const opens = await came("Try again", 30_000, async () => !(await shows()));
    button = opens ? "opened it" : pressed ? "did not help" : "COULD NOT BE PRESSED";
  }
  const before = textIn(file).length;
  const usable = await came("a key arrives", 45_000, async () => {
    await terminalOf(page).getByRole("textbox").focus({ timeout: 2_000 });
    if ((await page.locator("[data-held-input]").count()) > 0) await page.keyboard.press("F8");
    await page.keyboard.press("0");
    await Bun.sleep(1_000);
    return textIn(file).length > before;
  }).catch(() => false);
  let end = "";
  if (!usable) {
    await page.screenshot({ path: `${picture}-unusable.png`, timeout: 5_000 }).catch(() => undefined);
    const inPage = await page
      .getByRole("button", { name: new RegExp(`^${other.name}\\b`), includeHidden: true })
      .first()
      .textContent({ timeout: 2_000 })
      .catch(() => "no row, the sidebar is a strip");
    const words = error.locator("xpath=..").innerText({ timeout: 2_000 });
    const screen = await words.catch(() => "no error screen");
    end = `in this core: ${await other.state()}; in the page: ${inPage}; on the screen: ${screen}`
      .replaceAll(/\s+/g, " ")
      .slice(0, 400);
  }
  await Bun.sleep(2_000);
  const errorAt = errorSince > 0 ? (errorSince - back) / 1000 : undefined;
  const errorAfterPage = errorSince > 0 && pageBack > 0 ? (errorSince - pageBack) / 1000 : undefined;
  const thereAt = thereSince > 0 ? (thereSince - back) / 1000 : undefined;
  return {
    connectedAfter: (back - possible) / 1000,
    typedAgainAt,
    thereAt,
    cutLines,
    errorAfterPage,
    arrived,
    told,
    toldAt,
    tellsStill,
    errorAt,
    errorWords,
    wentAfter,
    stoodStill,
    button,
    usable,
    end,
  };
}

export const pictureOf = (out: string, way: string, app: number, run: number): string =>
  join(out, `${way}-${app}-${run}`);
